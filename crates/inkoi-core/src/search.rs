//! Recherche plein texte (#5) : index FTS5, une ligne par bloc.
//!
//! `search_text` garde le texte cherché : le titre de chaque page (bloc `''`, tenu par des
//! déclencheurs sur `pages`), chaque bloc de premier niveau d'un document (`bN`) et chaque ligne
//! d'une base (`r:<id>`). L'index `search` (FTS5, `unicode61 remove_diacritics 2` : sans accents
//! ni casse) en est le reflet, tenu par d'autres déclencheurs. Enregistrer une page ne réécrit que
//! les blocs qui ont changé ; la recherche classe par bm25 et renvoie un extrait surligné.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::database::js_string;
use crate::db_rows::RowsDiff;
use crate::error::Result;
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Début et fin d'un passage trouvé dans un extrait (caractères de contrôle : jamais dans un
/// texte saisi, et sans HTML à interpréter côté interface).
pub const MARK_START: char = '\u{1}';
pub const MARK_END: char = '\u{2}';

/// Migration n° 10 : texte cherché, index FTS5 à contenu externe et leurs déclencheurs, titres
/// de toutes les pages ; le texte des blocs est calculé à l'ouverture (`core.searchReindex`).
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE search_text (
        id       INTEGER PRIMARY KEY,
        page_id  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        block    TEXT NOT NULL,
        text     TEXT NOT NULL
    );
    CREATE INDEX search_text_page ON search_text(page_id, block);
    CREATE VIRTUAL TABLE search USING fts5(
        text, content = 'search_text', content_rowid = 'id',
        tokenize = 'unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER search_text_insert AFTER INSERT ON search_text BEGIN
        INSERT INTO search (rowid, text) VALUES (new.id, new.text);
    END;
    CREATE TRIGGER search_text_delete AFTER DELETE ON search_text BEGIN
        INSERT INTO search (search, rowid, text) VALUES ('delete', old.id, old.text);
    END;
    CREATE TRIGGER search_text_update AFTER UPDATE OF text ON search_text BEGIN
        INSERT INTO search (search, rowid, text) VALUES ('delete', old.id, old.text);
        INSERT INTO search (rowid, text) VALUES (new.id, new.text);
    END;
    CREATE TRIGGER search_page_insert AFTER INSERT ON pages BEGIN
        INSERT INTO search_text (page_id, block, text) VALUES (new.id, '', new.title);
    END;
    CREATE TRIGGER search_page_title AFTER UPDATE OF title ON pages BEGIN
        UPDATE search_text SET text = new.title WHERE page_id = new.id AND block = '';
    END;
    INSERT INTO search_text (page_id, block, text) SELECT id, '', title FROM pages;
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.searchReindex', 'true');
"#;

const REINDEX_KEY: &str = "core.searchReindex";

/// Un passage cherchable d'une page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Block {
    pub block: String,
    pub text: String,
}

/// Texte cherché d'une page, bloc par bloc (titre à part).
pub fn extract(kind: &PageKind, content: &Value) -> Vec<Block> {
    match kind {
        PageKind::Document => document_blocks(content),
        PageKind::Database => database_blocks(content),
        PageKind::Project => project_blocks(content),
        _ => Vec::new(),
    }
}

const INLINE: [&str; 7] = [
    "text",
    "footnote",
    "pageMention",
    "personMention",
    "dateMention",
    "hardBreak",
    "mathInline",
];

fn attr<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    node.get("attrs").and_then(|a| a.get(key)).filter(|v| !v.is_null())
}

/// Texte d'un nœud : les éléments en ligne bout à bout, les blocs séparés par une espace.
fn plain(node: &Value, out: &mut String) {
    match node.get("type").and_then(Value::as_str).unwrap_or_default() {
        "text" => out.push_str(node.get("text").and_then(Value::as_str).unwrap_or_default()),
        "pageMention" => out.push_str(&attr(node, "title").map(js_string).unwrap_or_default()),
        "personMention" => {
            out.push('@');
            out.push_str(&attr(node, "name").map(js_string).unwrap_or_default());
        }
        "hardBreak" => out.push(' '),
        // Note de bas de page (L1.1) : son texte est cherché avec le bloc qui l'appelle.
        "footnote" => {
            out.push(' ');
            for child in attr(node, "content").and_then(Value::as_array).into_iter().flatten() {
                plain(child, out);
            }
            out.push(' ');
        }
        "image" => out.push_str(&attr(node, "caption").map(js_string).unwrap_or_default()),
        "attachment" => out.push_str(&attr(node, "name").map(js_string).unwrap_or_default()),
        // Transcription d'une note vocale (#322) : ses phrases, bout à bout.
        "transcript" => {
            for segment in attr(node, "segments").and_then(Value::as_array).into_iter().flatten() {
                out.push_str(segment.get("text").and_then(Value::as_str).unwrap_or_default());
                out.push(' ');
            }
        }
        // Recettes (D7.5) : chaque ingrédient (unité et texte), chaque étape.
        "ingredients" | "steps" => {
            for item in attr(node, "items").and_then(Value::as_array).into_iter().flatten() {
                for key in ["unit", "text"] {
                    if let Some(text) = item.get(key).and_then(Value::as_str).filter(|t| !t.is_empty()) {
                        out.push_str(text);
                        out.push(' ');
                    }
                }
            }
        }
        // Bloc diagramme (#123) : le texte de ses formes, puis celui de ses connecteurs.
        "diagram" => {
            let diagram = attr(node, "diagram");
            for key in ["nodes", "edges"] {
                for item in diagram
                    .and_then(|d| d.get(key))
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                {
                    for field in ["text", "label"] {
                        if let Some(text) = item.get(field).and_then(Value::as_str).filter(|t| !t.is_empty()) {
                            out.push_str(text);
                            out.push(' ');
                        }
                    }
                }
            }
        }
        // Encart de fichiers (#295) : son titre, puis le nom de ses fichiers.
        "fileBox" => {
            out.push_str(&attr(node, "title").map(js_string).unwrap_or_default());
            children(node, out);
        }
        _ => children(node, out),
    }
}

