//! Arrêt brutal de l'application pendant le compactage de la base (M2.1, `storage.rs`).
//!
//! Le compactage écrit la base reconstruite dans une copie voisine, puis la recopie dans la base
//! en une transaction : un processus tué en cours de route doit laisser une base saine, avec
//! tout son contenu. L'essai le fait pour de bon : un second processus (ce même binaire d'essai,
//! dans le rôle de l'application) compacte la base, et il est tué à des moments répartis sur
//! toute la durée du compactage, puis au moment où la recopie remplit le journal. Après chaque
//! arrêt, la base est rouverte, contrôlée et relue en entier, et la copie laissée par l'arrêt a
//! disparu.

use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use inkoi_core::versions::VersionOrigin;
use inkoi_core::{Database, NewPage, PageKind, PagePatch};
use serde_json::json;

/// Chemin de la base à compacter : présent, ce processus joue l'application.
const CHILD: &str = "INKOI_COMPACT_CHILD";
const PAGES: u64 = 20;

/// Texte sans régularité : SQLite ne le compresse pas, la base pèse ce que l'on y met.
fn noise(len: usize, seed: u64) -> String {
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    (0..len)
        .map(|_| {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            char::from(b'a' + (state >> 24) as u8 % 26)
        })
        .collect()
}

/// Page lourde : son poids est dans une image incorporée, comme une page d'avant l'ADR 0020.
fn heavy_page(db: &Database, seed: u64) -> String {
    db.write(|s| {
        let new = NewPage {
            parent_id: None,
            title: format!("Page {seed}"),
            icon: None,
            kind: PageKind::Document,
        };
        let id = s.create_page(new)?.id;
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": format!("Texte {seed}") }] },
            { "type": "image", "attrs": { "src": format!("data:image/png;base64,{}", noise(500_000, seed)) } },
        ] });
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        s.update_page(&id, patch)?;
        Ok(id)
    })
    .unwrap()
}

/// Tout ce qui se relit : chaque page et son contenu, ses versions dans l'ordre et leur contenu.
fn everything(db: &Database) -> Vec<String> {
    db.read(|s| {
        let mut seen = Vec::new();
        for summary in s.list_pages()? {
            let page = s.get_page(&summary.id)?;
            seen.push(format!("{} | {} | {}", page.id, page.title, page.content));
            for version in s.list_versions(&page.id)? {
                let read = s.get_version(&version.id)?;
                seen.push(format!("{} > {} | {}", page.id, version.id, read.page.content));
            }
        }
        Ok(seen)
    })
    .unwrap()
}

/// Laisse des pages libres dans le fichier : une page lourde écrite puis supprimée pour de bon.
fn leave_free_pages(db: &Database, seed: u64) {
    let id = heavy_page(db, 1000 + seed);
    db.write(|s| s.delete_page(&id)).unwrap();
}

fn size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// Contrôle d'intégrité de SQLite, par une connexion à part ; rend le nombre de pages du fichier.
fn check(path: &Path) -> i64 {
    let conn = rusqlite::Connection::open(path).unwrap();
    let verdict: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0)).unwrap();
    assert_eq!(verdict, "ok");
    conn.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap()
}

/// Lance l'application d'essai et attend qu'elle ait ouvert la base.
fn start(path: &Path) -> (Child, BufReader<std::process::ChildStdout>) {
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args(["the_application_compacts", "--exact", "--nocapture", "--test-threads=1"])
        .env(CHILD, path)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    wait_for(&mut output, "ouverte");
    (child, output)
}

fn wait_for(output: &mut impl BufRead, word: &str) {
    let mut line = String::new();
    loop {
        line.clear();
        assert!(output.read_line(&mut line).unwrap() > 0, "« {word} » jamais dit");
        if line.contains(word) {
            return;
        }
    }
}

/// Attend que `seen` soit vrai, sans dormir : la recopie ne dure que quelques millisecondes, moins
/// que le plus court sommeil de certains systèmes. Rend la main aussi quand l'application a fini.
fn watch_for(child: &mut Child, seen: impl Fn() -> bool) {
    while !seen() && child.try_wait().unwrap().is_none() {
        std::thread::yield_now();
    }
}

