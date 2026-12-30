//! Documents (ProseMirror JSON) → blocs du livre.
//!
//! Le livre rend le texte et sa structure : paragraphes, titres, listes, citations, code,
//! tableaux, images, notes de bas de page. Un élément dont le contenu est dans ses attributs
//! (date, recette, lien, carte Jira…) est lu par `cards.rs` ; un autre bloc que le livre ne connaît
//! pas devient un paragraphe de son texte. Un
//! tableau blanc, un diagramme ou un dessin est une image rendue par l'interface (`figures.rs`) ;
//! une citation de bloc est déjà remplacée par le bloc cité (`quotes.rs`). Les images vont dans
//! les fichiers virtuels du livre : celles rangées en pièces jointes
//! (ADR 0020) sont lues par le lecteur de pièces jointes, les images incorporées (`data:`) sont
//! décodées ; une image à une adresse réseau n'est pas téléchargée (son texte de remplacement
//! reste), comme une pièce jointe absente du disque.

use std::collections::HashMap;

use base64::Engine;
use serde_json::Value;

use crate::cards::{self, Texts};
use crate::figures::{self, Figures};
use crate::model::{Align, Block, Inline};

/// Lecteur de pièces jointes : octets d'un fichier par son identifiant, `None` s'il est absent.
/// La commande le branche sur le dossier des pièces jointes ; rien n'est lu ailleurs.
pub type ReadAttachment<'a> = &'a dyn Fn(&str) -> Option<Vec<u8>>;

/// Images du livre : fichiers virtuels du `World` (chemin, octets).
#[derive(Debug, Default)]
pub struct Assets {
    pub files: Vec<(String, Vec<u8>)>,
    /// Pièces jointes déjà demandées (identifiant → chemin virtuel, `None` si illisible) : une
    /// image citée par plusieurs pages n'est lue et rangée qu'une fois.
    attachments: HashMap<String, Option<String>>,
    /// Tableaux blancs, diagrammes et dessins rendus par l'interface (#700, #709).
    pub(crate) figures: Option<Figures>,
    /// Mots et formats du livre, dans sa langue (#718).
    pub(crate) texts: Texts,
}

/// SVG : du XML dont la racine est `<svg` (après un prologue, un commentaire ou un `DOCTYPE`).
fn is_svg(bytes: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]);
    let head = head.trim_start_matches('\u{feff}').trim_start();
    head.starts_with("<svg")
        || (["<?xml", "<!--", "<!DOCTYPE", "<!doctype"]
            .iter()
            .any(|p| head.starts_with(p))
            && head.contains("<svg"))
}

/// Au-delà, une image incorporée est ignorée (un document abîmé ne remplit pas la mémoire).
const MAX_IMAGE_BYTES: usize = 40 * 1024 * 1024;

impl Assets {
    /// Fichiers d'un livre qui écrit ses dates et ses mots avec `texts`.
    pub(crate) fn new(texts: Texts) -> Self {
        Self {
            texts,
            ..Self::default()
        }
    }

