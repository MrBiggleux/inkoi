//! Documents en Yjs (#101) de bout en bout : deux appareils qui modifient le même document en
//! même temps fusionnent sans copie en conflit.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::ydoc::{self, FRAGMENT};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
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

    fn sync(&self, root: &Path) -> SyncReport {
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
        .unwrap()
    }

    fn create_doc(&self, title: &str, paragraphs: &[&str]) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(doc_json(paragraphs)),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    }

    /// Ce que fait l'éditeur : charger l'état Yjs, ajouter un paragraphe, enregistrer la
    /// mise à jour et le JSON du document.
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

    fn texts(&self, id: &str) -> Vec<String> {
        let page = self.store.lock().unwrap().get_page(id).unwrap();
        paragraphs(&page.content)
    }

    fn titles(&self) -> Vec<String> {
        let store = self.store.lock().unwrap();
        let mut titles: Vec<String> = store.list_pages().unwrap().into_iter().map(|p| p.title).collect();
        titles.sort();
        titles
    }
}

fn doc_json(paragraphs: &[&str]) -> Value {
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

fn setup(n: u64) -> (TempDir, Vec<Device>) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let devices = (1..=n).map(|i| Device::new(i, folder.path(), &key)).collect();
    (folder, devices)
}

#[test]
fn concurrent_edits_of_a_document_merge_without_conflict_copy() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Compte rendu", &["Ordre du jour"]);
    a.type_paragraph(&id, "Point A");
    let first = a.sync(root);
    assert_eq!(first.docs_sent, 1);
    let received = b.sync(root);
    assert_eq!(received.docs_received, 1);
    assert_eq!(b.texts(&id), ["Ordre du jour", "Point A"]);

    // Les deux appareils écrivent en même temps, sans passage entre les deux.
    a.type_paragraph(&id, "Ajout du bureau");
    b.type_paragraph(&id, "Ajout de la tablette");
    let ra = a.sync(root);
    let rb = b.sync(root);
    a.sync(root);
    b.sync(root);
    assert!(
        ra.conflicts.is_empty() && rb.conflicts.is_empty(),
        "{:?} {:?}",
        ra.conflicts,
        rb.conflicts
    );
    assert_eq!(a.texts(&id), b.texts(&id));
    let texts = a.texts(&id);
    assert_eq!(texts.len(), 4, "{texts:?}");
    assert!(texts.contains(&"Ajout du bureau".to_owned()) && texts.contains(&"Ajout de la tablette".to_owned()));
    // Aucune copie « (version en conflit) ».
    assert!(
        a.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)),
        "{:?}",
        a.titles()
    );
    assert_eq!(a.titles(), b.titles());
    // La recherche et l'index suivent le contenu fusionné.
    assert_eq!(b.store.lock().unwrap().search("bureau", 5).unwrap().len(), 1);

    // Tout est échangé : un passage de plus n'envoie rien.
    let quiet = a.sync(root);
    assert_eq!((quiet.sent, quiet.docs_sent, quiet.docs_received), (0, 0, 0));
}

#[test]
fn a_title_change_and_a_text_edit_both_survive() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Notes", &["Début"]);
    a.type_paragraph(&id, "Un");
    a.sync(root);
    b.sync(root);

    // Renommée sur A, complétée sur B.
    a.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                title: Some("Notes de réunion".into()),
                ..Default::default()
            },
        )
        .unwrap();
    b.type_paragraph(&id, "Deux");
    for _ in 0..2 {
        a.sync(root);
        b.sync(root);
    }
    for device in [a, b] {
        assert_eq!(device.texts(&id), ["Début", "Un", "Deux"]);
        assert_eq!(device.titles(), ["Notes de réunion"]);
    }
}

#[test]
fn a_document_received_before_its_journal_waits_for_it() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Brouillon", &["Texte"]);
    a.type_paragraph(&id, "Suite");
    a.sync(root);

    // Le client de synchronisation n'a pas encore copié le journal de A.
    let docs = root.join("devices").join(&a.id).join("docs");
    let held = root.join("en-route");
    std::fs::rename(&docs, &held).unwrap();
    b.sync(root);
    assert_eq!(b.texts(&id), ["Texte", "Suite"], "aperçu de la version");
    let state = b.store.lock().unwrap().doc_state(&id).unwrap();
    assert!(state.awaiting, "pas d'amorce : elle dupliquerait le texte");

    std::fs::rename(&held, &docs).unwrap();
    b.sync(root);
    assert!(!b.store.lock().unwrap().doc_state(&id).unwrap().awaiting);
    b.type_paragraph(&id, "Fin");
    b.sync(root);
    a.sync(root);
    assert_eq!(a.texts(&id), ["Texte", "Suite", "Fin"]);
}

