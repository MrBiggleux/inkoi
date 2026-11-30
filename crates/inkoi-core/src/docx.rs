//! Lecture d'un manuscrit Word (`.docx`, L1.11) en blocs de documents Inkoi (ProseMirror JSON).
//!
//! Rien n'est perdu : paragraphes (alignement), gras, italique, souligné, barré, liens web,
//! notes de bas de page et de fin, listes, tableaux, images incorporées ; un élément inconnu garde
//! son texte. Chaque bloc garde aussi les **indices de titre** que `manuscript` lit pour découper
//! le livre : style (« Titre 1 », « Heading 2 »…), niveau hiérarchique (posé par le style ou à la
//! main), gras et corps du texte.

use std::collections::HashMap;
use std::io::{Read, Seek};

use base64::Engine;
use roxmltree::{Document, Node};
use serde_json::{json, Map, Value};

use crate::import::read_limited;

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const A: &str = "http://schemas.openxmlformats.org/drawingml/2006/main";

/// Au-delà, le fichier n'est pas lu (un manuscrit de plusieurs milliers de pages tient en dessous).
const MAX_PART: u64 = 256 * 1024 * 1024;
/// Images : au-delà, une image est remplacée par son texte de remplacement.
const MAX_IMAGE: u64 = 25 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum DocxError {
    /// Pas un document Word (archive illisible ou sans `word/document.xml`).
    #[error("pas un document Word (.docx)")]
    NotADocx,
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

/// Indices de titre d'un paragraphe.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Hint {
    /// Niveau d'un style de titre (`Heading 1`, `Titre 2`… ; `Title` vaut 1).
    pub style_level: Option<u8>,
    /// Niveau hiérarchique Word (0 = niveau 1), du paragraphe ou de son style.
    pub outline: Option<u8>,
    /// Texte presque entièrement en gras.
    pub bold: bool,
    /// Corps moyen du texte, en points.
    pub size: f32,
    /// Paragraphe d'une liste (jamais un titre).
    pub list: bool,
}

/// Un bloc du manuscrit : son nœud, son texte simple et ses indices.
#[derive(Debug, Clone, PartialEq)]
pub struct DocBlock {
    pub node: Value,
    pub text: String,
    pub hint: Hint,
}

/// Le manuscrit lu.
#[derive(Debug, Clone, Default)]
pub struct Docx {
    /// Titre des propriétés du document, s'il y en a un.
    pub title: Option<String>,
    pub blocks: Vec<DocBlock>,
    /// Corps du texte courant (le plus fréquent), en points.
    pub body_size: f32,
}

#[derive(Debug, Clone, Default)]
struct Style {
    name: String,
    based_on: Option<String>,
    outline: Option<u8>,
    size: Option<f32>,
    bold: Option<bool>,
}

struct Context {
    styles: HashMap<String, Style>,
    default_size: f32,
    default_style: Option<String>,
    rels: HashMap<String, (String, bool)>,
    /// `numId` → liste numérotée (sinon à puces).
    ordered: HashMap<String, bool>,
    notes: HashMap<String, Vec<Value>>,
    media: HashMap<String, Vec<u8>>,
}

fn w<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.children().find(|c| c.has_tag_name((W, name)))
}

fn wval<'a>(node: Node<'a, '_>) -> Option<&'a str> {
    node.attribute((W, "val"))
}

/// Bascule Word (`<w:b/>`, `<w:b w:val="0"/>`) : présente et pas à faux.
fn toggle(node: Option<Node>) -> Option<bool> {
    node.map(|n| !matches!(wval(n), Some("0" | "false" | "off" | "none")))
}

fn heading_level(name: &str) -> Option<u8> {
    let lower = name.to_lowercase();
    if lower == "title" || lower == "titre" {
        return Some(1);
    }
    for prefix in ["heading", "titre", "überschrift", "título", "titolo", "naslov", "kop"] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            if let Ok(n) = rest.trim().parse::<u8>() {
                return Some(n.clamp(1, 9));
            }
        }
    }
    None
}

fn read_entry<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, name: &str, limit: u64) -> Option<Vec<u8>> {
    let mut file = zip.by_name(name).ok()?;
    read_limited(&mut file, limit).ok()
}

fn read_text<R: Read + Seek>(zip: &mut zip::ZipArchive<R>, name: &str) -> Option<String> {
    read_entry(zip, name, MAX_PART).and_then(|b| String::from_utf8(b).ok())
}

