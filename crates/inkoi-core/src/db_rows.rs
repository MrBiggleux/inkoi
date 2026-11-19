//! Lignes des bases de données dans une table dédiée (#97, ADR 0003).
//!
//! Le contenu d'une base garde ses propriétés et ses vues ; ses lignes vont dans `db_rows`, une
//! ligne JSON par ligne de la base, dans leur ordre (`position`). Le reste de l'application voit
//! le même JSON qu'avant : `get_page` remet les lignes à leur place, `update_page` et
//! `import_page` les séparent. Enregistrer une cellule ne réécrit plus toute la base, et les
//! requêtes (`database.rs`) lisent les cellules utiles sans ouvrir le JSON entier.
//!
//! Dans `pages.content`, une base séparée garde `"rows": []` : la forme du contenu ne change pas
//! et une base sans ligne reste identique. Une base dont une ligne n'est pas un objet (contenu
//! importé ou abîmé) garde ses lignes dans le JSON, telles quelles : rien n'est perdu.

use rusqlite::params;
use serde_json::Value;

use crate::content;
use crate::error::Result;
use crate::model::{Page, PageKind};
use crate::store::SqliteStore;

/// Migration n° 8 : la table, puis le déplacement des lignes des bases existantes. Seules les
/// bases dont toutes les lignes sont des objets sont concernées (même règle que [`splittable`]).
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE db_rows (
        page_id   TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        position  INTEGER NOT NULL,
        data      TEXT NOT NULL,
        PRIMARY KEY (page_id, position)
    ) WITHOUT ROWID;
    CREATE TEMP TABLE db_rows_moved AS
        SELECT id FROM pages p
        WHERE p.kind = 'database' AND p.content_schema = 1
          AND json_valid(p.content)
          AND json_type(p.content, '$.rows') = 'array'
          AND json_array_length(p.content, '$.rows') > 0
          AND NOT EXISTS (SELECT 1 FROM json_each(p.content, '$.rows') r WHERE r.type <> 'object');
    INSERT INTO db_rows (page_id, position, data)
        SELECT p.id, r.key, r.value
        FROM pages p JOIN db_rows_moved m ON m.id = p.id, json_each(p.content, '$.rows') r;
    UPDATE pages SET content = json_set(content, '$.rows', json('[]'))
        WHERE id IN (SELECT id FROM db_rows_moved);
    DROP TABLE db_rows_moved;
"#;

/// Lignes d'un contenu qu'on peut ranger dans `db_rows` : une base que cette version sait écrire,
/// dont `rows` est une liste d'objets.
fn splittable<'a>(kind: &PageKind, schema: u16, content: &'a Value) -> Option<&'a Vec<Value>> {
    if *kind != PageKind::Database || !content::is_writable(kind, schema) {
        return None;
    }
    let rows = content.get("rows")?.as_array()?;
    rows.iter().all(Value::is_object).then_some(rows)
}

impl SqliteStore {
    /// Remet les lignes de `db_rows` dans le contenu d'une base lue.
    pub(crate) fn assemble_rows(&self, page: &mut Page) -> Result<()> {
        if page.kind != PageKind::Database {
            return Ok(());
        }
        let Some(Value::Array(inline)) = page.content.get("rows") else {
            return Ok(());
        };
        if !inline.is_empty() {
            return Ok(());
        }
        let rows = self.stored_rows(&page.id)?;
        if !rows.is_empty() {
            let rows: Vec<Value> = rows
                .iter()
                .map(|data| serde_json::from_str(data).unwrap_or(Value::Null))
                .collect();
            page.content["rows"] = Value::Array(rows);
        }
        Ok(())
    }

