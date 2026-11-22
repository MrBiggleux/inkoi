//! Migration d'un coffre réel au format 1 vers le format 2 (#102).
//!
//! `fixtures/coffre-v1/` a été écrit par le code d'avant les documents en Yjs (commit `0d985d8`,
//! générateur `fixtures/generer_coffre_v1.rs`) : deux appareils, A et B, leurs bases, le coffre et
//! les pièces jointes. Les deux appareils passent à cette version l'un après l'autre.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use inkoi_core::ydoc::{self, FRAGMENT};
use inkoi_core::{PageKind, SqliteStore};
use inkoi_sync::{read_header, sync, SyncError, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX, VAULT_FORMAT};
use serde_json::Value;
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, ReadTxn, Transact, Update, XmlElementPrelim, XmlFragment, XmlTextPrelim};

const PASSPHRASE: &str = "coffre de test v1";
const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2";

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

struct Device {
    id: &'static str,
    store: Mutex<SqliteStore>,
    attachments: PathBuf,
}

impl Device {
    fn open(dir: &Path, id: &'static str, db: &str, files: &str) -> Self {
        Self {
            id,
            store: Mutex::new(SqliteStore::open(dir.join(db)).unwrap()),
            attachments: dir.join(files),
        }
    }

    fn sync(&self, root: &Path, vault: &Vault) -> SyncReport {
        sync(
            &self.store,
            &SyncOptions {
                root,
                vault,
                device: self.id,
                device_name: self.id,
                attachments: Some(&self.attachments),
            },
        )
        .unwrap()
    }

    /// Pages par identifiant : titre, type, parent et contenu normalisé.
    fn pages(&self) -> BTreeMap<String, (String, PageKind, Option<String>, Value)> {
        let store = self.store.lock().unwrap();
        store
            .list_pages()
            .unwrap()
            .into_iter()
            .map(|s| {
                let page = store.get_page(&s.id).unwrap();
                (
                    page.id.clone(),
                    (page.title, page.kind, page.parent_id, ydoc::normalize(&page.content)),
                )
            })
            .collect()
    }

    fn page_id(&self, title: &str) -> String {
        let store = self.store.lock().unwrap();
        store
            .list_pages()
            .unwrap()
            .into_iter()
            .find(|p| p.title == title)
            .unwrap()
            .id
    }