impl Context {
    fn style(&self, id: Option<&str>) -> (Option<String>, Option<u8>, Option<f32>, Option<bool>) {
        let mut name = None;
        let (mut outline, mut size, mut bold) = (None, None, None);
        let mut current = id.map(str::to_owned).or_else(|| self.default_style.clone());
        for _ in 0..12 {
            let Some(style) = current.as_deref().and_then(|id| self.styles.get(id)) else {
                break;
            };
            name.get_or_insert_with(|| style.name.clone());
            outline = outline.or(style.outline);
            size = size.or(style.size);
            bold = bold.or(style.bold);
            current = style.based_on.clone();
        }
        (name, outline, size, bold)
    }
}

fn parse_styles(xml: &str) -> (HashMap<String, Style>, f32, Option<String>) {
    let mut styles = HashMap::new();
    let mut default_size = 11.0;
    let mut default_style = None;
    let Ok(doc) = Document::parse(xml) else {
        return (styles, default_size, None);
    };
    let root = doc.root_element();
    if let Some(sz) = w(root, "docDefaults")
        .and_then(|d| w(d, "rPrDefault"))
        .and_then(|d| w(d, "rPr"))
        .and_then(|r| w(r, "sz"))
        .and_then(wval)
        .and_then(|v| v.parse::<f32>().ok())
    {
        default_size = sz / 2.0;
    }
    for node in root.children().filter(|c| c.has_tag_name((W, "style"))) {
        let Some(id) = node.attribute((W, "styleId")) else {
            continue;
        };
        if node.attribute((W, "type")) == Some("paragraph") && node.attribute((W, "default")) == Some("1") {
            default_style = Some(id.to_owned());
        }
        let ppr = w(node, "pPr");
        let rpr = w(node, "rPr");
        styles.insert(
            id.to_owned(),
            Style {
                name: w(node, "name").and_then(wval).unwrap_or(id).to_owned(),
                based_on: w(node, "basedOn").and_then(wval).map(str::to_owned),
                outline: ppr
                    .and_then(|p| w(p, "outlineLvl"))
                    .and_then(wval)
                    .and_then(|v| v.parse().ok()),
                size: rpr
                    .and_then(|r| w(r, "sz"))
                    .and_then(wval)
                    .and_then(|v| v.parse::<f32>().ok())
                    .map(|v| v / 2.0),
                bold: toggle(rpr.and_then(|r| w(r, "b"))),
            },
        );
    }
    (styles, default_size, default_style)
}

fn parse_rels(xml: &str) -> HashMap<String, (String, bool)> {
    let mut rels = HashMap::new();
    if let Ok(doc) = Document::parse(xml) {
        for rel in doc.root_element().children().filter(|c| c.is_element()) {
            if let (Some(id), Some(target)) = (rel.attribute("Id"), rel.attribute("Target")) {
                rels.insert(
                    id.to_owned(),
                    (target.to_owned(), rel.attribute("TargetMode") == Some("External")),
                );
            }
        }
    }
    rels
}

fn parse_numbering(xml: &str) -> HashMap<String, bool> {
    let mut ordered = HashMap::new();
    let Ok(doc) = Document::parse(xml) else { return ordered };
    let root = doc.root_element();
    let mut abstracts: HashMap<String, bool> = HashMap::new();
    for a in root.children().filter(|c| c.has_tag_name((W, "abstractNum"))) {
        let Some(id) = a.attribute((W, "abstractNumId")) else {
            continue;
        };
        let first = a
            .children()
            .find(|c| c.has_tag_name((W, "lvl")))
            .and_then(|l| w(l, "numFmt"))
            .and_then(wval);
        abstracts.insert(id.to_owned(), !matches!(first, Some("bullet" | "none") | None));
    }
    for n in root.children().filter(|c| c.has_tag_name((W, "num"))) {
        if let (Some(id), Some(abs)) = (n.attribute((W, "numId")), w(n, "abstractNumId").and_then(wval)) {
            ordered.insert(id.to_owned(), abstracts.get(abs).copied().unwrap_or(false));
        }
    }
    ordered
}

/// Lien sûr : web et courriel seulement.
fn safe_link(href: &str) -> Option<String> {
    let lower = href.trim().to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("mailto:"))
        .then(|| href.trim().to_owned())
}

/// Marques d'une suite de texte, dans un ordre stable (pour fusionner les suites voisines).
#[derive(Debug, Clone, Default, PartialEq)]
struct Marks {
    bold: bool,
    italic: bool,
    underline: bool,
    strike: bool,
    /// Position de Word (`w:vertAlign`) : exposant ou indice, l'un ou l'autre (ils s'excluent).
    script: Option<&'static str>,
    link: Option<String>,
}

