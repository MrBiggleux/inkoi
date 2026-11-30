//! État Yjs d'une page supprimée pour de bon (`SqliteStore::drop_unsynced_orphan_states`).
//!
//! Il n'est retiré que sur un appareil qui n'a rien échangé avec un coffre depuis sa dernière
//! connexion. Dès qu'un passage a commencé, il reste : la page peut revenir (version concurrente
//! d'un autre appareil, restauration ailleurs), et sans lui le document attendrait un journal que
//! ses curseurs ont déjà dépassé, puis se viderait à la première différence reçue.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::ydoc::{self, FRAGMENT};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault};
use serde_json::{json, Value};
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, Options, ReadTxn, Transact, Update, XmlElementPrelim, XmlFragment, XmlTextPrelim};

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    client: u64,
}

impl Device {
    fn new(n: u64, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
            client: n,
        }
    }

    fn try_sync(&self, root: &Path) -> inkoi_sync::Result<SyncReport> {
        sync(
            &self.store,
            &SyncOptions {
                root,
                vault: &self.vault,
                device: &self.id,
                device_name: "Appareil",
                attachments: None,
            },
        )
    }

    fn sync(&self, root: &Path) -> SyncReport {
        self.try_sync(root).unwrap()
    }

    /// Ce que fait la déconnexion (`sync_disconnect`) : l'état de synchronisation est oublié.
    fn unlink(&self) {
        self.store.lock().unwrap().clear_sync_state().unwrap();
    }

    /// Ce que fait la connexion (`sync_connect`) : un nouvel identifiant d'appareil, jamais
    /// l'ancien, et un état de synchronisation neuf.
    fn relink(self, n: u64) -> Self {
        self.store.lock().unwrap().clear_sync_state().unwrap();
        Self {
            id: format!("{n:032x}"),
            ..self
        }
    }

    fn create(&self, kind: PageKind, title: &str, content: Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap();
        drop(store);
        self.write(&page.id, content);
        page.id
    }

    fn write(&self, id: &str, content: Value) {
        std::thread::sleep(std::time::Duration::from_millis(5));
        self.store
            .lock()
            .unwrap()
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    fn rename(&self, id: &str, title: &str) {
        self.store
            .lock()
            .unwrap()
            .update_page(
                id,
                PagePatch {
                    title: Some(title.into()),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    /// Ce que fait l'éditeur : charger l'état Yjs, ajouter un paragraphe, enregistrer la mise à
    /// jour et le JSON du document.
    fn type_paragraph(&self, id: &str, text: &str) {
        let store = self.store.lock().unwrap();
        let state = store.doc_state(id).unwrap();
        assert!(!state.awaiting, "document en attente de son journal");
        let doc = Doc::with_options(Options {
            client_id: yrs::block::ClientID::new(self.client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..Options::default()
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

    /// Supprime la page pour de bon : corbeille, puis corbeille vidée.
    fn delete_for_good(&self, id: &str) {
        let store = self.store.lock().unwrap();
        store.trash_page(id).unwrap();
        store.trash_empty().unwrap();
    }

    /// Paragraphes de la page (`None` : page absente).
    fn texts(&self, id: &str) -> Option<Vec<String>> {
        let page = self.store.lock().unwrap().get_page(id).ok()?;
        Some(paragraphs(&page.content))
    }

    /// Tracés de chaque page d'un carnet.
    fn strokes(&self, id: &str) -> Vec<(String, Vec<String>)> {
        let content = self.store.lock().unwrap().get_page(id).unwrap().content;
        content["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                let ids = p["strokes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|s| s["id"].as_str().unwrap().to_owned())
                    .collect();
                (p["id"].as_str().unwrap().to_owned(), ids)
            })
            .collect()
    }

    /// États Yjs gardés pour cette page (états `carnet#page` compris).
    fn states(&self, id: &str) -> usize {
        let ids = self.store.lock().unwrap().doc_state_ids().unwrap();
        ids.iter()
            .filter(|s| *s == id || s.starts_with(&format!("{id}#")))
            .count()
    }

    fn awaiting(&self, id: &str) -> Option<bool> {
        self.store.lock().unwrap().doc_awaiting(id).unwrap()
    }
}

fn doc(paragraphs: &[&str]) -> Value {
    json!({
        "type": "doc",
        "content": paragraphs
            .iter()
            .map(|t| json!({ "type": "paragraph", "content": [{ "type": "text", "text": t }] }))
            .collect::<Vec<_>>()
    })
}

fn paragraphs(content: &Value) -> Vec<String> {
    content["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            p["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|t| t["text"].as_str())
                .collect::<String>()
        })
        .collect()
}

fn notebook(pages: &[(&str, &[&str])]) -> Value {
    let stroke = |id: &str| json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] });
    json!({
        "paper": "lined",
        "pages": pages
            .iter()
            .map(|(id, strokes)| json!({
                "id": id, "paper": "lined", "strokes": strokes.iter().map(|s| stroke(s)).collect::<Vec<_>>()
            }))
            .collect::<Vec<_>>()
    })
}