    /// Saisie dans l'éditeur : un paragraphe ajouté à la fin du document.
    fn type_paragraph(&self, id: &str, text: &str, client: u64) {
        let store = self.store.lock().unwrap();
        let state = store.doc_state(id).unwrap();
        assert!(!state.awaiting);
        let doc = Doc::with_options(yrs::Options {
            client_id: yrs::block::ClientID::new(client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..yrs::Options::default()
        });
        doc.transact_mut()
            .apply_update(Update::decode_v1(&state.state).unwrap())
            .unwrap();
        let before = doc.transact().state_vector();
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        {
            let mut txn = doc.transact_mut();
            let len = fragment.len(&txn);
            let p = fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
            p.insert(&mut txn, 0, XmlTextPrelim::new(text));
        }
        let update = doc.transact().encode_state_as_update_v1(&before);
        let full = doc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
        store.save_doc(id, &update, ydoc::to_json(&full).unwrap()).unwrap();
    }
}

fn setup() -> (TempDir, PathBuf) {
    let dir = TempDir::new().unwrap();
    copy_dir(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/coffre-v1"),
        dir.path(),
    );
    let root = dir.path().join("coffre");
    (dir, root)
}

#[test]
fn a_real_v1_vault_is_migrated_without_loss() {
    let (dir, root) = setup();
    let header = read_header(&root).unwrap().unwrap();
    assert_eq!(header.format, 1, "coffre écrit par une version d'avant");
    let a = Device::open(dir.path(), A, "a.db", "attachments-a");
    let b = Device::open(dir.path(), B, "b.db", "attachments-b");
    let before_a = a.pages();
    let before_b = b.pages();
    assert_eq!(before_a, before_b, "les deux appareils étaient à jour");
    assert_eq!(before_a.len(), 8);
    let documents = before_a.values().filter(|p| p.1 == PageKind::Document).count();

    // A passe à cette version : le coffre est migré au premier passage.
    let vault = Vault::unlock(&header, PASSPHRASE).unwrap();
    let report = a.sync(&root, &vault);
    assert_eq!(report.migrated, Some(documents));
    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    // Documents, puis carnets à jour (#109) : un état par carnet et un par page, publiés aussi.
    let states = a.store.lock().unwrap().doc_state_ids().unwrap();
    let notebooks: Vec<&String> = before_a
        .iter()
        .filter(|(_, p)| p.1 == PageKind::Notebook)
        .map(|(id, _)| id)
        .collect();
    assert!(notebooks.iter().all(|id| states.contains(*id)), "{states:?}");
    assert_eq!(report.docs_sent, states.len());
    assert!(states.len() > documents);
    // Chaque document publie aussi sa version `yjs` (empreinte sans le contenu).
    assert!(report.sent >= documents, "{} versions envoyées", report.sent);
    let upgraded = read_header(&root).unwrap().unwrap();
    assert_eq!(upgraded.format, VAULT_FORMAT);
    assert_eq!(
        (upgraded.vault.as_str(), &upgraded.kdf),
        (header.vault.as_str(), &header.kdf)
    );
    // Rien n'a changé dans les pages de A.
    assert_eq!(a.pages(), before_a);
    let state_pages = states.iter().filter(|id| before_a.contains_key(*id)).count();
    assert_eq!(state_pages, documents + notebooks.len());
    // Une seule migration : le passage suivant n'a rien à faire.
    let quiet = a.sync(&root, &vault);
    assert_eq!((quiet.migrated, quiet.sent, quiet.docs_sent), (None, 0, 0));

    // B passe ensuite à cette version : il reprend les documents de A sans les amorcer lui-même.
    let vault_b = Vault::from_key(&upgraded, &vault.master_key()).unwrap();
    let report = b.sync(&root, &vault_b);
    assert_eq!(report.migrated, None, "coffre déjà au format 2");
    assert!(report.conflicts.is_empty(), "{:?}", report.conflicts);
    b.sync(&root, &vault_b);
    assert_eq!(b.pages(), before_b);
    {
        let store = b.store.lock().unwrap();
        for id in store.doc_state_ids().unwrap() {
            assert!(!store.doc_state(&id).unwrap().awaiting, "journal reçu pour {id}");
        }
    }
    // Les pièces jointes et les copies de conflit d'avant sont toujours là.
    assert!(b.attachments.join("0123456789abcdef0123456789abcdef.png").is_file());
    assert!(b.pages().values().any(|p| p.0 == format!("Idées{CONFLICT_SUFFIX}")));

    // Après la migration, deux saisies parallèles d'un même document fusionnent sans copie.
    let ideas = a.page_id("Idées");
    a.type_paragraph(&ideas, "Écrit au bureau", 11);
    b.type_paragraph(&ideas, "Écrit sur le portable", 22);
    let mut conflicts = Vec::new();
    for _ in 0..2 {
        conflicts.extend(a.sync(&root, &vault).conflicts);
        conflicts.extend(b.sync(&root, &vault_b).conflicts);
    }
    assert!(conflicts.is_empty(), "{conflicts:?}");
    assert_eq!(a.pages(), b.pages());
    let text = serde_json::to_string(&a.pages()[&ideas].3).unwrap();
    assert!(text.contains("Écrit au bureau") && text.contains("Écrit sur le portable"));
    // Aucun paragraphe dupliqué par les amorces des deux appareils.
    assert_eq!(text.matches("Première idée").count(), 1, "{text}");
    assert_eq!(a.pages().len(), before_a.len());
}

#[test]
fn a_device_still_on_v1_cannot_open_the_migrated_vault() {
    let (dir, root) = setup();
    let header = read_header(&root).unwrap().unwrap();
    let vault = Vault::unlock(&header, PASSPHRASE).unwrap();
    Device::open(dir.path(), A, "a.db", "attachments-a").sync(&root, &vault);
    let upgraded = read_header(&root).unwrap().unwrap();

    // Une version d'avant vérifie le texte de contrôle comme au format 1 : elle échoue (« la
    // phrase a changé »), puis refuse le format 2 à la nouvelle saisie (« version plus récente »).
    let as_seen_by_v1 = inkoi_sync::VaultHeader {
        format: 1,
        ..upgraded.clone()
    };
    assert!(matches!(
        Vault::from_key(&as_seen_by_v1, &vault.master_key()),
        Err(SyncError::WrongPassphrase)
    ));
    // Cette version ouvre le coffre migré, avec la phrase comme avec la clé gardée.
    assert!(Vault::unlock(&upgraded, PASSPHRASE).is_ok());
    assert!(Vault::from_key(&upgraded, &vault.master_key()).is_ok());
}

#[test]
fn a_newer_vault_format_is_refused_without_writing() {
    let (dir, root) = setup();
    let header = read_header(&root).unwrap().unwrap();
    let vault = Vault::unlock(&header, PASSPHRASE).unwrap();
    let future = inkoi_sync::VaultHeader {
        format: VAULT_FORMAT + 1,
        ..header.clone()
    };
    assert!(matches!(
        Vault::from_key(&future, &vault.master_key()),
        Err(SyncError::UnsupportedVault)
    ));
    assert!(matches!(
        Vault::unlock(&future, PASSPHRASE),
        Err(SyncError::UnsupportedVault)
    ));
    // Un passage sur un coffre d'un format plus récent n'écrit rien.
    std::fs::write(
        root.join("notylus-sync.json"),
        serde_json::to_vec_pretty(&future).unwrap(),
    )
    .unwrap();
    let files = |root: &Path| -> usize { walk(root) };
    let before = files(&root);
    let a = Device::open(dir.path(), A, "a.db", "attachments-a");
    let result = sync(
        &a.store,
        &SyncOptions {
            root: &root,
            vault: &vault,
            device: A,
            device_name: "A",
            attachments: None,
        },
    );
    assert!(matches!(result, Err(SyncError::UnsupportedVault)));
    assert_eq!(files(&root), before);
}

fn walk(dir: &Path) -> usize {
    std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| if e.path().is_dir() { walk(&e.path()) } else { 1 })
        .sum()
}
