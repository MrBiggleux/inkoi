//! Lignes des bases de données dans une table dédiée (#97, ADR 0003).
//!
//! Le contenu d'une base garde ses propriétés et ses vues ; ses lignes vont dans `db_rows`, une
//! ligne JSON par ligne de la base, dans leur ordre (`position`). Le reste de l'application voit
//! le même JSON qu'avant : `get_page` remet les lignes à leur place, `update_page` et
//! `import_page` les séparent. Enregistrer une cellule ne réécrit plus toute la base, et les
//! requêtes (`database.rs`) lisent les cellules utiles sans ouvrir le JSON entier.
//!
//! Contenu riche d'une ligne (#163) : un document ProseMirror rangé dans la colonne `content` de
//! sa ligne, hors du JSON `data`. Il fait partie de la page lue par `get_page` (`rows[i].content` :
//! synchronisation, corbeille, archive, index), mais pas de celle qu'ouvre l'interface
//! ([`light_rows`] : un aperçu à la place), qui le charge à l'ouverture de la fiche. Une ligne
//! écrite sans `content` garde le sien ; ses anciennes notes en texte (`notes`) en deviennent un.
//!
//! Dans `pages.content`, une base séparée garde `"rows": []` : la forme du contenu ne change pas
//! et une base sans ligne reste identique. Une base dont une ligne n'est pas un objet (contenu
//! importé ou abîmé) garde ses lignes dans le JSON, telles quelles : rien n'est perdu.

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use rusqlite::{params, OptionalExtension};
use serde_json::{json, Map, Value};

use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{is_attachment_id, Page, PageKind};
use crate::row_image;
use crate::store::SqliteStore;

/// Étiquette de la sauvegarde qui précède le rangement des lignes à l'ouverture
/// ([`SqliteStore::settle_inline_rows`]) : `notylus-<date>-<n°>-before-rows.db`.
pub(crate) const ROWS_BACKUP_TAG: &str = "before-rows";

/// Sauvegarde qui doit précéder le rangement des lignes à l'ouverture.
#[derive(Debug, Clone, Copy)]
pub(crate) enum RowsBackup<'a> {
    /// Dans ce dossier, juste avant de ranger : si elle échoue, rien n'est rangé.
    Into(&'a Path),
    /// Aucune de plus : la base vient d'être sauvegardée à cette ouverture, avant une migration,
    /// ou elle n'a pas de fichier (base en mémoire des tests et des outils).
    NotNeeded,
}

impl<'a> RowsBackup<'a> {
    /// `backups` : dossier des sauvegardes de la base ; `saved` : déjà sauvegardée à cette ouverture.
    pub(crate) fn before_settling(backups: Option<&'a Path>, saved: bool) -> Self {
        match backups {
            Some(dir) if !saved => Self::Into(dir),
            _ => Self::NotNeeded,
        }
    }
}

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

/// Migration n° 12 (#163) : contenu riche des lignes. Les notes en texte des lignes déjà rangées
/// deviennent un contenu à l'ouverture (`core.rowNotes`, [`SqliteStore::convert_row_notes_if_needed`]).
pub(crate) const MIGRATION_CONTENT: &str = r#"
    ALTER TABLE db_rows ADD COLUMN content TEXT;
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.rowNotes', 'true');
"#;

const ROW_NOTES_KEY: &str = "core.rowNotes";

/// Identifiant d'une ligne rangée dans `db_rows`, tel que l'index `db_rows_id` le range : le texte
/// de `id`, sinon `NULL` (ligne sans identifiant, identifiant qui n'est pas un texte, JSON
/// illisible : une ligne inhabituelle). Les requêtes de ce module l'écrivent à l'identique, `data`
/// sans préfixe, avec `INDEXED BY db_rows_id` : `concat!(…, row_id_sql!(), …)`. Sans statistiques (`ANALYZE`),
/// SQLite préfère sinon la clé primaire d'une table `WITHOUT ROWID`, et parcourt toute la base.
macro_rules! row_id_sql {
    () => {
        "CASE WHEN json_valid(data) AND json_type(data, '$.id') = 'text' THEN json_extract(data, '$.id') END"
    };
}

/// Migration n° 24 (relecture de la PR 508) : les lignes d'une base se trouvent par leur
/// identifiant sans parcourir la base. Lire ou écrire le contenu d'une fiche, le libellé d'une ligne
/// citée, savoir qu'une base a des lignes au même identifiant ou sans identifiant : une recherche
/// dans l'index, au lieu d'un passage sur ses 20 000 lignes. Ajout seulement.
pub(crate) const MIGRATION_ROW_IDS: &str = concat!("CREATE INDEX db_rows_id ON db_rows(page_id, ", row_id_sql!(), ");");

/// Contenu riche d'une ligne, par son identifiant (la première, s'il y en a deux).
const ROW_CONTENT_SQL: &str = concat!(
    "SELECT content FROM db_rows INDEXED BY db_rows_id WHERE page_id = ?1 AND ",
    row_id_sql!(),
    " = ?2 ORDER BY position LIMIT 1"
);

/// Lignes qui ont cet identifiant : la première, et une seconde s'il y en a une.
const ROWS_WITH_ID_SQL: &str = concat!(
    "SELECT position, data FROM db_rows INDEXED BY db_rows_id WHERE page_id = ?1 AND ",
    row_id_sql!(),
    " = ?2 ORDER BY position LIMIT 2"
);

/// JSON d'une ligne, par son identifiant (la première, s'il y en a deux).
pub(crate) const ROW_DATA_SQL: &str = concat!(
    "SELECT data FROM db_rows INDEXED BY db_rows_id WHERE page_id = ?1 AND ",
    row_id_sql!(),
    " = ?2 ORDER BY position LIMIT 1"
);

/// La base a-t-elle une ligne sans identifiant qui a un contenu ?
const ROW_WITHOUT_ID_SQL: &str = concat!(
    "SELECT EXISTS (SELECT 1 FROM db_rows INDEXED BY db_rows_id WHERE page_id = ?1 AND ",
    row_id_sql!(),
    " IS NULL AND content IS NOT NULL)"
);

/// Document ProseMirror tiré des notes en texte d'une ligne : un paragraphe par ligne de texte
/// (vide pour une ligne vide), sans rien perdre ni ajouter.
pub fn notes_to_doc(notes: &str) -> Value {
    let paragraphs: Vec<Value> = notes
        .split('\n')
        .map(|line| line.strip_suffix('\r').unwrap_or(line))
        .map(|line| {
            if line.is_empty() {
                json!({ "type": "paragraph" })
            } else {
                json!({ "type": "paragraph", "content": [{ "type": "text", "text": line }] })
            }
        })
        .collect();
    json!({ "type": "doc", "content": paragraphs })
}