    /// Range une image déjà lue (pièce jointe) ; son format est reconnu à ses premiers octets.
    pub fn add_bytes(&mut self, bytes: Vec<u8>) -> Option<String> {
        let extension = match bytes.as_slice() {
            [0x89, b'P', b'N', b'G', ..] => "png",
            [0xFF, 0xD8, 0xFF, ..] => "jpg",
            [b'G', b'I', b'F', b'8', ..] => "gif",
            [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "webp",
            bytes if is_svg(bytes) => "svg",
            _ => return None,
        };
        if bytes.len() > MAX_IMAGE_BYTES {
            return None;
        }
        let path = format!("/images/{}.{extension}", self.files.len());
        self.files.push((path.clone(), bytes));
        Some(path)
    }

    /// Range l'image d'une pièce jointe, lue par `read` ; `None` si le fichier est absent ou
    /// n'est pas une image. Un identifiant qui n'en a pas la forme n'est jamais lu (même règle
    /// que le cœur et que l'éditeur : il ne devient pas un chemin).
    pub fn add_attachment(&mut self, id: &str, read: ReadAttachment<'_>) -> Option<String> {
        if let Some(path) = self.attachments.get(id) {
            return path.clone();
        }
        let path = inkoi_core::is_attachment_id(id)
            .then(|| read(id))
            .flatten()
            .and_then(|bytes| self.add_bytes(bytes));
        self.attachments.insert(id.to_owned(), path.clone());
        path
    }

    /// Décode une image `data:image/…;base64,…` et renvoie son chemin virtuel.
    pub fn add_data_url(&mut self, src: &str) -> Option<String> {
        let rest = src.strip_prefix("data:")?;
        let (meta, data) = rest.split_once(',')?;
        let extension = match meta.split(';').next()? {
            "image/png" => "png",
            "image/jpeg" | "image/jpg" => "jpg",
            "image/gif" => "gif",
            "image/webp" => "webp",
            "image/svg+xml" => "svg",
            _ => return None,
        };
        if !meta.ends_with(";base64") || data.len() > MAX_IMAGE_BYTES / 3 * 4 {
            return None;
        }
        let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()?;
        let path = format!("/images/{}.{extension}", self.files.len());
        self.files.push((path.clone(), bytes));
        Some(path)
    }
}

pub(crate) fn attr<'a>(node: &'a Value, key: &str) -> Option<&'a Value> {
    node.get("attrs").and_then(|a| a.get(key)).filter(|v| !v.is_null())
}

pub(crate) fn attr_str<'a>(node: &'a Value, key: &str) -> Option<&'a str> {
    attr(node, key).and_then(Value::as_str)
}

pub(crate) fn kind(node: &Value) -> &str {
    node.get("type").and_then(Value::as_str).unwrap_or_default()
}

pub(crate) fn children(node: &Value) -> &[Value] {
    node.get("content")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
}

fn align(node: &Value) -> Option<Align> {
    match attr_str(node, "align") {
        Some("left") => Some(Align::Left),
        Some("center") => Some(Align::Center),
        Some("right") => Some(Align::Right),
        Some("justify") => Some(Align::Justify),
        _ => None,
    }
}

/// Lien sûr pour un PDF : web et courriel seulement.
pub(crate) fn safe_link(href: &str) -> Option<String> {
    let lower = href.trim().to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:"))
        .then(|| href.trim().to_owned())
}

/// Texte simple d'un nœud (repli des blocs non rendus), blocs séparés par un retour.
pub fn plain_text(node: &Value, texts: &Texts) -> String {
    fn walk(node: &Value, texts: &Texts, out: &mut String) {
        match kind(node) {
            "text" => out.push_str(node.get("text").and_then(Value::as_str).unwrap_or_default()),
            "hardBreak" => out.push('\n'),
            "pageMention" => out.push_str(attr_str(node, "title").unwrap_or_default()),
            "personMention" => {
                out.push('@');
                out.push_str(attr_str(node, "name").unwrap_or_default());
            }
            "mathInline" | "mathBlock" => out.push_str(attr_str(node, "latex").unwrap_or_default()),
            "dateMention" => out.push_str(&cards::date(node, texts)),
            "footnote" => {}
            "image" => out.push_str(
                attr_str(node, "caption")
                    .or_else(|| attr_str(node, "alt"))
                    .unwrap_or_default(),
            ),
            _ => {
                for (i, child) in children(node).iter().enumerate() {
                    let block = !matches!(
                        kind(child),
                        "text" | "hardBreak" | "pageMention" | "personMention" | "mathInline" | "dateMention"
                    );
                    if block && i > 0 && !out.ends_with('\n') {
                        out.push('\n');
                    }
                    walk(child, texts, out);
                }
            }
        }
    }
    let mut out = String::new();
    walk(node, texts, &mut out);
    out.trim().to_owned()
}

