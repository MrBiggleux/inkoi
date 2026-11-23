//! Manuscrit Word découpé en livre (L1.11, ADR 0016).
//!
//! Un manuscrit réel n'a souvent aucun style de titre : les titres sont mis en forme à la main,
//! parfois avec un niveau hiérarchique, et un recueil d'articles répète une signature
//! (« 28-04-2023, Vitry-sur-Seine, Auteur »). [`outline`] repère donc les titres par quatre
//! indices, du plus sûr au moins sûr : style de titre, niveau hiérarchique, signature qui suit le
//! titre, mise en forme (gras d'un corps nettement plus grand que le texte). Il propose un rôle
//! pour chacun (partie, chapitre, intertitre) ; l'interface montre ce découpage, l'auteur le
//! corrige, et [`write_book`] crée le livre selon le plan validé, en une transaction.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::book::ROLE_KEY;
use crate::docx::{split_paragraph, DocBlock, Docx};
use crate::model::{NewPage, PageKind, PageMetaPatch, PagePatch};
use crate::{Result, SqliteStore};

/// Au-delà, ce n'est plus un titre (caractères, mots).
const MAX_TITLE_CHARS: usize = 160;
const MAX_TITLE_WORDS: usize = 24;

/// D'où vient un titre repéré.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum HeadingSource {
    Style,
    Outline,
    Signature,
    Format,
}

/// Rôle d'un titre dans le livre importé.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum HeadingRole {
    /// Partie : une page qui regroupe les chapitres qui la suivent.
    Part,
    /// Chapitre ou article : une page du livre.
    Chapter,
    /// Intertitre, dans le chapitre en cours.
    Section,
    /// Pas un titre : un paragraphe ordinaire.
    Text,
}

/// Un titre repéré.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManuscriptHeading {
    /// Index du bloc dans le manuscrit (stable entre l'aperçu et l'import).
    pub index: u32,
    pub text: String,
    /// Niveau relatif (1 le plus haut), pour l'affichage et les choix groupés.
    pub level: u8,
    pub source: HeadingSource,
    /// Rôle proposé.
    pub role: HeadingRole,
    /// Mots jusqu'au titre suivant.
    #[cfg_attr(test, ts(type = "number"))]
    pub words: u64,
}

/// Aperçu du découpage.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManuscriptOutline {
    /// Titre proposé (propriétés du document, sinon nom du fichier).
    pub title: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub words: u64,
    pub blocks: u32,
    /// Signatures repérées (« date, lieu, auteur »).
    pub signatures: u32,
    pub headings: Vec<ManuscriptHeading>,
    /// Mots avant le premier titre (page de début, si non vide).
    #[cfg_attr(test, ts(type = "number"))]
    pub preface_words: u64,
}

fn words(text: &str) -> u64 {
    crate::book::count_words(text)
}

/// Date en tête d'une signature : `j-m-aaaa` (ou `/`, `.`), suivie d'une virgule. Renvoie la
/// position (en caractères) où elle commence, à `from` ou plus loin.
fn signature_at(text: &str, from: usize) -> Option<usize> {
    let chars: Vec<char> = text.chars().collect();
    let digits = |i: usize, min: usize, max: usize| -> Option<usize> {
        let mut n = 0;
        while i + n < chars.len() && chars[i + n].is_ascii_digit() && n < max {
            n += 1;
        }
        (n >= min).then_some(i + n)
    };
    let sep = |i: usize| chars.get(i).is_some_and(|c| matches!(c, '-' | '/' | '.'));
    for start in from..chars.len() {
        if start > 0 && chars[start - 1].is_ascii_digit() {
            continue;
        }
        let Some(i) = digits(start, 1, 2) else { continue };
        if !sep(i) {
            continue;
        }
        let Some(j) = digits(i + 1, 1, 2) else { continue };
        if !sep(j) {
            continue;
        }
        let Some(k) = digits(j + 1, 4, 4).or_else(|| digits(j + 1, 2, 2)) else {
            continue;
        };
        let mut m = k;
        while chars.get(m).is_some_and(|c| *c == ' ') {
            m += 1;
        }
        if chars.get(m) == Some(&',') {
            return Some(start);
        }
    }
    None
}

