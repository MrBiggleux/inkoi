//! Composition du livre par Typst (spike L1.4) : le gabarit fixe `book.typ` lit le modèle en JSON.
//!
//! Le `World` n'expose que le gabarit, le livre (`/book.json`) et ses images (`/images/…`) :
//! aucun fichier du disque, aucun paquet, aucun accès réseau. Polices : celles d'Inkoi (`fonts/`,
//! intégrées au binaire) puis celles du système, recensées une fois par processus et lues à la
//! demande.

use std::collections::HashMap;
use std::sync::OnceLock;

use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime, Duration, Smart};
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_kit::fonts::FontStore;
use typst_layout::PagedDocument;

use crate::convert::Assets;
use crate::model::Book;
use crate::{BookError, Result};

/// Gabarit du livre, compilé avec le binaire.
const TEMPLATE: &str = include_str!("book.typ");

/// Polices d'Inkoi (OFL, `fonts/build.py`) : même rendu sur tous les systèmes.
const EMBEDDED: [&[u8]; 12] = [
    include_bytes!("../fonts/Literata-Regular.ttf"),
    include_bytes!("../fonts/Literata-Bold.ttf"),
    include_bytes!("../fonts/Literata-Italic.ttf"),
    include_bytes!("../fonts/Literata-BoldItalic.ttf"),
    include_bytes!("../fonts/Fraunces-Regular.ttf"),
    include_bytes!("../fonts/Fraunces-Bold.ttf"),
    include_bytes!("../fonts/Fraunces-Italic.ttf"),
    include_bytes!("../fonts/Fraunces-BoldItalic.ttf"),
    include_bytes!("../fonts/Inter-Regular.ttf"),
    include_bytes!("../fonts/Inter-Bold.ttf"),
    include_bytes!("../fonts/Inter-Italic.ttf"),
    include_bytes!("../fonts/Inter-BoldItalic.ttf"),
];

/// Polices du processus : intégrées d'abord (prioritaires à nom égal), puis système.
fn fonts() -> &'static FontStore {
    static FONTS: OnceLock<FontStore> = OnceLock::new();
    FONTS.get_or_init(|| {
        let mut store = FontStore::new();
        for data in EMBEDDED {
            store.extend(Font::iter(Bytes::new(data)).map(|font| {
                let info = font.info().clone();
                (font, info)
            }));
        }
        if std::env::var_os("INKOI_BOOK_NO_SYSTEM_FONTS").is_none() {
            store.extend(typst_kit::fonts::system());
        }
        store
    })
}

fn file_id(path: &str) -> FileId {
    RootedPath::new(
        VirtualRoot::Project,
        VirtualPath::new(path).expect("chemin virtuel valide"),
    )
    .intern()
}

struct BookWorld {
    library: LazyHash<Library>,
    fonts: &'static FontStore,
    main: Source,
    files: HashMap<FileId, Bytes>,
}

impl BookWorld {
    fn new(book: &Book, assets: Assets) -> Result<Self> {
        let json = serde_json::to_vec(book).map_err(|e| BookError::Compose(e.to_string()))?;
        let mut files = HashMap::new();
        files.insert(file_id("/book.json"), Bytes::new(json));
        for (path, data) in assets.files {
            files.insert(file_id(&path), Bytes::new(data));
        }
        Ok(BookWorld {
            library: LazyHash::new(Library::default()),
            fonts: fonts(),
            main: Source::new(file_id("/book.typ"), TEMPLATE.to_owned()),
            files,
        })
    }
}

impl World for BookWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        self.fonts.book()
    }
    fn main(&self) -> FileId {
        self.main.id()
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.main.id() {
            Ok(self.main.clone())
        } else {
            Err(FileError::AccessDenied)
        }
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files.get(&id).cloned().ok_or(FileError::AccessDenied)
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.font(index)
    }
    fn today(&self, _offset: Option<Duration>) -> Option<Datetime> {
        None
    }
}

/// Ce que l'on veut du livre composé.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Output {
    /// Le PDF complet.
    Pdf,
    /// Les `n` premières pages en SVG (aperçu de la fenêtre d'export).
    Preview(usize),
}

/// Livre composé.
#[derive(Debug, Default)]
pub struct Composed {
    pub pages: usize,
    pub pdf: Option<Vec<u8>>,
    pub previews: Vec<String>,
}

