//! Retraits de pièces jointes entre appareils (M2.3, ADR 0020) : un fichier retiré ne revient pas
//! depuis un autre appareil, et n'est jamais retiré d'un appareil où une page le cite encore.

use std::path::Path;
use std::sync::Mutex;

use chrono::{DateTime, Duration, Utc};
use inkoi_core::citations::{ASIDE_DAYS, ORPHAN_AFTER_DAYS};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::record::seal_attachment;
use inkoi_sync::{create_vault, foreign_files, read_header, sync, SyncOptions, SyncReport, Vault};
use serde_json::json;
use tempfile::TempDir;

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(name: &str, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{:0>32}", name.bytes().map(|b| format!("{b:02x}")).collect::<String>()),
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

    fn has(&self, id: &str) -> bool {
        self.attachments.path().join(id).is_file()
    }

    /// Une page qui cite `id` (un tableur : son contenu est cherché tel quel).
    fn cite(&self, id: &str) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Cite".into(),
                icon: None,
                kind: PageKind::Spreadsheet,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({ "v": id })),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    }

    /// Met `id` de côté, puis le retire à l'échéance.
    fn remove(&self, id: &str) {
        let store = self.store.lock().unwrap();
        let report = store
            .attachments_set_aside_at(self.attachments.path(), &[id.to_owned()], settled())
            .unwrap();
        assert_eq!(report.ids, vec![id.to_owned()], "orpheline ici");
        let purged = store.attachments_purge_due_at(self.attachments.path(), due()).unwrap();
        assert_eq!(purged.removed, vec![id.to_owned()]);
    }

    fn aside(&self, id: &str) -> Option<bool> {
        let store = self.store.lock().unwrap();
        let inventory = store
            .attachment_inventory_at(self.attachments.path(), settled())
            .unwrap();
        inventory
            .files
            .into_iter()
            .find(|f| f.id == id)
            .and_then(|f| f.aside)
            .map(|a| a.received)
    }
}

fn settled() -> DateTime<Utc> {
    Utc::now() + Duration::days(ORPHAN_AFTER_DAYS + 1)
}

fn due() -> DateTime<Utc> {
    settled() + Duration::days(ASIDE_DAYS)
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new("pc", folder.path(), &key);
    let b = Device::new("portable", folder.path(), &key);
    (folder, a, b)
}

fn in_vault(device: &Device, root: &Path, id: &str) -> bool {
    root.join("attachments")
        .join(format!("{}.enc", device.vault.file_name("attachment", id)))
        .is_file()
}

/// Un fichier écrit sur `a`, partagé avec `b`.
fn shared(root: &Path, a: &Device, b: &Device) -> String {
    let id = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(a.attachments.path().join(&id), b"image").unwrap();
    a.sync(root);
    b.sync(root);
    assert!(b.has(&id) && in_vault(a, root, &id));
    id
}

#[test]
fn a_removed_file_does_not_come_back() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    assert!(!a.has(&lost));
    a.sync(root);
    assert!(!in_vault(&a, root, &lost), "copie du coffre effacée");
    // La liste n'est pas un fichier étranger.
    assert_eq!(foreign_files(root).total, 0);
    // Sur l'autre appareil, rien ne la cite : mise de côté (retrait reçu), pas remise au coffre.
    let report = b.sync(root);
    assert_eq!(report.attachments_set_aside, 1);
    assert_eq!(report.attachments_sent, 0);
    assert!(b.has(&lost));
    assert_eq!(b.aside(&lost), Some(true));
    assert!(!in_vault(&a, root, &lost));
    // Et le premier ne la reçoit pas de nouveau.
    a.sync(root);
    assert!(!a.has(&lost));
}

#[test]
fn a_file_still_cited_elsewhere_stays_and_returns_to_the_vault() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let photo = shared(root, &a, &b);
    // Le portable la cite, hors ligne ; le PC ne le sait pas et la retire.
    b.cite(&photo);
    a.remove(&photo);
    a.sync(root);
    assert!(!in_vault(&a, root, &photo));
    // Le portable la garde, et la remet au coffre.
    let report = b.sync(root);
    assert_eq!(report.attachments_set_aside, 0);
    assert!(b.has(&photo));
    assert_eq!(b.aside(&photo), None);
    assert!(in_vault(&a, root, &photo), "remise au coffre");
    // Le PC reçoit la page qui la cite, et le fichier avec elle.
    a.sync(root);
    assert!(a.has(&photo));
    // Un passage de plus : rien ne bouge.
    let again = b.sync(root);
    assert_eq!((again.attachments_sent, again.attachments_set_aside), (0, 0));
    assert!(a.has(&photo) && b.has(&photo));
}

#[test]
fn an_old_device_republishing_brings_nothing_back() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    a.sync(root);
    // Une ancienne version d'Inkoi ne lit pas la liste : elle remet sa copie au coffre.
    std::fs::write(
        root.join("attachments")
            .join(format!("{}.enc", a.vault.file_name("attachment", &lost))),
        seal_attachment(&a.vault, &lost, b"image").unwrap(),
    )
    .unwrap();
    let report = a.sync(root);
    assert_eq!(report.attachments_received, 0);
    assert!(!a.has(&lost), "rien ne la cite ici : elle ne revient pas");
    // La copie remise reste au coffre : le retrait n'efface qu'une fois.
    assert!(in_vault(&a, root, &lost));
    // Un nouvel appareil ne la télécharge pas non plus.
    let c = Device::new("tablette", root, &a.vault.master_key());
    c.sync(root);
    assert!(!c.has(&lost));
}

#[test]
fn a_received_removal_is_applied_once() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    a.sync(root);
    b.sync(root);
    assert_eq!(b.aside(&lost), Some(true));
    // « Remettre » sur le portable : le passage suivant ne la remet pas de côté.
    assert_eq!(
        b.store
            .lock()
            .unwrap()
            .attachments_restore(std::slice::from_ref(&lost))
            .unwrap(),
        1
    );
    b.cite("une autre page, pour changer la base");
    let report = b.sync(root);
    assert_eq!(report.attachments_set_aside, 0);
    assert_eq!(b.aside(&lost), None);
    assert!(b.has(&lost));
    // Rien ne la cite : elle n'est pas remise au coffre pour autant.
    assert!(!in_vault(&a, root, &lost));
}
