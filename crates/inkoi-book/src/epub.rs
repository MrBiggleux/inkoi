//! Export EPUB 3 du livre (L1.6, ADR 0016 §3) depuis le même modèle neutre que le PDF.
//!
//! Un fichier XHTML par partie, `content.opf` (métadonnées, manifeste, ordre de lecture),
//! `nav.xhtml` (table des matières et repères), `toc.ncx` pour les anciennes liseuses, une feuille
//! de style sobre et les images reprises des parties. Les notes de bas de page deviennent des
//! notes `epub:type="footnote"` en fin de partie, avec un lien retour vers leur appel. Aucune
//! police n'est incorporée : la liseuse garde celle choisie par le lecteur. Validé par EPUBCheck
//! (test local, voir `docs/formats/book.md`).

use std::fmt::Write as _;
use std::io::Write as _;

use chrono::{DateTime, Utc};
use inkoi_core::book::BookRole;
use zip::write::SimpleFileOptions;
use zip::CompressionMethod;

use crate::convert::Assets;
use crate::index::IndexRef;
use crate::model::{Align, Block, Book, Inline, Part};
use crate::{BookError, Result};

/// Échappe un texte pour XHTML (texte et attributs).
fn esc(text: &str, out: &mut String) {
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            // Caractères de contrôle interdits en XML : retirés.
            c if (c as u32) < 0x20 && !matches!(c, '\n' | '\t') => {}
            c => out.push(c),
        }
    }
}

fn escaped(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    esc(text, &mut out);
    out
}

/// Type d'une image d'après son extension.
fn media_type(path: &str) -> &'static str {
    match path.rsplit('.').next().unwrap_or_default() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        _ => "application/octet-stream",
    }
}

/// Nom de l'image dans l'EPUB (`/images/3.png` → `images/3.png`, relatif au dossier `OEBPS`).
fn image_href(path: &str) -> String {
    path.trim_start_matches('/').to_owned()
}

/// Numérotation des notes et notes de la partie en cours.
struct Notes {
    per_chapter: bool,
    next: usize,
    pending: Vec<(usize, String)>,
}

/// Écriture d'une partie en XHTML.
struct Writer<'a> {
    notes: &'a mut Notes,
    /// Les images sont dans `OEBPS/images`, les parties dans `OEBPS/text` : `../images/…`.
    out: String,
}

