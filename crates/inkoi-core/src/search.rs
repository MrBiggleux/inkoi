//! Recherche plein texte (#5) : index FTS5, une ligne par bloc.
//!
//! `search_text` garde le texte cherché : le titre de chaque page (bloc `''`, tenu par des
//! déclencheurs sur `pages`), chaque bloc de premier niveau d'un document (`bN`) et chaque ligne
//! d'une base (`r:<id>`). L'index `search` (FTS5, `unicode61 remove_diacritics 2` : sans accents
//! ni casse) en est le reflet, tenu par d'autres déclencheurs. Enregistrer une page ne réécrit que
//! les blocs qui ont changé ; la recherche classe par bm25 et renvoie un extrait surligné.
//!
//! Lettres qui ne se décomposent pas (« œ », « ß », « đ », issue 520) : `unicode61` ne les connaît
//! pas. Les déclencheurs passent donc le texte par la table des lettres avant de l'indexer, et la
//! saisie y passe avant d'être cherchée (`crate::fold`). `search_text` garde le texte d'origine :
//! c'est lui que l'extrait montre.
//!
//! **L'index n'est donc plus le reflet exact de son contenu**, et les deux commandes de FTS5 qui
//! le supposent ne valent plus (de même pour `row_title_search`) :
//!
//! - **ne jamais reconstruire par `'rebuild'`** (`INSERT INTO search(search) VALUES('rebuild')`) :
//!   FTS5 relirait `search_text` sans passer par les déclencheurs et referait, sans erreur, un
//!   index non replié (« coeur » ne trouverait plus « Cœur »). Pour refaire l'index : vider
//!   `search_text` et le réécrire (`reindex_search`), les déclencheurs font le reste ;
//! - `'integrity-check'` comparé au contenu (`INSERT INTO search(search, rank)
//!   VALUES('integrity-check', 1)`) échoue dès qu'un texte porte une lettre de la table, sans que
//!   l'index soit abîmé. Sans `rank`, il ne vérifie que l'index lui-même et reste juste. Les
//!   essais comparent les mots indexés à ceux d'une base neuve au même contenu (`indexed_words`).
//!
//! Essai `the_index_is_not_the_mirror_of_its_content`.

use std::collections::{HashMap, HashSet};

use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::{Map, Value};
use unicode_normalization::char::is_combining_mark;

use crate::database::js_string;
use crate::db_rows::RowsDiff;
use crate::error::Result;
use crate::fold::{fold, index_fold};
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

pub(crate) const REINDEX_KEY: &str = "core.searchReindex";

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
        PageKind::Whiteboard => whiteboard_blocks(content),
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

/// Texte cherché d'un objet de tableau blanc (ADR 0023 §1) : celui d'un post-it, d'une forme ou
/// d'un texte, le titre d'un cadre, l'étiquette d'un connecteur. Jamais l'encre, ni un objet d'un
/// type inconnu.
fn whiteboard_item_block(item: &Value) -> Option<Block> {
    let id = crate::whiteboard::item_id(item)?;
    let field = match crate::whiteboard::item_type(item) {
        "note" | "shape" | "text" => "text",
        "frame" => "title",
        "connector" => "label",
        _ => return None,
    };
    let text = collapse(item.get(field).and_then(Value::as_str)?);
    (!text.is_empty()).then(|| Block {
        block: format!("w:{id}"),
        text,
    })
}

/// Tableau blanc : un passage par objet qui porte du texte (`w:<id>`), sous l'identifiant où il
/// est rangé (le second d'un doublon en reçoit un autre).
fn whiteboard_blocks(content: &Value) -> Vec<Block> {
    let Some(items) = content.get("items").and_then(Value::as_array) else {
        return Vec::new();
    };
    let ids = crate::whiteboard::stored_ids(items);
    let blocks = items.iter().zip(ids).filter_map(|(item, id)| {
        let block = whiteboard_item_block(item)?;
        Some(Block {
            block: format!("w:{}", id?),
            ..block
        })
    });
    blocks.collect()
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

/// Au plus autant de lignes d'une base lues une à une par l'index des identifiants
/// ([`SqliteStore::row_labels`]) ; au-delà, un passage sur ses lignes.
const ROW_LOOKUPS_MAX: usize = 250;

/// Candidates lues d'abord par [`SqliteStore::search_rows`], par ligne demandée : les titres les
/// mieux classés par l'index des titres. Elles suffisent presque toujours ; sinon, toutes.
const ROW_SEARCH_BATCH: usize = 8;

/// Mots d'un texte tels qu'écrits, pour la recherche des lignes : coupés à tout ce qui n'est ni
/// lettre, ni chiffre, ni signe combinant (« Col·lecció » : « Col », « lecció » ; « हिन्दी »
/// reste entier), sans les morceaux faits de signes seuls.
fn row_raw_words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !(c.is_alphanumeric() || is_combining_mark(c)))
        .filter(|word| word.chars().any(char::is_alphanumeric))
}

/// Mots d'un texte sous leur forme comparée : [`row_raw_words`], chacun replié par la règle
/// commune ([`fold`] : casse, accents des lettres latines, lettres qui ne se décomposent pas).
/// Les signes des autres écritures (devanagari, voyelles arabes, accents grecs) restent : l'index
/// les garde aussi, et un titre ne se trouve que par ce qu'il trouve.
fn title_words(text: &str) -> Vec<String> {
    row_raw_words(text).map(fold).collect()
}

/// Le titre porte-t-il chacun des mots `words` ([`title_words`] d'une saisie) au début d'un des
/// siens ? Règle des lignes proposées par « [[ », la même que `rowTitleMatches` dans le moteur
/// de démonstration (suite partagée `row_search_cases.json`).
fn title_has_words(title: &str, words: &[String]) -> bool {
    let title = title_words(title);
    words
        .iter()
        .all(|word| title.iter().any(|own| own.starts_with(word.as_str())))
}

/// Requête FTS5 de [`SqliteStore::search_rows`] : chaque mot tel qu'écrit, passé par la table des
/// lettres comme le titre indexé ([`index_fold`]), entre guillemets, en début de mot. L'index le
/// découpe et l'efface comme le titre : tout titre qui porte les mots (règle de
/// [`title_has_words`]) en est candidat.
fn row_fts_query(query: &str) -> String {
    row_raw_words(query)
        .map(|word| format!("\"{}\"*", index_fold(word)))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Titre d'une ligne : la première propriété `title`, sinon la première (`titleProperty` de
/// l'interface, et [`row_label`]).
fn title_property(properties: &[Value]) -> Option<&str> {
    properties
        .iter()
        .find(|p| p.get("type").and_then(Value::as_str) == Some("title"))
        .or_else(|| properties.first())
        .and_then(|p| p.get("id"))
        .and_then(Value::as_str)
}

/// Titre d'une ligne de base, s'il en a un (texte non vide), avec son identifiant.
fn row_title<'a>(title: Option<&str>, row: &'a Value) -> Option<(&'a str, &'a str)> {
    let id = row.get("id").and_then(Value::as_str)?;
    let text = row
        .get("cells")?
        .get(title?)?
        .as_str()
        .filter(|t| !t.trim().is_empty())?;
    Some((id, text))
}

/// Migration n° 27 (relecture de la PR 510) : les titres des lignes de base, et leur index plein
/// texte. « [[ » cherche là, et non dans tout le texte des lignes : son coût suit le nombre de
/// titres qui portent le mot, pas celui des lignes qui le portent ailleurs (une option partagée
/// par 20 000 lignes). Ajout seulement ; les bases existantes sont indexées au premier lancement
/// ([`SqliteStore::reindex_row_titles_if_needed`]).
pub(crate) const MIGRATION_ROW_TITLES: &str = r#"
    CREATE TABLE row_titles (
        id       INTEGER PRIMARY KEY,
        page_id  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        row_id   TEXT NOT NULL,
        title    TEXT NOT NULL
    );
    CREATE INDEX row_titles_row ON row_titles(page_id, row_id);
    CREATE VIRTUAL TABLE row_title_search USING fts5(
        title, content = 'row_titles', content_rowid = 'id',
        tokenize = 'unicode61 remove_diacritics 2'
    );
    CREATE TRIGGER row_titles_insert AFTER INSERT ON row_titles BEGIN
        INSERT INTO row_title_search (rowid, title) VALUES (new.id, new.title);
    END;
    CREATE TRIGGER row_titles_delete AFTER DELETE ON row_titles BEGIN
        INSERT INTO row_title_search (row_title_search, rowid, title) VALUES ('delete', old.id, old.title);
    END;
    CREATE TRIGGER row_titles_update AFTER UPDATE OF title ON row_titles BEGIN
        INSERT INTO row_title_search (row_title_search, rowid, title) VALUES ('delete', old.id, old.title);
        INSERT INTO row_title_search (rowid, title) VALUES (new.id, new.title);
    END;
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.rowTitles', 'true');
"#;

pub(crate) const ROW_TITLES_KEY: &str = "core.rowTitles";