impl Marks {
    fn to_json(&self) -> Vec<Value> {
        let mut marks = Vec::new();
        if self.bold {
            marks.push(json!({ "type": "bold" }));
        }
        if self.italic {
            marks.push(json!({ "type": "italic" }));
        }
        if self.underline {
            marks.push(json!({ "type": "underline" }));
        }
        if self.strike {
            marks.push(json!({ "type": "strike" }));
        }
        if let Some(script) = self.script {
            marks.push(json!({ "type": script }));
        }
        if let Some(href) = &self.link {
            marks.push(json!({ "type": "link", "attrs": { "href": href } }));
        }
        marks
    }
}

/// Contenu en ligne d'un paragraphe en cours de lecture.
#[derive(Default)]
struct Inline {
    nodes: Vec<Value>,
    text: String,
    pending: Option<(String, Marks)>,
    /// Caractères en gras, caractères en tout, somme des corps (pour les indices).
    bold_chars: usize,
    chars: usize,
    size_sum: f32,
    /// Images rencontrées dans le paragraphe : des blocs à part, après lui.
    images: Vec<Value>,
}

impl Inline {
    fn flush(&mut self) {
        if let Some((text, marks)) = self.pending.take() {
            if !text.is_empty() {
                let mut node = Map::new();
                node.insert("type".into(), "text".into());
                node.insert("text".into(), text.into());
                let marks = marks.to_json();
                if !marks.is_empty() {
                    node.insert("marks".into(), marks.into());
                }
                self.nodes.push(Value::Object(node));
            }
        }
    }

    fn push_text(&mut self, text: &str, marks: &Marks, size: f32) {
        if text.is_empty() {
            return;
        }
        let n = text.chars().filter(|c| !c.is_whitespace()).count();
        self.chars += n;
        self.size_sum += size * n as f32;
        if marks.bold {
            self.bold_chars += n;
        }
        self.text.push_str(text);
        match &mut self.pending {
            Some((pending, current)) if current == marks => pending.push_str(text),
            _ => {
                self.flush();
                self.pending = Some((text.to_owned(), marks.clone()));
            }
        }
    }

    fn push_node(&mut self, node: Value) {
        self.flush();
        self.nodes.push(node);
    }

    fn finish(mut self) -> (Vec<Value>, String, Vec<Value>, f32, bool) {
        self.flush();
        // Pas d'espaces en tête ni en fin de paragraphe.
        if let Some(first) = self.nodes.first_mut().and_then(|n| n.get_mut("text")) {
            if let Some(s) = first.as_str() {
                *first = s.trim_start().into();
            }
        }
        if let Some(last) = self.nodes.last_mut().and_then(|n| n.get_mut("text")) {
            if let Some(s) = last.as_str() {
                *last = s.trim_end().into();
            }
        }
        self.nodes
            .retain(|n| n.get("text").is_none_or(|t| t.as_str().is_some_and(|s| !s.is_empty())));
        let size = if self.chars > 0 {
            self.size_sum / self.chars as f32
        } else {
            0.0
        };
        let bold = self.chars > 0 && self.bold_chars * 10 >= self.chars * 9;
        (self.nodes, self.text.trim().to_owned(), self.images, size, bold)
    }
}

impl Context {
    /// Lit les suites (`w:r`) d'un conteneur : paragraphe, lien, insertion suivie…
    fn runs(&self, node: Node, link: Option<&str>, base: (f32, bool), out: &mut Inline) {
        for child in node.children().filter(|c| c.is_element()) {
            if child.tag_name().namespace() != Some(W) {
                continue;
            }
            match child.tag_name().name() {
                "r" => self.run(child, link, base, out),
                "hyperlink" => {
                    let href = child
                        .attribute((R, "id"))
                        .and_then(|id| self.rels.get(id))
                        .filter(|(_, external)| *external)
                        .and_then(|(target, _)| safe_link(target));
                    self.runs(child, href.as_deref().or(link), base, out);
                }
                // Texte inséré en suivi de modifications, champs, balises, contrôles : leur contenu.
                "ins" | "smartTag" | "fldSimple" | "customXml" | "sdt" | "sdtContent" => {
                    self.runs(child, link, base, out)
                }
                // Texte supprimé en suivi de modifications : il n'est plus dans le document.
                "del" | "moveFrom" => {}
                _ => {}
            }
        }
    }