fn children(node: &Value, out: &mut String) {
    for child in node.get("content").and_then(Value::as_array).into_iter().flatten() {
        let inline = child
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|t| INLINE.contains(&t));
        if !inline {
            out.push(' ');
        }
        plain(child, out);
        if !inline {
            out.push(' ');
        }
    }
}

fn collapse(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn document_blocks(content: &Value) -> Vec<Block> {
    let blocks = content
        .get("content")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    blocks
        .iter()
        .enumerate()
        .filter_map(|(index, node)| {
            let mut text = String::new();
            plain(node, &mut text);
            let text = collapse(&text);
            (!text.is_empty()).then(|| Block {
                block: format!("b{index}"),
                text,
            })
        })
        .collect()
}

/// Projet (C2.1) : sa description (`d`), puis chaque jalon nommé (`m:<id>`).
fn project_blocks(content: &Value) -> Vec<Block> {
    let mut blocks = Vec::new();
    let description = collapse(content.get("description").and_then(Value::as_str).unwrap_or_default());
    if !description.is_empty() {
        blocks.push(Block {
            block: "d".into(),
            text: description,
        });
    }
    for milestone in content
        .get("milestones")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let (Some(id), Some(title)) = (
            milestone.get("id").and_then(Value::as_str),
            milestone.get("title").and_then(Value::as_str),
        ) else {
            continue;
        };
        let text = collapse(title);
        if !text.is_empty() {
            blocks.push(Block {
                block: format!("m:{id}"),
                text,
            });
        }
    }
    blocks
}

fn database_blocks(content: &Value) -> Vec<Block> {
    let empty = Vec::new();
    let properties = content.get("properties").and_then(Value::as_array).unwrap_or(&empty);
    let rows = content.get("rows").and_then(Value::as_array).unwrap_or(&empty);
    rows.iter().filter_map(|row| row_block(properties, row)).collect()
}

/// Texte d'une ligne de base : ses cellules dans l'ordre des propriétés, puis ses notes (bases
/// d'avant #163) ou son contenu riche.
fn row_block(properties: &[Value], row: &Value) -> Option<Block> {
    let option_name = |property: &Value, id: &Value| -> String {
        property
            .get("options")
            .and_then(Value::as_array)
            .and_then(|options| options.iter().find(|o| o.get("id") == Some(id)))
            .and_then(|o| o.get("name"))
            .map(js_string)
            .unwrap_or_default()
    };
    let cells = row
        .get("cells")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(Map::new);
    let mut parts: Vec<String> = Vec::new();
    for property in properties {
        let Some(value) = property
            .get("id")
            .and_then(Value::as_str)
            .and_then(|id| cells.get(id))
            .filter(|v| !v.is_null())
        else {
            continue;
        };
        let text = match property.get("type").and_then(Value::as_str).unwrap_or_default() {
            "select" => option_name(property, value),
            "multiSelect" => value
                .as_array()
                .map(|ids| {
                    ids.iter()
                        .map(|id| option_name(property, id))
                        .filter(|n| !n.is_empty())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default(),
            "checkbox" | "formula" => String::new(),
            _ => js_string(value),
        };
        let text = collapse(&text);
        if !text.is_empty() {
            parts.push(text);
        }
    }
    if let Some(notes) = row.get("notes").and_then(Value::as_str).map(collapse) {
        if !notes.is_empty() {
            parts.push(notes);
        }
    }
    // Contenu riche de la ligne (#163) : son texte, bloc après bloc.
    if let Some(content) = row.get("content").filter(|c| c.is_object()) {
        let text = collapse(
            &extract(&PageKind::Document, content)
                .into_iter()
                .map(|b| b.text)
                .collect::<Vec<_>>()
                .join(" "),
        );
        if !text.is_empty() {
            parts.push(text);
        }
    }
    let id = row.get("id").and_then(Value::as_str)?;
    (!parts.is_empty()).then(|| Block {
        block: format!("r:{id}"),
        text: parts.join(" · "),
    })
}

/// Un résultat : la page, le passage le mieux classé et son extrait.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub page_id: String,
    /// Espace de la page (E1.3, ADR 0017).
    pub space_id: String,
    /// `''` : titre ; `bN` : N-ième bloc d'un document ; `r:<id>` : ligne d'une base.
    pub block: String,
    /// Extrait, passages trouvés entre [`MARK_START`] et [`MARK_END`].
    pub snippet: String,
    /// Ligne trouvée (`r:<id>`, ADR 0021) : son titre et son icône, pour l'afficher comme une
    /// page. Absente pour un autre passage, ou pour une ligne gardée dans le JSON de la base.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row: Option<SearchRow>,
}

/// Ligne d'une base dans un résultat de recherche (ADR 0021).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRow {
    /// Titre de la ligne (`''` sans titre).
    pub title: String,
    /// Icône de la ligne : emoji, pièce jointe ou adresse.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// Ligne d'une base proposée à la citation (`[[`, ADR 0021 §5) : son adresse, son titre, son icône.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowHit {
    pub page_id: String,
    pub row_id: String,
    /// Titre de la ligne (`''` sans titre).
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
}