/// Migration n° 29 (issue 520) : les deux index plein texte passent leur texte par la table des
/// lettres qui ne se décomposent pas ([`fold_sql!`] : « œ » → « oe », « ß » → « ss », « đ » →
/// « d »…), que `unicode61` ne connaît pas. `search_text` et `row_titles` gardent le texte
/// d'origine : rien de ce que l'on lit ne change, seuls les mots indexés.
///
/// Les déclencheurs sont refaits, puis l'index des textes déjà là est repris dans la même
/// transaction : pour ceux qui portent une lettre de la table (`inkoi_has_fold_letter`, les seuls
/// que le repli change), les anciens mots sont retirés et les mots repliés indexés. Les autres
/// sont déjà justes. Une base sans ces lettres n'écrit donc rien.
///
/// Les déclencheurs n'appellent aucune fonction enregistrée : une connexion quelconque (une
/// version d'avant, un outil) écrit dans la base et l'index reste juste. La reprise, elle, passe
/// par deux fonctions enregistrées pour la migration seulement ([`crate::fold::register`]) :
/// `inkoi_index_fold` donne le texte de l'expression des déclencheurs (essai
/// `the_sql_expression_folds_like_index_fold`) en une passe au lieu d'une par lettre de la table,
/// ce qui compte quand presque tous les textes sont à reprendre (mesures : `docs/PERFORMANCE.md`).
pub(crate) const MIGRATION_FOLD: &str = concat!(
    r#"
    DROP TRIGGER search_text_insert;
    DROP TRIGGER search_text_delete;
    DROP TRIGGER search_text_update;
    CREATE TRIGGER search_text_insert AFTER INSERT ON search_text BEGIN
        INSERT INTO search (rowid, text) VALUES (new.id, "#,
    fold_sql!("new.text"),
    r#");
    END;
    CREATE TRIGGER search_text_delete AFTER DELETE ON search_text BEGIN
        INSERT INTO search (search, rowid, text) VALUES ('delete', old.id, "#,
    fold_sql!("old.text"),
    r#");
    END;
    CREATE TRIGGER search_text_update AFTER UPDATE OF text ON search_text BEGIN
        INSERT INTO search (search, rowid, text) VALUES ('delete', old.id, "#,
    fold_sql!("old.text"),
    r#");
        INSERT INTO search (rowid, text) VALUES (new.id, "#,
    fold_sql!("new.text"),
    r#");
    END;
    INSERT INTO search (search, rowid, text)
        SELECT 'delete', id, text FROM search_text WHERE inkoi_has_fold_letter(text);
    INSERT INTO search (rowid, text)
        SELECT id, inkoi_index_fold(text) FROM search_text WHERE inkoi_has_fold_letter(text);

    DROP TRIGGER row_titles_insert;
    DROP TRIGGER row_titles_delete;
    DROP TRIGGER row_titles_update;
    CREATE TRIGGER row_titles_insert AFTER INSERT ON row_titles BEGIN
        INSERT INTO row_title_search (rowid, title) VALUES (new.id, "#,
    fold_sql!("new.title"),
    r#");
    END;
    CREATE TRIGGER row_titles_delete AFTER DELETE ON row_titles BEGIN
        INSERT INTO row_title_search (row_title_search, rowid, title) VALUES ('delete', old.id, "#,
    fold_sql!("old.title"),
    r#");
    END;
    CREATE TRIGGER row_titles_update AFTER UPDATE OF title ON row_titles BEGIN
        INSERT INTO row_title_search (row_title_search, rowid, title) VALUES ('delete', old.id, "#,
    fold_sql!("old.title"),
    r#");
        INSERT INTO row_title_search (rowid, title) VALUES (new.id, "#,
    fold_sql!("new.title"),
    r#");
    END;
    INSERT INTO row_title_search (row_title_search, rowid, title)
        SELECT 'delete', id, title FROM row_titles WHERE inkoi_has_fold_letter(title);
    INSERT INTO row_title_search (rowid, title)
        SELECT id, inkoi_index_fold(title) FROM row_titles WHERE inkoi_has_fold_letter(title);
"#
);

/// Requête FTS5 à partir d'une saisie libre : chaque mot passé par la table des lettres comme le
/// texte indexé ([`index_fold`]), entre guillemets (aucun opérateur interprété), le dernier en
/// préfixe pour chercher pendant la frappe. `None` sans mot.
///
/// Un mot qui porte une apostrophe ou un trait d'union devient une suite de mots voisins
/// (« porte-monnaie » : « porte » puis « monnaie »), que l'index a coupés au même endroit :
/// « porte monnaie » dans un texte est trouvé aussi.
pub fn fts_query(input: &str) -> Option<String> {
    let words: Vec<String> = input
        .split_whitespace()
        .map(|w| index_fold(w).replace('"', ""))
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
        if *kind == PageKind::Database {
            self.index_row_titles(page_id, content)?;
        }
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
        let gone: Vec<String> = gone.collect();
        for id in &gone {
            delete.execute(params![page_id, format!("r:{id}")])?;
        }
        // Titres des lignes : pour chaque identifiant touché (ligne changée ou retirée), celui de
        // la première ligne qui le porte encore, ou aucun. Identifiants en double : la première,
        // comme `index_row_titles` et `row_labels` ; une autre qui change ou part n'y fait rien.
        // Les lignes sont déjà rangées : la première se trouve par l'index des identifiants, sans
        // parcourir la base (une cellule d'une base de 20 000 lignes).
        let title = title_property(properties);
        let touched: HashSet<&str> = diff
            .changed
            .iter()
            .filter_map(|(position, _)| rows.get(*position)?.get("id")?.as_str())
            .chain(gone.iter().map(String::as_str))
            .collect();
        let mut first_row = self.conn.prepare_cached(crate::db_rows::ROW_DATA_SQL)?;
        let mut titles: Vec<(&str, Option<String>)> = Vec::with_capacity(touched.len());
        for id in touched {
            let data: Option<String> = first_row.query_row(params![page_id, id], |r| r.get(0)).optional()?;
            let text = data
                .and_then(|data| serde_json::from_str::<Value>(&data).ok())
                .and_then(|row| row_title(title, &row).map(|(_, text)| text.to_owned()));
            titles.push((id, text));
        }
        let changed: Vec<(&str, Option<&str>)> = titles.iter().map(|(id, text)| (*id, text.as_deref())).collect();
        self.set_row_titles(page_id, &changed)?;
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
                let updated = self
                    .conn
                    .prepare_cached("UPDATE search_text SET text = ?3 WHERE page_id = ?1 AND block = ?2")?
                    .execute(params![page_id, key, block.text])?;
                if updated == 0 {
                    self.conn
                        .prepare_cached("INSERT INTO search_text (page_id, block, text) VALUES (?1, ?2, ?3)")?
                        .execute(params![page_id, key, block.text])?;
                }
            }
            None => {
                self.conn
                    .prepare_cached("DELETE FROM search_text WHERE page_id = ?1 AND block = ?2")?
                    .execute(params![page_id, key])?;
            }
        }
        Ok(())
    }

    /// Objets d'un tableau blanc écrits (`changed`, entiers) ou retirés (`gone`, leurs
    /// identifiants) : seuls leurs passages sont réindexés, pas les 22 000 objets du tableau.
    pub(crate) fn index_search_items(&self, page_id: &str, changed: &[Value], gone: &[String]) -> Result<()> {
        if changed.is_empty() && gone.is_empty() {
            return Ok(());
        }
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM search_text WHERE page_id = ?1 AND block = ?2")?;
        for id in gone {
            delete.execute(params![page_id, format!("w:{id}")])?;
        }
        let mut current = self
            .conn
            .prepare_cached("SELECT text FROM search_text WHERE page_id = ?1 AND block = ?2")?;
        let mut update = self
            .conn
            .prepare_cached("UPDATE search_text SET text = ?3 WHERE page_id = ?1 AND block = ?2")?;
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO search_text (page_id, block, text) VALUES (?1, ?2, ?3)")?;
        for item in changed {
            let Some(id) = crate::whiteboard::item_id(item) else {
                continue;
            };
            let key = format!("w:{id}");
            let before: Option<String> = current.query_row(params![page_id, key], |r| r.get(0)).optional()?;
            match (whiteboard_item_block(item), before) {
                // Un post-it déplacé garde son texte : rien à réindexer.
                (Some(block), Some(before)) if block.text == before => {}
                (Some(block), Some(_)) => {
                    update.execute(params![page_id, key, block.text])?;
                }
                (Some(block), None) => {
                    insert.execute(params![page_id, key, block.text])?;
                }
                (None, Some(_)) => {
                    delete.execute(params![page_id, key])?;
                }
                (None, None) => {}
            }
        }
        Ok(())
    }

    /// Page légère d'un tableau blanc écrite (`update_page`, contenu avec `regions`) : seuls les
    /// objets de l'enveloppe (cadres, connecteurs) sont dans ce contenu, le texte cherché des
    /// régions reste.
    pub(crate) fn index_search_envelope(&self, page_id: &str, previous: Option<&Value>, content: &Value) -> Result<()> {
        // Les seuls objets de l'enveloppe : l'ancien contenu d'un tableau qui vient d'être rangé
        // tient encore tous ses objets, dont le texte doit rester cherché.
        let items = |content: &Value| -> Vec<Value> {
            content
                .get("items")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter(|item| crate::whiteboard::in_envelope(item))
                .cloned()
                .collect()
        };
        let now = items(content);
        let kept: HashSet<&str> = now.iter().filter_map(crate::whiteboard::item_id).collect();
        let before = previous.map(items).unwrap_or_default();
        let gone: Vec<String> = before
            .iter()
            .filter_map(crate::whiteboard::item_id)
            .filter(|id| !kept.contains(id))
            .map(str::to_owned)
            .collect();
        self.index_search_items(page_id, &now, &gone)
    }

    /// Titres des lignes d'une base (`row_titles`), remplacés par ceux de `content` : seuls les
    /// titres changés sont réécrits.
    fn index_row_titles(&self, page_id: &str, content: &Value) -> Result<()> {
        let empty = Vec::new();
        let properties = content.get("properties").and_then(Value::as_array).unwrap_or(&empty);
        let rows = content.get("rows").and_then(Value::as_array).unwrap_or(&empty);
        let title = title_property(properties);
        // Identifiants en double : la première ligne de chacun, comme `row_labels` (« [[ » ne
        // propose pas une ligne sous un titre qui n'est pas le sien).
        let mut seen: HashSet<&str> = HashSet::new();
        let mut wanted: HashMap<&str, &str> = HashMap::new();
        for row in rows {
            let Some(id) = row.get("id").and_then(Value::as_str) else {
                continue;
            };
            if !seen.insert(id) {
                continue;
            }
            if let Some((_, text)) = row_title(title, row) {
                wanted.insert(id, text);
            }
        }
        let current: Vec<(i64, String, String)> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT id, row_id, title FROM row_titles WHERE page_id = ?1")?;
            let found = stmt.query_map([page_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            found.collect::<std::result::Result<_, _>>()?
        };
        let mut kept: HashSet<&str> = HashSet::new();
        let mut delete = self.conn.prepare_cached("DELETE FROM row_titles WHERE id = ?1")?;
        let mut update = self
            .conn
            .prepare_cached("UPDATE row_titles SET title = ?2 WHERE id = ?1")?;
        for (id, row_id, title) in &current {
            match wanted.get(row_id.as_str()) {
                // Une seule entrée par ligne : un doublon d'avant part.
                Some(text) if kept.insert(row_id.as_str()) => {
                    if text != title {
                        update.execute(params![id, text])?;
                    }
                }
                _ => {
                    delete.execute([id])?;
                }
            }
        }
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO row_titles (page_id, row_id, title) VALUES (?1, ?2, ?3)")?;
        for (row_id, text) in wanted {
            if !kept.contains(row_id) {
                insert.execute(params![page_id, row_id, text])?;
            }
        }
        Ok(())
    }

    /// Titres de quelques lignes : posé, changé, ou retiré (`None`).
    fn set_row_titles(&self, page_id: &str, rows: &[(&str, Option<&str>)]) -> Result<()> {
        let mut update = self
            .conn
            .prepare_cached("UPDATE row_titles SET title = ?3 WHERE page_id = ?1 AND row_id = ?2")?;
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO row_titles (page_id, row_id, title) VALUES (?1, ?2, ?3)")?;
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM row_titles WHERE page_id = ?1 AND row_id = ?2")?;
        for (row_id, title) in rows {
            match title {
                Some(title) => {
                    if update.execute(params![page_id, row_id, title])? == 0 {
                        insert.execute(params![page_id, row_id, title])?;
                    }
                }
                None => {
                    delete.execute(params![page_id, row_id])?;
                }
            }
        }
        Ok(())
    }

    /// Après la migration n° 27 : les titres des lignes de toutes les bases, une fois, en une
    /// transaction. Une base illisible est passée (elle sera indexée à sa prochaine écriture).
    pub(crate) fn reindex_row_titles_if_needed(&self) -> Result<()> {
        if self.get_setting(ROW_TITLES_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s.conn.prepare("SELECT id FROM pages WHERE kind = 'database'")?;
                let found = stmt.query_map([], |r| r.get(0))?;
                found.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                match s.get_page_stored(&id) {
                    Ok(page) => s.index_row_titles(&id, &page.content)?,
                    Err(crate::CoreError::CorruptContent(_)) => {}
                    Err(e) => return Err(e),
                }
            }
            s.conn
                .execute("DELETE FROM settings WHERE key = ?1", [ROW_TITLES_KEY])?;
            Ok(())
        })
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

    /// Lignes de base dont le **titre** porte chaque mot de `query`, en début de mot
    /// ([`title_has_words`]) : ce que « [[ » propose de citer (ADR 0021 §5). Plusieurs lignes
    /// d'une même base, là où [`search`](Self::search) ne garde qu'un passage par page ; les
    /// mieux classées d'abord, au plus `limit`.
    ///
    /// Cherché dans l'index des seuls titres (`row_title_search`) : le coût suit le nombre de
    /// titres qui portent les mots, pas celui des lignes qui les portent ailleurs. L'index en
    /// donne les candidats, et la règle du titre décide ; les `limit × 8` mieux classés sont lus
    /// d'abord et suffisent presque toujours, sinon tous les autres le sont (rien n'est manqué).
    pub fn search_rows(&self, query: &str, limit: usize) -> Result<Vec<RowHit>> {
        let words = title_words(query);
        if words.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }
        let fts = row_fts_query(query);
        let mut stmt = self.conn.prepare_cached(
            "SELECT t.page_id, t.row_id, t.title
             FROM row_title_search JOIN row_titles t ON t.id = row_title_search.rowid
             WHERE row_title_search MATCH ?1
             ORDER BY rank
             LIMIT ?2",
        )?;
        let mut seen: HashSet<(String, String)> = HashSet::new();
        let mut hits = Vec::new();
        // Les mieux classés d'abord ; s'il en manque, tous (`LIMIT -1` : sans limite).
        for batch in [(limit * ROW_SEARCH_BATCH) as i64, -1] {
            let found: Vec<(String, String, String)> = stmt
                .query_map(params![fts, batch], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<std::result::Result<_, _>>()?;
            let exhausted = batch < 0 || (found.len() as i64) < batch;
            let titled: Vec<(String, String)> = found
                .into_iter()
                .filter(|(page_id, row_id, title)| {
                    seen.insert((page_id.clone(), row_id.clone())) && title_has_words(title, &words)
                })
                .map(|(page_id, row_id, _)| (page_id, row_id))
                .collect();
            if self.titled_rows(&titled, limit, &mut hits)? || exhausted {
                break;
            }
        }
        Ok(hits)
    }

    /// Ajoute à `hits`, dans l'ordre, les lignes de `batch` avec leur libellé, jusqu'à `limit` ;
    /// vrai quand la limite est atteinte. Une ligne gardée dans le JSON de sa base (inhabituelle)
    /// n'a pas de libellé : elle n'est pas proposée.
    fn titled_rows(&self, batch: &[(String, String)], limit: usize, hits: &mut Vec<RowHit>) -> Result<bool> {
        if hits.len() >= limit {
            return Ok(true);
        }
        let wanted = &batch[..batch.len().min(limit * ROW_SEARCH_BATCH)];
        for ((page_id, row_id), label) in wanted.iter().zip(self.row_labels(wanted)?) {
            let Some(label) = label else { continue };
            hits.push(RowHit {
                page_id: page_id.clone(),
                row_id: row_id.clone(),
                title: label.title,
                icon: label.icon,
            });
            if hits.len() >= limit {
                return Ok(true);
            }
        }
        // Libellés manquants (lignes inhabituelles) : les suivantes, par lots.
        if wanted.len() < batch.len() {
            return self.titled_rows(&batch[wanted.len()..], limit, hits);
        }
        Ok(false)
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
            let mut wanted: std::collections::HashMap<&str, Vec<usize>> = Default::default();
            for index in indices {
                wanted.entry(rows[index].1.as_str()).or_default().push(index);
            }
            let properties = self.base_properties(page_id)?;
            // Peu de lignes de cette base : chacune par l'index des identifiants. Beaucoup (les
            // candidates de « [[ » pour un mot fréquent) : un passage sur la base coûte moins.
            if wanted.len() <= ROW_LOOKUPS_MAX {
                let mut stmt = self.conn.prepare_cached(crate::db_rows::ROW_DATA_SQL)?;
                for (row_id, indices) in wanted {
                    let data: Option<String> = stmt.query_row(params![page_id, row_id], |r| r.get(0)).optional()?;
                    let label = data.map(|data| row_label(&properties, &data));
                    for index in indices {
                        labels[index] = label.clone();
                    }
                }
                continue;
            }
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

    /// Titre et icône d'une ligne rangée dans `db_rows`, trouvée par l'index des identifiants
    /// (`db_rows_id`), sans parcourir sa base.
    fn search_row(&self, page_id: &str, row_id: &str) -> Result<Option<SearchRow>> {
        let data: Option<String> = self
            .conn
            .prepare_cached(crate::db_rows::ROW_DATA_SQL)?
            .query_row(params![page_id, row_id], |r| r.get(0))
            .optional()?;
        let Some(data) = data else {
            return Ok(None);
        };
        Ok(Some(row_label(&self.base_properties(page_id)?, &data)))
    }

    /// Propriétés d'une base (`Null` : page absente ou sans propriétés).
    fn base_properties(&self, page_id: &str) -> Result<Value> {
        Ok(self
            .conn
            .prepare_cached("SELECT json_extract(content, '$.properties') FROM pages WHERE id = ?1")?
            .query_row([page_id], |r| r.get::<_, Option<String>>(0))
            .optional()?
            .flatten()
            .and_then(|p| serde_json::from_str(&p).ok())
            .unwrap_or(Value::Null))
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
        assert_eq!(
            extract(&PageKind::Whiteboard, &suite["whiteboard"]["content"]),
            blocks(&suite["whiteboard"])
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

    // --- Lignes proposées par « [[ » (ADR 0021 §5) ------------------------------------------

    /// Bases de la suite partagée, créées ici : identifiant de la suite → identifiant créé.
    fn row_search_suite(store: &SqliteStore) -> (Value, HashMap<String, String>) {
        let suite: Value = serde_json::from_str(include_str!("../tests/fixtures/row_search_cases.json")).unwrap();
        let mut ids = HashMap::new();
        for base in suite["bases"].as_array().unwrap() {
            let content = json!({ "properties": base["properties"], "rows": base["rows"], "views": [] });
            let id = page(store, base["title"].as_str().unwrap(), PageKind::Database, content);
            ids.insert(base["id"].as_str().unwrap().to_owned(), id);
        }
        (suite, ids)
    }

    /// Suite partagée avec le moteur de démonstration (`rowSearch.test.ts`) : les deux proposent
    /// les mêmes lignes.
    #[test]
    fn row_search_shared_cases() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (suite, ids) = row_search_suite(&store);
        let names: HashMap<&String, &String> = ids.iter().map(|(name, id)| (id, name)).collect();
        let cases = suite["cases"].as_array().unwrap();
        assert!(cases.len() >= 19);
        for case in cases {
            let mut found: Vec<String> = store
                .search_rows(case["query"].as_str().unwrap(), 10)
                .unwrap()
                .into_iter()
                .map(|hit| format!("{}/{}", names[&hit.page_id], hit.row_id))
                .collect();
            found.sort();
            let mut expected: Vec<String> = case["expected"]
                .as_array()
                .unwrap()
                .iter()
                .map(|e| e.as_str().unwrap().to_owned())
                .collect();
            expected.sort();
            assert_eq!(found, expected, "{}", case["name"]);
        }
    }

    /// Relecture de la PR 508, point 1 : la ligne dont le titre porte le mot doit être proposée,
    /// même quand plus de lignes que la limite le portent ailleurs (une option, une cellule) et
    /// sont mieux classées qu'elle sur tout leur texte.
    #[test]
    fn row_search_finds_the_titled_row_behind_better_ranked_ones() {
        let store = SqliteStore::open_in_memory().unwrap();
        let long = "Voici une longue liste de livres conseillés pour l'été, avec des notes détaillées. ".repeat(20);
        let mut rows = vec![json!({
            "id": "sarah",
            "cells": { "t": "Recommandations de lecture par Sarah", "c": "o1" },
            "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": long }] }] },
        })];
        rows.extend(
            (0..60).map(|n| json!({ "id": format!("r{n}"), "cells": { "t": format!("Note {n}"), "c": "o1" } })),
        );
        page(
            &store,
            "Carnet",
            PageKind::Database,
            json!({
                "properties": [
                    { "id": "t", "name": "Nom", "type": "title" },
                    { "id": "c", "name": "Catégorie", "type": "select", "options": [{ "id": "o1", "name": "Lecture" }] },
                ],
                "rows": rows,
                "views": [],
            }),
        );
        let mut atlas = vec![json!({
            "id": "voulue",
            "cells": { "t": "Projet Atlas : compte rendu de la réunion de lancement du mois de novembre", "n": "à relire" },
        })];
        atlas.extend(
            (0..60).map(|n| json!({ "id": format!("a{n}"), "cells": { "t": format!("Tâche {n}"), "n": "Atlas" } })),
        );
        page(
            &store,
            "Projets",
            PageKind::Database,
            json!({
                "properties": [{ "id": "t", "name": "Nom", "type": "title" }, { "id": "n", "name": "Projet", "type": "text" }],
                "rows": atlas,
                "views": [],
            }),
        );
        let rows_of = |query: &str, limit: usize| -> Vec<String> {
            store
                .search_rows(query, limit)
                .unwrap()
                .into_iter()
                .map(|hit| hit.row_id)
                .collect()
        };
        for query in ["lecture", "lect", "recommandations lecture", "sarah"] {
            assert_eq!(rows_of(query, 5), ["sarah"], "{query}");
        }
        assert_eq!(rows_of("atlas", 5), ["voulue"]);
        // Le mot dans les titres de beaucoup de lignes : la limite est tenue.
        assert_eq!(rows_of("note", 5).len(), 5);
        assert_eq!(rows_of("note", 100).len(), 60);
    }

    /// Relecture de la PR 510, point 4 : un mot porté par toutes les lignes, sauf dans leur titre
    /// (une option « Lecture » sur 2 000 lignes), ne rend pas « [[ » plus lent : seuls les titres
    /// sont cherchés. Le coût se compte en titres lus.
    #[test]
    fn row_search_only_reads_titles() {
        let store = SqliteStore::open_in_memory().unwrap();
        let mut rows: Vec<Value> = (0..2_000)
            .map(|n| json!({ "id": format!("r{n}"), "cells": { "t": format!("Note numéro {n}"), "c": "o1" } }))
            .collect();
        rows.push(json!({ "id": "ete", "cells": { "t": "Lectures d'été", "c": "o1" } }));
        page(
            &store,
            "Carnet",
            PageKind::Database,
            json!({
                "properties": [
                    { "id": "t", "name": "Nom", "type": "title" },
                    { "id": "c", "name": "Catégorie", "type": "select", "options": [{ "id": "o1", "name": "Lecture" }] },
                ],
                "rows": rows,
                "views": [],
            }),
        );
        let titles: i64 = store
            .conn
            .query_row(
                "SELECT count(*) FROM row_title_search WHERE row_title_search MATCH ?1",
                [row_fts_query("lec")],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(titles, 1, "un seul titre candidat, pas 2 001 lignes");
        for query in ["l", "le", "lec", "lectures"] {
            let found: Vec<String> = store
                .search_rows(query, 5)
                .unwrap()
                .into_iter()
                .map(|h| h.row_id)
                .collect();
            assert_eq!(found, ["ete"], "{query}");
        }
    }

    /// Point 5 : le premier lot de candidats ne suffit pas (ses lignes n'ont pas de libellé :
    /// base gardée dans son JSON), le second passage trouve la ligne voulue.
    #[test]
    fn row_search_reads_further_when_the_first_batch_is_not_enough() {
        let store = SqliteStore::open_in_memory().unwrap();
        // Une ligne qui n'est pas un objet : la base garde ses lignes dans son JSON, et aucune
        // n'a de libellé (`row_labels` lit `db_rows`). Leurs titres courts sont les mieux classés.
        let mut inline: Vec<Value> = (0..20)
            .map(|n| json!({ "id": format!("i{n}"), "cells": { "t": format!("Lecture {n}") } }))
            .collect();
        inline.push(json!("pas une ligne"));
        page(
            &store,
            "Gardée",
            PageKind::Database,
            json!({ "properties": [{ "id": "t", "type": "title" }], "rows": inline, "views": [] }),
        );
        page(
            &store,
            "Carnet",
            PageKind::Database,
            json!({
                "properties": [{ "id": "t", "type": "title" }],
                "rows": [{ "id": "voulue", "cells": { "t": "Lectures d'été pour la plage et la montagne" } }],
                "views": [],
            }),
        );
        let ranked: Vec<String> = {
            let mut stmt = store
                .conn
                .prepare(
                    "SELECT t.row_id FROM row_title_search JOIN row_titles t ON t.id = row_title_search.rowid
                     WHERE row_title_search MATCH ?1 ORDER BY rank",
                )
                .unwrap();
            stmt.query_map([row_fts_query("lecture")], |r| r.get(0))
                .unwrap()
                .collect::<std::result::Result<_, _>>()
                .unwrap()
        };
        assert!(
            ranked.iter().position(|id| id == "voulue").unwrap() >= ROW_SEARCH_BATCH,
            "la ligne voulue est hors du premier lot : {ranked:?}"
        );
        let found: Vec<String> = store
            .search_rows("lecture", 1)
            .unwrap()
            .into_iter()
            .map(|h| h.row_id)
            .collect();
        assert_eq!(found, ["voulue"]);
    }

    /// Point 5 : au-delà de 250 lignes d'une même base, les libellés sont lus en un passage sur
    /// ses lignes ; même réponse qu'une ligne à la fois.
    #[test]
    fn row_labels_of_many_rows_are_read_in_one_pass() {
        let store = SqliteStore::open_in_memory().unwrap();
        let rows: Vec<Value> = (0..300)
            .map(|n| json!({ "id": format!("r{n}"), "cells": { "t": format!("Ligne {n}") }, "icon": if n % 7 == 0 { json!("🌱") } else { Value::Null } }))
            .collect();
        let base = page(
            &store,
            "Grande",
            PageKind::Database,
            json!({ "properties": [{ "id": "t", "type": "title" }], "rows": rows, "views": [] }),
        );
        let mut wanted: Vec<(String, String)> = (0..300).rev().map(|n| (base.clone(), format!("r{n}"))).collect();
        wanted.push((base.clone(), "absente".into()));
        assert!(wanted.len() > ROW_LOOKUPS_MAX);
        let together = store.row_labels(&wanted).unwrap();
        let one_by_one: Vec<Option<SearchRow>> = wanted
            .iter()
            .map(|(page, row)| store.row_labels(&[(page.clone(), row.clone())]).unwrap().remove(0))
            .collect();
        assert_eq!(together, one_by_one);
        assert_eq!(together[0].as_ref().map(|l| l.title.as_str()), Some("Ligne 299"));
        assert_eq!(together[300], None);
    }

    /// Migration n° 27 : les titres des bases existantes sont indexés au premier lancement, une
    /// fois. Et un rattrapage qui échoue n'empêche pas d'ouvrir la base : son drapeau reste, il
    /// reprend au lancement suivant (point 6).
    #[test]
    fn row_titles_are_indexed_once_and_a_failure_does_not_block_opening() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..26], None).unwrap();
            conn.execute(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                 VALUES ('base', NULL, 'Base', NULL, 'database', ?1, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                [r#"{"properties":[{"id":"t","type":"title"}],"rows":[],"views":[]}"#],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO db_rows (page_id, position, data) VALUES ('base', 0, ?1)",
                [r#"{"id":"r1","cells":{"t":"Plan du potager"}}"#],
            )
            .unwrap();
            // Le rattrapage échouera : un déclencheur refuse toute écriture de titre.
            migrate(&mut conn, MIGRATIONS, None).unwrap();
            conn.execute_batch(
                "CREATE TRIGGER essai_echec BEFORE INSERT ON row_titles BEGIN SELECT RAISE(ABORT, 'essai'); END;",
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert!(store.search_rows("potager", 5).unwrap().is_empty());
        assert!(store.get_setting(ROW_TITLES_KEY).unwrap().is_some(), "drapeau gardé");
        // Relecture de la PR 517, point 3 : les rattrapages en attente se voient (Réglages ›
        // Données). Celui de la recherche (migration n° 10, base jamais ouverte) écrit aussi les
        // titres des bases : il échoue avec lui.
        assert_eq!(store.pending_catch_ups().unwrap(), ["search", "rowTitles"]);
        store.conn.execute_batch("DROP TRIGGER essai_echec;").unwrap();
        drop(store);
        let store = SqliteStore::open(&path).unwrap();
        let found: Vec<String> = store
            .search_rows("potager", 5)
            .unwrap()
            .into_iter()
            .map(|h| h.row_id)
            .collect();
        assert_eq!(found, ["r1"]);
        assert!(store.get_setting(ROW_TITLES_KEY).unwrap().is_none(), "une fois");
        assert!(store.pending_catch_ups().unwrap().is_empty());
    }

    /// Les titres suivent chaque écriture : cellule modifiée, ligne retirée, propriété titre
    /// changée, base à la corbeille.
    #[test]
    fn row_titles_follow_every_write() {
        let store = SqliteStore::open_in_memory().unwrap();
        let content = |rows: Value, title: &str| json!({ "properties": [{ "id": "a", "type": "text" }, { "id": "b", "type": title }], "rows": rows, "views": [] });
        let base = page(
            &store,
            "Base",
            PageKind::Database,
            content(
                json!([{ "id": "r1", "cells": { "a": "Alpha", "b": "Bêta" } }, { "id": "r2", "cells": { "a": "Gamma", "b": "Delta" } }]),
                "title",
            ),
        );
        let found =
            |q: &str| -> Vec<String> { store.search_rows(q, 5).unwrap().into_iter().map(|h| h.row_id).collect() };
        assert_eq!(found("beta"), ["r1"]);
        assert!(found("alpha").is_empty(), "une autre propriété n'est pas le titre");
        // Cellule du titre modifiée (lignes changées seulement), puis une ligne retirée.
        let write = |rows: Value, title: &str| {
            store
                .update_page(
                    &base,
                    PagePatch {
                        content: Some(content(rows, title)),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        write(
            json!([{ "id": "r1", "cells": { "a": "Alpha", "b": "Epsilon" } }, { "id": "r2", "cells": { "a": "Gamma", "b": "Delta" } }]),
            "title",
        );
        assert!(found("beta").is_empty());
        assert_eq!(found("epsilon"), ["r1"]);
        write(
            json!([{ "id": "r1", "cells": { "a": "Alpha", "b": "Epsilon" } }]),
            "title",
        );
        assert!(found("delta").is_empty());
        // La table elle-même, que `search_rows` filtre par les libellés : la ligne retirée n'y est
        // plus (chemin par différence, propriétés inchangées).
        assert_eq!(stored_titles(&store, &base), [("r1".to_owned(), "Epsilon".to_owned())]);
        // Plus de propriété `title` : la première propriété devient le titre.
        write(
            json!([{ "id": "r1", "cells": { "a": "Alpha", "b": "Epsilon" } }]),
            "text",
        );
        assert_eq!(found("alpha"), ["r1"]);
        assert!(found("epsilon").is_empty());
        // Chemin complet (propriétés changées) : une ligne retirée en même temps part aussi.
        write(json!([{ "id": "r3", "cells": { "b": "Zêta" } }]), "title");
        assert_eq!(stored_titles(&store, &base), [("r3".to_owned(), "Zêta".to_owned())]);
        write(
            json!([{ "id": "r1", "cells": { "a": "Alpha", "b": "Epsilon" } }]),
            "text",
        );
        // Corbeille : les titres partent avec la base et reviennent avec elle.
        store.trash_page(&base).unwrap();
        assert!(found("alpha").is_empty());
        store.trash_restore(&base, None).unwrap();
        assert_eq!(found("alpha"), ["r1"]);
    }

    /// Titres tels qu'ils sont dans `row_titles`, sans le filtre des libellés de `search_rows`.
    fn stored_titles(store: &SqliteStore, base: &str) -> Vec<(String, String)> {
        let mut stmt = store
            .conn
            .prepare("SELECT row_id, title FROM row_titles WHERE page_id = ?1 ORDER BY row_id, id")
            .unwrap();
        let rows = stmt.query_map([base], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.collect::<std::result::Result<_, _>>().unwrap()
    }

    /// Relecture de la PR 517, point 2 : deux lignes au même identifiant (inhabituel). « [[ »
    /// propose la première, sous son titre, comme `row_labels` qui la nomme ; par le chemin
    /// complet comme par celui des seules lignes changées.
    #[test]
    fn duplicated_row_ids_are_proposed_by_their_first_row() {
        let store = SqliteStore::open_in_memory().unwrap();
        let content =
            |rows: Value| json!({ "properties": [{ "id": "t", "type": "title" }], "rows": rows, "views": [] });
        let base = page(
            &store,
            "B",
            PageKind::Database,
            content(json!([{ "id": "a", "cells": { "t": "Premier" } }, { "id": "a", "cells": { "t": "Second" } }])),
        );
        let hits = |q: &str| -> Vec<String> {
            store
                .search_rows(q, 5)
                .unwrap()
                .into_iter()
                .map(|h| format!("{}={}", h.row_id, h.title))
                .collect()
        };
        assert_eq!(hits("premier"), ["a=Premier"]);
        assert!(hits("second").is_empty());
        let write = |rows: Value| {
            store
                .update_page(
                    &base,
                    PagePatch {
                        content: Some(content(rows)),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        // La seconde change : rien ne change pour « [[ ».
        write(json!([{ "id": "a", "cells": { "t": "Premier" } }, { "id": "a", "cells": { "t": "Troisième" } }]));
        assert_eq!(stored_titles(&store, &base), [("a".to_owned(), "Premier".to_owned())]);
        // La première change : son titre suit.
        write(json!([{ "id": "a", "cells": { "t": "Quatrième" } }, { "id": "a", "cells": { "t": "Troisième" } }]));
        assert_eq!(stored_titles(&store, &base), [("a".to_owned(), "Quatrième".to_owned())]);
        // La seconde part : la première reste proposée.
        write(json!([{ "id": "a", "cells": { "t": "Quatrième" } }]));
        assert_eq!(hits("quatrieme"), ["a=Quatrième"]);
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

    // --- Repli du texte cherché (issue 520) --------------------------------------------------

    fn fold_suite() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/fold_cases.json")).unwrap()
    }

    fn paragraph_doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
    }

    fn titled_base(titles: &[&str]) -> Value {
        let rows: Vec<Value> = titles
            .iter()
            .enumerate()
            .map(|(n, title)| json!({ "id": format!("r{n}"), "cells": { "t": title } }))
            .collect();
        json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": rows, "views": [] })
    }

    /// Mots des deux index, avec leur place : `(page, bloc ou ligne, mot, rang du mot)`. Deux
    /// bases au même contenu ont les mêmes, quel que soit le chemin qui les a indexées.
    fn indexed_words(store: &SqliteStore) -> Vec<(String, String, String, i64)> {
        store
            .conn
            .execute_batch(
                "CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_words USING fts5vocab(main, search, instance);
                 CREATE VIRTUAL TABLE IF NOT EXISTS temp.title_words USING fts5vocab(main, row_title_search, instance);",
            )
            .unwrap();
        let mut words = Vec::new();
        for sql in [
            "SELECT p.title, t.block, w.term, w.offset FROM temp.search_words w
             JOIN search_text t ON t.id = w.doc JOIN pages p ON p.id = t.page_id",
            "SELECT p.title, 'titre:' || t.row_id, w.term, w.offset FROM temp.title_words w
             JOIN row_titles t ON t.id = w.doc JOIN pages p ON p.id = t.page_id",
        ] {
            let mut stmt = store.conn.prepare(sql).unwrap();
            let found = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                .unwrap();
            words.extend(found.map(|w| w.unwrap()));
        }
        words.sort();
        words
    }

    /// Suite partagée avec l'interface (`fold_cases.json`) : chaque saisie trouve son texte dans
    /// la recherche globale (texte d'un bloc, titre d'une page) et parmi les lignes proposées par
    /// « [[ » (titre d'une ligne). Le filtre des bases lit la même suite (`database.rs`).
    #[test]
    fn fold_shared_finds_in_search_and_row_titles() {
        let suite = fold_suite();
        let cases = suite["finds"].as_array().unwrap();
        assert!(cases.len() >= 42);
        for case in cases {
            let (name, query) = (&case["name"], case["query"].as_str().unwrap());
            let (text, expected) = (case["text"].as_str().unwrap(), case["found"].as_bool().unwrap());
            let store = SqliteStore::open_in_memory().unwrap();
            let doc = page(&store, "Page", PageKind::Document, paragraph_doc(text));
            let titled = page(
                &store,
                text,
                PageKind::Document,
                json!({ "type": "doc", "content": [] }),
            );
            let base = page(&store, "Base", PageKind::Database, titled_base(&[text]));
            let hits = found(&store, query);
            assert_eq!(hits.contains(&(doc.clone(), "b0".into())), expected, "bloc : {name}");
            assert_eq!(
                hits.contains(&(titled.clone(), String::new())),
                expected,
                "titre : {name}"
            );
            // La ligne est trouvée aussi par la recherche globale, et proposée par « [[ ».
            assert_eq!(
                hits.contains(&(base.clone(), "r:r0".into())),
                expected,
                "ligne : {name}"
            );
            let rows: Vec<String> = store
                .search_rows(query, 5)
                .unwrap()
                .into_iter()
                .map(|h| h.row_id)
                .collect();
            assert_eq!(rows == ["r0"], expected, "« [[ » : {name}");
        }
    }

    /// Extrait d'un résultat : le mot trouvé est surligné en entier, même quand il n'a pas la
    /// longueur de la saisie (« coeur » dans « Cœur », « strasse » dans « Straße »).
    #[test]
    fn fold_shared_highlights_fall_on_the_found_word() {
        let suite = fold_suite();
        let cases = suite["highlights"].as_array().unwrap();
        assert!(cases.len() >= 11);
        for case in cases {
            let store = SqliteStore::open_in_memory().unwrap();
            page(
                &store,
                "Page",
                PageKind::Document,
                paragraph_doc(case["text"].as_str().unwrap()),
            );
            let hits = store.search(case["query"].as_str().unwrap(), 10).unwrap();
            assert_eq!(hits.len(), 1, "{}", case["name"]);
            let marked = hits[0].snippet.replace(MARK_START, "[").replace(MARK_END, "]");
            assert_eq!(marked, case["words"].as_str().unwrap(), "{}", case["name"]);
        }
    }

    /// L'index compte les mêmes mots que le texte d'origine, pour chaque lettre de la table et
    /// chaque séparateur : le mot qui suit est surligné, lui et lui seul. Vérifié dans l'index
    /// lui-même, dont le découpage (`unicode61`) n'est pas celui de Rust.
    #[test]
    fn fold_keeps_the_words_of_the_text() {
        let suite = fold_suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let mut texts: Vec<String> = suite["letters"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| format!("mot {}mot suivant", entry["from"].as_str().unwrap()))
            .collect();
        for code in suite["separators"].as_array().unwrap() {
            let separator = char::from_u32(u32::from_str_radix(code.as_str().unwrap(), 16).unwrap()).unwrap();
            texts.push(format!("mot{separator}suivant"));
        }
        for text in &texts {
            let id = page(&store, "Page", PageKind::Document, paragraph_doc(text));
            let hits = store.search("suivant", 10).unwrap();
            assert_eq!(hits.len(), 1, "{text:?}");
            // Le texte gardé (ses espaces réduites à une par l'extraction), mot suivant surligné.
            let stored: String = store
                .conn
                .query_row(
                    "SELECT text FROM search_text WHERE page_id = ?1 AND block = 'b0'",
                    [&id],
                    |r| r.get(0),
                )
                .unwrap();
            let (before, _) = stored.rsplit_once("suivant").unwrap();
            assert_eq!(hits[0].snippet, format!("{before}\u{1}suivant\u{2}"), "{text:?}");
            store.delete_page(&id).unwrap();
        }
    }

    /// Migration n° 29 sur une base écrite avant elle : ce qui était indexé est replié, dans les
    /// deux index, et la base a exactement les mots d'une base neuve au même contenu. Écrire
    /// ensuite (modifier, retirer) laisse l'index juste.
    #[test]
    fn the_fold_migration_refolds_what_was_indexed() {
        use crate::store::MIGRATIONS;
        let fill = |store: &SqliteStore| -> (String, String, String) {
            let doc = page(
                store,
                "Łódź",
                PageKind::Document,
                json!({ "type": "doc", "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Un Cœur vaillant, des ﬁnances saines." }] },
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Rien de spécial ici : été, déjà, « guillemets »." }] },
                    // Un caractère NUL devant des lettres de la table : repris par la migration,
                    // puis retiré par un déclencheur, qui doit retirer les mêmes mots.
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Note\u{0} Ǆungla ﬂoue" }] },
                ] }),
            );
            let plain = page(
                store,
                "Carnet d’été",
                PageKind::Document,
                paragraph_doc("Texte simple."),
            );
            let base = page(
                store,
                "Adresses",
                PageKind::Database,
                titled_base(&["Hauptstraße 12", "Đorđe Balašević", "Rue du Bac", "Nul\u{0} Ǌegoš"]),
            );
            (doc, plain, base)
        };
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (doc, plain, base) = {
            let store = SqliteStore::open_with_migrations(&path, &MIGRATIONS[..28]).unwrap();
            assert_eq!(store.schema_version().unwrap(), 28);
            let ids = fill(&store);
            // Avant la migration : les lettres qui ne se décomposent pas ne se replient pas.
            assert!(found(&store, "coeur").is_empty());
            assert!(found(&store, "lodz").is_empty());
            assert!(store.search_rows("hauptstrasse", 5).unwrap().is_empty());
            assert!(indexed_words(&store).iter().any(|w| w.2 == "cœur"));
            assert!(!indexed_words(&store).iter().any(|w| w.2 == "coeur"));
            ids
        };
        {
            let store = SqliteStore::open(&path).unwrap();
            assert_eq!(store.schema_version().unwrap(), crate::store::SCHEMA_VERSION);
            // Sauvegardée avant d'être migrée, comme pour toute migration.
            let saved = std::fs::read_dir(dir.path().join("backups")).unwrap().count();
            assert_eq!(saved, 1);
            assert_eq!(found(&store, "coeur"), [(doc.clone(), "b0".into())]);
            assert_eq!(found(&store, "cœur"), [(doc.clone(), "b0".into())]);
            assert_eq!(found(&store, "finances sai"), [(doc.clone(), "b0".into())]);
            assert_eq!(found(&store, "lodz"), [(doc.clone(), String::new())]);
            assert_eq!(
                found(&store, "ete"),
                [(plain.clone(), String::new()), (doc.clone(), "b1".into())]
            );
            let rows = |query: &str| -> Vec<String> {
                store
                    .search_rows(query, 5)
                    .unwrap()
                    .into_iter()
                    .map(|h| h.row_id)
                    .collect()
            };
            assert_eq!(rows("hauptstrasse"), ["r0"]);
            assert_eq!(rows("dorde bal"), ["r1"]);
            assert_eq!(rows("bac"), ["r2"]);
            assert_eq!(rows("njegos"), ["r3"]);
            assert_eq!(found(&store, "dzungla floue"), [(doc.clone(), "b2".into())]);
            // Le texte gardé est celui d'origine : seuls les mots indexés ont changé.
            assert_eq!(
                store.search("coeur", 5).unwrap()[0].snippet,
                "Un \u{1}Cœur\u{2} vaillant, des ﬁnances saines."
            );
            // Les mêmes mots qu'une base neuve.
            let fresh = SqliteStore::open_in_memory().unwrap();
            fill(&fresh);
            assert_eq!(indexed_words(&store), indexed_words(&fresh));
            assert!(indexed_words(&store).iter().any(|w| w.2 == "coeur"));
            assert!(!indexed_words(&store)
                .iter()
                .any(|w| w.2 == "cœur" || w.2 == "hauptstraße"));

            // Écritures après la migration : texte modifié, titre changé, ligne et page retirées.
            store
                .update_page(
                    &doc,
                    PagePatch {
                        title: Some("Ærø".into()),
                        content: Some(paragraph_doc("Une Œuvre brève.")),
                        ..Default::default()
                    },
                )
                .unwrap();
            store
                .update_page(
                    &base,
                    PagePatch {
                        content: Some(titled_base(&["Hauptstrasse 12"])),
                        ..Default::default()
                    },
                )
                .unwrap();
            store.delete_page(&plain).unwrap();
            assert!(found(&store, "coeur").is_empty());
            assert!(found(&store, "lodz").is_empty());
            assert_eq!(found(&store, "oeuvre"), [(doc.clone(), "b0".into())]);
            assert_eq!(found(&store, "aero"), [(doc.clone(), String::new())]);
            assert_eq!(rows("hauptstraße"), ["r0"]);
            assert!(rows("dorde").is_empty());
            assert!(rows("njegos").is_empty());
            assert!(found(&store, "dzungla").is_empty());
            let fresh = SqliteStore::open_in_memory().unwrap();
            page(&fresh, "Ærø", PageKind::Document, paragraph_doc("Une Œuvre brève."));
            page(
                &fresh,
                "Adresses",
                PageKind::Database,
                titled_base(&["Hauptstrasse 12"]),
            );
            assert_eq!(indexed_words(&store), indexed_words(&fresh));
            let check: String = store
                .conn
                .query_row("PRAGMA integrity_check", [], |r| r.get(0))
                .unwrap();
            assert_eq!(check, "ok");
        }
        // Rouverte : rien à refaire, pas de seconde sauvegarde.
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(std::fs::read_dir(dir.path().join("backups")).unwrap().count(), 1);
        assert_eq!(found(&store, "oeuvre"), [(doc, "b0".into())]);
        assert!(store.pending_catch_ups().unwrap().is_empty());
    }

    /// Migration n° 29 sur une base réelle de la v0.1 (`tests/fixtures/v0.1.db`), où l'on a écrit,
    /// comme la v0.1 l'aurait fait, des lettres qui ne se décomposent pas. Menée d'abord au schéma
    /// d'avant (n° 28, une installation à jour), puis migrée : aucune donnée ne change (pages,
    /// texte cherché, titres des lignes : octet pour octet), la base d'avant est sauvegardée, et
    /// l'index a les mots de la même base migrée d'une traite.
    #[test]
    fn the_fold_migration_on_a_real_v0_1_database() {
        use crate::store::MIGRATIONS;
        let copy = || {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("notylus.db");
            std::fs::copy(concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/v0.1.db"), &path).unwrap();
            let conn = rusqlite::Connection::open(&path).unwrap();
            conn.execute_batch(
                "UPDATE pages SET title = 'Cœur de Łódź',
                        content = replace(content, 'Réunion du 20 octobre', 'Œuvre de Đorđe, Straße 12')
                    WHERE id = 'document';
                 UPDATE pages SET content = replace(content, 'Équipe', 'Ærø ﬁnances') WHERE id = 'base';",
            )
            .unwrap();
            assert_eq!(conn.changes(), 1);
            (dir, path)
        };
        // Tout ce que la base garde, lu sans passer par le cœur.
        let dump = |path: &std::path::Path| -> Vec<String> {
            let conn = rusqlite::Connection::open(path).unwrap();
            let mut lines = Vec::new();
            for sql in [
                "SELECT quote(id) || quote(parent_id) || quote(title) || quote(icon) || quote(kind) || quote(content)
                    || quote(position) || quote(created_at) || quote(updated_at) || quote(cover) FROM pages ORDER BY id",
                "SELECT quote(page_id) || quote(position) || quote(data) FROM db_rows ORDER BY page_id, position",
                "SELECT quote(key) || quote(value) FROM settings ORDER BY key",
                "SELECT quote(id) || quote(page_id) || quote(block) || quote(text) FROM search_text ORDER BY id",
                "SELECT quote(id) || quote(page_id) || quote(row_id) || quote(title) FROM row_titles ORDER BY id",
            ] {
                let mut stmt = conn.prepare(sql).unwrap();
                lines.extend(stmt.query_map([], |r| r.get::<_, String>(0)).unwrap().map(|l| l.unwrap()));
            }
            lines
        };
        let (dir, path) = copy();
        {
            let store = SqliteStore::open_with_migrations(&path, &MIGRATIONS[..28]).unwrap();
            assert_eq!(store.schema_version().unwrap(), 28);
            assert!(store.pending_catch_ups().unwrap().is_empty());
            assert!(indexed_words(&store).iter().any(|w| w.2 == "cœur"));
            assert!(found(&store, "coeur").is_empty());
        }
        let before = dump(&path);
        assert!(before.iter().any(|line| line.contains("Œuvre de Đorđe, Straße 12")));
        assert!(before.iter().any(|line| line.contains("Ærø ﬁnances")));

        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.schema_version().unwrap(), crate::store::SCHEMA_VERSION);
        // Tout se trouve, par l'écriture simple.
        let pages = |query: &str| -> Vec<(String, String)> { found(&store, query) };
        assert_eq!(pages("coeur lodz"), [("document".into(), String::new())]);
        assert_eq!(pages("oeuvre dorde strasse"), [("document".into(), "b0".into())]);
        assert_eq!(pages("aero fi"), [("base".into(), "r:ligne-2".into())]);
        let rows: Vec<String> = store
            .search_rows("aero finances", 5)
            .unwrap()
            .into_iter()
            .map(|h| h.row_id)
            .collect();
        assert_eq!(rows, ["ligne-2"]);
        // Ce qui se trouvait déjà se trouve encore.
        assert_eq!(pages("decisions importantes"), [("document".into(), "b1".into())]);
        assert_eq!(pages("budget").len(), 3);
        let words = indexed_words(&store);
        drop(store);

        // Aucune donnée n'a changé, et la base d'avant est sauvegardée telle quelle.
        assert_eq!(dump(&path), before);
        let saved: Vec<_> = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .map(|entry| entry.unwrap().path())
            .collect();
        assert_eq!(saved.len(), 1);
        assert!(saved[0].to_string_lossy().ends_with("-v28.db"));
        assert_eq!(dump(&saved[0]), before);

        // La même base migrée d'une traite (de la v0.1 à aujourd'hui) : les mêmes mots indexés.
        let (_direct_dir, direct_path) = copy();
        let direct = SqliteStore::open(&direct_path).unwrap();
        assert_eq!(indexed_words(&direct), words);
        assert!(words.iter().any(|w| w.2 == "coeur") && words.iter().any(|w| w.2 == "strasse"));
        assert!(!words
            .iter()
            .any(|w| ["cœur", "straße", "łódź", "đorđe"].contains(&w.2.as_str())));
    }

    /// Une connexion quelconque (une version d'avant de l'application, un outil) écrit dans une
    /// base migrée : les déclencheurs replient sans fonction enregistrée, et l'index reste juste.
    #[test]
    fn a_plain_connection_keeps_the_folded_index_right() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let id = {
            let store = SqliteStore::open(&path).unwrap();
            page(&store, "Carnet", PageKind::Document, paragraph_doc("Un Cœur vaillant."))
        };
        {
            let conn = rusqlite::Connection::open(&path).unwrap();
            conn.execute("UPDATE pages SET title = 'Straße de Łódź' WHERE id = ?1", [&id])
                .unwrap();
            conn.execute(
                "UPDATE search_text SET text = 'Une Œuvre' WHERE page_id = ?1 AND block = 'b0'",
                [&id],
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(found(&store, "strasse lodz"), [(id.clone(), String::new())]);
        assert_eq!(found(&store, "oeuvre"), [(id.clone(), "b0".into())]);
        assert!(found(&store, "coeur").is_empty());
        let fresh = SqliteStore::open_in_memory().unwrap();
        page(&fresh, "Straße de Łódź", PageKind::Document, paragraph_doc("Une Œuvre"));
        assert_eq!(indexed_words(&store), indexed_words(&fresh));
    }

    /// Un texte qui porte un caractère NUL (U+0000 : collé depuis un fichier, importé) est indexé
    /// comme un autre, où que soit le NUL : ses lettres de la table sont repliées, ce qui suit le
    /// NUL compris. `GLOB`, dans l'expression des déclencheurs, s'arrête au NUL : sans le détour
    /// de `fold_sql!`, « œuvre » ne se trouvait plus, et modifier le bloc d'une base migrée
    /// laissait un mot fantôme. Par l'API : écrire, modifier, supprimer, puis les mots d'une base
    /// neuve au même contenu.
    #[test]
    fn a_text_with_a_nul_is_indexed_like_any_other() {
        for text in [
            "Note\u{0} Œuvre de Łódź",
            "\u{0}Œuvre de Łódź",
            "Œuvre de Łódź\u{0}",
            "Œuvre\u{0}\u{0} de\u{0}Łódź",
        ] {
            let store = SqliteStore::open_in_memory().unwrap();
            let doc = page(&store, "Page", PageKind::Document, paragraph_doc(text));
            let titled = page(
                &store,
                text,
                PageKind::Document,
                json!({ "type": "doc", "content": [] }),
            );
            let base = page(&store, "Base", PageKind::Database, titled_base(&[text, "Autre"]));
            let rows = |query: &str| -> Vec<String> {
                store
                    .search_rows(query, 5)
                    .unwrap()
                    .into_iter()
                    .map(|h| h.row_id)
                    .collect()
            };
            for query in ["oeuvre", "œuvre", "lodz", "Łódź", "oeuvre de lodz"] {
                let hits = found(&store, query);
                assert!(
                    hits.contains(&(doc.clone(), "b0".into())),
                    "bloc : {query} dans {text:?}"
                );
                assert!(
                    hits.contains(&(titled.clone(), String::new())),
                    "titre : {query} dans {text:?}"
                );
                assert!(
                    hits.contains(&(base.clone(), "r:r0".into())),
                    "ligne : {query} dans {text:?}"
                );
                assert_eq!(rows(query), ["r0"], "« [[ » : {query} dans {text:?}");
            }
            // Le texte gardé est celui d'origine, NUL compris.
            let stored: String = store
                .conn
                .query_row(
                    "SELECT text FROM search_text WHERE page_id = ?1 AND block = 'b0'",
                    [&doc],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(stored, text);
            let fresh = SqliteStore::open_in_memory().unwrap();
            page(&fresh, "Page", PageKind::Document, paragraph_doc(text));
            page(
                &fresh,
                text,
                PageKind::Document,
                json!({ "type": "doc", "content": [] }),
            );
            page(&fresh, "Base", PageKind::Database, titled_base(&[text, "Autre"]));
            assert_eq!(indexed_words(&store), indexed_words(&fresh), "{text:?}");

            // Modifier : les mots d'avant partent tous, ceux d'après sont repliés.
            let after = "Straße\u{0} de Đorđe";
            for (id, patch) in [
                (
                    &doc,
                    PagePatch {
                        content: Some(paragraph_doc(after)),
                        ..Default::default()
                    },
                ),
                (
                    &titled,
                    PagePatch {
                        title: Some(after.into()),
                        ..Default::default()
                    },
                ),
                (
                    &base,
                    PagePatch {
                        content: Some(titled_base(&[after, "Autre"])),
                        ..Default::default()
                    },
                ),
            ] {
                store.update_page(id, patch).unwrap();
            }
            for query in ["oeuvre", "œuvre", "lodz"] {
                assert!(found(&store, query).is_empty(), "{query} après {text:?}");
                assert!(rows(query).is_empty(), "{query} après {text:?}");
            }
            assert_eq!(found(&store, "strasse dorde").len(), 3, "{text:?}");
            assert_eq!(rows("strasse dorde"), ["r0"], "{text:?}");
            let fresh = SqliteStore::open_in_memory().unwrap();
            page(&fresh, "Page", PageKind::Document, paragraph_doc(after));
            page(
                &fresh,
                after,
                PageKind::Document,
                json!({ "type": "doc", "content": [] }),
            );
            page(&fresh, "Base", PageKind::Database, titled_base(&[after, "Autre"]));
            assert_eq!(indexed_words(&store), indexed_words(&fresh), "{text:?}");

            // Supprimer : plus un mot du texte, ni dans un index ni dans l'autre.
            store
                .update_page(
                    &doc,
                    PagePatch {
                        content: Some(json!({ "type": "doc", "content": [] })),
                        ..Default::default()
                    },
                )
                .unwrap();
            store.delete_page(&titled).unwrap();
            store
                .update_page(
                    &base,
                    PagePatch {
                        content: Some(titled_base(&["Autre"])),
                        ..Default::default()
                    },
                )
                .unwrap();
            assert!(found(&store, "strasse").is_empty(), "{text:?}");
            assert!(rows("dorde").is_empty(), "{text:?}");
            let fresh = SqliteStore::open_in_memory().unwrap();
            page(
                &fresh,
                "Page",
                PageKind::Document,
                json!({ "type": "doc", "content": [] }),
            );
            page(&fresh, "Base", PageKind::Database, titled_base(&["Autre"]));
            assert_eq!(indexed_words(&store), indexed_words(&fresh), "{text:?}");
        }
    }

    /// L'index garde le texte replié, `search_text` le texte d'origine : les commandes de FTS5 qui
    /// supposent l'un reflet de l'autre ne valent plus (en-tête du module). `'integrity-check'`
    /// comparé au contenu échoue sur un index juste, et `'rebuild'` referait sans erreur un index
    /// non replié : le cœur ne s'en sert nulle part.
    #[test]
    fn the_index_is_not_the_mirror_of_its_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        // Avec `rank` à 1, l'index est comparé à ce que donnerait son contenu ; sans, à lui-même.
        let check = |store: &SqliteStore| {
            store
                .conn
                .execute("INSERT INTO search (search, rank) VALUES ('integrity-check', 1)", [])
        };
        let check_alone = |store: &SqliteStore| {
            store
                .conn
                .execute("INSERT INTO search (search) VALUES ('integrity-check')", [])
        };
        let plain = page(
            &store,
            "Page",
            PageKind::Document,
            paragraph_doc("Un texte simple, déjà."),
        );
        check(&store).unwrap();
        let folded = page(&store, "Autre", PageKind::Document, paragraph_doc("Un Cœur vaillant."));
        assert_eq!(found(&store, "coeur"), [(folded.clone(), "b0".into())]);
        assert!(check(&store).is_err());
        check_alone(&store).unwrap();
        // Reconstruit par FTS5 : plus de repli, sans une erreur.
        store
            .conn
            .execute("INSERT INTO search (search) VALUES ('rebuild')", [])
            .unwrap();
        check(&store).unwrap();
        assert!(found(&store, "coeur").is_empty());
        assert_eq!(found(&store, "simple"), [(plain, "b0".into())]);
        // Aucune source du cœur ne reconstruit ainsi, hors essais.
        let sources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut pending = vec![sources];
        while let Some(dir) = pending.pop() {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    pending.push(path);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    let source = std::fs::read_to_string(&path).unwrap();
                    let code = source.split("\nmod tests").next().unwrap();
                    let code: String = code.lines().filter(|l| !l.trim_start().starts_with("//")).collect();
                    assert!(!code.contains("'rebuild'"), "{}", path.display());
                }
            }
        }
    }

    /// Une base neuve passe par toutes les migrations, sur une connexion nue comprise : la n° 29
    /// enregistre elle-même la fonction dont elle se sert.
    #[test]
    fn the_fold_migration_runs_on_a_plain_connection() {
        use crate::store::{migrate, MIGRATIONS};
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        migrate(&mut conn, MIGRATIONS, None).unwrap();
        let triggers: Vec<String> = conn
            .prepare(
                "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('search_text', 'row_titles')",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|sql| sql.unwrap())
            .collect();
        assert_eq!(triggers.len(), 6);
        for sql in triggers {
            assert!(sql.contains("'œ', 'oe'"), "{sql}");
            assert!(
                !sql.contains("inkoi_"),
                "aucune fonction enregistrée dans un déclencheur"
            );
        }
    }

    /// Les déclencheurs de l'index portent la table des lettres (`fold_sql!`) : une requête qui
    /// les entraîne coûte de 0,1 à 0,3 ms à préparer. Celles du cœur passent par
    /// `prepare_cached` : préparées une fois par connexion, pas à chaque écriture (renommer une
    /// page passait de 0,4 à 1,4 ms). Lu dans les sources, hors essais.
    #[test]
    fn writes_that_index_are_prepared_once() {
        let indexing = |sql: &str| {
            let sql = sql.split_whitespace().collect::<Vec<_>>().join(" ");
            ["search_text", "row_titles", "pages"].iter().any(|table| {
                sql.starts_with(&format!("INSERT INTO {table} "))
                    || sql.starts_with(&format!("DELETE FROM {table} "))
                    || (sql.starts_with(&format!("UPDATE {table} SET "))
                        && (*table != "pages" || sql.contains("title")))
            })
        };
        assert!(indexing("UPDATE pages SET parent_id = ?2,\n title = ?3 WHERE id = ?1"));
        assert!(indexing("DELETE FROM pages WHERE id = ?1"));
        assert!(!indexing("UPDATE pages SET position = ?2 WHERE id = ?1"));
        let mut folders = vec![std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src")];
        let mut checked = 0;
        while let Some(folder) = folders.pop() {
            for entry in std::fs::read_dir(folder).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    folders.push(path);
                    continue;
                }
                if path.extension().is_none_or(|e| e != "rs") {
                    continue;
                }
                let source = std::fs::read_to_string(&path).unwrap();
                let code = source.split("\nmod tests").next().unwrap();
                // Préparée à chaque appel : `execute("…")` comme `prepare("…")`.
                for call in [".execute(", ".prepare("] {
                    for (at, _) in code.match_indices(call) {
                        checked += 1;
                        let rest = code[at + call.len()..].trim_start();
                        let Some(literal) = rest.strip_prefix('"') else {
                            continue;
                        };
                        let sql = &literal[..literal.find('"').unwrap_or(literal.len())];
                        assert!(
                            !indexing(sql),
                            "{} : « {sql} » entraîne les déclencheurs de l'index, à préparer par `prepare_cached`",
                            path.display()
                        );
                    }
                }
            }
        }
        assert!(checked > 100, "{checked} écritures lues");
    }

    #[test]
    fn queries_are_folded_like_the_index() {
        assert_eq!(fts_query("Cœur vaill").as_deref(), Some("\"Coeur\" \"vaill\"*"));
        assert_eq!(fts_query("straße").as_deref(), Some("\"strasse\"*"));
        assert_eq!(fts_query("porte-monnaie").as_deref(), Some("\"porte-monnaie\"*"));
        assert_eq!(row_fts_query("Đorđe ﬁn"), "\"dorde\"* \"fin\"*");
        assert_eq!(title_words("Hauptstraße — Ærø"), ["hauptstrasse", "aero"]);
        // Les signes des autres écritures restent (PR 517).
        assert_eq!(title_words("Ελληνικά हिन्दी"), ["ελληνικά", "हिन्दी"]);
    }
}