    fn run(&self, run: Node, link: Option<&str>, (base_size, base_bold): (f32, bool), out: &mut Inline) {
        let rpr = w(run, "rPr");
        let marks = Marks {
            bold: toggle(rpr.and_then(|r| w(r, "b"))).unwrap_or(base_bold),
            italic: toggle(rpr.and_then(|r| w(r, "i"))).unwrap_or(false),
            underline: rpr
                .and_then(|r| w(r, "u"))
                .is_some_and(|u| !matches!(wval(u), Some("none" | "0"))),
            strike: toggle(rpr.and_then(|r| w(r, "strike")))
                .or(toggle(rpr.and_then(|r| w(r, "dstrike"))))
                .unwrap_or(false),
            script: match rpr.and_then(|r| w(r, "vertAlign")).and_then(wval) {
                Some("superscript") => Some("superscript"),
                Some("subscript") => Some("subscript"),
                _ => None,
            },
            link: link.map(str::to_owned),
        };
        let size = rpr
            .and_then(|r| w(r, "sz"))
            .and_then(wval)
            .and_then(|v| v.parse::<f32>().ok())
            .map_or(base_size, |v| v / 2.0);
        for child in run.children().filter(|c| c.is_element()) {
            match child.tag_name().name() {
                "t" => out.push_text(child.text().unwrap_or_default(), &marks, size),
                "tab" | "ptab" => out.push_text(" ", &marks, size),
                "noBreakHyphen" => out.push_text("-", &marks, size),
                "br" | "cr" => {
                    // Saut de page ou de colonne : sans objet dans un document.
                    if !matches!(child.attribute((W, "type")), Some("page" | "column")) {
                        out.push_node(json!({ "type": "hardBreak" }));
                        out.text.push(' ');
                    }
                }
                "footnoteReference" | "endnoteReference" => {
                    let id = child.attribute((W, "id")).unwrap_or_default();
                    let prefix = if child.tag_name().name() == "endnoteReference" {
                        "e"
                    } else {
                        "f"
                    };
                    if let Some(content) = self.notes.get(&format!("{prefix}{id}")) {
                        out.push_node(json!({ "type": "footnote", "attrs": { "content": content } }));
                    }
                }
                "drawing" | "pict" | "object" => {
                    if let Some(image) = self.image(child) {
                        out.images.push(image);
                    }
                }
                _ => {}
            }
        }
    }

