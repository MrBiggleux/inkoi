//! Mesure de l'export PDF d'un livre (L1.5, cible ADR 0016 : 300 pages en moins de 10 s).
//!
//! Crée en mémoire un livre de référence (24 chapitres, environ 85 000 mots, des notes de bas de
//! page, une image), puis mesure l'assemblage depuis la base, la composition et l'aperçu.
//! Mesure aussi l'export EPUB (L1.6).
//! Usage : `cargo run --release -p inkoi-book --example perf [-- <sortie.pdf> [<sortie.epub> [<figure.png>]]]`
//!
//! Avec `<figure.png>` (#700, #709), chaque chapitre se termine par un tableau blanc, un diagramme, un dessin et la
//! citation d'un encadré qui porte un dessin, tous rendus par cette image.

use std::time::Instant;

use inkoi_book::compose::{compose, Output};
use inkoi_book::figures::{figures, RenderedFigure};
use inkoi_book::model::Labels;
use inkoi_book::{assemble, AssembleOptions};
use inkoi_core::book::ROLE_KEY;
use inkoi_core::model::{NewPage, PageKind, PageMetaPatch, PagePatch};
use inkoi_core::SqliteStore;
use serde_json::{json, Value};

const WORDS: &str = "le la les un une des du de et à au aux en dans sur sous pour par avec sans entre vers \
    qui que dont où mais ou donc il elle ils nous vous son sa ses leur maison phare brume mer rivage lumière \
    gardien nuit matin hiver navire tempête silence village mémoire lettre carnet souvenir horizon falaise \
    vague vent sel marée écume regard voix chemin regardait marchait attendait écrivait pensait racontait \
    lentement doucement soudain toujours jamais encore presque longtemps autrefois aujourd’hui \
    extraordinairement incompréhensible particulièrement constitutionnellement reconnaissance \
    émerveillement enchevêtrement renouvellement grand petit vieux sombre clair profond lointain fragile \
    immense étrange cœur œuvre sœur nœud être était avait fut sera pouvait devait savait";

const INDEX_TERMS: [&str; 12] = [
    "phare",
    "phare/gardien",
    "phare/lanterne",
    "écume",
    "Ouessant",
    "marée",
    "Œuvre",
    "tempête",
    "tempête/hiver",
    "Brest",
    "1789",
    "îlot",
];

struct Rng(u64);
impl Rng {
    fn next(&mut self, n: usize) -> usize {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((self.0 >> 33) as usize) % n
    }
}

fn sentence(words: &[&str], rng: &mut Rng) -> String {
    let n = 8 + rng.next(18);
    let mut s: Vec<String> = (0..n).map(|_| words[rng.next(words.len())].to_owned()).collect();
    let mut first = s[0].chars();
    s[0] = first
        .next()
        .map(|c| c.to_uppercase().chain(first).collect())
        .unwrap_or_default();
    s.join(" ") + [".", ".", " ?", " !", "…"][rng.next(5)]
}

fn chapter(words: &[&str], rng: &mut Rng, target: usize) -> Value {
    let mut blocks = Vec::new();
    let mut count = 0;
    let mut section = 1;
    while count < target {
        if count > target * section / 3 {
            blocks.push(json!({ "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": format!("Section {section}") }] }));
            section += 1;
        }
        let mut inline = Vec::new();
        for _ in 0..3 + rng.next(5) {
            let s = sentence(words, rng);
            count += s.split(' ').count();
            inline.push(json!({ "type": "text", "text": s + " " }));
            // Termes d'index (L1.7) : une centaine de marques réparties dans le livre.
            if rng.next(12) == 0 {
                let term = INDEX_TERMS[rng.next(INDEX_TERMS.len())];
                let (entry, sub) = term.split_once('/').map_or((term, None), |(e, s)| (e, Some(s)));
                inline.push(json!({ "type": "text", "text": format!("{entry} "),
                    "marks": [{ "type": "indexTerm", "attrs": { "entry": null, "sub": sub } }] }));
            }
            if rng.next(10) == 0 {
                inline.push(json!({ "type": "footnote", "attrs": { "content": [{ "type": "text", "text": sentence(words, rng) }] } }));
            }
        }
        blocks.push(json!({ "type": "paragraph", "content": inline }));
    }
    json!({ "type": "doc", "content": blocks })
}

