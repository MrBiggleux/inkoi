//! Figures d'un livre (#700, #709) : blocs que seule l'interface sait dessiner, « Tableau blanc »
//! (`whiteboardView`, ADR 0023 § 8), diagramme (`diagram`) et dessin (`drawing`). Une citation dont
//! le bloc manque (`quotes.rs`) en est une aussi, comme une vue de base ou un portfolio (#718), dont
//! le contenu n'est pas dans la page : l'interface écrit la phrase qui les remplace. Un calcul
//! (`calc`) demande à l'interface son résultat.
//!
//! L'échange se fait en deux temps. [`figures`] donne à l'interface la liste des figures du livre ;
//! elle rend chacune en image, ou écrit la phrase qui la remplace, et les renvoie avec la demande
//! d'export ([`Rendered`]). L'assemblage retrouve chaque figure par sa **clé**, tirée de ce que le
//! bloc montre, jamais de son rang : un bloc déplacé ou ajouté entre les deux temps ne reçoit pas
//! l'image d'un autre. Une clé inconnue veut dire que le livre a changé
//! ([`BookError::FiguresChanged`]) : l'interface recommence.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};

use inkoi_core::model::PageKind;
use inkoi_core::SqliteStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::cards::{bold, expression};
use crate::convert::{attr, children, kind, Assets};
use crate::model::{Align, Block, Inline, Layout};
use crate::quotes::Quotes;
use crate::{BookError, Result};

/// Une figure du livre, à rendre par l'interface ; citée plusieurs fois, elle n'y est qu'une fois.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookFigure {
    pub key: String,
    /// Le bloc, réduit à ce qu'il montre : `{ type, attrs }`.
    pub block: Value,
    /// Nombre de blocs du livre qui la montrent.
    pub count: usize,
    /// Titres des parties où elle paraît, dans l'ordre du livre.
    pub parts: Vec<String>,
}

/// Une figure rendue par l'interface.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderedFigure {
    /// Image en `data:` ; absente : `text` la remplace.
    #[serde(default)]
    pub src: Option<String>,
    #[serde(default)]
    pub alt: String,
    #[serde(default)]
    pub caption: String,
    /// Largeur voulue, en pour cent de la colonne de texte.
    #[serde(default)]
    pub width: f64,
    /// Hauteur sur largeur.
    #[serde(default)]
    pub ratio: f64,
    /// Phrase mise à la place d'une figure qui n'a pas pu être rendue. Ni image ni phrase : la
    /// figure est vide (diagramme sans rien), le livre ne montre rien.
    #[serde(default)]
    pub text: String,
    /// Résultat d'un calcul, écrit après son expression.
    #[serde(default)]
    pub result: String,
}

/// Figures rendues, par clé.
pub type Rendered = HashMap<String, RenderedFigure>;

/// Ce que montre un bloc figure ; `None` : autre bloc, ou bloc sans tableau choisi.
fn shown(node: &Value) -> Option<Value> {
    match kind(node) {
        "whiteboardView" => {
            let page = attr(node, "pageId").and_then(Value::as_str)?;
            Some(json!({ "type": "whiteboardView", "attrs": {
                "pageId": page,
                "frameId": attr(node, "frameId").and_then(Value::as_str),
            }}))
        }
        "diagram" => attr(node, "diagram").map(|d| json!({ "type": "diagram", "attrs": { "diagram": d } })),
        // Un dessin sans tracé ne montre rien.
        "drawing" => attr(node, "strokes")
            .and_then(Value::as_array)
            .filter(|strokes| !strokes.is_empty())
            .map(|strokes| {
                json!({ "type": "drawing", "attrs": {
                    "strokes": strokes,
                    "height": attr(node, "height"),
                    "paper": attr(node, "paper"),
                }})
            }),
        "blockRef" => attr(node, "issue")
            .map(|issue| json!({ "type": "blockRef", "attrs": { "issue": issue, "title": attr(node, "title") } })),
        "calc" => expression(node).map(|_| json!({ "type": "calc", "attrs": { "expr": attr(node, "expr") } })),
        // Rien tant que la base ou le portfolio n'est pas choisi.
        "databaseView" | "portfolioView" => {
            let page = attr(node, "pageId").and_then(Value::as_str)?;
            Some(json!({ "type": kind(node), "attrs": { "pageId": page } }))
        }
        _ => None,
    }
}