    /// Image incorporée (`a:blip r:embed`, ou `v:imagedata r:id` des anciens documents).
    fn image(&self, node: Node) -> Option<Value> {
        let blip = node.descendants().find(|n| {
            (n.has_tag_name((A, "blip")) && n.attribute((R, "embed")).is_some())
                || (n.tag_name().name() == "imagedata" && n.attribute((R, "id")).is_some())
        })?;
        let id = blip.attribute((R, "embed")).or(blip.attribute((R, "id")))?;
        let alt = node
            .descendants()
            .find(|n| n.tag_name().name() == "docPr")
            .and_then(|d| d.attribute("descr").or(d.attribute("title")))
            .unwrap_or_default();
        let (target, external) = self.rels.get(id)?;
        if *external {
            return None;
        }
        let path = target.trim_start_matches('/').trim_start_matches("word/");
        let data = self.media.get(path)?;
        let mime = match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            _ => return None,
        };
        let src = format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(data)
        );
        Some(
            json!({ "type": "image", "attrs": { "src": src, "alt": alt, "title": null, "caption": null, "width": null } }),
        )
    }

    /// Un paragraphe : son nœud, son texte, ses images et ses indices.
    fn paragraph(&self, p: Node) -> (Value, String, Vec<Value>, Hint, Option<(String, bool)>) {
        let ppr = w(p, "pPr");
        let style_id = ppr.and_then(|p| w(p, "pStyle")).and_then(wval);
        let (style_name, style_outline, style_size, style_bold) = self.style(style_id);
        let base = (style_size.unwrap_or(self.default_size), style_bold.unwrap_or(false));
        let mut inline = Inline::default();
        self.runs(p, None, base, &mut inline);
        let (nodes, text, images, size, bold) = inline.finish();
        let outline = ppr
            .and_then(|p| w(p, "outlineLvl"))
            .and_then(wval)
            .and_then(|v| v.parse::<u8>().ok())
            .or(style_outline)
            .filter(|l| *l < 9);
        let list = ppr
            .and_then(|p| w(p, "numPr"))
            .and_then(|n| w(n, "numId"))
            .and_then(wval)
            .filter(|id| *id != "0")
            .map(|id| (id.to_owned(), self.ordered.get(id).copied().unwrap_or(false)));
        let mut attrs = Map::new();
        match ppr.and_then(|p| w(p, "jc")).and_then(wval) {
            Some("center") => {
                attrs.insert("align".into(), "center".into());
            }
            Some("right" | "end") => {
                attrs.insert("align".into(), "right".into());
            }
            Some("both" | "distribute") => {
                attrs.insert("align".into(), "justify".into());
            }
            _ => {}
        }
        let mut node = json!({ "type": "paragraph", "content": nodes });
        if !attrs.is_empty() {
            node["attrs"] = Value::Object(attrs);
        }
        let hint = Hint {
            style_level: style_name.as_deref().and_then(heading_level),
            outline,
            bold,
            size,
            list: list.is_some(),
        };
        (node, text, images, hint, list)
    }

    fn table(&self, tbl: Node) -> (Value, String) {
        let mut text = String::new();
        let rows: Vec<Value> = tbl
            .children()
            .filter(|c| c.has_tag_name((W, "tr")))
            .map(|tr| {
                let cells: Vec<Value> = tr
                    .children()
                    .filter(|c| c.has_tag_name((W, "tc")))
                    .map(|tc| {
                        let mut content: Vec<Value> = tc
                            .children()
                            .filter(|c| c.has_tag_name((W, "p")))
                            .map(|p| {
                                let (node, t, _, _, _) = self.paragraph(p);
                                text.push_str(&t);
                                text.push(' ');
                                node
                            })
                            .collect();
                        if content.is_empty() {
                            content.push(json!({ "type": "paragraph", "content": [] }));
                        }
                        json!({ "type": "tableCell", "attrs": { "colspan": 1, "rowspan": 1, "colwidth": null }, "content": content })
                    })
                    .collect();
                json!({ "type": "tableRow", "content": cells })
            })
            .filter(|row| row["content"].as_array().is_some_and(|c| !c.is_empty()))
            .collect();
        (json!({ "type": "table", "content": rows }), text.trim().to_owned())
    }

    fn body(&self, node: Node, out: &mut Vec<DocBlock>) {
        // Liste en cours : ses éléments s'ajoutent tant que les paragraphes en font partie.
        let mut list: Option<(bool, Vec<Value>, String)> = None;
        let close = |list: &mut Option<(bool, Vec<Value>, String)>, out: &mut Vec<DocBlock>| {
            if let Some((ordered, items, text)) = list.take() {
                out.push(DocBlock {
                    node: json!({ "type": if ordered { "orderedList" } else { "bulletList" }, "content": items }),
                    text: text.trim().to_owned(),
                    hint: Hint {
                        list: true,
                        ..Default::default()
                    },
                });
            }
        };
        for child in node.children().filter(|c| c.is_element()) {
            match child.tag_name().name() {
                "p" => {
                    let (node, text, images, hint, numbering) = self.paragraph(child);
                    if let Some((_, ordered)) = numbering.filter(|_| !text.is_empty()) {
                        if list.as_ref().is_some_and(|(o, _, _)| *o != ordered) {
                            close(&mut list, out);
                        }
                        let entry = list.get_or_insert_with(|| (ordered, Vec::new(), String::new()));
                        entry.1.push(json!({ "type": "listItem", "content": [node] }));
                        entry.2.push_str(&text);
                        entry.2.push('\n');
                    } else {
                        close(&mut list, out);
                        // Paragraphes vides (espacement de Word) : ignorés.
                        if !text.is_empty() {
                            out.push(DocBlock { node, text, hint });
                        }
                    }
                    for image in images {
                        close(&mut list, out);
                        let alt = image["attrs"]["alt"].as_str().unwrap_or_default().to_owned();
                        out.push(DocBlock {
                            node: image,
                            text: alt,
                            hint: Hint {
                                list: true,
                                ..Default::default()
                            },
                        });
                    }
                }
                "tbl" => {
                    close(&mut list, out);
                    let (node, text) = self.table(child);
                    if node["content"].as_array().is_some_and(|r| !r.is_empty()) {
                        out.push(DocBlock {
                            node,
                            text,
                            hint: Hint {
                                list: true,
                                ..Default::default()
                            },
                        });
                    }
                }
                "sdt" | "sdtContent" | "customXml" => {
                    close(&mut list, out);
                    self.body(child, out);
                }
                _ => {}
            }
        }
        close(&mut list, out);
    }
}