fn page(store: &SqliteStore, kind: PageKind, parent: Option<&str>, title: &str, content: Value) -> String {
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

fn role(store: &SqliteStore, id: &str, role: &str) {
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

fn main() {
    let output = std::env::args().nth(1);
    let output_epub = std::env::args().nth(2);
    let figure = std::env::args().nth(3);
    let words: Vec<&str> = WORDS.split_whitespace().collect();
    let mut rng = Rng(42);
    let store = SqliteStore::open_in_memory().unwrap();
    let book = page(
        &store,
        PageKind::Book,
        None,
        "Le Phare des brumes",
        json!({ "author": "Camille Martin", "subtitle": "Roman", "language": "fr",
                "fonts": { "body": "serif", "headings": "fraunces", "size": 11.0, "lineHeight": 1.4 } }),
    );
    let empty = json!({ "type": "doc", "content": [] });
    for (title, r) in [
        ("Couverture", "cover"),
        ("Page de titre", "titlePage"),
        ("Table des matières", "toc"),
    ] {
        let id = page(&store, PageKind::Document, Some(&book), title, empty.clone());
        role(&store, &id, r);
    }
    // Page source des citations : 2 000 blocs, comme le grand document de l'ADR 0007.
    let cited: Vec<Value> = (1..=2000)
        .map(|n| {
            json!({ "type": "callout", "attrs": { "blockId": format!("cadre{n}") }, "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": format!("Passage {n}.") }] },
                { "type": "drawing", "attrs": { "strokes": [{ "id": format!("c{n}") }], "height": 400 } },
            ]})
        })
        .collect();
    let source = page(
        &store,
        PageKind::Document,
        None,
        "Carnet",
        json!({ "type": "doc", "content": cited }),
    );
    for c in 1..=24 {
        let mut content = chapter(&words, &mut rng, 3500);
        if figure.is_some() {
            content["content"].as_array_mut().unwrap().extend([
                json!({ "type": "whiteboardView", "attrs": { "pageId": format!("tableau-{c}"), "frameId": null } }),
                json!({ "type": "drawing", "attrs": { "strokes": [{ "id": format!("d{c}") }], "height": 400 } }),
                json!({ "type": "blockRef", "attrs": { "pageId": source, "blockId": format!("cadre{c}"), "mode": "quote" } }),
                json!({ "type": "diagram", "attrs": { "diagram": { "nodes": [{ "id": format!("n{c}") }] } } }),
            ]);
        }
        let title = format!("Chapitre {c}");
        page(&store, PageKind::Document, Some(&book), &title, content);
    }
    let index = page(&store, PageKind::Document, Some(&book), "Index", empty.clone());
    role(&store, &index, "index");

    let t = Instant::now();
    let found = figures(&store, &book).unwrap();
    println!(
        "figures : {} trouvées en {:.0} ms",
        found.len(),
        t.elapsed().as_secs_f64() * 1000.0
    );
    let rendered = figure.map(|path| {
        use base64::Engine;
        let bytes = std::fs::read(path).unwrap();
        // Largeur et hauteur d'un PNG : octets 16 à 24.
        let side = |at: usize| f64::from(u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()));
        let image = RenderedFigure {
            src: Some(format!(
                "data:image/png;base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&bytes)
            )),
            alt: "Tableau blanc « Atelier »".into(),
            caption: "Tableau blanc « Atelier »".into(),
            width: 100.0,
            ratio: side(20) / side(16),
            ..Default::default()
        };
        found.iter().map(|f| (f.key.clone(), image.clone())).collect()
    });
    let options = AssembleOptions {
        fallback_language: "fr".into(),
        labels: Labels {
            contents: "Table des matières".into(),
        },
        untitled: "Sans titre".into(),
        texts: Default::default(),
        figures: rendered,
    };
    let t0 = Instant::now();
    let (model, assets) = assemble(&store, &book, &options, &|_| None, &|_, _| {}, &|| false).unwrap();
    let t_assemble = t0.elapsed();
    let t1 = Instant::now();
    let composed = compose(&model, assets, Output::Pdf, &book).unwrap();
    let t_pdf = t1.elapsed();
    let t2 = Instant::now();
    let (model, assets) = assemble(&store, &book, &options, &|_| None, &|_, _| {}, &|| false).unwrap();
    let preview = compose(&model, assets, Output::Preview(4), &book).unwrap();
    let t_preview = t2.elapsed();
    let t3 = Instant::now();
    let (model, assets) = assemble(&store, &book, &options, &|_| None, &|_, _| {}, &|| false).unwrap();
    let epub = inkoi_book::epub::epub(&model, assets, &book, chrono::Utc::now()).unwrap();
    let t_epub = t3.elapsed();
    let pdf = composed.pdf.unwrap();
    println!(
        "livre : {} pages, assemblage {:.0} ms, composition + PDF {:.0} ms (premier appel, polices comprises), \
         aperçu de {} pages {:.0} ms, PDF {:.1} Mo ; EPUB (assemblage compris) {:.0} ms, {:.1} Mo",
        composed.pages,
        t_assemble.as_secs_f64() * 1000.0,
        t_pdf.as_secs_f64() * 1000.0,
        preview.previews.len(),
        t_preview.as_secs_f64() * 1000.0,
        pdf.len() as f64 / 1e6,
        t_epub.as_secs_f64() * 1000.0,
        epub.len() as f64 / 1e6
    );
    if let Some(path) = output {
        std::fs::write(path, pdf).unwrap();
    }
    if let Some(path) = output_epub {
        std::fs::write(path, epub).unwrap();
    }
}
