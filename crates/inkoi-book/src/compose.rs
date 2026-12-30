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
        // Jamais dans les essais : ils mesureraient une autre police d'une machine à l'autre.
        if !cfg!(test) && std::env::var_os("INKOI_BOOK_NO_SYSTEM_FONTS").is_none() {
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

fn lay_out(book: &Book, assets: Assets) -> Result<PagedDocument> {
    let world = BookWorld::new(book, assets)?;
    typst::compile::<PagedDocument>(&world).output.map_err(|errors| {
        BookError::Compose(
            errors
                .iter()
                .map(|e| e.message.to_string())
                .collect::<Vec<_>>()
                .join(" ; "),
        )
    })
}

/// Compose le livre. Le texte de l'auteur ne peut pas faire échouer la composition (il n'est
/// jamais interprété) : une erreur ici est un défaut du gabarit, signalé tel quel.
pub fn compose(book: &Book, assets: Assets, output: Output, id: &str) -> Result<Composed> {
    let document = lay_out(book, assets)?;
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
    use typst::layout::{Frame, FrameItem};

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
                    Block::code("let a = 1;"),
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

    /// Un texte posé sur une page, en points.
    #[derive(Clone, Debug)]
    struct Placed {
        text: String,
        page: usize,
        x: f64,
        y: f64,
    }

    impl Placed {
        fn same_place(&self, other: &Placed) -> bool {
            self.page == other.page && (self.x - other.x).abs() < 0.01 && (self.y - other.y).abs() < 0.01
        }
    }

    fn placed(document: &PagedDocument) -> Vec<Placed> {
        fn walk(frame: &Frame, page: usize, (left, top): (f64, f64), out: &mut Vec<Placed>) {
            for (at, item) in frame.items() {
                let (x, y) = (left + at.x.to_pt(), top + at.y.to_pt());
                match item {
                    FrameItem::Group(group) => walk(&group.frame, page, (x, y), out),
                    FrameItem::Text(text) => out.push(Placed {
                        text: text.text.to_string(),
                        page,
                        x,
                        y,
                    }),
                    _ => {}
                }
            }
        }
        let mut out = Vec::new();
        for (page, it) in document.pages().iter().enumerate() {
            let first = out.len();
            walk(&it.frame, page, (0.0, 0.0), &mut out);
            let (width, height) = (it.frame.width().to_pt(), it.frame.height().to_pt());
            for text in &out[first..] {
                assert!(text.x < width && text.y < height, "hors de la page : {text:?}");
            }
        }
        out
    }

    /// Un seul bloc de code dans une partie, sans les en-têtes ni les numéros de page.
    fn code_lines(role: BookRole, block: Block) -> Vec<Placed> {
        let document = lay_out(&sample(vec![part(role, "Code", vec![block])]), Assets::default()).unwrap();
        let mut lines = placed(&document);
        let book = sample(Vec::new());
        lines.retain(|line| {
            line.text != "Code" && line.text != book.title && !line.text.chars().all(|c| c.is_ascii_digit())
        });
        lines
    }

    fn captioned(text: &str, title: &str, caption: &str) -> Block {
        Block::Code {
            text: text.into(),
            title: title.into(),
            caption: caption.into(),
        }
    }

    /// Un chapitre par décalage du code dans la page : la coupure tombe tour à tour partout.
    #[test]
    fn code_keeps_its_title_and_its_caption_across_pages() {
        let list = |block| Block::List {
            ordered: false,
            start: None,
            items: vec![vec![block]],
        };
        let table = |block| Block::Table {
            header: false,
            rows: vec![vec![vec![block]]],
        };
        let long = "x\n".repeat(90);
        // Nom, lignes entre la première et la dernière, titre, légende, conteneur.
        type Case<'a> = (&'a str, Option<&'a str>, bool, bool, &'a dyn Fn(Block) -> Block);
        let cases: [Case; 9] = [
            ("deux", Some("a\nb\nc\n"), true, true, &|b| b),
            ("vides", Some("\n\na\n\n"), true, true, &|b| b),
            ("titre", Some("a\nb\nc\n"), true, false, &|b| b),
            ("legende", Some("a\nb\nc\n"), false, true, &|b| b),
            ("une", None, true, true, &|b| b),
            ("paire", Some(""), true, true, &|b| b),
            ("long", Some(&long), true, true, &|b| b),
            ("liste", Some("a\nb\nc\n"), true, true, &list),
            ("tableau", Some("a\nb\nc\n"), true, true, &table),
        ];
        for (name, middle, title, caption, wrap) in cases {
            let chapters = (0..40)
                .map(|n| {
                    let mut blocks: Vec<Block> = (0..n).map(|_| Block::paragraph("Ligne.")).collect();
                    let text = match middle {
                        Some(middle) => format!("debut{n}\n{middle}fin{n}\n"),
                        None => format!("debut{n}"),
                    };
                    let label = |shown: bool, word: &str| if shown { format!("{word}{n}") } else { String::new() };
                    blocks.push(wrap(captioned(
                        &text,
                        &label(title, "titre"),
                        &label(caption, "legende"),
                    )));
                    part(BookRole::Chapter, "Code", blocks)
                })
                .collect();
            let document = lay_out(&sample(chapters), Assets::default()).unwrap();
            let lines = placed(&document);
            let page_of = |word: String| {
                let found: Vec<usize> = lines.iter().filter(|l| l.text == word).map(|l| l.page).collect();
                assert_eq!(found.len(), 1, "{name} : {word}");
                found[0]
            };
            let mut cut = 0;
            for n in 0..40 {
                let start = page_of(format!("debut{n}"));
                let end = middle.map_or(start, |_| page_of(format!("fin{n}")));
                if title {
                    assert_eq!(page_of(format!("titre{n}")), start, "{name} : titre {n}");
                }
                if caption {
                    assert_eq!(page_of(format!("legende{n}")), end, "{name} : légende {n}");
                }
                cut += usize::from(start != end);
            }
            // L'essai ne vaut que si des codes sont bien coupés entre deux pages.
            assert_eq!(cut > 0, !["une", "paire"].contains(&name), "{name}");
        }
    }

    /// La légende ne change rien au code : mêmes lignes, vides comprises, à la même place.
    #[test]
    fn a_caption_leaves_the_code_as_it_is() {
        let endless = format!("{}FIN", "mot ".repeat(3000));
        for text in [
            "un\ndeux\ntrois",
            "un\n\ntrois\nquatre",
            "un\n\n\ntrois\nquatre",
            "\naa\nbb",
            "    retrait\n\tonglet\n\nfin",
            &endless,
        ] {
            for title in ["", "main.rs"] {
                let plain = code_lines(BookRole::Chapter, captioned(text, title, ""));
                let mut with = code_lines(BookRole::Chapter, captioned(text, title, "Légende."));
                // La légende est au-dessous de la dernière ligne, sur la même page.
                let caption = with.pop().unwrap();
                let last = with.last().unwrap();
                assert_eq!(caption.text, "Légende.");
                assert!(caption.page == last.page && caption.y > last.y);
                assert!(text.ends_with(last.text.trim()), "{last:?}");
                let texts = |lines: &[Placed]| lines.iter().map(|l| l.text.clone()).collect::<Vec<_>>();
                assert_eq!(texts(&plain), texts(&with));
                // Faute de place, elle emmène avec elle la dernière ligne, et elle seule.
                let same = plain.iter().zip(&with).take_while(|(a, b)| a.same_place(b)).count();
                let full = caption.page > plain.last().unwrap().page;
                assert_eq!(same, plain.len() - usize::from(full), "{text:.40}");
                // Le long code finit en bas d'une page : les deux cas sont bien essayés.
                assert_eq!(full, text == endless, "{text:.40}");
            }
        }
    }

    /// Page centrée ou alignée à droite : le code se place en entier, ses retraits restent.
    #[test]
    fn captioned_code_keeps_its_indents_on_every_page() {
        let text = "if x:\n    y = 1\nfin";
        for role in [
            BookRole::Chapter,
            BookRole::TitlePage,
            BookRole::Dedication,
            BookRole::BackCover,
        ] {
            // Sans le titre ni les autres textes que ces pages portent d'elles-mêmes.
            let lines = |caption: &str| {
                let mut lines = code_lines(role, captioned(text, "", caption));
                lines.retain(|line| text.contains(line.text.trim()) || caption.contains(line.text.trim()));
                lines
            };
            let (plain, with) = (lines(""), lines("Ex."));
            assert_eq!((plain.len(), with.len()), (3, 4), "{role:?}");
            for (a, b) in plain.iter().zip(&with) {
                assert!((a.x - b.x).abs() < 0.01, "{role:?} : {a:?} {b:?}");
            }
            // Légende plus large que le code : les lignes gardent un même bord.
            let wide = lines("Une légende plus large que le code.");
            assert_eq!(wide.len(), 4);
            assert!(
                wide.iter().all(|line| (line.x - wide[0].x).abs() < 0.01),
                "{role:?} : {wide:?}"
            );
        }
    }

    /// Une légende de n'importe quelle longueur reste dans la page (vérifié par `placed`), avec le
    /// même écart sous le code, en pleine largeur comme dans une colonne étroite.
    #[test]
    fn a_long_caption_stays_in_the_page() {
        let code = |words: usize| captioned("a", "", &"légende ".repeat(words));
        let gap = |lines: &[Placed]| {
            let at = lines.iter().position(|line| line.text == "a").unwrap();
            assert_eq!(lines[at].page, lines[at + 1].page);
            lines[at + 1].y - lines[at].y
        };
        let short = gap(&code_lines(BookRole::Chapter, code(1)));
        for words in [20, 60, 80, 100, 120, 160, 3000] {
            let lines = code_lines(BookRole::Chapter, code(words));
            assert!((gap(&lines) - short).abs() < 1.0, "{words} : {} {short}", gap(&lines));
            let narrow = Block::Table {
                header: false,
                rows: vec![(0..6).map(|_| vec![code(words.min(160))]).collect()],
            };
            let found = code_lines(BookRole::Chapter, narrow);
            assert!(found.iter().filter(|line| line.text == "a").count() == 6);
        }
    }

    #[test]
    fn superscript_and_subscript_are_composed() {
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
