//! Projets Livre (ADR 0016 §1, L1.2).
//!
//! Une page Livre (`PageKind::Book`) a pour contenu sa **mise en page** (`BookContent`, format
//! `docs/formats/book.md`), validée ici. Ses parties sont des pages enfants ordinaires, des
//! documents le plus souvent ; leur **rôle** (couverture, chapitre, index…) est une métadonnée de
//! page, `page_meta.appearance.bookRole`, synchronisée avec elle comme le reste de l'apparence.
//! Une page sans rôle (ou d'un rôle inconnu de cette version) est un chapitre ; retirer le rôle
//! ou sortir la page du livre ne perd rien.
//!
//! [`SqliteStore::book_outline`] lit le plan du livre (parties dans l'ordre de l'arbre, rôles,
//! nombre de mots) sans relire les contenus : les mots viennent du texte déjà indexé pour la
//! recherche (`search_text`).

use std::collections::HashMap;

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::content::ContentShapeError;
use crate::error::{CoreError, Result};
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Clé du rôle dans `page_meta.appearance`.
pub const ROLE_KEY: &str = "bookRole";

/// Formats de page proposés ; `custom` prend `width` et `height`.
pub const FORMATS: [&str; 4] = ["a5", "6x9", "a4", "custom"];

/// Format de la page imprimée (millimètres pour `custom`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookFormat {
    pub preset: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub height: Option<f64>,
}

/// Marges en millimètres ; intérieure (petit fond) et extérieure pour les pages en vis-à-vis.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookMargins {
    pub inner: f64,
    pub outer: f64,
    pub top: f64,
    pub bottom: f64,
}

/// Polices (noms des piles de l'application), corps en points, interligne.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookFonts {
    pub body: String,
    pub headings: String,
    pub size: f64,
    pub line_height: f64,
}

/// Numérotation des notes de bas de page : reprise à chaque chapitre, ou continue.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoteNumbering {
    Chapter,
    Book,
}

/// Mise en page d'un livre. Tous les champs sont facultatifs (valeurs par défaut :
/// [`BookContent::effective`]) ; les champs inconnus sont gardés (`rest`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookContent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub subtitle: Option<String>,
    /// Code BCP 47 (`fr`, `en-GB`…), pour la césure et l'EPUB.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub language: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub publisher: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub isbn: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub format: Option<BookFormat>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub margins: Option<BookMargins>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub fonts: Option<BookFonts>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub note_numbering: Option<NoteNumbering>,
    /// Chaque chapitre commence sur une page de droite (impaire).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub chapters_on_recto: Option<bool>,
    /// En-têtes courants (titre du livre à gauche, du chapitre à droite).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub running_heads: Option<bool>,
    /// Numéros de page en pied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub page_numbers: Option<bool>,
    /// Objectif de mots du livre entier (L1.8).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "number"))]
    pub goal_words: Option<u64>,
    /// Objectif de mots écrits par jour (L1.8).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "number"))]
    pub daily_goal: Option<u64>,
    #[serde(flatten)]
    #[cfg_attr(test, ts(skip))]
    pub rest: Map<String, Value>,
}

/// Bornes acceptées (millimètres, points) : au-delà, un livre ne s'imprime pas.
const PAGE_MM: std::ops::RangeInclusive<f64> = 70.0..=500.0;
const MARGIN_MM: std::ops::RangeInclusive<f64> = 0.0..=80.0;
const FONT_PT: std::ops::RangeInclusive<f64> = 6.0..=24.0;
const LINE_HEIGHT: std::ops::RangeInclusive<f64> = 0.8..=3.0;

fn shape(reason: impl Into<String>) -> ContentShapeError {
    ContentShapeError(reason.into())
}

