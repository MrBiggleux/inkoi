//! Journal verrouillable synchronisé (#111) : la clé voyage sous ses enveloppes, les entrées
//! restent scellées dans le coffre, deux modifications simultanées donnent une copie lisible.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PageMetaPatch, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

const PHRASE: &str = "cheval correct agrafe";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(n: u8, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:0>32}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
            attachments: TempDir::new().unwrap(),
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
                attachments: Some(self.attachments.path()),
            },
        )
        .unwrap()
    }

    fn with<T>(&self, f: impl FnOnce(&SqliteStore) -> T) -> T {
        f(&self.store.lock().unwrap())
    }

    fn write(&self, id: &str, text: &str) {
        std::thread::sleep(std::time::Duration::from_millis(5));
        self.with(|s| {
            s.update_page(
                id,
                PagePatch {
                    content: Some(doc(text)),
                    ..Default::default()
                },
            )
            .unwrap()
        });
    }
}

fn doc(text: &str) -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
}

/// Tout le texte des fichiers du coffre.
fn vault_text(root: &Path) -> String {
    fn walk(dir: &Path, out: &mut Vec<u8>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, out);
            } else {
                out.extend(std::fs::read(&path).unwrap());
            }
        }
    }
    let mut all = Vec::new();
    walk(root, &mut all);
    String::from_utf8_lossy(&all).into_owned()
}

#[test]
fn a_locked_journal_travels_sealed_and_opens_with_the_same_passphrase() {
    let folder = TempDir::new().unwrap();
    let root = folder.path();
    let vault = create_vault(root, "phrase du coffre", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, root, &key);
    let b = Device::new(2, root, &key);

    // A : une entrée, puis le verrouillage.
    let id = a.with(|s| {
        let id = s
            .create_page(NewPage {
                parent_id: None,
                title: "Mardi secret".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id;
        s.update_page_meta(
            &id,
            PageMetaPatch {
                appearance: Some(Some(json!({ "journal": { "date": "2026-11-22", "mood": 5 } }))),
                ..Default::default()
            },
        )
        .unwrap();
        s.journal_enable(PHRASE, "fr").unwrap();
        id
    });
    a.write(&id, "Rendez-vous à Kyoto");
    a.sync(root);
    b.sync(root);

    // B : la clé est arrivée, fermée ; la phrase de A l'ouvre.
    let status = b.with(|s| s.journal_status().unwrap());
    assert!(status.enabled && !status.unlocked);
    assert!(b.with(|s| s.get_page(&id)).is_err());
    b.with(|s| s.journal_unlock(PHRASE).unwrap());
    let read = b.with(|s| s.get_page(&id).unwrap());
    assert_eq!(read.title, "Mardi secret");
    assert_eq!(read.content, doc("Rendez-vous à Kyoto"));
    assert_eq!(
        b.with(|s| s.page_meta(&id).unwrap()).appearance.unwrap()["journal"]["mood"],
        5
    );

    // En même temps sur les deux appareils : une copie en conflit, lisible, marquée.
    a.with(|s| s.journal_unlock(PHRASE).unwrap_or(()));
    a.write(&id, "Version de A");
    b.write(&id, "Version de B");
    a.sync(root);
    b.sync(root);
    a.sync(root);
    for device in [&a, &b] {
        let pages = device.with(|s| s.list_pages().unwrap());
        let copy = pages
            .iter()
            .find(|p| p.title.ends_with(CONFLICT_SUFFIX))
            .expect("copie en conflit");
        assert_eq!(copy.title, format!("Mardi secret{CONFLICT_SUFFIX}"));
        let texts: Vec<Value> = [id.as_str(), copy.id.as_str()]
            .iter()
            .map(|p| device.with(|s| s.get_page(p).unwrap().content))
            .collect();
        assert!(texts.contains(&doc("Version de A")) && texts.contains(&doc("Version de B")));
    }

    // Nouvelle phrase sur A : elle ouvre le journal de B après la synchronisation.
    a.with(|s| s.journal_change_passphrase("nouvelle phrase").unwrap());
    a.sync(root);
    b.sync(root);
    b.with(|s| s.journal_lock().unwrap());
    assert!(b.with(|s| s.journal_unlock(PHRASE)).is_err());
    b.with(|s| s.journal_unlock("nouvelle phrase").unwrap());

    // Rien du journal n'est lisible dans le coffre.
    let text = vault_text(root);
    for secret in ["Kyoto", "Mardi secret", "Version de"] {
        assert!(!text.contains(secret), "« {secret} » lisible dans le coffre");
    }
}
