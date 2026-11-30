//! Contenu d'une page OneNote (HTML de Microsoft Graph) → blocs de l'éditeur.
//!
//! OneNote place ses « conteneurs » librement sur la page (`position:absolute`, `top`, `left`) :
//! ils sont ramenés au flux, de haut en bas puis de gauche à droite. Dans chaque conteneur :
//! titres, paragraphes, listes, cases « À faire » (`data-tag="to-do"`), tableaux, images, pièces
//! jointes (`<object data-attachment>`), vidéos intégrées (`<iframe data-original-src>`) et liens.
//! Ce qui n'a pas d'équivalent garde son texte et figure au rapport.
//!
//! Référence : <https://learn.microsoft.com/graph/onenote-get-content> (« Output HTML »).

use scraper::{ElementRef, Html, Node};
use serde_json::{json, Value};

use crate::notion::blocks::{self as b, Assets, FileBlock, Mark};
use crate::notion::IssueCode;

/// Image ou fichier d'une page, à télécharger avant la conversion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resource {
    /// Adresse Graph (`…/onenote/resources/{id}/$value`) : la clé de [`Assets::file`].
    pub url: String,
    /// Nom à donner au fichier (`data-attachment`, texte de remplacement, sinon `image`).
    pub name: String,
    pub image: bool,
}

/// Page convertie : titre (balise `<title>`), date de création et blocs.
#[derive(Debug, Clone, PartialEq)]
pub struct Converted {
    pub title: String,
    /// `<meta name="created" content="2026-11-20T14:32:00.0000000">`.
    pub created: Option<String>,
    pub blocks: Vec<Value>,
}

/// Éléments vides par nature en HTML : leur `/>` est déjà compris par l'analyseur.
const VOID: [&str; 8] = ["br", "img", "meta", "hr", "input", "link", "col", "area"];

/// Graph écrit du XHTML : `<object … />`, `<iframe … />`, `<div … />`. En HTML, ce `/>` ne ferme
/// pas un élément non vide (et un `<iframe>` ouvert avalerait la suite) : ces balises sont
/// réécrites en paire ouvrante et fermante avant l'analyse.
fn expand_self_closing(html: &str) -> String {
    let mut out = String::with_capacity(html.len() + 64);
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let Some(end) = tag_end(rest) else { break };
        let tag = &rest[..=end];
        let name: String = tag[1..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect::<String>()
            .to_ascii_lowercase();
        if tag.ends_with("/>") && !name.is_empty() && !VOID.contains(&name.as_str()) {
            out.push_str(tag[..tag.len() - 2].trim_end());
            out.push_str("></");
            out.push_str(&name);
            out.push('>');
        } else {
            out.push_str(tag);
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

/// Fin d'une balise : le premier `>` hors des guillemets d'un attribut.
fn tag_end(tag: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    for (i, c) in tag.char_indices() {
        match (quote, c) {
            (Some(q), c) if c == q => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '>') => return Some(i),
            _ => {}
        }
    }
    None
}

/// Images et pièces jointes de la page, dans l'ordre (une même adresse une seule fois).
pub fn resources(html: &str) -> Vec<Resource> {
    let document = Html::parse_document(&expand_self_closing(html));
    let mut out: Vec<Resource> = Vec::new();
    for node in document.root_element().descendants() {
        let Some(element) = ElementRef::wrap(node) else {
            continue;
        };
        let resource = match element.value().name() {
            "img" => image_source(element).map(|url| Resource {
                url,
                name: element
                    .attr("alt")
                    .map(str::trim)
                    .filter(|a| !a.is_empty())
                    .unwrap_or("image")
                    .to_owned(),
                image: true,
            }),
            "object" => element.attr("data").map(|url| Resource {
                url: url.to_owned(),
                name: element.attr("data-attachment").unwrap_or("fichier").to_owned(),
                image: false,
            }),
            _ => None,
        };
        if let Some(resource) = resource.filter(|r| r.url.starts_with("https://")) {
            if !out.iter().any(|r| r.url == resource.url) {
                out.push(resource);
            }
        }
    }
    out
}

/// Image en pleine résolution si OneNote la donne, sinon celle affichée.
fn image_source(element: ElementRef<'_>) -> Option<String> {
    element
        .attr("data-fullres-src")
        .or_else(|| element.attr("src"))
        .map(str::to_owned)
}

/// Convertit le HTML d'une page.
pub fn convert(html: &str, assets: &mut dyn Assets) -> Converted {
    let document = Html::parse_document(&expand_self_closing(html));
    let root = document.root_element();
    let title = root
        .descendants()
        .filter_map(ElementRef::wrap)
        .find(|e| e.value().name() == "title")
        .map(|e| collapse(&e.text().collect::<String>()).trim().to_owned())
        .unwrap_or_default();
    let created = root
        .descendants()
        .filter_map(ElementRef::wrap)
        .find(|e| e.value().name() == "meta" && e.attr("name") == Some("created"))
        .and_then(|e| e.attr("content"))
        .map(str::to_owned);
    let body = root
        .descendants()
        .filter_map(ElementRef::wrap)
        .find(|e| e.value().name() == "body");
    let mut converter = Converter { assets };
    let blocks = body.map(|body| converter.page(body)).unwrap_or_default();
    Converted { title, created, blocks }
}

struct Converter<'a> {
    assets: &'a mut dyn Assets,
}

/// Valeur d'une propriété CSS en ligne (`top:120px` → `120`).
fn style_px(element: ElementRef<'_>, property: &str) -> Option<f64> {
    style_value(element, property)?
        .trim_end_matches("px")
        .trim()
        .parse()
        .ok()
}

fn style_value<'e>(element: ElementRef<'e>, property: &str) -> Option<&'e str> {
    element.attr("style")?.split(';').find_map(|declaration| {
        let (name, value) = declaration.split_once(':')?;
        (name.trim().eq_ignore_ascii_case(property)).then(|| value.trim())
    })
}

