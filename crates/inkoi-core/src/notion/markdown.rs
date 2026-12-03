//! Markdown exporté par Notion → blocs de l'éditeur.
//!
//! Notion écrit du CommonMark avec les extensions GitHub (tableaux, cases à cocher, texte barré),
//! des équations `$…$` / `$$…$$` et deux blocs HTML : `<aside>` pour les encadrés et
//! `<details><summary>` pour les blocs dépliants. Ce qui ne se convertit pas reste dans la page
//! en texte brut et figure au rapport : rien n'est perdu en silence.

use pulldown_cmark::{CodeBlockKind, Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde_json::Value;

use super::blocks::{self as b, Assets, FileBlock, Mark, PageRef};
use super::IssueCode;

/// Convertit un texte Markdown en blocs.
pub fn convert(source: &str, assets: &mut dyn Assets) -> Vec<Value> {
    convert_with(source, assets, false)
}

/// Markdown d'un export Craft : un élément de liste marqué `+` (le raccourci des blocs dépliants
/// de Craft) devient un bloc dépliant, son texte en résumé et ses sous-éléments dedans.
pub fn convert_craft(source: &str, assets: &mut dyn Assets) -> Vec<Value> {
    convert_with(source, assets, true)
}

fn convert_with(source: &str, assets: &mut dyn Assets, craft: bool) -> Vec<Value> {
    let mut out = Vec::new();
    for segment in segments(source) {
        match segment {
            Segment::Markdown(text, held) => {
                // Encadrés et blocs dépliants gardés à leur place (dans un élément de liste, une
                // citation) : convertis d'abord, puis rendus par leur repère.
                let held: Vec<Option<Value>> = held
                    .into_iter()
                    .map(|segment| Some(html_container(segment, assets)))
                    .collect();
                let mut converter = Converter::new(assets);
                converter.craft = craft;
                converter.held = held;
                out.extend(converter.run(&text));
            }
            other => out.push(html_container(other, assets)),
        }
    }
    out
}

/// Encadré (`<aside>`, `<callout>`) ou bloc dépliant (`<details>`) séparé du Markdown.
fn html_container(segment: Segment, assets: &mut dyn Assets) -> Value {
    match segment {
        Segment::Aside(inner) => callout(&inner, assets),
        Segment::Details { summary, inner } => {
            let summary = inline_of(&summary, assets);
            b::details(summary, convert(&inner, assets))
        }
        Segment::Markdown(text, _) => b::paragraph(vec![b::text(&text, &[])]),
    }
}

/// Repère d'un bloc gardé (`Converter::held`) : son rang entre deux caractères à usage privé,
/// seul sur sa ligne.
const HELD: char = '\u{E000}';

fn held_marker(index: usize) -> String {
    format!("{HELD}{index}{HELD}")
}

/// Rang du bloc gardé dont `text` est le repère.
fn held_index(text: &str) -> Option<usize> {
    text.trim().strip_prefix(HELD)?.strip_suffix(HELD)?.parse().ok()
}

/// Caractères du préfixe d'une ligne dans un élément de liste (retrait) ou une citation (`>`).
const PREFIX: [char; 3] = [' ', '\t', '>'];

/// Retire d'une ligne le préfixe de son conteneur, au plus `count` caractères.
fn strip_prefix(line: &str, count: usize) -> &str {
    let mut rest = line;
    for _ in 0..count {
        match rest.strip_prefix(PREFIX) {
            Some(next) => rest = next,
            None => break,
        }
    }
    rest
}

/// Contenu en ligne d'un court texte Markdown (résumé d'un dépliant).
fn inline_of(source: &str, assets: &mut dyn Assets) -> Vec<Value> {
    convert(source, assets)
        .into_iter()
        .find(|block| block["type"] == "paragraph" || block["type"] == "heading")
        .and_then(|block| block["content"].as_array().cloned())
        .unwrap_or_default()
}

/// Encadré : l'emoji en tête du premier paragraphe devient son icône.
fn callout(inner: &str, assets: &mut dyn Assets) -> Value {
    let mut inner = inner.trim_start();
    // Icône personnalisée (image) des exports récents : remplacée par l'icône par défaut.
    if inner.starts_with("<img") {
        inner = inner.split_once('>').map_or("", |(_, rest)| rest);
    }
    let mut blocks = convert(inner, assets);
    let mut emoji = "💡".to_owned();
    if let Some(first) = blocks.first_mut().filter(|block| block["type"] == "paragraph") {
        if let Some(text) = first["content"][0]["text"].as_str() {
            if let Some((icon, rest)) = b::leading_emoji(text) {
                emoji = icon;
                let rest = rest.to_owned();
                if rest.is_empty() {
                    first["content"].as_array_mut().map(|c| c.remove(0));
                } else {
                    first["content"][0]["text"] = rest.into();
                }
                if first["content"].as_array().is_some_and(|c| c.is_empty()) {
                    first.as_object_mut().map(|o| o.remove("content"));
                }
            }
        }
        if first.get("content").is_none() && blocks.len() > 1 {
            blocks.remove(0);
        }
    }
    b::callout(&emoji, "gray", blocks)
}

#[derive(Debug, PartialEq)]
enum Segment {
    /// Markdown, et les encadrés ou blocs dépliants gardés à leur place dans ce texte (un repère
    /// `held_marker` par bloc).
    Markdown(String, Vec<Segment>),
    Aside(String),
    Details {
        summary: String,
        inner: String,
    },
}

/// Sépare les blocs HTML `<aside>` et `<details>` du Markdown qui les entoure (hors des blocs de
/// code), en respectant leur imbrication.
///
/// Un bloc en retrait ou derrière un `>` est dans un élément de liste ou une citation : le couper
/// là fermerait la liste et le sortirait au premier niveau (ou, dans une citation, le laisserait en
/// texte). Il est remplacé par un repère au même endroit, que le convertisseur rend à sa place.
fn segments(source: &str) -> Vec<Segment> {
    let lines: Vec<&str> = source.split_inclusive('\n').collect();
    let mut out = Vec::new();
    let mut markdown = String::new();
    let mut held: Vec<Segment> = Vec::new();
    // Bloc de code ouvert : sa clôture, et le nombre de « > » devant elle (0 hors d'une citation).
    let mut fence: Option<(&str, usize)> = None;
    let mut index = 0;
    while index < lines.len() {
        let line = lines[index];
        // `<callout>` : encadré du Markdown de Craft, traité comme l'`<aside>` de Notion.
        let prefix = &line[..line.len() - line.trim_start_matches(PREFIX).len()];
        let tagged = &line[prefix.len()..];
        let quotes = prefix.matches('>').count();
        if let Some((marker, depth)) = fence {
            // Le code d'une citation finit avec elle (une ligne qui n'a plus ses « > ») ; cette
            // ligne est alors relue comme du Markdown.
            if quotes < depth {
                fence = None;
                continue;
            }
            // La clôture se lit derrière les « > » de son ouverture, pas plus : dans un bloc de
            // code du premier niveau, une ligne « > ``` » est du code.
            let closes = if depth == 0 { line.trim_start() } else { tagged }.starts_with(marker);
            if closes && quotes == depth {
                fence = None;
            }
            markdown.push_str(line);
            index += 1;
            continue;
        }
        if tagged.starts_with("```") || tagged.starts_with("~~~") {
            fence = Some((&tagged[..3], quotes));
            markdown.push_str(line);
            index += 1;
            continue;
        }
        let tag = ["aside", "details", "callout"]
            .into_iter()
            .find(|tag| tagged.starts_with(&format!("<{tag}")));
        let segment = |tag: &str, inner: String| match tag {
            "aside" | "callout" => Segment::Aside(inner),
            _ => {
                let (summary, inner) = split_summary(&inner);
                Segment::Details { summary, inner }
            }
        };
        if let (Some(tag), false) = (tag, prefix.is_empty()) {
            // Dans un conteneur : les lignes du bloc sans son préfixe, puis un repère à sa place.
            let count = prefix.chars().count();
            let inside: Vec<&str> = lines[index..].iter().map(|l| strip_prefix(l, count)).collect();
            if let Some((inner, rest, next)) = html_block(&inside, 0, tag) {
                let blank = prefix.trim_end();
                markdown.push_str(&format!("{blank}\n{prefix}{}\n{blank}\n", held_marker(held.len())));
                held.push(segment(tag, inner));
                if !rest.is_empty() {
                    markdown.push_str(prefix);
                    markdown.push_str(&rest);
                }
                index += next;
                continue;
            }
        } else if let Some((tag, (inner, rest, next))) =
            tag.and_then(|tag| Some((tag, html_block(&lines, index, tag)?)))
        {
            if !markdown.trim().is_empty() {
                out.push(Segment::Markdown(
                    std::mem::take(&mut markdown),
                    std::mem::take(&mut held),
                ));
            }
            markdown.clear();
            out.push(segment(tag, inner));
            markdown.push_str(&rest);
            index = next;
            continue;
        }
        markdown.push_str(line);
        index += 1;
    }
    if !markdown.trim().is_empty() {
        out.push(Segment::Markdown(markdown, held));
    }
    out
}

/// Contenu d'un bloc `<tag>…</tag>` qui commence à la ligne `start` : (contenu, reste de la
/// dernière ligne, ligne suivante). `None` si la balise n'est jamais fermée.
fn html_block(lines: &[&str], start: usize, tag: &str) -> Option<(String, String, usize)> {
    let open = format!("<{tag}");
    let close = format!("</{tag}>");
    let mut text = String::new();
    for (offset, line) in lines[start..].iter().enumerate() {
        text.push_str(line);
        // Profondeur : ouvertures moins fermetures vues jusqu'ici.
        let mut depth = 0i32;
        let mut position = 0;
        while position < text.len() {
            let rest = &text[position..];
            let next_open = rest.find(&open);
            let next_close = rest.find(&close);
            match (next_open, next_close) {
                (Some(o), Some(c)) if o < c => {
                    depth += 1;
                    position += o + open.len();
                }
                (_, Some(c)) => {
                    depth -= 1;
                    position += c + close.len();
                    if depth == 0 {
                        let begin = text.find('>')? + 1;
                        let inner = text[begin..position - close.len()].to_owned();
                        let rest = text[position..].trim_start_matches([' ', '\t']).to_owned();
                        let rest = if rest.trim().is_empty() { String::new() } else { rest };
                        return Some((inner, rest, start + offset + 1));
                    }
                }
                (Some(o), None) => {
                    depth += 1;
                    position += o + open.len();
                }
                (None, None) => break,
            }
        }
    }
    None
}

fn split_summary(inner: &str) -> (String, String) {
    if let (Some(begin), Some(end)) = (inner.find("<summary"), inner.find("</summary>")) {
        if let Some(start) = inner[begin..].find('>').map(|i| begin + i + 1).filter(|s| *s <= end) {
            let summary = inner[start..end].trim().to_owned();
            let rest = format!("{}{}", &inner[..begin], &inner[end + "</summary>".len()..]);
            return (summary, rest);
        }
    }
    (String::new(), inner.to_owned())
}

/* ── Conversion d'un segment Markdown ────────────────────────────────────── */

enum Kind {
    /// Conteneurs de blocs.
    Root,
    Quote,
    /// Définition d'une note de bas de page (`[^1]: …`), rattachée à ses appels à la fin.
    Footnote(String),
    Item {
        task: Option<bool>,
        toggle: bool,
    },
    List {
        start: Option<u64>,
        items: Vec<ListEntry>,
    },
    /// Conteneurs de texte.
    Paragraph {
        implicit: bool,
        split: bool,
    },
    Heading(u8),
    Cell,
    Image {
        href: String,
        alt: String,
    },
    Code {
        language: Option<String>,
        text: String,
    },
    Html(String),
    Table {
        rows: Vec<Vec<Vec<Value>>>,
        head: bool,
    },
    Row {
        cells: Vec<Vec<Value>>,
        head: bool,
    },
}

struct Frame {
    kind: Kind,
    blocks: Vec<Value>,
    inlines: Vec<Value>,
}

impl Frame {
    fn new(kind: Kind) -> Self {
        Self {
            kind,
            blocks: Vec::new(),
            inlines: Vec::new(),
        }
    }

    fn is_container(&self) -> bool {
        matches!(
            self.kind,
            Kind::Root | Kind::Quote | Kind::Item { .. } | Kind::Footnote(_)
        )
    }
}

/// Élément d'une liste : case à cocher éventuelle, bloc dépliant (Craft), contenu.
struct ListEntry {
    task: Option<bool>,
    toggle: bool,
    blocks: Vec<Value>,
}

/// Ce que devient un lien ouvert, jusqu'à sa fermeture.
enum LinkState {
    Mark,
    /// Lien vers une page importée : son texte est remplacé par une mention.
    Page(PageRef),
    /// Lien vers un fichier : le texte reste, le fichier suit en bloc.
    File(FileBlock, String),
    /// Lien relatif introuvable : le texte reste, sans lien.
    Plain,
}

struct Converter<'a> {
    assets: &'a mut dyn Assets,
    frames: Vec<Frame>,
    marks: Vec<Mark>,
    /// Balises `<sup>` et `<sub>` ouvertes, de la plus extérieure à la plus intérieure : la plus
    /// intérieure donne la marque, et l'extérieure revient à sa fermeture (`x<sup>a<sub>i</sub>b</sup>`).
    scripts: Vec<Mark>,
    links: Vec<LinkState>,
    /// Blocs sortis d'un titre ou d'une cellule (image, fichier), placés après eux.
    pending: Vec<Value>,
    html_reported: bool,
    /// Texte des notes de bas de page, par étiquette (L1.1).
    footnotes: Vec<(String, Vec<Value>)>,
    /// Export Craft : éléments `+` en blocs dépliants, citations en décorations.
    craft: bool,
    /// Le prochain élément de liste commence par `+`.
    next_toggle: bool,
    /// Encadrés et blocs dépliants gardés à leur place (`segments`), par rang de repère ; `None`
    /// une fois rendus.
    held: Vec<Option<Value>>,
}

