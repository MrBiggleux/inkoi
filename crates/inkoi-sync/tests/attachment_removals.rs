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

// ------------------------------------------------------------------------------------------
// Relecture de la PR 543 : sondes et mutations devenues des essais

fn vault_file(device: &Device, root: &Path, id: &str) -> std::path::PathBuf {
    root.join("attachments")
        .join(format!("{}.enc", device.vault.file_name("attachment", id)))
}

fn try_sync(device: &Device, root: &Path) -> inkoi_sync::Result<SyncReport> {
    sync(
        &device.store,
        &SyncOptions {
            root,
            vault: &device.vault,
            device: &device.id,
            device_name: "Appareil de test",
            attachments: Some(device.attachments.path()),
        },
    )
}

impl Device {
    /// Une ligne de base dont la cellule « Fichiers » cite `id`.
    fn cite_in_row(&self, id: &str) {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Base".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap();
        let content = json!({
            "properties": [
                { "id": "t", "name": "Nom", "type": "title" },
                { "id": "f", "name": "Fichiers", "type": "files" }
            ],
            "rows": [{ "id": "r1", "cells": { "t": "Ligne", "f": [{ "ref": id, "name": "x.png" }] } }],
            "views": [], "activeViewId": "v"
        });
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    /// Une entrée du journal scellée, puis le journal verrouillé : ce que rien d'autre ne cite
    /// devient « inconnu ».
    fn lock_journal(&self) {
        let store = self.store.lock().unwrap();
        let entry = store
            .create_page(NewPage {
                parent_id: None,
                title: "Lundi".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        store
            .update_page_meta(
                &entry.id,
                inkoi_core::PageMetaPatch {
                    appearance: Some(Some(json!({ "journal": { "date": "2026-12-01" } }))),
                    ..Default::default()
                },
            )
            .unwrap();
        store.journal_enable("une phrase longue et secrète", "fr").unwrap();
        store.journal_lock().unwrap();
    }
}

/// Sonde 1, de bout en bout : retirée ici, mais une page reçue dans le même passage la cite. Le
/// retrait sort de la liste, la copie du coffre reste, et le fichier redescend.
#[test]
fn a_removal_cited_again_by_a_page_received_in_the_same_pass_is_withdrawn() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let photo = shared(root, &a, &b);
    let page = b.cite(&photo);
    b.sync(root);
    // Le PC n'a pas encore reçu la page : la pièce jointe y est orpheline, et il la retire.
    a.remove(&photo);
    assert!(!a.has(&photo));
    let report = a.sync(root);
    assert!(a.store.lock().unwrap().get_page(&page).is_ok(), "page reçue");
    assert!(in_vault(&a, root, &photo), "copie du coffre gardée");
    assert!(a.has(&photo), "fichier redescendu avec la page qui le cite");
    assert_eq!(report.attachments_received, 1);
    let store = a.store.lock().unwrap();
    assert!(
        store.attachments_removed_ids().unwrap().is_empty(),
        "retrait retiré de la liste"
    );
    assert!(store.attachments_vault_pending().unwrap().is_empty());
}

/// Sonde 3 : la copie du coffre ne s'efface pas. Le passage continue (les pages arrivent), l'échec
/// est compté, et l'effacement est refait au passage suivant.
#[cfg(unix)]
#[test]
fn a_vault_copy_that_cannot_be_deleted_does_not_stop_the_pass() {
    use std::os::unix::fs::PermissionsExt;
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    let page = b.cite("rien");
    b.sync(root);
    let dir = root.join("attachments");
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
    let result = try_sync(&a, root);
    std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
    let report = result.expect("le passage aboutit");
    assert_eq!(report.attachments_unremoved, 1);
    assert!(
        a.store.lock().unwrap().get_page(&page).is_ok(),
        "pages reçues malgré l'échec"
    );
    assert!(in_vault(&a, root, &lost));
    assert_eq!(
        a.store.lock().unwrap().attachments_vault_pending().unwrap(),
        vec![lost.clone()]
    );
    // Les droits rendus : effacée au passage suivant.
    let again = a.sync(root);
    assert_eq!(again.attachments_unremoved, 0);
    assert!(!in_vault(&a, root, &lost));
}

/// Mutation R3 : la liste ne s'écrit pas (dossier de l'appareil en lecture seule) : la copie du
/// coffre n'est pas effacée, sinon un autre appareil la verrait disparaître sans savoir pourquoi.
#[cfg(unix)]
#[test]
fn the_vault_copy_is_never_deleted_before_the_list_is_published() {
    use std::os::unix::fs::PermissionsExt;
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    let own = root.join("devices").join(&a.id);
    std::fs::set_permissions(&own, std::fs::Permissions::from_mode(0o555)).unwrap();
    let result = try_sync(&a, root);
    std::fs::set_permissions(&own, std::fs::Permissions::from_mode(0o755)).unwrap();
    assert!(result.is_err(), "liste non publiée : passage en échec");
    assert!(
        in_vault(&a, root, &lost),
        "copie gardée tant que la liste n'est pas publiée"
    );
}

/// Mutation R2 : sur l'autre appareil, journal verrouillé, le fichier est « inconnu » : gardé,
/// ni remis au coffre ni mis de côté ; le journal ouvert, le retrait s'applique.
#[test]
fn an_unknown_file_is_neither_returned_to_the_vault_nor_set_aside() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    b.lock_journal();
    a.remove(&lost);
    a.sync(root);
    let report = b.sync(root);
    assert_eq!((report.attachments_set_aside, report.attachments_sent), (0, 0));
    assert!(b.has(&lost));
    assert!(!in_vault(&a, root, &lost), "inconnu : pas remis au coffre");
    assert_eq!(b.aside(&lost), None);
    b.store
        .lock()
        .unwrap()
        .journal_unlock("une phrase longue et secrète")
        .unwrap();
    let report = b.sync(root);
    assert_eq!(report.attachments_set_aside, 1);
    assert!(!in_vault(&a, root, &lost));
}

/// Mutation R6 et point 5 : une citation nouvelle dans une ligne de base (pas une page) relance
/// le calcul ; la copie remise au coffre par un ancien appareil redescend alors.
#[test]
fn a_new_citation_in_a_row_brings_the_file_back() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let photo = shared(root, &a, &b);
    a.remove(&photo);
    a.sync(root);
    // Une ancienne version la remet au coffre ; rien ne la cite ici : elle ne descend pas.
    std::fs::write(
        vault_file(&a, root, &photo),
        seal_attachment(&a.vault, &photo, b"image").unwrap(),
    )
    .unwrap();
    a.sync(root);
    assert!(!a.has(&photo));
    a.cite_in_row(&photo);
    let report = a.sync(root);
    assert_eq!(report.attachments_received, 1);
    assert!(a.has(&photo));
}