/// Requête FTS5 à partir d'une saisie libre : chaque mot entre guillemets (aucun opérateur
/// interprété), le dernier en préfixe pour chercher pendant la frappe. `None` sans mot.
pub fn fts_query(input: &str) -> Option<String> {
    let words: Vec<String> = input
        .split_whitespace()
        .map(|w| w.replace('"', ""))
        .filter(|w| w.chars().any(char::is_alphanumeric))
        .collect();
    let last = words.len().checked_sub(1)?;
    Some(
        words
            .iter()
            .enumerate()
            .map(|(i, w)| {
                if i == last {
                    format!("\"{w}\"*")
                } else {
                    format!("\"{w}\"")
                }
            })
            .collect::<Vec<_>>()
            .join(" "),
    )
}

impl SqliteStore {
    /// Remplace le texte cherché d'une page (hors titre) ; seuls les blocs changés sont réécrits.
    pub(crate) fn index_search(&self, page_id: &str, kind: &PageKind, content: &Value) -> Result<()> {
        // Dernier bloc d'un même nom gardé, comme avant (une ligne en double dans une base).
        let wanted: HashMap<String, String> = extract(kind, content).into_iter().map(|b| (b.block, b.text)).collect();
        let current: Vec<(i64, String, String)> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT id, block, text FROM search_text WHERE page_id = ?1 AND block <> ''")?;
            let rows = stmt.query_map([page_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        // 1. Blocs inchangés (même nom, même texte) : rien à écrire.
        let mut placed: HashSet<&str> = HashSet::new();
        let mut free: Vec<&(i64, String, String)> = Vec::new();
        for row in &current {
            let (_, block, text) = row;
            if wanted.get(block) == Some(text) && placed.insert(block.as_str()) {
                continue;
            }
            free.push(row);
        }
        // 2. Blocs au même texte sous un autre nom (#5, audit lot 4) : un paragraphe ajouté en
        //    tête décale le rang de tous les suivants. Seul leur nom change, et le déclencheur
        //    de l'index plein texte ne suit que le texte : rien n'est réindexé.
        let mut by_text: HashMap<&str, Vec<usize>> = HashMap::new();
        for (i, (_, _, text)) in free.iter().enumerate() {
            by_text.entry(text.as_str()).or_default().push(i);
        }
        let mut used = vec![false; free.len()];
        let mut rename = self
            .conn
            .prepare_cached("UPDATE search_text SET block = ?2 WHERE id = ?1")?;
        let mut missing: Vec<(&str, &str)> = Vec::new();
        for (block, text) in &wanted {
            if placed.contains(block.as_str()) {
                continue;
            }
            match by_text.get_mut(text.as_str()).and_then(Vec::pop) {
                Some(i) => {
                    used[i] = true;
                    rename.execute(params![free[i].0, block])?;
                }
                None => missing.push((block, text)),
            }
        }
        // 3. Le reste : textes changés réécrits sur les lignes libres, puis ajouts ou retraits.
        let mut spare = free.iter().zip(&used).filter(|(_, used)| !**used).map(|(row, _)| row.0);
        let mut update = self
            .conn
            .prepare_cached("UPDATE search_text SET block = ?2, text = ?3 WHERE id = ?1")?;
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO search_text (page_id, block, text) VALUES (?1, ?2, ?3)")?;
        for (block, text) in missing {
            match spare.next() {
                Some(id) => update.execute(params![id, block, text])?,
                None => insert.execute(params![page_id, block, text])?,
            };
        }
        let mut delete = self.conn.prepare_cached("DELETE FROM search_text WHERE id = ?1")?;
        for id in spare {
            delete.execute([id])?;
        }
        Ok(())
    }

    /// Base dont seules quelques lignes ont changé (`RowsDiff`, propriétés inchangées) : seules
    /// ces lignes sont réindexées, au lieu des 20 000.
    pub(crate) fn index_search_rows(&self, page_id: &str, content: &Value, diff: &RowsDiff) -> Result<()> {
        let empty = Vec::new();
        let properties = content.get("properties").and_then(Value::as_array).unwrap_or(&empty);
        let rows = content.get("rows").and_then(Value::as_array).unwrap_or(&empty);
        let old_id = |data: &str| -> Option<String> {
            serde_json::from_str::<Value>(data)
                .ok()?
                .get("id")
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        let new_ids: HashSet<String> = diff
            .changed
            .iter()
            .filter_map(|(position, _)| rows.get(*position)?.get("id")?.as_str().map(str::to_owned))
            .collect();
        let gone = diff
            .changed
            .iter()
            .filter_map(|(_, old)| old.as_deref())
            .chain(diff.removed.iter().map(String::as_str))
            .filter_map(old_id)
            .filter(|id| !new_ids.contains(id));
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM search_text WHERE page_id = ?1 AND block = ?2")?;
        for id in gone {
            delete.execute(params![page_id, format!("r:{id}")])?;
        }
        let mut update = self
            .conn
            .prepare_cached("UPDATE search_text SET text = ?3 WHERE page_id = ?1 AND block = ?2")?;
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO search_text (page_id, block, text) VALUES (?1, ?2, ?3)")?;
        for (position, _) in &diff.changed {
            let Some(row) = rows.get(*position) else { continue };
            let Some(id) = row.get("id").and_then(Value::as_str) else {
                continue;
            };
            let key = format!("r:{id}");
            match row_block(properties, row) {
                Some(block) => {
                    if update.execute(params![page_id, key, block.text])? == 0 {
                        insert.execute(params![page_id, key, block.text])?;
                    }
                }
                None => {
                    delete.execute(params![page_id, key])?;
                }
            }
        }
        Ok(())
    }

    /// Une seule ligne de base réindexée (contenu de sa fiche enregistré, #163).
    pub(crate) fn index_search_row(&self, page_id: &str, properties: &[Value], row: &Value) -> Result<()> {
        let Some(id) = row.get("id").and_then(Value::as_str) else {
            return Ok(());
        };
        let key = format!("r:{id}");
        match row_block(properties, row) {
            Some(block) => {
                let updated = self.conn.execute(
                    "UPDATE search_text SET text = ?3 WHERE page_id = ?1 AND block = ?2",
                    params![page_id, key, block.text],
                )?;
                if updated == 0 {
                    self.conn.execute(
                        "INSERT INTO search_text (page_id, block, text) VALUES (?1, ?2, ?3)",
                        params![page_id, key, block.text],
                    )?;
                }
            }
            None => {
                self.conn.execute(
                    "DELETE FROM search_text WHERE page_id = ?1 AND block = ?2",
                    params![page_id, key],
                )?;
            }
        }
        Ok(())
    }

    /// Recalcule le texte cherché d'une page enregistrée (restauration). Contenu illisible : rien.
    pub(crate) fn reindex_search(&self, page_id: &str) -> Result<()> {
        match self.get_page_stored(page_id) {
            Ok(page) => self.index_search(page_id, &page.kind, &page.content),
            Err(crate::CoreError::CorruptContent(_)) => self.index_search(page_id, &PageKind::Folder, &Value::Null),
            Err(e) => Err(e),
        }
    }

    /// Après la migration n° 10 : texte de toutes les pages, une fois.
    pub(crate) fn reindex_search_if_needed(&self) -> Result<()> {
        if self.get_setting(REINDEX_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s
                    .conn
                    .prepare("SELECT id FROM pages WHERE kind IN ('database', 'document')")?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                s.reindex_search(&id)?;
            }
            s.conn.execute("DELETE FROM settings WHERE key = ?1", [REINDEX_KEY])?;
            Ok(())
        })
    }

    /// Pages qui contiennent tous les mots de `query` (sans accents ni casse, le dernier en
    /// début de mot), les plus pertinentes d'abord (bm25), au plus `limit` : pour chacune, le
    /// meilleur passage et son extrait.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>> {
        self.search_in(query, limit, None)
    }