impl Writer<'_> {
    fn inlines(&mut self, list: &[Inline]) {
        for inline in list {
            match inline {
                Inline::Text {
                    text,
                    bold,
                    italic,
                    underline,
                    strike,
                    code,
                    sup,
                    sub,
                    link,
                } => {
                    let mut open = Vec::new();
                    if let Some(href) = link {
                        let _ = write!(self.out, "<a href=\"{}\">", escaped(href));
                        open.push("</a>");
                    }
                    for (on, tag, close) in [
                        (*bold, "<strong>", "</strong>"),
                        (*italic, "<em>", "</em>"),
                        (*underline, "<u>", "</u>"),
                        (*strike, "<s>", "</s>"),
                        (*code, "<code>", "</code>"),
                        (*sup, "<sup>", "</sup>"),
                        (*sub, "<sub>", "</sub>"),
                    ] {
                        if on {
                            self.out.push_str(tag);
                            open.push(close);
                        }
                    }
                    esc(text, &mut self.out);
                    for close in open.into_iter().rev() {
                        self.out.push_str(close);
                    }
                }
                Inline::Break => self.out.push_str("<br/>"),
                Inline::Note { inlines } => {
                    self.notes.next += 1;
                    let n = self.notes.next;
                    let _ = write!(
                        self.out,
                        "<a epub:type=\"noteref\" href=\"#note-{n}\" id=\"ref-{n}\" class=\"noteref\">{n}</a>"
                    );
                    let mut body = Writer {
                        notes: &mut Notes {
                            per_chapter: true,
                            next: 0,
                            pending: Vec::new(),
                        },
                        out: String::new(),
                    };
                    body.inlines(inlines);
                    let text = body.out;
                    self.notes.pending.push((n, text));
                }
                // Ancre d'un terme de l'index (L1.7), cible des liens de la page Index.
                Inline::IndexMark { id, .. } => {
                    let _ = write!(self.out, "<span id=\"idx-{id}\"></span>");
                }
            }
        }
    }

    fn blocks(&mut self, list: &[Block]) {
        for block in list {
            self.block(block);
        }
    }

    fn block(&mut self, block: &Block) {
        match block {
            Block::Paragraph { inlines, align, indent } => {
                let mut class = Vec::new();
                match align {
                    Some(Align::Center) => class.push("center".to_owned()),
                    Some(Align::Right) => class.push("right".to_owned()),
                    Some(Align::Left) => class.push("left".to_owned()),
                    _ => {}
                }
                if *indent > 0 {
                    class.push(format!("indent-{indent}"));
                }
                if class.is_empty() {
                    self.out.push_str("<p>");
                } else {
                    let _ = write!(self.out, "<p class=\"{}\">", class.join(" "));
                }
                self.inlines(inlines);
                self.out.push_str("</p>\n");
            }
            Block::Heading { level, inlines, .. } => {
                let h = (*level).clamp(1, 3) + 1;
                let _ = write!(self.out, "<h{h}>");
                self.inlines(inlines);
                let _ = writeln!(self.out, "</h{h}>");
            }
            Block::List { ordered, start, items } => {
                let tag = if *ordered { "ol" } else { "ul" };
                match start.filter(|s| *ordered && *s != 1) {
                    Some(s) => {
                        let _ = writeln!(self.out, "<{tag} start=\"{s}\">");
                    }
                    None => {
                        let _ = writeln!(self.out, "<{tag}>");
                    }
                }
                for item in items {
                    self.out.push_str("<li>");
                    self.blocks(item);
                    self.out.push_str("</li>\n");
                }
                let _ = writeln!(self.out, "</{tag}>");
            }
            Block::Quote { blocks } => {
                self.out.push_str("<blockquote>\n");
                self.blocks(blocks);
                self.out.push_str("</blockquote>\n");
            }
            Block::Code { text, title, caption } => {
                let framed = !title.is_empty() || !caption.is_empty();
                if framed {
                    self.out.push_str("<figure class=\"code\">");
                }
                if !title.is_empty() {
                    self.out.push_str("<p class=\"code-title\">");
                    esc(title, &mut self.out);
                    self.out.push_str("</p>");
                }
                self.out.push_str("<pre><code>");
                esc(text, &mut self.out);
                self.out.push_str("</code></pre>");
                if !caption.is_empty() {
                    self.out.push_str("<figcaption>");
                    esc(caption, &mut self.out);
                    self.out.push_str("</figcaption>");
                }
                self.out.push_str(if framed { "</figure>\n" } else { "\n" });
            }
            Block::Rule => self.out.push_str("<hr/>\n"),
            Block::PageBreak => self.out.push_str("<div class=\"page-break\"></div>\n"),
            Block::Image {
                path,
                width,
                caption,
                alt,
                ..
            } => {
                self.out.push_str("<figure>");
                match path {
                    Some(path) => {
                        let _ = write!(
                            self.out,
                            "<img src=\"../{}\" alt=\"{}\" style=\"width: {}%\"/>",
                            escaped(&image_href(path)),
                            escaped(alt),
                            (width * 100.0).round()
                        );
                    }
                    None => {
                        self.out.push_str("<p class=\"missing\">");
                        esc(if alt.is_empty() { "image" } else { alt }, &mut self.out);
                        self.out.push_str("</p>");
                    }
                }
                if !caption.is_empty() {
                    self.out.push_str("<figcaption>");
                    self.inlines(caption);
                    self.out.push_str("</figcaption>");
                }
                self.out.push_str("</figure>\n");
            }
            Block::Table { header, rows } => {
                self.out.push_str("<table>\n");
                for (i, row) in rows.iter().enumerate() {
                    let cell = if *header && i == 0 { "th" } else { "td" };
                    self.out.push_str("<tr>");
                    for content in row {
                        let _ = write!(self.out, "<{cell}>");
                        self.blocks(content);
                        let _ = write!(self.out, "</{cell}>");
                    }
                    self.out.push_str("</tr>\n");
                }
                self.out.push_str("</table>\n");
            }
            // Une liseuse n'a pas de colonnes : à la suite.
            Block::Columns { columns, .. } => columns.iter().for_each(|c| self.blocks(c)),
        }
    }

    /// Notes de la partie, en fin de page, avec un lien retour vers leur appel.
    fn flush_notes(&mut self) {
        if self.notes.pending.is_empty() {
            return;
        }
        self.out.push_str("<section class=\"notes\" epub:type=\"footnotes\">\n");
        for (n, text) in std::mem::take(&mut self.notes.pending) {
            let _ = writeln!(
                self.out,
                "<aside epub:type=\"footnote\" id=\"note-{n}\"><p><a href=\"#ref-{n}\" class=\"noteback\">{n}</a> {text}</p></aside>"
            );
        }
        self.out.push_str("</section>\n");
        if self.notes.per_chapter {
            self.notes.next = 0;
        }
    }
}

