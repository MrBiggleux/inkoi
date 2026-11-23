//! Espaces entre appareils (E1.5, ADR 0017 §4) : créés, renommés, supprimés quand ils sont vides,
//! et l'espace de chaque page racine voyage avec sa version.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, NewSpace, PageKind, SpacePatch, SqliteStore, PERSONAL_SPACE};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault};
use tempfile::TempDir;

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
}

impl Device {
    fn new(name: &str, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{:0>32}", name.bytes().map(|b| format!("{b:02x}")).collect::<String>()),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
        }
    }

    fn sync(&self, root: &Path) -> SyncReport {
        tick();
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

    fn page(&self, title: &str, parent: Option<&str>) -> String {
        tick();
        self.store
            .lock()
            .unwrap()
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
                title: title.into(),
                icon: None,
                kind: PageKind::Folder,
            })
            .unwrap()
            .id
    }

    fn space_of(&self, page: &str) -> String {
        self.store.lock().unwrap().page_space(page).unwrap()
    }

    fn spaces(&self) -> Vec<(String, String)> {
        let mut list: Vec<(String, String)> = self
            .store
            .lock()
            .unwrap()
            .list_spaces()
            .unwrap()
            .into_iter()
            .map(|s| (s.id, s.name))
            .collect();
        list.sort();
        list
    }
}

/// Les dates départagent les modifications : deux ne partagent pas la même.
fn tick() {
    std::thread::sleep(std::time::Duration::from_millis(5));
}

#[test]
fn spaces_and_page_spaces_travel_between_devices() {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new("pc", folder.path(), &key);
    let b = Device::new("portable", folder.path(), &key);

    // A : un espace « Travail », une branche rangée dedans.
    let work = a
        .store
        .lock()
        .unwrap()
        .create_space(NewSpace {
            name: "Travail".into(),
            ..NewSpace::default()
        })
        .unwrap()
        .id;
    let project = a.page("Projet", None);
    let tasks = a.page("Tâches", Some(&project));
    a.store.lock().unwrap().move_page_to_space(&project, &work).unwrap();
    a.sync(folder.path());

    // B les reçoit : l'espace, puis la branche dedans.
    let report = b.sync(folder.path());
    assert!(report.spaces_changed);
    assert_eq!(b.spaces(), a.spaces());
    assert_eq!((b.space_of(&project), b.space_of(&tasks)), (work.clone(), work.clone()));

    // B le renomme ; A reçoit le nouveau nom.
    tick();
    b.store
        .lock()
        .unwrap()
        .update_space(
            &work,
            SpacePatch {
                name: Some("Bureau".into()),
                ..SpacePatch::default()
            },
        )
        .unwrap();
    b.sync(folder.path());
    assert!(a.sync(folder.path()).spaces_changed);
    assert_eq!(a.store.lock().unwrap().get_space(&work).unwrap().name, "Bureau");

    // A ramène la branche dans « Personnel » : B suit.
    tick();
    a.store
        .lock()
        .unwrap()
        .move_page_to_space(&project, PERSONAL_SPACE)
        .unwrap();
    assert_eq!(a.sync(folder.path()).sent, 1);
    b.sync(folder.path());
    assert_eq!(b.space_of(&tasks), PERSONAL_SPACE);

    // A supprime « Bureau », vide partout : B le supprime aussi.
    tick();
    a.store.lock().unwrap().delete_space(&work).unwrap();
    a.sync(folder.path());
    assert!(b.sync(folder.path()).spaces_changed);
    assert!(!b.spaces().iter().any(|(id, _)| id == &work));

    // Un espace qui a des pages sur B n'est jamais supprimé par A : il revient partout.
    let book = a
        .store
        .lock()
        .unwrap()
        .create_space(NewSpace {
            name: "Livre".into(),
            ..NewSpace::default()
        })
        .unwrap()
        .id;
    a.sync(folder.path());
    b.sync(folder.path());
    let chapter = b.page("Chapitre", None);
    b.store.lock().unwrap().move_page_to_space(&chapter, &book).unwrap();
    tick();
    a.store.lock().unwrap().delete_space(&book).unwrap();
    a.sync(folder.path());
    b.sync(folder.path());
    assert!(b.spaces().iter().any(|(id, _)| id == &book));
    assert_eq!(b.space_of(&chapter), book);
    a.sync(folder.path());
    assert!(a.spaces().iter().any(|(id, _)| id == &book));
    assert_eq!(a.space_of(&chapter), book);

    // Tout est en place : plus rien à envoyer.
    assert_eq!(a.sync(folder.path()).sent, 0);
    assert_eq!(b.sync(folder.path()).sent, 0);
    assert_eq!(a.spaces(), b.spaces());
}