    /// [`search`](Self::search) limitée à un espace (E1.3) : `None` cherche dans tous.
    pub fn search_in(&self, query: &str, limit: usize, space: Option<&str>) -> Result<Vec<SearchHit>> {
        let Some(fts) = fts_query(query) else {
            return Ok(Vec::new());
        };
        let mut stmt = self.conn.prepare_cached(
            "SELECT t.page_id, t.block, snippet(search, 0, char(1), char(2), '…', 12), p.space_id
             FROM search JOIN search_text t ON t.id = search.rowid JOIN pages p ON p.id = t.page_id
             WHERE search MATCH ?1 AND (?3 IS NULL OR p.space_id = ?3)
             ORDER BY rank
             LIMIT ?2",
        )?;
        // Plusieurs passages d'une même page : seul le premier (le mieux classé) est gardé.
        let rows = stmt.query_map(params![fts, (limit * 8).min(2000) as i64, space], |r| {
            Ok(SearchHit {
                page_id: r.get(0)?,
                block: r.get(1)?,
                snippet: r.get(2)?,
                space_id: r.get(3)?,
                row: None,
            })
        })?;
        let mut seen = HashSet::new();
        let mut hits = Vec::new();
        for hit in rows {
            let hit = hit?;
            if seen.insert(hit.page_id.clone()) {
                hits.push(hit);
                if hits.len() == limit {
                    break;
                }
            }
        }
        // Lignes trouvées : leur titre et leur icône (ADR 0021). Un seul résultat par page, donc
        // au plus une lecture par base, sur les résultats gardés seulement.
        for hit in &mut hits {
            if let Some(row_id) = hit.block.strip_prefix("r:") {
                hit.row = self.search_row(&hit.page_id, row_id)?;
            }
        }
        Ok(hits)
    }