/// ISBN-10 ou ISBN-13 (tirets et espaces permis), clé de contrôle vérifiée.
pub fn valid_isbn(isbn: &str) -> bool {
    let chars: Vec<char> = isbn.chars().filter(|c| !matches!(c, '-' | ' ')).collect();
    match chars.len() {
        10 => {
            let mut sum = 0;
            for (i, c) in chars.iter().enumerate() {
                let digit = match c {
                    'X' | 'x' if i == 9 => 10,
                    c => match c.to_digit(10) {
                        Some(d) => d,
                        None => return false,
                    },
                };
                sum += digit * (10 - i as u32);
            }
            sum % 11 == 0
        }
        13 => {
            let mut sum = 0;
            for (i, c) in chars.iter().enumerate() {
                let Some(d) = c.to_digit(10) else { return false };
                sum += if i % 2 == 0 { d } else { d * 3 };
            }
            sum % 10 == 0
        }
        _ => false,
    }
}

impl BookContent {
    /// Lit et valide une mise en page (écriture refusée si elle est hors bornes).
    pub fn from_value(value: &Value) -> std::result::Result<Self, ContentShapeError> {
        let book: BookContent = serde_json::from_value(value.clone()).map_err(|e| shape(e.to_string()))?;
        book.check()?;
        Ok(book)
    }

    fn check(&self) -> std::result::Result<(), ContentShapeError> {
        if let Some(format) = &self.format {
            if !FORMATS.contains(&format.preset.as_str()) {
                return Err(shape(format!("format « {} » inconnu", format.preset)));
            }
            if format.preset == "custom" {
                let ok = |v: Option<f64>| v.is_some_and(|v| PAGE_MM.contains(&v));
                if !ok(format.width) || !ok(format.height) {
                    return Err(shape("format libre : largeur et hauteur de 70 à 500 mm"));
                }
            }
        }
        if let Some(m) = &self.margins {
            if ![m.inner, m.outer, m.top, m.bottom]
                .iter()
                .all(|v| MARGIN_MM.contains(v))
            {
                return Err(shape("marges de 0 à 80 mm"));
            }
        }
        if let Some(f) = &self.fonts {
            if !FONT_PT.contains(&f.size) || !LINE_HEIGHT.contains(&f.line_height) {
                return Err(shape("corps de 6 à 24 pt, interligne de 0,8 à 3"));
            }
            if f.body.trim().is_empty() || f.headings.trim().is_empty() {
                return Err(shape("police du texte et des titres attendues"));
            }
        }
        // Objectifs d'écriture (L1.8) : au plus cent millions de mots.
        for goal in [self.goal_words, self.daily_goal].into_iter().flatten() {
            if goal > 100_000_000 {
                return Err(shape(format!("objectif de mots hors bornes : {goal}")));
            }
        }
        if let Some(isbn) = self.isbn.as_deref().filter(|i| !i.trim().is_empty()) {
            if !valid_isbn(isbn) {
                return Err(shape("ISBN invalide"));
            }
        }
        Ok(())
    }

    /// Mise en page avec les valeurs par défaut (A5, marges de 20 / 15 / 18 / 20 mm, texte à
    /// empattements en 11 pt, notes par chapitre, chapitres sur page de droite, en-têtes et
    /// numéros de page).
    pub fn effective(&self) -> BookContent {
        BookContent {
            format: Some(self.format.clone().unwrap_or(BookFormat {
                preset: "a5".into(),
                width: None,
                height: None,
            })),
            margins: Some(self.margins.clone().unwrap_or(BookMargins {
                inner: 20.0,
                outer: 15.0,
                top: 18.0,
                bottom: 20.0,
            })),
            fonts: Some(self.fonts.clone().unwrap_or(BookFonts {
                body: "serif".into(),
                headings: "serif".into(),
                size: 11.0,
                line_height: 1.4,
            })),
            note_numbering: Some(self.note_numbering.unwrap_or(NoteNumbering::Chapter)),
            chapters_on_recto: Some(self.chapters_on_recto.unwrap_or(true)),
            running_heads: Some(self.running_heads.unwrap_or(true)),
            page_numbers: Some(self.page_numbers.unwrap_or(true)),
            ..self.clone()
        }
    }
}

/// Rôle d'une partie dans le livre (`page_meta.appearance.bookRole`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum BookRole {
    Cover,
    TitlePage,
    Dedication,
    Introduction,
    Toc,
    Part,
    Chapter,
    Appendix,
    Index,
    Acknowledgements,
    BackCover,
}