const CSS: &str = "body { font-family: serif; line-height: 1.45; margin: 0 5%; }
h1 { text-align: center; margin: 3em 0 2em; page-break-before: always; }
h2, h3, h4 { margin: 1.5em 0 0.6em; page-break-after: avoid; }
p { margin: 0; text-indent: 1.2em; text-align: justify; }
h1 + p, h2 + p, h3 + p, h4 + p, blockquote p, li p, td p, th p, .center, .right { text-indent: 0; }
.center { text-align: center; }
.right { text-align: right; }
.left { text-align: left; }
.indent-1 { margin-left: 1.5em; } .indent-2 { margin-left: 3em; } .indent-3 { margin-left: 4.5em; } .indent-4 { margin-left: 6em; }
blockquote { margin: 1em 2em; font-style: italic; }
pre { white-space: pre-wrap; font-family: monospace; font-size: 0.9em; margin: 1em 0; }
figure { margin: 1em 0; text-align: center; }
figure img { max-width: 100%; }
figcaption { font-size: 0.9em; font-style: italic; }
figure.code { text-align: left; }
figure.code pre { margin: 0.4em 0; }
figure.code figcaption { page-break-before: avoid; }
.code-title { font-size: 0.9em; font-weight: bold; text-align: left; text-indent: 0; page-break-after: avoid; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { border: 1px solid; padding: 0.2em 0.4em; }
hr { border: 0; border-top: 1px solid; width: 30%; margin: 1.5em auto; }
.page-break { page-break-after: always; }
.noteref { vertical-align: super; font-size: 0.7em; line-height: 0; text-decoration: none; }
.notes { margin-top: 2em; border-top: 1px solid; font-size: 0.85em; }
.notes p { text-indent: 0; margin: 0.4em 0; }
.cover, .title-page, .dedication { text-align: center; }
.cover { margin-top: 30%; } .title-page { margin-top: 20%; } .dedication { margin-top: 30%; font-style: italic; }
.cover-image { text-align: center; margin: 0; }
.cover-image img { max-width: 100%; max-height: 100vh; }
.toc ol { list-style: none; padding-left: 0; }
.toc ol ol { padding-left: 1.5em; }
ul.index, ul.index ul { list-style: none; padding-left: 0; margin: 0; }
ul.index li { text-indent: -1.2em; padding-left: 1.2em; }
ul.index ul { margin-left: 1.2em; }
.index-group { margin: 1.2em 0 0.3em; }
";

/// Page XHTML complète.
fn page(lang: &str, title: &str, body: &str) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE html>\n<html xmlns=\"http://www.w3.org/1999/xhtml\" xmlns:epub=\"http://www.idpf.org/2007/ops\" lang=\"{lang}\" xml:lang=\"{lang}\">\n<head>\n<meta charset=\"UTF-8\"/>\n<title>{}</title>\n<link rel=\"stylesheet\" type=\"text/css\" href=\"../style.css\"/>\n</head>\n<body>\n{body}</body>\n</html>\n",
        escaped(title)
    )
}

/// Une partie du livre rendue : son fichier, son titre et son niveau dans la table des matières.
struct Rendered {
    file: String,
    title: String,
    /// `None` : hors de la table des matières (couverture, page de titre…).
    toc_level: Option<u32>,
    xhtml: String,
    landmark: Option<&'static str>,
}

fn identifier(book: &Book, id: &str) -> String {
    if let Some(isbn) = &book.isbn {
        let digits: String = isbn.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
        return format!("urn:isbn:{digits}");
    }
    let hex: String = id.chars().filter(|c| c.is_ascii_hexdigit()).collect();
    if hex.len() == 32 {
        format!("urn:uuid:{id}")
    } else {
        format!(
            "urn:inkoi:{}",
            id.replace(|c: char| !c.is_ascii_alphanumeric() && c != '-', "-")
        )
    }
}