/// Point 5 : un téléchargement illisible (copie en cours) est retenté au passage suivant, même si
/// rien n'a changé dans la base.
#[test]
fn an_unreadable_download_is_tried_again() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let photo = shared(root, &a, &b);
    a.remove(&photo);
    a.sync(root);
    a.cite_in_row(&photo);
    // Le client de synchronisation n'a copié qu'une partie de la copie remise.
    std::fs::write(vault_file(&a, root, &photo), b"copie partielle").unwrap();
    let report = a.sync(root);
    assert_eq!(report.attachments_received, 0);
    assert!(report.unreadable >= 1);
    std::fs::write(
        vault_file(&a, root, &photo),
        seal_attachment(&a.vault, &photo, b"image").unwrap(),
    )
    .unwrap();
    let report = a.sync(root);
    assert_eq!(report.attachments_received, 1);
    assert!(a.has(&photo));
    // Citée de nouveau ici : son retrait sort de la liste publiée.
    assert!(a.store.lock().unwrap().attachments_removed_ids().unwrap().is_empty());
}

/// #659 : la copie remise au coffre n'est pas encore téléchargée ici (rien que des zéros) : comptée
/// à part, rien n'est écrit ni mis de côté, et elle descend au passage suivant.
#[test]
fn a_download_not_yet_downloaded_is_counted_apart_and_tried_again() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let photo = shared(root, &a, &b);
    a.remove(&photo);
    a.sync(root);
    a.cite_in_row(&photo);
    let sealed = seal_attachment(&a.vault, &photo, b"image").unwrap();
    std::fs::write(vault_file(&a, root, &photo), vec![0u8; sealed.len()]).unwrap();
    let report = a.sync(root);
    assert_eq!(
        (report.attachments_received, report.not_downloaded, report.unreadable),
        (0, 1, 0),
        "{report:?}"
    );
    assert_eq!(report.attachments_set_aside, 0);
    assert!(!a.has(&photo));
    std::fs::write(vault_file(&a, root, &photo), &sealed).unwrap();
    let report = a.sync(root);
    assert_eq!((report.attachments_received, report.not_downloaded), (1, 0));
    assert!(a.has(&photo));
}