fn level(level: HeadingLevel) -> u8 {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

fn is_external(href: &str) -> bool {
    let lower = href.to_ascii_lowercase();
    ["http://", "https://", "mailto:", "tel:"]
        .iter()
        .any(|s| lower.starts_with(s))
}

/// Aperçu de lien (`linkPreview` de l'éditeur) d'une adresse web, avec le texte du lien pour
/// titre (sauf s'il n'est que l'adresse) ; l'éditeur charge le reste quand le bloc est à l'écran.
/// Disposition par défaut : une carte pour une vidéo, une petite carte sinon (`@/lib/linkLayout`).
/// État `pending`, pas `loading` : une version d'Inkoi d'avant ne connaît pas `pending`, ne recharge
/// rien et garde ce titre ; elle remplaçait le titre de tout bloc `loading` par celui du site.
fn preview_card(url: &str, title: &str) -> Value {
    let mut attrs = serde_json::json!({ "url": url, "status": "pending" });
    if !title.is_empty() && title != url {
        attrs["title"] = title.into();
    }
    if is_video(url) {
        attrs["kind"] = "video".into();
    }
    serde_json::json!({ "type": "linkPreview", "attrs": attrs })
}

/// Paragraphe fait d'un seul lien web (tout son texte sous la même adresse) : son aperçu.
fn link_card(inlines: &[Value]) -> Option<Value> {
    let mut url: Option<&str> = None;
    for node in inlines {
        if node["type"] != "text" {
            return None;
        }
        let href = node["marks"].as_array()?.iter().find(|m| m["type"] == "link")?["attrs"]["href"].as_str()?;
        let lower = href.to_ascii_lowercase();
        if !(lower.starts_with("https://") || lower.starts_with("http://")) || url.is_some_and(|u| u != href) {
            return None;
        }
        url = Some(href);
    }
    let url = url?;
    let text = b::plain_text(&b::paragraph(inlines.to_vec()));
    let text = text.trim();
    (!text.is_empty()).then(|| preview_card(url, text))
}

/// Adresse d'une vidéo que le bloc intégré sait afficher (YouTube, Vimeo).
fn is_video(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return false;
    }
    let host = lower
        .split("://")
        .nth(1)
        .and_then(|rest| rest.split(['/', '?', '#']).next())
        .unwrap_or_default();
    // Un seul préfixe `www.` ou `m.`, comme la démo (`isVideoUrl`) : `www.www.youtube.com` n'en est pas.
    let host = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("m."))
        .unwrap_or(host);
    matches!(host, "youtube.com" | "youtu.be" | "vimeo.com")
}

/// Blocs qui portent une décoration (`blockFormat.ts`, `DECORATED`).
const DECORATED: [&str; 12] = [
    "paragraph",
    "heading",
    "blockquote",
    "bulletList",
    "orderedList",
    "taskList",
    "details",
    "codeBlock",
    "callout",
    "image",
    "table",
    "linkPreview",
];

/// Pose la décoration `kind` sur les blocs qui n'en ont pas encore (une citation imbriquée garde
/// la sienne) ; les autres blocs (lien de page, pièce jointe…) restent tels quels.
fn decorate(blocks: Vec<Value>, kind: &str) -> Vec<Value> {
    blocks
        .into_iter()
        .map(|mut block| {
            let decoratable = block["type"].as_str().is_some_and(|t| DECORATED.contains(&t));
            if decoratable && block["attrs"]["decoration"].is_null() {
                if !block["attrs"].is_object() {
                    block["attrs"] = serde_json::json!({});
                }
                block["attrs"]["decoration"] = Value::from(kind);
            }
            block
        })
        .collect()
}