fn render_part(book: &Book, part: &Part, file: String, notes: &mut Notes, cover_image: Option<&str>) -> Rendered {
    let lang = &book.language;
    let mut w = Writer {
        notes,
        out: String::new(),
    };
    let title = if part.title.trim().is_empty() {
        book.title.clone()
    } else {
        part.title.clone()
    };
    let (toc_level, landmark) = match part.role {
        BookRole::Cover => {
            match cover_image {
                Some(href) => {
                    let _ = writeln!(
                        w.out,
                        "<section epub:type=\"cover\" class=\"cover-image\"><img src=\"../{}\" alt=\"{}\"/></section>",
                        escaped(href),
                        escaped(&book.title)
                    );
                }
                None => {
                    w.out
                        .push_str("<section epub:type=\"cover\" class=\"cover\">\n<h1 class=\"book-title\">");
                    esc(&book.title, &mut w.out);
                    w.out.push_str("</h1>\n");
                    if let Some(author) = &book.author {
                        w.out.push_str("<p class=\"center\">");
                        esc(author, &mut w.out);
                        w.out.push_str("</p>\n");
                    }
                    w.out.push_str("</section>\n");
                }
            }
            (None, Some("cover"))
        }
        BookRole::TitlePage => {
            w.out
                .push_str("<section epub:type=\"titlepage\" class=\"title-page\">\n");
            if let Some(author) = &book.author {
                w.out.push_str("<p class=\"center\">");
                esc(author, &mut w.out);
                w.out.push_str("</p>\n");
            }
            w.out.push_str("<h1>");
            esc(&book.title, &mut w.out);
            w.out.push_str("</h1>\n");
            if let Some(subtitle) = &book.subtitle {
                w.out.push_str("<p class=\"center\"><em>");
                esc(subtitle, &mut w.out);
                w.out.push_str("</em></p>\n");
            }
            w.blocks(&part.blocks);
            for line in [&book.publisher, &book.isbn].into_iter().flatten() {
                w.out.push_str("<p class=\"center\">");
                esc(line, &mut w.out);
                w.out.push_str("</p>\n");
            }
            w.out.push_str("</section>\n");
            (None, Some("titlepage"))
        }
        BookRole::Dedication => {
            w.out
                .push_str("<section epub:type=\"dedication\" class=\"dedication\">\n");
            w.blocks(&part.blocks);
            w.out.push_str("</section>\n");
            (None, None)
        }
        BookRole::Toc => {
            // Table des matières lisible dans le fil du livre ; la navigation de la liseuse vient
            // de `nav.xhtml`.
            w.out.push_str("<section class=\"toc\">\n<h1>");
            esc(&title, &mut w.out);
            w.out.push_str("</h1>\n");
            w.blocks(&part.blocks);
            w.out.push_str("<!--TOC-->\n</section>\n");
            (None, Some("toc"))
        }
        _ => {
            let epub_type = match part.role {
                BookRole::Part => "part",
                BookRole::Introduction => "introduction",
                BookRole::Appendix => "appendix",
                BookRole::Acknowledgements => "acknowledgments",
                BookRole::Index => "index",
                BookRole::BackCover => "backmatter",
                _ => "chapter",
            };
            let _ = write!(w.out, "<section epub:type=\"{epub_type}\">\n<h1>");
            esc(&title, &mut w.out);
            w.out.push_str("</h1>\n");
            w.blocks(&part.blocks);
            if part.role == BookRole::Index {
                index_list(book, &mut w.out);
            }
            w.flush_notes();
            w.out.push_str("</section>\n");
            let level = if matches!(part.role, BookRole::BackCover) {
                None
            } else {
                Some(part.depth)
            };
            (
                level,
                (part.role == BookRole::Chapter && part.depth == 0).then_some("bodymatter"),
            )
        }
    };
    // Notes d'une partie liminaire (dédicace…) : en fin de sa page aussi.
    w.flush_notes();
    Rendered {
        xhtml: page(lang, &title, &w.out),
        file,
        title,
        toc_level,
        landmark,
    }
}

/// Index (L1.7) : entrées groupées par lettre, chaque occurrence en lien vers sa partie (une
/// partie n'est citée qu'une fois par entrée ; une liseuse n'a pas de numéros de page).
fn index_list(book: &Book, out: &mut String) {
    let links = |refs: &[IndexRef], out: &mut String| {
        let mut seen = Vec::new();
        for r in refs {
            if seen.contains(&r.part) {
                continue;
            }
            out.push_str(if seen.is_empty() { " " } else { ", " });
            seen.push(r.part);
            let title = book.parts.get(r.part).map_or("", |p| p.title.as_str());
            let _ = write!(
                out,
                "<a href=\"part-{:03}.xhtml#idx-{}\">{}</a>",
                r.part + 1,
                r.id,
                escaped(if title.trim().is_empty() { "→" } else { title })
            );
        }
    };
    let mut group: Option<&str> = None;
    for entry in &book.index {
        if group != Some(entry.group.as_str()) {
            if group.is_some() {
                out.push_str("</ul>\n");
            }
            group = Some(&entry.group);
            let _ = write!(
                out,
                "<h2 class=\"index-group\">{}</h2>\n<ul class=\"index\">\n",
                escaped(&entry.group)
            );
        }
        out.push_str("<li>");
        esc(&entry.term, out);
        links(&entry.refs, out);
        if !entry.subs.is_empty() {
            out.push_str("\n<ul>\n");
            for sub in &entry.subs {
                out.push_str("<li>");
                esc(&sub.term, out);
                links(&sub.refs, out);
                out.push_str("</li>\n");
            }
            out.push_str("</ul>\n");
        }
        out.push_str("</li>\n");
    }
    if group.is_some() {
        out.push_str("</ul>\n");
    }
}

/// Liste imbriquée des parties (table des matières) : `href` relatif au fichier qui la contient.
fn toc_list(parts: &[Rendered], prefix: &str) -> String {
    let mut out = String::from("<ol>\n");
    // Profondeurs des entrées ouvertes : une entrée plus profonde que la précédente s'imbrique
    // dessous, même si un niveau manque (chapitre sans partie au-dessus, intertitre isolé).
    let mut open: Vec<u32> = Vec::new();
    for part in parts.iter() {
        let Some(depth) = part.toc_level else { continue };
        match open.last() {
            None => {}
            Some(&top) if depth > top => out.push_str("\n<ol>\n"),
            Some(_) => {
                out.push_str("</li>\n");
                open.pop();
                while open.last().is_some_and(|&t| t >= depth) {
                    out.push_str("</ol>\n</li>\n");
                    open.pop();
                }
            }
        }
        open.push(depth);
        let _ = write!(
            out,
            "<li><a href=\"{prefix}{}\">{}</a>",
            escaped(&part.file),
            escaped(&part.title)
        );
    }
    if !open.is_empty() {
        out.push_str("</li>\n");
        for _ in 1..open.len() {
            out.push_str("</ol>\n</li>\n");
        }
    }
    out.push_str("</ol>\n");
    out
}