/// #659 : la liste des retraits d'un autre appareil n'est pas encore téléchargée : comptée à part,
/// le retrait attend, puis s'applique une fois la liste arrivée.
#[test]
fn a_removal_list_not_yet_downloaded_is_counted_and_applied_once_arrived() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.remove(&lost);
    a.sync(root);
    let list = root.join("devices").join(&a.id).join("attachments-removed.enc");
    let bytes = std::fs::read(&list).unwrap();
    std::fs::write(&list, vec![0u8; bytes.len()]).unwrap();
    let report = b.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (1, 0), "{report:?}");
    assert_eq!(report.attachments_set_aside, 0);
    assert!(b.has(&lost));
    std::fs::write(&list, &bytes).unwrap();
    let report = b.sync(root);
    assert_eq!(
        (report.not_downloaded, report.attachments_set_aside),
        (0, 1),
        "{report:?}"
    );
}

/// Mutation R7 : un identifiant reçu qui n'en est pas un (`../…`) est écarté : rien n'est lu,
/// mis de côté ni effacé hors du dossier des pièces jointes.
#[test]
fn a_forged_identifier_in_a_received_list_is_ignored() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let outside = b
        .attachments
        .path()
        .parent()
        .unwrap()
        .join(format!("hors-{}.png", uuid::Uuid::new_v4()));
    std::fs::write(&outside, b"ne pas toucher").unwrap();
    let forged = format!("../{}", outside.file_name().unwrap().to_string_lossy());
    let list = vec![inkoi_core::citations::cleanup::RemovedAttachment {
        id: forged.clone(),
        removed_at: Utc::now(),
    }];
    let own = root.join("devices").join(&a.id);
    std::fs::create_dir_all(&own).unwrap();
    std::fs::write(
        own.join("attachments-removed.enc"),
        inkoi_sync::record::seal_json(&a.vault, "attachments-removed", &list).unwrap(),
    )
    .unwrap();
    let report = b.sync(root);
    let aside = b.store.lock().unwrap().attachments_removals_seen().unwrap();
    std::fs::remove_file(&outside).ok();
    assert_eq!(report.attachments_set_aside, 0);
    assert!(!aside.contains(&forged));
}

/// Relecture de la PR 547 : la copie du coffre d'un retrait de cet appareil n'est pas effacée
/// tant qu'une source n'a pas été lue (journal verrouillé : une entrée la cite peut-être) ; elle
/// l'est une fois le journal ouvert, si rien ne la cite.
#[test]
fn the_vault_copy_waits_while_the_journal_is_locked() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let lost = shared(root, &a, &b);
    a.lock_journal();
    a.store
        .lock()
        .unwrap()
        .journal_unlock("une phrase longue et secrète")
        .unwrap();
    a.remove(&lost);
    a.store.lock().unwrap().journal_lock().unwrap();
    let report = a.sync(root);
    assert_eq!(report.attachments_unremoved, 0);
    assert!(in_vault(&a, root, &lost), "inconnue : la copie du coffre reste");
    assert_eq!(
        a.store.lock().unwrap().attachments_vault_pending().unwrap(),
        vec![lost.clone()]
    );
    assert!(!a.has(&lost));
    a.store
        .lock()
        .unwrap()
        .journal_unlock("une phrase longue et secrète")
        .unwrap();
    a.sync(root);
    assert!(!in_vault(&a, root, &lost), "journal ouvert, rien ne la cite : effacée");
    assert!(a.store.lock().unwrap().attachments_vault_pending().unwrap().is_empty());
}