    /// Lignes de base dont le texte contient tous les mots (le dernier en début de mot), les
    /// mieux classées d'abord. Plusieurs lignes d'une même base, là où [`search`](Self::search)
    /// ne garde qu'un passage par page : c'est ce que « [[ » propose de citer (ADR 0021 §5). Lu
    /// dans l'index, puis un libellé par ligne trouvée ([`row_labels`](Self::row_labels)).
    pub fn search_rows(&self, query: &str, limit: usize) -> Result<Vec<RowHit>> {
        let Some(fts) = fts_query(query) else {
            return Ok(Vec::new());
        };
        let found: Vec<(String, String)> = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT t.page_id, substr(t.block, 3)
                 FROM search JOIN search_text t ON t.id = search.rowid
                 WHERE search MATCH ?1 AND substr(t.block, 1, 2) = 'r:'
                 ORDER BY rank
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![fts, limit as i64], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        let labels = self.row_labels(&found)?;
        Ok(found
            .into_iter()
            .zip(labels)
            // Ligne gardée dans le JSON de sa base (inhabituelle) : pas de libellé, pas proposée.
            .filter_map(|((page_id, row_id), label)| {
                label.map(|label| RowHit {
                    page_id,
                    row_id,
                    title: label.title,
                    icon: label.icon,
                })
            })
            .collect())
    }