/// Rôle de l'application (second processus) : ouvre la base comme elle, la compacte, le dit.
#[test]
fn the_application_compacts() {
    let Some(path) = std::env::var_os(CHILD) else {
        return;
    };
    let db = Database::open(path, 2).unwrap();
    println!("ouverte");
    let done = db.compact().unwrap();
    println!("compactée {} {}", done.before, done.after);
}

#[test]
fn killing_the_application_during_a_compaction_loses_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    let wal = dir.path().join("notylus.db-wal");
    let seen = {
        let db = Database::open(&path, 1).unwrap();
        for seed in 0..PAGES {
            let id = heavy_page(&db, seed);
            if seed.is_multiple_of(5) {
                db.write(|s| s.create_version(&id, VersionOrigin::Manual, Some("gardée")))
                    .unwrap();
            }
        }
        leave_free_pages(&db, 0);
        everything(&db)
    };
    assert_eq!(seen.len() as u64, PAGES + PAGES / 5);

    // Durée d'un compactage mené à son terme, pour répartir les arrêts.
    let (mut child, mut output) = start(&path);
    let begin = Instant::now();
    wait_for(&mut output, "compactée");
    let whole = begin.elapsed();
    assert!(child.wait().unwrap().success());
    let compact_pages = check(&path);

    // Arrêts répartis sur la durée du compactage, jusqu'à en voir tomber au moins trois pendant
    // l'écriture de la copie reconstruite, et trois pendant sa recopie dans le journal (les
    // moments où l'ancienne base et la nouvelle coexistent sur le disque).
    //
    // Ces deux moments sont brefs, et leur place dans le compactage change d'une machine à
    // l'autre : sous Windows, 80 arrêts à instants fixes ne sont pas tombés une seule fois
    // pendant la recopie (CI du 3 décembre 2026, compactage de 2 s). Tant qu'il en manque, un
    // tour sur quatre guette donc le journal, un autre la copie, et l'application est arrêtée
    // dès que l'un ou l'autre s'écrit, quelle que soit la vitesse de la machine. Les autres
    // tours gardent leurs instants fixes : un arrêt peut tomber n'importe quand.
    let copy = inkoi_core::storage::compact_copy(&path);
    let (mut mid_copy, mut mid_write) = (0, 0);
    let mut rounds = 0u32;
    while mid_copy < 3 || mid_write < 3 {
        rounds += 1;
        assert!(
            rounds <= 80,
            "{mid_copy} arrêts pendant la copie, {mid_write} pendant la recopie ({whole:?})"
        );
        {
            let db = Database::open(&path, 1).unwrap();
            leave_free_pages(&db, u64::from(rounds));
        }
        // Fermée proprement : tout est dans le fichier, le journal est vide.
        assert_eq!(size(&wal), 0);
        let bloated_pages = check(&path);
        assert!(bloated_pages > compact_pages);

        let (mut child, _output) = start(&path);
        match rounds % 4 {
            0 if mid_write < 3 => watch_for(&mut child, || size(&wal) > 1_000_000),
            2 if mid_copy < 3 => watch_for(&mut child, || size(&copy) > 0),
            _ => std::thread::sleep(whole.mul_f64(f64::from(rounds % 20) / 20.0) + Duration::from_millis(1)),
        }
        child.kill().unwrap();
        child.wait().unwrap();

        let journal = size(&wal);
        let copy_left = size(&copy) > 0;
        // Rouverte : saine, et tout se relit. Elle est soit comme avant, soit compactée.
        let pages = check(&path);
        assert!(pages == bloated_pages || pages == compact_pages, "{pages}");
        if pages == bloated_pages && journal > 1_000_000 {
            mid_write += 1;
        } else if pages == bloated_pages && copy_left {
            mid_copy += 1;
        }
        let db = Database::open(&path, 2).unwrap();
        assert!(!copy.exists(), "la copie laissée par l'arrêt est retirée à l'ouverture");
        assert_eq!(everything(&db), seen, "arrêt n° {rounds}");
        // Et elle se compacte ensuite normalement.
        if rounds.is_multiple_of(7) {
            let done = db.compact().unwrap();
            assert!(!done.pending && done.after <= done.before);
            assert_eq!(everything(&db), seen);
        }
    }
    println!("{rounds} arrêts, dont {mid_copy} pendant la copie et {mid_write} pendant la recopie ; compactage entier : {whole:?}");
}
