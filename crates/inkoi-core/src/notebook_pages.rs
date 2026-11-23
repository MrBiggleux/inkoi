//! Carnets de plusieurs pages (#2, ADR 0003 : `NotebookContent.pages[]`, ADR 0007 : carnet de
//! 200 pages ouvert en moins de 400 ms, miniatures à la demande).
//!
//! **Schéma 2 des carnets.** Le contenu d'un carnet garde son papier par défaut (`paper`,
//! `paperColor`, pour les pages ajoutées) et ses champs inconnus ; ses pages vont dans
//! `notebook_pages`, une ligne par page : `meta` (identifiant, papier et couleur propres,
//! décorations, champs inconnus), `strokes` (les tracés) et leur nombre. Dans `pages.content`,
//! un carnet garde `"pages": []`.
//!
//! - `get_page` remet tout en place (synchronisation, corbeille, archive, exports) ;
//! - [`SqliteStore::get_page_light`] donne à l'interface les pages sans leurs tracés (leur nombre
//!   à la place), sauf la première (miniature, premier affichage) : ouvrir un carnet ne lit plus
//!   ses 50 000 tracés ;
//! - [`SqliteStore::notebook_pages`] lit les tracés des pages affichées ;
//! - une page écrite sans `strokes` garde les siens : enregistrer un tracé ne réécrit que sa page.
//!
//! **Carnets d'avant (schéma 1)** : tracés et décorations à la racine. Ils deviennent une page
//! (`upgrade_v1`) à l'ouverture de la base (migration n° 13, après sauvegarde, en transaction),
//! à leur arrivée d'un autre appareil ou d'une archive, et au retour de la corbeille. Une version
//! d'avant les ouvre en lecture seule (schéma plus récent, #94) : elle ne peut pas les abîmer.

use std::collections::{HashMap, HashSet};

use rusqlite::params;
use serde_json::{json, Map, Value};

use crate::error::Result;
use crate::model::{Page, PageKind};
use crate::store::SqliteStore;

/// Schéma des carnets de plusieurs pages.
pub const NOTEBOOK_SCHEMA: u16 = 2;

/// Migration n° 13 : la table. Les carnets existants y sont rangés juste après
/// ([`SqliteStore::upgrade_notebooks`]), dans la même ouverture de la base.
///
/// Table avec `rowid` (pas `WITHOUT ROWID`) : une page porte des centaines de Ko de tracés, que
/// SQLite range mieux hors de l'index. `strokes` vient en dernier : lire le nombre de tracés et la
/// page sans eux (page légère) ne parcourt pas les tracés.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE notebook_pages (
        notebook_id  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        id           TEXT NOT NULL,
        position     INTEGER NOT NULL,
        stroke_count INTEGER NOT NULL,
        meta         TEXT NOT NULL,
        strokes      TEXT NOT NULL,
        PRIMARY KEY (notebook_id, id)
    );
    CREATE INDEX notebook_pages_order ON notebook_pages(notebook_id, position);
"#;

/// Identifiant de la page d'un carnet d'avant.
const FIRST_PAGE: &str = "p1";

/// Carnet de schéma 1 → 2, en mémoire : tracés et décorations de la racine deviennent la
/// première page. Un contenu vide ou déjà converti ne change pas.
pub fn upgrade_v1(content: &mut Value) {
    let Some(object) = content.as_object_mut() else {
        return;
    };
    if object.get("pages").is_some_and(Value::is_array) {
        return;
    }
    let strokes = match object.remove("strokes") {
        Some(Value::Array(strokes)) => strokes,
        _ => Vec::new(),
    };
    let mut page = Map::new();
    page.insert("id".into(), Value::String(FIRST_PAGE.into()));
    page.insert("strokes".into(), Value::Array(strokes));
    if let Some(decorations) = object.remove("decorations") {
        page.insert("decorations".into(), decorations);
    }
    object.insert("pages".into(), Value::Array(vec![Value::Object(page)]));
}

