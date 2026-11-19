//! Passage de synchronisation sur la base de référence (ADR 0007, #93).
//!
//! ```text
//! cargo run --release -p inkoi-core --example perf -- --generate <dossier>
//! cargo run --release -p inkoi-sync --example perf -- <dossier>
//! ```
//!
//! Sur une copie de `<dossier>/notylus.db` : premier passage (envoi des 5 000 pages vers un
//! coffre neuf), puis un passage sans changement, dont la cible est 300 ms.

use std::sync::Mutex;
use std::time::Instant;

use inkoi_core::SqliteStore;
use inkoi_sync::{create_vault, sync, SyncOptions};

fn main() {
    let dir = std::env::args()
        .nth(1)
        .expect("Usage : perf <dossier de la base de référence>");
    let work = tempfile::tempdir().expect("dossier temporaire");
    let db = work.path().join("notylus.db");
    std::fs::copy(std::path::Path::new(&dir).join("notylus.db"), &db).expect("copie de la base");
    let vault_dir = work.path().join("coffre");
    std::fs::create_dir_all(&vault_dir).expect("coffre");
    // Coffre « léger » (dérivation de clé rapide) : seule la synchronisation est mesurée.
    let vault = create_vault(&vault_dir, "phrase de mesure", true).expect("coffre");
    let store = Mutex::new(SqliteStore::open(&db).expect("base"));
    let options = SyncOptions {
        root: &vault_dir,
        vault: &vault,
        device: "0123456789abcdef0123456789abcdef",
        device_name: "Mesure",
        attachments: None,
    };
    let pass = |label: &str| {
        let start = Instant::now();
        let report = sync(&store, &options).expect("synchronisation");
        let ms = start.elapsed().as_secs_f64() * 1e3;
        println!("| {label} | {ms:.1} | {} pages envoyées |", report.sent);
        ms
    };
    println!("| Synchronisation | Durée (ms) | Remarque |");
    println!("| --- | ---: | --- |");
    pass("Premier passage (coffre neuf)");
    let idle = pass("Passage sans changement");
    // Migration d'un coffre au format 1 (#102) : chaque document reçoit son état Yjs, puis un
    // passage publie ces états dans le journal.
    let start = Instant::now();
    let ids = store.lock().expect("base").unseeded_documents().expect("documents");
    let seeded = ids
        .iter()
        .filter(|id| store.lock().expect("base").seed_document(id).expect("amorce"))
        .count();
    println!(
        "| Migration : amorce des {seeded} documents | {:.1} | une fois par appareil |",
        start.elapsed().as_secs_f64() * 1e3
    );
    pass("Passage qui publie les documents amorcés");
    pass("Passage sans changement, documents en Yjs");
    println!(
        "\nCible du passage sans changement : 300 ms → {}",
        if idle <= 300.0 { "✅" } else { "❌" }
    );
}