/// Aperçu d'un contenu de ligne pour sa carte (#163) : cases cochées / total, tickets liés (Jira,
/// puis GitHub), début du texte et première image (`image`). `None` pour un contenu vide.
///
/// `image` dit à la carte, sans lire le contenu, si elle a un cadre : la référence d'une pièce
/// jointe ou d'une adresse `https:` courte, recopiée ; `true` pour une autre image (`data:`, adresse
/// trop longue), que la carte va chercher dans le contenu. Champ calculé à chaque lecture, jamais
/// enregistré : une version d'avant l'ignore. Suite partagée avec l'interface :
/// `tests/fixtures/row_preview_image_cases.json`.
pub fn preview(content: &Value) -> Option<Value> {
    let mut found = Found::default();
    fn walk(node: &Value, found: &mut Found) {
        let Found {
            done,
            total,
            tickets,
            text,
            image,
        } = found;
        let Some(object) = node.as_object() else {
            if let Some(items) = node.as_array() {
                for item in items {
                    walk(item, found);
                }
            }
            return;
        };
        let attrs = object.get("attrs");
        let attr = |key: &str| attrs.and_then(|a| a.get(key)).and_then(Value::as_str).unwrap_or("");
        match object.get("type").and_then(Value::as_str) {
            Some("taskItem") => {
                *total += 1;
                if attrs.and_then(|a| a.get("checked")).and_then(Value::as_bool) == Some(true) {
                    *done += 1;
                }
            }
            Some("jiraIssue") => {
                let issue = attrs.and_then(|a| a.get("issue")).filter(|i| i.is_object());
                let key = issue
                    .and_then(|i| i.get("key"))
                    .or_else(|| attrs.and_then(|a| a.get("reference")))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if !key.is_empty() {
                    let status = issue.and_then(|i| i.get("status")).filter(|s| s.is_object());
                    tickets.push(json!({
                        "kind": "jira",
                        "key": key,
                        "status": status.and_then(|s| s.get("name")).cloned().unwrap_or(Value::Null),
                        "category": status.and_then(|s| s.get("category")).cloned().unwrap_or(Value::Null),
                    }));
                }
            }
            // Issue GitHub (C3.6) : l'élément de roadmap montre l'état de l'issue, tel que gardé
            // dans le bloc (lisible hors ligne). `status` : `open`, `closed` ou `not-planned`.
            Some("githubIssue") => {
                let key = attrs
                    .and_then(|a| a.get("reference"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                if !key.is_empty() {
                    let issue = attrs.and_then(|a| a.get("issue")).filter(|i| i.is_object());
                    let state = issue.and_then(|i| i.get("state")).and_then(Value::as_str);
                    let reason = issue.and_then(|i| i.get("stateReason")).and_then(Value::as_str);
                    let (status, category) = match (state, reason) {
                        (Some("open"), _) => (json!("open"), json!("indeterminate")),
                        (Some("closed"), Some("not-planned")) => (json!("not-planned"), json!("new")),
                        (Some("closed"), _) => (json!("closed"), json!("done")),
                        _ => (Value::Null, Value::Null),
                    };
                    tickets.push(json!({ "kind": "github", "key": key, "status": status, "category": category }));
                }
            }
            // Même ordre que l'éditeur (`imageSource.ts`) : la pièce jointe, sinon l'adresse.
            Some("image") if image.is_none() => {
                let attachment = attr("attachment");
                let reference = if is_attachment_id(attachment) {
                    attachment
                } else {
                    attr("src")
                };
                *image = preview_image(reference);
            }
            // Une pièce jointe n'est qu'un identifiant : rien d'autre ne s'affiche.
            Some("attachment")
                if image.is_none() && attr("mime").starts_with("image/") && is_attachment_id(attr("id")) =>
            {
                *image = Some(Value::String(attr("id").to_owned()));
            }
            Some("text") if text.chars().count() < PREVIEW_TEXT => {
                if let Some(t) = object.get("text").and_then(Value::as_str) {
                    if !text.is_empty() && !text.ends_with(' ') {
                        text.push(' ');
                    }
                    text.push_str(t.trim());
                }
            }
            _ => {}
        }
        if let Some(children) = object.get("content") {
            walk(children, found);
        }
    }
    walk(content, &mut found);
    let Found {
        done,
        total,
        tickets,
        text,
        image,
    } = found;
    let text: String = text.chars().take(PREVIEW_TEXT).collect();
    if total == 0 && tickets.is_empty() && text.is_empty() && image.is_none() {
        return None;
    }
    let mut out = Map::new();
    if total > 0 {
        out.insert("tasks".into(), json!([done, total]));
    }
    if !tickets.is_empty() {
        out.insert("tickets".into(), Value::Array(tickets));
    }
    if !text.is_empty() {
        out.insert("text".into(), Value::String(text));
    }
    if let Some(image) = image {
        out.insert("image".into(), image);
    }
    Some(Value::Object(out))
}

/// Ce que l'aperçu relève en parcourant le contenu.
#[derive(Default)]
struct Found {
    done: u32,
    total: u32,
    tickets: Vec<Value>,
    text: String,
    image: Option<Value>,
}

/// Longueur du texte d'un aperçu, en caractères.
const PREVIEW_TEXT: usize = 200;

/// Longueur d'une adresse d'image recopiée dans l'aperçu ; au-delà, `image: true`.
const PREVIEW_IMAGE_URL: usize = 2048;

/// Image d'un contenu que la carte sait afficher, telle que l'aperçu la porte (même règle que
/// `cardImageKind` dans l'interface, et `isSafeImage` pour les adresses) : la référence d'une pièce
/// jointe ou d'une adresse `https://` courte ; `true` pour une image `data:` sûre ou une adresse plus
/// longue, que la carte lit dans le contenu ; `None` pour une image que la carte ne saurait pas
/// afficher (`http:`, SVG `data:`, adresse mal formée), passée au profit de la suivante.
fn preview_image(reference: &str) -> Option<Value> {
    if is_attachment_id(reference) {
        return Some(Value::String(reference.to_owned()));
    }
    let head: String = reference.chars().take(20).collect::<String>().to_ascii_lowercase();
    if head.starts_with("https://") {
        // Longueur comptée comme dans l'interface (unités UTF-16 de JavaScript).
        return Some(if reference.encode_utf16().count() <= PREVIEW_IMAGE_URL {
            Value::String(reference.to_owned())
        } else {
            Value::Bool(true)
        });
    }
    const SAFE_DATA: [&str; 6] = [
        "data:image/png;",
        "data:image/jpeg;",
        "data:image/jpg;",
        "data:image/gif;",
        "data:image/webp;",
        "data:image/avif;",
    ];
    SAFE_DATA
        .iter()
        .any(|prefix| head.starts_with(prefix))
        .then_some(Value::Bool(true))
}

/// Contenu d'une base pour l'interface (#163) : le contenu riche de chaque ligne est retiré et
/// remplacé par son aperçu (`preview`) ; la fiche le charge à son ouverture.
pub fn light_rows(content: &mut Value) {
    let Some(rows) = content.get_mut("rows").and_then(Value::as_array_mut) else {
        return;
    };
    for row in rows {
        let Some(object) = row.as_object_mut() else { continue };
        if let Some(content) = object.remove("content") {
            if let Some(preview) = preview(&content) {
                object.insert("preview".into(), preview);
            }
        }
    }
}

/// Lignes d'un contenu qu'on peut ranger dans `db_rows` : une base que cette version sait écrire,
/// dont `rows` est une liste d'objets.
fn splittable<'a>(kind: &PageKind, schema: u16, content: &'a Value) -> Option<&'a Vec<Value>> {
    if *kind != PageKind::Database || !content::is_writable(kind, schema) {
        return None;
    }
    let rows = content.get("rows")?.as_array()?;
    rows.iter().all(Value::is_object).then_some(rows)
}

/// Une ligne de la base porte un aperçu.
fn has_preview(content: &Value) -> bool {
    content
        .get("rows")
        .and_then(Value::as_array)
        .is_some_and(|rows| rows.iter().any(|row| row.get("preview").is_some()))
}

/// Retire l'aperçu (`preview`) des lignes d'une base, qui ne s'enregistre jamais.
fn strip_previews(content: &mut Value) {
    let Some(rows) = content.get_mut("rows").and_then(Value::as_array_mut) else {
        return;
    };
    for row in rows {
        if let Some(object) = row.as_object_mut() {
            object.remove("preview");
        }
    }
}

