//! Mesure et contrôle de l'import d'un manuscrit Word (L1.11) : lecture, repérage des titres,
//! écriture du livre dans une base en mémoire.
//! Usage : `cargo run --release -p inkoi-core --example manuscript -- <manuscrit.docx> [--titres]`

use std::time::Instant;

use inkoi_core::manuscript::{outline, prepare, write_book, HeadingRole, ManuscriptPlan};
use inkoi_core::{docx, SqliteStore};

fn main() {
    let path = std::env::args().nth(1).expect("chemin du .docx");
    let show = std::env::args().any(|a| a == "--titres");
    let t0 = Instant::now();
    let file = std::io::BufReader::new(std::fs::File::open(&path).unwrap());
    let mut doc = docx::read(file).unwrap();
    let t_read = t0.elapsed();
    let signatures = prepare(&mut doc);
    let found = outline(&doc, &signatures, "manuscrit");
    let t_outline = t0.elapsed() - t_read;
    let count = |role| found.headings.iter().filter(|h| h.role == role).count();
    println!(
        "{} blocs, {} mots, {} signatures ; {} parties, {} chapitres, {} intertitres ; lecture {:.0} ms, repérage {:.0} ms",
        found.blocks,
        found.words,
        found.signatures,
        count(HeadingRole::Part),
        count(HeadingRole::Chapter),
        count(HeadingRole::Section),
        t_read.as_secs_f64() * 1000.0,
        t_outline.as_secs_f64() * 1000.0
    );
    if show {
        for h in &found.headings {
            println!(
                "{:>5} {:?} {:?} n{} {} mots : {}",
                h.index, h.role, h.source, h.level, h.words, h.text
            );
        }
    }
    let store = SqliteStore::open_in_memory().unwrap();
    let plan = ManuscriptPlan {
        title: found.title.clone(),
        roles: found.headings.iter().map(|h| (h.index, h.role)).collect(),
        preface_title: "Début".into(),
        parent_id: None,
    };
    let t1 = Instant::now();
    let imported = store.transaction(|s| write_book(s, doc, &plan)).unwrap();
    println!(
        "livre écrit : {} parties, {} chapitres en {:.0} ms",
        imported.parts,
        imported.chapters,
        t1.elapsed().as_secs_f64() * 1000.0
    );
}