/// Un bloc que l'interface dessine, même quand il n'a rien à montrer.
pub fn is_figure(node: &Value) -> bool {
    matches!(
        kind(node),
        "whiteboardView" | "diagram" | "drawing" | "blockRef" | "calc" | "databaseView" | "portfolioView"
    )
}

/// Clé d'une figure. Le hachage n'a à tenir que d'un appel à l'autre, dans la même application.
fn key_of(shown: &Value) -> String {
    let mut hasher = std::hash::DefaultHasher::new();
    shown.to_string().hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// Figures du livre `book_id`, dans l'ordre de lecture. Mêmes parties que l'assemblage : une page
/// scellée ou illisible n'en donne aucune.
pub fn figures(store: &SqliteStore, book_id: &str) -> Result<Vec<BookFigure>> {
    if store.get_page(book_id)?.kind != PageKind::Book {
        return Err(BookError::NotABook(book_id.to_owned()));
    }
    let mut found: Vec<BookFigure> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    // Le nom d'une page sans titre n'entre dans aucune figure : l'interface le connaît.
    let mut quotes = Quotes::new(store, "");
    for part in store.book_outline(book_id)?.parts {
        let Ok(mut page) = store.get_page(&part.id) else {
            continue;
        };
        if page.kind != PageKind::Document {
            continue;
        }
        quotes.resolve(&mut page.content);
        let mut pending: Vec<&Value> = vec![&page.content];
        while let Some(node) = pending.pop() {
            pending.extend(children(node).iter().rev());
            let Some(block) = shown(node) else { continue };
            let key = key_of(&block);
            let index = *at.entry(key.clone()).or_insert_with(|| {
                found.push(BookFigure {
                    key,
                    block,
                    count: 0,
                    parts: Vec::new(),
                });
                found.len() - 1
            });
            let figure = &mut found[index];
            figure.count += 1;
            if figure.parts.last() != Some(&part.title) {
                figure.parts.push(part.title.clone());
            }
        }
    }
    Ok(found)
}

/// Part de la hauteur du texte qu'une figure peut prendre : sa légende tient dessous.
const MAX_HEIGHT: f64 = 0.8;

/// Figures rendues, prêtes pour la conversion : images rangées dans les fichiers du livre.
#[derive(Debug, Default)]
pub struct Figures {
    blocks: HashMap<String, Option<Block>>,
    /// Une figure du livre manque aux figures rendues.
    changed: bool,
}

impl Figures {
    /// Range les images de `rendered` dans `assets`, chacune une fois. Une figure plus haute que
    /// la page est rétrécie : l'image d'un cadre en colonne sortirait sinon de la feuille.
    pub fn new(rendered: &Rendered, assets: &mut Assets, layout: &Layout) -> Self {
        let text_width = (layout.width - layout.inner - layout.outer).max(1.0);
        let text_height = (layout.height - layout.top - layout.bottom).max(1.0);
        // Dans l'ordre des clés : deux exports du même livre rangent leurs images pareil.
        let mut rendered: Vec<_> = rendered.iter().collect();
        rendered.sort_by_key(|(key, _)| *key);
        let blocks = rendered
            .into_iter()
            .map(|(key, figure)| {
                let text = figure.text.trim();
                let block = if let Some(src) = &figure.src {
                    let wanted = if figure.width.is_finite() && figure.width > 0.0 {
                        (figure.width / 100.0).min(1.0)
                    } else {
                        1.0
                    };
                    let width = if figure.ratio.is_finite() && figure.ratio > 0.0 {
                        wanted.min(MAX_HEIGHT * text_height / (figure.ratio * text_width))
                    } else {
                        wanted
                    };
                    Some(Block::Image {
                        path: assets.add_data_url(src),
                        width: width.max(0.01),
                        caption: if figure.caption.is_empty() {
                            Vec::new()
                        } else {
                            vec![Inline::text(&figure.caption)]
                        },
                        alt: figure.alt.clone(),
                        max_height: None,
                    })
                } else if !figure.result.is_empty() {
                    // L'expression vient du document (`block`).
                    Some(Block::Paragraph {
                        inlines: vec![Inline::text(" = "), bold(figure.result.as_str())],
                        align: Some(Align::Left),
                        indent: 0,
                    })
                } else if text.is_empty() {
                    None
                } else {
                    let mut sentence = Inline::text(text);
                    if let Inline::Text { italic, .. } = &mut sentence {
                        *italic = true;
                    }
                    Some(Block::Paragraph {
                        inlines: vec![sentence],
                        align: None,
                        indent: 0,
                    })
                };
                (key.clone(), block)
            })
            .collect();
        Self { blocks, changed: false }
    }

    /// Le bloc du livre pour `node` ; `None` : rien à montrer.
    pub fn block(&mut self, node: &Value) -> Option<Block> {
        let key = key_of(&shown(node)?);
        let Some(block) = self.blocks.get(&key) else {
            self.changed = true;
            return None;
        };
        let mut block = block.clone();
        if kind(node) == "calc" {
            let shown = block.get_or_insert_with(|| Block::Paragraph {
                inlines: Vec::new(),
                align: Some(Align::Left),
                indent: 0,
            });
            if let Block::Paragraph { inlines, .. } = shown {
                inlines.splice(0..0, expression(node));
            }
        }
        block
    }

    pub fn changed(&self) -> bool {
        self.changed
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assemble::tests::{options, page, role};
    use crate::assemble::{assemble, AssembleOptions};
    use crate::compose::{compose, Output};
    use base64::Engine as _;

    /// PNG de 2 × 2 pixels : un vrai fichier, que Typst décode.
    const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM8UWHDwMDAxMDAwMDAAAAShgGAk/JDYAAAAABJRU5ErkJggg==";

    fn board(page: Value, frame: Value) -> Value {
        json!({ "type": "whiteboardView", "attrs": { "pageId": page, "frameId": frame } })
    }

    fn diagram(id: &str, text: &str) -> Value {
        json!({ "type": "diagram", "attrs": { "id": id, "diagram": {
            "mode": "flow", "nodes": [{ "id": "a", "text": text }]
        }}})
    }

    fn doc(blocks: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": blocks })
    }

    /// Un livre de deux chapitres : un tableau cité trois fois (une colonne, un bloc dépliant et
    /// une liste), un diagramme, un bloc sans tableau.
    fn sample(store: &SqliteStore) -> (String, String) {
        let book = page(store, PageKind::Book, None, "Le Phare", json!({}));
        let text = |t: &str| json!({ "type": "paragraph", "content": [{ "type": "text", "text": t }] });
        let first = page(
            store,
            PageKind::Document,
            Some(&book),
            "Chapitre 1",
            doc(vec![
                text("Avant."),
                json!({ "type": "columns", "content": [
                    { "type": "column", "content": [board(json!("t"), json!("f1"))] },
                    { "type": "column", "content": [diagram("d1", "Départ")] },
                ]}),
                board(Value::Null, Value::Null),
                text("Après."),
            ]),
        );
        page(
            store,
            PageKind::Document,
            Some(&book),
            "Chapitre 2",
            doc(vec![
                json!({ "type": "details", "content": [
                    { "type": "detailsSummary", "content": [{ "type": "text", "text": "Fermé" }] },
                    { "type": "detailsContent", "content": [board(json!("t"), json!("f1"))] },
                ]}),
                json!({ "type": "bulletList", "content": [
                    { "type": "listItem", "content": [text("puce"), board(json!("t"), json!("f1"))] }
                ]}),
                board(json!("t"), Value::Null),
            ]),
        );
        (book, first)
    }

    fn image(caption: &str, width: f64, ratio: f64) -> RenderedFigure {
        RenderedFigure {
            src: Some(PNG.into()),
            alt: format!("Image de {caption}"),
            caption: caption.into(),
            width,
            ratio,
            text: String::new(),
            result: String::new(),
        }
    }

    /// Chaque figure rendue en image, sauf celles que `change` règle autrement.
    fn render(found: &[BookFigure], change: impl Fn(&BookFigure) -> Option<RenderedFigure>) -> AssembleOptions {
        AssembleOptions {
            figures: Some(
                found
                    .iter()
                    .map(|f| (f.key.clone(), change(f).unwrap_or_else(|| image("Un cadre", 60.0, 1.0))))
                    .collect(),
            ),
            ..options()
        }
    }

    fn build(store: &SqliteStore, book: &str, options: &AssembleOptions) -> Result<(crate::model::Book, Assets)> {
        assemble(store, book, options, &|_| None, &|_, _| {}, &|| false)
    }

    fn images(blocks: &[Block]) -> Vec<&Block> {
        blocks
            .iter()
            .flat_map(|b| match b {
                Block::Image { .. } => vec![b],
                Block::List { items, .. } => items.iter().flat_map(|i| images(i)).collect(),
                _ => Vec::new(),
            })
            .collect()
    }

    #[test]
    fn the_figures_of_a_book_are_listed_once_in_reading_order() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let found = figures(&store, &book).unwrap();
        let seen: Vec<_> = found
            .iter()
            .map(|f| (kind(&f.block), f.count, f.parts.join(" + ")))
            .collect();
        assert_eq!(
            seen,
            [
                ("whiteboardView", 3, "Chapitre 1 + Chapitre 2".to_owned()),
                ("diagram", 1, "Chapitre 1".to_owned()),
                ("whiteboardView", 1, "Chapitre 2".to_owned()),
            ]
        );
        // Seulement ce que le bloc montre : son identifiant de bloc n'en est pas.
        assert_eq!(found[0].block, board(json!("t"), json!("f1")));
        assert!(found[1].block["attrs"].get("id").is_none());
        let note = page(&store, PageKind::Document, None, "Note", doc(vec![]));
        assert!(matches!(figures(&store, &note), Err(BookError::NotABook(_))));
    }

    #[test]
    fn rendered_figures_take_the_place_of_their_blocks() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let found = figures(&store, &book).unwrap();
        let (model, assets) = build(&store, &book, &render(&found, |_| None)).unwrap();
        // Trois figures, trois fichiers : celle que l'on cite trois fois n'en fait qu'un.
        assert_eq!(assets.files.len(), 3);
        assert_eq!(images(&model.parts[0].blocks).len(), 2);
        assert_eq!(images(&model.parts[1].blocks).len(), 3);
        // Un bloc sans tableau choisi ne laisse rien : les deux textes et les deux images.
        assert_eq!(model.parts[0].blocks.len(), 4);
        assert!(matches!(images(&model.parts[0].blocks)[0],
            Block::Image { path: Some(_), width, caption, alt, .. }
                if (*width - 0.6).abs() < 1e-9 && alt == "Image de Un cadre" && caption == &[Inline::text("Un cadre")]));

        let composed = compose(&model, assets, Output::Preview(12), "livre").unwrap();
        let drawn: usize = composed.previews.iter().map(|svg| svg.matches("<image").count()).sum();
        assert_eq!(drawn, 5, "chaque bloc est dessiné dans l'aperçu");
        let (model, assets) = build(&store, &book, &render(&found, |_| None)).unwrap();
        let pdf = compose(&model, assets, Output::Pdf, "livre").unwrap().pdf.unwrap();
        assert!(String::from_utf8_lossy(&pdf).contains("/Subtype/Image"));
    }

    #[test]
    fn the_epub_carries_the_rendered_figures() {
        use std::io::Read;
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let found = figures(&store, &book).unwrap();
        let (model, assets) = build(&store, &book, &render(&found, |_| None)).unwrap();
        let bytes = crate::epub::epub(&model, assets, "livre", chrono::Utc::now()).unwrap();
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let mut chapter = String::new();
        zip.by_name("OEBPS/text/part-002.xhtml")
            .unwrap()
            .read_to_string(&mut chapter)
            .unwrap();
        assert_eq!(chapter.matches("<img src=\"../images/").count(), 3, "{chapter}");
        assert!(chapter.contains("alt=\"Image de Un cadre\""));
        assert!(chapter.contains("<figcaption>Un cadre</figcaption>"));
        let files = zip
            .file_names()
            .flatten()
            .filter(|n| n.starts_with("OEBPS/images/"))
            .count();
        assert_eq!(files, 3);
    }

    #[test]
    fn a_figure_without_image_leaves_its_sentence_and_an_empty_one_nothing() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let found = figures(&store, &book).unwrap();
        let options = render(&found, |f| {
            Some(match kind(&f.block) {
                "diagram" => RenderedFigure::default(),
                _ => RenderedFigure {
                    text: "Tableau introuvable.".into(),
                    ..Default::default()
                },
            })
        });
        let (model, assets) = build(&store, &book, &options).unwrap();
        assert!(assets.files.is_empty());
        let blocks = &model.parts[0].blocks;
        assert_eq!(blocks.len(), 3, "le diagramme vide ne laisse rien");
        assert!(matches!(&blocks[1], Block::Paragraph { inlines, .. }
            if matches!(&inlines[..], [Inline::Text { text, italic: true, .. }] if text == "Tableau introuvable.")));
    }

    #[test]
    fn a_tall_figure_is_narrowed_to_fit_the_page() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let found = figures(&store, &book).unwrap();
        let options = render(&found, |f| {
            Some(image("Colonne", 100.0, if f.count == 3 { 8.0 } else { 0.5 }))
        });
        let (model, _) = build(&store, &book, &options).unwrap();
        let l = &model.layout;
        let (width, height) = (l.width - l.inner - l.outer, l.height - l.top - l.bottom);
        let widths: Vec<f64> = images(&model.parts[0].blocks)
            .iter()
            .map(|b| match b {
                Block::Image { width, .. } => *width,
                _ => unreachable!(),
            })
            .collect();
        assert!(
            (widths[0] * width * 8.0 - MAX_HEIGHT * height).abs() < 1e-6,
            "{widths:?}"
        );
        assert_eq!(widths[1], 1.0);
    }

    #[test]
    fn a_figure_is_never_wider_than_the_text_nor_reduced_to_nothing() {
        let layout = crate::assemble::layout(&Default::default());
        let width = |wanted: f64, ratio: f64| {
            let rendered = Rendered::from([("k".to_owned(), image("Cadre", wanted, ratio))]);
            match Figures::new(&rendered, &mut Assets::default(), &layout)
                .blocks
                .remove("k")
            {
                Some(Some(Block::Image { width, .. })) => width,
                other => panic!("{other:?}"),
            }
        };
        assert_eq!(width(150.0, 0.5), 1.0);
        assert_eq!(width(0.0, 0.5), 1.0, "largeur inconnue : celle du texte");
        assert_eq!(width(100.0, 1e9), 0.01);
    }

    #[test]
    fn two_exports_of_a_book_store_their_images_in_the_same_order() {
        // Des images distinctes, pour reconnaître chacune à sa place dans les fichiers du livre.
        let rendered: Rendered = (0..24)
            .map(|n| {
                let src = base64::engine::general_purpose::STANDARD.encode([n]);
                let figure = RenderedFigure {
                    src: Some(format!("data:image/png;base64,{src}")),
                    ..Default::default()
                };
                (format!("{n:02}"), figure)
            })
            .collect();
        let layout = crate::assemble::layout(&Default::default());
        let mut assets = Assets::default();
        Figures::new(&rendered, &mut assets, &layout);
        let stored: Vec<u8> = assets.files.iter().map(|(_, bytes)| bytes[0]).collect();
        assert_eq!(stored, (0..24).collect::<Vec<u8>>());
    }

    #[test]
    fn a_figure_changed_since_it_was_rendered_stops_the_export() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, first) = sample(&store);
        let options = render(&figures(&store, &book).unwrap(), |_| None);
        // Le reste du livre peut changer : seul compte ce que montrent les figures.
        let update = |content: Value| {
            store
                .update_page(
                    &first,
                    inkoi_core::model::PagePatch {
                        content: Some(content),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        update(doc(vec![diagram("autre", "Départ"), board(json!("t"), json!("f1"))]));
        assert_eq!(build(&store, &book, &options).unwrap().0.parts[0].blocks.len(), 2);
        update(doc(vec![diagram("d1", "Arrivée")]));
        assert!(matches!(build(&store, &book, &options), Err(BookError::FiguresChanged)));
    }

    #[test]
    fn without_the_interface_a_figure_leaves_no_trace_as_before() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (book, _) = sample(&store);
        let (model, assets) = build(&store, &book, &options()).unwrap();
        assert!(assets.files.is_empty());
        assert_eq!(model.parts[0].blocks.len(), 2, "les deux textes seulement");
    }

    #[test]
    fn a_book_without_figures_is_the_same_with_or_without_the_list() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(&store, PageKind::Book, None, "Livre", json!({}));
        let cover = page(&store, PageKind::Document, Some(&book), "Couverture", doc(vec![]));
        role(&store, &cover, "cover");
        page(
            &store,
            PageKind::Document,
            Some(&book),
            "Un",
            crate::assemble::tests::doc("Il était"),
        );
        assert!(figures(&store, &book).unwrap().is_empty());
        let json = |options: &AssembleOptions| serde_json::to_value(build(&store, &book, options).unwrap().0).unwrap();
        assert_eq!(json(&options()), json(&render(&[], |_| None)));
    }

    /// Ce que l'interface lit pour rendre une figure : proportions et papier d'un dessin, page que
    /// nomme la phrase d'une citation sans bloc.
    #[test]
    fn a_figure_carries_what_the_interface_draws_it_with() {
        let store = SqliteStore::open_in_memory().unwrap();
        let source = page(&store, PageKind::Document, None, "Carnet", doc(vec![]));
        let book = page(&store, PageKind::Book, None, "Livre", json!({}));
        let strokes = json!([{ "id": "t", "points": [{ "x": 1, "y": 1 }], "size": 2 }]);
        page(
            &store,
            PageKind::Document,
            Some(&book),
            "Un",
            doc(vec![
                json!({ "type": "drawing", "attrs": {
                    "blockId": "b", "strokes": strokes, "height": 1400, "paper": "grid"
                }}),
                json!({ "type": "blockRef", "attrs": { "pageId": source, "blockId": "parti", "mode": "quote" } }),
            ]),
        );
        let shown: Vec<Value> = figures(&store, &book).unwrap().into_iter().map(|f| f.block).collect();
        assert_eq!(
            shown,
            [
                json!({ "type": "drawing", "attrs": { "strokes": strokes, "height": 1400, "paper": "grid" } }),
                json!({ "type": "blockRef", "attrs": { "issue": "block", "title": "Carnet" } }),
            ]
        );
    }

    /// Un dessin, un bloc cité qui porte un dessin et un tableau, une citation dont la page manque.
    #[test]
    fn drawings_and_cited_blocks_are_in_the_book() {
        let store = SqliteStore::open_in_memory().unwrap();
        let stroke = |x: i32| json!({ "id": "t", "points": [{ "x": x, "y": 1 }], "size": 2 });
        let drawing = |strokes: Value| {
            json!({ "type": "drawing", "attrs": {
                "blockId": "dessin", "strokes": strokes, "height": 300, "paper": "grid"
            }})
        };
        let cite = |page: &str, block: &str, mode: &str| json!({ "type": "blockRef", "attrs": { "pageId": page, "blockId": block, "mode": mode } });
        let words = |t: &str| json!({ "type": "paragraph", "content": [{ "type": "text", "text": t }] });
        let source = page(
            &store,
            PageKind::Document,
            None,
            "",
            doc(vec![
                json!({ "type": "callout", "attrs": { "blockId": "cadre" }, "content": [
                    words("Cité"), drawing(json!([stroke(1)])), board(json!("t"), Value::Null),
                ]}),
                json!({ "type": "bulletList", "content": [
                    { "type": "listItem", "attrs": { "blockId": "puce" }, "content": [words("Puce")] }
                ]}),
            ]),
        );
        let secret = page(&store, PageKind::Document, None, "Mardi", doc(vec![words("Secret")]));
        store
            .update_page_meta(
                &secret,
                inkoi_core::model::PageMetaPatch {
                    appearance: Some(Some(json!({ "journal": { "date": "2026-12-28", "locked": true } }))),
                    ..Default::default()
                },
            )
            .unwrap();
        let book = page(&store, PageKind::Book, None, "Livre", json!({}));
        page(
            &store,
            PageKind::Document,
            Some(&book),
            "Un",
            doc(vec![
                json!({ "type": "columns", "content": [
                    { "type": "column", "content": [drawing(json!([stroke(1)]))] },
                    { "type": "column", "content": [cite(&source, "cadre", "quote")] },
                ]}),
                json!({ "type": "bulletList", "content": [
                    { "type": "listItem", "content": [words("Avant"), cite(&source, "puce", "synced")] }
                ]}),
                drawing(json!([])),
                cite(&source, "parti", "quote"),
                cite("absente", "x", "synced"),
                cite(&secret, "x", "quote"),
            ]),
        );
        let found = figures(&store, &book).unwrap();
        let seen: Vec<_> = found
            .iter()
            .map(|f| {
                let issue = f.block["attrs"]["issue"].as_str().unwrap_or_default();
                (kind(&f.block), issue, f.count)
            })
            .collect();
        // Le même dessin, posé ou cité, n'est qu'une figure.
        assert_eq!(
            seen,
            [
                ("drawing", "", 2),
                ("whiteboardView", "", 1),
                ("blockRef", "block", 1),
                ("blockRef", "page", 1),
                ("blockRef", "locked", 1),
            ]
        );
        let options = render(&found, |f| {
            (kind(&f.block) == "blockRef").then(|| RenderedFigure {
                text: "Passage absent.".into(),
                ..Default::default()
            })
        });
        let (model, assets) = build(&store, &book, &options).unwrap();
        assert_eq!(assets.files.len(), 2);
        let json = serde_json::to_string(&model).unwrap();
        assert_eq!(json.matches("Passage absent.").count(), 3);
        assert!(json.contains("Cité") && json.contains("Puce") && json.contains("— Sans titre"));
        assert!(!json.contains("Secret") && !json.contains("Mardi"));
        assert!(matches!(&model.parts[0].blocks[1], Block::Quote { blocks }
            if images(blocks).len() == 2 && blocks.len() == 4));
        let composed = compose(&model, assets, Output::Preview(12), "livre").unwrap();
        let drawn: usize = composed.previews.iter().map(|svg| svg.matches("<image").count()).sum();
        assert_eq!(drawn, 3);
        let (model, assets) = build(&store, &book, &options).unwrap();
        crate::epub::epub(&model, assets, "livre", chrono::Utc::now()).unwrap();

        // La page source change après le rendu : le livre ne montre pas l'ancien dessin.
        store
            .update_page(
                &source,
                inkoi_core::model::PagePatch {
                    content: Some(doc(vec![
                        json!({ "type": "callout", "attrs": { "blockId": "cadre" }, "content": [drawing(json!([stroke(9)]))] }),
                    ])),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(matches!(build(&store, &book, &options), Err(BookError::FiguresChanged)));
    }
}