#[test]
fn two_devices_seeding_the_same_page_do_not_duplicate_it() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    // Page connue des deux appareils avant les documents en Yjs (simple version de page).
    let id = a.create_doc("Ancienne", &["Paragraphe"]);
    a.sync(root);
    b.sync(root);
    // Les deux l'ouvrent ensuite, chacun de son côté : même amorce.
    a.type_paragraph(&id, "de A");
    b.type_paragraph(&id, "de B");
    for _ in 0..2 {
        a.sync(root);
        b.sync(root);
    }
    let texts = a.texts(&id);
    assert_eq!(texts, b.texts(&id));
    assert_eq!(texts.iter().filter(|t| *t == "Paragraphe").count(), 1, "{texts:?}");
    assert_eq!(texts.len(), 3);
    assert!(a.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
}

#[test]
fn an_older_version_never_overwrites_a_yjs_document() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Partagée", &["Base"]);
    a.sync(root);
    b.sync(root);
    // A édite en Yjs ; B, resté sur une version d'avant #101, réécrit la page entière.
    a.type_paragraph(&id, "Ajout Yjs");
    b.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(doc_json(&["Base", "Ajout ancien"])),
                ..Default::default()
            },
        )
        .unwrap();
    // B publie sa version (sans journal : il ne tient pas la page en Yjs).
    b.sync(root);
    let report = a.sync(root);
    // Rien n'est perdu : le document garde sa fusion Yjs, l'autre contenu devient une copie.
    assert_eq!(a.texts(&id), ["Base", "Ajout Yjs"]);
    assert_eq!(report.conflicts.len(), 1);
    let copy = report.conflicts[0].copy_id.clone().expect("copie");
    let store = a.store.lock().unwrap();
    assert_eq!(
        paragraphs(&store.get_page(&copy).unwrap().content),
        ["Base", "Ajout ancien"]
    );
}

#[test]
fn reading_the_derived_content_needs_no_editor() {
    // Le contenu d'un document reçu (index, exports) se lit sans ouvrir l'éditeur.
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Index", &["Mot clé : framboise"]);
    a.type_paragraph(&id, "Autre mot : groseille");
    a.sync(root);
    b.sync(root);
    let store = b.store.lock().unwrap();
    assert_eq!(store.search("groseille", 5).unwrap().len(), 1);
    let derived = store.doc_content(&id).unwrap().unwrap();
    assert_eq!(paragraphs(&derived), ["Mot clé : framboise", "Autre mot : groseille"]);
    drop(store);
    // Rien de plus à échanger.
    let quiet = b.sync(root);
    assert_eq!((quiet.sent, quiet.docs_sent), (0, 0));
}

#[test]
fn a_restore_reaches_the_other_device_and_merges_with_its_edits() {
    use inkoi_core::versions::VersionOrigin;
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create_doc("Plan", &["Intro"]);
    a.type_paragraph(&id, "Partie 1");
    a.sync(root);
    b.sync(root);
    let version = a
        .store
        .lock()
        .unwrap()
        .create_version(&id, VersionOrigin::Manual, None)
        .unwrap();
    a.type_paragraph(&id, "Brouillon à jeter");
    a.sync(root);
    b.sync(root);
    assert_eq!(b.texts(&id), ["Intro", "Partie 1", "Brouillon à jeter"]);

    // A restaure pendant que B écrit ailleurs dans le document, sans passage entre les deux.
    a.store.lock().unwrap().restore_version(&version.id).unwrap();
    b.type_paragraph(&id, "Note de la tablette");
    let ra = a.sync(root);
    let rb = b.sync(root);
    a.sync(root);
    b.sync(root);
    assert!(ra.conflicts.is_empty() && rb.conflicts.is_empty());
    assert!(a.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
    assert_eq!(a.texts(&id), b.texts(&id));
    let texts = a.texts(&id);
    assert!(!texts.contains(&"Brouillon à jeter".to_owned()), "{texts:?}");
    assert!(
        texts.starts_with(&["Intro".to_owned(), "Partie 1".to_owned()])
            && texts.contains(&"Note de la tablette".to_owned()),
        "{texts:?}"
    );
}