fn short(block: &DocBlock) -> bool {
    !block.hint.list
        && block.node["type"] == "paragraph"
        && block.text.chars().count() <= MAX_TITLE_CHARS
        && block.text.split_whitespace().count() <= MAX_TITLE_WORDS
        // Une date seule, un numéro : jamais un titre (« II », « Un » le restent).
        && {
            let letters = block.text.chars().filter(|c| c.is_alphabetic()).count();
            let digits = block.text.chars().filter(|c| c.is_ascii_digit()).count();
            letters >= 1 && letters >= digits
        }
}

/// Prépare le manuscrit : un titre collé à sa signature est séparé en deux paragraphes. Renvoie
/// les index des signatures.
pub fn prepare(doc: &mut Docx) -> Vec<usize> {
    let mut signatures = Vec::new();
    let mut i = 0;
    while i < doc.blocks.len() {
        let block = &doc.blocks[i];
        if block.hint.list || block.node["type"] != "paragraph" {
            i += 1;
            continue;
        }
        if signature_at(&block.text, 0) == Some(0) && block.text.chars().count() <= 200 {
            signatures.push(i);
        } else if let Some(at) = signature_at(&block.text, 3).filter(|_| block.text.chars().count() <= 260) {
            // « Titre28-06-2024, Lieu, Auteur » : le titre, puis la signature.
            let head: String = block.text.chars().take(at).collect();
            if head.trim().chars().count() >= 3 && !head.trim_end().ends_with(['.', ':', ',']) {
                let (a, b) = split_paragraph(&block.node, at);
                let tail: String = block.text.chars().skip(at).collect();
                let hint = block.hint.clone();
                doc.blocks[i] = DocBlock {
                    node: a,
                    text: head.trim().to_owned(),
                    hint: hint.clone(),
                };
                doc.blocks.insert(
                    i + 1,
                    DocBlock {
                        node: b,
                        text: tail.trim().to_owned(),
                        hint,
                    },
                );
                signatures.push(i + 1);
                i += 2;
                continue;
            }
        }
        i += 1;
    }
    signatures
}

