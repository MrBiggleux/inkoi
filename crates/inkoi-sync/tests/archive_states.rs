//! Import d'une archive par-dessus des états Yjs restés en base (#647).
//!
//! Une archive n'écrit que les pages absentes d'ici. Une page absente (à la corbeille, ou supprimée
//! après un passage) peut pourtant y avoir encore son état Yjs, qui a continué d'avancer avec le
//! journal des autres appareils. La page importée rejoint donc **le niveau de son état**, comme une
//! page qui revient de la corbeille (#644) ; alignée dans l'autre sens, elle retirerait chez tous ce
//! que les autres ont ajouté depuis l'archive. Le contenu de l'archive, s'il en diffère, est gardé
//! en version de la page.
//!
//! Chaque essai fait de vrais passages de synchronisation entre deux appareils. Les tableaux blancs
//! ont les leurs : `whiteboard_archive.rs` et `crates/inkoi-core/src/archive/states_tests.rs`.

use std::io::Cursor;
use std::path::Path;
use std::sync::Mutex;

use inkoi_core::archive::{self, ImportReport};
use inkoi_core::versions::VersionOrigin;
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

    fn create(&self, kind: PageKind, title: &str, content: Value) -> String {
        let new = NewPage {
            parent_id: None,
            title: title.into(),
            icon: None,
            kind,
        };
        let id = self.store.lock().unwrap().create_page(new).unwrap().id;
        self.write(&id, content);
        id
    }

    /// Écriture hors de l'éditeur de documents : `update_page`, comme l'interface des carnets et
    /// des diagrammes, l'agenda ou un outil de l'IA.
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

    /// Ce que fait l'ouverture d'un document : son état Yjs est amorcé.
    fn open(&self, id: &str) {
        self.store.lock().unwrap().doc_state(id).unwrap();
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

    fn trash(&self, id: &str) {
        self.store.lock().unwrap().trash_page(id).unwrap();
    }

    /// Suppression pour de bon : après un passage, les états Yjs restent en base.
    fn delete(&self, id: &str) {
        let store = self.store.lock().unwrap();
        store.trash_page(id).unwrap();
        store.trash_delete(id).unwrap();
    }

    /// L'archive « toutes mes données » de cet appareil.
    fn export(&self) -> Vec<u8> {
        let files = tempfile::tempdir().unwrap();
        let mut bytes = Cursor::new(Vec::new());
        archive::export(&self.store.lock().unwrap(), &[], files.path(), "Inkoi test", &mut bytes).unwrap();
        bytes.into_inner()
    }

    fn import(&self, bytes: &[u8]) -> ImportReport {
        let files = tempfile::tempdir().unwrap();
        archive::import(
            &self.store.lock().unwrap(),
            files.path(),
            &|_| true,
            "Données importées",
            None,
            Cursor::new(bytes.to_vec()),
        )
        .unwrap()
    }

    /// Versions de la page (la plus récente d'abord) : origine et contenu.
    fn versions(&self, id: &str) -> Vec<(VersionOrigin, Value)> {
        let store = self.store.lock().unwrap();
        let list = store.list_versions(id).unwrap();
        list.iter()
            .map(|v| (v.origin, store.get_version(&v.id).unwrap().page.content))
            .collect()
    }

    fn content(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
    }

    /// État Yjs de la page, entier.
    fn state(&self, id: &str) -> Vec<u8> {
        self.store.lock().unwrap().doc_state(id).unwrap().state
    }

    /// Contenu que donnent les états Yjs de la page.
    fn held_by_states(&self, id: &str) -> Value {
        self.store.lock().unwrap().doc_content(id).unwrap().unwrap()
    }

    /// Tracés de chaque page d'un carnet, triés dans chaque page.
    fn strokes(&self, id: &str) -> Vec<(String, Vec<String>)> {
        self.content(id)["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| {
                let mut ids: Vec<String> = p["strokes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|s| s["id"].as_str().unwrap().to_owned())
                    .collect();
                ids.sort();
                (p["id"].as_str().unwrap().to_owned(), ids)
            })
            .collect()
    }

    /// Identifiants des formes d'un diagramme, triés.
    fn nodes(&self, id: &str) -> Vec<String> {
        let mut ids: Vec<String> = self.content(id)["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["id"].as_str().unwrap().to_owned())
            .collect();
        ids.sort();
        ids
    }

    /// Texte de chaque bloc d'un document.
    fn texts(&self, id: &str) -> Vec<String> {
        blocks_text(&self.content(id))
    }

    fn found(&self, query: &str) -> Vec<String> {
        let store = self.store.lock().unwrap();
        let mut ids: Vec<String> = store
            .search(query, 20)
            .unwrap()
            .into_iter()
            .map(|hit| hit.page_id)
            .collect();
        ids.sort();
        ids.dedup();
        ids
    }

    fn conflicts(&self) -> usize {
        self.store
            .lock()
            .unwrap()
            .list_pages()
            .unwrap()
            .iter()
            .filter(|p| p.title.ends_with(CONFLICT_SUFFIX))
            .count()
    }
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let b = Device::new(2, folder.path(), &key);
    (folder, a, b)
}

/// Passages jusqu'au repos : chaque appareil a lu ce que l'autre a publié.
fn settle(root: &Path, a: &Device, b: &Device) {
    for _ in 0..4 {
        a.sync(root);
        b.sync(root);
    }
}

fn stroke(id: &str) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] })
}

