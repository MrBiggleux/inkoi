//! Sonde de #665, gardée pour mémoire : ce que fait **le code d'avant la synchronisation de la
//! bibliothèque des décors** (commit `e428cd9`, version 0.2.0-beta.14) devant le fichier
//! `devices/<appareil>/decor-library.enc` qu'écrit un appareil à jour. Elle a été exécutée sur ce
//! commit et n'est pas compilée ici : le code d'après connaît ce fichier.
//!
//! ```text
//! git worktree add /tmp/avant e428cd9 && cd /tmp/avant && git submodule update --init
//! cp <dépôt>/crates/inkoi-sync/tests/fixtures/sonde_decors_avant.rs crates/inkoi-sync/tests/
//! cargo test -p inkoi-sync --test sonde_decors_avant -- --nocapture
//! ```
//!
//! L'appareil observé tourne sur le code d'avant. L'appareil « à jour » y est joué par ce qu'il
//! écrit dans le coffre : une page ordinaire, sa bibliothèque (scellée sous la nature
//! `decor-library`, `docs/SYNC-FORMAT.md` § 12) et une image de la bibliothèque en pièce jointe.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, SqliteStore};
use inkoi_sync::record::seal_json;
use inkoi_sync::relocate::{complete_vault, copy_vault, remove_vault, CopyHooks};
use inkoi_sync::{create_vault, foreign_files, read_header, sync, SyncOptions, SyncReport, Vault};
use serde_json::json;
use tempfile::TempDir;

const STICKER: &str = "0d9c6a47-3c55-4d2c-9a43-5b1f0c7e2a11.png";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    files: TempDir,
}

impl Device {
    fn new(n: u8, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:0>32}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
            files: TempDir::new().unwrap(),
        }
    }

    fn sync(&self, root: &Path) -> SyncReport {
        sync(
            &self.store,
            &SyncOptions {
                root,
                vault: &self.vault,
                device: &self.id,
                device_name: "Appareil de test",
                attachments: Some(self.files.path()),
            },
        )
        .unwrap()
    }
}

#[test]
fn le_code_d_avant_ignore_la_bibliotheque_des_decors() {
    let folder = TempDir::new().unwrap();
    let root = folder.path().join("Coffre");
    let vault = create_vault(&root, "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let old = Device::new(1, &root, &key);
    let new = Device::new(2, &root, &key);

    // L'appareil à jour : une page, une image en pièce jointe, sa bibliothèque.
    new.store
        .lock()
        .unwrap()
        .create_page(NewPage {
            parent_id: None,
            title: "Page d'un appareil à jour".into(),
            icon: None,
            kind: PageKind::Folder,
        })
        .unwrap();
    std::fs::write(new.files.path().join(STICKER), b"\x89PNG fabrique").unwrap();
    new.sync(&root);
    let library = json!({
        "format": 1,
        "entries": [{
            "key": "h:00112233445566aa",
            "added": { "at": 1_765_000_000_000_i64, "seq": 0 },
            "id": STICKER,
            "kind": "png",
            "fields": { "at": 1_765_000_000_000_i64, "seq": 0, "name": "Fougère", "collection": "Stickers" }
        }]
    });
    let file = root.join("devices").join(&new.id).join("decor-library.enc");
    std::fs::write(&file, seal_json(&new.vault, "decor-library", &library).unwrap()).unwrap();

    // L'appareil d'avant : il synchronise comme d'habitude, sans compter le fichier illisible.
    let report = old.sync(&root);
    println!("compte rendu : {report:?}");
    assert_eq!(report.received, 1);
    assert_eq!((report.unreadable, report.not_downloaded, report.newer), (0, 0, 0));
    assert_eq!(report.attachments_received, 1, "l'image arrive comme toute pièce jointe");
    let again = old.sync(&root);
    assert_eq!((again.received, again.unreadable), (0, 0));

    // Il le signale parmi les fichiers étrangers, sans rien supprimer.
    let foreign = foreign_files(&root);
    println!("fichiers étrangers : {foreign:?}");
    assert_eq!(foreign.sample, vec![format!("devices/{}/decor-library.enc", new.id)]);
    assert!(file.is_file());

    // Déplacer le coffre : il est copié, et l'ancien dossier ne part qu'une fois couvert.
    let moved = folder.path().join("Nouveau");
    copy_vault(&root, &moved, &old.vault, &CopyHooks::default()).unwrap();
    let copied = moved.join("devices").join(&new.id).join("decor-library.enc");
    assert_eq!(std::fs::read(&copied).unwrap(), std::fs::read(&file).unwrap());
    complete_vault(&root, &moved, &old.vault, &CopyHooks::default()).unwrap();
    remove_vault(&root, &moved, &old.vault, &CopyHooks::default()).unwrap();
    assert!(copied.is_file());

    // L'image arrivée n'est citée par rien chez lui : la fenêtre « Pièces jointes » la donnera
    // pour orpheline au bout du délai habituel (c'est le risque que ferme #665).
    let inventory = old.store.lock().unwrap().attachment_inventory(old.files.path()).unwrap();
    println!("inventaire : {:?}", inventory.files.iter().map(|f| (&f.id, f.cited)).collect::<Vec<_>>());
    assert_eq!(inventory.files.len(), 1);
    assert_eq!(inventory.files[0].cited, 0);
}
