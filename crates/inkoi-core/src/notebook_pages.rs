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
//!
//! **Schéma 3 : pages à taille propre (ADR 0022).** Une page peut porter `size`, sa taille en
//! points ; sans lui, c'est un A4 en portrait. Le champ va dans `meta` avec les autres : ni table
//! ni colonne ne changent. Le carnet passe au schéma 3 dès qu'une de ses pages en porte un
//! (`content::schema_after`) et n'en redescend pas ; il est rangé comme au schéma 2
//! ([`is_stored_schema`]). Une version d'avant le garde entier dans le JSON de sa page, en lecture
//! seule ; à la mise à jour, ses pages sont rangées à l'ouverture
//! ([`SqliteStore::settle_inline_notebooks`]).

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;

use rusqlite::{params, OptionalExtension};
use serde_json::{json, Map, Value};

use crate::error::Result;
use crate::model::{Page, PageKind};
use crate::store::SqliteStore;

/// Schéma des carnets de plusieurs pages : celui d'un carnet neuf, et de tout carnet dont aucune
/// page ne porte sa taille.
pub const NOTEBOOK_SCHEMA: u16 = 2;

/// Carnet dont les pages vont dans `notebook_pages` : tout schéma de carnet de pages que cette
/// version sait écrire (2, et 3 depuis l'ADR 0022). Un schéma plus récent reste entier dans le
/// JSON de sa page, en lecture seule, jusqu'à la mise à jour d'Inkoi.
pub fn is_stored_schema(schema: u16) -> bool {
    crate::content::current_schema(&PageKind::Notebook).is_some_and(|known| (NOTEBOOK_SCHEMA..=known).contains(&schema))
}

/// Largeur d'une page de carnet, en unités de page : la même pour toutes (ADR 0022 §1).
pub const PAGE_WIDTH: f64 = 1000.0;
/// Plus petite hauteur d'une page à taille propre, en unités : le quart d'un A4 en portrait.
pub const MIN_PAGE_HEIGHT: f64 = 354.0;
/// Plus grande hauteur d'une page à taille propre, en unités : le double d'un A4 en portrait.
pub const MAX_PAGE_HEIGHT: f64 = 2828.0;

/// Vérifie la taille propre d'une page (`size`, ADR 0022 §1) : un objet `{ width, height }`, deux
/// nombres finis et strictement positifs, en points, dont le rapport tient la page entre
/// [`MIN_PAGE_HEIGHT`] et [`MAX_PAGE_HEIGHT`]. Renvoie la raison du refus.
///
/// La hauteur comparée aux bornes est celle que l'ADR définit, `1000 × height / width` arrondie
/// au dixième : une page posée exactement à une borne par l'interface n'est pas refusée pour une
/// erreur d'arrondi. C'est la seule règle sur la taille que le cœur connaisse ; il ne calcule
/// aucune mise en page (ADR 0006).
pub fn check_page_size(size: &Value) -> std::result::Result<(), String> {
    let Some(object) = size.as_object() else {
        return Err("« size » doit être un objet { width, height }".into());
    };
    let side = |key: &str| match object.get(key).and_then(Value::as_f64) {
        Some(value) if value.is_finite() && value > 0.0 => Ok(value),
        _ => Err(format!("« size.{key} » doit être un nombre strictement positif")),
    };
    let (width, height) = (side("width")?, side("height")?);
    let units = (PAGE_WIDTH * height / width * 10.0).round() / 10.0;
    if !(MIN_PAGE_HEIGHT..=MAX_PAGE_HEIGHT).contains(&units) {
        return Err(format!(
            "taille hors bornes : une hauteur de {units} unités, pour {MIN_PAGE_HEIGHT} à {MAX_PAGE_HEIGHT}"
        ));
    }
    Ok(())
}

/// Hauteur d'une page sans taille propre, en unités : un A4 en portrait.
const A4_HEIGHT: f64 = 1414.0;
/// Écart à [`A4_HEIGHT`], en unités, sous lequel une page de PDF reste sans taille propre.
const A4_TOLERANCE: f64 = 2.0;