/// Repère les titres et propose un découpage. `fallback_title` : nom du fichier.
pub fn outline(doc: &Docx, signatures: &[usize], fallback_title: &str) -> ManuscriptOutline {
    let body = doc.body_size;
    // Candidats : (index, source, rang) ; un rang plus petit est un titre plus haut.
    let mut found: BTreeMap<usize, (HeadingSource, f32)> = BTreeMap::new();
    // Morceau d'une signature (nom de l'auteur, lieu) mis en forme comme un titre : pas un titre.
    let signed: Vec<String> = signatures.iter().map(|&i| doc.blocks[i].text.to_lowercase()).collect();
    let in_signature = |text: &str| {
        let text = text.to_lowercase();
        signed.iter().filter(|s| s.contains(&text)).take(2).count() >= 2
    };
    for (i, b) in doc.blocks.iter().enumerate() {
        if !short(b) || signatures.contains(&i) || in_signature(&b.text) {
            continue;
        }
        if let Some(level) = b.hint.style_level {
            found.insert(i, (HeadingSource::Style, level as f32));
        } else if let Some(level) = b.hint.outline {
            found.insert(i, (HeadingSource::Outline, level as f32 + 1.0));
        } else if b.hint.bold && b.hint.size >= body + 1.5 {
            // Corps plus grand : titre plus haut (rang dérivé du corps, après les niveaux).
            found.insert(i, (HeadingSource::Format, 40.0 - b.hint.size));
        }
    }
    // Titre d'article : le paragraphe court qui précède une signature.
    let mut articles = Vec::new();
    if signatures.len() >= 3 {
        for &s in signatures {
            if let Some(t) = (0..s)
                .rev()
                .take(2)
                .find(|&j| short(&doc.blocks[j]) && !signatures.contains(&j))
            {
                articles.push(t);
            }
        }
    }
    let article_set: std::collections::HashSet<usize> = articles.iter().copied().collect();

    // Niveaux : rangs distincts des titres hors articles, dans l'ordre.
    let mut ranks: Vec<f32> = found
        .iter()
        .filter(|(i, _)| !article_set.contains(i))
        .map(|(_, (_, r))| *r)
        .collect();
    ranks.sort_by(f32::total_cmp);
    ranks.dedup();
    let level_of = |rank: f32| ranks.iter().position(|r| *r == rank).map_or(1, |p| p as u8 + 1);

    let mut headings: Vec<ManuscriptHeading> = Vec::new();
    for i in found
        .keys()
        .chain(articles.iter())
        .copied()
        .collect::<std::collections::BTreeSet<_>>()
    {
        let (source, rank) = match (article_set.contains(&i), found.get(&i)) {
            (true, Some((HeadingSource::Style | HeadingSource::Outline, rank))) => (HeadingSource::Signature, *rank),
            (true, _) => (HeadingSource::Signature, f32::MAX),
            (false, Some((source, rank))) => (*source, *rank),
            (false, None) => continue,
        };
        headings.push(ManuscriptHeading {
            index: i as u32,
            text: doc.blocks[i].text.clone(),
            level: if rank == f32::MAX { 0 } else { level_of(rank) },
            source,
            role: HeadingRole::Section,
            words: 0,
        });
    }

    // Rôles proposés.
    if !articles.is_empty() {
        // Recueil d'articles : chaque titre signé est un chapitre ; un titre qui annonce
        // directement un article (rien entre eux) est une partie ; les autres, des intertitres.
        // Une partie est plus marquée que les titres d'articles (corps plus grand) : « À suivre »
        // en fin d'article, juste avant le titre suivant, reste du texte de l'article.
        let mut sizes: Vec<f32> = articles.iter().map(|&i| doc.blocks[i].hint.size).collect();
        sizes.sort_by(f32::total_cmp);
        let article_size = sizes.get(sizes.len() / 2).copied().unwrap_or(doc.body_size);
        let next_block = |i: usize| (i + 1..doc.blocks.len()).find(|j| !doc.blocks[*j].text.is_empty());
        for h in headings.iter_mut() {
            let i = h.index as usize;
            let prominent = doc.blocks[i].hint.size >= article_size + 1.0;
            h.role = if article_set.contains(&i) {
                HeadingRole::Chapter
            } else if prominent && next_block(i).is_some_and(|n| article_set.contains(&n)) {
                HeadingRole::Part
            } else {
                HeadingRole::Section
            };
        }
        // Niveau d'affichage des articles : juste sous les parties.
        let part_level = headings
            .iter()
            .filter(|h| h.role == HeadingRole::Part)
            .map(|h| h.level)
            .min()
            .unwrap_or(0);
        for h in headings.iter_mut().filter(|h| h.role == HeadingRole::Chapter) {
            h.level = part_level + 1;
        }
    } else {
        // Sans signatures : le niveau le plus haut qui revient au moins deux fois fait les
        // chapitres ; au-dessus, des parties ; en dessous, des intertitres.
        let mut counts: BTreeMap<u8, usize> = BTreeMap::new();
        for h in &headings {
            *counts.entry(h.level).or_default() += 1;
        }
        let chapter = counts
            .iter()
            .find(|(_, n)| **n >= 2)
            .or_else(|| counts.iter().next())
            .map_or(1, |(l, _)| *l);
        for h in headings.iter_mut() {
            h.role = match h.level.cmp(&chapter) {
                std::cmp::Ordering::Less => HeadingRole::Part,
                std::cmp::Ordering::Equal => HeadingRole::Chapter,
                std::cmp::Ordering::Greater => HeadingRole::Section,
            };
        }
    }

    // Mots de chaque titre jusqu'au suivant ; mots avant le premier.
    let first = headings.first().map_or(doc.blocks.len(), |h| h.index as usize);
    let preface_words = doc.blocks[..first].iter().map(|b| words(&b.text)).sum();
    for k in 0..headings.len() {
        let start = headings[k].index as usize + 1;
        let end = headings.get(k + 1).map_or(doc.blocks.len(), |h| h.index as usize);
        headings[k].words = doc.blocks[start..end.max(start)].iter().map(|b| words(&b.text)).sum();
    }
    ManuscriptOutline {
        title: doc.title.clone().unwrap_or_else(|| fallback_title.to_owned()),
        words: doc.blocks.iter().map(|b| words(&b.text)).sum(),
        blocks: doc.blocks.len() as u32,
        signatures: signatures.len() as u32,
        headings,
        preface_words,
    }
}