/// Dernier segment d'un chemin, décodé : le nom de fichier qu'affiche Notion.
pub fn file_name(href: &str) -> String {
    let last = href.rsplit('/').next().unwrap_or(href);
    percent_encoding::percent_decode_str(last)
        .decode_utf8_lossy()
        .into_owned()
}

impl<'a> Converter<'a> {
    fn new(assets: &'a mut dyn Assets) -> Self {
        Self {
            assets,
            frames: vec![Frame::new(Kind::Root)],
            marks: Vec::new(),
            scripts: Vec::new(),
            links: Vec::new(),
            pending: Vec::new(),
            html_reported: false,
            footnotes: Vec::new(),
            craft: false,
            next_toggle: false,
            held: Vec::new(),
        }
    }

    /// Bloc gardé dont `text` est le repère, rendu une seule fois.
    fn take_held(&mut self, text: &str) -> Option<Value> {
        self.held.get_mut(held_index(text)?)?.take()
    }

    fn run(mut self, source: &str) -> Vec<Value> {
        for (event, range) in Parser::new_ext(source, options()).into_offset_iter() {
            if self.craft && matches!(event, Event::Start(Tag::Item)) {
                self.next_toggle = source[range.start..].starts_with('+');
            }
            self.event(event);
        }
        self.close_implicit();
        // Cadres restés ouverts (Markdown mal formé) : refermés dans l'ordre.
        while self.frames.len() > 1 {
            let frame = self.frames.pop().expect("cadre");
            let blocks = self.finish(frame);
            for block in blocks {
                self.emit(block);
            }
        }
        let mut root = self.frames.pop().expect("racine");
        root.blocks.append(&mut self.pending);
        // Un bloc gardé dont le repère n'a pas été retrouvé n'est jamais perdu : à la fin.
        root.blocks.extend(std::mem::take(&mut self.held).into_iter().flatten());
        attach_footnotes(&mut root.blocks, std::mem::take(&mut self.footnotes));
        root.blocks
    }

    fn top(&mut self) -> &mut Frame {
        self.frames.last_mut().expect("au moins la racine")
    }

    /// Referme le paragraphe ouvert implicitement (liste serrée, citation) avant un bloc.
    fn close_implicit(&mut self) {
        if matches!(self.top().kind, Kind::Paragraph { implicit: true, .. }) {
            let frame = self.frames.pop().expect("paragraphe");
            for block in self.finish(frame) {
                self.emit(block);
            }
        }
    }

    /// Ajoute un bloc au conteneur du dessus, suivi des blocs en attente.
    fn emit(&mut self, block: Value) {
        self.close_implicit();
        let mut pending = std::mem::take(&mut self.pending);
        let top = self.top();
        if top.is_container() {
            top.blocks.push(block);
            top.blocks.append(&mut pending);
        } else {
            // Bloc dans un cadre de texte (cellule…) : placé après lui.
            self.pending.push(block);
            self.pending.append(&mut pending);
        }
    }

    /// Texte en ligne : ouvre un paragraphe implicite si besoin.
    fn inline(&mut self, node: Value) {
        if let Kind::Image { alt, .. } = &mut self.top().kind {
            alt.push_str(&b::plain_text(&node));
            return;
        }
        if self.top().is_container() {
            self.frames.push(Frame::new(Kind::Paragraph {
                implicit: true,
                split: false,
            }));
        }
        if let Kind::Code { text, .. } | Kind::Html(text) = &mut self.top().kind {
            text.push_str(&b::plain_text(&node));
            return;
        }
        self.top().inlines.push(node);
    }

    fn text(&mut self, value: &str) {
        if matches!(self.links.last(), Some(LinkState::Page(_))) {
            return;
        }
        let node = b::text(value, &self.marks);
        self.inline(node);
    }

    /// Bloc rencontré au milieu d'un texte (image, équation, fichier) : le paragraphe est coupé
    /// autour de lui ; dans un titre ou une cellule, il est placé après eux.
    fn lift(&mut self, block: Value) {
        if matches!(self.top().kind, Kind::Paragraph { .. }) {
            {
                let mut frame = self.frames.pop().expect("paragraphe");
                let before = trim_breaks(std::mem::take(&mut frame.inlines));
                if !b::merge_text(before.clone()).is_empty() {
                    self.emit(b::paragraph(before));
                }
                self.emit(block);
                frame.kind = match frame.kind {
                    Kind::Paragraph { implicit, .. } => Kind::Paragraph { implicit, split: true },
                    other => other,
                };
                self.frames.push(frame);
            }
        } else if self.top().is_container() {
            self.emit(block);
        } else {
            self.pending.push(block);
        }
    }

    /// Ferme un cadre et renvoie les blocs qu'il produit.
    fn finish(&mut self, frame: Frame) -> Vec<Value> {
        match frame.kind {
            Kind::Paragraph { split, .. } => {
                let inlines = trim_breaks(b::merge_text(frame.inlines));
                if inlines.is_empty() && split {
                    return vec![];
                }
                // Repère d'un encadré ou d'un bloc dépliant gardé à sa place : le bloc lui-même.
                if let [only] = inlines.as_slice() {
                    if let Some(block) = only["text"].as_str().and_then(|text| self.take_held(text)) {
                        return vec![block];
                    }
                }
                // Craft : un bloc lien ou vidéo arrive en paragraphe qui ne contient qu'un lien
                // (`[titre](adresse)`) ; il redevient un aperçu de lien, hors liste et tableau.
                if self.craft && self.frames.iter().all(|f| matches!(f.kind, Kind::Root | Kind::Quote)) {
                    if let Some(card) = link_card(&inlines) {
                        return vec![card];
                    }
                }
                // Lien seul sur sa ligne vers une page importée : sous-page ou base incorporée.
                if let [only] = inlines.as_slice() {
                    if only["type"] == "pageMention" {
                        let page = PageRef {
                            id: only["attrs"]["pageId"].as_str().unwrap_or_default().to_owned(),
                            title: only["attrs"]["title"].as_str().unwrap_or_default().to_owned(),
                            database: only["attrs"]["database"] == true,
                            row: only["attrs"]["rowId"].as_str().map(str::to_owned),
                        };
                        return vec![b::page_link(&page)];
                    }
                }
                vec![b::paragraph(strip_database_flag(inlines))]
            }
            Kind::Heading(level) => vec![b::heading(level, strip_database_flag(frame.inlines))],
            // Craft exporte ses décorations de bloc en citations (`>` : Focus ou Bloc, `> >` : les
            // deux) : rendues en décorations d'Inkoi, de premier niveau seulement.
            Kind::Quote if self.craft && self.frames.iter().all(|f| matches!(f.kind, Kind::Root | Kind::Quote)) => {
                let nested = self.frames.iter().any(|f| matches!(f.kind, Kind::Quote));
                decorate(frame.blocks, if nested { "block" } else { "focus" })
            }
            Kind::Quote => vec![b::blockquote(frame.blocks)],
            Kind::Code { language, text } => {
                // Repère trop en retrait, lu comme du code : le bloc gardé, pas son repère.
                if let Some(block) = self.take_held(&text) {
                    return vec![block];
                }
                let code = text.strip_suffix('\n').unwrap_or(&text);
                if language.as_deref() == Some("mermaid") {
                    vec![serde_json::json!({ "type": "mermaid", "attrs": { "code": code } })]
                } else {
                    vec![b::code_block(language.as_deref(), code)]
                }
            }
            Kind::Html(raw) => {
                let raw = raw.trim();
                if raw.is_empty() || is_line_break(raw) {
                    return vec![];
                }
                self.assets.issue(IssueCode::HtmlKept, shorten(raw));
                let mut inlines = Vec::new();
                for (index, line) in raw.lines().enumerate() {
                    if index > 0 {
                        inlines.push(b::hard_break());
                    }
                    inlines.push(b::text(line, &[]));
                }
                vec![b::paragraph(inlines)]
            }
            Kind::List { start, items } => lists(start, items),
            Kind::Table { rows, head } => vec![b::table(rows, head)],
            Kind::Footnote(label) => {
                // Paragraphes de la note réunis en une ligne, séparés par un saut de ligne.
                let mut inlines = Vec::new();
                for block in frame.blocks {
                    let content = block["content"].as_array().cloned().unwrap_or_default();
                    let content = if block["type"] == "paragraph" || block["type"] == "heading" {
                        content
                    } else {
                        vec![b::text(&b::plain_text(&block), &[])]
                    };
                    if content.is_empty() {
                        continue;
                    }
                    if !inlines.is_empty() {
                        inlines.push(b::hard_break());
                    }
                    inlines.extend(content);
                }
                self.footnotes.push((label, inlines));
                vec![]
            }
            Kind::Item { .. } | Kind::Row { .. } | Kind::Cell | Kind::Image { .. } | Kind::Root => frame.blocks,
        }
    }