/// Taille à poser sur une page créée depuis une page de PDF de `width` × `height` points (taille
/// affichée, rotation comprise) : la règle de l'interface (`sizeForPdf`,
/// `src/features/ink/pageSize.ts`, ADR 0022 § 1 et lot 4), pour un import écrit par le cœur
/// (GoodNotes, #559). Les deux côtés lisent la même suite de cas
/// (`tests/fixtures/pdf_page_size_cases.json`).
///
/// `None` : la page reste sans `size` (proportions d'un A4 en portrait à 2 unités près, ou
/// dimensions illisibles). Sinon, la taille du PDF dans les bornes, ou la plus petite page à la
/// borne qui le contient à sa taille réelle, toujours acceptée par [`check_page_size`].
pub fn size_for_pdf(width: f64, height: f64) -> Option<(f64, f64)> {
    let positive = |n: f64| n.is_finite() && n > 0.0;
    if !positive(width) || !positive(height) {
        return None;
    }
    let units = (PAGE_WIDTH * height / width * 10.0).round() / 10.0;
    if (units - A4_HEIGHT).abs() <= A4_TOLERANCE {
        return None;
    }
    let ceil_points = |n: f64| (n * 100.0 - 1e-6).ceil() / 100.0;
    let size = if (MIN_PAGE_HEIGHT..=MAX_PAGE_HEIGHT).contains(&units) {
        (width, height)
    } else if units > MAX_PAGE_HEIGHT {
        (ceil_points(height * PAGE_WIDTH / MAX_PAGE_HEIGHT), height)
    } else {
        (width, ceil_points(width * MIN_PAGE_HEIGHT / PAGE_WIDTH))
    };
    check_page_size(&json!({ "width": size.0, "height": size.1 }))
        .is_ok()
        .then_some(size)
}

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

/// Étiquette de la sauvegarde qui précède le rangement des pages à l'ouverture
/// ([`SqliteStore::settle_inline_notebooks`]) : `notylus-<date>-<n°>-before-notebook-pages.db`.
pub(crate) const NOTEBOOKS_BACKUP_TAG: &str = "before-notebook-pages";

/// Carnets à reprendre à l'ouverture de la base ([`SqliteStore::notebooks_to_settle`]).
#[derive(Default)]
pub(crate) struct NotebooksToSettle {
    /// Carnets du schéma 1, à convertir.
    pub(crate) v1: Vec<String>,
    /// Carnets dont les pages sont restées dans le JSON de la page, avec leur schéma.
    pub(crate) inline: Vec<(String, u16)>,
    /// Tableaux blancs dont les objets sont restés dans le JSON de la page (ADR 0023 §4).
    pub(crate) whiteboards: Vec<String>,
}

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