    /// Titre et icône de lignes désignées par leur base et leur identifiant (ADR 0021 §5 :
    /// mention, bloc « page », rétrolien), dans l'ordre demandé ; `None` pour une ligne absente.
    /// Un seul appel pour toutes les lignes qu'un document cite : celles d'une même base sont
    /// lues en un passage sur ses lignes rangées, dont seul l'identifiant est analysé.
    pub fn row_labels(&self, rows: &[(String, String)]) -> Result<Vec<Option<SearchRow>>> {
        let mut by_page: std::collections::BTreeMap<&str, Vec<usize>> = Default::default();
        for (index, (page_id, _)) in rows.iter().enumerate() {
            by_page.entry(page_id).or_default().push(index);
        }
        let mut labels = vec![None; rows.len()];
        for (page_id, indices) in by_page {
            // Une seule ligne de cette base : la lecture d'une ligne, qui écarte les autres par
            // `instr`. À partir de deux, un passage sur la base coûte moins que deux lectures
            // (mesuré sur 20 000 lignes : 8,5 ms par lecture, 11,6 ms pour cinquante en un passage).
            if let [index] = indices[..] {
                labels[index] = self.search_row(page_id, &rows[index].1)?;
                continue;
            }
            let mut wanted: std::collections::HashMap<&str, Vec<usize>> = Default::default();
            for index in indices {
                wanted.entry(rows[index].1.as_str()).or_default().push(index);
            }
            let properties: Value = self
                .conn
                .query_row(
                    "SELECT json_extract(content, '$.properties') FROM pages WHERE id = ?1",
                    [page_id],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()?
                .flatten()
                .and_then(|p| serde_json::from_str(&p).ok())
                .unwrap_or(Value::Null);
            let mut stmt = self
                .conn
                .prepare_cached("SELECT data FROM db_rows WHERE page_id = ?1 ORDER BY position")?;
            let mut found = stmt.query([page_id])?;
            let mut left = wanted.len();
            while let Some(stored) = found.next()? {
                let data: String = stored.get(0)?;
                let Some(indices) = crate::db_rows::row_id(&data).and_then(|id| wanted.remove(id.as_ref())) else {
                    continue;
                };
                let label = row_label(&properties, &data);
                for index in indices {
                    labels[index] = Some(label.clone());
                }
                left -= 1;
                if left == 0 {
                    break;
                }
            }
        }
        Ok(labels)
    }

    /// Titre et icône d'une ligne rangée dans `db_rows`.
    fn search_row(&self, page_id: &str, row_id: &str) -> Result<Option<SearchRow>> {
        // `instr` écarte les autres lignes sans analyser leur JSON : `json_extract` ne lit que
        // les rares lignes qui citent cet identifiant (la ligne, ou une relation vers elle).
        let needle = format!("\"id\":{}", Value::from(row_id));
        let mut stmt = self.conn.prepare_cached(
            "SELECT d.data, json_extract(p.content, '$.properties')
             FROM db_rows d JOIN pages p ON p.id = d.page_id
             WHERE d.page_id = ?1 AND instr(d.data, ?3) > 0 AND json_extract(d.data, '$.id') = ?2
             LIMIT 1",
        )?;
        let found: Option<(String, Option<String>)> = stmt
            .query_row(params![page_id, row_id, needle], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let Some((data, properties)) = found else {
            return Ok(None);
        };
        let properties: Value = properties
            .and_then(|p| serde_json::from_str(&p).ok())
            .unwrap_or(Value::Null);
        Ok(Some(row_label(&properties, &data)))
    }
}

/// Titre et icône d'une ligne (`data` : son JSON rangé), d'après les propriétés de sa base.
fn row_label(properties: &Value, data: &str) -> SearchRow {
    let row: Value = serde_json::from_str(data).unwrap_or(Value::Null);
    // Même règle que l'interface (`titleProperty`) : la première propriété `title`, sinon la première.
    let properties = properties.as_array().map_or(&[][..], Vec::as_slice);
    let title = properties
        .iter()
        .find(|p| p.get("type").and_then(Value::as_str) == Some("title"))
        .or_else(|| properties.first())
        .and_then(|p| p.get("id"))
        .and_then(Value::as_str)
        .and_then(|id| row.get("cells")?.get(id)?.as_str())
        .unwrap_or_default()
        .to_owned();
    let icon = row
        .get("icon")
        .and_then(Value::as_str)
        .filter(|icon| !icon.is_empty())
        .map(str::to_owned);
    SearchRow { title, icon }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    fn suite() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/search_cases.json")).unwrap()
    }

    fn blocks(case: &Value) -> Vec<Block> {
        case["expected"]
            .as_array()
            .unwrap()
            .iter()
            .map(|b| Block {
                block: b["block"].as_str().unwrap().into(),
                text: b["text"].as_str().unwrap().into(),
            })
            .collect()
    }

    #[test]
    fn shared_cases_match_the_demo() {
        let suite = suite();
        assert_eq!(
            extract(&PageKind::Document, &suite["document"]["content"]),
            blocks(&suite["document"])
        );
        assert_eq!(
            extract(&PageKind::Database, &suite["database"]["content"]),
            blocks(&suite["database"])
        );
        assert_eq!(
            extract(&PageKind::Project, &suite["project"]["content"]),
            blocks(&suite["project"])
        );
    }

    fn page(store: &SqliteStore, title: &str, kind: PageKind, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        id
    }

    fn found(store: &SqliteStore, query: &str) -> Vec<(String, String)> {
        store
            .search(query, 50)
            .unwrap()
            .into_iter()
            .map(|h| (h.page_id, h.block))
            .collect()
    }

    #[test]
    fn search_follows_every_write() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let doc = page(
            &store,
            "Compte rendu",
            PageKind::Document,
            suite["document"]["content"].clone(),
        );
        let base = page(
            &store,
            "Contrats",
            PageKind::Database,
            suite["database"]["content"].clone(),
        );

        // Sans accents ni casse, dernier mot en préfixe, tous les mots requis.
        assert_eq!(found(&store, "reunion"), [(doc.clone(), "b0".into())]);
        assert_eq!(found(&store, "SCHEMA res"), [(doc.clone(), "b4".into())]);
        assert_eq!(found(&store, "fournisseur article"), [(base.clone(), "r:r1".into())]);
        assert!(found(&store, "reunion fournisseur").is_empty());
        // Titre, extrait surligné, saisie avec guillemets ou opérateurs : sans erreur.
        let hit = &store.search("contra", 10).unwrap();
        assert!(hit.iter().any(|h| h.page_id == base && h.block.is_empty()));
        assert!(store.search("\"devis NEAR(", 10).is_ok());
        assert!(store.search("  ", 10).unwrap().is_empty());
        let snippet = &store.search("budget", 10).unwrap()[0].snippet;
        assert_eq!(snippet, "\u{1}Budget\u{2} Planning");

        // Renommer, modifier, supprimer : l'index suit.
        store
            .update_page(
                &doc,
                PagePatch {
                    title: Some("Bilan annuel".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(found(&store, "bilan"), [(doc.clone(), String::new())]);
        assert!(found(&store, "compte").is_empty());
        let mut content = suite["document"]["content"].clone();
        content["content"][3] = json!({ "type": "paragraph", "content": [{ "type": "text", "text": "Trésorerie" }] });
        store
            .update_page(
                &doc,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(found(&store, "budget").is_empty());
        assert_eq!(found(&store, "tresorerie"), [(doc.clone(), "b3".into())]);
        store.trash_page(&doc).unwrap();
        assert!(found(&store, "tresorerie").is_empty());
        store.trash_restore(&doc, None).unwrap();
        assert_eq!(found(&store, "tresorerie"), [(doc.clone(), "b3".into())]);
        // Reçue d'un autre appareil : indexée aussi.
        let mut copy = store.get_page(&doc).unwrap();
        copy.id = "copie".into();
        store.import_page(&copy).unwrap();
        assert_eq!(found(&store, "tresorerie").len(), 2);
        // L'index FTS5 est cohérent avec son contenu.
        store
            .conn
            .execute("INSERT INTO search (search) VALUES ('integrity-check')", [])
            .unwrap();
    }

    /// Texte indexé d'une page, hors titre, trié.
    fn indexed(store: &SqliteStore, page: &str) -> Vec<Block> {
        let mut stmt = store
            .conn
            .prepare("SELECT block, text FROM search_text WHERE page_id = ?1 AND block <> '' ORDER BY block")
            .unwrap();
        stmt.query_map([page], |r| {
            Ok(Block {
                block: r.get(0)?,
                text: r.get(1)?,
            })
        })
        .unwrap()
        .collect::<std::result::Result<_, _>>()
        .unwrap()
    }

    /// Lignes modifiées, ajoutées, retirées, déplacées, puis option renommée : l'index tenu ligne
    /// à ligne reste identique à une extraction complète.
    #[test]
    fn database_rows_are_reindexed_one_by_one() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let mut content = suite["database"]["content"].clone();
        let base = page(&store, "Contrats", PageKind::Database, content.clone());
        let write = |content: &Value| {
            store
                .update_page(
                    &base,
                    PagePatch {
                        content: Some(content.clone()),
                        ..Default::default()
                    },
                )
                .unwrap();
            let mut expected = extract(&PageKind::Database, content);
            expected.sort_by(|a, b| a.block.cmp(&b.block));
            assert_eq!(indexed(&store, &base), expected);
        };
        content["rows"][0]["cells"]["t"] = json!("Contrat client");
        write(&content);
        content["rows"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "id": "r4", "cells": { "t": "Nouveau" } }));
        write(&content);
        content["rows"].as_array_mut().unwrap().remove(1);
        write(&content);
        content["rows"].as_array_mut().unwrap().swap(0, 2);
        write(&content);
        content["rows"].as_array_mut().unwrap().truncate(1);
        write(&content);
        content["properties"][1]["options"][0]["name"] = json!("Terminé");
        content["rows"][0]["cells"]["s"] = json!("o1");
        write(&content);
        assert_eq!(found(&store, "termine"), [(base.clone(), "r:r4".into())]);
    }

    /// Base au schéma 9 : la migration n° 10 indexe titres et contenus existants.
    /// Ligne trouvée (ADR 0021) : le résultat porte son titre et son icône ; une ligne sans icône
    /// n'en porte pas, et un passage d'un document n'a pas de ligne.
    #[test]
    fn a_row_hit_carries_its_title_and_icon() {
        let store = SqliteStore::open_in_memory().unwrap();
        let row = |id: &str, name: &str, note: &str| json!({ "id": id, "cells": { "n": note, "t": name }, "createdAt": "2026-11-29", "updatedAt": "2026-11-29" });
        let mut fox = row("r1", "Recommandations de lecture", "romans conseillés par Sarah");
        fox["icon"] = json!("🦊");
        // Une relation vers `r1` cite son identifiant sans être la ligne cherchée.
        let mut linked = row("r2", "Idées de voyage", "Lisbonne au printemps");
        linked["cells"]["rel"] = json!(["r1"]);
        let odd = row("a\"b", "Guillemets", "identifiant échappé dans le JSON");
        let base = page(
            &store,
            "Carnet",
            PageKind::Database,
            json!({
                "properties": [
                    { "id": "n", "name": "Résumé", "type": "text" },
                    { "id": "t", "name": "Note", "type": "title" },
                    { "id": "rel", "name": "Voir aussi", "type": "relation" }
                ],
                "rows": [linked, fox, odd],
                "views": []
            }),
        );
        let hit = &store.search("Sarah", 10).unwrap()[0];
        assert_eq!((hit.page_id.as_str(), hit.block.as_str()), (base.as_str(), "r:r1"));
        assert_eq!(
            hit.row,
            Some(SearchRow {
                title: "Recommandations de lecture".into(),
                icon: Some("🦊".into())
            })
        );
        let plain = &store.search("Lisbonne", 10).unwrap()[0];
        assert_eq!(
            plain.row,
            Some(SearchRow {
                title: "Idées de voyage".into(),
                icon: None
            })
        );
        assert_eq!(
            store.search("échappé", 10).unwrap()[0]
                .row
                .as_ref()
                .map(|r| r.title.as_str()),
            Some("Guillemets")
        );
        // Une ligne sans icône n'ajoute pas de clé ; un résultat sans ligne non plus.
        let sent = serde_json::to_value(plain).unwrap();
        assert_eq!(sent["row"], json!({ "title": "Idées de voyage" }));
        let doc = page(
            &store,
            "Note",
            PageKind::Document,
            json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Lisbonne encore" }] }] }),
        );
        let hits = store.search("encore", 10).unwrap();
        assert_eq!(hits[0].page_id, doc);
        assert_eq!(hits[0].row, None);
        assert!(serde_json::to_value(&hits[0]).unwrap().get("row").is_none());
    }

    /// Lignes citées (mention, bloc « page », rétrolien) : titre et icône, sans charger la base.
    #[test]
    fn row_labels_are_read_in_one_call() {
        let store = SqliteStore::open_in_memory().unwrap();
        let row = |id: &str, name: &str| json!({ "id": id, "cells": { "t": name } });
        let mut fox = row("r1", "Recommandations de lecture");
        fox["icon"] = json!("🦊");
        let rows: Vec<Value> = [
            fox,
            row("r2", "Idées de voyage"),
            row("a\"b", "Guillemets"),
            row("r4", ""),
        ]
        .into_iter()
        .collect();
        let base = page(
            &store,
            "Carnet",
            PageKind::Database,
            json!({ "properties": [{ "id": "n", "type": "text" }, { "id": "t", "type": "title" }], "rows": rows, "views": [] }),
        );
        let other = page(
            &store,
            "Autre",
            PageKind::Database,
            json!({ "properties": [{ "id": "t", "type": "title" }], "rows": [row("r1", "Homonyme")], "views": [] }),
        );
        let ask = |rows: &[(&str, &str)]| -> Vec<Option<String>> {
            let rows: Vec<(String, String)> = rows.iter().map(|(p, r)| ((*p).to_owned(), (*r).to_owned())).collect();
            store
                .row_labels(&rows)
                .unwrap()
                .into_iter()
                .map(|label| label.map(|l| format!("{}{}", l.icon.unwrap_or_default(), l.title)))
                .collect()
        };
        let some = |text: &str| Some(text.to_owned());
        // Dans l'ordre demandé, doublons compris ; une ligne absente ou une base inconnue : rien.
        assert_eq!(
            ask(&[
                (&base, "r2"),
                (&base, "absente"),
                (&other, "r1"),
                (&base, "r1"),
                (&base, "a\"b"),
                (&base, "r4"),
                (&base, "r2"),
                ("inconnue", "r1"),
            ]),
            [
                some("Idées de voyage"),
                None,
                some("Homonyme"),
                some("🦊Recommandations de lecture"),
                some("Guillemets"),
                some(""),
                some("Idées de voyage"),
                None,
            ]
        );
        // Une seule ligne d'une base : même réponse par l'autre chemin ; deux, par un passage.
        assert_eq!(ask(&[(&base, "r1")]), [some("🦊Recommandations de lecture")]);
        assert_eq!(ask(&[(&base, "absente")]), [None]);
        assert_eq!(
            ask(&[(&base, "r1"), (&base, "absente")]),
            [some("🦊Recommandations de lecture"), None]
        );
        assert!(ask(&[]).is_empty());
    }

    #[test]
    fn migration_indexes_existing_pages() {
        use crate::store::{migrate, MIGRATIONS};
        let suite = suite();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..9], None).unwrap();
            conn.execute(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                 VALUES ('doc', NULL, 'Compte rendu', NULL, 'document', ?1, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                [suite["document"]["content"].to_string()],
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(found(&store, "compte"), [("doc".into(), String::new())]);
        assert_eq!(found(&store, "zoe"), [("doc".into(), "b2".into())]);
        assert!(store.get_setting(REINDEX_KEY).unwrap().is_none());
    }

    /// Blocs déplacés (audit lot 4) : appariés par texte, l'index reste celui d'une page écrite
    /// d'un coup, et l'index plein texte reste cohérent.
    #[test]
    fn moved_blocks_keep_the_same_index() {
        let paragraph = |text: &str| json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] });
        let indexed = |store: &SqliteStore, id: &str| -> Vec<(String, String)> {
            let mut stmt = store
                .conn
                .prepare("SELECT block, text FROM search_text WHERE page_id = ?1 AND block <> '' ORDER BY block")
                .unwrap();
            stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect()
        };
        let new_doc = |store: &SqliteStore| {
            store
                .create_page(NewPage {
                    parent_id: None,
                    title: "Document".into(),
                    icon: None,
                    kind: PageKind::Document,
                })
                .unwrap()
                .id
        };
        let write = |store: &SqliteStore, id: &str, blocks: &[Value]| {
            store
                .update_page(
                    id,
                    PagePatch {
                        content: Some(json!({ "type": "doc", "content": blocks })),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        let store = SqliteStore::open_in_memory().unwrap();
        let id = new_doc(&store);
        let mut blocks: Vec<Value> = (0..20).map(|i| paragraph(&format!("Paragraphe numéro {i}"))).collect();
        // Deux paragraphes identiques : appariés l'un ou l'autre, sans perte.
        blocks.push(paragraph("Paragraphe numéro 3"));
        write(&store, &id, &blocks);
        type Step<'a> = &'a dyn Fn(&mut Vec<Value>);
        let steps: [Step; 5] = [
            &|b| b.insert(0, paragraph("Ajouté en tête")),
            &|b| {
                b.remove(5);
            },
            &|b| {
                let moved = b.remove(2);
                b.push(moved);
            },
            &|b| b[7] = paragraph("Texte modifié girafe"),
            &|b| b.truncate(4),
        ];
        for (n, step) in steps.iter().enumerate() {
            step(&mut blocks);
            write(&store, &id, &blocks);
            let fresh = SqliteStore::open_in_memory().unwrap();
            let other = new_doc(&fresh);
            write(&fresh, &other, &blocks);
            assert_eq!(indexed(&store, &id), indexed(&fresh, &other), "étape {n}");
            store
                .conn
                .execute("INSERT INTO search (search) VALUES ('integrity-check')", [])
                .unwrap();
        }
        let hits = store.search("tête", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].block, "b0");
    }
}