    fn event(&mut self, event: Event<'_>) {
        match event {
            Event::Start(tag) => self.start(tag),
            Event::End(tag) => self.end(tag),
            Event::Text(value) => self.text(&value),
            Event::Code(value) => {
                if !matches!(self.links.last(), Some(LinkState::Page(_))) {
                    let mut marks = self.marks.clone();
                    marks.push(Mark::Code);
                    self.inline(b::text(&value, &marks));
                }
            }
            Event::InlineMath(latex) => self.inline(b::math_inline(&latex)),
            Event::DisplayMath(latex) => self.lift(b::math_block(&latex)),
            Event::Html(raw) => {
                if let Kind::Html(text) = &mut self.top().kind {
                    text.push_str(&raw);
                } else {
                    self.inline_html(&raw);
                }
            }
            Event::InlineHtml(raw) => self.inline_html(&raw),
            // Notion n'écrit un retour à la ligne que pour un saut de ligne voulu dans le bloc.
            Event::SoftBreak | Event::HardBreak => self.inline(b::hard_break()),
            Event::Rule => self.emit(b::horizontal_rule()),
            Event::TaskListMarker(checked) => {
                if let Some(Kind::Item { task, .. }) = self
                    .frames
                    .iter_mut()
                    .rev()
                    .map(|f| &mut f.kind)
                    .find(|k| matches!(k, Kind::Item { .. }))
                {
                    *task = Some(checked);
                }
            }
            // Appel de note : rattaché à sa définition à la fin (elle peut venir après).
            Event::FootnoteReference(label) => self.inline(serde_json::json!({
                "type": "footnote",
                "attrs": { "content": [], "label": label.as_ref() },
            })),
        }
    }

    /// Exposant ou indice du texte qui suit : celui de la balise ouverte la plus intérieure.
    fn sync_script(&mut self) {
        self.marks.retain(|m| !matches!(m, Mark::Superscript | Mark::Subscript));
        if let Some(script) = self.scripts.last() {
            self.marks.push(script.clone());
        }
    }

    fn inline_html(&mut self, raw: &str) {
        let tag = raw.trim().to_ascii_lowercase();
        if is_line_break(&tag) {
            self.inline(b::hard_break());
        } else if tag == "<u>" {
            self.marks.push(Mark::Underline);
        } else if tag == "</u>" {
            if let Some(index) = self.marks.iter().rposition(|m| *m == Mark::Underline) {
                self.marks.remove(index);
            }
        } else if let Some(mark) = match tag.as_str() {
            // Exposant et indice : l'export Markdown d'Inkoi les écrit en HTML, comme Notion.
            "<sup>" => Some(Mark::Superscript),
            "<sub>" => Some(Mark::Subscript),
            _ => None,
        } {
            self.scripts.push(mark);
            self.sync_script();
        } else if let Some(mark) = match tag.as_str() {
            "</sup>" => Some(Mark::Superscript),
            "</sub>" => Some(Mark::Subscript),
            _ => None,
        } {
            if let Some(index) = self.scripts.iter().rposition(|m| *m == mark) {
                self.scripts.remove(index);
            }
            self.sync_script();
        } else if tag == "<mark>" {
            // Surlignage (`==texte==` de Craft, réécrit en `<mark>`) : le jaune de l'éditeur.
            if let Some(color) = b::highlight_color("yellow") {
                self.marks.push(Mark::Highlight(color));
            }
        } else if tag == "</mark>" {
            if let Some(index) = self.marks.iter().rposition(|m| matches!(m, Mark::Highlight(_))) {
                self.marks.remove(index);
            }
        } else {
            if !self.html_reported {
                self.assets.issue(IssueCode::HtmlKept, shorten(raw));
                self.html_reported = true;
            }
            self.text(raw);
        }
    }

    fn start(&mut self, tag: Tag<'_>) {
        match tag {
            Tag::Paragraph => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Paragraph {
                    implicit: false,
                    split: false,
                }));
            }
            Tag::Heading { level: l, .. } => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Heading(level(l))));
            }
            Tag::BlockQuote(_) => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Quote));
            }
            Tag::CodeBlock(kind) => {
                self.close_implicit();
                let language = match kind {
                    CodeBlockKind::Fenced(info) => info.split_whitespace().next().map(str::to_owned),
                    CodeBlockKind::Indented => None,
                };
                self.frames.push(Frame::new(Kind::Code {
                    language,
                    text: String::new(),
                }));
            }
            Tag::HtmlBlock => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Html(String::new())));
            }
            Tag::List(start) => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::List {
                    start,
                    items: Vec::new(),
                }));
            }
            Tag::Item => {
                let toggle = std::mem::take(&mut self.next_toggle);
                self.frames.push(Frame::new(Kind::Item { task: None, toggle }));
            }
            Tag::Table(_) => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Table {
                    rows: Vec::new(),
                    head: false,
                }));
            }
            Tag::TableHead => self.frames.push(Frame::new(Kind::Row {
                cells: Vec::new(),
                head: true,
            })),
            Tag::TableRow => self.frames.push(Frame::new(Kind::Row {
                cells: Vec::new(),
                head: false,
            })),
            Tag::TableCell => self.frames.push(Frame::new(Kind::Cell)),
            Tag::Emphasis => self.marks.push(Mark::Italic),
            Tag::Strong => self.marks.push(Mark::Bold),
            Tag::Strikethrough => self.marks.push(Mark::Strike),
            Tag::Link { dest_url, .. } => self.open_link(&dest_url),
            Tag::FootnoteDefinition(label) => {
                self.close_implicit();
                self.frames.push(Frame::new(Kind::Footnote(label.into_string())));
            }
            Tag::Image { dest_url, .. } => self.frames.push(Frame::new(Kind::Image {
                href: dest_url.into_string(),
                alt: String::new(),
            })),
            // Extensions non activées : leur texte passe tel quel.
            _ => {}
        }
    }

    fn open_link(&mut self, href: &str) {
        let state = if let Some(page) = self.assets.page(href) {
            LinkState::Page(page)
        } else if is_external(href) {
            self.marks.push(Mark::Link(href.to_owned()));
            LinkState::Mark
        } else if href.starts_with('#') || href.is_empty() {
            LinkState::Plain
        } else if let Some(file) = self.assets.file(href, &file_name(href)) {
            LinkState::File(file, file_name(href))
        } else {
            self.assets.issue(IssueCode::UnresolvedLink, file_name(href));
            LinkState::Plain
        };
        self.links.push(state);
    }

    fn close_link(&mut self) {
        match self.links.pop() {
            Some(LinkState::Mark) => {
                if let Some(index) = self.marks.iter().rposition(|m| matches!(m, Mark::Link(_))) {
                    self.marks.remove(index);
                }
            }
            Some(LinkState::Page(page)) => {
                let mut mention = b::page_mention(&page);
                if page.database {
                    // Repère provisoire : un lien seul sur sa ligne devient une vue de la base.
                    mention["attrs"]["database"] = true.into();
                }
                self.inline(mention);
            }
            Some(LinkState::File(file, name)) => {
                // `[rapport.pdf](…/rapport.pdf)` seul sur sa ligne : le bloc suffit.
                let top = self.top();
                if matches!(top.kind, Kind::Paragraph { .. })
                    && b::plain_text(&b::paragraph(top.inlines.clone())).trim() == name
                {
                    top.inlines.clear();
                }
                self.lift(b::file_block(&file, &name, None));
            }
            Some(LinkState::Plain) | None => {}
        }
    }

    fn end(&mut self, tag: TagEnd) {
        match tag {
            TagEnd::Emphasis => remove_last(&mut self.marks, &Mark::Italic),
            TagEnd::Strong => remove_last(&mut self.marks, &Mark::Bold),
            TagEnd::Strikethrough => remove_last(&mut self.marks, &Mark::Strike),
            TagEnd::Link => self.close_link(),
            TagEnd::Image => {
                let Some(Frame {
                    kind: Kind::Image { href, alt },
                    ..
                }) = self.pop_kind(|k| matches!(k, Kind::Image { .. }))
                else {
                    return;
                };
                // Vignette d'une vidéo (`[![titre](miniature)](https://youtube…)`, carte de lien
                // de Craft) : la vidéo elle-même, en bloc intégré.
                let video = self.marks.iter().rev().find_map(|m| match m {
                    Mark::Link(url) if is_video(url) => Some(url.clone()),
                    _ => None,
                });
                if let Some(url) = video {
                    // Craft : une carte, chargée quand on la voit ; le lecteur se choisit ensuite.
                    // Rien ne se charge depuis le réseau à l'ouverture d'une page importée.
                    let block = if self.craft {
                        preview_card(&url, alt.trim())
                    } else {
                        serde_json::json!({ "type": "embed", "attrs": { "url": url } })
                    };
                    self.lift(block);
                    return;
                }
                let name = file_name(&href);
                let caption = (!alt.is_empty() && alt != name).then_some(alt.as_str());
                let file = if href.starts_with("https://") || href.starts_with("http://") {
                    // Enregistrée par un import par l'API, sinon gardée par son adresse.
                    let stored = self.assets.remote(&href, if alt.is_empty() { &name } else { &alt });
                    Some(stored.unwrap_or(FileBlock::Image { src: href.clone() }))
                } else {
                    self.assets.image(&href, &name)
                };
                match file {
                    Some(file) => self.lift(b::file_block(&file, &alt, caption)),
                    // Image incorporée que l'import n'a pas su lire : elle reste telle quelle,
                    // rien n'est perdu (et son contenu n'entre pas dans le rapport).
                    None if href.starts_with("data:image/") => {
                        let kept = FileBlock::Image { src: href.clone() };
                        self.lift(b::file_block(&kept, &alt, None));
                    }
                    None => {
                        self.assets.issue(IssueCode::MissingFile, name.clone());
                        self.text(&format!("[{}]", if alt.is_empty() { &name } else { &alt }));
                    }
                }
            }
            TagEnd::TableCell => {
                if let Some(frame) = self.pop_kind(|k| matches!(k, Kind::Cell)) {
                    let blocks = vec![b::paragraph(strip_database_flag(frame.inlines))];
                    if let Some(Kind::Row { cells, .. }) = self.frames.last_mut().map(|f| &mut f.kind) {
                        cells.push(blocks);
                    }
                }
            }
            TagEnd::TableHead | TagEnd::TableRow => {
                if let Some(Frame {
                    kind: Kind::Row { cells, head },
                    ..
                }) = self.pop_kind(|k| matches!(k, Kind::Row { .. }))
                {
                    if let Some(Kind::Table { rows, head: table_head }) = self.frames.last_mut().map(|f| &mut f.kind) {
                        *table_head |= head;
                        rows.push(cells);
                    }
                }
            }
            TagEnd::Item => {
                self.close_implicit();
                if let Some(Frame {
                    kind: Kind::Item { task, toggle },
                    blocks,
                    ..
                }) = self.pop_kind(|k| matches!(k, Kind::Item { .. }))
                {
                    let mut blocks = blocks;
                    blocks.append(&mut self.pending);
                    if let Some(Kind::List { items, .. }) = self.frames.last_mut().map(|f| &mut f.kind) {
                        items.push(ListEntry { task, toggle, blocks });
                    }
                }
            }
            TagEnd::Paragraph
            | TagEnd::Heading(_)
            | TagEnd::BlockQuote(_)
            | TagEnd::CodeBlock
            | TagEnd::HtmlBlock
            | TagEnd::List(_)
            | TagEnd::FootnoteDefinition
            | TagEnd::Table => {
                if matches!(
                    tag,
                    TagEnd::BlockQuote(_) | TagEnd::List(_) | TagEnd::FootnoteDefinition
                ) {
                    self.close_implicit();
                }
                let wanted = |k: &Kind| match tag {
                    TagEnd::Paragraph => matches!(k, Kind::Paragraph { .. }),
                    TagEnd::Heading(_) => matches!(k, Kind::Heading(_)),
                    TagEnd::BlockQuote(_) => matches!(k, Kind::Quote),
                    TagEnd::CodeBlock => matches!(k, Kind::Code { .. }),
                    TagEnd::HtmlBlock => matches!(k, Kind::Html(_)),
                    TagEnd::List(_) => matches!(k, Kind::List { .. }),
                    TagEnd::FootnoteDefinition => matches!(k, Kind::Footnote(_)),
                    _ => matches!(k, Kind::Table { .. }),
                };
                if let Some(frame) = self.pop_kind(wanted) {
                    for block in self.finish(frame) {
                        self.emit(block);
                    }
                }
            }
            _ => {}
        }
    }

    /// Retire le cadre du dessus s'il est du type attendu (sinon, Markdown mal formé : rien).
    fn pop_kind(&mut self, wanted: impl Fn(&Kind) -> bool) -> Option<Frame> {
        if self.frames.len() > 1 && wanted(&self.top().kind) {
            self.frames.pop()
        } else {
            None
        }
    }
}