/// Carnet dont les pages vont dans `notebook_pages` : schéma rangé ([`is_stored_schema`]),
/// `pages` liste d'objets.
fn split_pages<'a>(kind: &PageKind, schema: u16, content: &'a Value) -> Option<&'a Vec<Value>> {
    if *kind != PageKind::Notebook || !is_stored_schema(schema) {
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
        if page.kind != PageKind::Notebook || !is_stored_schema(page.schema) {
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
        // Tableau blanc (ADR 0023 §3) : son enveloppe et le résumé de ses régions, sans leurs
        // objets. Resté entier dans son JSON, il est rendu en entier, comme les autres pages.
        if stored.page.kind == PageKind::Whiteboard {
            let mut page = self.readable_without_assembly(stored)?;
            self.light_whiteboard(&mut page)?;
            return Ok(page);
        }
        if stored.page.kind != PageKind::Notebook || !is_stored_schema(stored.page.schema) {
            let mut page = self.get_page(id)?;
            if page.kind == PageKind::Database {
                crate::db_rows::light_rows(&mut page.content);
            }
            return Ok(page);
        }
        let mut page = self.readable_without_assembly(stored)?;
        if !matches!(page.content.get("pages"), Some(Value::Array(inline)) if inline.is_empty()) {
            // Pages restées dans le JSON (carnet gardé entier par une version d'avant et pas
            // encore rangé, page qui n'est pas un objet) : rendues avec tous leurs tracés. La
            // lecture à la demande les chercherait dans la table, qui ne les a pas, ou qui en a
            // d'anciens.
            count_strokes(&mut page.content);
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

    /// Taille propre de la page `page_id` telle qu'elle est en base (`None` : page absente, ou sans
    /// `size`). Lue seulement pour une taille que [`crate::content::validate_page_sizes`] refuse.
    pub(crate) fn stored_page_size(&self, notebook_id: &str, page_id: &str) -> Result<Option<Value>> {
        let meta: Option<String> = self
            .conn
            .prepare_cached("SELECT meta FROM notebook_pages WHERE notebook_id = ?1 AND id = ?2")?
            .query_row(params![notebook_id, page_id], |r| r.get(0))
            .optional()?;
        Ok(meta
            .and_then(|meta| serde_json::from_str::<Value>(&meta).ok())
            .and_then(|mut meta| meta.get_mut("size").map(Value::take)))
    }

    /// Range dans `notebook_pages` les pages des carnets qui les gardent dans leur JSON alors que
    /// cette version sait les ranger. C'est l'état d'un carnet reçu au schéma 3 par une version
    /// d'Inkoi qui ne connaissait que le schéma 2 (ADR 0022 §4) : elle l'a gardé entier, en lecture
    /// seule, à côté des lignes qu'il avait peut-être déjà dans la table, restées celles d'avant.
    /// Une fois Inkoi à jour, rien ne le réécrit tant qu'on ne le modifie pas, alors que
    /// l'interface lit les tracés d'une page dans la table ([`Self::notebook_pages`]) et
    /// qu'enregistrer une page sans ses tracés garde ceux de la table : sans ce rangement, elle
    /// afficherait puis enregistrerait d'anciens tracés à la place de ceux du carnet.
    ///
    /// À l'ouverture de la base, en une transaction. Le JSON de la page fait foi : ses pages
    /// remplacent les lignes d'avant. Ce qu'on lit du carnet ne change pas, ni sa date, ni son
    /// schéma : rien n'est à synchroniser.
    ///
    /// Comme pour les lignes d'une base ([`Self::settle_inline_rows`]), c'est une écriture que
    /// personne n'a demandée : elle est précédée d'une sauvegarde de la base (`backup`), et sans
    /// sauvegarde réussie rien n'est rangé. Le rangement est d'abord essayé à blanc, dans une
    /// transaction annulée : la sauvegarde n'est faite que pour un rangement qui aboutit.
    ///
    /// `inline` : les carnets à ranger, trouvés par [`Self::notebooks_to_settle`]. Renvoie la
    /// sauvegarde faite (`None` : rien à ranger, ou sauvegarde non demandée).
    pub(crate) fn settle_inline_notebooks(
        &self,
        inline: &[(String, u16)],
        backup: crate::db_rows::RowsBackup<'_>,
    ) -> Result<Option<PathBuf>> {
        if inline.is_empty() {
            return Ok(None);
        }
        {
            let dry = self.conn.unchecked_transaction()?;
            let tried = self.store_inline_notebooks(inline);
            dry.rollback()?;
            tried?;
        }
        let saved = match backup {
            crate::db_rows::RowsBackup::Into(dir) => Some(self.backup(dir, NOTEBOOKS_BACKUP_TAG)?),
            crate::db_rows::RowsBackup::NotNeeded => None,
        };
        self.transaction(|s| s.store_inline_notebooks(inline))?;
        Ok(saved)
    }

    /// Carnets à reprendre à l'ouverture de la base, trouvés en un seul parcours de `pages` (la
    /// table n'a pas d'index par type : chaque parcours coûte environ 3 ms sur la base de
    /// référence, docs/PERFORMANCE.md) :
    ///
    /// - `v1` : carnets du schéma 1, à convertir ([`Self::upgrade_notebooks`]) ;
    /// - `inline` : carnets à ranger par [`Self::settle_inline_notebooks`], avec leur schéma. Pages
    ///   dans le JSON de la page, toutes des objets, schéma que cette version range
    ///   ([`is_stored_schema`]) ;
    /// - `whiteboards` : tableaux blancs à ranger par [`Self::settle_inline_whiteboards`].
    ///
    /// Chaque condition est une branche d'un `CASE`, seule forme dont SQLite garantit l'ordre
    /// d'évaluation. Le schéma est donc filtré avant toute lecture du JSON : un carnet d'un schéma
    /// encore inconnu garde ses pages dans son JSON aussi longtemps qu'Inkoi n'est pas à jour, et
    /// ce JSON, tracés compris, serait sinon analysé en entier à chaque lancement. Et aucune
    /// fonction JSON ne reçoit un contenu illisible, qu'elle refuserait par une erreur. Un carnet
    /// rangé ne garde que `"pages": []`.
    pub(crate) fn notebooks_to_settle(&self) -> Result<NotebooksToSettle> {
        let known = crate::content::current_schema(&PageKind::Notebook).unwrap_or(NOTEBOOK_SCHEMA);
        let boards = crate::content::current_schema(&PageKind::Whiteboard).unwrap_or(crate::content::FIRST_SCHEMA);
        // Les tableaux blancs sont cherchés dans le même parcours (ADR 0023 §4) : ceux dont le
        // JSON garde un objet qui se range dans une région (tout sauf un cadre ou un connecteur,
        // comme `whiteboard::holds_inline_items`). Un tableau rangé ne garde que son enveloppe.
        let mut stmt = self.conn.prepare(
            "SELECT p.id, p.content_schema, p.kind FROM pages p
             WHERE CASE
                 WHEN p.kind = 'notebook' THEN
                     CASE WHEN p.content_schema = 1 THEN 1
                          WHEN p.content_schema NOT BETWEEN ?1 AND ?2 THEN 0
                          WHEN NOT json_valid(p.content) THEN 0
                          WHEN json_type(p.content, '$.pages') IS NOT 'array' THEN 0
                          WHEN json_array_length(p.content, '$.pages') = 0 THEN 0
                          ELSE NOT EXISTS (SELECT 1 FROM json_each(p.content, '$.pages') e WHERE e.type <> 'object')
                     END
                 WHEN p.kind = 'whiteboard' THEN
                     CASE WHEN p.content_schema > ?3 THEN 0
                          WHEN NOT json_valid(p.content) THEN 0
                          WHEN json_type(p.content, '$.items') IS NOT 'array' THEN 0
                          ELSE EXISTS (
                              SELECT 1 FROM json_each(p.content, '$.items') e
                              WHERE e.type = 'object'
                                AND (json_type(e.value, '$.type') IS NOT 'text'
                                     OR json_extract(e.value, '$.type') NOT IN ('frame', 'connector')))
                     END
                 ELSE 0
             END",
        )?;
        let rows = stmt.query_map([NOTEBOOK_SCHEMA, known, boards], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, u16>(1)?, r.get::<_, String>(2)?))
        })?;
        let mut found = NotebooksToSettle::default();
        for row in rows {
            let (id, schema, kind) = row?;
            if kind == "whiteboard" {
                found.whiteboards.push(id);
            } else if schema == 1 {
                found.v1.push(id);
            } else {
                found.inline.push((id, schema));
            }
        }
        Ok(found)
    }

    /// Range les pages du carnet `id` si elles sont restées dans son JSON, avant une écriture
    /// demandée (enregistrement, fusion reçue, corbeille) : le rangement de l'ouverture n'a pas pu
    /// se faire (sauvegarde impossible), ou le carnet revient d'une corbeille d'avant. Écrire sans
    /// ranger laisserait à une page envoyée sans ses tracés ceux d'une ancienne ligne, ou aucun.
    /// À appeler dans la transaction de l'écriture ; sans effet pour toute autre page.
    pub(crate) fn settle_inline_notebook(&self, page: &Page) -> Result<()> {
        let inline = split_pages(&page.kind, page.schema, &page.content).is_some_and(|pages| !pages.is_empty());
        if inline {
            self.store_inline_notebooks(&[(page.id.clone(), page.schema)])?;
        }
        Ok(())
    }

    /// [`Self::settle_inline_notebook`] pour la page `id` telle qu'elle est en base (retour de la
    /// corbeille). Un contenu illisible reste tel quel.
    pub(crate) fn settle_inline_notebook_at(&self, id: &str) -> Result<()> {
        let (kind, schema) = self.kind_and_schema(id)?;
        if kind != PageKind::Notebook || !is_stored_schema(schema) {
            return Ok(());
        }
        let raw: String = self
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
        let inline = serde_json::from_str::<Value>(&raw)
            .is_ok_and(|content| split_pages(&kind, schema, &content).is_some_and(|pages| !pages.is_empty()));
        if inline {
            self.store_inline_notebooks(&[(id.to_owned(), schema)])?;
        }
        Ok(())
    }

    /// Range les pages de ces carnets. À appeler dans une transaction.
    pub(crate) fn store_inline_notebooks(&self, notebooks: &[(String, u16)]) -> Result<()> {
        let kind = PageKind::Notebook;
        for (id, schema) in notebooks {
            let raw: String = self
                .conn
                .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
            let content: Value = serde_json::from_str(&raw)?;
            // Rien à ranger (pages déjà dans la table, ou qui ne sont pas des objets) : surtout
            // ne pas vider la table.
            if !split_pages(&kind, *schema, &content).is_some_and(|pages| !pages.is_empty()) {
                continue;
            }
            let Some(stored) = content_to_store(&kind, *schema, &content) else {
                continue;
            };
            // Le JSON fait foi : les lignes d'avant partent, tracés compris (une page du JSON
            // sans `strokes` n'en a pas, elle ne reprend pas ceux d'une ancienne ligne).
            self.conn
                .execute("DELETE FROM notebook_pages WHERE notebook_id = ?1", [id])?;
            self.store_notebook_pages(id, &kind, *schema, &content)?;
            self.conn
                .execute("UPDATE pages SET content = ?2 WHERE id = ?1", params![id, stored])?;
        }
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
        self.upgrade_notebooks_found(&ids)
    }

    /// [`Self::upgrade_notebooks`] pour les carnets `ids`, déjà trouvés par
    /// [`Self::notebooks_to_settle`].
    pub(crate) fn upgrade_notebooks_found(&self, ids: &[String]) -> Result<usize> {
        if ids.is_empty() {
            return Ok(0);
        }
        self.transaction(|s| {
            let mut count = 0;
            for id in ids {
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

/// Carnet rendu à l'interface après une écriture : tracés retirés, sauf ceux de la première page.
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

/// Carnet ouvert par l'interface quand ses pages sont encore dans le JSON : chaque page garde ses
/// tracés et reçoit leur nombre, comme une page déjà chargée.
fn count_strokes(content: &mut Value) {
    let Some(pages) = content.get_mut("pages").and_then(Value::as_array_mut) else {
        return;
    };
    for page in pages.iter_mut() {
        let Some(object) = page.as_object_mut() else { continue };
        let count = object.get("strokes").and_then(Value::as_array).map_or(0, Vec::len);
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

    /// Pages restées dans le JSON : rien n'est à lire à la demande, tout est rendu.
    #[test]
    fn pages_left_in_the_json_keep_their_strokes_for_the_interface() {
        let mut content = json!({ "pages": [
            { "id": "a", "strokes": [1, 2] },
            { "id": "b", "strokes": [3], "paper": "dots" },
            "pas une page"
        ]});
        count_strokes(&mut content);
        assert_eq!(
            content,
            json!({ "pages": [
                { "id": "a", "strokes": [1, 2], "strokeCount": 2 },
                { "id": "b", "strokes": [3], "paper": "dots", "strokeCount": 1 },
                "pas une page"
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

    /// Page dupliquée (#666) : l'interface fait la copie et l'écrit par l'enregistrement
    /// ordinaire. Les deux règles du cœur dont elle dépend : une page écrite sans `strokes` garde
    /// les siens (la page d'origine), et une page neuve n'a que ceux qu'on lui envoie (la copie
    /// part donc avec les siens, lus avant : `duplicatePage`, `notebookPages.ts`).
    #[test]
    fn a_duplicated_page_is_stored_after_its_source_which_keeps_its_strokes() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = notebook(&store);
        let pdf = json!({ "ref": "planificateur.pdf", "page": 4, "width": 841.89, "height": 595.28 });
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "a", "strokes": [stroke(1)] },
                { "id": "b", "pdf": pdf, "strokes": [stroke(2), stroke(3)] },
                { "id": "c", "strokes": [stroke(4)] }
            ]}),
        );
        // La copie de « b », juste après elle, avec ses tracés sous d'autres identifiants ; les
        // autres pages partent sans les leurs.
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "a", "strokeCount": 1 },
                { "id": "b", "pdf": pdf, "strokeCount": 2 },
                { "id": "b2", "pdf": pdf, "strokes": [stroke(12), stroke(13)] },
                { "id": "c", "strokeCount": 1 }
            ]}),
        );
        assert_eq!(
            store.get_page(&id).unwrap().content["pages"],
            json!([
                { "id": "a", "strokes": [stroke(1)] },
                { "id": "b", "pdf": pdf, "strokes": [stroke(2), stroke(3)] },
                { "id": "b2", "pdf": pdf, "strokes": [stroke(12), stroke(13)] },
                { "id": "c", "strokes": [stroke(4)] }
            ])
        );
        // Chacune a sa ligne : effacer un tracé de la copie ne touche pas la page d'origine.
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "a", "strokeCount": 1 },
                { "id": "b", "pdf": pdf, "strokeCount": 2 },
                { "id": "b2", "pdf": pdf, "strokes": [stroke(13)] },
                { "id": "c", "strokeCount": 1 }
            ]}),
        );
        let found = store.notebook_pages(&id, &["b".into(), "b2".into()]).unwrap();
        assert_eq!(found["b"], json!([stroke(2), stroke(3)]));
        assert_eq!(found["b2"], json!([stroke(13)]));
        // Ce que l'interface ne doit pas faire : une copie envoyée sans tracés, avec leur seul
        // nombre (page jamais affichée, copiée sans les lire), est une page neuve et vide.
        write(
            &store,
            &id,
            json!({ "pages": [
                { "id": "a", "strokeCount": 1 },
                { "id": "b", "pdf": pdf, "strokeCount": 2 },
                { "id": "b3", "pdf": pdf, "strokeCount": 2 },
                { "id": "c", "strokeCount": 1 }
            ]}),
        );
        let light = store.get_page_light(&id).unwrap().content;
        assert_eq!(light["pages"][1]["strokeCount"], json!(2));
        assert_eq!(light["pages"][2], json!({ "id": "b3", "pdf": pdf, "strokeCount": 0 }));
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
