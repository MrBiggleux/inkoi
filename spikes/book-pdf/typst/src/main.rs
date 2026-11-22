//! Spike L1.4 : composition du livre de référence avec Typst, en bibliothèque (sans la CLI).
//!
//! Le modèle neutre (`out/book.json`) devient une source Typst, compilée puis exportée en PDF.
//! Mesures : durée de chaque étape, nombre de pages, poids du PDF, pic de mémoire.
//! Usage : `cargo run --release -- ../out/book.json ../out/fonts ../out/typst.pdf`

use serde::Deserialize;
use std::{fmt::Write as _, path::Path, time::Instant};
use typst::{
    diag::{FileError, FileResult},
    foundations::{Bytes, Datetime, Duration},
    syntax::{FileId, Source},
    text::{Font, FontBook},
    utils::LazyHash,
    Library, LibraryExt, World,
};
use typst_layout::PagedDocument;

#[derive(Deserialize)]
struct Book {
    title: String,
    subtitle: String,
    author: String,
    lang: String,
    layout: Layout,
    parts: Vec<Part>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Layout {
    format: Size,
    margins: Margins,
    fonts: Fonts,
    note_numbering: String,
    chapters_on_recto: bool,
    running_heads: bool,
    page_numbers: bool,
}
#[derive(Deserialize)]
struct Size {
    width: f64,
    height: f64,
}
#[derive(Deserialize)]
struct Margins {
    inner: f64,
    outer: f64,
    top: f64,
    bottom: f64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fonts {
    body: String,
    headings: String,
    size: f64,
    line_height: f64,
}
#[derive(Deserialize)]
struct Part {
    role: String,
    title: String,
    blocks: Vec<Block>,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Block {
    Paragraph { inlines: Vec<Inline> },
    Heading { level: u8, text: String },
}
#[derive(Deserialize)]
#[serde(untagged)]
enum Inline {
    Note {
        note: Vec<Inline>,
    },
    Text {
        text: String,
        #[serde(default)]
        italic: bool,
        #[serde(default)]
        bold: bool,
    },
}

/// Échappe un texte pour le mode balisage de Typst : toute ponctuation ASCII est précédée d'une
/// barre oblique inverse (Typst accepte `\` devant n'importe quel caractère).
fn escape(text: &str, out: &mut String) {
    for c in text.chars() {
        if c.is_ascii_punctuation() {
            out.push('\\');
        }
        out.push(c);
    }
}

/// Chaîne Typst entre guillemets (mode code).
fn quoted(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

fn inlines(list: &[Inline], out: &mut String) {
    for inline in list {
        match inline {
            Inline::Text { text, italic, bold } => {
                if *italic {
                    out.push_str("#emph[");
                }
                if *bold {
                    out.push_str("#strong[");
                }
                escape(text.trim_end(), out);
                if *bold {
                    out.push(']');
                }
                if *italic {
                    out.push(']');
                }
                if text.ends_with(' ') {
                    out.push(' ');
                }
            }
            Inline::Note { note } => {
                // L'appel colle au mot qui précède.
                while out.ends_with(' ') {
                    out.pop();
                }
                out.push_str("#footnote[");
                inlines(note, out);
                out.push_str("] ");
            }
        }
    }
}

/// Source Typst du livre : réglages de page, styles, puis les parties dans l'ordre.
fn typst_source(book: &Book) -> String {
    let l = &book.layout;
    let mut s = String::with_capacity(1 << 20);
    let _ = write!(
        s,
        r#"#set document(title: {title}, author: {author})
#set text(font: {body}, size: {size}pt, lang: {lang}, hyphenate: true)
#set par(justify: true, leading: {leading}em, spacing: {leading}em, first-line-indent: (amount: 1.2em, all: false))
#show heading: set text(font: {headings}, hyphenate: false)
#show heading.where(level: 2): it => block(above: 1.6em, below: 0.9em, text(size: 1.1em, weight: "bold", it.body))
#set footnote.entry(separator: line(length: 30%, stroke: 0.4pt), gap: 0.4em, indent: 0em)
#show footnote.entry: set text(size: 0.82em)
#set page(
  width: {w}mm, height: {h}mm,
  margin: (inside: {mi}mm, outside: {mo}mm, top: {mt}mm, bottom: {mb}mm),
  header: context {{
    if not {running} {{ return }}
    let here-page = here().page()
    // Pas d'en-tête sur la première page d'un chapitre ni hors des chapitres.
    let starts = query(heading.where(level: 1)).filter(h => h.location().page() == here-page)
    if starts.len() > 0 {{ return }}
    let before = query(heading.where(level: 1).before(here()))
    if before.len() == 0 {{ return }}
    set text(size: 0.8em, style: "italic")
    if calc.even(here-page) {{ align(left, {title}) }} else {{ align(right, before.last().body) }}
  }},
  footer: context {{
    if not {numbers} {{ return }}
    let starts = query(heading.where(level: 1)).filter(h => h.location().page() == here().page())
    if counter(page).get().first() > 0 {{ align(center, text(size: 0.85em, counter(page).display())) }}
  }},
)
#show heading.where(level: 1): it => {{
  pagebreak(weak: true, to: {recto})
  {reset}
  v(25%)
  align(center, text(size: 1.6em, weight: "bold", it.body))
  v(2.5em)
}}
"#,
        title = quoted(&book.title),
        author = quoted(&book.author),
        body = quoted(&l.fonts.body),
        headings = quoted(&l.fonts.headings),
        size = l.fonts.size,
        lang = quoted(&book.lang),
        // Interligne Typst = espace entre deux lignes, en em : (hauteur de ligne - 1) environ,
        // plus l'écart propre de la police ; 1,4 donne un rendu proche du CSS.
        leading = ((l.fonts.line_height - 1.0) + 0.25).max(0.2),
        w = l.format.width,
        h = l.format.height,
        mi = l.margins.inner,
        mo = l.margins.outer,
        mt = l.margins.top,
        mb = l.margins.bottom,
        running = l.running_heads,
        numbers = l.page_numbers,
        recto = if l.chapters_on_recto { "\"odd\"" } else { "none" },
        reset = if l.note_numbering == "chapter" {
            "counter(footnote).update(0)"
        } else {
            ""
        },
    );
    for part in &book.parts {
        match part.role.as_str() {
            "cover" => {
                let _ = write!(
                    s,
                    "#page(header: none, footer: none, align(center + horizon)[#text(size: 2.4em, font: {}, weight: \"bold\", {})\n\n#v(1em)#text(size: 1.2em, {})])\n#counter(page).update(0)\n",
                    quoted(&l.fonts.headings),
                    quoted(&book.title),
                    quoted(&book.author)
                );
            }
            "titlePage" => {
                let _ = write!(
                    s,
                    "#page(header: none, footer: none, align(center)[#v(30%)#text(size: 1.3em, {})\n\n#v(2em)#text(size: 2em, font: {}, weight: \"bold\", {})\n\n#text(style: \"italic\", {})])\n",
                    quoted(&book.author),
                    quoted(&l.fonts.headings),
                    quoted(&book.title),
                    quoted(&book.subtitle)
                );
            }
            "toc" => {
                let _ = write!(
                    s,
                    "#page(header: none)[#text(size: 1.4em, font: {}, weight: \"bold\", {})\n#v(1em)\n#outline(title: none, depth: 1)]\n",
                    quoted(&l.fonts.headings),
                    quoted(&part.title)
                );
            }
            "backCover" => {
                s.push_str("#pagebreak(to: \"even\")\n#set page(header: none, footer: none)\n#align(horizon)[");
                for block in &part.blocks {
                    if let Block::Paragraph { inlines: list } = block {
                        inlines(list, &mut s);
                    }
                }
                s.push_str("]\n");
            }
            "dedication" => {
                s.push_str("#page(header: none, footer: none, align(right + horizon)[");
                for block in &part.blocks {
                    if let Block::Paragraph { inlines: list } = block {
                        inlines(list, &mut s);
                    }
                }
                s.push_str("])\n");
            }
            _ => {
                s.push_str("= ");
                escape(&part.title, &mut s);
                s.push_str("\n\n");
                for block in &part.blocks {
                    match block {
                        Block::Paragraph { inlines: list } => {
                            inlines(list, &mut s);
                            s.push_str("\n\n");
                        }
                        Block::Heading { level, text } => {
                            s.push_str(&"=".repeat(*level as usize));
                            s.push(' ');
                            escape(text, &mut s);
                            s.push_str("\n\n");
                        }
                    }
                }
            }
        }
    }
    s
}

/// Monde minimal : une source, des polices lues en mémoire, aucun fichier ni paquet.
struct BookWorld {
    library: LazyHash<Library>,
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    source: Source,
}

impl World for BookWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }
    fn main(&self) -> FileId {
        self.source.id()
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.source.id() {
            Ok(self.source.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }
    fn file(&self, _id: FileId) -> FileResult<Bytes> {
        Err(FileError::AccessDenied)
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.get(index).cloned()
    }
    fn today(&self, _offset: Option<Duration>) -> Option<Datetime> {
        Datetime::from_ymd(2026, 11, 22)
    }
}

/// Pic de mémoire résidente du processus (Linux), en Mo.
fn peak_mb() -> f64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| s.lines().find(|l| l.starts_with("VmHWM")).map(|l| l.to_string()))
        .and_then(|l| l.split_whitespace().nth(1).and_then(|n| n.parse::<f64>().ok()))
        .map(|kb| kb / 1024.0)
        .unwrap_or(0.0)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (json, fonts_dir, output) = (&args[1], &args[2], &args[3]);
    let t0 = Instant::now();
    let book: Book = serde_json::from_str(&std::fs::read_to_string(json).unwrap()).unwrap();
    let mut fonts = Vec::new();
    for entry in std::fs::read_dir(fonts_dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "ttf" || e == "otf") {
            fonts.extend(Font::iter(Bytes::new(std::fs::read(&path).unwrap())));
        }
    }
    let source_text = typst_source(&book);
    if std::env::var_os("SPIKE_DUMP").is_some() {
        std::fs::write(Path::new(output).with_extension("typ"), &source_text).unwrap();
    }
    let t_source = t0.elapsed();
    let world = BookWorld {
        library: LazyHash::new(Library::default()),
        book: LazyHash::new(FontBook::from_fonts(&fonts)),
        fonts,
        source: Source::detached(source_text),
    };
    let t1 = Instant::now();
    let warned = typst::compile::<PagedDocument>(&world);
    for w in &warned.warnings {
        eprintln!("avertissement : {}", w.message);
    }
    let document = match warned.output {
        Ok(d) => d,
        Err(errors) => {
            for e in errors {
                eprintln!("erreur : {} ({:?})", e.message, e.span);
            }
            std::process::exit(1);
        }
    };
    let t_compile = t1.elapsed();
    let t2 = Instant::now();
    let pdf = typst_pdf::pdf(&document, &typst_pdf::PdfOptions::default()).unwrap();
    let t_pdf = t2.elapsed();
    std::fs::write(output, &pdf).unwrap();
    println!(
        "typst : {} pages, source {:.0} ms, composition {:.0} ms, PDF {:.0} ms, total {:.0} ms, {:.1} Mo, pic mémoire {:.0} Mo",
        document.pages().len(),
        t_source.as_secs_f64() * 1000.0,
        t_compile.as_secs_f64() * 1000.0,
        t_pdf.as_secs_f64() * 1000.0,
        t0.elapsed().as_secs_f64() * 1000.0,
        pdf.len() as f64 / 1e6,
        peak_mb()
    );
}