fn sheet(id: &str, paper: &str, strokes: &[&str]) -> Value {
    json!({ "id": id, "paper": paper, "strokes": strokes.iter().map(|s| stroke(s)).collect::<Vec<_>>() })
}

fn notebook(pages: Vec<Value>) -> Value {
    json!({ "paper": "lined", "pages": pages })
}

fn node(id: &str) -> Value {
    json!({ "id": id, "shape": "rounded", "x": 0, "y": 0, "width": 160, "height": 60, "text": id })
}

fn diagram(nodes: &[&str]) -> Value {
    json!({ "nodes": nodes.iter().map(|n| node(n)).collect::<Vec<_>>(), "edges": [] })
}

fn paragraph(text: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
}

fn document(blocks: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": blocks })
}

/// Texte de chaque bloc de premier niveau (texte de tous ses descendants).
fn blocks_text(content: &Value) -> Vec<String> {
    fn text(node: &Value, out: &mut String) {
        if let Some(t) = node["text"].as_str() {
            out.push_str(t);
        }
        for child in node["content"].as_array().into_iter().flatten() {
            text(child, out);
        }
    }
    content["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|block| {
            let mut out = String::new();
            text(block, &mut out);
            out
        })
        .collect()
}

fn owned(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| (*s).to_owned()).collect()
}

fn pages(expected: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> {
    expected
        .iter()
        .map(|(id, strokes)| ((*id).to_owned(), owned(strokes)))
        .collect()
}

/// Tracés de chaque page d'un carnet, d'un contenu donné.
fn strokes_of(content: &Value) -> Vec<Vec<String>> {
    let names = |p: &Value| {
        let strokes = p["strokes"].as_array().unwrap();
        strokes.iter().map(|s| s["id"].as_str().unwrap().to_owned()).collect()
    };
    content["pages"].as_array().unwrap().iter().map(names).collect()
}

/// Carnet d'une page (« p1 », tracé « a ») connu des deux appareils.
fn shared_notebook(a: &Device, b: &Device, root: &Path) -> String {
    let content = notebook(vec![sheet("p1", "lined", &["a"])]);
    let id = a.create(PageKind::Notebook, "Carnet", content);
    settle(root, a, b);
    id
}

/// Document « Intro » connu des deux appareils, tenu en Yjs.
fn shared_document(a: &Device, b: &Device, root: &Path) -> String {
    let id = a.create(PageKind::Document, "Plan", document(vec![paragraph("Intro")]));
    a.open(&id);
    settle(root, a, b);
    assert_eq!(b.store.lock().unwrap().doc_awaiting(&id).unwrap(), Some(false));
    id
}

/// La reproduction de l'issue : B archive, met le carnet à la corbeille, A dessine, un passage de
/// chaque côté, B importe son archive.
#[test]
fn a_notebook_imported_over_a_state_that_moved_on_keeps_what_the_other_device_drew() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    let archived = b.export();

    b.trash(&id);
    a.write(
        &id,
        notebook(vec![sheet("p1", "lined", &["a", "b"]), sheet("p2", "grid", &["c"])]),
    );
    a.sync(root);
    b.sync(root);

    let report = b.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (1, 1));
    // Au niveau de ses états dès l'import, avant toute écriture et tout passage.
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a", "b"]), ("p2", &["c"])]));
    assert_eq!(b.content(&id), b.held_by_states(&id));
    // Le contenu de l'archive reste à portée, et rien d'autre n'est gardé.
    let versions = b.versions(&id);
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].0, VersionOrigin::FromArchive);
    assert_eq!(strokes_of(&versions[0].1), [["a"]]);

    let mut on_b = b.content(&id);
    on_b["pages"][0]["strokes"].as_array_mut().unwrap().push(stroke("d"));
    b.write(&id, on_b);
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "b", "d"]), ("p2", &["c"])]));
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.content(&id), b.content(&id));
}