/// Construit l'EPUB du livre. `id` : identifiant stable (celui de la page du livre) ;
/// `modified` : date des métadonnées.
pub fn epub(book: &Book, assets: Assets, id: &str, modified: DateTime<Utc>) -> Result<Vec<u8>> {
    let lang = &book.language;
    let mut notes = Notes {
        per_chapter: book.layout.notes_per_chapter,
        next: 0,
        pending: Vec::new(),
    };
    // Image de couverture : la première image de la partie « couverture ».
    let cover_image = book.parts.iter().find(|p| p.role == BookRole::Cover).and_then(|p| {
        p.blocks.iter().find_map(|b| match b {
            Block::Image { path: Some(path), .. } => Some(image_href(path)),
            _ => None,
        })
    });
    let mut rendered: Vec<Rendered> = book
        .parts
        .iter()
        .enumerate()
        .map(|(i, part)| {
            render_part(
                book,
                part,
                format!("text/part-{:03}.xhtml", i + 1),
                &mut notes,
                cover_image.as_deref(),
            )
        })
        .collect();
    // Sans partie : une page de titre, pour que le livre s'ouvre.
    if rendered.is_empty() {
        let mut body = String::from("<section class=\"title-page\"><h1>");
        esc(&book.title, &mut body);
        body.push_str("</h1></section>\n");
        rendered.push(Rendered {
            file: "text/part-001.xhtml".into(),
            title: book.title.clone(),
            toc_level: Some(0),
            xhtml: page(lang, &book.title, &body),
            landmark: None,
        });
    }
    // Table des matières dans le fil du livre (liens relatifs au dossier `text`).
    let inline_toc = toc_list(&rendered, "../");
    for part in rendered.iter_mut() {
        part.xhtml = part.xhtml.replace("<!--TOC-->", &inline_toc.replace("../text/", ""));
    }
    if !rendered.iter().any(|p| p.toc_level.is_some()) {
        rendered[0].toc_level = Some(0);
    }

    // nav.xhtml : table des matières et repères.
    let mut nav = format!(
        "<nav epub:type=\"toc\" id=\"toc\">\n<h1>{}</h1>\n{}</nav>\n",
        escaped(&book.labels.contents),
        toc_list(&rendered, "")
    );
    let landmarks: Vec<&Rendered> = rendered.iter().filter(|p| p.landmark.is_some()).collect();
    if !landmarks.is_empty() {
        nav.push_str("<nav epub:type=\"landmarks\" hidden=\"hidden\">\n<ol>\n");
        let mut seen = Vec::new();
        for p in landmarks {
            let kind = p.landmark.unwrap_or_default();
            if seen.contains(&kind) {
                continue;
            }
            seen.push(kind);
            let _ = writeln!(
                nav,
                "<li><a epub:type=\"{kind}\" href=\"{}\">{}</a></li>",
                escaped(&p.file),
                escaped(&p.title)
            );
        }
        nav.push_str("</ol>\n</nav>\n");
    }
    let nav_xhtml = page(lang, &book.labels.contents, &nav).replace("href=\"../style.css\"", "href=\"style.css\"");

    // toc.ncx pour les anciennes liseuses (EPUB 2).
    let uid = identifier(book, id);
    let mut ncx = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<ncx xmlns=\"http://www.daisy.org/z3986/2005/ncx/\" version=\"2005-1\" xml:lang=\"{lang}\">\n<head><meta name=\"dtb:uid\" content=\"{}\"/></head>\n<docTitle><text>{}</text></docTitle>\n<navMap>\n",
        escaped(&uid),
        escaped(&book.title)
    );
    for (order, p) in rendered.iter().filter(|p| p.toc_level.is_some()).enumerate() {
        let _ = writeln!(
            ncx,
            "<navPoint id=\"nav-{n}\" playOrder=\"{n}\"><navLabel><text>{}</text></navLabel><content src=\"{}\"/></navPoint>",
            escaped(&p.title),
            escaped(&p.file),
            n = order + 1
        );
    }
    ncx.push_str("</navMap>\n</ncx>\n");

    // content.opf : métadonnées, manifeste, ordre de lecture.
    let mut opf = String::new();
    let _ = write!(
        opf,
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<package xmlns=\"http://www.idpf.org/2007/opf\" version=\"3.0\" unique-identifier=\"book-id\" xml:lang=\"{lang}\">\n<metadata xmlns:dc=\"http://purl.org/dc/elements/1.1/\">\n<dc:identifier id=\"book-id\">{}</dc:identifier>\n<dc:title>{}</dc:title>\n<dc:language>{lang}</dc:language>\n<meta property=\"dcterms:modified\">{}</meta>\n",
        escaped(&uid),
        escaped(&book.title),
        modified.format("%Y-%m-%dT%H:%M:%SZ")
    );
    if let Some(author) = &book.author {
        let _ = writeln!(opf, "<dc:creator>{}</dc:creator>", escaped(author));
    }
    if let Some(publisher) = &book.publisher {
        let _ = writeln!(opf, "<dc:publisher>{}</dc:publisher>", escaped(publisher));
    }
    if let Some(subtitle) = &book.subtitle {
        let _ = writeln!(opf, "<dc:description>{}</dc:description>", escaped(subtitle));
    }
    opf.push_str("</metadata>\n<manifest>\n<item id=\"nav\" href=\"nav.xhtml\" media-type=\"application/xhtml+xml\" properties=\"nav\"/>\n<item id=\"ncx\" href=\"toc.ncx\" media-type=\"application/x-dtbncx+xml\"/>\n<item id=\"css\" href=\"style.css\" media-type=\"text/css\"/>\n");
    for (i, p) in rendered.iter().enumerate() {
        let svg = if p.xhtml.contains(".svg\"") {
            " properties=\"svg\""
        } else {
            ""
        };
        let _ = writeln!(
            opf,
            "<item id=\"part-{}\" href=\"{}\" media-type=\"application/xhtml+xml\"{svg}/>",
            i + 1,
            escaped(&p.file)
        );
    }
    for (i, (path, _)) in assets.files.iter().enumerate() {
        let href = image_href(path);
        let cover = if cover_image.as_deref() == Some(href.as_str()) {
            " properties=\"cover-image\""
        } else {
            ""
        };
        let _ = writeln!(
            opf,
            "<item id=\"img-{}\" href=\"{}\" media-type=\"{}\"{cover}/>",
            i + 1,
            escaped(&href),
            media_type(path)
        );
    }
    opf.push_str("</manifest>\n<spine toc=\"ncx\">\n");
    for i in 0..rendered.len() {
        let _ = writeln!(opf, "<itemref idref=\"part-{}\"/>", i + 1);
    }
    opf.push_str("</spine>\n</package>\n");

    // Archive : `mimetype` en premier, sans compression (règle EPUB).
    let zipped = || -> std::io::Result<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        zip.start_file("mimetype", stored)?;
        zip.write_all(b"application/epub+zip")?;
        zip.start_file("META-INF/container.xml", deflated)?;
        zip.write_all(b"<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<container version=\"1.0\" xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\">\n<rootfiles><rootfile full-path=\"OEBPS/content.opf\" media-type=\"application/oebps-package+xml\"/></rootfiles>\n</container>\n")?;
        for (name, data) in [
            ("OEBPS/content.opf", opf.as_bytes()),
            ("OEBPS/nav.xhtml", nav_xhtml.as_bytes()),
            ("OEBPS/toc.ncx", ncx.as_bytes()),
            ("OEBPS/style.css", CSS.as_bytes()),
        ] {
            zip.start_file(name, deflated)?;
            zip.write_all(data)?;
        }
        for p in &rendered {
            zip.start_file(format!("OEBPS/{}", p.file), deflated)?;
            zip.write_all(p.xhtml.as_bytes())?;
        }
        for (path, data) in &assets.files {
            // Images déjà compressées : rangées telles quelles.
            zip.start_file(format!("OEBPS/{}", image_href(path)), stored)?;
            zip.write_all(data)?;
        }
        Ok(zip.finish()?.into_inner())
    };
    zipped().map_err(|e| BookError::Compose(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assemble::layout;
    use crate::model::Labels;
    use inkoi_core::book::BookContent;
    use std::io::Read;

    fn part(role: BookRole, title: &str, depth: u32, blocks: Vec<Block>) -> Part {
        Part {
            id: title.into(),
            role,
            title: title.into(),
            depth,
            blocks,
        }
    }

    fn note(text: &str, note: &str) -> Block {
        Block::Paragraph {
            inlines: vec![
                Inline::text(text),
                Inline::Note {
                    inlines: vec![Inline::text(note)],
                },
            ],
            align: None,
            indent: 0,
        }
    }

    pub(crate) fn sample() -> (Book, Assets) {
        let mut assets = Assets::default();
        let png = base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD,
            [0x89, b'P', b'N', b'G', 13, 10, 26, 10],
        );
        let cover = assets.add_data_url(&format!("data:image/png;base64,{png}"));
        let book = Book {
            title: "Le Phare & la <brume>".into(),
            subtitle: Some("Roman".into()),
            author: Some("Camille Martin".into()),
            publisher: Some("Éditions du Phare".into()),
            isbn: Some("978-2-07-036822-8".into()),
            language: "fr".into(),
            layout: layout(&BookContent::default()),
            labels: Labels {
                contents: "Table des matières".into(),
            },
            index: Vec::new(),
            parts: vec![
                part(
                    BookRole::Cover,
                    "Couverture",
                    0,
                    vec![Block::Image {
                        path: cover,
                        width: 1.0,
                        caption: vec![],
                        alt: String::new(),
                        max_height: None,
                    }],
                ),
                part(BookRole::TitlePage, "Titre", 0, vec![]),
                part(BookRole::Toc, "Sommaire", 0, vec![]),
                part(BookRole::Part, "Première partie", 0, vec![]),
                part(
                    BookRole::Chapter,
                    "Chapitre 1",
                    1,
                    vec![
                        note("Il était une fois", "Première note."),
                        note("Et puis", "Seconde note <b>."),
                        Block::Heading {
                            level: 1,
                            inlines: vec![Inline::text("Intertitre")],
                            align: None,
                        },
                        Block::List {
                            ordered: true,
                            start: Some(3),
                            items: vec![vec![Block::paragraph("trois")]],
                        },
                        Block::Table {
                            header: true,
                            rows: vec![vec![vec![Block::paragraph("A")]], vec![vec![Block::paragraph("1")]]],
                        },
                    ],
                ),
                part(BookRole::Chapter, "Chapitre 2", 1, vec![note("Encore", "Une autre.")]),
                part(BookRole::Appendix, "Annexe", 0, vec![Block::paragraph("Fin.")]),
            ],
        };
        (book, assets)
    }

    fn entries(bytes: &[u8]) -> Vec<(String, String)> {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        (0..zip.len())
            .map(|i| {
                let mut f = zip.by_index(i).unwrap();
                let mut data = Vec::new();
                f.read_to_end(&mut data).unwrap();
                (
                    f.name().unwrap().into_owned(),
                    String::from_utf8_lossy(&data).into_owned(),
                )
            })
            .collect()
    }

    #[test]
    fn the_archive_is_a_well_formed_epub() {
        let (book, assets) = sample();
        let bytes = epub(&book, assets, "8f1c2a3b-0000-4000-8000-000000000001", Utc::now()).unwrap();
        let files = entries(&bytes);
        // `mimetype` en premier, sans compression.
        assert_eq!(files[0], ("mimetype".to_owned(), "application/epub+zip".to_owned()));
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
        assert_eq!(zip.by_index(0).unwrap().compression(), CompressionMethod::Stored);
        // Tous les fichiers XML se relisent.
        for (name, text) in &files {
            if name.ends_with(".xhtml") || name.ends_with(".opf") || name.ends_with(".ncx") || name.ends_with(".xml") {
                let options = roxmltree::ParsingOptions {
                    allow_dtd: true,
                    ..Default::default()
                };
                roxmltree::Document::parse_with_options(text, options)
                    .unwrap_or_else(|e| panic!("{name} : {e}\n{text}"));
            }
        }
        let get = |name: &str| files.iter().find(|(n, _)| n == name).map(|(_, t)| t.clone()).unwrap();
        let opf = get("OEBPS/content.opf");
        assert!(opf.contains("<dc:identifier id=\"book-id\">urn:isbn:9782070368228</dc:identifier>"));
        assert!(opf.contains("<dc:title>Le Phare &amp; la &lt;brume&gt;</dc:title>"));
        assert!(opf.contains("properties=\"cover-image\""));
        assert_eq!(opf.matches("<itemref").count(), 7);
        let nav = get("OEBPS/nav.xhtml");
        assert!(nav.contains("epub:type=\"toc\""));
        // Les chapitres sont imbriqués sous leur partie.
        assert!(nav.contains("Première partie</a>\n<ol>\n<li><a href=\"text/part-005.xhtml\">Chapitre 1</a>"));
        // Notes : appel, note en fin de chapitre, lien retour ; numérotation reprise à chaque chapitre.
        let ch1 = get("OEBPS/text/part-005.xhtml");
        assert!(ch1.contains("<a epub:type=\"noteref\" href=\"#note-2\" id=\"ref-2\" class=\"noteref\">2</a>"));
        assert!(ch1.contains("<aside epub:type=\"footnote\" id=\"note-1\"><p><a href=\"#ref-1\""));
        assert!(ch1.contains("Seconde note &lt;b&gt;."));
        assert!(ch1.contains("<ol start=\"3\">"));
        assert!(ch1.contains("<th>"));
        let ch2 = get("OEBPS/text/part-006.xhtml");
        assert!(ch2.contains("id=\"note-1\""));
        // Table des matières dans le fil du livre.
        assert!(get("OEBPS/text/part-003.xhtml").contains("<a href=\"part-005.xhtml\">Chapitre 1</a>"));
        assert!(files.iter().any(|(n, _)| n == "OEBPS/images/0.png"));
    }

    #[test]
    fn code_has_its_title_and_its_caption() {
        let written = |title: &str, caption: &str| {
            let (mut book, _) = sample();
            book.parts = vec![part(
                BookRole::Chapter,
                "Code",
                0,
                vec![Block::Code {
                    text: "a < b".into(),
                    title: title.into(),
                    caption: caption.into(),
                }],
            )];
            let bytes = epub(&book, Assets::default(), "x", chrono::Utc::now()).unwrap();
            let (_, page) = entries(&bytes).into_iter().find(|(n, _)| n.contains("/text/")).unwrap();
            page
        };
        let pre = "<pre><code>a &lt; b</code></pre>";
        let title = "<p class=\"code-title\">a&amp;b.rs</p>";
        let caption = "<figcaption>a &lt; b &amp; c</figcaption>";
        for (own, below, inside) in [
            ("a&b.rs", "a < b & c", format!("{title}{pre}{caption}")),
            ("a&b.rs", "", format!("{title}{pre}")),
            ("", "a < b & c", format!("{pre}{caption}")),
        ] {
            let page = written(own, below);
            assert!(
                page.contains(&format!("<figure class=\"code\">{inside}</figure>")),
                "{page}"
            );
        }
        let plain = written("", "");
        assert!(plain.contains(pre) && !plain.contains("<figure"));
    }

    #[test]
    fn the_index_links_each_marked_term_to_its_chapters() {
        let (mut book, assets) = sample();
        let mark = |entry: &str| Block::Paragraph {
            inlines: vec![
                Inline::IndexMark {
                    id: 0,
                    entry: entry.into(),
                    sub: None,
                },
                Inline::text(entry),
            ],
            align: None,
            indent: 0,
        };
        book.parts[4].blocks.push(mark("phare"));
        book.parts[5].blocks.push(mark("Phare"));
        book.parts[6].blocks.push(mark("phare"));
        book.parts.push(part(BookRole::Index, "Index", 0, vec![]));
        book.index = crate::index::build(&mut book.parts, "fr");
        let bytes = epub(&book, assets, "livre", Utc::now()).unwrap();
        let files = entries(&bytes);
        let get = |name: &str| files.iter().find(|(n, _)| n == name).map(|(_, t)| t.clone()).unwrap();
        assert!(get("OEBPS/text/part-005.xhtml").contains("<span id=\"idx-1\"></span>phare"));
        let index = get("OEBPS/text/part-008.xhtml");
        assert!(index.contains("<h2 class=\"index-group\">P</h2>"));
        assert!(index.contains(
            "<li>phare <a href=\"part-005.xhtml#idx-1\">Chapitre 1</a>, <a href=\"part-006.xhtml#idx-2\">Chapitre 2</a>, <a href=\"part-007.xhtml#idx-3\">Annexe</a></li>"
        ));
        roxmltree::Document::parse_with_options(
            &index,
            roxmltree::ParsingOptions {
                allow_dtd: true,
                ..Default::default()
            },
        )
        .unwrap();
    }

    #[test]
    fn notes_run_through_the_book_when_asked_and_an_empty_book_still_opens() {
        let (mut book, assets) = sample();
        book.layout.notes_per_chapter = false;
        book.isbn = None;
        let bytes = epub(&book, assets, "livre-1", Utc::now()).unwrap();
        let files = entries(&bytes);
        // Sans la partie au-dessus, les chapitres restent au premier niveau.
        let nav = &files.iter().find(|(n, _)| n == "OEBPS/nav.xhtml").unwrap().1;
        assert_eq!(nav.matches("<ol>").count(), nav.matches("</ol>").count());
        let ch2 = &files.iter().find(|(n, _)| n == "OEBPS/text/part-006.xhtml").unwrap().1;
        assert!(ch2.contains("id=\"note-3\""));
        let opf = &files.iter().find(|(n, _)| n == "OEBPS/content.opf").unwrap().1;
        assert!(opf.contains("urn:inkoi:livre-1"));

        let mut orphans = book.clone();
        orphans.parts.retain(|p| p.role != BookRole::Part);
        let bytes = epub(&orphans, Assets::default(), "x", Utc::now()).unwrap();
        let nav = entries(&bytes)
            .into_iter()
            .find(|(n, _)| n == "OEBPS/nav.xhtml")
            .unwrap()
            .1;
        // Une liste pour la table des matières, une pour les repères : aucune imbrication.
        assert_eq!(nav.matches("<ol>").count(), 2);
        roxmltree::Document::parse_with_options(
            &nav,
            roxmltree::ParsingOptions {
                allow_dtd: true,
                ..Default::default()
            },
        )
        .unwrap();

        book.parts.clear();
        let bytes = epub(&book, Assets::default(), "vide", Utc::now()).unwrap();
        assert!(entries(&bytes).iter().any(|(n, _)| n == "OEBPS/text/part-001.xhtml"));
    }
}