/// Rattache chaque appel de note (`label` provisoire) au texte de sa définition. Un appel sans
/// définition reste en texte (`[^x]`) ; une définition sans appel est gardée en fin de page.
fn attach_footnotes(blocks: &mut Vec<Value>, mut notes: Vec<(String, Vec<Value>)>) {
    fn visit(node: &mut Value, notes: &mut [(String, Vec<Value>)], used: &mut Vec<String>) {
        let Some(children) = node.get_mut("content").and_then(Value::as_array_mut) else {
            return;
        };
        for child in children.iter_mut() {
            if child["type"] == "footnote" {
                if let Some(label) = child["attrs"]["label"].as_str().map(str::to_owned) {
                    match notes.iter().find(|(l, _)| *l == label) {
                        Some((_, content)) => {
                            *child = serde_json::json!({ "type": "footnote", "attrs": { "content": content } });
                            used.push(label);
                        }
                        None => *child = b::text(&format!("[^{label}]"), &[]),
                    }
                }
            } else {
                visit(child, notes, used);
            }
        }
        *children = b::merge_text(std::mem::take(children));
    }
    let mut used = Vec::new();
    for block in blocks.iter_mut() {
        visit(block, &mut notes, &mut used);
    }
    notes.retain(|(label, _)| !used.contains(label));
    for (label, content) in notes {
        let mut inlines = vec![b::text(&format!("[^{label}]: "), &[])];
        inlines.extend(content);
        blocks.push(b::paragraph(b::merge_text(inlines)));
    }
}

fn remove_last(marks: &mut Vec<Mark>, mark: &Mark) {
    if let Some(index) = marks.iter().rposition(|m| m == mark) {
        marks.remove(index);
    }
}

/// Retire le repère provisoire des mentions de bases restées dans le texte.
fn strip_database_flag(mut inlines: Vec<Value>) -> Vec<Value> {
    for inline in &mut inlines {
        if let Some(attrs) = inline.get_mut("attrs").and_then(Value::as_object_mut) {
            attrs.remove("database");
        }
    }
    inlines
}

fn is_line_break(tag: &str) -> bool {
    matches!(tag.replace(' ', "").as_str(), "<br>" | "<br/>")
}

fn shorten(raw: &str) -> String {
    let line = raw.lines().next().unwrap_or_default();
    if line.chars().count() > 80 {
        format!("{}…", line.chars().take(80).collect::<String>())
    } else {
        line.to_owned()
    }
}

/// Liste : les cases à cocher forment une liste de tâches ; une liste mêlée est coupée en
/// suites homogènes. Un élément dépliant (Craft) sort de la liste en bloc dépliant.
fn lists(start: Option<u64>, items: Vec<ListEntry>) -> Vec<Value> {
    let mut out = Vec::new();
    let mut run: Vec<ListEntry> = Vec::new();
    let mut number = start;
    let flush = |run: &mut Vec<ListEntry>, out: &mut Vec<Value>, number: &mut Option<u64>| {
        if run.is_empty() {
            return;
        }
        let tasks = run[0].task.is_some();
        let count = run.len() as u64;
        let items: Vec<Value> = run
            .drain(..)
            .map(|entry| match entry.task {
                Some(checked) => b::task_item(checked, entry.blocks),
                None => b::list_item(entry.blocks),
            })
            .collect();
        out.push(match (tasks, *number) {
            (true, _) => b::task_list(items),
            (false, Some(n)) => b::ordered_list(n, items),
            (false, None) => b::bullet_list(items),
        });
        if let Some(n) = number {
            *n += count;
        }
    };
    for item in items {
        if item.toggle && item.task.is_none() {
            flush(&mut run, &mut out, &mut number);
            out.push(toggle(item.blocks));
            continue;
        }
        if run
            .first()
            .is_some_and(|first| first.task.is_some() != item.task.is_some())
        {
            flush(&mut run, &mut out, &mut number);
        }
        run.push(item);
    }
    flush(&mut run, &mut out, &mut number);
    out
}