/// Notes de bas de page ou de fin : identifiant → contenu en ligne (paragraphes séparés par un
/// retour à la ligne). Les séparateurs de Word sont ignorés.
fn parse_notes(ctx: &Context, xml: &str, tag: &str, prefix: &str) -> HashMap<String, Vec<Value>> {
    let mut notes = HashMap::new();
    let Ok(doc) = Document::parse(xml) else { return notes };
    for note in doc.root_element().children().filter(|c| c.has_tag_name((W, tag))) {
        if note.attribute((W, "type")).is_some_and(|t| t != "normal") {
            continue;
        }
        let Some(id) = note.attribute((W, "id")) else { continue };
        let mut content: Vec<Value> = Vec::new();
        for p in note.children().filter(|c| c.has_tag_name((W, "p"))) {
            let mut inline = Inline::default();
            ctx.runs(p, None, (ctx.default_size, false), &mut inline);
            let (nodes, text, _, _, _) = inline.finish();
            if text.is_empty() {
                continue;
            }
            if !content.is_empty() {
                content.push(json!({ "type": "hardBreak" }));
            }
            content.extend(nodes);
        }
        if !content.is_empty() {
            notes.insert(format!("{prefix}{id}"), content);
        }
    }
    notes
}

/// Corps le plus fréquent (pondéré par le nombre de caractères) des paragraphes ordinaires.
fn body_size(blocks: &[DocBlock]) -> f32 {
    let mut counts: HashMap<i32, usize> = HashMap::new();
    for b in blocks.iter().filter(|b| !b.hint.list && b.hint.size > 0.0) {
        *counts.entry((b.hint.size * 2.0).round() as i32).or_default() += b.text.chars().count();
    }
    counts
        .into_iter()
        .max_by_key(|(_, n)| *n)
        .map_or(11.0, |(size, _)| size as f32 / 2.0)
}

/// Lit un manuscrit Word.
pub fn read<R: Read + Seek>(reader: R) -> Result<Docx, DocxError> {
    let mut zip = zip::ZipArchive::new(reader).map_err(|_| DocxError::NotADocx)?;
    let document = read_text(&mut zip, "word/document.xml").ok_or(DocxError::NotADocx)?;
    let (styles, default_size, default_style) = read_text(&mut zip, "word/styles.xml")
        .map(|x| parse_styles(&x))
        .unwrap_or_default();
    let rels = read_text(&mut zip, "word/_rels/document.xml.rels")
        .map(|x| parse_rels(&x))
        .unwrap_or_default();
    let ordered = read_text(&mut zip, "word/numbering.xml")
        .map(|x| parse_numbering(&x))
        .unwrap_or_default();
    // Images citées par le document seulement.
    let mut media = HashMap::new();
    for (target, external) in rels.values() {
        if *external || !target.contains("media/") {
            continue;
        }
        let path = target.trim_start_matches('/').trim_start_matches("word/").to_owned();
        if let Some(data) = read_entry(&mut zip, &format!("word/{path}"), MAX_IMAGE) {
            media.insert(path, data);
        }
    }
    let mut ctx = Context {
        styles,
        default_size: if default_size > 0.0 { default_size } else { 11.0 },
        default_style,
        rels,
        ordered,
        notes: HashMap::new(),
        media,
    };
    let mut notes = HashMap::new();
    if let Some(xml) = read_text(&mut zip, "word/footnotes.xml") {
        notes.extend(parse_notes(&ctx, &xml, "footnote", "f"));
    }
    if let Some(xml) = read_text(&mut zip, "word/endnotes.xml") {
        notes.extend(parse_notes(&ctx, &xml, "endnote", "e"));
    }
    ctx.notes = notes;
    let title = read_text(&mut zip, "docProps/core.xml").and_then(|xml| {
        let doc = Document::parse(&xml).ok()?;
        let title = doc
            .descendants()
            .find(|n| n.tag_name().name() == "title")?
            .text()?
            .trim()
            .to_owned();
        (!title.is_empty()).then_some(title)
    });
    let doc = Document::parse_with_options(
        &document,
        roxmltree::ParsingOptions {
            allow_dtd: false,
            nodes_limit: u32::MAX,
            ..Default::default()
        },
    )
    .map_err(|_| DocxError::NotADocx)?;
    let body = w(doc.root_element(), "body").ok_or(DocxError::NotADocx)?;
    let mut blocks = Vec::new();
    ctx.body(body, &mut blocks);
    let body_size = body_size(&blocks);
    Ok(Docx {
        title,
        blocks,
        body_size,
    })
}