    /// Lignes enregistrées d'une base, dans l'ordre (JSON brut).
    pub(crate) fn stored_rows(&self, page_id: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT data FROM db_rows WHERE page_id = ?1 ORDER BY position")?;
        let rows = stmt.query_map([page_id], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Range les lignes d'un contenu écrit, après l'écriture de la page (la table la référence).
    /// Seules les lignes qui changent sont réécrites. À appeler dans la transaction de l'écriture.
    /// Renvoie ce qui a changé (`None` : lignes laissées dans le contenu), pour les index.
    pub(crate) fn store_rows(
        &self,
        page_id: &str,
        kind: &PageKind,
        schema: u16,
        content: &Value,
    ) -> Result<Option<RowsDiff>> {
        let Some(rows) = splittable(kind, schema, content) else {
            // Rien à ranger (autre type, lignes inhabituelles) : le contenu garde tout.
            self.conn.execute("DELETE FROM db_rows WHERE page_id = ?1", [page_id])?;
            return Ok(None);
        };
        let mut diff = RowsDiff::default();
        let current = self.stored_rows(page_id)?;
        let mut update = self
            .conn
            .prepare_cached("INSERT OR REPLACE INTO db_rows (page_id, position, data) VALUES (?1, ?2, ?3)")?;
        let mut data = Vec::with_capacity(256);
        for (position, row) in rows.iter().enumerate() {
            data.clear();
            serde_json::to_writer(&mut data, row)?;
            if current.get(position).map(String::as_bytes) != Some(data.as_slice()) {
                // `to_writer` écrit de l'UTF-8 valide.
                let text = std::str::from_utf8(&data).unwrap_or_default();
                update.execute(params![page_id, position as i64, text])?;
                diff.changed.push((position, current.get(position).cloned()));
            }
        }
        if current.len() > rows.len() {
            self.conn.execute(
                "DELETE FROM db_rows WHERE page_id = ?1 AND position >= ?2",
                params![page_id, rows.len() as i64],
            )?;
            diff.removed = current[rows.len()..].to_vec();
        }
        Ok(Some(diff))
    }

    /// Lignes brutes d'une page, à remettre telles quelles (corbeille).
    pub(crate) fn restore_rows(&self, page_id: &str, rows: &[String]) -> Result<()> {
        let mut insert = self
            .conn
            .prepare_cached("INSERT OR REPLACE INTO db_rows (page_id, position, data) VALUES (?1, ?2, ?3)")?;
        for (position, data) in rows.iter().enumerate() {
            insert.execute(params![page_id, position as i64, data])?;
        }
        Ok(())
    }
}

/// Lignes réécrites par `store_rows` : rang et ancien JSON (`None` : ligne nouvelle), puis les
/// lignes retirées en fin de liste. Les index dérivés (recherche) ne relisent que celles-là.
#[derive(Debug, Default)]
pub(crate) struct RowsDiff {
    pub changed: Vec<(usize, Option<String>)>,
    pub removed: Vec<String>,
}

/// JSON à garder dans `pages.content` : sans les lignes rangées dans `db_rows` (`"rows": []`).
pub(crate) fn content_to_store(kind: &PageKind, schema: u16, content: &Value) -> String {
    if splittable(kind, schema, content).is_none() {
        return content.to_string();
    }
    // Sans recopier les lignes : seules les autres clés (propriétés, vues) sont clonées.
    let kept: serde_json::Map<String, Value> = content
        .as_object()
        .map(|object| {
            object
                .iter()
                .map(|(key, value)| {
                    let value = if key == "rows" {
                        Value::Array(Vec::new())
                    } else {
                        value.clone()
                    };
                    (key.clone(), value)
                })
                .collect()
        })
        .unwrap_or_default();
    Value::Object(kept).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    fn base(store: &SqliteStore) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Base".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id
    }

    fn content(rows: Vec<Value>) -> Value {
        json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": rows, "views": [], "activeViewId": "v" })
    }

    fn row(id: &str, name: &str) -> Value {
        json!({ "id": id, "cells": { "t": name }, "createdAt": "2026-11-01", "updatedAt": "2026-11-01", "extra": [1] })
    }

    fn write(store: &SqliteStore, id: &str, content: Value) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    fn raw(store: &SqliteStore, id: &str) -> Value {
        let raw: String = store
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))
            .unwrap();
        serde_json::from_str(&raw).unwrap()
    }

    #[test]
    fn rows_live_in_their_table_and_come_back_unchanged() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let full = content(vec![row("a", "Un"), row("b", "Deux"), row("c", "Trois")]);
        write(&store, &id, full.clone());
        assert_eq!(raw(&store, &id)["rows"], json!([]));
        assert_eq!(store.stored_rows(&id).unwrap().len(), 3);
        assert_eq!(store.get_page(&id).unwrap().content, full);
        assert_eq!(store.all_pages().unwrap()[0].content, full);

        // Une cellule changée : une seule ligne réécrite ; une ligne retirée : la table suit.
        let edited = content(vec![row("a", "Un"), row("b", "Deux bis")]);
        write(&store, &id, edited.clone());
        assert_eq!(store.get_page(&id).unwrap().content, edited);
        assert_eq!(store.stored_rows(&id).unwrap().len(), 2);

        // Renommer la base renvoie aussi ses lignes.
        let renamed = store
            .update_page(
                &id,
                PagePatch {
                    title: Some("Base renommée".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(renamed.content, edited);

        // Corbeille aller-retour, puis réception d'un autre appareil.
        store.trash_page(&id).unwrap();
        assert!(store.stored_rows(&id).unwrap().is_empty());
        store.trash_restore(&id).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content, edited);
        let mut copy = store.get_page(&id).unwrap();
        copy.id = "copie".into();
        store.import_page(&copy).unwrap();
        assert_eq!(store.get_page("copie").unwrap().content, edited);
        assert_eq!(store.stored_rows("copie").unwrap().len(), 2);
    }

    #[test]
    fn unusual_rows_stay_in_the_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let odd = content(vec![row("a", "Un"), json!("pas une ligne")]);
        write(&store, &id, odd.clone());
        assert_eq!(raw(&store, &id), odd);
        assert!(store.stored_rows(&id).unwrap().is_empty());
        assert_eq!(store.get_page(&id).unwrap().content, odd);
        // Redevenue normale : rangée dans la table.
        let normal = content(vec![row("a", "Un")]);
        write(&store, &id, normal.clone());
        assert_eq!(store.stored_rows(&id).unwrap().len(), 1);
        assert_eq!(store.get_page(&id).unwrap().content, normal);
        // Sans ligne : le contenu reste tel quel, `rows: []` compris.
        let empty = content(vec![]);
        write(&store, &id, empty.clone());
        assert_eq!(store.get_page(&id).unwrap().content, empty);
    }

    /// Base d'avant #97 (schéma 7) : la migration n° 8 déplace ses lignes sans rien perdre.
    #[test]
    fn migration_moves_rows_without_loss() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let full = content(vec![row("a", "Un"), row("b", "Deux")]);
        let odd = content(vec![json!(null), row("x", "Garde")]);
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..7], None).unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, 'database', ?2, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(insert, params!["base", full.to_string()]).unwrap();
            conn.execute(insert, params!["bizarre", odd.to_string()]).unwrap();
            conn.execute(insert, params!["abimee", r#"{"rows": [{"id""#]).unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.stored_rows("base").unwrap().len(), 2);
        assert_eq!(store.get_page("base").unwrap().content, full);
        assert!(store.stored_rows("bizarre").unwrap().is_empty());
        assert_eq!(store.get_page("bizarre").unwrap().content, odd);
        // Contenu illisible : laissé tel quel, toujours en quarantaine à la lecture.
        assert!(matches!(
            store.get_page("abimee"),
            Err(crate::CoreError::CorruptContent(_))
        ));
    }
}