impl BookRole {
    /// Rôle lu dans l'apparence d'une page : absent ou inconnu, c'est un chapitre.
    pub fn of(role: Option<&str>) -> BookRole {
        role.and_then(|r| serde_json::from_value(Value::String(r.to_owned())).ok())
            .unwrap_or(BookRole::Chapter)
    }
}

/// Une partie du livre, dans l'ordre de l'arbre.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookPart {
    pub id: String,
    pub title: String,
    pub kind: PageKind,
    pub role: BookRole,
    /// 0 pour un enfant direct du livre ; une partie (`part`) contient ses chapitres.
    pub depth: u32,
    /// Mots du texte indexé de la page (0 pour une page non indexée : carnet, journal fermé).
    #[cfg_attr(test, ts(type = "number"))]
    pub words: u64,
}

/// Plan d'un livre : ses parties dans l'ordre, et le total des mots.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BookOutline {
    pub book_id: String,
    pub parts: Vec<BookPart>,
    #[cfg_attr(test, ts(type = "number"))]
    pub words: u64,
}

/// Écriture sans espaces entre les mots (idéogrammes chinois et japonais, kana, hangul) : chaque
/// caractère compte pour un mot, comme dans Word.
pub fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x3040..=0x30FF       // hiragana, katakana
        | 0x3400..=0x4DBF     // extension A
        | 0x4E00..=0x9FFF     // idéogrammes unifiés
        | 0xAC00..=0xD7AF     // syllabes hangul
        | 0xF900..=0xFAFF     // idéogrammes de compatibilité
        | 0x20000..=0x3134F) // extensions B à G
}

/// Nombre de mots d'un texte : suites de caractères séparées par des espaces qui contiennent une
/// lettre ou un chiffre, et chaque idéogramme (chinois, japonais, coréen) à lui seul.
pub fn count_words(text: &str) -> u64 {
    let mut count = 0;
    // Suite en cours (hors idéogrammes) : contient-elle une lettre ou un chiffre ?
    let mut word = false;
    for c in text.chars() {
        if is_cjk(c) {
            count += 1 + u64::from(word);
            word = false;
        } else if c.is_whitespace() {
            count += u64::from(word);
            word = false;
        } else if c.is_alphanumeric() {
            word = true;
        }
    }
    count + u64::from(word)
}

impl SqliteStore {
    /// Plan du livre `book_id` : ses sous-pages dans l'ordre de l'arbre (parcours en profondeur),
    /// leur rôle et leurs mots. Deux requêtes indexées sur la branche du livre seulement : aucun
    /// contenu n'est relu ni parcouru (ADR 0007).
    pub fn book_outline(&self, book_id: &str) -> Result<BookOutline> {
        let exists: bool = self
            .conn
            .query_row("SELECT EXISTS(SELECT 1 FROM pages WHERE id = ?1)", [book_id], |r| {
                r.get(0)
            })?;
        if !exists {
            return Err(CoreError::PageNotFound(book_id.to_owned()));
        }
        // Branche du livre (index `pages_parent`), avec le rôle de chaque page.
        let mut stmt = self.conn.prepare(
            "WITH RECURSIVE branch(id) AS (
                 SELECT id FROM pages WHERE parent_id = ?1
                 UNION
                 SELECT p.id FROM pages p JOIN branch b ON p.parent_id = b.id
             )
             SELECT p.id, p.parent_id, p.title, p.kind, p.position,
                    CASE WHEN json_valid(m.appearance) THEN json_extract(m.appearance, '$.bookRole') END
             FROM branch JOIN pages p USING (id)
             LEFT JOIN page_meta m ON m.page_id = p.id",
        )?;
        struct Row {
            id: String,
            parent: Option<String>,
            title: String,
            kind: String,
            position: f64,
            role: Option<String>,
        }
        let rows: Vec<Row> = stmt
            .query_map([book_id], |r| {
                Ok(Row {
                    id: r.get(0)?,
                    parent: r.get(1)?,
                    title: r.get(2)?,
                    kind: r.get(3)?,
                    position: r.get(4)?,
                    // Rôle d'un autre type qu'un texte (apparence abîmée) : chapitre.
                    role: match r.get::<_, rusqlite::types::Value>(5)? {
                        rusqlite::types::Value::Text(s) => Some(s),
                        _ => None,
                    },
                })
            })?
            .collect::<rusqlite::Result<_>>()?;