/// Coupe un paragraphe à `at` caractères de son texte simple : la tête et la suite, marques
/// gardées (titre et signature collés : « Titre28-06-2024, Lieu, Auteur », ou séparés par un saut
/// de ligne). Un saut de ligne compte pour un caractère, comme l'espace qui le remplace dans le
/// texte simple ; à la coupure, il disparaît.
pub fn split_paragraph(node: &Value, at: usize) -> (Value, Value) {
    let is_break = |n: &Value| n["type"] == "hardBreak";
    let mut head = Vec::new();
    let mut tail = Vec::new();
    let mut seen = 0;
    for child in node["content"].as_array().map_or(&[][..], Vec::as_slice) {
        let len = if is_break(child) {
            1
        } else {
            child["text"].as_str().map_or(0, |t| t.chars().count())
        };
        if child["text"].is_string() && seen < at && seen + len > at {
            let text = child["text"].as_str().unwrap_or_default();
            let cut = text.char_indices().nth(at - seen).map_or(text.len(), |(i, _)| i);
            let mut a = child.clone();
            a["text"] = text[..cut].trim_end().into();
            let mut b = child.clone();
            b["text"] = text[cut..].trim_start().into();
            head.push(a);
            tail.push(b);
        } else if seen < at {
            head.push(child.clone());
        } else {
            tail.push(child.clone());
        }
        seen += len;
    }
    while head.last().is_some_and(is_break) {
        head.pop();
    }
    let lead = tail.iter().take_while(|n| is_break(n)).count();
    tail.drain(..lead);
    let mut a = node.clone();
    a["content"] = head.into();
    let mut b = node.clone();
    b["content"] = tail.into();
    (a, b)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// Petit .docx de test : `body` est le contenu de `<w:body>`.
    pub(crate) fn docx(body: &str, extra: &[(&str, &str)]) -> Vec<u8> {
        docx_with(body, extra, &[])
    }

    /// Comme [`docx`], avec des fichiers binaires en plus (image d'un document).
    pub(crate) fn docx_with(body: &str, extra: &[(&str, &str)], binary: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        let document = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="{W}" xmlns:r="{R}" xmlns:a="{A}"><w:body>{body}</w:body></w:document>"#
        );
        let mut files: Vec<(&str, String)> = vec![("word/document.xml", document)];
        files.push((
            "word/styles.xml",
            format!(
                r#"<w:styles xmlns:w="{W}"><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
                <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
                <w:style w:type="paragraph" w:styleId="Titre1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>"#
            ),
        ));
        for (name, content) in extra {
            files.push((name, (*content).to_owned()));
        }
        for (name, content) in files {
            zip.start_file(name, options).unwrap();
            zip.write_all(content.as_bytes()).unwrap();
        }
        for (name, data) in binary {
            zip.start_file(*name, options).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    pub(crate) fn p(text: &str) -> String {
        format!("<w:p><w:r><w:t xml:space=\"preserve\">{text}</w:t></w:r></w:p>")
    }

    #[test]
    fn paragraphs_marks_notes_lists_and_tables_are_read() {
        let notes = format!(
            r#"<w:footnotes xmlns:w="{W}"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:t>--</w:t></w:r></w:p></w:footnote>
            <w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> Une note.</w:t></w:r></w:p></w:footnote></w:footnotes>"#
        );
        let numbering = format!(
            r#"<w:numbering xmlns:w="{W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="3"><w:abstractNumId w:val="0"/></w:num></w:numbering>"#
        );
        let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Target="https://inkoi.app" TargetMode="External"/></Relationships>"#;
        let body = [
            r#"<w:p><w:pPr><w:pStyle w:val="Titre1"/></w:pPr><w:r><w:t>Chapitre premier</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:jc w:val="both"/></w:pPr><w:r><w:rPr><w:b/><w:i/></w:rPr><w:t>Gras</w:t></w:r><w:r><w:t xml:space="preserve"> et </w:t></w:r><w:hyperlink r:id="rId9"><w:r><w:t>lien</w:t></w:r></w:hyperlink><w:r><w:footnoteReference w:id="1"/></w:r><w:del><w:r><w:delText>effacé</w:delText></w:r></w:del></w:p>"#,
            "<w:p/>",
            r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>un</w:t></w:r></w:p>"#,
            r#"<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>deux</w:t></w:r></w:p>"#,
            r#"<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>"#,
            &p("Un paragraphe ordinaire, assez long pour donner le corps du texte courant."),
        ]
        .concat();
        let bytes = docx(
            &body,
            &[
                ("word/footnotes.xml", &notes),
                ("word/numbering.xml", &numbering),
                ("word/_rels/document.xml.rels", rels),
            ],
        );
        let doc = read(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(doc.blocks.len(), 5, "{:#?}", doc.blocks);
        let title = &doc.blocks[0];
        assert_eq!(title.text, "Chapitre premier");
        assert_eq!(title.hint.style_level, Some(1));
        assert_eq!(title.hint.outline, Some(0));
        assert!(title.hint.bold);
        assert_eq!(title.hint.size, 16.0);

        let para = &doc.blocks[1].node;
        assert_eq!(para["attrs"]["align"], "justify");
        assert_eq!(
            para["content"][0]["marks"],
            json!([{ "type": "bold" }, { "type": "italic" }])
        );
        assert_eq!(para["content"][2]["marks"][0]["attrs"]["href"], "https://inkoi.app");
        assert_eq!(para["content"][3]["type"], "footnote");
        assert_eq!(para["content"][3]["attrs"]["content"][0]["text"], "Une note.");
        assert_eq!(doc.blocks[1].text, "Gras et lien");

        assert_eq!(doc.blocks[2].node["type"], "orderedList");
        assert_eq!(doc.blocks[2].node["content"].as_array().unwrap().len(), 2);
        assert_eq!(doc.blocks[3].node["type"], "table");
        assert_eq!(doc.body_size, 12.0);
    }

    #[test]
    fn a_footnote_keeps_its_superscript() {
        // « 10³ » dans une note de Word : la note garde l'exposant (sa petite fenêtre le lit).
        let notes = format!(
            r#"<w:footnotes xmlns:w="{W}"><w:footnote w:id="1"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> Soit 10</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>3</w:t></w:r></w:p></w:footnote></w:footnotes>"#
        );
        let body = r#"<w:p><w:r><w:t>Mille</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>"#;
        let doc = read(std::io::Cursor::new(docx(body, &[("word/footnotes.xml", &notes)]))).unwrap();
        let note = &doc.blocks[0].node["content"][1];
        assert_eq!(note["type"], "footnote");
        let content = &note["attrs"]["content"];
        assert_eq!(content[0]["text"], "Soit 10");
        assert_eq!(content[1]["text"], "3");
        assert_eq!(content[1]["marks"], json!([{ "type": "superscript" }]));
    }

    #[test]
    fn superscript_and_subscript_are_read_from_vert_align() {
        let run = |text: &str, align: &str| {
            format!(r#"<w:r><w:rPr><w:vertAlign w:val="{align}"/></w:rPr><w:t>{text}</w:t></w:r>"#)
        };
        let body = format!(
            "<w:p><w:r><w:t>m</w:t></w:r>{}<w:r><w:t xml:space=\"preserve\">, H</w:t></w:r>{}{}</w:p>",
            run("2", "superscript"),
            run("2", "subscript"),
            run("O", "baseline"),
        );
        let doc = read(std::io::Cursor::new(docx(&body, &[]))).unwrap();
        let content = &doc.blocks[0].node["content"];
        assert_eq!(content[1]["marks"], json!([{ "type": "superscript" }]));
        assert_eq!(content[3]["marks"], json!([{ "type": "subscript" }]));
        assert_eq!(content[4]["text"], "O");
        assert!(content[4].get("marks").is_none());
        assert_eq!(doc.blocks[0].text, "m2, H2O");
    }

    #[test]
    fn not_a_docx_is_refused() {
        assert!(matches!(
            read(std::io::Cursor::new(b"pas un zip".to_vec())),
            Err(DocxError::NotADocx)
        ));
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        zip.start_file("autre.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        let bytes = zip.finish().unwrap().into_inner();
        assert!(matches!(read(std::io::Cursor::new(bytes)), Err(DocxError::NotADocx)));
    }

    #[test]
    fn a_paragraph_is_split_with_its_marks() {
        let node = json!({ "type": "paragraph", "content": [
            { "type": "text", "text": "Vaccins contre le zona11-02-2025, Vitry", "marks": [{ "type": "bold" }] }
        ]});
        let (a, b) = split_paragraph(&node, "Vaccins contre le zona".chars().count());
        assert_eq!(a["content"][0]["text"], "Vaccins contre le zona");
        assert_eq!(b["content"][0]["text"], "11-02-2025, Vitry");
        assert_eq!(b["content"][0]["marks"][0]["type"], "bold");
    }

    #[test]
    fn a_line_break_counts_as_one_character() {
        // « 留下买路钱 2026年4月13日，巴黎 » dans le texte simple : le saut de ligne y est un espace.
        let node = json!({ "type": "paragraph", "content": [
            { "type": "text", "text": "留下买路钱", "marks": [{ "type": "bold" }] },
            { "type": "hardBreak" },
            { "type": "text", "text": "2026年4月13日，巴黎" }
        ]});
        let (a, b) = split_paragraph(&node, 6);
        assert_eq!(
            a["content"],
            json!([{ "type": "text", "text": "留下买路钱", "marks": [{ "type": "bold" }] }])
        );
        assert_eq!(b["content"], json!([{ "type": "text", "text": "2026年4月13日，巴黎" }]));
    }
}