/// Marques d'un texte telles que l'éditeur les montre : le code exclut les marques d'apparence et
/// garde le lien et le terme d'index (`src/features/editor/markRules.ts`). Deux appareils peuvent
/// les avoir posées chacun de son côté (gras ici, code là) ; l'éditeur garde alors le code
/// (`compatibleMarks`, `src/features/editor/sharedContent.ts`), le livre aussi.
fn shown_marks(node: &Value) -> Vec<&Value> {
    let marks = node
        .get("marks")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    let code = marks.iter().any(|m| kind(m) == "code");
    marks
        .iter()
        .filter(|m| !code || matches!(kind(m), "code" | "link" | "indexTerm"))
        .collect()
}

/// Marque d'index (`indexTerm`) d'un texte, comparée par valeur d'un texte à l'autre.
fn index_mark(node: &Value) -> Option<&Value> {
    shown_marks(node).into_iter().find(|m| kind(m) == "indexTerm")
}

/// Texte avec les marques de son nœud (gras, lien…).
fn marked(node: &Value, text: &str) -> Inline {
    let marks = shown_marks(node);
    let has = |t: &str| marks.iter().any(|m| kind(m) == t);
    let link = marks
        .iter()
        .copied()
        .find(|m| kind(m) == "link")
        .and_then(|m| attr_str(m, "href"))
        .and_then(safe_link);
    Inline::Text {
        text: text.to_owned(),
        bold: has("bold"),
        italic: has("italic"),
        underline: has("underline"),
        strike: has("strike"),
        code: has("code"),
        sup: has("superscript"),
        // Les deux ensemble (deux appareils) : l'exposant seul, comme les exports
        // (`scriptOf`, `src/features/export/prosemirror.ts`).
        sub: has("subscript") && !has("superscript"),
        link,
    }
}

/// Éléments en ligne d'un paragraphe ou d'un titre.
pub fn inlines(nodes: &[Value], texts: &Texts) -> Vec<Inline> {
    let mut out = Vec::new();
    // Terme d'index en cours (L1.7) : une seule ancre pour une suite de textes marqués ensemble
    // (« **phare** des brumes » marqué d'un bloc).
    let mut index_run: Option<&Value> = None;
    for (at, node) in nodes.iter().enumerate() {
        let term = index_mark(node);
        if term.is_some() && term != index_run {
            let entry = attr_str(term.unwrap_or(&Value::Null), "entry")
                .map(str::trim)
                .filter(|e| !e.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    nodes[at..]
                        .iter()
                        .take_while(|n| index_mark(n) == term)
                        .filter_map(|n| n.get("text").and_then(Value::as_str))
                        .collect::<String>()
                        .trim()
                        .to_owned()
                });
            if !entry.is_empty() {
                out.push(Inline::IndexMark {
                    id: 0,
                    entry,
                    sub: attr_str(term.unwrap_or(&Value::Null), "sub")
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned),
                });
            }
        }
        index_run = term;
        match kind(node) {
            "text" => {
                let text = node.get("text").and_then(Value::as_str).unwrap_or_default();
                if text.is_empty() {
                    continue;
                }
                out.push(marked(node, text));
            }
            "hardBreak" => out.push(Inline::Break),
            "footnote" => {
                let content = attr(node, "content")
                    .and_then(Value::as_array)
                    .map_or(&[][..], Vec::as_slice);
                // L'appel colle au mot qui précède (« mot¹ suite ») : l'espace passe après lui.
                let mut moved = false;
                if let Some(Inline::Text { text, .. }) = out.last_mut() {
                    let trimmed = text.trim_end().len();
                    if trimmed < text.len() && trimmed > 0 {
                        text.truncate(trimmed);
                        moved = true;
                    }
                }
                out.push(Inline::Note {
                    inlines: inlines(content, texts),
                });
                if moved {
                    out.push(Inline::text(" "));
                }
            }
            "pageMention" => out.push(Inline::text(attr_str(node, "title").unwrap_or_default())),
            "personMention" => out.push(Inline::text(format!("@{}", attr_str(node, "name").unwrap_or_default()))),
            "mathInline" => {
                let mut text = Inline::text(attr_str(node, "latex").unwrap_or_default());
                if let Inline::Text { code, .. } = &mut text {
                    *code = true;
                }
                out.push(text);
            }
            "dateMention" => {
                let date = cards::date(node, texts);
                if !date.is_empty() {
                    out.push(marked(node, &date));
                }
            }
            // Autres éléments en ligne : leur texte.
            _ => {
                let text = plain_text(node, texts);
                if !text.is_empty() {
                    out.push(Inline::text(text));
                }
            }
        }
    }
    out
}