fn owned(texts: &[&str]) -> Option<Vec<String>> {
    Some(texts.iter().map(|t| (*t).to_owned()).collect())
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let b = Device::new(2, folder.path(), &key);
    (folder, a, b)
}

/// Document écrit par les deux appareils : « Intro », « Partie A », « Partie B ».
fn shared_document(a: &Device, b: &Device, root: &Path) -> String {
    let id = a.create(PageKind::Document, "Plan", doc(&["Intro"]));
    a.type_paragraph(&id, "Partie A");
    a.sync(root);
    b.sync(root);
    b.type_paragraph(&id, "Partie B");
    b.sync(root);
    a.sync(root);
    assert_eq!(a.texts(&id), owned(&["Intro", "Partie A", "Partie B"]));
    assert_eq!(a.texts(&id), b.texts(&id));
    id
}

#[test]
fn an_unlinked_device_drops_the_state_and_gets_the_page_back_whole() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_document(&a, &b, root);

    // A quitte le coffre, puis supprime la page pour de bon : son état Yjs part avec elle.
    a.unlink();
    a.delete_for_good(&id);
    assert_eq!(a.states(&id), 0);

    // A rejoint le même coffre, sous un nouvel identifiant : la page y est toujours. Elle revient
    // entière, le journal lu depuis le début, celui de l'ancien identifiant de A compris.
    let a = a.relink(9);
    a.sync(root);
    b.sync(root);
    a.sync(root);
    assert_eq!(a.texts(&id), owned(&["Intro", "Partie A", "Partie B"]));
    assert_eq!(a.awaiting(&id), Some(false));

    // Les écritures des deux côtés fusionnent, sans doublon.
    b.type_paragraph(&id, "Suite de B");
    b.sync(root);
    a.sync(root);
    a.type_paragraph(&id, "Suite de A");
    a.sync(root);
    b.sync(root);
    let all = owned(&["Intro", "Partie A", "Partie B", "Suite de B", "Suite de A"]);
    assert_eq!(a.texts(&id), all);
    assert_eq!(b.texts(&id), all);
}

#[test]
fn a_linked_device_keeps_the_state_of_a_page_deleted_for_good() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_document(&a, &b, root);
    // B, hors ligne, renomme la page ; A y écrit encore, puis la supprime pour de bon.
    b.rename(&id, "Plan renommé hors ligne");
    a.type_paragraph(&id, "Écrit par A, pas encore publié");
    a.store.lock().unwrap().trash_page(&id).unwrap();
    a.sync(root);
    a.store.lock().unwrap().trash_empty().unwrap();
    assert_eq!(a.states(&id), 1, "l'état reste : la page peut revenir");

    // La page l'emporte sur la suppression et revient chez A, entière, avec ce que A n'avait
    // pas publié.
    b.sync(root);
    a.sync(root);
    assert_eq!(a.awaiting(&id), Some(false));
    assert_eq!(
        a.texts(&id),
        owned(&["Intro", "Partie A", "Partie B", "Écrit par A, pas encore publié"])
    );
    b.type_paragraph(&id, "Suite de B");
    for _ in 0..2 {
        b.sync(root);
        a.sync(root);
    }
    assert_eq!(
        a.texts(&id),
        owned(&[
            "Intro",
            "Partie A",
            "Partie B",
            "Écrit par A, pas encore publié",
            "Suite de B"
        ])
    );
    assert_eq!(a.texts(&id), b.texts(&id));
}