/// Bloc dépliant d'un élément `+` : son premier paragraphe (ou titre) en résumé, le reste dedans.
fn toggle(mut blocks: Vec<Value>) -> Value {
    let empty =
        |block: &Value| block["type"] == "paragraph" && block["content"].as_array().is_none_or(|c| c.is_empty());
    // `+ #### Titre` : puce vide puis titre ; le titre est le résumé.
    if blocks.len() > 1 && empty(&blocks[0]) && blocks[1]["type"] == "heading" {
        blocks.remove(0);
    }
    let inlines = |block: Value| block["content"].as_array().cloned().unwrap_or_default();
    match blocks
        .first()
        .map(|b| b["type"].as_str().unwrap_or_default().to_owned())
        .as_deref()
    {
        Some("paragraph") => {
            let first = blocks.remove(0);
            b::details(inlines(first), blocks)
        }
        Some("heading") => {
            let first = blocks.remove(0);
            let level = first["attrs"]["level"].as_u64().filter(|l| *l <= 3).map(|l| l as u8);
            b::details_heading(level, inlines(first), blocks)
        }
        _ => b::details(Vec::new(), blocks),
    }
}

/// Sauts de ligne en fin de paragraphe (avant une image sortie du texte) : retirés.
fn trim_breaks(mut inlines: Vec<Value>) -> Vec<Value> {
    while inlines.last().is_some_and(|n| n["type"] == "hardBreak") {
        inlines.pop();
    }
    inlines
}

/// Extensions de Markdown lues par le convertisseur.
fn options() -> Options {
    Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_MATH
        | Options::ENABLE_FOOTNOTES
}