/// Blocs d'un document (`{ type: "doc", content: [...] }`). `read` lit les images rangées en
/// pièces jointes.
pub fn document(content: &Value, assets: &mut Assets, read: ReadAttachment<'_>) -> Vec<Block> {
    blocks(children(content), assets, read)
}

pub(crate) fn blocks(nodes: &[Value], assets: &mut Assets, read: ReadAttachment<'_>) -> Vec<Block> {
    let mut out = Vec::new();
    for node in nodes {
        block(node, assets, read, &mut out);
    }
    out
}

fn list_items(node: &Value, assets: &mut Assets, read: ReadAttachment<'_>) -> Vec<Vec<Block>> {
    children(node)
        .iter()
        .map(|item| {
            let mut content = blocks(children(item), assets, read);
            // Case à cocher d'une liste de tâches : ☐ / ☑ devant le texte.
            if kind(item) == "taskItem" {
                let mark = if attr(item, "checked").and_then(Value::as_bool).unwrap_or(false) {
                    "☑ "
                } else {
                    "☐ "
                };
                let due = cards::task_due(item, &assets.texts);
                match content.first_mut() {
                    Some(Block::Paragraph { inlines, .. }) => {
                        inlines.insert(0, Inline::text(mark));
                        if let Some(due) = due {
                            let apart = match inlines.last() {
                                Some(Inline::Text { text, .. }) => !text.ends_with(char::is_whitespace),
                                Some(Inline::Break) => false,
                                _ => true,
                            };
                            inlines.push(Inline::text(if apart { format!(" {due}") } else { due }));
                        }
                    }
                    // La case devant une image ou un titre : l'échéance reste à côté de la case.
                    _ => {
                        let line = format!("{mark}{}", due.unwrap_or_default());
                        content.insert(0, Block::paragraph(line.trim()));
                    }
                }
            }
            content
        })
        .collect()
}