#[test]
fn a_document_imported_over_a_state_that_moved_on_keeps_what_the_other_device_wrote() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_document(&a, &b, root);
    let archived = b.export();

    b.trash(&id);
    a.type_paragraph(&id, "Ornithorynque");
    a.sync(root);
    b.sync(root);

    let report = b.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (1, 1));
    assert_eq!(b.texts(&id), ["Intro", "Ornithorynque"]);
    // La recherche suit le contenu rangé, pas celui de l'archive.
    assert_eq!(b.found("ornithorynque"), std::slice::from_ref(&id));
    let versions = b.versions(&id);
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].0, VersionOrigin::FromArchive);
    assert_eq!(blocks_text(&versions[0].1), ["Intro"]);

    // Une écriture hors de l'éditeur, puis une dans l'éditeur : rien de A ne part.
    let mut on_b = b.content(&id);
    on_b["content"].as_array_mut().unwrap().push(paragraph("Partie B"));
    b.write(&id, on_b);
    b.type_paragraph(&id, "Suite");
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.texts(&id), ["Intro", "Ornithorynque", "Partie B", "Suite"]);
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn a_diagram_imported_over_a_state_that_moved_on_keeps_the_shape_of_the_other_device() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Diagram, "Schéma", diagram(&["n1"]));
    settle(root, &a, &b);
    let archived = b.export();

    b.trash(&id);
    a.write(&id, diagram(&["n1", "n2"]));
    a.sync(root);
    b.sync(root);

    let report = b.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (1, 1));
    assert_eq!(b.nodes(&id), owned(&["n1", "n2"]));
    let versions = b.versions(&id);
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].0, VersionOrigin::FromArchive);
    assert_eq!(versions[0].1["nodes"].as_array().unwrap().len(), 1);

    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.nodes(&id), owned(&["n1", "n2"]));
        assert_eq!(device.conflicts(), 0);
    }
}

/// Supprimée pour de bon après un passage, chez les deux : les états restent en base, plus récents
/// que l'archive. Ce qui a été retiré depuis l'archive ne revient pas, et reste dans la version.
#[test]
fn pages_deleted_for_good_then_imported_rejoin_their_states() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let book = shared_notebook(&a, &b, root);
    let doc = shared_document(&a, &b, root);
    let archived = a.export();
    b.write(&book, notebook(vec![sheet("p1", "lined", &["b"])]));
    b.type_paragraph(&doc, "Ajout de B");
    settle(root, &a, &b);
    a.delete(&book);
    a.delete(&doc);
    settle(root, &a, &b);
    assert!(b.store.lock().unwrap().list_pages().unwrap().is_empty());

    let report = a.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (2, 2));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&book), pages(&[("p1", &["b"])]));
        assert_eq!(device.texts(&doc), ["Intro", "Ajout de B"]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(strokes_of(&a.versions(&book)[0].1), [["a"]]);
    assert_eq!(blocks_text(&a.versions(&doc)[0].1), ["Intro"]);
}

/// L'archive est au niveau de l'état : la page arrive telle quelle, sans version de plus, et rien
/// ne part dans le journal.
#[test]
fn an_archive_level_with_the_states_adds_no_version() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let book = shared_notebook(&a, &b, root);
    let doc = shared_document(&a, &b, root);
    a.type_paragraph(&doc, "Deuxième");
    let shapes = a.create(PageKind::Diagram, "Schéma", diagram(&["n1", "n2"]));
    settle(root, &a, &b);
    let ids = [&book, &doc, &shapes];
    let before: Vec<Value> = ids.iter().map(|id| b.content(id)).collect();
    let states: Vec<Vec<u8>> = ids.iter().map(|id| b.state(id)).collect();
    let archived = b.export();
    for id in ids {
        b.trash(id);
    }
    a.sync(root);
    b.sync(root);

    let report = b.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (3, 0));
    for (index, id) in ids.into_iter().enumerate() {
        assert_eq!(b.content(id), before[index]);
        assert_eq!(b.state(id), states[index], "l'état n'a pas bougé");
        assert!(b.versions(id).is_empty());
    }
}

/// Une page que l'archive apporte sans aucun état ici s'importe comme avant.
#[test]
fn a_page_without_a_state_is_imported_as_before() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let book = shared_notebook(&a, &b, root);
    let doc = shared_document(&a, &b, root);
    let archived = a.export();

    let key = b.vault.master_key();
    let c = Device::new(3, root, &key);
    let report = c.import(&archived);
    assert_eq!((report.pages, report.pages_realigned), (2, 0));
    assert_eq!(c.content(&book), a.content(&book));
    assert_eq!(c.content(&doc), a.content(&doc));
    assert!(c.versions(&book).is_empty() && c.versions(&doc).is_empty());
    assert!(c.store.lock().unwrap().doc_state_ids().unwrap().is_empty());
}
