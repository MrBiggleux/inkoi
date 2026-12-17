//! Sonde : ce que fait le code d'avant #656 (version publiée 0.2.0-beta.15, commit `7ebb19d`)
//! devant une archive « toutes mes données » écrite par ce lot, qui porte les états Yjs d'un
//! tableau blanc (`archive-avec-etats.zip`, version 2).
//!
//! Ce fichier n'est compilé par aucune cible du dépôt actuel : il s'exécute avec le cœur d'avant.
//!
//! ```bash
//! git worktree add /tmp/inkoi-avant-656 7ebb19d
//! (cd /tmp/inkoi-avant-656 && git submodule update --init)
//! cp crates/inkoi-core/tests/fixtures/sonde_archive_avant_656.rs \
//!    /tmp/inkoi-avant-656/crates/inkoi-core/examples/sonde_archive_avant_656.rs
//! (cd /tmp/inkoi-avant-656 && cargo run -p inkoi-core --example sonde_archive_avant_656 -- \
//!    "$OLDPWD/crates/inkoi-core/tests/fixtures/archive-avec-etats.zip")
//! ```
//!
//! Relevé du 17 décembre 2026 (conteneur Linux, cœur du commit `7ebb19d`) :
//!
//! 1. **L'archive à la version 2 est refusée en entier** : `Unsupported(2)` (« archive créée par
//!    une version plus récente »), aucune page écrite, aucun état en base.
//! 2. **La même archive, sa version ramenée à 1** (ce que ce lot aurait écrit sans changer le
//!    numéro) : importée sans erreur. Les fichiers que ce code ne connaît pas (`states.json`,
//!    `states/<n>.yjs`) et le champ `states` du manifeste sont ignorés. Le document arrive ; le
//!    tableau arrive **sans aucun état** : il attend ses journaux, en lecture seule, et une page
//!    déjà présente n'étant jamais reprise d'une archive, il le resterait après la mise à jour.
//!    C'est ce que le numéro de version évite.

use std::io::{Cursor, Read, Write};

use inkoi_core::archive::{self, ArchiveError};
use inkoi_core::{PageKind, SqliteStore};

/// L'archive, son manifeste réécrit à la version 1.
fn at_version_1(bytes: &[u8]) -> Vec<u8> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for index in 0..zip.len() {
        let mut file = zip.by_index(index).unwrap();
        let mut data = Vec::new();
        file.read_to_end(&mut data).unwrap();
        if file.name() == "manifest.json" {
            let mut manifest: serde_json::Value = serde_json::from_slice(&data).unwrap();
            manifest["version"] = serde_json::json!(1);
            data = serde_json::to_vec(&manifest).unwrap();
        }
        out.start_file(file.name().to_owned(), zip::write::SimpleFileOptions::default())
            .unwrap();
        out.write_all(&data).unwrap();
    }
    out.finish().unwrap().into_inner()
}

fn main() {
    let path = std::env::args().nth(1).expect("chemin de archive-avec-etats.zip");
    let bytes = std::fs::read(path).unwrap();
    let files = std::env::temp_dir().join("inkoi-sonde-archive-avant-656");

    // 1. Telle qu'elle est écrite : version 2.
    let store = SqliteStore::open_in_memory().unwrap();
    let refused = archive::import(&store, &files, &|_| true, "Import", None, Cursor::new(bytes.clone()));
    assert!(matches!(refused, Err(ArchiveError::Unsupported(2))), "{refused:?}");
    assert!(store.list_pages().unwrap().is_empty());
    assert!(store.doc_state_ids().unwrap().is_empty());
    println!("1. version 2 : refusée ({}), rien d'écrit", refused.unwrap_err());

    // 2. Sa version ramenée à 1 : les fichiers inconnus sont ignorés, le tableau arrive sans état.
    let store = SqliteStore::open_in_memory().unwrap();
    let report = archive::import(&store, &files, &|_| true, "Import", None, Cursor::new(at_version_1(&bytes)))
        .expect("importée");
    let pages = store.list_pages().unwrap();
    let board = pages.iter().find(|page| page.kind == PageKind::Whiteboard).expect("le tableau");
    assert_eq!(report.pages, 2);
    assert!(store.doc_state_ids().unwrap().is_empty(), "aucun état reposé");
    assert!(store.awaits_journal(&board.id).unwrap(), "le tableau attend");
    println!(
        "2. version ramenée à 1 : {} pages importées, états ignorés, le tableau attend ses journaux",
        report.pages
    );
}
