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
        println!(
            "| {label} | {ms:.1} | {} pages, {} documents envoyés |",
            report.sent, report.docs_sent
        );
        ms
    };
    println!("| Synchronisation | Durée (ms) | Remarque |");
    println!("| --- | ---: | --- |");
    pass("Premier passage (coffre neuf)");
    pass("Passage sans changement");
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
    // Une modification d'un document : le passage la publie, et relit le journal où il vient
    // d'écrire (réparation du journal de l'appareil, `engine::heal_journals`).
    let edit = |id: &str| {
        let store = store.lock().expect("base");
        let mut content = store.get_page(id).expect("page").content;
        if let Some(blocks) = content.get_mut("content").and_then(serde_json::Value::as_array_mut) {
            blocks.push(serde_json::json!({
                "type": "paragraph",
                "content": [{ "type": "text", "text": "mesure" }]
            }));
        }
        store
            .update_page(
                id,
                inkoi_core::PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .expect("modification");
    };
    let doc_id = {
        let store = store.lock().expect("base");
        let mut ids: Vec<String> = store.doc_state_ids().expect("documents").into_iter().collect();
        ids.sort();
        ids.into_iter().next().expect("un document")
    };
    edit(&doc_id);
    pass(&format!("Passage qui publie une modification ({})", &doc_id[..8]));
    // Le document de 2 000 blocs (repères de `--generate`), trois enregistrements de suite.
    let heavy = std::fs::read(std::path::Path::new(&dir).join("perf-landmarks.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|marks| marks["heavyDocument"].as_str().map(str::to_owned));
    if let Some(heavy) = &heavy {
        for _ in 0..3 {
            edit(heavy);
            pass("Passage qui publie une modification du document de 2 000 blocs");
        }
    }
    pass("Passage sans changement, documents en Yjs");
    // Revue complète des journaux de l'appareil (premier passage dans un dossier, puis au plus une
    // fois par heure) : la date de la dernière est reculée.
    // La première revue relit les journaux écrits depuis la précédente (ici les 4 700 que la
    // migration vient de publier) ; la suivante, seulement ceux qui ont changé entre-temps.
    let review = || {
        let store = store.lock().expect("base");
        if let Some(mut checks) = store.get_setting("sync.journalChecks").expect("réglage") {
            checks["reviewedAt"] = serde_json::json!(0);
            store.set_setting("sync.journalChecks", &checks).expect("réglage");
        }
    };
    review();
    pass("Revue des journaux de l'appareil, après la migration");
    review();
    pass("Revue des journaux de l'appareil, rien de changé");
    // Journal du document de 2 000 blocs abîmé puis réparé : porté à 40 fichiers, son deuxième
    // fichier abîmé, un passage le répare (instantané) ; les suivants lisent les fichiers laissés
    // sous l'instantané et vérifient qu'ils n'apportent rien (`Journal::reads_through`), jusqu'au
    // compactage suivant.
    if let Some(heavy) = &heavy {
        let journal = vault_dir
            .join("devices")
            .join(options.device)
            .join("docs")
            .join(vault.file_name("doc", heavy));
        let count = || {
            std::fs::read_dir(&journal)
                .map(|d| {
                    d.flatten()
                        .filter(|f| !f.file_name().to_string_lossy().starts_with('s'))
                        .count()
                })
                .unwrap_or(0)
        };
        while count() < 40 {
            edit(heavy);
            sync(&store, &options).expect("synchronisation");
        }
        let second = journal.join(format!("{:016x}.enc", 2));
        let mut bytes = std::fs::read(&second).expect("deuxième fichier");
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).expect("abîmé");
        edit(heavy);
        pass("Passage qui publie le document de 2 000 blocs et répare son journal (40 fichiers)");
        for _ in 0..3 {
            edit(heavy);
            pass("Passage qui publie le document de 2 000 blocs, journal réparé (39 fichiers sous l'instantané)");
        }
    }
    let marks = std::fs::read(std::path::Path::new(&dir).join("perf-landmarks.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .unwrap_or_default();
    // Un tracé dans le carnet de 200 pages : le repère des lignes du tableau blanc. Une page
    // dont la date a changé est relue en entier par le passage, pour comparer son empreinte.
    if let Some(notebook) = marks["heavyNotebook"].as_str() {
        for n in 0..2 {
            {
                let store = store.lock().expect("base");
                let mut content = store.get_page(notebook).expect("carnet").content;
                content["pages"][1]["strokes"]
                    .as_array_mut()
                    .expect("tracés")
                    .push(serde_json::json!({
                        "id": format!("perf-sync-{n}"), "tool": "pen", "color": "currentColor", "size": 3,
                        "points": [{ "x": 10, "y": 10 + n, "p": 0.5 }, { "x": 80, "y": 40, "p": 0.5 }]
                    }));
                let patch = inkoi_core::PagePatch {
                    content: Some(content),
                    ..Default::default()
                };
                store.update_page(notebook, patch).expect("tracé");
            }
            pass("Passage qui publie un tracé du carnet de 200 pages");
        }
    }
    // Tableau blanc de référence (ADR 0023), si la base en porte un : ses états (l'enveloppe et
    // un par région) sont amorcés et publiés par le premier passage, comptés dans tous les
    // passages sans changement ; un tracé ne publie que l'état de sa région.
    let board = marks["heavyWhiteboard"].as_str().map(str::to_owned);
    if let Some(board) = &board {
        let states = {
            let store = store.lock().expect("base");
            let ids = store.doc_state_ids().expect("états");
            ids.iter()
                .filter(|id| inkoi_core::ydoc::route_state(id).owner == *board)
                .count()
        };
        for n in 0..2 {
            let write = inkoi_core::whiteboard::WhiteboardWrite {
                items: vec![serde_json::json!({
                    "id": format!("perf-sync-{n}"), "type": "stroke", "tool": "pen", "color": "currentColor",
                    "size": 3, "points": [{ "x": 600, "y": 600 + n, "p": 0.5 }, { "x": 680, "y": 640, "p": 0.5 }]
                })],
                ..Default::default()
            };
            store
                .lock()
                .expect("base")
                .whiteboard_write(board, write)
                .expect("tracé");
            pass(&format!(
                "Passage qui publie un tracé du tableau blanc ({states} états)"
            ));
        }
        // Un post-it modifié : il vit dans l'état de l'enveloppe, avec tous les objets qui ne sont
        // pas des tracés (amendement du 8 décembre 2026) ; seule la modification part au journal.
        let note = {
            let store = store.lock().expect("base");
            let content = store.get_page(board).expect("tableau").content;
            let items = content["items"].as_array().cloned().unwrap_or_default();
            items.into_iter().find(|item| item["type"] == "note")
        };
        if let Some(mut note) = note {
            for n in 0..2 {
                note["text"] = serde_json::json!(format!("mesure {n}"));
                let write = inkoi_core::whiteboard::WhiteboardWrite {
                    items: vec![note.clone()],
                    ..Default::default()
                };
                store
                    .lock()
                    .expect("base")
                    .whiteboard_write(board, write)
                    .expect("post-it");
                pass("Passage qui publie un post-it modifié du tableau blanc");
            }
        }
        // Un appareil resté sur une version d'avant republie la version de page du tableau, sans
        // `yjs` (sa copie figée), puis renomme le tableau : pour ce tableau tenu en Yjs ici, ces
        // versions n'apportent que leurs métadonnées. Le passage lit quand même le tableau entier
        // une fois, pour son empreinte et la version qu'il pourrait avoir à publier.
        let name = format!("{}.enc", vault.file_name("page", board));
        let published = vault_dir.join("devices").join(options.device).join("pages").join(&name);
        let record = std::fs::read(&published).ok().and_then(|bytes| {
            inkoi_sync::record::open_json::<inkoi_sync::record::PageRecord>(&vault, "page", &bytes).ok()
        });
        if let Some(mut record) = record {
            let older = "fedcba9876543210fedcba9876543210";
            let dir = vault_dir.join("devices").join(older).join("pages");
            std::fs::create_dir_all(&dir).expect("dossier de l'appareil d'avant");
            record.device = older.to_owned();
            record.yjs = false;
            let publish = |record: &mut inkoi_sync::record::PageRecord, n: u64| {
                record.vv.insert(older.to_owned(), n);
                let sealed = inkoi_sync::record::seal_json(&vault, "page", record).expect("version");
                std::fs::write(dir.join(&name), sealed).expect("version de l'appareil d'avant");
            };
            publish(&mut record, 1);
            pass("Passage qui reçoit la copie figée du tableau blanc, republiée par un appareil d'avant");
            if let Some(page) = record.page.as_mut() {
                page.title = format!("{} (renommé)", page.title);
                page.updated_at += std::time::Duration::from_secs(1);
            }
            publish(&mut record, 2);
            pass("Passage qui reçoit le titre du tableau blanc changé par un appareil d'avant");
        }
    }
    let idle = pass("Passage sans changement, documents en Yjs");
    decor_library(&store, &options, &pass);
    println!(
        "\nCible du passage sans changement : 300 ms → {}",
        if idle <= 300.0 { "✅" } else { "❌" }
    );
}

/// Fichiers du dossier de cet appareil dans le coffre, avec leur date et leur taille : ce qu'un
/// passage a réécrit se voit à leur comparaison.
fn own_files(root: &std::path::Path) -> std::collections::BTreeMap<std::path::PathBuf, (std::time::SystemTime, u64)> {
    fn visit(
        dir: &std::path::Path,
        found: &mut std::collections::BTreeMap<std::path::PathBuf, (std::time::SystemTime, u64)>,
    ) {
        for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let path = entry.path();
            match entry.metadata() {
                Ok(meta) if meta.is_dir() => visit(&path, found),
                Ok(meta) => {
                    found.insert(path, (meta.modified().expect("date"), meta.len()));
                }
                Err(_) => {}
            }
        }
    }
    let mut found = Default::default();
    visit(root, &mut found);
    found
}

/// Bibliothèque des décors (#665) : 5 000 images dans le réglage `decor.library`, la taille
/// maximale. Le passage qui suit son écriture, puis des passages sans changement : ils ne doivent
/// réécrire aucun fichier du coffre. Si cette version publie la bibliothèque, celle d'un second
/// appareil (copie du fichier publié) est ensuite lue une fois, puis plus.
fn decor_library(store: &Mutex<SqliteStore>, options: &SyncOptions, pass: &dyn Fn(&str) -> f64) {
    let images: Vec<serde_json::Value> = (0..5000)
        .map(|n| {
            serde_json::json!({
                "id": format!("00000000-0000-4000-8000-{n:012}.png"),
                "name": format!("Sticker {n}"),
                "kind": "png",
                "collection": format!("Collection {}", n / 500),
                "tags": ["Fleurs", format!("Planche {}", n / 50)],
                "hash": format!("{n:016x}"),
                "origin": "files",
            })
        })
        .collect();
    store
        .lock()
        .expect("base")
        .set_setting("decor.library", &serde_json::Value::Array(images))
        .expect("bibliothèque");
    let own = options.root.join("devices").join(options.device);
    // Les fichiers des autres appareils écrits plus haut (copie figée du tableau blanc) sont
    // relus à chaque passage pendant deux minutes : vieillis, pour mesurer un passage ordinaire.
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
    for path in own_files(&options.root.join("devices")).keys() {
        if !path.starts_with(&own) {
            let _ = std::fs::File::options()
                .write(true)
                .open(path)
                .and_then(|f| f.set_modified(old));
        }
    }
    pass("Passage sans changement, fichiers des autres appareils anciens");
    pass("Passage qui suit l'écriture de la bibliothèque des décors (5 000 images)");
    let idle = |label: &str| {
        let before = own_files(&own);
        pass(label);
        let after = own_files(&own);
        let rewritten = after
            .iter()
            .filter(|(path, stamp)| before.get(*path) != Some(stamp))
            .count();
        println!("|   ↳ fichiers de l'appareil réécrits | {rewritten} | |");
    };
    for _ in 0..3 {
        idle("Passage sans changement, bibliothèque de 5 000 images");
    }
    let published = own.join("decor-library.enc");
    if published.is_file() {
        let other = options.root.join("devices").join("fedcba9876543210fedcba9876543211");
        std::fs::create_dir_all(&other).expect("dossier d'un second appareil");
        std::fs::copy(&published, other.join("decor-library.enc")).expect("bibliothèque d'un second appareil");
        pass("Passage qui lit la bibliothèque d'un second appareil (5 000 images)");
        // Les dates d'un partage réseau peuvent être à la seconde : un fichier récent est relu.
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
        std::fs::File::options()
            .write(true)
            .open(other.join("decor-library.enc"))
            .and_then(|f| f.set_modified(old))
            .expect("date reculée");
        pass("Passage qui la relit une fois (date changée)");
        for _ in 0..3 {
            idle("Passage sans changement, deux bibliothèques de 5 000 images");
        }
    }
    library_operations(store);
}

/// Cœur seul, bibliothèque de 5 000 images : ce que coûte la vérification d'un passage sans
/// changement (vue relue et comparée), et une opération de l'interface (registre relu, réécrit).
fn library_operations(store: &Mutex<SqliteStore>) {
    use inkoi_core::decor_library::{LibraryChange, LibraryImage};
    let median = |mut times: Vec<f64>| {
        times.sort_by(f64::total_cmp);
        (times[times.len() / 2], times[0], times[times.len() - 1])
    };
    let timed = |f: &mut dyn FnMut(usize)| {
        median(
            (0..11)
                .map(|n| {
                    let start = Instant::now();
                    f(n);
                    start.elapsed().as_secs_f64() * 1000.0
                })
                .collect(),
        )
    };
    let print = |label: &str, (mid, low, high): (f64, f64, f64)| {
        println!("| {label} | {mid:.1} | de {low:.1} à {high:.1} (11 fois) |");
    };
    let store = store.lock().expect("base");
    print(
        "Bibliothèque : vérification sans changement (cœur)",
        timed(&mut |_| {
            store
                .decor_library_merge(&[], chrono::Utc::now())
                .expect("vérification");
        }),
    );
    // Pleine (5 000), elle refuse un ajout : des images en sortent d'abord.
    print(
        "Bibliothèque : opération qui retire une image",
        timed(&mut |n| {
            let ids = vec![format!("00000000-0000-4000-8000-{n:012}.png")];
            store
                .decor_library_change(&LibraryChange::Remove { ids }, chrono::Utc::now())
                .expect("retrait");
        }),
    );
    print(
        "Bibliothèque : opération qui ajoute une image",
        timed(&mut |n| {
            let image = LibraryImage {
                id: format!("00000000-0000-4000-9000-{n:012}.png"),
                name: format!("Ajoutée {n}"),
                kind: "png".into(),
                collection: Some("Ajouts".into()),
                tags: vec![],
                hash: Some(format!("{:016x}", 900_000 + n)),
                origin: Some("files".into()),
            };
            let changed = store
                .decor_library_change(&LibraryChange::Add { images: vec![image] }, chrono::Utc::now())
                .expect("ajout");
            assert_eq!(changed.added, 1);
        }),
    );
}