fn block(node: &Value, assets: &mut Assets, read: ReadAttachment<'_>, out: &mut Vec<Block>) {
    match kind(node) {
        "paragraph" => out.push(Block::Paragraph {
            inlines: inlines(children(node), &assets.texts),
            align: align(node),
            indent: attr(node, "indent")
                .and_then(Value::as_f64)
                .map_or(0, |n| n.round().clamp(0.0, 4.0) as u8),
        }),
        "heading" => out.push(Block::Heading {
            level: attr(node, "level")
                .and_then(Value::as_u64)
                .map_or(1, |l| l.clamp(1, 3) as u8),
            inlines: inlines(children(node), &assets.texts),
            align: align(node),
        }),
        "bulletList" | "taskList" | "bulletLog" => out.push(Block::List {
            ordered: false,
            start: None,
            items: list_items(node, assets, read),
        }),
        "orderedList" => out.push(Block::List {
            ordered: true,
            start: attr(node, "start")
                .and_then(Value::as_u64)
                .map(|s| s.min(u32::MAX as u64) as u32),
            items: list_items(node, assets, read),
        }),
        "blockquote" => out.push(Block::Quote {
            blocks: blocks(children(node), assets, read),
        }),
        "codeBlock" => {
            let own = |key| attr_str(node, key).map(str::trim).unwrap_or_default().to_owned();
            out.push(Block::Code {
                text: children(node)
                    .iter()
                    .filter_map(|t| t.get("text").and_then(Value::as_str))
                    .collect(),
                title: own("title"),
                caption: own("caption"),
            });
        }
        "mathBlock" => out.push(Block::code(attr_str(node, "latex").unwrap_or_default())),
        "horizontalRule" => out.push(Block::Rule),
        "pageBreak" => out.push(Block::PageBreak),
        "image" => {
            // Mêmes règles que l'éditeur (`imageSource.ts`, ADR 0020) : la pièce jointe d'abord,
            // l'adresse en secours (`data:` ; une adresse réseau n'est pas téléchargée).
            let path = attr_str(node, "attachment")
                .and_then(|id| assets.add_attachment(id, read))
                .or_else(|| attr_str(node, "src").and_then(|src| assets.add_data_url(src)));
            let width = attr(node, "width")
                .and_then(Value::as_f64)
                .map_or(1.0, |w| (w / 100.0).clamp(0.1, 1.0));
            out.push(Block::Image {
                path,
                width,
                caption: attr_str(node, "caption")
                    .map(|c| vec![Inline::text(c)])
                    .unwrap_or_default(),
                alt: attr_str(node, "alt").unwrap_or_default().to_owned(),
                max_height: None,
            });
        }
        "table" => {
            let rows: Vec<&Value> = children(node).iter().collect();
            let header = rows
                .first()
                .is_some_and(|r| !children(r).is_empty() && children(r).iter().all(|c| kind(c) == "tableHeader"));
            out.push(Block::Table {
                header,
                rows: rows
                    .iter()
                    .map(|row| {
                        children(row)
                            .iter()
                            .map(|cell| blocks(children(cell), assets, read))
                            .collect()
                    })
                    .collect(),
            });
        }
        // Conteneurs : leur contenu, dans l'ordre (encadré, dépliant, colonnes).
        "callout" | "columns" | "column" | "detailsContent" => out.extend(blocks(children(node), assets, read)),
        "details" => {
            for child in children(node) {
                if kind(child) == "detailsSummary" {
                    let summary = inlines(children(child), &assets.texts);
                    if !summary.is_empty() {
                        out.push(Block::Paragraph {
                            inlines: summary
                                .into_iter()
                                .map(|mut i| {
                                    if let Inline::Text { bold, .. } = &mut i {
                                        *bold = true;
                                    }
                                    i
                                })
                                .collect(),
                            align: None,
                            indent: 0,
                        });
                    }
                } else {
                    block(child, assets, read, out);
                }
            }
        }
        // Encart de fichiers (#295) : son titre, puis ses fichiers.
        "fileBox" => {
            out.extend(cards::file_box_title(node));
            out.extend(blocks(children(node), assets, read));
        }
        // Tableau blanc, diagramme (#700), dessin, citation sans bloc (#709), calcul, vue de base,
        // portfolio (#718) : rendus par l'interface ; sans elle, leur texte.
        _ if figures::is_figure(node) && assets.figures.is_some() => {
            out.extend(assets.figures.as_mut().and_then(|f| f.block(node)));
        }
        // Repères sans contenu propre dans un livre.
        "tableOfContents" | "pageTree" => {}
        // N'agit que dans l'application.
        "actionButton" => {}
        _ => match cards::blocks(node, &assets.texts) {
            Some(card) if !card.is_empty() => out.extend(card),
            // Tout le reste : son texte.
            _ => {
                let text = plain_text(node, &assets.texts);
                if !text.is_empty() {
                    out.push(Block::paragraph(text));
                }
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn text(t: &str) -> Value {
        json!({ "type": "text", "text": t })
    }

    #[test]
    fn index_terms_leave_one_anchor_per_marked_run() {
        let term = json!({ "type": "indexTerm", "attrs": { "entry": null, "sub": null } });
        let named = json!({ "type": "indexTerm", "attrs": { "entry": " Phare  d'Ar-Men ", "sub": "gardien" } });
        let doc = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Le " },
                { "type": "text", "text": "phare", "marks": [term, { "type": "bold" }] },
                { "type": "text", "text": " des brumes", "marks": [term] },
                { "type": "text", "text": ", puis " },
                { "type": "text", "text": "le grand phare", "marks": [named] },
            ]}
        ]});
        let blocks = document(&doc, &mut Assets::default(), &|_| None);
        let Block::Paragraph { inlines, .. } = &blocks[0] else {
            panic!("{blocks:?}")
        };
        let marks: Vec<_> = inlines
            .iter()
            .filter_map(|i| match i {
                Inline::IndexMark { entry, sub, .. } => Some((entry.as_str(), sub.as_deref())),
                _ => None,
            })
            .collect();
        // Sans entrée, le texte marqué (suite comprise) ; avec, l'entrée et la sous-entrée.
        assert_eq!(
            marks,
            [("phare des brumes", None), ("Phare  d'Ar-Men", Some("gardien"))]
        );
        assert!(matches!(inlines[1], Inline::IndexMark { .. }));
        assert_eq!(inlines.len(), 7);
    }

    #[test]
    fn paragraphs_keep_marks_links_and_footnotes() {
        let doc = json!({ "type": "doc", "content": [
            { "type": "paragraph", "attrs": { "align": "center", "indent": 2 }, "content": [
                { "type": "text", "text": "Gras", "marks": [{ "type": "bold" }, { "type": "italic" }] },
                { "type": "text", "text": " lien", "marks": [{ "type": "link", "attrs": { "href": "https://inkoi.app" } }] },
                { "type": "text", "text": " danger ", "marks": [{ "type": "link", "attrs": { "href": "javascript:alert(1)" } }] },
                { "type": "footnote", "attrs": { "content": [text("Une note.")] } },
                { "type": "hardBreak" },
                { "type": "pageMention", "attrs": { "title": "Chapitre 2" } }
            ]}
        ]});
        let blocks = document(&doc, &mut Assets::default(), &|_| None);
        let Block::Paragraph { inlines, align, indent } = &blocks[0] else {
            panic!("{blocks:?}")
        };
        assert_eq!(*align, Some(Align::Center));
        assert_eq!(*indent, 2);
        assert!(matches!(
            &inlines[0],
            Inline::Text {
                bold: true,
                italic: true,
                ..
            }
        ));
        assert!(matches!(&inlines[1], Inline::Text { link: Some(l), .. } if l == "https://inkoi.app"));
        // L'espace avant l'appel passe après la note.
        assert!(matches!(&inlines[2], Inline::Text { link: None, text, .. } if text == " danger"));
        assert_eq!(
            inlines[3],
            Inline::Note {
                inlines: vec![Inline::text("Une note.")]
            }
        );
        assert_eq!(inlines[4], Inline::text(" "));
        assert_eq!(inlines[5], Inline::Break);
        assert_eq!(inlines[6], Inline::text("Chapitre 2"));
    }

    #[test]
    fn superscript_and_subscript_reach_the_book() {
        let doc = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": "m" },
            { "type": "text", "text": "2", "marks": [{ "type": "superscript" }] },
            { "type": "text", "text": "H" },
            { "type": "text", "text": "2", "marks": [{ "type": "subscript" }] },
        ]}]});
        let blocks = document(&doc, &mut Assets::default(), &|_| None);
        let Block::Paragraph { inlines, .. } = &blocks[0] else {
            panic!("{blocks:?}")
        };
        assert!(matches!(
            &inlines[1],
            Inline::Text {
                sup: true,
                sub: false,
                ..
            }
        ));
        assert!(matches!(
            &inlines[3],
            Inline::Text {
                sup: false,
                sub: true,
                ..
            }
        ));
    }

    #[test]
    fn code_hides_the_marks_another_device_added() {
        // Gras et italique posés sur un appareil, code sur l'autre : le livre montre le code, comme
        // l'éditeur. Le lien et le terme d'index, qui se posent sur du code, restent.
        let marks = json!([
            { "type": "bold" }, { "type": "italic" }, { "type": "code" },
            { "type": "link", "attrs": { "href": "https://inkoi.app" } },
            { "type": "indexTerm", "attrs": { "entry": "phare" } }
        ]);
        let inlines = inlines(
            &[json!({ "type": "text", "text": "phare", "marks": marks })],
            &Texts::default(),
        );
        assert!(matches!(&inlines[0], Inline::IndexMark { entry, .. } if entry == "phare"));
        assert_eq!(
            inlines[1],
            Inline::Text {
                text: "phare".into(),
                bold: false,
                italic: false,
                underline: false,
                strike: false,
                code: true,
                sup: false,
                sub: false,
                link: Some("https://inkoi.app".into()),
            }
        );
        // Code et exposant (ou indice) : le code seul aussi, comme l'éditeur et les exports.
        for script in ["superscript", "subscript"] {
            let shown = inlines_of(json!([{ "type": "code" }, { "type": script }]));
            assert!(
                matches!(
                    &shown[0],
                    Inline::Text {
                        code: true,
                        sup: false,
                        sub: false,
                        ..
                    }
                ),
                "{script} : {shown:?}"
            );
        }
        // Exposant et indice ensemble (deux appareils, sans code) : l'exposant seul, comme les
        // exports.
        let both = inlines_of(json!([{ "type": "superscript" }, { "type": "subscript" }]));
        assert!(matches!(
            &both[0],
            Inline::Text {
                sup: true,
                sub: false,
                ..
            }
        ));
        // Sans code, les marques restent.
        let bold = inlines_of(json!([{ "type": "bold" }, { "type": "italic" }]));
        assert!(matches!(
            &bold[0],
            Inline::Text {
                bold: true,
                italic: true,
                code: false,
                ..
            }
        ));
    }

    fn inlines_of(marks: Value) -> Vec<Inline> {
        inlines(
            &[json!({ "type": "text", "text": "x", "marks": marks })],
            &Texts::default(),
        )
    }

    #[test]
    fn structure_is_kept_and_unknown_blocks_keep_their_text() {
        let doc = json!({ "type": "doc", "content": [
            { "type": "heading", "attrs": { "level": 5 }, "content": [text("Titre")] },
            { "type": "orderedList", "attrs": { "start": 3 }, "content": [
                { "type": "listItem", "content": [{ "type": "paragraph", "content": [text("un")] }] }
            ]},
            { "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": true }, "content": [{ "type": "paragraph", "content": [text("fait")] }] }
            ]},
            { "type": "codeBlock", "content": [text("let a = 1;")] },
            { "type": "callout", "content": [{ "type": "paragraph", "content": [text("encadré")] }] },
            { "type": "jiraIssue", "attrs": { "key": "X-1" }, "content": [{ "type": "paragraph", "content": [text("Ticket X-1")] }] },
            { "type": "table", "content": [
                { "type": "tableRow", "content": [{ "type": "tableHeader", "content": [{ "type": "paragraph", "content": [text("A")] }] }] },
                { "type": "tableRow", "content": [{ "type": "tableCell", "content": [{ "type": "paragraph", "content": [text("1")] }] }] }
            ]},
            { "type": "pageBreak" }
        ]});
        let blocks = document(&doc, &mut Assets::default(), &|_| None);
        assert!(matches!(blocks[0], Block::Heading { level: 3, .. }));
        assert!(matches!(&blocks[1], Block::List { ordered: true, start: Some(3), items } if items.len() == 1));
        let Block::List { items, .. } = &blocks[2] else {
            panic!()
        };
        assert!(matches!(&items[0][0], Block::Paragraph { inlines, .. } if inlines[0] == Inline::text("☑ ")));
        assert_eq!(blocks[3], Block::code("let a = 1;"));
        assert_eq!(blocks[4], Block::paragraph("encadré"));
        assert_eq!(blocks[5], Block::paragraph("Ticket X-1"));
        assert!(matches!(&blocks[6], Block::Table { header: true, rows } if rows.len() == 2));
        assert_eq!(blocks[7], Block::PageBreak);
    }

    #[test]
    fn embedded_images_become_files_and_remote_ones_are_not_fetched() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        let doc = json!({ "type": "doc", "content": [
            { "type": "image", "attrs": { "src": format!("data:image/png;base64,{png}"), "width": 50, "caption": "Le phare" } },
            { "type": "image", "attrs": { "src": "https://exemple.org/a.png", "alt": "Ailleurs" } },
            { "type": "image", "attrs": { "src": "data:text/html;base64,PHA+" } }
        ]});
        let mut assets = Assets::default();
        let blocks = document(&doc, &mut assets, &|_| None);
        assert_eq!(assets.files.len(), 1);
        assert_eq!(assets.files[0].0, "/images/0.png");
        assert!(
            matches!(&blocks[0], Block::Image { path: Some(p), width, .. } if p == "/images/0.png" && (*width - 0.5).abs() < 1e-9)
        );
        assert!(matches!(&blocks[1], Block::Image { path: None, alt, .. } if alt == "Ailleurs"));
        assert!(matches!(&blocks[2], Block::Image { path: None, .. }));
    }

    #[test]
    fn images_in_attachments_are_read_first_and_an_invalid_id_is_never_read() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        let embedded = format!("data:image/png;base64,{png}");
        let doc = json!({ "type": "doc", "content": [
            // Pièce jointe lisible : elle passe avant l'adresse.
            { "type": "image", "attrs": { "attachment": "a1.jpg", "src": embedded, "width": 40, "caption": "Le phare" } },
            // Citée une seconde fois, dans une liste : même fichier, lu une seule fois.
            { "type": "bulletList", "content": [{ "type": "listItem", "content": [
                { "type": "image", "attrs": { "attachment": "a1.jpg" } }
            ]}]},
            // Absente du disque : l'adresse en secours, sinon le texte de remplacement.
            { "type": "image", "attrs": { "attachment": "absente.png", "src": embedded } },
            { "type": "image", "attrs": { "attachment": "absente.png", "alt": "Photo perdue" } },
            // Identifiant qui n'en a pas la forme : jamais lu.
            { "type": "image", "attrs": { "attachment": "../secret.png", "alt": "Piège" } },
            // Fichier qui n'est pas une image, puis un SVG.
            { "type": "image", "attrs": { "attachment": "notes.pdf", "alt": "Pas une image" } },
            { "type": "image", "attrs": { "attachment": "dessin.svg" } }
        ]});
        let asked = std::cell::RefCell::new(Vec::new());
        let read = |id: &str| {
            asked.borrow_mut().push(id.to_owned());
            match id {
                "a1.jpg" => Some(vec![0xFF, 0xD8, 0xFF, 0xE0]),
                "notes.pdf" => Some(b"%PDF-1.7".to_vec()),
                "dessin.svg" => Some(b"<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>".to_vec()),
                _ => None,
            }
        };
        let mut assets = Assets::default();
        let blocks = document(&doc, &mut assets, &read);
        let path = |block: &Block| match block {
            Block::Image { path, .. } => path.clone(),
            other => panic!("{other:?}"),
        };
        assert!(matches!(&blocks[0], Block::Image { path: Some(p), width, caption, .. }
                if p == "/images/0.jpg" && (*width - 0.4).abs() < 1e-9 && caption == &[Inline::text("Le phare")]));
        let Block::List { items, .. } = &blocks[1] else {
            panic!("{blocks:?}")
        };
        assert_eq!(path(&items[0][0]).as_deref(), Some("/images/0.jpg"));
        assert_eq!(path(&blocks[2]).as_deref(), Some("/images/1.png"));
        assert!(matches!(&blocks[3], Block::Image { path: None, alt, .. } if alt == "Photo perdue"));
        assert!(matches!(&blocks[4], Block::Image { path: None, alt, .. } if alt == "Piège"));
        assert!(matches!(&blocks[5], Block::Image { path: None, alt, .. } if alt == "Pas une image"));
        assert_eq!(path(&blocks[6]).as_deref(), Some("/images/2.svg"));
        let files: Vec<&str> = assets.files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(files, ["/images/0.jpg", "/images/1.png", "/images/2.svg"]);
        // Chaque pièce jointe demandée une fois, l'identifiant refusé jamais.
        assert_eq!(*asked.borrow(), ["a1.jpg", "absente.png", "notes.pdf", "dessin.svg"]);
    }
}