/// Adresses `https:` des images d'un Markdown, dans l'ordre et sans doublon, **lues comme le
/// convertisseur les lit** (même analyseur, mêmes extensions). Un import par l'API s'en sert pour
/// savoir quelles images télécharger : avec une autre lecture, une adresse entre chevrons ou qui
/// porte des parenthèses ne serait ni enregistrée ni signalée.
pub fn image_urls(source: &str) -> Vec<String> {
    let mut urls: Vec<String> = Vec::new();
    for event in Parser::new_ext(source, options()) {
        if let Event::Start(Tag::Image { dest_url, .. }) = event {
            if dest_url.starts_with("https://") && !urls.iter().any(|known| *known == *dest_url) {
                urls.push(dest_url.into_string());
            }
        }
    }
    urls
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[derive(Default)]
    struct FakeAssets {
        issues: Vec<(IssueCode, String)>,
    }

    impl Assets for FakeAssets {
        fn page(&mut self, href: &str) -> Option<PageRef> {
            let name = file_name(href);
            match name.as_str() {
                "Autre page 0123456789abcdef0123456789abcdef.md" => Some(PageRef {
                    id: "p1".into(),
                    title: "Autre page".into(),
                    database: false,
                    row: None,
                }),
                "Tâches 0123456789abcdef0123456789abcdee.csv" => Some(PageRef {
                    id: "db".into(),
                    title: "Tâches".into(),
                    database: true,
                    row: None,
                }),
                _ => None,
            }
        }

        fn file(&mut self, href: &str, label: &str) -> Option<FileBlock> {
            match file_name(href).as_str() {
                "schema.png" => Some(FileBlock::Image {
                    src: "data:image/png;base64,AA==".into(),
                }),
                "rapport.pdf" => Some(FileBlock::Attachment {
                    id: "a.pdf".into(),
                    name: label.into(),
                    mime: "application/pdf".into(),
                    size: 3,
                }),
                _ => None,
            }
        }

        fn issue(&mut self, code: IssueCode, detail: String) {
            self.issues.push((code, detail));
        }
    }

    fn run(source: &str) -> (Vec<Value>, Vec<(IssueCode, String)>) {
        let mut assets = FakeAssets::default();
        let blocks = convert(source, &mut assets);
        (blocks, assets.issues)
    }

    fn types(blocks: &[Value]) -> Vec<&str> {
        blocks.iter().map(|b| b["type"].as_str().unwrap()).collect()
    }

    #[test]
    fn notes_de_bas_de_page() {
        let (blocks, issues) = run(
            "Un appel[^a] et un autre[^2].\n\n- Dans une liste[^a]\n\n[^2]: Note **deux**, [lien](https://exemple.org).\n\n    Second paragraphe.\n\n[^a]: Première note.\n\n[^orpheline]: Jamais appelée.\n\nFin[^absente].\n",
        );
        assert!(issues.is_empty());
        assert_eq!(types(&blocks), ["paragraph", "bulletList", "paragraph", "paragraph"]);
        let first = &blocks[0]["content"];
        assert_eq!(first[0]["text"], "Un appel");
        assert_eq!(first[1]["type"], "footnote");
        assert_eq!(first[1]["attrs"]["content"][0]["text"], "Première note.");
        assert!(first[1]["attrs"].get("label").is_none());
        let second = &first[3]["attrs"]["content"];
        assert_eq!(second[1]["text"], "deux");
        assert_eq!(second[1]["marks"][0]["type"], "bold");
        assert_eq!(second[3]["marks"][0]["attrs"]["href"], "https://exemple.org");
        assert_eq!(second[5]["type"], "hardBreak");
        assert_eq!(second[6]["text"], "Second paragraphe.");
        // Même étiquette appelée deux fois : même texte.
        let item = &blocks[1]["content"][0]["content"][0]["content"];
        assert_eq!(item[1]["attrs"]["content"][0]["text"], "Première note.");
        // Appel sans définition : gardé en texte ; définition sans appel : gardée en fin de page.
        assert_eq!(blocks[2]["content"][0]["text"], "Fin[^absente].");
        assert_eq!(blocks[3]["content"][0]["text"], "[^orpheline]: Jamais appelée.");
    }

    #[test]
    fn titres_listes_et_marques() {
        let (blocks, issues) = run(
            "# Titre\n\nUn **gras**, de l'*italique*, du ~~barré~~ et du `code`.\n\n## Sous-titre\n\n- un\n- deux\n    - imbriqué\n\n1. premier\n2. second\n\n- [ ] à faire\n- [x] fait\n\n> Citation\n\n---\n",
        );
        assert!(issues.is_empty());
        assert_eq!(
            types(&blocks),
            [
                "heading",
                "paragraph",
                "heading",
                "bulletList",
                "orderedList",
                "taskList",
                "blockquote",
                "horizontalRule"
            ]
        );
        assert_eq!(
            blocks[1]["content"][1],
            json!({ "type": "text", "text": "gras", "marks": [{ "type": "bold" }] })
        );
        assert_eq!(blocks[1]["content"][7]["marks"][0]["type"], "code");
        // Sous-liste dans le deuxième élément, après son paragraphe.
        assert_eq!(blocks[3]["content"][1]["content"][1]["type"], "bulletList");
        assert_eq!(blocks[5]["content"][1]["attrs"]["checked"], true);
        assert_eq!(blocks[5]["content"][0]["content"][0]["content"][0]["text"], "à faire");
    }

    #[test]
    fn code_tableau_et_equations() {
        let (blocks, _) = run(
            "```rust\nfn main() {}\n```\n\n| A | B |\n| --- | --- |\n| 1 | **2** |\n\n$$\nE = mc^2\n$$\n\nEn ligne $a+b$ ici.\n\n```mermaid\ngraph TD\n```\n",
        );
        assert_eq!(
            types(&blocks),
            ["codeBlock", "table", "mathBlock", "paragraph", "mermaid"]
        );
        assert_eq!(blocks[0]["attrs"]["language"], "rust");
        assert_eq!(blocks[0]["content"][0]["text"], "fn main() {}");
        assert_eq!(blocks[1]["content"][0]["content"][0]["type"], "tableHeader");
        assert_eq!(
            blocks[1]["content"][1]["content"][1]["content"][0]["content"][0]["text"],
            "2"
        );
        assert_eq!(blocks[2]["attrs"]["latex"], "E = mc^2");
        assert_eq!(blocks[3]["content"][1]["type"], "mathInline");
        assert_eq!(blocks[4]["attrs"]["code"], "graph TD");
    }

    #[test]
    fn liens_images_et_fichiers() {
        let (blocks, issues) = run(concat!(
            "Voir [Autre page](Autre%20page%200123456789abcdef0123456789abcdef.md) et [le site](https://exemple.org).\n\n",
            "[Autre page](Autre%20page%200123456789abcdef0123456789abcdef.md)\n\n",
            "[Tâches](T%C3%A2ches%200123456789abcdef0123456789abcdee.csv)\n\n",
            "Avant ![Schéma](Page/schema.png) après\n\n",
            "[rapport.pdf](Page/rapport.pdf)\n\n",
            "![absente.png](Page/absente.png)\n\n",
            "[perdu](Page/Perdu%20page.md)\n",
        ));
        assert_eq!(
            types(&blocks),
            [
                "paragraph",
                "pageLink",
                "databaseView",
                "paragraph",
                "image",
                "paragraph",
                "attachment",
                "paragraph",
                "paragraph"
            ]
        );
        assert_eq!(
            blocks[0]["content"][1],
            json!({ "type": "pageMention", "attrs": { "pageId": "p1", "title": "Autre page" } })
        );
        assert_eq!(
            blocks[0]["content"][3]["marks"][0]["attrs"]["href"],
            "https://exemple.org"
        );
        assert_eq!(blocks[2]["attrs"]["pageId"], "db");
        assert_eq!(blocks[4]["attrs"]["caption"], "Schéma");
        assert_eq!(blocks[5]["content"][0]["text"], " après");
        assert_eq!(blocks[6]["attrs"]["id"], "a.pdf");
        assert_eq!(blocks[7]["content"][0]["text"], "[absente.png]");
        assert_eq!(blocks[8]["content"][0]["text"], "perdu");
        assert_eq!(
            issues,
            vec![
                (IssueCode::MissingFile, "absente.png".into()),
                (IssueCode::UnresolvedLink, "Perdu page.md".into())
            ]
        );
    }

    #[test]
    fn encadres_et_depliants() {
        let (blocks, issues) = run(concat!(
            "Avant\n\n<aside>\n⚠️ **Attention** au départ\n\n- point\n\n</aside>\n\n",
            "<details>\n<summary>Plus de détails</summary>\n\nContenu caché\n\n</details>\n\n",
            "<aside>\n<img src=\"icone.png\" alt=\"x\" width=\"40px\" /> Icône perso\n</aside>\n\nAprès\n",
        ));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(
            types(&blocks),
            ["paragraph", "callout", "details", "callout", "paragraph"]
        );
        assert_eq!(blocks[1]["attrs"]["emoji"], "⚠️");
        assert_eq!(blocks[1]["content"][0]["content"][0]["text"], "Attention");
        assert_eq!(blocks[1]["content"][1]["type"], "bulletList");
        assert_eq!(blocks[2]["content"][0]["content"][0]["text"], "Plus de détails");
        assert_eq!(
            blocks[2]["content"][1]["content"][0]["content"][0]["text"],
            "Contenu caché"
        );
        assert_eq!(blocks[3]["attrs"]["emoji"], "💡");
        assert_eq!(blocks[3]["content"][0]["content"][0]["text"], "Icône perso");
    }

    /// Plan d'un bloc : `type(enfants)`, le texte des paragraphes entre guillemets.
    fn outline(block: &Value) -> String {
        let kind = block["type"].as_str().unwrap_or_default();
        let children = block["content"].as_array().map(Vec::as_slice).unwrap_or_default();
        if matches!(kind, "paragraph" | "heading" | "detailsSummary" | "codeBlock") {
            let text: String = children.iter().filter_map(|c| c["text"].as_str()).collect();
            return format!("{kind}\"{text}\"");
        }
        let inner: Vec<String> = children.iter().map(outline).collect();
        format!("{kind}({})", inner.join(" "))
    }

    fn outlines(blocks: &[Value]) -> Vec<String> {
        blocks.iter().map(outline).collect()
    }

    #[test]
    fn depliant_et_encadre_gardes_dans_un_element_de_liste() {
        // Notion écrit les blocs d'un élément de liste en retrait, séparés par des lignes vides.
        let (blocks, issues) = run(concat!(
            "- Premier\n",
            "    \n",
            "    <details>\n",
            "    <summary>Détails</summary>\n",
            "    \n",
            "    Contenu caché\n",
            "    \n",
            "    </details>\n",
            "    \n",
            "- [ ] Tâche\n",
            "    - [ ] Sous-tâche\n",
            "        \n",
            "        <aside>\n",
            "        ⚠️ Attention\n",
            "        </aside>\n",
            "        \n",
            "\nAprès\n",
        ));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(
            outlines(&blocks),
            [
                "bulletList(listItem(paragraph\"Premier\" details(detailsSummary\"Détails\" detailsContent(paragraph\"Contenu caché\"))))",
                "taskList(taskItem(paragraph\"Tâche\" taskList(taskItem(paragraph\"Sous-tâche\" callout(paragraph\"Attention\")))))",
                "paragraph\"Après\"",
            ]
        );
    }

    #[test]
    fn depliant_et_encadre_gardes_dans_une_citation() {
        let (blocks, issues) = run(concat!(
            "> Citation\n",
            ">\n",
            "> <details>\n",
            "> <summary>Détails</summary>\n",
            ">\n",
            "> Contenu caché\n",
            ">\n",
            "> </details>\n",
            ">\n",
            "> Suite\n",
        ));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(
            outlines(&blocks),
            ["blockquote(paragraph\"Citation\" details(detailsSummary\"Détails\" detailsContent(paragraph\"Contenu caché\")) paragraph\"Suite\")"]
        );
    }

    #[test]
    fn trois_niveaux_encadre_depliant_liste_encadre() {
        let (blocks, issues) = run(concat!(
            "<aside>\n",
            "💡 Encadré\n",
            "\n",
            "<details>\n",
            "<summary>Dépliant</summary>\n",
            "\n",
            "- Puce\n",
            "    \n",
            "    <aside>\n",
            "    📌 Au fond\n",
            "    </aside>\n",
            "    \n",
            "\n",
            "</details>\n",
            "\n",
            "Fin de l'encadré\n",
            "</aside>\n",
        ));
        assert!(issues.is_empty(), "{issues:?}");
        assert_eq!(
            outlines(&blocks),
            [concat!(
                "callout(paragraph\"Encadré\" ",
                "details(detailsSummary\"Dépliant\" detailsContent(",
                "bulletList(listItem(paragraph\"Puce\" callout(paragraph\"Au fond\"))))) ",
                "paragraph\"Fin de l'encadré\")"
            )]
        );
    }

    #[test]
    fn craft_encadre_dans_un_element_de_liste_et_bloc_garde_jamais_perdu() {
        let mut assets = FakeAssets::default();
        let blocks = convert_craft("- Élément\n\n  <callout>\n  Note\n  </callout>\n", &mut assets);
        assert_eq!(
            outlines(&blocks),
            ["bulletList(listItem(paragraph\"Élément\" callout(paragraph\"Note\")))"]
        );
        // Retrait de quatre espaces hors d'une liste : lu comme du code, le bloc est rendu quand même.
        let (blocks, _) = run("Avant\n\n    <aside>\n    Loin\n    </aside>\n\nAprès\n");
        assert_eq!(
            outlines(&blocks),
            ["paragraph\"Avant\"", "callout(paragraph\"Loin\")", "paragraph\"Après\""]
        );
    }

    /// Aller-retour export puis import : ce que l'interface écrit pour une tâche dont la première
    /// ligne est vide (`src/features/export/nesting.test.ts`) se relit dans la tâche.
    #[test]
    fn tete_vide_exportee_relue_dans_sa_tache() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/nesting_export.json");
        let case: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let (blocks, issues) = run(case["markdown"].as_str().unwrap());
        assert!(issues.is_empty(), "{issues:?}");
        let expected: Vec<&str> = case["outline"]
            .as_array()
            .unwrap()
            .iter()
            .map(|line| line.as_str().unwrap())
            .collect();
        assert_eq!(outlines(&blocks), expected);
        // L'ancienne écriture, elle, perdait la sous-tâche dans le texte de la tâche.
        let (blocks, _) = run("- [ ] - [ ] Sous");
        assert_eq!(outlines(&blocks), ["taskList(taskItem(paragraph\"- [ ] Sous\"))"]);
    }

    /// Aller-retour import puis export : le contenu importé est celui du cas partagé, que
    /// l'interface exporte ensuite (`src/features/export/nesting.test.ts`).
    #[test]
    fn imbrications_importees_comme_le_cas_partage() {
        let path = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/nesting_import.json");
        let mut case: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let (blocks, issues) = run(case["markdown"].as_str().unwrap());
        assert!(issues.is_empty(), "{issues:?}");
        if std::env::var("NESTING_FIXTURE").as_deref() == Ok("write") {
            case["content"] = Value::Array(blocks.clone());
            std::fs::write(path, serde_json::to_string_pretty(&case).unwrap() + "\n").unwrap();
        }
        assert_eq!(Value::Array(blocks.clone()), case["content"]);
        assert_eq!(
            outlines(&blocks),
            [
                concat!(
                    "taskList(taskItem(paragraph\"Vérifier le démarrage\" taskList(",
                    "taskItem(paragraph\"Library (DEV)\") ",
                    "taskItem(paragraph\"Suivi du déploiement\" ",
                    "details(detailsSummary\"Journal\" detailsContent(paragraph\"Ligne du journal\"))))))"
                ),
                concat!(
                    "callout(paragraph\"Avant de publier\" ",
                    "details(detailsSummary\"Vérifications\" detailsContent(bulletList(",
                    "listItem(paragraph\"DEV\") ",
                    "listItem(paragraph\"STAGING\" callout(paragraph\"Certificat à renouveler\"))))) ",
                    "paragraph\"Fin de l'encadré\")"
                ),
                concat!(
                    "details(detailsSummary\"Notes de version\" detailsContent(",
                    "callout(paragraph\"Prévenir le support\") ",
                    "blockquote(paragraph\"Citation\" ",
                    "details(detailsSummary\"Dans la citation\" detailsContent(paragraph\"Au fond\")))))"
                ),
                concat!(
                    "blockquote(paragraph\"Exemple de bloc dépliant\" ",
                    "codeBlock\"<details>\n<summary>Code cité</summary>\nContenu du code\n</details>\")"
                ),
                concat!(
                    "bulletList(listItem(paragraph\"Exemple d'encadré\" ",
                    "codeBlock\"<p>avant</p>\n<aside>\nEncadré en code\n</aside>\"))"
                ),
            ]
        );
    }

    #[test]
    fn balises_dans_un_bloc_de_code_d_une_citation_restent_du_code() {
        // La clôture d'un bloc de code d'une citation est derrière son « > ».
        let (blocks, _) = run("> ```html\n> <details>\n> <summary>S</summary>\n> x\n> </details>\n> ```\n");
        assert_eq!(
            outlines(&blocks),
            ["blockquote(codeBlock\"<details>\n<summary>S</summary>\nx\n</details>\")"]
        );
        // Du HTML avant la balise : ni repère dans le code, ni bloc dépliant sorti de la citation.
        let (blocks, _) = run(concat!(
            "> ```html\n",
            "> <p>avant</p>\n",
            "> <details>\n",
            "> <summary>S</summary>\n",
            "> x\n",
            "> </details>\n",
            "> ```\n",
            ">\n",
            "> Suite\n",
        ));
        assert_eq!(
            outlines(&blocks),
            ["blockquote(codeBlock\"<p>avant</p>\n<details>\n<summary>S</summary>\nx\n</details>\" paragraph\"Suite\")"]
        );
        let text = serde_json::to_string(&blocks).unwrap();
        assert!(!text.contains(HELD), "{text}");
    }

    #[test]
    fn cloture_de_code_citee_dans_un_bloc_de_code_ne_le_ferme_pas() {
        // Un exemple de Markdown dans un bloc de code du premier niveau : ses « > ``` » sont du
        // code, et l'`<aside>` qui suit la vraie clôture est bien un encadré.
        let (blocks, _) = run(concat!(
            "```md\n",
            "> ```js\n",
            "> <aside>\n",
            "> ```\n",
            "```\n",
            "\n",
            "<aside>\n",
            "💡 Encadré\n",
            "</aside>\n",
        ));
        assert_eq!(
            outlines(&blocks),
            [
                "codeBlock\"> ```js\n> <aside>\n> ```\"",
                "callout(paragraph\"Encadré\")"
            ]
        );
    }

    #[test]
    fn bloc_de_code_d_une_citation_finit_avec_elle() {
        // Clôture oubliée : le code s'arrête à la fin de la citation, la suite reste lue.
        let (blocks, _) = run(concat!(
            "> ```\n",
            "> code\n",
            "\n",
            "<details>\n",
            "<summary>Après</summary>\n",
            "\n",
            "Contenu\n",
            "\n",
            "</details>\n",
        ));
        assert_eq!(
            outlines(&blocks),
            [
                "blockquote(codeBlock\"code\")",
                "details(detailsSummary\"Après\" detailsContent(paragraph\"Contenu\"))"
            ]
        );
    }

    #[test]
    fn html_inconnu_garde_en_texte() {
        let (blocks, issues) = run("<div class=\"x\">Bloc HTML</div>\n\nUn<br>deux <u>souligné</u> <span>s</span>\n");
        assert_eq!(blocks[0]["content"][0]["text"], "<div class=\"x\">Bloc HTML</div>");
        assert_eq!(blocks[1]["content"][1]["type"], "hardBreak");
        assert_eq!(blocks[1]["content"][3]["marks"][0]["type"], "underline");
        assert_eq!(issues.len(), 2);
        assert!(issues.iter().all(|(code, _)| *code == IssueCode::HtmlKept));
    }

    #[test]
    fn exposant_et_indice_relus_du_html_en_ligne() {
        // Ce qu'écrit l'export Markdown d'Inkoi (`<sup>`, `<sub>`), sans rapport de HTML gardé.
        let (blocks, issues) = run("E = mc<sup>2</sup>, H<sub>**2**</sub>O et x<sup>a<sub>i</sub>b</sup>\n");
        let content = &blocks[0]["content"];
        assert_eq!(content[1]["text"], "2");
        assert_eq!(content[1]["marks"], serde_json::json!([{ "type": "superscript" }]));
        assert_eq!(
            content[3]["marks"],
            serde_json::json!([{ "type": "subscript" }, { "type": "bold" }])
        );
        assert_eq!(content[4]["text"], "O et x");
        // Indice dans un exposant : le plus intérieur gagne, jamais les deux à la fois ; après lui,
        // l'exposant reprend.
        assert_eq!(content[6]["text"], "i");
        assert_eq!(content[6]["marks"], serde_json::json!([{ "type": "subscript" }]));
        assert_eq!(content[7]["text"], "b");
        assert_eq!(content[7]["marks"], serde_json::json!([{ "type": "superscript" }]));
        assert!(issues.is_empty(), "{issues:?}");
    }

    #[test]
    fn adresses_de_video_comme_la_demo() {
        // Liste partagée avec `src/lib/craftImport.test.ts` (`isVideoUrl` de la démo).
        let cases: Vec<Value> = serde_json::from_str(include_str!("../../tests/fixtures/video_urls.json")).unwrap();
        for case in cases {
            let url = case["url"].as_str().unwrap();
            assert_eq!(is_video(url), case["video"] == true, "{url}");
        }
    }

    #[test]
    fn craft_lien_seul_en_carte() {
        let source = "Intro avec un [lien](https://exemple.org) dans le texte.\n\n\
[r/CraftDocs](https://www.reddit.com/r/CraftDocs/)\n\n\
**[Introducing Craft](https://www.youtube.com/watch?v=abc)**\n\n\
[https://exemple.org/x](https://exemple.org/x)\n\n\
> [Décoré](https://exemple.org/d)\n\n\
- [Dans une liste](https://exemple.org/l)\n\n\
[Deux](https://a.org) [liens](https://b.org)\n\n\
[Courriel](mailto:a@b.org)\n\n\
[![Vidéo](miniature.png)](https://youtu.be/abcdef)\n";
        let mut assets = FakeAssets::default();
        let blocks = convert_craft(source, &mut assets);
        assert_eq!(
            types(&blocks),
            [
                "paragraph",
                "linkPreview",
                "linkPreview",
                "linkPreview",
                "linkPreview",
                "bulletList",
                "paragraph",
                "paragraph",
                "linkPreview"
            ]
        );
        assert_eq!(
            blocks[1]["attrs"],
            json!({ "url": "https://www.reddit.com/r/CraftDocs/", "status": "pending", "title": "r/CraftDocs" })
        );
        // Une vidéo : carte (pas de lecteur, rien ne se charge à l'ouverture), titre gardé.
        assert_eq!(
            blocks[2]["attrs"],
            json!({ "url": "https://www.youtube.com/watch?v=abc", "status": "pending", "title": "Introducing Craft", "kind": "video" })
        );
        // Le texte n'est que l'adresse : pas de titre, celui du site viendra.
        assert_eq!(
            blocks[3]["attrs"],
            json!({ "url": "https://exemple.org/x", "status": "pending" })
        );
        // Bloc lien décoré dans Craft (`>`) : la carte garde la décoration Focus.
        assert_eq!(blocks[4]["attrs"]["title"], "Décoré");
        assert_eq!(blocks[4]["attrs"]["decoration"], "focus");
        assert_eq!(
            blocks[8]["attrs"],
            json!({ "url": "https://youtu.be/abcdef", "status": "pending", "title": "Vidéo", "kind": "video" })
        );
        // Hors Craft, rien ne change : le paragraphe et le lecteur intégré d'avant.
        let (notion, _) = run(source);
        assert_eq!(types(&notion)[1], "paragraph");
        assert_eq!(notion.last().unwrap()["type"], "embed");
    }

    #[test]
    fn rien_ne_casse_sur_du_markdown_mal_forme() {
        for source in [
            "",
            "<aside>\njamais fermé",
            "- [ ] \n- \n|a|\n|-|\n",
            "**ouvert",
            "> - [x] ![](x.png)",
            "<details>\n</details>",
        ] {
            let (blocks, _) = run(source);
            let doc = b::doc(blocks);
            assert_eq!(doc["type"], "doc");
        }
    }
}