#[test]
fn the_state_survives_a_deletion_received_from_another_device() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_document(&a, &b, root);
    let book = a.create(
        PageKind::Notebook,
        "Carnet",
        notebook(&[("p1", &["a"]), ("p2", &["b"])]),
    );
    // Deux passages de chaque côté : les états du carnet sont amorcés puis publiés.
    for _ in 0..2 {
        a.sync(root);
        b.sync(root);
    }
    b.write(&book, notebook(&[("p1", &["a", "c"]), ("p2", &["b"])]));
    b.sync(root);
    a.sync(root);

    // A met les deux pages à la corbeille ; B reçoit les suppressions, sans corbeille pour elles.
    for page in [&id, &book] {
        a.store.lock().unwrap().trash_page(page).unwrap();
    }
    a.sync(root);
    assert_eq!(b.sync(root).deleted, 2);
    assert!(b.store.lock().unwrap().trash_list().unwrap().is_empty());
    // Une suppression définitive faite sur B ne retire pas leurs états.
    let scratch = b.create(PageKind::Document, "Brouillon", doc(&["x"]));
    b.type_paragraph(&scratch, "y");
    b.delete_for_good(&scratch);
    assert_eq!((b.states(&id), b.states(&book)), (1, 3));
    assert_eq!(b.states(&scratch), 1, "relié : rien n'est retiré, même jamais publié");

    // A restaure les deux pages : elles reviennent entières chez B, qui suit de nouveau A.
    for page in [&id, &book] {
        a.store.lock().unwrap().trash_restore(page, None).unwrap();
    }
    a.sync(root);
    b.sync(root);
    assert_eq!(b.texts(&id), owned(&["Intro", "Partie A", "Partie B"]));
    assert_eq!((b.awaiting(&id), b.awaiting(&book)), (Some(false), Some(false)));
    a.type_paragraph(&id, "Suite de A");
    a.write(&book, notebook(&[("p1", &["a", "c"]), ("p2", &["b", "d"])]));
    for _ in 0..2 {
        a.sync(root);
        b.sync(root);
    }
    assert_eq!(b.texts(&id), owned(&["Intro", "Partie A", "Partie B", "Suite de A"]));
    let strokes = vec![
        ("p1".to_owned(), vec!["a".to_owned(), "c".to_owned()]),
        ("p2".to_owned(), vec!["b".to_owned(), "d".to_owned()]),
    ];
    assert_eq!(b.strokes(&book), strokes);
    assert_eq!(a.strokes(&book), strokes);
}

/// Le nettoyage du cœur repose sur cet ordre : un passage enregistre ses curseurs avant que
/// l'appareil n'écrive quoi que ce soit dans le coffre. Un passage interrompu dès sa première
/// écriture compte donc déjà comme un échange commencé, et plus aucun état n'est retiré.
#[test]
fn a_pass_records_its_cursors_before_writing_anything_into_the_vault() {
    let (folder, a, _b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Document, "Note", doc(&["Intro"]));
    a.type_paragraph(&id, "Suite");
    assert_eq!(a.store.lock().unwrap().get_setting(ydoc::CURSORS_KEY).unwrap(), None);

    // Le dossier de l'appareil ne peut pas être créé : sa première écriture échoue.
    let devices = root.join("devices");
    std::fs::create_dir_all(&devices).unwrap();
    std::fs::write(devices.join(&a.id), b"pas un dossier").unwrap();
    assert!(a.try_sync(root).is_err());
    assert!(a
        .store
        .lock()
        .unwrap()
        .get_setting(ydoc::CURSORS_KEY)
        .unwrap()
        .is_some());

    a.delete_for_good(&id);
    assert_eq!(a.states(&id), 1);
}