        // Mots : texte déjà indexé des pages de la branche, sans les titres (bloc `''`).
        let mut words: HashMap<String, u64> = HashMap::new();
        {
            let mut stmt = self.conn.prepare(
                "WITH RECURSIVE branch(id) AS (
                     SELECT id FROM pages WHERE parent_id = ?1
                     UNION
                     SELECT p.id FROM pages p JOIN branch b ON p.parent_id = b.id
                 )
                 SELECT s.page_id, s.text FROM search_text s JOIN branch b ON s.page_id = b.id
                 WHERE s.block <> ''",
            )?;
            let mut query = stmt.query(params![book_id])?;
            while let Some(row) = query.next()? {
                let id: String = row.get(0)?;
                let text: String = row.get(1)?;
                *words.entry(id).or_default() += count_words(&text);
            }
        }

        // Ordre de l'arbre : parcours en profondeur depuis le livre.
        let mut children: HashMap<Option<&str>, Vec<&Row>> = HashMap::new();
        for row in &rows {
            children.entry(row.parent.as_deref()).or_default().push(row);
        }
        for list in children.values_mut() {
            list.sort_by(|a, b| a.position.total_cmp(&b.position));
        }
        let mut parts = Vec::with_capacity(rows.len());
        let mut stack: Vec<(&Row, u32)> = children
            .get(&Some(book_id))
            .map(|kids| kids.iter().rev().map(|r| (*r, 0)).collect())
            .unwrap_or_default();
        while let Some((row, depth)) = stack.pop() {
            parts.push(BookPart {
                id: row.id.clone(),
                title: row.title.clone(),
                kind: PageKind::parse(&row.kind),
                role: BookRole::of(row.role.as_deref()),
                depth,
                words: words.get(&row.id).copied().unwrap_or(0),
            });
            if let Some(kids) = children.get(&Some(row.id.as_str())) {
                stack.extend(kids.iter().rev().map(|r| (*r, depth + 1)));
            }
        }
        let total = parts.iter().map(|p| p.words).sum();
        Ok(BookOutline {
            book_id: book_id.to_owned(),
            parts,
            words: total,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::content::{validate, PageContent};
    use crate::model::{NewPage, PageMetaPatch, PagePatch};
    use serde_json::json;

    #[test]
    fn words_count_each_ideogram() {
        assert_eq!(count_words("Il était une fois, ici."), 5);
        assert_eq!(count_words("La suite — enfin !"), 3);
        assert_eq!(count_words("l'été"), 1);
        assert_eq!(count_words("   "), 0);
        // Un vers chinois : dix idéogrammes, la ponctuation pleine chasse ne compte pas.
        assert_eq!(count_words("世有苏伊士，亦有巴拿马。"), 10);
        assert_eq!(count_words("万艘商船过"), 5);
        assert_eq!(count_words("Inkoi软件v2"), 4);
        assert_eq!(count_words("2026年4月13日"), 6);
    }

    #[test]
    fn layout_is_validated_and_keeps_unknown_fields() {
        let book = json!({
            "author": "Ana", "language": "fr", "isbn": "978-2-07-036822-8",
            "format": { "preset": "6x9" },
            "margins": { "inner": 22.0, "outer": 16.0, "top": 18.0, "bottom": 20.0 },
            "fonts": { "body": "serif", "headings": "sans", "size": 11.0, "lineHeight": 1.4 },
            "noteNumbering": "book", "chaptersOnRecto": false, "future": { "x": 1 }
        });
        let read = PageContent::read(&PageKind::Book, 1, &book).unwrap();
        assert!(matches!(read, PageContent::Book(_)));
        assert_eq!(read.to_value(), book);
        assert!(validate(&PageKind::Book, &json!({})).is_ok());

        for bad in [
            json!({ "format": { "preset": "b5" } }),
            json!({ "format": { "preset": "custom", "width": 20 } }),
            json!({ "margins": { "inner": 120, "outer": 10, "top": 10, "bottom": 10 } }),
            json!({ "fonts": { "body": "serif", "headings": "serif", "size": 40, "lineHeight": 1.4 } }),
            json!({ "isbn": "978-2-07-036822-9" }),
            json!({ "noteNumbering": "page" }),
        ] {
            assert!(validate(&PageKind::Book, &bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn isbn_check_digits() {
        assert!(valid_isbn("0-306-40615-2"));
        assert!(valid_isbn("080442957X"));
        assert!(valid_isbn("9780306406157"));
        assert!(!valid_isbn("9780306406158"));
        assert!(!valid_isbn("12345"));
    }

    #[test]
    fn defaults_fill_only_missing_fields() {
        let book = BookContent::from_value(&json!({ "chaptersOnRecto": false })).unwrap();
        let eff = book.effective();
        assert_eq!(eff.chapters_on_recto, Some(false));
        assert_eq!(eff.format.unwrap().preset, "a5");
        assert_eq!(eff.note_numbering, Some(NoteNumbering::Chapter));
    }

    #[test]
    fn roles_default_to_chapter() {
        assert_eq!(BookRole::of(Some("titlePage")), BookRole::TitlePage);
        assert_eq!(BookRole::of(Some("rôle d'une version future")), BookRole::Chapter);
        assert_eq!(BookRole::of(None), BookRole::Chapter);
    }

    fn page(store: &SqliteStore, kind: PageKind, parent: Option<&str>, title: &str, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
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

    fn doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
    }

    fn role(store: &SqliteStore, id: &str, role: &str) {
        store
            .update_page_meta(
                id,
                PageMetaPatch {
                    appearance: Some(Some(json!({ ROLE_KEY: role, "accent": "teal" }))),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    #[test]
    fn outline_follows_the_tree_with_roles_and_words() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(&store, PageKind::Book, None, "Mon roman", json!({ "author": "Ana" }));
        let cover = page(&store, PageKind::Document, Some(&book), "Couverture", doc(""));
        let part = page(
            &store,
            PageKind::Document,
            Some(&book),
            "Première partie",
            doc("Ouverture"),
        );
        let ch1 = page(
            &store,
            PageKind::Document,
            Some(&part),
            "Chapitre 1",
            doc("Il était une fois, ici."),
        );
        let ch2 = page(
            &store,
            PageKind::Document,
            Some(&part),
            "Chapitre 2",
            doc("La suite — enfin !"),
        );
        let index = page(&store, PageKind::Document, Some(&book), "Index", doc(""));
        // Hors du livre : jamais compté.
        page(&store, PageKind::Document, None, "Ailleurs", doc("un deux trois"));
        role(&store, &cover, "cover");
        role(&store, &part, "part");
        role(&store, &index, "index");

        let outline = store.book_outline(&book).unwrap();
        let summary: Vec<(&str, BookRole, u32, u64)> = outline
            .parts
            .iter()
            .map(|p| (p.title.as_str(), p.role, p.depth, p.words))
            .collect();
        assert_eq!(
            summary,
            [
                ("Couverture", BookRole::Cover, 0, 0),
                ("Première partie", BookRole::Part, 0, 1),
                ("Chapitre 1", BookRole::Chapter, 1, 5),
                ("Chapitre 2", BookRole::Chapter, 1, 3),
                ("Index", BookRole::Index, 0, 0),
            ]
        );
        assert_eq!(outline.words, 9);
        assert_eq!(outline.parts[2].id, ch1);
        assert_eq!(outline.parts[3].id, ch2);

        // Retirer le rôle : la partie redevient un chapitre, rien d'autre ne change.
        store
            .update_page_meta(
                &part,
                PageMetaPatch {
                    appearance: Some(Some(json!({ "accent": "teal" }))),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(store.book_outline(&book).unwrap().parts[1].role, BookRole::Chapter);
        assert!(matches!(store.book_outline("absent"), Err(CoreError::PageNotFound(_))));
    }
}
