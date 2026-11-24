//! Assemblage d'un livre depuis la base : plan (`book_outline`, ordre de l'arbre, rôles), puis
//! contenu de chaque partie converti en blocs. Lecture seule, partie par partie, avec avancement
//! et annulation entre deux parties.

use inkoi_core::book::{BookContent, BookRole, NoteNumbering};
use inkoi_core::content::PageContent;
use inkoi_core::model::PageKind;
use inkoi_core::SqliteStore;

use crate::convert::{self, Assets};
use crate::model::{Book, Labels, Layout, LayoutStyle, Part};
use crate::{BookError, Result};

/// Familles intégrées à l'export (`fonts/`, licence OFL) : le livre a la même allure partout.
pub const EMBEDDED_FAMILIES: [&str; 3] = ["Literata", "Fraunces", "Inter"];

/// Familles d'une pile de polices de l'application (`FONT_STACKS`), dans l'ordre de préférence.
/// Les piles du texte courant prennent une police intégrée ; les autres cherchent d'abord les
/// polices du système, puis se replient sur une police intégrée.
pub fn families(stack: &str) -> Vec<String> {
    let list: &[&str] = match stack {
        "serif" | "literata" => &["Literata"],
        "fraunces" => &["Fraunces", "Literata"],
        "inter" | "system" | "humanist" | "geometric" => &["Inter"],
        "slab" => &["Rockwell", "Roboto Slab", "DejaVu Serif", "Fraunces"],
        "mono" => MONO,
        "caveat" => &["Caveat", "Segoe Print", "Bradley Hand", "Literata"],
        "kalam" => &["Kalam", "Segoe Print", "Bradley Hand", "Literata"],
        "patrickHand" => &["Patrick Hand", "Segoe Print", "Bradley Hand", "Literata"],
        _ => &["Literata"],
    };
    list.iter().map(|s| (*s).to_owned()).collect()
}

/// Polices à chasse fixe du code, par système, puis une police intégrée.
const MONO: &[&str] = &[
    "Cascadia Code",
    "Consolas",
    "Menlo",
    "SF Mono",
    "DejaVu Sans Mono",
    "Liberation Mono",
    "Source Code Pro",
    "Inter",
];

/// Taille de page d'un format, en millimètres.
pub fn page_size(content: &BookContent) -> (f64, f64) {
    let format = content.format.as_ref();
    match format.map(|f| f.preset.as_str()) {
        Some("6x9") => (152.4, 228.6),
        Some("a4") => (210.0, 297.0),
        Some("custom") => {
            let f = format.expect("format présent");
            (f.width.unwrap_or(148.0), f.height.unwrap_or(210.0))
        }
        _ => (148.0, 210.0),
    }
}

/// Mise en page effective du livre, en unités du gabarit.
pub fn layout(content: &BookContent) -> Layout {
    let eff = content.effective();
    let (width, height) = page_size(&eff);
    let margins = eff.margins.expect("valeur par défaut");
    let fonts = eff.fonts.expect("valeur par défaut");
    Layout {
        width,
        height,
        inner: margins.inner,
        outer: margins.outer,
        top: margins.top,
        bottom: margins.bottom,
        body_fonts: families(&fonts.body),
        heading_fonts: families(&fonts.headings),
        mono_fonts: families("mono"),
        size: fonts.size,
        line_height: fonts.line_height,
        notes_per_chapter: eff.note_numbering != Some(NoteNumbering::Book),
        chapters_on_recto: eff.chapters_on_recto.unwrap_or(true),
        running_heads: eff.running_heads.unwrap_or(true),
        page_numbers: eff.page_numbers.unwrap_or(true),
        style: LayoutStyle::Book,
        two_up: false,
    }
}

/// Langue du livre réduite à son code principal (`fr-CA` → `fr`), sinon celle de l'interface.
fn language(content: &BookContent, fallback: &str) -> String {
    let tag = content
        .language
        .as_deref()
        .filter(|l| !l.trim().is_empty())
        .unwrap_or(fallback);
    let primary: String = tag
        .split(['-', '_'])
        .next()
        .unwrap_or_default()
        .chars()
        .filter(char::is_ascii_alphabetic)
        .take(3)
        .collect::<String>()
        .to_ascii_lowercase();
    if primary.len() >= 2 {
        primary
    } else {
        "fr".into()
    }
}

/// Options d'assemblage venues de l'interface.
#[derive(Debug, Clone)]
pub struct AssembleOptions {
    /// Langue de l'interface, si le livre n'en déclare pas.
    pub fallback_language: String,
    pub labels: Labels,
}

/// Avancement de l'assemblage : parties lues sur le total.
pub type Progress<'a> = &'a dyn Fn(usize, usize);