/// Carnet dont les pages vont dans `notebook_pages` : schéma 2, `pages` liste d'objets.
fn split_pages<'a>(kind: &PageKind, schema: u16, content: &'a Value) -> Option<&'a Vec<Value>> {
    if *kind != PageKind::Notebook || schema != NOTEBOOK_SCHEMA {
        return None;
    }
    let pages = content.get("pages")?.as_array()?;
    pages.iter().all(Value::is_object).then_some(pages)
}

/// Contenu à garder dans `pages.content` pour un carnet rangé : `"pages": []`.
pub(crate) fn content_to_store(kind: &PageKind, schema: u16, content: &Value) -> Option<String> {
    split_pages(kind, schema, content)?;
    let kept: Map<String, Value> = content
        .as_object()?
        .iter()
        .map(|(key, value)| {
            let value = if key == "pages" {
                Value::Array(Vec::new())
            } else {
                value.clone()
            };
            (key.clone(), value)
        })
        .collect();
    Some(Value::Object(kept).to_string())
}

/// Page sans ses tracés (`meta`), ses tracés s'ils sont fournis, et son identifiant.
fn split_page(page: &Value, index: usize) -> (String, Map<String, Value>, Option<&Vec<Value>>) {
    let object = page.as_object().cloned().unwrap_or_default();
    let id = object
        .get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("p{}", index + 1));
    let mut meta = object;
    meta.remove("strokes");
    meta.remove("strokeCount");
    meta.insert("id".into(), Value::String(id.clone()));
    (id, meta, page.get("strokes").and_then(Value::as_array))
}

impl SqliteStore {
    /// Remet les pages de `notebook_pages` (tracés compris) dans le contenu d'un carnet lu.
    pub(crate) fn assemble_notebook(&self, page: &mut Page) -> Result<()> {
        if page.kind != PageKind::Notebook || page.schema != NOTEBOOK_SCHEMA {
            return Ok(());
        }
        if !matches!(page.content.get("pages"), Some(Value::Array(inline)) if inline.is_empty()) {
            return Ok(());
        }
        let pages = self.stored_notebook_pages(&page.id)?;
        if !pages.is_empty() {
            page.content["pages"] = Value::Array(pages);
        }
        Ok(())
    }

    /// Pages complètes d'un carnet, dans l'ordre (corbeille, assemblage).
    pub(crate) fn stored_notebook_pages(&self, notebook_id: &str) -> Result<Vec<Value>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT meta, strokes FROM notebook_pages WHERE notebook_id = ?1 ORDER BY position")?;
        let rows = stmt.query_map([notebook_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
        let mut pages = Vec::new();
        for row in rows {
            let (meta, strokes) = row?;
            let mut page: Value = serde_json::from_str(&meta)?;
            page["strokes"] = serde_json::from_str(&strokes)?;
            pages.push(page);
        }
        Ok(pages)
    }

    /// Page telle que l'interface l'ouvre. Carnet : pages sans leurs tracés (`strokeCount` à la
    /// place), sauf la première ; base : contenu riche des lignes remplacé par un aperçu (#163).
    pub fn get_page_light(&self, id: &str) -> Result<Page> {
        let stored = self.load_stored(id)?;
        if stored.page.kind != PageKind::Notebook || stored.page.schema != NOTEBOOK_SCHEMA {
            let mut page = self.get_page(id)?;
            if page.kind == PageKind::Database {
                crate::db_rows::light_rows(&mut page.content);
            }
            return Ok(page);
        }
        let mut page = self.readable_without_assembly(stored)?;
        if !matches!(page.content.get("pages"), Some(Value::Array(inline)) if inline.is_empty()) {
            light_notebook(&mut page.content);
            return Ok(page);
        }
        let mut stmt = self.conn.prepare_cached(
            "SELECT meta, stroke_count, CASE WHEN position = 0 THEN strokes END
             FROM notebook_pages WHERE notebook_id = ?1 ORDER BY position",
        )?;
        let rows = stmt.query_map([id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })?;
        let mut pages = Vec::new();
        for row in rows {
            let (meta, count, strokes) = row?;
            let mut entry: Value = serde_json::from_str(&meta)?;
            entry["strokeCount"] = json!(count);
            if let Some(strokes) = strokes {
                entry["strokes"] = serde_json::from_str(&strokes)?;
            }
            pages.push(entry);
        }
        if !pages.is_empty() {
            page.content["pages"] = Value::Array(pages);
        }
        Ok(page)
    }

    /// Tracés des pages demandées d'un carnet (pages affichées, miniatures) : identifiant → tracés.
    /// Les identifiants inconnus sont omis.
    pub fn notebook_pages(&self, notebook_id: &str, ids: &[String]) -> Result<HashMap<String, Value>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT strokes FROM notebook_pages WHERE notebook_id = ?1 AND id = ?2")?;
        let mut found = HashMap::new();
        for id in ids {
            let strokes: Option<String> = stmt
                .query_row(params![notebook_id, id], |r| r.get(0))
                .map(Some)
                .or_else(|e| {
                    if e == rusqlite::Error::QueryReturnedNoRows {
                        Ok(None)
                    } else {
                        Err(e)
                    }
                })?;
            if let Some(strokes) = strokes {
                found.insert(id.clone(), serde_json::from_str(&strokes)?);
            }
        }
        Ok(found)
    }