fn splittable_mut<'a>(kind: &PageKind, schema: u16, content: &'a mut Value) -> Option<&'a mut Vec<Value>> {
    splittable(kind, schema, content)?;
    content.get_mut("rows")?.as_array_mut()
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
        let rows = self.stored_rows_with_content(&page.id)?;
        if !rows.is_empty() {
            let rows: Vec<Value> = rows
                .iter()
                .map(|(data, content)| {
                    let mut row: Value = serde_json::from_str(data).unwrap_or(Value::Null);
                    if let (Some(content), Some(object)) = (content, row.as_object_mut()) {
                        object.insert("content".into(), serde_json::from_str(content).unwrap_or(Value::Null));
                    }
                    row
                })
                .collect();
            page.content["rows"] = Value::Array(rows);
        }
        Ok(())
    }

    /// Lignes enregistrées avec leur contenu riche (JSON bruts), dans l'ordre.
    pub(crate) fn stored_rows_with_content(&self, page_id: &str) -> Result<Vec<(String, Option<String>)>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT data, content FROM db_rows WHERE page_id = ?1 ORDER BY position")?;
        let rows = stmt.query_map([page_id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Contenu riche d'une ligne (`None` : pas de contenu, ou ligne inconnue).
    pub fn row_content(&self, page_id: &str, row_id: &str) -> Result<Option<Value>> {
        let stored: Option<Option<String>> = self
            .conn
            .query_row(ROW_CONTENT_SQL, params![page_id, row_id], |r| r.get(0))
            .optional()?;
        if let Some(content) = stored {
            return Ok(content.and_then(|c| serde_json::from_str(&c).ok()));
        }
        // Lignes gardées dans le JSON de la base (lignes inhabituelles) : lues là.
        let page = self.get_page(page_id)?;
        Ok(page
            .content
            .get("rows")
            .and_then(Value::as_array)
            .and_then(|rows| {
                rows.iter()
                    .find(|r| r.get("id").and_then(Value::as_str) == Some(row_id))
            })
            .and_then(|row| row.get("content").cloned()))
    }

    /// Contenu riche de chaque ligne qui en a, par identifiant (exports).
    pub fn row_contents(&self, page_id: &str) -> Result<HashMap<String, Value>> {
        let page = self.get_page(page_id)?;
        Ok(page
            .content
            .get("rows")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|row| {
                let id = row.get("id")?.as_str()?.to_owned();
                let content = row.get("content").filter(|c| c.is_object())?.clone();
                Some((id, content))
            })
            .collect())
    }

    /// Lignes de base qui ont un contenu, sous la forme `<base>/<ligne>` : un import d'un export
    /// Notion plus récent ne refait pas de leur fichier une page (lot R1.5, `notion::export::plan`).
    /// Une ligne sans identifiant texte n'en est pas.
    pub fn rows_with_content(&self) -> Result<std::collections::HashSet<String>> {
        let mut stmt = self.conn.prepare(concat!(
            "SELECT page_id, ",
            row_id_sql!(),
            " FROM db_rows WHERE content IS NOT NULL"
        ))?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)))?;
        let mut keys = std::collections::HashSet::new();
        for row in rows {
            if let (page, Some(row)) = row? {
                keys.insert(format!("{page}/{row}"));
            }
        }
        Ok(keys)
    }

    /// Enregistre le contenu riche d'une ligne (`None` : l'efface) et renvoie son aperçu. Passe
    /// par l'écriture de la base : seule cette ligne est réécrite et réindexée.
    pub fn set_row_content(&self, page_id: &str, row_id: &str, content: Option<Value>) -> Result<Option<Value>> {
        // Base d'un schéma que cette version ne connaît pas : aucune de ses fiches n'est réécrite.
        let (kind, schema) = self.kind_and_schema(page_id)?;
        if !content::is_writable(&kind, schema) {
            return Err(CoreError::ReadOnlyContent(page_id.to_owned()));
        }
        // Version automatique d'avant (V1.2) : au plus une toutes les 10 minutes par base.
        self.auto_version(page_id)?;
        if let Some(content) = &content {
            content::validate(&PageKind::Document, content).map_err(|e| CoreError::InvalidContent {
                page: page_id.to_owned(),
                reason: e.0,
            })?;
        }
        let preview = content.as_ref().and_then(preview);
        self.transaction(|s| {
            let (found, unusual) = s.stored_row(page_id, row_id)?;
            let Some((position, data)) = found else {
                return s.set_inline_row_content(page_id, row_id, content);
            };
            s.conn.execute(
                "UPDATE db_rows SET content = ?3 WHERE page_id = ?1 AND position = ?2",
                params![page_id, position, content.as_ref().map(Value::to_string)],
            )?;
            s.row_written(page_id, row_id, (&kind, schema), &data, content.as_ref(), unusual)?;
            Ok(preview)
        })
    }

    /// Ligne rangée dans `db_rows`, par son identifiant : sa position et son JSON (la première,
    /// s'il y en a deux), et si la base a des lignes inhabituelles. Trouvée par l'index des
    /// identifiants, sans relire les autres. Lignes inhabituelles : celles dont les liens ne sont
    /// pas dans `row_links`, une autre ligne au même identifiant (seule la première est écrite) ou
    /// une ligne sans identifiant qui a un contenu (ses liens sont au nom de la base).
    fn stored_row(&self, page_id: &str, row_id: &str) -> Result<(Option<(i64, String)>, bool)> {
        let mut stmt = self.conn.prepare_cached(ROWS_WITH_ID_SQL)?;
        let same: Vec<(i64, String)> = stmt
            .query_map(params![page_id, row_id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<std::result::Result<_, _>>()?;
        let without_id: bool = self
            .conn
            .prepare_cached(ROW_WITHOUT_ID_SQL)?
            .query_row([page_id], |r| r.get(0))?;
        let unusual = same.len() > 1 || without_id;
        Ok((same.into_iter().next(), unusual))
    }

    /// Après l'écriture ciblée d'une ligne ou de son contenu, dans la même transaction : la date
    /// et le schéma de la base, puis la recherche, les liens et les tâches de cette ligne.
    fn row_written(
        &self,
        page_id: &str,
        row_id: &str,
        (kind, schema): (&PageKind, u16),
        data: &str,
        content: Option<&Value>,
        unusual: bool,
    ) -> Result<()> {
        // La base a changé (synchronisation, récents) ; une image en pièce jointe dans cette
        // fiche la fait passer au schéma 2 (ADR 0020 §7), les autres fiches n'étant pas relues.
        self.conn.execute(
            "UPDATE pages SET updated_at = ?2, content_schema = ?3 WHERE id = ?1",
            params![
                page_id,
                chrono::Utc::now().to_rfc3339(),
                content::schema_after(kind, schema, content),
            ],
        )?;
        // Recherche : le bloc de cette ligne ; liens : ceux des contenus des fiches.
        let properties: Value = self
            .conn
            .query_row(
                "SELECT json_extract(content, '$.properties') FROM pages WHERE id = ?1",
                [page_id],
                |r| r.get::<_, Option<String>>(0),
            )?
            .and_then(|p| serde_json::from_str(&p).ok())
            .unwrap_or(Value::Null);
        let mut row: Value = serde_json::from_str(data).unwrap_or(Value::Null);
        if let (Some(content), Some(object)) = (content, row.as_object_mut()) {
            object.insert("content".into(), content.clone());
        }
        self.index_search_row(page_id, properties.as_array().map_or(&[], Vec::as_slice), &row)?;
        if unusual {
            // Lignes inhabituelles : toute la base est relue, comme avant le lot R1.3.
            self.reindex_links(page_id)?;
            self.reindex_tasks(page_id)?;
        } else {
            // Les liens et les tâches de cette ligne seulement (ADR 0021 §5) : ceux des autres
            // lignes sont déjà dans les index, leur contenu n'est pas relu.
            self.index_row_links(page_id, row_id, content)?;
            self.index_row_tasks(page_id, row_id, content)?;
        }
        Ok(())
    }

    /// Déplace une image entre le contenu d'une ligne et sa couverture ([`row_image`]) : la ligne
    /// et son contenu sont lus, changés et écrits dans **une** transaction. Refusé, sans rien
    /// écrire, si la couverture n'est plus celle attendue, si l'image à retirer n'est plus là, ou
    /// si une image disparaissait ; une ligne gardée dans le JSON de sa base (lignes
    /// inhabituelles) n'est pas prise en charge.
    ///
    /// Une image intégrée (`data:`) que le geste écrirait sort d'abord en pièce jointe, dans
    /// `attachments_dir` ([`row_image::lighten_gesture`]) : le fichier est écrit avant la
    /// transaction, et retiré si elle échoue.
    pub fn move_row_image(
        &self,
        page_id: &str,
        row_id: &str,
        mv: &row_image::RowImageMove,
        attachments_dir: &Path,
    ) -> Result<row_image::RowImageMoved> {
        let (kind, schema) = self.kind_and_schema(page_id)?;
        if kind != PageKind::Database || !content::is_writable(&kind, schema) {
            return Err(CoreError::ReadOnlyContent(page_id.to_owned()));
        }
        let subject = format!("{page_id}/{row_id}");
        let mut mv = mv.clone();
        let mut created = Vec::new();
        let written = row_image::lighten_gesture(&mut mv.cover, &mut mv.put, attachments_dir, &subject, &mut created)
            .and_then(|aliases| self.write_row_image(page_id, row_id, &mv, &aliases, (&kind, schema), &subject));
        if written.is_err() {
            crate::lighten::remove_created(&created);
        }
        written
    }

    /// L'écriture de [`move_row_image`](Self::move_row_image), images intégrées déjà sorties.
    fn write_row_image(
        &self,
        page_id: &str,
        row_id: &str,
        mv: &row_image::RowImageMove,
        aliases: &[(String, String)],
        (kind, schema): (&PageKind, u16),
        subject: &str,
    ) -> Result<row_image::RowImageMoved> {
        /// La ligne et son contenu après le geste, prêts à écrire.
        struct Checked {
            position: i64,
            row: Value,
            content: Option<Value>,
            unusual: bool,
            /// Bloc image réellement entré dans le contenu, et doubles du bloc qu'« Annuler » remettrait.
            applied: row_image::Applied,
            /// Une image intégrée de la ligne enregistrée sort en pièce jointe (une conversion).
            converts: bool,
        }
        // Le geste est vérifié avant la version d'avant : un refus ne laisse rien derrière lui.
        let check = |s: &SqliteStore| -> Result<Checked> {
            let (found, unusual) = s.stored_row(page_id, row_id)?;
            let (position, data) = found.ok_or_else(|| CoreError::PageNotFound(subject.to_owned()))?;
            let stored: Option<String> = s.conn.query_row(
                "SELECT content FROM db_rows WHERE page_id = ?1 AND position = ?2",
                params![page_id, position],
                |r| r.get(0),
            )?;
            let mut row: Value = serde_json::from_str(&data)?;
            // Le contenu donné par l'interface (`over`), s'il y en a un, remplace celui-ci dans `apply`.
            let mut content: Option<Value> = stored.map(|c| serde_json::from_str(&c)).transpose()?;
            // Lu avant `over` : ce qui est enregistré. Un geste rejoué, dont la ligne a déjà la pièce
            // jointe, ne convertit rien (une fiche ouverte peut encore porter l'ancienne `data:`).
            let before = row_image::refs(&row, content.as_ref());
            let converts = aliases.iter().any(|(from, _)| before.contains(from));
            // `apply` vérifie aussi la forme du contenu écrit.
            let applied = row_image::apply_with(&mut row, &mut content, mv, aliases, subject)?;
            Ok(Checked {
                position,
                row,
                content,
                unusual,
                applied,
                converts,
            })
        };
        check(self)?;
        self.transaction(|s| {
            let Checked {
                position,
                mut row,
                content,
                unusual,
                applied,
                converts,
            } = check(s)?;
            // La version d'avant est dans la transaction : un échec de l'écriture ne la laisse pas.
            if converts {
                // Une image intégrée sort du contenu : c'est une conversion, qui laisse toujours
                // une version d'avant, versions automatiques actives ou non (ADR 0020 §4), comme
                // « Alléger les pages ».
                s.create_version(page_id, crate::versions::VersionOrigin::BeforeConvert, None)?;
            } else {
                // Version automatique d'avant (V1.2) : au plus une toutes les 10 minutes par base.
                s.auto_version(page_id)?;
            }
            if let Some(object) = row.as_object_mut() {
                let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
                object.insert("updatedAt".into(), Value::String(now));
            }
            let data = row.to_string();
            s.conn.execute(
                "UPDATE db_rows SET data = ?3, content = ?4 WHERE page_id = ?1 AND position = ?2",
                params![page_id, position, data, content.as_ref().map(Value::to_string)],
            )?;
            s.row_written(page_id, row_id, (kind, schema), &data, content.as_ref(), unusual)?;
            Ok(row_image::RowImageMoved {
                preview: content.as_ref().and_then(preview),
                row,
                content,
                put: applied.put,
                twins: applied.twins,
            })
        })
    }

    /// Ligne gardée dans le JSON de la base (lignes inhabituelles) : la base est réécrite.
    fn set_inline_row_content(&self, page_id: &str, row_id: &str, content: Option<Value>) -> Result<Option<Value>> {
        let preview = content.as_ref().and_then(preview);
        let mut page = self.get_page(page_id)?;
        let row = page
            .content
            .get_mut("rows")
            .and_then(Value::as_array_mut)
            .and_then(|rows| {
                rows.iter_mut()
                    .find(|r| r.get("id").and_then(Value::as_str) == Some(row_id))
            })
            .and_then(Value::as_object_mut)
            .ok_or_else(|| CoreError::PageNotFound(format!("{page_id}/{row_id}")))?;
        row.insert("content".into(), content.unwrap_or(Value::Null));
        self.update_page(
            page_id,
            crate::model::PagePatch {
                content: Some(page.content),
                ..Default::default()
            },
        )?;
        Ok(preview)
    }

    /// Migration n° 12 : les notes en texte des lignes rangées deviennent leur contenu riche, en
    /// une transaction, après la sauvegarde d'avant migration. La recherche des bases touchées
    /// est recalculée (le texte cherché ne change pas, la source si).
    pub(crate) fn convert_row_notes_if_needed(&self) -> Result<()> {
        if self.get_setting(ROW_NOTES_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let rows: Vec<(String, i64, String)> = {
                let mut stmt = s.conn.prepare(
                    "SELECT page_id, position, data FROM db_rows WHERE json_extract(data, '$.notes') IS NOT NULL",
                )?;
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            let mut pages = std::collections::BTreeSet::new();
            for (page_id, position, data) in rows {
                let Ok(mut row) = serde_json::from_str::<Value>(&data) else {
                    continue;
                };
                let Some(object) = row.as_object_mut() else { continue };
                let notes = object.remove("notes");
                let content = notes
                    .as_ref()
                    .and_then(Value::as_str)
                    .filter(|n| !n.is_empty())
                    .map(|n| notes_to_doc(n).to_string());
                s.conn.execute(
                    "UPDATE db_rows SET data = ?3, content = coalesce(content, ?4)
                     WHERE page_id = ?1 AND position = ?2",
                    params![page_id, position, row.to_string(), content],
                )?;
                pages.insert(page_id);
            }
            for page_id in pages {
                s.reindex_search(&page_id)?;
                s.reindex_links(&page_id)?;
            }
            s.conn.execute("DELETE FROM settings WHERE key = ?1", [ROW_NOTES_KEY])?;
            Ok(())
        })
    }

    /// Range dans `db_rows` les lignes des bases qui les gardent dans leur JSON alors que cette
    /// version sait les ranger. C'est l'état d'une base reçue au schéma 2 par une version d'Inkoi
    /// qui ne connaissait que le schéma 1 (ADR 0020 §7) : elle l'a gardée entière, en lecture
    /// seule. Une fois Inkoi à jour, rien ne la réécrit tant qu'on ne la modifie pas ; ses lignes
    /// resteraient hors de `db_rows`, que lisent la recherche d'une ligne et les requêtes.
    ///
    /// À l'ouverture de la base, en une transaction. Ce qu'on lit de la page ne change pas, ni sa
    /// date, ni son schéma : rien n'est à synchroniser. Une base dont une ligne n'est pas un
    /// objet garde ses lignes où elles sont, comme avant.
    ///
    /// C'est une écriture que personne n'a demandée : comme une migration, elle est précédée
    /// d'une sauvegarde de la base (`backup`), et sans sauvegarde réussie rien n'est rangé. Le
    /// rangement est d'abord essayé à blanc, dans une transaction annulée : la sauvegarde n'est
    /// faite que pour un rangement qui aboutit. Sans cela, un rangement qui échouerait à chaque
    /// lancement ferait une sauvegarde à chaque lancement, et la rotation (`BACKUPS_KEPT`)
    /// chasserait les sauvegardes d'avant migration.
    ///
    /// Renvoie la sauvegarde faite (`None` : rien à ranger, ou sauvegarde non demandée).
    pub(crate) fn settle_inline_rows(&self, backup: RowsBackup<'_>) -> Result<Option<PathBuf>> {
        let inline = self.inline_row_bases()?;
        if inline.is_empty() {
            return Ok(None);
        }
        {
            let dry = self.conn.unchecked_transaction()?;
            let tried = self.store_inline_rows(&inline);
            dry.rollback()?;
            tried?;
        }
        let saved = match backup {
            RowsBackup::Into(dir) => Some(self.backup(dir, ROWS_BACKUP_TAG)?),
            RowsBackup::NotNeeded => None,
        };
        self.transaction(|s| s.store_inline_rows(&inline))?;
        Ok(saved)
    }

    /// Bases à ranger par [`settle_inline_rows`] : lignes dans le JSON de la page, toutes des
    /// objets, schéma que cette version sait écrire.
    ///
    /// Le schéma est filtré avant toute lecture du JSON, et par un `CASE`, seule forme dont SQLite
    /// garantit l'ordre d'évaluation : une base d'un schéma encore inconnu garde ses lignes dans
    /// son JSON aussi longtemps qu'Inkoi n'est pas à jour, et ce JSON serait sinon analysé en
    /// entier à chaque lancement.
    fn inline_row_bases(&self) -> Result<Vec<(String, u16)>> {
        let Some(known) = content::current_schema(&PageKind::Database) else {
            return Ok(Vec::new());
        };
        let mut stmt = self.conn.prepare(
            "SELECT p.id, p.content_schema FROM pages p
             WHERE p.kind = 'database'
               AND CASE WHEN p.content_schema > ?1 THEN 0
                   ELSE json_valid(p.content)
                    AND json_type(p.content, '$.rows') = 'array'
                    AND json_array_length(p.content, '$.rows') > 0
                    AND NOT EXISTS (SELECT 1 FROM json_each(p.content, '$.rows') r WHERE r.type <> 'object')
                   END",
        )?;
        let rows = stmt.query_map([known], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Range les lignes de ces bases. À appeler dans une transaction.
    fn store_inline_rows(&self, bases: &[(String, u16)]) -> Result<()> {
        let kind = PageKind::Database;
        for (id, schema) in bases {
            let mut content = self.get_page(id)?.content;
            let Some(diff) = self.store_rows(id, &kind, *schema, &mut content)? else {
                continue;
            };
            self.conn.execute(
                "UPDATE pages SET content = ?2, content_schema = ?3 WHERE id = ?1",
                params![id, content_to_store(&kind, *schema, &content), diff.schema],
            )?;
        }
        Ok(())
    }

    /// Lignes enregistrées d'une base, dans l'ordre (JSON brut).
    #[cfg(test)]
    pub(crate) fn stored_rows(&self, page_id: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT data FROM db_rows WHERE page_id = ?1 ORDER BY position")?;
        let rows = stmt.query_map([page_id], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Range les lignes d'un contenu écrit, après l'écriture de la page (la table la référence).
    /// Seules les lignes qui changent sont réécrites. À appeler dans la transaction de l'écriture.
    /// Renvoie ce qui a changé (`None` : lignes laissées dans le contenu), pour les index, et le
    /// schéma de la base après ces lignes (`RowsDiff::schema`).
    ///
    /// Contenu riche (#163) : une ligne qui porte `content` l'enregistre (`null` l'efface) ; une
    /// ligne sans `content` garde le sien, retrouvé par son identifiant même si elle a changé de
    /// place ; des notes en texte (`notes`, versions d'avant) deviennent son contenu. En retour,
    /// les lignes du contenu portent leur contenu riche (index, page renvoyée).
    pub(crate) fn store_rows(
        &self,
        page_id: &str,
        kind: &PageKind,
        schema: u16,
        content: &mut Value,
    ) -> Result<Option<RowsDiff>> {
        let Some(rows) = splittable_mut(kind, schema, content) else {
            // Rien à ranger (autre type, lignes inhabituelles) : le contenu garde tout, sauf
            // l'aperçu que l'interface renvoie avec chaque ligne, calculé à la lecture et jamais
            // enregistré (il partirait sinon au coffre et dans les exports).
            // Même règle que `content_to_store` : une base d'un schéma inconnu reste telle quelle.
            if *kind == PageKind::Database && content::is_writable(kind, schema) {
                strip_previews(content);
            }
            self.conn.execute("DELETE FROM db_rows WHERE page_id = ?1", [page_id])?;
            return Ok(None);
        };
        let mut diff = RowsDiff {
            schema,
            ..RowsDiff::default()
        };
        let current = self.stored_rows_with_content(page_id)?;
        // Lignes rangées appariées par identifiant (#97, audit lot 4) : une ligne insérée ou
        // retirée au milieu ne réécrit plus toutes les suivantes, elles changent seulement de
        // position. `matched[p]` : ancienne position de la ligne qui est désormais en `p`.
        let (matched, duplicates) = self.realign_rows(page_id, &current, rows)?;
        diff.full = duplicates;
        // Contenus riches gardés, par identifiant de ligne (seules les lignes qui en ont).
        let kept: HashMap<String, &str> = current
            .iter()
            .filter_map(|(data, content)| {
                let content = content.as_deref()?;
                Some((row_id(data)?.into_owned(), content))
            })
            .collect();
        let mut write_data = self.conn.prepare_cached(
            "INSERT INTO db_rows (page_id, position, data) VALUES (?1, ?2, ?3)
             ON CONFLICT(page_id, position) DO UPDATE SET data = excluded.data",
        )?;
        let mut write_content = self
            .conn
            .prepare_cached("UPDATE db_rows SET content = ?3 WHERE page_id = ?1 AND position = ?2")?;
        let mut data = Vec::with_capacity(256);
        for (position, row) in rows.iter_mut().enumerate() {
            let Some(object) = row.as_object_mut() else { continue };
            let explicit = object.remove("content");
            let notes = object.remove("notes");
            object.remove("preview");
            let desired: Option<Value> = match explicit {
                Some(Value::Null) => None,
                Some(value) => {
                    // Seul un contenu écrit peut faire monter le schéma de la base (ADR 0020 §7) :
                    // les lignes sans `content` (toutes, quand l'interface enregistre une cellule)
                    // ne sont pas relues.
                    diff.schema = content::schema_after(kind, diff.schema, Some(&value));
                    Some(value)
                }
                None => match notes.as_ref().and_then(Value::as_str).filter(|n| !n.is_empty()) {
                    Some(notes) => Some(notes_to_doc(notes)),
                    None => object
                        .get("id")
                        .and_then(Value::as_str)
                        .and_then(|id| kept.get(id))
                        .and_then(|c| serde_json::from_str(c).ok()),
                },
            };
            data.clear();
            serde_json::to_writer(&mut data, &*object)?;
            let stored = matched[position].map(|old| &current[old]);
            let data_changed = stored.map(|(d, _)| d.as_bytes()) != Some(data.as_slice());
            if data_changed {
                // `to_writer` écrit de l'UTF-8 valide.
                let text = std::str::from_utf8(&data).unwrap_or_default();
                write_data.execute(params![page_id, position as i64, text])?;
            }
            let desired_text = desired.as_ref().map(Value::to_string);
            let content_changed = desired_text.as_deref() != stored.and_then(|(_, c)| c.as_deref());
            if content_changed {
                write_content.execute(params![page_id, position as i64, desired_text])?;
            }
            if data_changed || content_changed {
                diff.changed.push((position, stored.map(|(d, _)| d.clone())));
            }
            if let Some(desired) = desired {
                object.insert("content".into(), desired);
            }
        }
        let mut claimed = vec![false; current.len()];
        for old in matched.iter().flatten() {
            claimed[*old] = true;
        }
        diff.removed = current
            .iter()
            .zip(&claimed)
            .filter(|(_, claimed)| !**claimed)
            .map(|((d, _), _)| d.clone())
            .collect();
        Ok(Some(diff))
    }

    /// Lignes d'une page avec leur contenu riche dans le JSON (corbeille).
    pub(crate) fn stored_rows_full(&self, page_id: &str) -> Result<Vec<String>> {
        Ok(self
            .stored_rows_with_content(page_id)?
            .into_iter()
            .map(|(data, content)| match content {
                None => data,
                Some(content) => match serde_json::from_str::<Value>(&data) {
                    Ok(Value::Object(mut row)) => {
                        row.insert("content".into(), serde_json::from_str(&content).unwrap_or(Value::Null));
                        Value::Object(row).to_string()
                    }
                    _ => data,
                },
            })
            .collect())
    }

    /// Apparie les lignes rangées (`current`, par position) et les lignes à ranger par leur
    /// identifiant, retire les lignes disparues et déplace les autres à leur nouvelle position.
    /// Les déplacements se font par plages (une insertion décale toutes les suivantes d'un
    /// seul `UPDATE`), en deux temps par des positions négatives pour ne jamais heurter la clé
    /// `(page_id, position)`. Rend, pour chaque nouvelle position, l'ancienne (ou `None` pour
    /// une ligne nouvelle) ; une ligne sans identifiant ou en double est traitée en nouvelle.
    fn realign_rows(
        &self,
        page_id: &str,
        current: &[(String, Option<String>)],
        rows: &[Value],
    ) -> Result<(Vec<Option<usize>>, bool)> {
        // Rangement par position : toujours juste (une ligne déplacée est réécrite à sa nouvelle
        // place), et sans surcoût quand le nombre de lignes ne change pas (cellule modifiée, et
        // même un déplacement, rare). Ligne ajoutée ou retirée : apparier par identifiant, sauf
        // si chaque ligne est restée à sa place (ajout ou retrait à la fin).
        let in_place = rows.len() == current.len()
            || rows.iter().zip(current).all(|(row, (data, _))| {
                row.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| last_id_is(data, id))
            });
        if in_place {
            if current.len() > rows.len() {
                self.conn.execute(
                    "DELETE FROM db_rows WHERE page_id = ?1 AND position >= ?2",
                    params![page_id, rows.len() as i64],
                )?;
            }
            let matched = (0..rows.len()).map(|p| (p < current.len()).then_some(p)).collect();
            return Ok((matched, false));
        }
        let mut by_id: HashMap<Cow<str>, usize> = HashMap::with_capacity(current.len());
        let mut duplicates = false;
        for (old, (data, _)) in current.iter().enumerate() {
            if let Some(id) = row_id(data) {
                duplicates |= by_id.insert(id, old).is_some();
            }
        }
        let mut ids = std::collections::HashSet::with_capacity(rows.len());
        let matched: Vec<Option<usize>> = rows
            .iter()
            .map(|row| {
                let id = row.get("id").and_then(Value::as_str)?;
                duplicates |= !ids.insert(id);
                by_id.remove(id)
            })
            .collect();
        // Cas courant (cellule modifiée, ligne ajoutée à la fin) : rien ne bouge.
        let stays = |(new, old): (usize, &Option<usize>)| old.is_none_or(|old| old == new);
        if matched.iter().enumerate().all(stays) && by_id.values().all(|old| *old >= rows.len()) {
            if current.len() > rows.len() {
                self.conn.execute(
                    "DELETE FROM db_rows WHERE page_id = ?1 AND position >= ?2",
                    params![page_id, rows.len() as i64],
                )?;
            }
            return Ok((matched, duplicates));
        }
        // Lignes disparues : retirées (et leurs positions libérées).
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM db_rows WHERE page_id = ?1 AND position = ?2")?;
        let mut claimed = vec![false; current.len()];
        for old in matched.iter().flatten() {
            claimed[*old] = true;
        }
        for (old, _) in claimed.iter().enumerate().filter(|(_, c)| !**c) {
            delete.execute(params![page_id, old as i64])?;
        }
        // Déplacements groupés en plages d'anciennes positions consécutives au même décalage.
        let mut moves: Vec<(usize, usize)> = matched
            .iter()
            .enumerate()
            .filter_map(|(new, old)| old.filter(|old| *old != new).map(|old| (old, new)))
            .collect();
        moves.sort_unstable();
        let mut park = self.conn.prepare_cached(
            "UPDATE db_rows SET position = -(position + ?4) - 1
             WHERE page_id = ?1 AND position BETWEEN ?2 AND ?3",
        )?;
        let mut start = 0;
        while start < moves.len() {
            let (first_old, first_new) = moves[start];
            let offset = first_new as i64 - first_old as i64;
            let mut end = start;
            while end + 1 < moves.len()
                && moves[end + 1].0 == moves[end].0 + 1
                && moves[end + 1].1 as i64 - moves[end + 1].0 as i64 == offset
            {
                end += 1;
            }
            park.execute(params![page_id, first_old as i64, moves[end].0 as i64, offset])?;
            start = end + 1;
        }
        if !moves.is_empty() {
            self.conn.execute(
                "UPDATE db_rows SET position = -position - 1 WHERE page_id = ?1 AND position < 0",
                [page_id],
            )?;
        }
        Ok((matched, duplicates))
    }

    /// Lignes d'une page, à remettre telles quelles (corbeille) ; le contenu riche d'une ligne
    /// (`content` dans son JSON) retourne dans sa colonne.
    pub(crate) fn restore_rows(&self, page_id: &str, rows: &[String]) -> Result<()> {
        let mut insert = self.conn.prepare_cached(
            "INSERT OR REPLACE INTO db_rows (page_id, position, data, content) VALUES (?1, ?2, ?3, ?4)",
        )?;
        for (position, data) in rows.iter().enumerate() {
            let (data, content) = match serde_json::from_str::<Value>(data) {
                Ok(Value::Object(mut row)) if row.contains_key("content") => {
                    let content = row.remove("content").filter(|c| !c.is_null()).map(|c| c.to_string());
                    (Value::Object(row).to_string(), content)
                }
                _ => (data.clone(), None),
            };
            insert.execute(params![page_id, position as i64, data, content])?;
        }
        Ok(())
    }
}

/// La dernière clé `"id"` du JSON rangé (celle de la ligne : clés dans l'ordre, `cells` avant
/// `id`) vaut-elle `id` ? Lu à rebours sur quelques dizaines d'octets, sans analyser le JSON.
fn last_id_is(data: &str, id: &str) -> bool {
    const KEY: &[u8] = b"\"id\":\"";
    let bytes = data.as_bytes();
    let Some(mut at) = bytes.len().checked_sub(KEY.len()) else {
        return false;
    };
    loop {
        if bytes[at..].starts_with(KEY) {
            let rest = &bytes[at + KEY.len()..];
            return rest.starts_with(id.as_bytes()) && rest.get(id.len()) == Some(&b'"');
        }
        if at == 0 {
            return false;
        }
        at -= 1;
    }
}

/// Identifiant d'une ligne rangée, lu sans analyser le reste de son JSON (emprunté au texte,
/// sauf s'il contient un échappement).
pub(crate) fn row_id(data: &str) -> Option<Cow<'_, str>> {
    #[derive(serde::Deserialize)]
    struct Id<'a> {
        #[serde(borrow)]
        id: Option<Cow<'a, str>>,
    }
    serde_json::from_str::<Id>(data).ok()?.id
}

/// Lignes réécrites par `store_rows` : rang et ancien JSON (`None` : ligne nouvelle), puis les
/// lignes retirées. Les index dérivés (recherche) ne relisent que celles-là.
#[derive(Debug, Default)]
pub(crate) struct RowsDiff {
    pub changed: Vec<(usize, Option<String>)>,
    pub removed: Vec<String>,
    /// Identifiants en double (avant ou après) : l'index de la base est refait en entier.
    pub full: bool,
    /// Schéma de la base après ces lignes (`content::schema_after` sur chaque contenu écrit).
    pub schema: u16,
}

/// JSON à garder dans `pages.content` : sans les lignes rangées dans `db_rows` (`"rows": []`),
/// ni les pages d'un carnet rangées dans `notebook_pages` (`"pages": []`).
pub(crate) fn content_to_store(kind: &PageKind, schema: u16, content: &Value) -> String {
    // Carnets (#2) : leurs pages vont dans `notebook_pages`.
    if let Some(notebook) = crate::notebook_pages::content_to_store(kind, schema, content) {
        return notebook;
    }
    // Tableaux blancs (ADR 0023) : leurs objets vont dans `whiteboard_regions`.
    if let Some(envelope) = crate::whiteboard::content_to_store(kind, schema, content) {
        return envelope;
    }
    if splittable(kind, schema, content).is_none() {
        // Lignes laissées dans le contenu (inhabituelles) : sans l'aperçu que l'interface renvoie
        // avec chaque ligne, calculé à la lecture. Une base d'un schéma inconnu reste telle quelle.
        if *kind == PageKind::Database && content::is_writable(kind, schema) && has_preview(content) {
            let mut content = content.clone();
            strip_previews(&mut content);
            return content.to_string();
        }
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

    /// Une ligne se trouve par l'index de ses identifiants (`db_rows_id`), jamais par un passage
    /// sur sa base. `INDEXED BY` refuse une requête dont l'expression ne serait plus celle de
    /// l'index : ce test le dit avant l'application.
    #[test]
    fn row_lookups_use_the_id_index() {
        let store = SqliteStore::open_in_memory().unwrap();
        for sql in [ROW_CONTENT_SQL, ROWS_WITH_ID_SQL, ROW_WITHOUT_ID_SQL, ROW_DATA_SQL] {
            let plan: Vec<String> = {
                let mut stmt = store.conn.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap();
                let values = ["base", "r1"];
                let values = &values[..stmt.parameter_count()];
                stmt.query_map(rusqlite::params_from_iter(values), |r| r.get::<_, String>(3))
                    .unwrap()
                    .collect::<std::result::Result<_, _>>()
                    .unwrap()
            };
            assert!(
                plan.iter().any(|step| step.contains("USING INDEX db_rows_id")),
                "{sql}\n{plan:?}"
            );
        }
    }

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
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content, edited);
        let mut copy = store.get_page(&id).unwrap();
        copy.id = "copie".into();
        store.import_page(&copy).unwrap();
        assert_eq!(store.get_page("copie").unwrap().content, edited);
        assert_eq!(store.stored_rows("copie").unwrap().len(), 2);
    }

    /// Lignes de la recherche d'une page (bloc, texte), triées.
    fn indexed_rows(store: &SqliteStore, id: &str) -> Vec<(String, String)> {
        let mut stmt = store
            .conn
            .prepare("SELECT block, text FROM search_text WHERE page_id = ?1 AND block LIKE 'r:%' ORDER BY block")
            .unwrap();
        stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    }

    /// Insertions, suppressions et déplacements au milieu (audit, lot 4) : les lignes sont
    /// appariées par identifiant ; après chaque écriture, la base relue, les contenus riches et
    /// l'index de recherche sont ceux d'une base écrite d'un coup.
    #[test]
    fn rows_moved_inserted_or_removed_in_the_middle_keep_everything() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let with_content = |id: &str, name: &str| {
            let mut r = row(id, name);
            r["content"] = doc(&format!("Détail {name}"));
            r
        };
        let mut rows: Vec<Value> = (0..12)
            .map(|i| with_content(&format!("r{i}"), &format!("Ligne {i}")))
            .collect();
        write(&store, &id, content(rows.clone()));
        let mut seed: u64 = 7;
        let mut next = |n: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 33) as usize) % n.max(1)
        };
        for step in 0..80 {
            match step % 5 {
                0 => {
                    let at = next(rows.len() + 1);
                    rows.insert(at, with_content(&format!("n{step}"), &format!("Nouvelle {step}")));
                }
                1 if rows.len() > 2 => {
                    rows.remove(next(rows.len()));
                }
                2 => {
                    let from = next(rows.len());
                    let moved = rows.remove(from);
                    rows.insert(next(rows.len() + 1), moved);
                }
                3 => {
                    let at = next(rows.len());
                    rows[at]["cells"]["t"] = json!(format!("Modifiée {step}"));
                }
                _ => {
                    // Une ligne sans identifiant ; après 40 étapes, des identifiants en double
                    // aussi (lignes et contenus toujours justes).
                    rows.insert(0, json!({ "cells": { "t": format!("Sans id {step}") } }));
                    if step >= 40 {
                        let at = next(rows.len() + 1);
                        let mut copy = rows[next(rows.len())].clone();
                        copy["cells"]["t"] = json!(format!("Double {step}"));
                        rows.insert(at, copy);
                    }
                }
            }
            write(&store, &id, content(rows.clone()));
            let read = store.get_page(&id).unwrap().content;
            assert_eq!(read["rows"], json!(rows), "étape {step}");
            assert_eq!(store.stored_rows(&id).unwrap().len(), rows.len());

            // Index de recherche : comparé tant que les identifiants sont uniques (des doublons,
            // que l'interface ne crée jamais, gardent le comportement d'avant).
            let mut ids = std::collections::HashSet::new();
            if !rows.iter().filter_map(|r| r["id"].as_str()).all(|id| ids.insert(id)) {
                continue;
            }
            let fresh = SqliteStore::open_in_memory().unwrap();
            let other = base(&fresh);
            write(&fresh, &other, content(rows.clone()));
            assert_eq!(indexed_rows(&store, &id), indexed_rows(&fresh, &other), "étape {step}");
        }
    }

    fn doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
    }

    #[test]
    fn row_content_lives_beside_the_row_and_follows_it() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let mut first = row("r1", "Un");
        first["content"] = doc("Détail de un");
        write(&store, &id, content(vec![first, row("r2", "Deux")]));
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Détail de un")));
        assert_eq!(store.row_content(&id, "r2").unwrap(), None);
        // Hors du JSON de la ligne, dans sa colonne.
        let data: String = store
            .conn
            .query_row(
                "SELECT data FROM db_rows WHERE page_id = ?1 AND position = 0",
                [&id],
                |r| r.get(0),
            )
            .unwrap();
        assert!(!data.contains("Détail"));
        // Une écriture sans contenu (l'interface) le garde, même si la ligne change de place.
        write(&store, &id, content(vec![row("r2", "Deux"), row("r1", "Un modifié")]));
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Détail de un")));
        let page = store.get_page(&id).unwrap();
        assert_eq!(page.content["rows"][1]["content"], doc("Détail de un"));
        assert!(page.content["rows"][0].get("content").is_none());
        // `null` l'efface ; une ligne supprimée emporte le sien.
        let mut cleared = row("r1", "Un modifié");
        cleared["content"] = Value::Null;
        write(&store, &id, content(vec![row("r2", "Deux"), cleared]));
        assert_eq!(store.row_content(&id, "r1").unwrap(), None);
    }

    #[test]
    fn old_text_notes_become_rich_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let mut legacy = row("r1", "Un");
        legacy["notes"] = json!("Première ligne\n\nTroisième");
        write(&store, &id, content(vec![legacy]));
        assert_eq!(
            store.row_content(&id, "r1").unwrap(),
            Some(json!({ "type": "doc", "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "Première ligne" }] },
                { "type": "paragraph" },
                { "type": "paragraph", "content": [{ "type": "text", "text": "Troisième" }] }
            ]}))
        );
        assert!(store.get_page(&id).unwrap().content["rows"][0].get("notes").is_none());
        assert_eq!(notes_to_doc("a\r\nb")["content"][1]["content"][0]["text"], json!("b"));
    }

    #[test]
    fn the_preview_names_the_first_image_of_the_content() {
        let cases: Value =
            serde_json::from_str(include_str!("../tests/fixtures/row_preview_image_cases.json")).unwrap();
        for case in cases["cases"].as_array().unwrap() {
            let mut content = case["content"].clone();
            if let Some(long) = case["longSrc"].as_u64() {
                let text = content.to_string().replace("LONGUE", &"a".repeat(long as usize));
                content = serde_json::from_str(&text).unwrap();
            }
            let image = preview(&content)
                .and_then(|p| p.get("image").cloned())
                .unwrap_or(Value::Null);
            let expected = if case["image"] == "$src" {
                content["content"][0]["attrs"]["src"].clone()
            } else {
                case["image"].clone()
            };
            assert_eq!(image, expected, "{}", case["name"]);
        }
    }

    #[test]
    fn the_interface_gets_a_preview_instead_of_the_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        write(&store, &id, content(vec![row("r1", "Un"), row("r2", "Deux")]));
        let rich = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Appeler " }, { "type": "text", "text": "le client" }] },
            { "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": true }, "content": [{ "type": "paragraph" }] },
                { "type": "taskItem", "attrs": { "checked": false }, "content": [{ "type": "paragraph" }] }
            ]},
            { "type": "jiraIssue", "attrs": { "reference": "INK-7", "issue": { "key": "INK-7", "status": { "name": "En cours", "category": "indeterminate" } } } },
            { "type": "githubIssue", "attrs": { "reference": "acme/api#3", "issue": { "state": "closed", "stateReason": "not-planned" } } },
            { "type": "githubIssue", "attrs": { "reference": "acme/api#4", "issue": null } }
        ]});
        let preview = store.set_row_content(&id, "r2", Some(rich.clone())).unwrap().unwrap();
        assert_eq!(
            preview,
            json!({ "tasks": [1, 2], "tickets": [
                { "kind": "jira", "key": "INK-7", "status": "En cours", "category": "indeterminate" },
                { "kind": "github", "key": "acme/api#3", "status": "not-planned", "category": "new" },
                { "kind": "github", "key": "acme/api#4", "status": null, "category": null }
            ], "text": "Appeler le client" })
        );
        let mut light = store.get_page(&id).unwrap().content;
        light_rows(&mut light);
        assert!(light["rows"][1].get("content").is_none());
        assert_eq!(light["rows"][1]["preview"], preview);
        assert!(light["rows"][0].get("preview").is_none());
        // La page renvoyée à l'interface puis réécrite telle quelle ne perd rien.
        write(&store, &id, light);
        assert_eq!(store.row_content(&id, "r2").unwrap(), Some(rich));
        // Recherche et rétroliens lisent le contenu des lignes.
        assert!(store
            .search("client", 5)
            .unwrap()
            .iter()
            .any(|h| h.page_id == id && h.block == "r:r2"));
        let target = base(&store);
        let mention = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "pageMention", "attrs": { "pageId": target, "title": "Base" } }
        ]}]});
        store.set_row_content(&id, "r1", Some(mention)).unwrap();
        assert_eq!(store.backlinks(&target).unwrap(), vec![id.clone()]);
        // Un contenu qui n'est pas un document est refusé.
        assert!(store
            .set_row_content(&id, "r1", Some(json!({ "type": "paragraph" })))
            .is_err());
    }

    #[test]
    fn row_content_survives_the_trash() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let mut first = row("r1", "Un");
        first["content"] = doc("Gardé");
        write(&store, &id, content(vec![first]));
        store.trash_page(&id).unwrap();
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Gardé")));
    }

    /// Lignes de l'ADR 0021 : une icône, une image de couverture et son allure, un dégradé seul,
    /// une ligne sans rien ; et, pour ce que d'autres versions pourraient écrire, une couverture
    /// en objet et un champ inconnu.
    fn rows_with_a_look() -> Vec<Value> {
        let mut image = row("a", "Image");
        image["icon"] = json!("🦊");
        image["cover"] = json!("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg");
        image["coverLook"] = json!({ "y": 30, "height": "large" });
        let mut gradient = row("b", "Dégradé");
        gradient["icon"] = json!("7c1d9a52-4e0b-4f6a-8d2e-5b3c1a9f0e44.png");
        gradient["coverLook"] = json!({ "type": "gradient", "value": "aurore" });
        let mut other = row("d", "Autre version");
        other["cover"] = json!({ "type": "color", "value": "#3f5170", "height": "small" });
        other["futur"] = json!({ "lot": "R1.2", "id": "pas celui de la ligne" });
        vec![image, gradient, row("c", "Sans rien"), other]
    }

    /// Icône et couverture d'une ligne (ADR 0021) : des champs du JSON `data`, que le cœur ne
    /// lit pas et garde tels quels dans tous ses chemins. C'est aussi ce que fait le cœur d'un
    /// appareil resté sur une version d'avant : ce code n'a pas changé avec le lot R1.1.
    #[test]
    fn row_icon_and_cover_are_kept_on_every_path() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let rows = rows_with_a_look();
        let full = content(rows.clone());
        write(&store, &id, full.clone());
        // Lecture : la page entière, et celle qu'ouvre l'interface (aperçu à la place du contenu).
        assert_eq!(store.get_page(&id).unwrap().content, full);
        let mut light = store.get_page(&id).unwrap().content;
        light_rows(&mut light);
        assert_eq!(light, full);
        // Une ligne sans icône ni couverture est rangée sans une clé de plus.
        let stored: Vec<Value> = store
            .stored_rows(&id)
            .unwrap()
            .iter()
            .map(|data| serde_json::from_str(data).unwrap())
            .collect();
        assert_eq!(stored, rows);
        assert_eq!(stored[2], row("c", "Sans rien"));

        // Cellule modifiée, telle que l'interface la renvoie : les autres champs de la ligne restent.
        let mut edited = rows.clone();
        edited[0]["cells"]["t"] = json!("Image renommée");
        edited[0]["updatedAt"] = json!("2026-11-29");
        write(&store, &id, content(edited.clone()));
        assert_eq!(store.get_page(&id).unwrap().content["rows"], json!(edited));

        // Lignes déplacées, une ligne insérée au milieu, une ligne retirée.
        edited.swap(0, 3);
        edited.insert(1, row("e", "Nouvelle"));
        edited.remove(3);
        write(&store, &id, content(edited.clone()));
        assert_eq!(store.get_page(&id).unwrap().content["rows"], json!(edited));

        // Contenu riche enregistré par la fiche : la ligne elle-même n'est pas touchée.
        store.set_row_content(&id, "a", Some(doc("Détail"))).unwrap();
        let mut light = store.get_page(&id).unwrap().content;
        light_rows(&mut light);
        let mut with_preview = edited.clone();
        let at = with_preview.iter().position(|r| r["id"] == "a").unwrap();
        with_preview[at]["preview"] = json!({ "text": "Détail" });
        assert_eq!(light["rows"], json!(with_preview));
        // La base renvoyée par l'interface (aperçu compris) puis relue : rien de perdu.
        write(&store, &id, light);
        let mut expected = edited.clone();
        expected[at]["content"] = doc("Détail");
        assert_eq!(store.get_page(&id).unwrap().content["rows"], json!(expected));

        // Version enregistrée, base vidée de ses icônes, puis version restaurée.
        let version = store
            .create_version(&id, crate::versions::VersionOrigin::Manual, None)
            .unwrap();
        write(&store, &id, content(vec![row("a", "Sans icône")]));
        store.restore_version(&version.id).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content["rows"], json!(expected));

        // Corbeille aller-retour, puis réception par un autre appareil (synchronisation, archive).
        store.trash_page(&id).unwrap();
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content["rows"], json!(expected));
        let other = SqliteStore::open_in_memory().unwrap();
        other.import_page(&store.get_page(&id).unwrap()).unwrap();
        assert_eq!(other.get_page(&id).unwrap().content["rows"], json!(expected));
    }

    /// Image déplacée entre le contenu d'une ligne et sa couverture (`row_image.rs`) : la ligne et
    /// son contenu changent dans une transaction ; un refus, ou un échec au milieu, n'écrit rien.
    #[test]
    fn moving_an_image_between_content_and_cover_is_one_transaction() {
        use crate::row_image::{CoverState, PlacedImage, PutImage, RowImageMove};
        const PHOTO: &str = "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg";
        let store = SqliteStore::open_in_memory().unwrap();
        // Dossier des pièces jointes : rien n'y est écrit, aucune image n'est intégrée ici.
        let files = tempfile::tempdir().unwrap();
        let id = base(&store);
        let image = json!({ "type": "image", "attrs": { "attachment": PHOTO, "caption": "Quais" } });
        let with_image = json!({ "type": "doc", "content": [doc("Avant")["content"][0], image] });
        let mut first = row("r1", "Club photo");
        first["content"] = with_image.clone();
        write(&store, &id, content(vec![first]));
        let data =
            |store: &SqliteStore| -> Value { serde_json::from_str(&store.stored_rows(&id).unwrap()[0]).unwrap() };
        let schema = |store: &SqliteStore| -> u16 {
            store
                .conn
                .query_row("SELECT content_schema FROM pages WHERE id = ?1", [&id], |r| r.get(0))
                .unwrap()
        };
        assert_eq!(schema(&store), 2);
        let to_cover = RowImageMove {
            expect: vec![CoverState::default()],
            take: Some(PlacedImage {
                value: PHOTO.into(),
                path: vec![1],
                optional: false,
            }),
            put: None,
            cover: Some(PHOTO.into()),
            cover_look: Some(json!({ "image": { "caption": "Quais" } })),
            over: None,
        };

        // Refusé (couverture attendue autre) : rien n'est écrit.
        let mut stale = to_cover.clone();
        stale.expect = vec![CoverState {
            cover: json!("autre.png"),
            ..CoverState::default()
        }];
        assert!(matches!(
            store.move_row_image(&id, "r1", &stale, files.path()),
            Err(CoreError::RowImageChanged(_))
        ));
        assert!(data(&store).get("cover").is_none());
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(with_image.clone()));

        // Un échec au milieu de la transaction, après l'écriture de la ligne et de son contenu
        // (date de la base refusée par SQLite) : la transaction défait tout, rien n'est écrit.
        store
            .conn
            .execute_batch(
                "CREATE TEMP TRIGGER refuse_row BEFORE UPDATE OF updated_at ON pages
                 BEGIN SELECT RAISE(ABORT, 'disque plein'); END;",
            )
            .unwrap();
        assert!(store.move_row_image(&id, "r1", &to_cover, files.path()).is_err());
        assert!(data(&store).get("cover").is_none());
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(with_image.clone()));
        store.conn.execute_batch("DROP TRIGGER refuse_row;").unwrap();

        // Le geste : la ligne et son contenu ensemble, rendus tels qu'écrits.
        let moved = store.move_row_image(&id, "r1", &to_cover, files.path()).unwrap();
        assert_eq!(data(&store)["cover"], json!(PHOTO));
        assert_eq!(data(&store)["coverLook"], json!({ "image": { "caption": "Quais" } }));
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Avant")));
        assert_eq!(moved.row, data(&store));
        assert_eq!(moved.content, Some(doc("Avant")));
        assert_eq!(moved.preview, Some(json!({ "text": "Avant" })));
        // Le schéma ne redescend pas (ADR 0020 §7).
        assert_eq!(schema(&store), 2);

        // Retour, puis l'ancien contenu remis par une fiche ouverte : rejoué, l'image revient.
        let node = json!({ "type": "image", "attrs": { "attachment": PHOTO, "caption": "Quais" } });
        let back = RowImageMove {
            expect: vec![
                CoverState {
                    cover: json!(PHOTO),
                    cover_look: json!({ "image": { "caption": "Quais" } }),
                },
                CoverState::default(),
            ],
            take: None,
            put: Some(PutImage {
                node: node.clone(),
                path: vec![1],
                twins: 0,
            }),
            cover: None,
            cover_look: None,
            over: None,
        };
        store.move_row_image(&id, "r1", &back, files.path()).unwrap();
        assert!(data(&store).get("cover").is_none());
        store.set_row_content(&id, "r1", Some(doc("Avant"))).unwrap();
        store.move_row_image(&id, "r1", &back, files.path()).unwrap();
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(with_image.clone()));

        // Le contenu qu'une fiche enregistrait pendant le geste (sans l'image, avec une frappe) :
        // écrit changé par le geste, en une écriture ; l'ancien n'est jamais enregistré seul.
        let typed = json!({ "type": "doc", "content": [doc("Avant")["content"][0], doc("frappe")["content"][0]] });
        let over = RowImageMove {
            over: Some(crate::row_image::Over { content: typed }),
            ..back.clone()
        };
        store.move_row_image(&id, "r1", &over, files.path()).unwrap();
        assert_eq!(
            store.row_content(&id, "r1").unwrap(),
            Some(json!({ "type": "doc", "content": [doc("Avant")["content"][0], node, doc("frappe")["content"][0]] }))
        );
    }

    /// Le compte des doubles du bloc qu'« Annuler » remettrait est rendu avec le geste, sur le
    /// contenu écrit dans la transaction (l'image de la couverture écrite, avec ce qu'elle garde) :
    /// l'interface le renvoie tel quel, sans recompter.
    #[test]
    fn the_twins_of_the_block_to_put_back_come_with_the_row_gesture() {
        use crate::row_image::{CoverState, PlacedImage, PutImage, RowImageMove};
        const PHOTO: &str = "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg";
        let store = SqliteStore::open_in_memory().unwrap();
        let files = tempfile::tempdir().unwrap();
        let id = base(&store);
        let twin = json!({ "type": "image", "attrs": { "attachment": PHOTO, "ratio": 1.5 } });
        let before = json!({ "type": "doc", "content": [twin, doc("milieu")["content"][0], twin] });
        let mut first = row("r1", "Club photo");
        first["content"] = before.clone();
        write(&store, &id, content(vec![first]));
        let look = json!({ "image": { "ratio": 1.5 } });
        let to_cover = RowImageMove {
            expect: vec![CoverState::default()],
            take: Some(PlacedImage {
                value: PHOTO.into(),
                path: vec![0],
                optional: false,
            }),
            put: None,
            cover: Some(PHOTO.into()),
            cover_look: Some(look.clone()),
            over: None,
        };
        let moved = store.move_row_image(&id, "r1", &to_cover, files.path()).unwrap();
        assert_eq!(moved.twins, 1);
        // « Annuler », avec le compte rendu : le bloc revient à côté de son double, une fois.
        let undo = RowImageMove {
            expect: vec![CoverState {
                cover: json!(PHOTO),
                cover_look: look,
            }],
            take: None,
            put: Some(PutImage {
                node: twin.clone(),
                path: vec![0],
                twins: moved.twins,
            }),
            cover: None,
            cover_look: None,
            over: None,
        };
        let back = store.move_row_image(&id, "r1", &undo, files.path()).unwrap();
        assert_eq!(back.put.as_deref(), Some(PHOTO));
        assert_eq!(back.twins, 0);
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(before.clone()));
        let again = RowImageMove {
            expect: vec![CoverState::default()],
            ..undo
        };
        assert_eq!(store.move_row_image(&id, "r1", &again, files.path()).unwrap().put, None);
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(before));
    }

    /// Image intégrée (`data:`, import ancien) dans le contenu d'une fiche : « Mettre en
    /// couverture » aboutit. Le cœur la sort d'abord en pièce jointe, dans la même opération, et
    /// c'est elle que cite la couverture ; si l'écriture échoue, rien ne reste, pas même le fichier.
    #[test]
    fn an_embedded_image_of_a_row_becomes_an_attachment_cover() {
        use crate::row_image::{CoverState, PlacedImage, PutImage, RowImageMove};
        use base64::Engine;
        let store = SqliteStore::open_in_memory().unwrap();
        let files = tempfile::tempdir().unwrap();
        let id = base(&store);
        let png = {
            let picture = image::RgbImage::from_fn(16, 12, |x, y| image::Rgb([x as u8 * 9, y as u8 * 7, 40]));
            let mut out = std::io::Cursor::new(Vec::new());
            picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
            out.into_inner()
        };
        let source = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(&png)
        );
        let embedded = json!({ "type": "image", "attrs": { "src": source, "caption": "Quais" } });
        let with_image = json!({ "type": "doc", "content": [doc("Avant")["content"][0], embedded] });
        let mut first = row("r1", "Importée de Notion");
        first["content"] = with_image.clone();
        write(&store, &id, content(vec![first]));
        let data =
            |store: &SqliteStore| -> Value { serde_json::from_str(&store.stored_rows(&id).unwrap()[0]).unwrap() };
        let listed = |dir: &Path| -> Vec<String> {
            std::fs::read_dir(dir)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .collect()
        };
        // L'interface désigne l'image par ce que le document porte : sa `data:`.
        let to_cover = RowImageMove {
            expect: vec![CoverState::default()],
            take: Some(PlacedImage {
                value: source.clone(),
                path: vec![1],
                optional: false,
            }),
            put: None,
            cover: Some(source.clone()),
            cover_look: Some(json!({ "image": { "caption": "Quais" } })),
            over: None,
        };

        // L'écriture échoue au milieu : la ligne et son contenu sont intacts, le fichier est retiré.
        store
            .conn
            .execute_batch(
                "CREATE TEMP TRIGGER refuse_row BEFORE UPDATE OF updated_at ON pages
                 BEGIN SELECT RAISE(ABORT, 'disque plein'); END;",
            )
            .unwrap();
        assert!(store.move_row_image(&id, "r1", &to_cover, files.path()).is_err());
        assert!(data(&store).get("cover").is_none());
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(with_image.clone()));
        assert!(listed(files.path()).is_empty());
        store.conn.execute_batch("DROP TRIGGER refuse_row;").unwrap();

        // Aucune version tant que rien n'est écrit (versions automatiques coupées, geste refusé).
        assert!(store.list_versions(&id).unwrap().is_empty());
        let moved = store.move_row_image(&id, "r1", &to_cover, files.path()).unwrap();
        // Une conversion laisse toujours une version d'avant, quel que soit le réglage (ADR 0020 §4).
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].origin, crate::versions::VersionOrigin::BeforeConvert);
        // Aucun bloc n'entre dans le contenu : le cœur n'en annonce pas.
        assert_eq!(moved.put, None);
        let cover = moved.row["cover"].as_str().unwrap().to_owned();
        // La couverture est une pièce jointe, jamais une `data:` (ADR 0021 §2) ; le fichier porte l'image.
        assert!(crate::is_attachment_id(&cover) && cover.ends_with(".png"), "{cover}");
        assert_eq!(listed(files.path()), vec![cover.clone()]);
        assert_eq!(std::fs::read(files.path().join(&cover)).unwrap(), png);
        assert_eq!(data(&store)["cover"], json!(cover));
        assert_eq!(data(&store)["coverLook"], json!({ "image": { "caption": "Quais" } }));
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Avant")));
        assert!(!store.stored_rows(&id).unwrap()[0].contains("data:"));

        // Rejoué (une fiche ouverte a remis l'ancien contenu pendant le geste) : même pièce jointe,
        // aucun fichier de plus, et l'image n'est pas à deux endroits.
        let replay = RowImageMove {
            expect: vec![CoverState::default(), CoverState::of(&moved.row)],
            take: Some(PlacedImage {
                value: source.clone(),
                path: vec![1],
                optional: true,
            }),
            over: Some(crate::row_image::Over { content: with_image }),
            ..to_cover.clone()
        };
        let again = store.move_row_image(&id, "r1", &replay, files.path()).unwrap();
        assert_eq!(again.row["cover"], json!(cover));
        assert_eq!(again.content, Some(doc("Avant")));
        assert_eq!(listed(files.path()).len(), 1);
        // Relecture de la PR 570 : la ligne enregistrée a déjà la pièce jointe, la reprise ne
        // convertit rien et ne laisse pas de seconde version « avant une conversion ».
        assert_eq!(store.list_versions(&id).unwrap().len(), 1);

        // Retour dans le contenu : c'est la pièce jointe qui y entre.
        let node = json!({ "type": "image", "attrs": { "attachment": cover, "caption": "Quais" } });
        let back = RowImageMove {
            expect: vec![CoverState::of(&again.row)],
            take: None,
            put: Some(PutImage {
                node: node.clone(),
                path: vec![1],
                twins: 0,
            }),
            cover: None,
            cover_look: None,
            over: None,
        };
        let entered = store.move_row_image(&id, "r1", &back, files.path()).unwrap();
        assert_eq!(entered.put.as_deref(), Some(cover.as_str()));
        // Plus de couverture : aucun bloc à remettre, aucun double compté.
        assert_eq!(entered.twins, 0);
        assert_eq!(
            store.row_content(&id, "r1").unwrap(),
            Some(json!({ "type": "doc", "content": [doc("Avant")["content"][0], node] }))
        );
        // Rejoué alors que le contenu cite déjà l'image : rien n'entre, et le cœur le dit.
        let again = RowImageMove {
            expect: vec![CoverState::default()],
            ..back.clone()
        };
        assert_eq!(store.move_row_image(&id, "r1", &again, files.path()).unwrap().put, None);

        // Relecture de 597b8dd : un bloc `data:` qui entre est d'abord converti, puis compté contre
        // ses doubles, déjà en pièce jointe. La conversion pose ses proportions, que le bloc écrit
        // plus haut n'a pas : il entre une fois. Ensuite son double converti est là : rien n'entre
        // sans double attendu ; avec un, il entre une fois, sans nouveau fichier, et pas deux.
        let embedded = json!({ "type": "image", "attrs": { "src": source, "caption": "Quais" } });
        let put_back = |twins| RowImageMove {
            expect: vec![CoverState::default()],
            take: None,
            put: Some(PutImage {
                node: embedded.clone(),
                path: vec![0],
                twins,
            }),
            cover: None,
            cover_look: None,
            over: None,
        };
        let blocks = |store: &SqliteStore| {
            let content = store.row_content(&id, "r1").unwrap().unwrap();
            content["content"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|block| block["type"] == "image")
                .count()
        };
        let put = |twins| {
            store
                .move_row_image(&id, "r1", &put_back(twins), files.path())
                .unwrap()
                .put
        };
        assert_eq!(put(0).as_deref(), Some(cover.as_str()));
        assert_eq!(blocks(&store), 2);
        assert_eq!(put(0), None);
        assert_eq!(put(1).as_deref(), Some(cover.as_str()));
        assert_eq!(blocks(&store), 3);
        assert_eq!(put(1), None);
        assert_eq!(blocks(&store), 3);
        assert_eq!(listed(files.path()).len(), 1);
        assert!(!store
            .row_content(&id, "r1")
            .unwrap()
            .unwrap()
            .to_string()
            .contains("data:"));
    }

    /// Une base écrite par l'interface avec le contenu d'une ligne (copie d'une ligne, #163) : ce
    /// contenu est vérifié comme celui qu'écrit la fiche (`set_row_content`), avant d'écrire quoi
    /// que ce soit. Reçue d'ailleurs (synchronisation, archive), la même base n'est pas refusée.
    #[test]
    fn a_row_content_written_with_its_base_is_validated() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let mut first = row("r1", "Un");
        first["content"] = doc("Gardé");
        write(&store, &id, content(vec![first]));
        let before = store.get_page(&id).unwrap();

        let mut copy = row("r2", "Copie");
        copy["content"] = json!({ "type": "paragraph" });
        let refused = store.update_page(
            &id,
            PagePatch {
                content: Some(content(vec![row("r1", "Un renommé"), copy.clone()])),
                ..Default::default()
            },
        );
        match refused {
            Err(CoreError::InvalidContent { page, reason }) => {
                assert_eq!(page, id);
                assert!(reason.contains("ligne « r2 »"), "{reason}");
            }
            other => panic!("attendu InvalidContent, obtenu {other:?}"),
        }
        // Rien d'écrit : ni le titre changé, ni la ligne ajoutée.
        assert_eq!(store.get_page(&id).unwrap().content, before.content);
        assert_eq!(store.row_content(&id, "r1").unwrap(), Some(doc("Gardé")));

        // Un contenu effacé (`null`) ou un document passent.
        let mut cleared = row("r1", "Un");
        cleared["content"] = Value::Null;
        let mut copied = row("r2", "Copie");
        copied["content"] = doc("Copié");
        write(&store, &id, content(vec![cleared, copied]));
        assert_eq!(store.row_content(&id, "r1").unwrap(), None);
        assert_eq!(store.row_content(&id, "r2").unwrap(), Some(doc("Copié")));

        // Reçue d'un autre appareil : gardée telle quelle.
        let mut received = store.get_page(&id).unwrap();
        received.content["rows"][1]["content"] = json!({ "type": "paragraph" });
        let other = SqliteStore::open_in_memory().unwrap();
        other.import_page(&received).unwrap();
        assert_eq!(
            other.row_content(&id, "r2").unwrap(),
            Some(json!({ "type": "paragraph" }))
        );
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

    /// L'aperçu (`preview`) est calculé à la lecture et n'est jamais enregistré, même pour une base
    /// dont les lignes restent dans le contenu (lignes inhabituelles) ou dont deux lignes ont le
    /// même identifiant : l'interface le renvoie avec chaque ligne.
    #[test]
    fn the_preview_is_never_stored() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store);
        let with_preview = |id: &str| {
            let mut r = row(id, "Un");
            r["preview"] = json!({ "text": "Note", "image": "https://exemple.fr/i.png" });
            r
        };
        for rows in [
            vec![with_preview("a"), json!("pas une ligne")],
            vec![with_preview("a"), with_preview("a")],
        ] {
            write(&store, &id, content(rows));
            assert!(
                !raw(&store, &id).to_string().contains("preview"),
                "{}",
                raw(&store, &id)
            );
            let read = store.get_page(&id).unwrap().content;
            assert!(!read.to_string().contains("preview"), "{read}");
        }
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