/// Blancs du HTML (retours à la ligne, indentation) ramenés à une espace.
fn collapse(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in text.chars() {
        if c.is_whitespace() {
            space = true;
            continue;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(c);
    }
    if space {
        out.push(' ');
    }
    out
}

/// Retire les espaces en début et en fin de ligne (premier et dernier texte).
fn trim_inlines(mut inlines: Vec<Value>) -> Vec<Value> {
    let trim = |value: &mut Value, start: bool| {
        if value["type"] == "text" {
            let text = value["text"].as_str().unwrap_or_default();
            let trimmed = if start { text.trim_start() } else { text.trim_end() };
            value["text"] = trimmed.to_owned().into();
        }
    };
    if let Some(first) = inlines.first_mut() {
        trim(first, true);
    }
    if let Some(last) = inlines.last_mut() {
        trim(last, false);
    }
    b::merge_text(inlines)
}

const TAG_EMOJI: [(&str, &str); 7] = [
    ("important", "⭐"),
    ("question", "❓"),
    ("idea", "💡"),
    ("critical", "❗"),
    ("remember-for-later", "🔖"),
    ("definition", "📖"),
    ("contact", "👤"),
];

/// Case « À faire » d'un élément (`data-tag="to-do"` ou `"to-do:completed"`, parmi d'autres),
/// ou case d'une note Evernote : un `<en-todo checked="true"/>` en tête de ligne ([`crate::enex`]).
fn todo(element: ElementRef<'_>) -> Option<bool> {
    let first = element.children().find(|c| match c.value() {
        Node::Text(text) => !text.trim().is_empty(),
        Node::Element(_) => true,
        _ => false,
    });
    if let Some(first) = first
        .and_then(ElementRef::wrap)
        .filter(|e| e.value().name() == "en-todo")
    {
        return Some(first.attr("checked").is_some_and(|c| c.eq_ignore_ascii_case("true")));
    }
    let tags = element.attr("data-tag")?;
    tags.split(',').map(str::trim).find_map(|tag| match tag {
        "to-do" => Some(false),
        "to-do:completed" => Some(true),
        _ => None,
    })
}

/// Autres balises OneNote (Important, Question…) : un emoji devant le texte.
fn tag_emoji(element: ElementRef<'_>) -> Option<&'static str> {
    let tags = element.attr("data-tag")?;
    tags.split(',')
        .map(|t| t.trim().split(':').next().unwrap_or_default())
        .find_map(|tag| TAG_EMOJI.iter().find(|(name, _)| *name == tag).map(|(_, e)| *e))
}

impl Converter<'_> {
    /// Corps de la page : conteneurs remis dans l'ordre de lecture.
    fn page(&mut self, body: ElementRef<'_>) -> Vec<Value> {
        let mut children: Vec<(usize, ElementRef<'_>)> = body.child_elements().enumerate().collect();
        // Haut puis gauche ; sans position, l'ordre du document.
        children.sort_by(|(ia, a), (ib, b)| {
            let key = |e: &ElementRef<'_>, i: usize| {
                (
                    style_px(*e, "top").unwrap_or(f64::MAX),
                    style_px(*e, "left").unwrap_or(0.0),
                    i,
                )
            };
            key(a, *ia)
                .partial_cmp(&key(b, *ib))
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        let mut out = Vec::new();
        for (_, child) in children {
            self.block(child, &mut out);
        }
        group_tasks(out)
    }

    /// Enfants d'un conteneur : blocs ; texte et éléments en ligne réunis en paragraphes.
    fn container(&mut self, element: ElementRef<'_>, out: &mut Vec<Value>) {
        let mut pending: Vec<Value> = Vec::new();
        for child in element.children() {
            match child.value() {
                Node::Text(text) => pending.push(b::text(&collapse(text), &[])),
                Node::Element(_) => {
                    let Some(child) = ElementRef::wrap(child) else { continue };
                    if is_inline(child) {
                        let mut lifted = Vec::new();
                        self.inline(child, &[], &mut pending, &mut lifted);
                        if !lifted.is_empty() {
                            self.flush(&mut pending, out);
                            out.extend(lifted);
                        }
                    } else {
                        self.flush(&mut pending, out);
                        self.block(child, out);
                    }
                }
                _ => {}
            }
        }
        self.flush(&mut pending, out);
    }

    fn flush(&mut self, pending: &mut Vec<Value>, out: &mut Vec<Value>) {
        let inlines = trim_inlines(std::mem::take(pending));
        if !inlines.is_empty() {
            out.push(b::paragraph(inlines));
        }
    }

    fn block(&mut self, element: ElementRef<'_>, out: &mut Vec<Value>) {
        let name = element.value().name();
        match name {
            "div" | "span" | "section" | "article" if todo(element).is_none() => self.container(element, out),
            // Ligne à cocher d'Evernote (`<div><en-todo/>…</div>`) : traitée comme un paragraphe.
            "div" => {
                let (inlines, lifted) = self.inlines_of(element);
                out.push(b::task_item(
                    todo(element).unwrap_or(false),
                    vec![b::paragraph(inlines)],
                ));
                out.extend(lifted);
            }
            "en-todo" => {}
            "h1" | "h2" | "h3" | "h4" | "h5" | "h6" => {
                let level = name[1..].parse::<u8>().unwrap_or(1).min(4);
                let (inlines, lifted) = self.inlines_of(element);
                if !inlines.is_empty() {
                    out.push(b::heading(level, inlines));
                }
                out.extend(lifted);
            }
            "p" | "cite" => {
                let marks: &[Mark] = if name == "cite" { &[Mark::Italic] } else { &[] };
                let (mut inlines, lifted) = self.inlines_with(element, marks);
                if let Some(checked) = todo(element) {
                    out.push(b::task_item(checked, vec![b::paragraph(inlines)]));
                } else {
                    if let Some(emoji) = tag_emoji(element) {
                        inlines.insert(0, b::text(&format!("{emoji} "), &[]));
                    }
                    if !inlines.is_empty() {
                        out.push(b::paragraph(inlines));
                    }
                }
                out.extend(lifted);
            }
            "ul" | "ol" => out.push(self.list(element)),
            "table" => out.push(self.table(element)),
            "blockquote" => {
                let mut inner = Vec::new();
                self.container(element, &mut inner);
                out.push(b::blockquote(inner));
            }
            "pre" => {
                let code = element.text().collect::<String>();
                out.push(b::code_block(None, code.trim_end_matches('\n')));
            }
            "img" | "object" | "iframe" => {
                let mut lifted = Vec::new();
                self.media(element, &mut lifted);
                out.extend(lifted);
            }
            "br" => {}
            _ => {
                let (inlines, lifted) = self.inlines_of(element);
                if !inlines.is_empty() {
                    self.assets.issue(IssueCode::UnsupportedBlock, format!("<{name}>"));
                    out.push(b::paragraph(inlines));
                }
                out.extend(lifted);
            }
        }
    }

    /// Liste à puces, numérotée ou de cases à cocher (tous les éléments `to-do`).
    fn list(&mut self, element: ElementRef<'_>) -> Value {
        let ordered = element.value().name() == "ol";
        let items: Vec<ElementRef<'_>> = element.child_elements().filter(|e| e.value().name() == "li").collect();
        let tasks = !items.is_empty() && items.iter().all(|li| todo(*li).is_some());
        let mut converted = Vec::new();
        for li in &items {
            let mut blocks = Vec::new();
            self.container(*li, &mut blocks);
            let blocks = group_tasks(blocks);
            let blocks = if blocks.is_empty() {
                vec![b::paragraph(vec![])]
            } else {
                blocks
            };
            converted.push(if tasks {
                b::task_item(todo(*li).unwrap_or(false), blocks)
            } else {
                b::list_item(blocks)
            });
        }
        if tasks {
            b::task_list(converted)
        } else if ordered {
            let start = element.attr("start").and_then(|s| s.parse().ok()).unwrap_or(1);
            b::ordered_list(start, converted)
        } else {
            b::bullet_list(converted)
        }
    }

    fn table(&mut self, element: ElementRef<'_>) -> Value {
        let rows: Vec<Vec<Vec<Value>>> = element
            .descendants()
            .filter_map(ElementRef::wrap)
            .filter(|e| e.value().name() == "tr")
            .map(|tr| {
                tr.child_elements()
                    .filter(|c| matches!(c.value().name(), "td" | "th"))
                    .map(|cell| {
                        let mut blocks = Vec::new();
                        self.container(cell, &mut blocks);
                        group_tasks(blocks)
                    })
                    .collect()
            })
            .collect();
        let header = element
            .descendants()
            .filter_map(ElementRef::wrap)
            .any(|e| e.value().name() == "th");
        b::table(rows, header)
    }

    /// Image, pièce jointe ou vidéo intégrée.
    fn media(&mut self, element: ElementRef<'_>, out: &mut Vec<Value>) {
        match element.value().name() {
            "img" => {
                let alt = element.attr("alt").unwrap_or_default();
                let label = if alt.is_empty() { "image" } else { alt };
                let source = image_source(element);
                match source.as_deref().and_then(|url| self.assets.image(url, alt)) {
                    Some(file) => out.push(b::file_block(&file, alt, None)),
                    // Aucune perte : une image que l'import n'a pas pu enregistrer garde ce qu'elle
                    // portait, son adresse ou son image incorporée ; seule la première est signalée
                    // (elle dépend du réseau).
                    None => match source {
                        Some(url) if url.starts_with("https://") => {
                            self.assets.issue(IssueCode::RemoteImage, label.into());
                            out.push(b::image(&url, alt, None));
                        }
                        Some(url) if url.starts_with("data:image/") => out.push(b::image(&url, alt, None)),
                        _ => self.assets.issue(IssueCode::MissingFile, label.into()),
                    },
                }
            }
            "object" => {
                let name = element.attr("data-attachment").unwrap_or("fichier");
                match element.attr("data").and_then(|url| self.assets.file(url, name)) {
                    Some(FileBlock::Attachment { id, name, mime, size }) => {
                        out.push(b::attachment(&id, &name, &mime, size));
                    }
                    Some(file) => out.push(b::file_block(&file, name, None)),
                    None => {
                        self.assets.issue(IssueCode::MissingFile, name.into());
                        out.push(b::paragraph(vec![b::text(&format!("[{name}]"), &[])]));
                    }
                }
            }
            _ => {
                // Vidéo intégrée : son adresse d'origine, en aperçu de lien.
                if let Some(url) = element
                    .attr("data-original-src")
                    .or_else(|| element.attr("src"))
                    .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
                {
                    out.push(json!({ "type": "linkPreview", "attrs": { "url": url, "status": "loading" } }));
                }
            }
        }
    }

    fn inlines_of(&mut self, element: ElementRef<'_>) -> (Vec<Value>, Vec<Value>) {
        self.inlines_with(element, &[])
    }

    fn inlines_with(&mut self, element: ElementRef<'_>, marks: &[Mark]) -> (Vec<Value>, Vec<Value>) {
        let mut inlines = Vec::new();
        let mut lifted = Vec::new();
        // Comme les balises : sans doublon, et l'exposant et l'indice jamais ensemble.
        let mut marks = marks.to_vec();
        for mark in style_marks(element) {
            b::add_mark(&mut marks, mark);
        }
        for child in element.children() {
            match child.value() {
                Node::Text(text) => inlines.push(b::text(&collapse(text), &marks)),
                Node::Element(_) => {
                    if let Some(child) = ElementRef::wrap(child) {
                        self.inline(child, &marks, &mut inlines, &mut lifted);
                    }
                }
                _ => {}
            }
        }
        (trim_inlines(inlines), lifted)
    }

    /// Élément en ligne ; les images et fichiers sortent en blocs après le paragraphe.
    fn inline(&mut self, element: ElementRef<'_>, marks: &[Mark], out: &mut Vec<Value>, lifted: &mut Vec<Value>) {
        let name = element.value().name();
        if matches!(name, "img" | "object" | "iframe") {
            self.media(element, lifted);
            return;
        }
        if name == "br" {
            out.push(b::hard_break());
            return;
        }
        let mut marks = marks.to_vec();
        match name {
            "b" | "strong" => marks.push(Mark::Bold),
            "i" | "em" => marks.push(Mark::Italic),
            "u" => marks.push(Mark::Underline),
            "s" | "del" | "strike" => marks.push(Mark::Strike),
            "code" => marks.push(Mark::Code),
            "sup" => b::add_mark(&mut marks, Mark::Superscript),
            "sub" => b::add_mark(&mut marks, Mark::Subscript),
            "a" => {
                if let Some(href) = element.attr("href").filter(|h| !h.trim().is_empty()) {
                    marks.push(Mark::Link(href.to_owned()));
                }
            }
            _ => {}
        }
        for mark in style_marks(element) {
            b::add_mark(&mut marks, mark);
        }
        for child in element.children() {
            match child.value() {
                Node::Text(text) => out.push(b::text(&collapse(text), &marks)),
                Node::Element(_) => {
                    if let Some(child) = ElementRef::wrap(child) {
                        self.inline(child, &marks, out, lifted);
                    }
                }
                _ => {}
            }
        }
    }
}

fn is_inline(element: ElementRef<'_>) -> bool {
    matches!(
        element.value().name(),
        "a" | "b" | "strong" | "i" | "em" | "u" | "s" | "del" | "strike" | "code" | "span" | "br" | "sub" | "sup"
    ) && !element.descendants().filter_map(ElementRef::wrap).any(|e| {
        matches!(
            e.value().name(),
            "p" | "div" | "ul" | "ol" | "table" | "h1" | "h2" | "h3"
        )
    })
}

/// Gras, italique, souligné, barré, police à chasse fixe et surlignage du style en ligne.
fn style_marks(element: ElementRef<'_>) -> Vec<Mark> {
    let mut marks = Vec::new();
    if style_value(element, "font-weight").is_some_and(|w| w == "bold" || w.parse::<u16>().is_ok_and(|n| n >= 600)) {
        marks.push(Mark::Bold);
    }
    if style_value(element, "font-style") == Some("italic") {
        marks.push(Mark::Italic);
    }
    if let Some(decoration) = style_value(element, "text-decoration") {
        if decoration.contains("underline") {
            marks.push(Mark::Underline);
        }
        if decoration.contains("line-through") {
            marks.push(Mark::Strike);
        }
    }
    if style_value(element, "font-family").is_some_and(|f| {
        let f = f.to_ascii_lowercase();
        f.contains("consolas") || f.contains("courier") || f.contains("monospace")
    }) {
        marks.push(Mark::Code);
    }
    // Exposant et indice écrits en style (OneNote, pages web enregistrées).
    match style_value(element, "vertical-align") {
        Some("super") => b::add_mark(&mut marks, Mark::Superscript),
        Some("sub") => b::add_mark(&mut marks, Mark::Subscript),
        _ => {}
    }
    // Surligneur de OneNote (jaune par défaut) : le surlignage jaune de l'éditeur.
    if style_value(element, "background-color")
        .is_some_and(|c| !c.is_empty() && c != "transparent" && c != "white" && c != "#ffffff")
    {
        if let Some(color) = b::highlight_color("yellow") {
            marks.push(Mark::Highlight(color));
        }
    }
    marks
}

/// Éléments « À faire » voisins réunis en une liste de cases à cocher.
fn group_tasks(blocks: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(blocks.len());
    let mut tasks: Vec<Value> = Vec::new();
    for block in blocks {
        if block["type"] == "taskItem" {
            tasks.push(block);
        } else {
            if !tasks.is_empty() {
                out.push(b::task_list(std::mem::take(&mut tasks)));
            }
            out.push(block);
        }
    }
    if !tasks.is_empty() {
        out.push(b::task_list(tasks));
    }
    out
}