    /// Range les pages d'un carnet écrit. Une page sans `strokes` garde ceux qu'elle a ; une
    /// page absente est supprimée ; l'ordre est celui de la liste. Sans effet pour un autre type.
    ///
    /// Renvoie les pages touchées (nouvelles, tracés fournis ou champs changés) : seuls leurs
    /// états Yjs sont à compléter (#109). `None` pour une page qui n'est pas un carnet rangé.
    pub(crate) fn store_notebook_pages(
        &self,
        notebook_id: &str,
        kind: &PageKind,
        schema: u16,
        content: &Value,
    ) -> Result<Option<HashSet<String>>> {
        let Some(pages) = split_pages(kind, schema, content) else {
            return Ok(None);
        };
        let existing: HashMap<String, String> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT id, meta FROM notebook_pages WHERE notebook_id = ?1")?;
            let rows = stmt.query_map([notebook_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        let mut touched = HashSet::new();
        let mut kept = HashSet::new();
        let mut upsert = self.conn.prepare_cached(
            "INSERT INTO notebook_pages (notebook_id, id, position, meta, strokes, stroke_count)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(notebook_id, id) DO UPDATE SET
                position = excluded.position, meta = excluded.meta,
                strokes = excluded.strokes, stroke_count = excluded.stroke_count",
        )?;
        let mut update_meta = self
            .conn
            .prepare_cached("UPDATE notebook_pages SET position = ?3, meta = ?4 WHERE notebook_id = ?1 AND id = ?2")?;
        for (index, page) in pages.iter().enumerate() {
            let (id, meta, strokes) = split_page(page, index);
            if !kept.insert(id.clone()) {
                continue; // identifiant en double : la première page l'emporte
            }
            let meta = Value::Object(meta).to_string();
            if strokes.is_some() || existing.get(&id) != Some(&meta) {
                touched.insert(id.clone());
            }
            match (strokes, existing.contains_key(&id)) {
                (Some(strokes), _) => {
                    upsert.execute(params![
                        notebook_id,
                        id,
                        index as i64,
                        meta,
                        Value::Array(strokes.clone()).to_string(),
                        strokes.len() as i64
                    ])?;
                }
                (None, true) => {
                    update_meta.execute(params![notebook_id, id, index as i64, meta])?;
                }
                (None, false) => {
                    upsert.execute(params![notebook_id, id, index as i64, meta, "[]", 0i64])?;
                }
            }
        }
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM notebook_pages WHERE notebook_id = ?1 AND id = ?2")?;
        for id in existing.keys().filter(|id| !kept.contains(*id)) {
            delete.execute(params![notebook_id, id])?;
        }
        Ok(Some(touched))
    }

    /// Range les pages d'un carnet restauré de la corbeille ou reçu tel quel.
    pub(crate) fn restore_notebook_pages(&self, notebook_id: &str, pages: &[Value]) -> Result<()> {
        if pages.is_empty() {
            return Ok(());
        }
        let content = json!({ "pages": pages });
        self.store_notebook_pages(notebook_id, &PageKind::Notebook, NOTEBOOK_SCHEMA, &content)?;
        Ok(())
    }

    /// Carnets de schéma 1 de la base (migration n° 13, corbeille d'avant) : convertis et rangés,
    /// en une transaction. Renvoie leur nombre.
    pub(crate) fn upgrade_notebooks(&self) -> Result<usize> {
        let ids: Vec<String> = {
            let mut stmt = self
                .conn
                .prepare("SELECT id FROM pages WHERE kind = 'notebook' AND content_schema = 1")?;
            let rows = stmt.query_map([], |r| r.get(0))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        if ids.is_empty() {
            return Ok(0);
        }
        self.transaction(|s| {
            let mut count = 0;
            for id in &ids {
                let raw: String = s
                    .conn
                    .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
                // Contenu illisible : laissé tel quel (quarantaine à sa lecture, #80).
                let Ok(mut content) = serde_json::from_str::<Value>(&raw) else {
                    continue;
                };
                if !(content.is_object() || content.is_null()) {
                    continue;
                }
                upgrade_v1(&mut content);
                s.store_notebook_pages(id, &PageKind::Notebook, NOTEBOOK_SCHEMA, &content)?;
                let stored = content_to_store(&PageKind::Notebook, NOTEBOOK_SCHEMA, &content)
                    .unwrap_or_else(|| content.to_string());
                s.conn.execute(
                    "UPDATE pages SET content = ?2, content_schema = ?3 WHERE id = ?1",
                    params![id, stored, NOTEBOOK_SCHEMA],
                )?;
                count += 1;
            }
            Ok(count)
        })
    }
}

/// Carnet pour l'interface quand ses pages sont encore dans le JSON : tracés retirés, sauf ceux de
/// la première page.
pub fn light_notebook(content: &mut Value) {
    let Some(pages) = content.get_mut("pages").and_then(Value::as_array_mut) else {
        return;
    };
    for (index, page) in pages.iter_mut().enumerate() {
        let Some(object) = page.as_object_mut() else { continue };
        let count = object.get("strokes").and_then(Value::as_array).map_or(0, Vec::len);
        if index > 0 {
            object.remove("strokes");
        }
        object.insert("strokeCount".into(), json!(count));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn v1_becomes_one_page_with_its_strokes_and_decorations() {
        let mut content = json!({
            "paper": "grid", "paperColor": "slate",
            "strokes": [{ "id": "s1" }], "decorations": [{ "id": "d1" }], "autre": 1
        });
        upgrade_v1(&mut content);
        assert_eq!(
            content,
            json!({
                "paper": "grid", "paperColor": "slate", "autre": 1,
                "pages": [{ "id": "p1", "strokes": [{ "id": "s1" }], "decorations": [{ "id": "d1" }] }]
            })
        );
        // Déjà converti : rien ne change.
        let again = content.clone();
        upgrade_v1(&mut content);
        assert_eq!(content, again);
        // Carnet vierge : une page vide.
        let mut empty = json!({});
        upgrade_v1(&mut empty);
        assert_eq!(empty, json!({ "pages": [{ "id": "p1", "strokes": [] }] }));
    }

    #[test]
    fn light_keeps_only_the_first_page_strokes() {
        let mut content = json!({ "pages": [
            { "id": "a", "strokes": [1, 2] },
            { "id": "b", "strokes": [3], "paper": "dots" }
        ]});
        light_notebook(&mut content);
        assert_eq!(
            content,
            json!({ "pages": [
                { "id": "a", "strokes": [1, 2], "strokeCount": 2 },
                { "id": "b", "paper": "dots", "strokeCount": 1 }
            ]})
        );
    }

    use crate::model::{NewPage, PagePatch};

    fn notebook(store: &SqliteStore) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap()
            .id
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

    fn stroke(n: u32) -> Value {
        json!({ "id": format!("s{n}"), "tool": "pen", "color": "#000", "size": 3, "points": [] })
    }

    #[test]
    fn pages_round_trip_light_and_on_demand() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = notebook(&store);
        assert_eq!(store.get_page(&id).unwrap().schema, NOTEBOOK_SCHEMA);
        let content = json!({
            "paper": "lined", "paperColor": "cream",
            "pages": [
                { "id": "a", "strokes": [stroke(1), stroke(2)] },
                { "id": "b", "paper": "grid", "strokes": [stroke(3)] },
                { "id": "c", "strokes": [] }
            ]
        });
        write(&store, &id, content.clone());
        // Lecture complète : tout revient à l'identique.
        assert_eq!(store.get_page(&id).unwrap().content, content);
        // `pages.content` ne garde que `"pages": []`.
        let raw: String = store
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [&id], |r| r.get(0))
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&raw).unwrap()["pages"], json!([]));
        // Page légère : nombre de tracés, tracés de la première page seulement.
        let light = store.get_page_light(&id).unwrap().content;
        assert_eq!(light["pages"][0]["strokes"], json!([stroke(1), stroke(2)]));
        assert_eq!(
            light["pages"][1],
            json!({ "id": "b", "paper": "grid", "strokeCount": 1 })
        );
        assert_eq!(light["pages"][2]["strokeCount"], json!(0));
        // Tracés à la demande, identifiants inconnus omis.
        let found = store.notebook_pages(&id, &["b".into(), "zz".into()]).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found["b"], json!([stroke(3)]));
    }

    #[test]
    fn a_page_written_without_strokes_keeps_them_reorder_and_delete() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = notebook(&store);
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "a", "strokes": [stroke(1)] },
                { "id": "b", "strokes": [stroke(2)] },
                { "id": "c", "strokes": [stroke(3)] }
            ]}),
        );
        // L'interface renvoie les pages non chargées sans tracés : c d'abord, b change de papier,
        // a disparaît, une page neuve arrive.
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "c", "strokeCount": 1 },
                { "id": "b", "paper": "dots", "strokeCount": 1 },
                { "id": "n" }
            ]}),
        );
        assert_eq!(
            store.get_page(&id).unwrap().content["pages"],
            json!([
                { "id": "c", "strokes": [stroke(3)] },
                { "id": "b", "paper": "dots", "strokes": [stroke(2)] },
                { "id": "n", "strokes": [] }
            ])
        );
    }

    #[test]
    fn notebook_pages_survive_the_trash() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = notebook(&store);
        let content =
            json!({ "pages": [{ "id": "a", "strokes": [stroke(1)] }, { "id": "b", "strokes": [stroke(2)] }] });
        write(&store, &id, content.clone());
        store.trash_page(&id).unwrap();
        assert!(store.stored_notebook_pages(&id).unwrap().is_empty(), "cascade");
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content, content);
    }

    #[test]
    fn a_v1_notebook_becomes_a_notebook_of_pages() {
        let store = SqliteStore::open_in_memory().unwrap();
        // Reçu d'une version d'avant (synchronisation, archive).
        let mut page = store.get_page(&notebook(&store)).unwrap();
        page.id = "ancien".into();
        page.schema = 1;
        page.content = json!({ "paper": "grid", "strokes": [stroke(1)], "decorations": [{ "id": "d" }] });
        store.import_page(&page).unwrap();
        let read = store.get_page("ancien").unwrap();
        assert_eq!(read.schema, NOTEBOOK_SCHEMA);
        assert_eq!(
            read.content,
            json!({ "paper": "grid", "pages": [{ "id": "p1", "strokes": [stroke(1)], "decorations": [{ "id": "d" }] }] })
        );
        // Resté au schéma 1 dans la base (corbeille d'avant, migration) : rangé à l'ouverture.
        store
            .conn
            .execute(
                "UPDATE pages SET content_schema = 1, content = ?2 WHERE id = ?1",
                params!["ancien", json!({ "strokes": [stroke(2)] }).to_string()],
            )
            .unwrap();
        store
            .conn
            .execute("DELETE FROM notebook_pages WHERE notebook_id = 'ancien'", [])
            .unwrap();
        assert_eq!(store.upgrade_notebooks().unwrap(), 1);
        assert_eq!(
            store.get_page("ancien").unwrap().content,
            json!({ "pages": [{ "id": "p1", "strokes": [stroke(2)] }] })
        );
        assert_eq!(store.upgrade_notebooks().unwrap(), 0);
    }
}