/// Compose le livre. Le texte de l'auteur ne peut pas faire échouer la composition (il n'est
/// jamais interprété) : une erreur ici est un défaut du gabarit, signalé tel quel.
pub fn compose(book: &Book, assets: Assets, output: Output, id: &str) -> Result<Composed> {
    let world = BookWorld::new(book, assets)?;
    let document = typst::compile::<PagedDocument>(&world).output.map_err(|errors| {
        BookError::Compose(
            errors
                .iter()
                .map(|e| e.message.to_string())
                .collect::<Vec<_>>()
                .join(" ; "),
        )
    })?;
    let mut composed = Composed {
        pages: document.pages().len(),
        ..Default::default()
    };
    match output {
        Output::Pdf => {
            let options = typst_pdf::PdfOptions {
                // Identifiant stable du document : le livre (seule son empreinte est écrite).
                ident: Smart::Custom(id.to_owned()),
                ..Default::default()
            };
            let pdf = typst_pdf::pdf(&document, &options).map_err(|errors| {
                BookError::Compose(
                    errors
                        .iter()
                        .map(|e| e.message.to_string())
                        .collect::<Vec<_>>()
                        .join(" ; "),
                )
            })?;
            composed.pdf = Some(pdf);
        }
        Output::Preview(n) => {
            let options = typst_svg::SvgOptions::default();
            composed.previews = document
                .pages()
                .iter()
                .take(n)
                .map(|page| typst_svg::svg(page, &options))
                .collect();
        }
    }
    Ok(composed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assemble::layout;
    use crate::model::{Block, Inline, Labels, Part};
    use inkoi_core::book::{BookContent, BookRole};

    pub(crate) fn sample(parts: Vec<Part>) -> Book {
        Book {
            title: "Le Phare des brumes".into(),
            subtitle: Some("Roman".into()),
            author: Some("Camille Martin".into()),
            publisher: Some("Éditions du Phare".into()),
            isbn: Some("978-2-07-036822-8".into()),
            language: "fr".into(),
            layout: layout(&BookContent::default()),
            parts,
            index: Vec::new(),
            labels: Labels {
                contents: "Table des matières".into(),
            },
        }
    }

    fn part(role: BookRole, title: &str, blocks: Vec<Block>) -> Part {
        Part {
            id: title.into(),
            role,
            title: title.into(),
            depth: 0,
            blocks,
        }
    }

    fn note_paragraph(text: &str, note: &str) -> Block {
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

    #[test]
    fn a_book_with_every_role_is_composed() {
        std::env::set_var("INKOI_BOOK_NO_SYSTEM_FONTS", "1");
        let book = sample(vec![
            part(BookRole::Cover, "Couverture", vec![]),
            part(BookRole::TitlePage, "Titre", vec![]),
            part(
                BookRole::Dedication,
                "Dédicace",
                vec![Block::paragraph("À ceux qui veillent.")],
            ),
            part(BookRole::Toc, "", vec![]),
            part(BookRole::Part, "Première partie", vec![]),
            part(
                BookRole::Chapter,
                "Chapitre 1",
                vec![
                    note_paragraph("Il était une fois", "Une note."),
                    Block::Heading {
                        level: 1,
                        inlines: vec![Inline::text("Un intertitre")],
                        align: None,
                    },
                    Block::List {
                        ordered: true,
                        start: Some(2),
                        items: vec![vec![Block::paragraph("deux")]],
                    },
                    // Liste à puces : le paramètre du gabarit ne masque plus la fonction `list`
                    // de Typst (défaut trouvé avec D7.8).
                    Block::List {
                        ordered: false,
                        start: None,
                        items: vec![vec![Block::paragraph("une puce")], vec![Block::paragraph("une autre")]],
                    },
                    Block::Columns {
                        widths: vec![1.0, 2.0],
                        columns: vec![vec![Block::paragraph("gauche")], vec![Block::paragraph("droite")]],
                    },
                    Block::Code {
                        text: "let a = 1;".into(),
                    },
                    Block::Table {
                        header: true,
                        rows: vec![vec![vec![Block::paragraph("A")]], vec![vec![Block::paragraph("1")]]],
                    },
                    Block::Image {
                        path: None,
                        width: 1.0,
                        caption: vec![Inline::text("Le phare")],
                        alt: "Le phare".into(),
                        max_height: None,
                    },
                ],
            ),
            // Texte qui ressemble à du code Typst : il reste du texte.
            part(
                BookRole::Chapter,
                "#panic(\"non\") = *titre*",
                vec![Block::paragraph(
                    "#panic(\"non\") $x$ <label> @ref [lien](x) \\ // pas un commentaire",
                )],
            ),
            part(
                BookRole::BackCover,
                "Quatrième",
                vec![Block::paragraph("Un roman de brume.")],
            ),
        ]);
        let composed = compose(&book, Assets::default(), Output::Pdf, "livre").unwrap();
        let pdf = composed.pdf.unwrap();
        assert!(pdf.starts_with(b"%PDF"));
        assert!(composed.pages >= 10, "{} pages", composed.pages);

        let preview = compose(&book, Assets::default(), Output::Preview(3), "livre").unwrap();
        assert_eq!(preview.previews.len(), 3);
        assert!(preview.previews[0].starts_with("<svg"));
    }

    #[test]
    fn notes_restart_with_each_chapter_or_run_through_the_book() {
        std::env::set_var("INKOI_BOOK_NO_SYSTEM_FONTS", "1");
        let chapters = vec![
            part(
                BookRole::Chapter,
                "Un",
                vec![note_paragraph("a", "n1"), note_paragraph("b", "n2")],
            ),
            part(BookRole::Chapter, "Deux", vec![note_paragraph("c", "n3")]),
        ];
        let mut book = sample(chapters);
        book.layout.running_heads = false;
        let text = |book: &Book| {
            let svg = compose(book, Assets::default(), Output::Preview(10), "x")
                .unwrap()
                .previews;
            svg.len()
        };
        // Les deux réglages composent sans erreur (le numéro est calculé par le gabarit).
        assert!(text(&book) >= 2);
        book.layout.notes_per_chapter = false;
        assert!(text(&book) >= 2);
    }

    #[test]
    fn superscript_and_subscript_are_composed() {
        std::env::set_var("INKOI_BOOK_NO_SYSTEM_FONTS", "1");
        let script = |sup: bool| {
            let mut inline = Inline::text("2");
            if let Inline::Text { sup: s, sub, .. } = &mut inline {
                *s = sup;
                *sub = !sup;
            }
            inline
        };
        let paragraph = |inlines: Vec<Inline>| Block::Paragraph {
            inlines,
            align: None,
            indent: 0,
        };
        let svg = |blocks: Vec<Block>| {
            let book = sample(vec![part(BookRole::Chapter, "Formules", blocks)]);
            compose(&book, Assets::default(), Output::Preview(1), "x")
                .unwrap()
                .previews[0]
                .clone()
        };
        let plain = svg(vec![paragraph(vec![Inline::text("m2 H2O")])]);
        let marked = svg(vec![paragraph(vec![
            Inline::text("m"),
            script(true),
            Inline::text(" H"),
            script(false),
            Inline::text("O"),
        ])]);
        // Même texte, autre dessin : les deux chiffres passent par `super` et `sub` du gabarit.
        assert_ne!(plain, marked);
    }

    #[test]
    fn the_index_page_finds_the_page_of_each_marked_term() {
        std::env::set_var("INKOI_BOOK_NO_SYSTEM_FONTS", "1");
        let marked = |entry: &str, sub: Option<&str>| Block::Paragraph {
            inlines: vec![
                Inline::IndexMark {
                    id: 0,
                    entry: entry.into(),
                    sub: sub.map(str::to_owned),
                },
                Inline::text(entry),
                Inline::text(" et la suite du texte."),
            ],
            align: None,
            indent: 0,
        };
        let mut parts = vec![
            part(
                BookRole::Chapter,
                "Un",
                vec![marked("phare", None), marked("Écume", None)],
            ),
            part(BookRole::Chapter, "Deux", vec![marked("phare", Some("gardien"))]),
            part(
                BookRole::Chapter,
                "Trois",
                vec![marked("Phare", None), marked("1789", None)],
            ),
            part(BookRole::Index, "Index", vec![]),
        ];
        let index = crate::index::build(&mut parts, "fr");
        let mut book = sample(parts);
        book.index = index;
        assert_eq!(book.index.len(), 3);
        // Chaque ancre est trouvée une seule fois (sinon `locate` échoue et rien n'est composé).
        let composed = compose(&book, Assets::default(), Output::Pdf, "livre").unwrap();
        assert!(composed.pdf.unwrap().starts_with(b"%PDF"));
        // Sans partie « index », les ancres restent invisibles et le livre se compose.
        book.parts.pop();
        assert!(compose(&book, Assets::default(), Output::Pdf, "livre").is_ok());
    }
}