/// Construit le livre `book_id`. `cancelled` est consulté entre deux parties.
pub fn assemble(
    store: &SqliteStore,
    book_id: &str,
    options: &AssembleOptions,
    progress: Progress<'_>,
    cancelled: &dyn Fn() -> bool,
) -> Result<(Book, Assets)> {
    let page = store.get_page(book_id)?;
    if page.kind != PageKind::Book {
        return Err(BookError::NotABook(book_id.to_owned()));
    }
    let content = match PageContent::read(&page.kind, page.schema, &page.content) {
        Ok(PageContent::Book(book)) => *book,
        _ => BookContent::default(),
    };
    let outline = store.book_outline(book_id)?;
    let total = outline.parts.len();
    let mut assets = Assets::default();
    let mut parts = Vec::with_capacity(total);
    for (done, part) in outline.parts.iter().enumerate() {
        if cancelled() {
            return Err(BookError::Cancelled);
        }
        progress(done, total);
        // Une page illisible (quarantaine) ou scellée (journal verrouillé) n'entre pas dans le
        // livre : on garde son titre, jamais son contenu.
        let blocks = match store.get_page(&part.id) {
            Ok(p) if p.kind == PageKind::Document => convert::document(&p.content, &mut assets),
            _ => Vec::new(),
        };
        parts.push(Part {
            id: part.id.clone(),
            role: part.role,
            title: part.title.clone(),
            depth: part.depth,
            blocks,
        });
    }
    progress(total, total);
    let language = language(&content, &options.fallback_language);
    let index = crate::index::build(&mut parts, &language);
    let book = Book {
        title: page.title.clone(),
        subtitle: content.subtitle.clone().filter(|s| !s.trim().is_empty()),
        author: content.author.clone().filter(|s| !s.trim().is_empty()),
        publisher: content.publisher.clone().filter(|s| !s.trim().is_empty()),
        isbn: content.isbn.clone().filter(|s| !s.trim().is_empty()),
        language,
        layout: layout(&content),
        parts,
        index,
        labels: options.labels.clone(),
    };
    Ok((book, assets))
}

/// Une partie de texte du livre (ni couverture, ni pages générées).
pub fn is_text_role(role: BookRole) -> bool {
    !matches!(role, BookRole::Cover | BookRole::BackCover | BookRole::Toc)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Block, Inline};
    use inkoi_core::book::ROLE_KEY;
    use inkoi_core::model::{NewPage, PageMetaPatch, PagePatch};
    use serde_json::{json, Value};

    pub(crate) fn page(
        store: &SqliteStore,
        kind: PageKind,
        parent: Option<&str>,
        title: &str,
        content: Value,
    ) -> String {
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

    pub(crate) fn role(store: &SqliteStore, id: &str, role: &str) {
        store
            .update_page_meta(
                id,
                PageMetaPatch {
                    appearance: Some(Some(json!({ ROLE_KEY: role }))),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    pub(crate) fn doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": text },
            { "type": "footnote", "attrs": { "content": [{ "type": "text", "text": "note" }] } }
        ]}]})
    }

    pub(crate) fn options() -> AssembleOptions {
        AssembleOptions {
            fallback_language: "en".into(),
            labels: Labels {
                contents: "Contents".into(),
            },
        }
    }

    #[test]
    fn book_follows_the_tree_with_layout_and_roles() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(
            &store,
            PageKind::Book,
            None,
            "Le Phare",
            json!({ "author": "Ana", "language": "fr-CA", "format": { "preset": "6x9" },
                    "fonts": { "body": "inter", "headings": "fraunces", "size": 10.5, "lineHeight": 1.3 },
                    "noteNumbering": "book" }),
        );
        let cover = page(&store, PageKind::Document, Some(&book), "Couverture", doc(""));
        role(&store, &cover, "cover");
        let ch = page(&store, PageKind::Document, Some(&book), "Chapitre 1", doc("Il était"));
        page(&store, PageKind::Database, Some(&book), "Personnages", json!({}));
        let seen = std::cell::RefCell::new(Vec::new());
        let (book, _) = assemble(
            &store,
            &book,
            &options(),
            &|d, t| seen.borrow_mut().push((d, t)),
            &|| false,
        )
        .unwrap();
        assert_eq!(book.title, "Le Phare");
        assert_eq!(book.author.as_deref(), Some("Ana"));
        assert_eq!(book.language, "fr");
        assert_eq!((book.layout.width, book.layout.height), (152.4, 228.6));
        assert_eq!(book.layout.body_fonts, ["Inter"]);
        assert_eq!(book.layout.heading_fonts, ["Fraunces", "Literata"]);
        assert!(!book.layout.notes_per_chapter);
        let roles: Vec<_> = book.parts.iter().map(|p| (p.title.as_str(), p.role)).collect();
        assert_eq!(
            roles,
            [
                ("Couverture", BookRole::Cover),
                ("Chapitre 1", BookRole::Chapter),
                ("Personnages", BookRole::Chapter)
            ]
        );
        assert_eq!(book.parts[1].id, ch);
        let Block::Paragraph { inlines, .. } = &book.parts[1].blocks[0] else {
            panic!()
        };
        assert_eq!(inlines[0], Inline::text("Il était"));
        assert!(matches!(inlines[1], Inline::Note { .. }));
        // Une base n'a pas de texte de livre : son titre seul.
        assert!(book.parts[2].blocks.is_empty());
        assert_eq!(seen.borrow().last(), Some(&(3, 3)));
    }

    #[test]
    fn cancelling_stops_between_parts_and_other_pages_are_refused() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(&store, PageKind::Book, None, "Livre", json!({}));
        page(&store, PageKind::Document, Some(&book), "Un", doc("a"));
        assert!(matches!(
            assemble(&store, &book, &options(), &|_, _| {}, &|| true),
            Err(BookError::Cancelled)
        ));
        let other = page(&store, PageKind::Document, None, "Note", doc("a"));
        assert!(matches!(
            assemble(&store, &other, &options(), &|_, _| {}, &|| false),
            Err(BookError::NotABook(_))
        ));
        // Langue absente : celle de l'interface ; défauts du cœur.
        let (b, _) = assemble(&store, &book, &options(), &|_, _| {}, &|| false).unwrap();
        assert_eq!(b.language, "en");
        assert_eq!((b.layout.width, b.layout.height, b.layout.size), (148.0, 210.0, 11.0));
        assert_eq!(b.layout.body_fonts, ["Literata"]);
    }
}
