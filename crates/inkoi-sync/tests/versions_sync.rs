//! Versions nommées entre appareils (V1.6, ADR 0018 §6) : une version nommée sur un appareil
//! apparaît sur l'autre, son nom suit, et le coffre reste au format 2.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::versions::VersionOrigin;
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, foreign_files, read_header, sync, SyncOptions, SyncReport, Vault, VAULT_FORMAT};
use serde_json::{json, Value};
use tempfile::TempDir;

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
}

impl Device {
    fn new(n: u8, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
        }
    }

    fn sync(&self, root: &Path) -> SyncReport {
        // Dates de fichiers distinctes d'un passage à l'autre.
        std::thread::sleep(std::time::Duration::from_millis(5));
        sync(
            &self.store,
            &SyncOptions {
                root,
                vault: &self.vault,
                device: &self.id,
                device_name: "Appareil de test",
                attachments: None,
            },
        )
        .unwrap()
    }

    fn labels(&self, page: &str) -> Vec<Option<String>> {
        let store = self.store.lock().unwrap();
        store
            .list_versions(page)
            .unwrap()
            .into_iter()
            .map(|v| v.label)
            .collect()
    }
}

fn doc(text: &str) -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
}

fn files(dir: &Path) -> usize {
    walk(dir).len()
}

fn walk(dir: &Path) -> Vec<std::path::PathBuf> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    read.flatten()
        .flat_map(|e| {
            if e.path().is_dir() {
                walk(&e.path())
            } else {
                vec![e.path()]
            }
        })
        .collect()
}

#[test]
fn a_named_version_reaches_the_other_device() {
    let folder = TempDir::new().unwrap();
    let root = folder.path();
    let key = create_vault(root, "phrase de test", true).unwrap().master_key();
    let (a, b) = (Device::new(1, root, &key), Device::new(2, root, &key));

    let id = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Rapport".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(doc("première version")),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    };
    let named = a
        .store
        .lock()
        .unwrap()
        .create_version(&id, VersionOrigin::Manual, Some("Envoyé au client"))
        .unwrap();
    // Une version automatique, elle, reste sur l'appareil.
    a.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(doc("suite")),
                ..Default::default()
            },
        )
        .unwrap();
    a.store
        .lock()
        .unwrap()
        .create_version(&id, VersionOrigin::Auto, None)
        .unwrap();

    let sent = a.sync(root);
    assert_eq!(sent.versions_sent, 1);
    let versions_a = root.join("devices").join(&a.id).join("versions");
    assert_eq!(files(&versions_a), 1);

    // B reçoit la page, puis la version nommée, dans le même passage.
    let got = b.sync(root);
    assert_eq!(got.versions_received, 1);
    assert_eq!(b.labels(&id), [Some("Envoyé au client".to_owned())]);
    assert_eq!(
        b.store.lock().unwrap().get_version(&named.id).unwrap().page.content,
        doc("première version")
    );
    // Rien de neuf : rien n'est relu ni renvoyé ; B ne republie pas ce qu'il a reçu.
    assert_eq!((b.sync(root).versions_received, a.sync(root).versions_sent), (0, 0));
    assert_eq!(files(&root.join("devices").join(&b.id).join("versions")), 0);

    // Renommée sur A : le nom suit sur B.
    a.store
        .lock()
        .unwrap()
        .label_version(&named.id, Some("Version finale"))
        .unwrap();
    assert_eq!(a.sync(root).versions_sent, 1);
    b.sync(root);
    assert_eq!(b.labels(&id), [Some("Version finale".to_owned())]);

    // Nom retiré sur A : le fichier quitte le coffre, B garde sa copie (rien n'est perdu).
    a.store.lock().unwrap().label_version(&named.id, None).unwrap();
    a.sync(root);
    assert_eq!(files(&versions_a), 0);
    b.sync(root);
    assert_eq!(b.labels(&id), [Some("Version finale".to_owned())]);

    // Le coffre reste au format 2, et ses noms sont tous reconnus.
    assert_eq!(read_header(root).unwrap().unwrap().format, VAULT_FORMAT);
    assert_eq!(VAULT_FORMAT, 2);
    assert_eq!(foreign_files(root).total, 0);
}

#[test]
fn a_record_from_a_newer_version_is_left_aside() {
    let folder = TempDir::new().unwrap();
    let root = folder.path();
    let vault = create_vault(root, "phrase de test", true).unwrap();
    let key = vault.master_key();
    let b = Device::new(2, root, &key);
    // Fichier d'une version nommée écrit par une version plus récente d'Inkoi.
    let path = root
        .join("devices")
        .join(format!("{:032x}", 1))
        .join("versions")
        .join(vault.file_name("page", "p"))
        .join(format!("{}.enc", vault.file_name("version", "v")));
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(
        &path,
        inkoi_sync::record::seal_json(&vault, "version", &json!({ "format": 9 })).unwrap(),
    )
    .unwrap();
    let report = b.sync(root);
    assert_eq!((report.newer, report.versions_received), (1, 0));
}