/// Plan validé par l'auteur.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManuscriptPlan {
    /// Titre du livre.
    pub title: String,
    /// Rôle de chaque titre (index de bloc) ; un bloc absent garde son rôle de texte.
    pub roles: BTreeMap<u32, HeadingRole>,
    /// Titre de la page du texte qui précède le premier chapitre (« Début »).
    pub preface_title: String,
    /// Dossier où créer le livre (`None` : à la racine).
    #[serde(default)]
    #[cfg_attr(test, ts(optional))]
    pub parent_id: Option<String>,
}

/// Livre créé.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManuscriptImported {
    pub book_id: String,
    pub parts: u32,
    pub chapters: u32,
}

/// Page en cours de remplissage.
struct Draft {
    title: String,
    role: Option<&'static str>,
    parent: usize,
    content: Vec<Value>,
}

/// Crée le livre selon le plan. À appeler dans une transaction : tout est créé, ou rien.
pub fn write_book(store: &SqliteStore, doc: Docx, plan: &ManuscriptPlan) -> Result<ManuscriptImported> {
    // Pages à créer, dans l'ordre ; `parent` : 0 pour le livre, sinon l'index de la partie + 1.
    let mut drafts: Vec<Draft> = Vec::new();
    let mut current_part: usize = 0;
    let mut current: Option<usize> = None;
    let (mut parts, mut chapters) = (0, 0);
    for (i, block) in doc.blocks.into_iter().enumerate() {
        let role = plan.roles.get(&(i as u32)).copied().unwrap_or(HeadingRole::Text);
        match role {
            HeadingRole::Part => {
                drafts.push(Draft {
                    title: block.text,
                    role: Some("part"),
                    parent: 0,
                    content: Vec::new(),
                });
                current_part = drafts.len();
                current = Some(drafts.len() - 1);
                parts += 1;
            }
            HeadingRole::Chapter => {
                drafts.push(Draft {
                    title: block.text,
                    role: None,
                    parent: current_part,
                    content: Vec::new(),
                });
                current = Some(drafts.len() - 1);
                chapters += 1;
            }
            HeadingRole::Section | HeadingRole::Text => {
                let node = if role == HeadingRole::Section {
                    json!({ "type": "heading", "attrs": { "level": 2 }, "content": block.node["content"] })
                } else {
                    block.node
                };
                let target = match current {
                    Some(t) => t,
                    None => {
                        // Texte avant le premier titre : une page de début.
                        drafts.push(Draft {
                            title: plan.preface_title.clone(),
                            role: Some("introduction"),
                            parent: 0,
                            content: Vec::new(),
                        });
                        current = Some(drafts.len() - 1);
                        drafts.len() - 1
                    }
                };
                drafts[target].content.push(node);
            }
        }
    }

    let book = store.create_page(NewPage {
        parent_id: plan.parent_id.clone(),
        title: plan.title.trim().to_owned(),
        icon: Some("📕".into()),
        kind: PageKind::Book,
    })?;
    let mut ids: Vec<String> = Vec::with_capacity(drafts.len());
    for draft in drafts {
        let parent = if draft.parent == 0 {
            book.id.clone()
        } else {
            ids[draft.parent - 1].clone()
        };
        let page = store.create_page(NewPage {
            parent_id: Some(parent),
            title: draft.title,
            icon: None,
            kind: PageKind::Document,
        })?;
        store.update_page(
            &page.id,
            PagePatch {
                content: Some(json!({ "type": "doc", "content": draft.content })),
                ..Default::default()
            },
        )?;
        if let Some(role) = draft.role {
            store.update_page_meta(
                &page.id,
                PageMetaPatch {
                    appearance: Some(Some(json!({ ROLE_KEY: role }))),
                    ..Default::default()
                },
            )?;
        }
        ids.push(page.id);
    }
    Ok(ManuscriptImported {
        book_id: book.id,
        parts,
        chapters,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::book::BookRole;
    use crate::docx::tests::{docx, p};
    use crate::docx::{read, Hint};

    fn block(text: &str, bold: bool, size: f32) -> DocBlock {
        DocBlock {
            node: json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] }),
            text: text.into(),
            hint: Hint {
                bold,
                size,
                ..Default::default()
            },
        }
    }

    /// Recueil comme le manuscrit de l'auteur : rubrique, puis articles titrés et signés.
    fn collection() -> Docx {
        let body = "Il était une fois un texte assez long pour être un paragraphe ordinaire du recueil.";
        Docx {
            title: None,
            body_size: 12.0,
            blocks: vec![
                block("Vécu en Chine", true, 20.0),
                block("Gestrinone", true, 16.0),
                block("28-04-2023, Vitry-sur-Seine, Meng", false, 12.0),
                block(body, false, 12.0),
                block("Un intertitre", true, 14.0),
                block(body, false, 12.0),
                block("Face à une arnaque18-05-2023, Vitry-sur-Seine, Meng", true, 12.0),
                block(body, false, 12.0),
                block("Le dernier", true, 21.0),
                block("01-06-2023, Vitry, Meng", false, 12.0),
                block(body, false, 12.0),
            ],
        }
    }

    #[test]
    fn signatures_are_found_and_glued_titles_split() {
        assert_eq!(signature_at("28-04-2023, Vitry", 0), Some(0));
        assert_eq!(signature_at("20-1-2024 , Vitry", 0), Some(0));
        assert_eq!(signature_at("Titre12-02-2025, Lieu", 3), Some(5));
        assert_eq!(signature_at("En 2023, puis 12-02", 0), None);
        let mut doc = collection();
        let signatures = prepare(&mut doc);
        assert_eq!(doc.blocks[6].text, "Face à une arnaque");
        assert_eq!(doc.blocks[7].text, "18-05-2023, Vitry-sur-Seine, Meng");
        assert_eq!(signatures, vec![2, 7, 10]);
    }

    #[test]
    fn a_collection_becomes_parts_and_articles() {
        let mut doc = collection();
        let signatures = prepare(&mut doc);
        let outline = outline(&doc, &signatures, "manuscrit");
        let roles: Vec<(&str, HeadingRole, HeadingSource)> = outline
            .headings
            .iter()
            .map(|h| (h.text.as_str(), h.role, h.source))
            .collect();
        assert_eq!(
            roles,
            [
                ("Vécu en Chine", HeadingRole::Part, HeadingSource::Format),
                ("Gestrinone", HeadingRole::Chapter, HeadingSource::Signature),
                ("Un intertitre", HeadingRole::Section, HeadingSource::Format),
                ("Face à une arnaque", HeadingRole::Chapter, HeadingSource::Signature),
                ("Le dernier", HeadingRole::Chapter, HeadingSource::Signature),
            ]
        );
        assert_eq!(outline.title, "manuscrit");
        assert_eq!(outline.signatures, 3);
        assert_eq!(outline.preface_words, 0);
        assert!(outline.headings[1].words > 10);
    }

    #[test]
    fn styled_manuscript_splits_on_the_first_repeated_level() {
        let body = [
            p("Avant-propos sans titre."),
            r#"<w:p><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>Un</w:t></w:r></w:p>"#.to_owned(),
            p("Texte un."),
            r#"<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>Sous-partie</w:t></w:r></w:p>"#.to_owned(),
            p("Texte deux."),
            r#"<w:p><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>Deux</w:t></w:r></w:p>"#.to_owned(),
            p("Texte trois."),
        ]
        .concat();
        let mut doc = read(std::io::Cursor::new(docx(&body, &[]))).unwrap();
        let signatures = prepare(&mut doc);
        let outline = outline(&doc, &signatures, "roman");
        let roles: Vec<(&str, HeadingRole)> = outline.headings.iter().map(|h| (h.text.as_str(), h.role)).collect();
        assert_eq!(
            roles,
            [
                ("Un", HeadingRole::Chapter),
                ("Sous-partie", HeadingRole::Section),
                ("Deux", HeadingRole::Chapter)
            ]
        );
        assert_eq!(outline.preface_words, 3);

        // Import selon le plan proposé : début, deux chapitres, un intertitre dans le premier.
        let store = SqliteStore::open_in_memory().unwrap();
        let plan = ManuscriptPlan {
            title: "Roman".into(),
            roles: outline.headings.iter().map(|h| (h.index, h.role)).collect(),
            preface_title: "Début".into(),
            parent_id: None,
        };
        let imported = store.transaction(|s| write_book(s, doc, &plan)).unwrap();
        assert_eq!((imported.parts, imported.chapters), (0, 2));
        let book = store.book_outline(&imported.book_id).unwrap();
        let parts: Vec<(&str, BookRole)> = book.parts.iter().map(|p| (p.title.as_str(), p.role)).collect();
        assert_eq!(
            parts,
            [
                ("Début", BookRole::Introduction),
                ("Un", BookRole::Chapter),
                ("Deux", BookRole::Chapter)
            ]
        );
        let first = store.get_page(&book.parts[1].id).unwrap();
        assert_eq!(first.content["content"][0]["content"][0]["text"], "Texte un.");
        assert_eq!(first.content["content"][1]["type"], "heading");
        assert_eq!(book.words, 3 + 2 + 1 + 2 + 2);
    }

    #[test]
    fn parts_hold_their_chapters() {
        let mut doc = collection();
        let signatures = prepare(&mut doc);
        let outline = outline(&doc, &signatures, "x");
        let store = SqliteStore::open_in_memory().unwrap();
        let mut roles: BTreeMap<u32, HeadingRole> = outline.headings.iter().map(|h| (h.index, h.role)).collect();
        // L'auteur rétrograde un intertitre en texte ordinaire.
        let section = outline
            .headings
            .iter()
            .find(|h| h.role == HeadingRole::Section)
            .unwrap();
        roles.insert(section.index, HeadingRole::Text);
        let plan = ManuscriptPlan {
            title: "Recueil".into(),
            roles,
            preface_title: "Début".into(),
            parent_id: None,
        };
        let imported = store.transaction(|s| write_book(s, doc, &plan)).unwrap();
        assert_eq!((imported.parts, imported.chapters), (1, 3));
        let book = store.book_outline(&imported.book_id).unwrap();
        let tree: Vec<(&str, u32)> = book.parts.iter().map(|p| (p.title.as_str(), p.depth)).collect();
        assert_eq!(
            tree,
            [
                ("Vécu en Chine", 0),
                ("Gestrinone", 1),
                ("Face à une arnaque", 1),
                ("Le dernier", 1)
            ]
        );
        // La signature reste en tête de l'article.
        let article = store.get_page(&book.parts[1].id).unwrap();
        assert_eq!(
            article.content["content"][0]["content"][0]["text"],
            "28-04-2023, Vitry-sur-Seine, Meng"
        );
    }
}
