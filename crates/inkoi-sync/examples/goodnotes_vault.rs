//! Ce qu'un import GoodNotes (#559) coûte au coffre : le premier appareil envoie les carnets et
//! leurs fonds PDF, un second appareil les reçoit. Sur la base laissée par
//! `inkoi-core --example goodnotes_perf -- --run <dossier>` (sauvegarde fabriquée aux dimensions
//! de celle de l'auteur), copiée dans un dossier temporaire avec ses pièces jointes.
//!
//! ```text
//! cargo run --release -p inkoi-sync --example goodnotes_vault -- <dossier>
//! ```

use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use inkoi_core::SqliteStore;
use inkoi_sync::{create_vault, sync, SyncOptions};

fn size(dir: &Path) -> (u64, usize) {
    let mut total = (0, 0);
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let (b, n) = size(&path);
                total = (total.0 + b, total.1 + n);
            } else if let Ok(meta) = entry.metadata() {
                total = (total.0 + meta.len(), total.1 + 1);
            }
        }
    }
    total
}

fn main() {
    let dir = std::env::args()
        .nth(1)
        .expect("Usage : goodnotes_vault <dossier de goodnotes_perf>");
    let dir = Path::new(&dir);
    let work = tempfile::tempdir().expect("dossier temporaire");
    let db = work.path().join("a.db");
    std::fs::copy(dir.join("base.db"), &db).expect("copie de la base");
    // Le journal WAL avec la base : les dernières transactions de l'import y sont peut-être encore.
    for suffix in ["-wal", "-shm"] {
        let from = dir.join(format!("base.db{suffix}"));
        if from.exists() {
            std::fs::copy(&from, work.path().join(format!("a.db{suffix}"))).expect("copie du journal");
        }
    }
    let attachments = work.path().join("a-attachments");
    std::fs::create_dir_all(&attachments).expect("pièces jointes");
    for entry in std::fs::read_dir(dir.join("attachments"))
        .expect("pièces jointes")
        .flatten()
    {
        std::fs::copy(entry.path(), attachments.join(entry.file_name())).expect("copie");
    }
    let root = work.path().join("coffre");
    std::fs::create_dir_all(&root).expect("coffre");
    let vault = create_vault(&root, "phrase de mesure", true).expect("coffre");

    println!("| Coffre | Durée | Remarque |");
    println!("| --- | ---: | --- |");
    let store = Mutex::new(SqliteStore::open(&db).expect("base"));
    let options = SyncOptions {
        root: &root,
        vault: &vault,
        device: "0123456789abcdef0123456789abcdef",
        device_name: "Premier",
        attachments: Some(&attachments),
    };
    let start = Instant::now();
    let report = sync(&store, &options).expect("synchronisation");
    let (bytes, files) = size(&root);
    println!(
        "| Premier appareil, premier passage | {:.1} s | {} pages, {} pièces jointes envoyées ; coffre : {:.1} Mo en {} fichiers |",
        start.elapsed().as_secs_f64(),
        report.sent,
        report.attachments_sent,
        bytes as f64 / 1e6,
        files
    );
    let start = Instant::now();
    let report = sync(&store, &options).expect("synchronisation");
    println!(
        "| Premier appareil, passage sans changement | {:.2} s | {} pages envoyées |",
        start.elapsed().as_secs_f64(),
        report.sent
    );

    let other = Mutex::new(SqliteStore::open(work.path().join("b.db")).expect("base"));
    let other_attachments = work.path().join("b-attachments");
    std::fs::create_dir_all(&other_attachments).expect("pièces jointes");
    let other_options = SyncOptions {
        root: &root,
        vault: &vault,
        device: "fedcba9876543210fedcba9876543210",
        device_name: "Second",
        attachments: Some(&other_attachments),
    };
    let start = Instant::now();
    let report = sync(&other, &other_options).expect("synchronisation");
    let notebooks = other
        .lock()
        .expect("base")
        .list_pages()
        .expect("pages")
        .into_iter()
        .filter(|p| p.kind == inkoi_core::PageKind::Notebook)
        .count();
    let (bytes, files) = size(&other_attachments);
    println!(
        "| Second appareil, premier passage | {:.1} s | {} pages reçues dont {} carnets, {} pièces jointes reçues ({:.1} Mo, {} fichiers) |",
        start.elapsed().as_secs_f64(),
        report.received,
        notebooks,
        report.attachments_received,
        bytes as f64 / 1e6,
        files
    );
    if std::env::var_os("DETAIL").is_some() {
        // Carnets des deux côtés, avec leur nombre de pages.
        let list = |store: &Mutex<SqliteStore>| -> Vec<(String, String, usize)> {
            let store = store.lock().expect("base");
            let mut out: Vec<_> = store
                .list_pages()
                .expect("pages")
                .into_iter()
                .filter(|p| p.kind == inkoi_core::PageKind::Notebook)
                .map(|p| {
                    let page = store.get_page_light(&p.id).expect("carnet");
                    let n = page.content["pages"].as_array().map_or(0, Vec::len);
                    (p.title.clone(), p.id.clone(), n)
                })
                .collect();
            out.sort();
            out
        };
        eprintln!("A : {:?}", list(&store));
        eprintln!("B : {:?}", list(&other));
    }
    let start = Instant::now();
    let report = sync(&other, &other_options).expect("synchronisation");
    println!(
        "| Second appareil, passage sans changement | {:.2} s | {} pages reçues |",
        start.elapsed().as_secs_f64(),
        report.received
    );
}
