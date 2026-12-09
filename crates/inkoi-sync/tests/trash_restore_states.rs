//! Retour de la corbeille d'une page tenue en Yjs (carnet, diagramme, document).
//!
//! Pendant qu'une page est à la corbeille, le journal des autres appareils continue d'arriver :
//! son état Yjs avance, sans page où ranger le résultat. Restaurée, la page doit revenir **au
//! niveau de ses états**, jamais derrière : sinon la première écriture alignerait l'état sur un
//! contenu qui ne l'a pas absorbé, et retirerait chez tous ce que les autres ont ajouté.
//!
//! Chaque essai fait de vrais passages de synchronisation entre deux appareils.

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

    fn create_under(&self, parent: Option<&str>, kind: PageKind, title: &str, content: Option<Value>) -> String {
        let id = self
            .store
            .lock()
            .unwrap()
            .create_page(NewPage {
                parent_id: parent.map(Into::into),
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        if let Some(content) = content {
            self.write(&id, content);
        }
        id
    }

    fn create(&self, kind: PageKind, title: &str, content: Value) -> String {
        self.create_under(None, kind, title, Some(content))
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

    fn rename(&self, id: &str, title: &str) {
        std::thread::sleep(std::time::Duration::from_millis(5));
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

    fn restore(&self, id: &str) {
        self.store.lock().unwrap().trash_restore(id, None).unwrap();
    }

    fn content(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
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

    fn backlinks(&self, target: &str) -> Vec<String> {
        self.store.lock().unwrap().backlinks(target).unwrap()
    }

    /// Tâches de la page : (identifiant, faite).
    fn tasks(&self, id: &str) -> Vec<(String, bool)> {
        let mut tasks: Vec<_> = self
            .store
            .lock()
            .unwrap()
            .list_tasks()
            .unwrap()
            .into_iter()
            .filter(|t| t.page_id == id)
            .map(|t| (t.row_id, t.done))
            .collect();
        tasks.sort();
        tasks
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

/// Carnet d'une page (« p1 », tracé « a ») connu des deux appareils, états Yjs en place.
fn shared_notebook(a: &Device, b: &Device, root: &Path) -> String {
    let id = a.create(
        PageKind::Notebook,
        "Carnet",
        notebook(vec![sheet("p1", "lined", &["a"])]),
    );
    settle(root, a, b);
    for device in [a, b] {
        let states = device.store.lock().unwrap().doc_state_ids().unwrap();
        assert!(
            states.contains(&id) && states.contains(&format!("{id}#p1")),
            "{states:?}"
        );
    }
    id
}

#[test]
fn carnet_un_trace_recu_pendant_la_corbeille_revient_avec_le_carnet() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);

    b.trash(&id);
    a.write(&id, notebook(vec![sheet("p1", "lined", &["a", "b"])]));
    a.sync(root);
    b.sync(root);

    b.restore(&id);
    // Le carnet revient au niveau de ses états : le tracé de A est là, avant toute écriture.
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a", "b"])]));
    assert_eq!(b.content(&id), b.held_by_states(&id));

    // B dessine : rien de ce que A a ajouté ne part.
    let mut on_b = b.content(&id);
    on_b["pages"][0]["strokes"].as_array_mut().unwrap().push(stroke("c"));
    b.write(&id, on_b);
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "b", "c"])]));
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.content(&id), b.content(&id));
}

#[test]
fn carnet_pages_ajoutee_et_supprimee_pendant_la_corbeille() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(
        PageKind::Notebook,
        "Carnet",
        notebook(vec![sheet("p1", "lined", &["a"]), sheet("p2", "lined", &["b"])]),
    );
    settle(root, &a, &b);

    b.trash(&id);
    // A supprime p1, change le papier de p2, y dessine, et ajoute p3.
    a.write(
        &id,
        notebook(vec![sheet("p2", "grid", &["b", "c"]), sheet("p3", "dots", &["d"])]),
    );
    a.sync(root);
    b.sync(root);

    b.restore(&id);
    // État du carnet (ordre des pages) et états des pages : tout est rangé au retour.
    assert_eq!(b.strokes(&id), pages(&[("p2", &["b", "c"]), ("p3", &["d"])]));
    assert_eq!(b.content(&id), a.content(&id));
    assert_eq!(b.content(&id), b.held_by_states(&id));
    // La page légère de l'interface lit la table des pages : elle suit aussi.
    let light = b.store.lock().unwrap().get_page_light(&id).unwrap().content;
    let light_ids: Vec<&str> = light["pages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    assert_eq!(light_ids, ["p2", "p3"]);
    assert_eq!(light["pages"][0]["paper"], "grid");

    // B dessine sur p3 sans renvoyer les tracés de p2 (une page écrite sans `strokes` garde les
    // siens) : la page supprimée par A ne revient pas, celle qu'il a ajoutée ne part pas.
    b.write(
        &id,
        json!({ "paper": "lined", "pages": [
            { "id": "p2", "paper": "grid" },
            sheet("p3", "dots", &["d", "e"]),
        ] }),
    );
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p2", &["b", "c"]), ("p3", &["d", "e"])]));
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.content(&id), b.content(&id));
}

#[test]
fn carnet_rien_recu_pendant_la_corbeille_rien_ne_change() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    let before = b.store.lock().unwrap().get_page(&id).unwrap();

    b.trash(&id);
    a.sync(root);
    b.sync(root);
    b.restore(&id);
    // Rien n'est arrivé : la page revient à l'identique, date comprise.
    assert_eq!(b.store.lock().unwrap().get_page(&id).unwrap(), before);

    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a"])]));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn diagramme_une_forme_recue_pendant_la_corbeille_revient_avec_lui() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Diagram, "Schéma", diagram(&["n1"]));
    settle(root, &a, &b);
    assert_eq!(b.nodes(&id), ["n1"]);

    b.trash(&id);
    a.write(&id, diagram(&["n1", "n2"]));
    a.sync(root);
    b.sync(root);

    b.restore(&id);
    assert_eq!(b.nodes(&id), ["n1", "n2"]);
    assert_eq!(b.content(&id), b.held_by_states(&id));

    let mut on_b = b.content(&id);
    on_b["nodes"].as_array_mut().unwrap().push(node("n3"));
    b.write(&id, on_b);
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.nodes(&id), ["n1", "n2", "n3"]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.content(&id), b.content(&id));
}

/// Document « Intro » connu des deux appareils, tenu en Yjs, et la page que A citera.
fn shared_document(a: &Device, b: &Device, root: &Path) -> (String, String) {
    let target = a.create(PageKind::Document, "Cible", document(vec![paragraph("Cible")]));
    let id = a.create(PageKind::Document, "Plan", document(vec![paragraph("Intro")]));
    a.open(&id);
    settle(root, a, b);
    assert_eq!(b.texts(&id), ["Intro"]);
    assert_eq!(b.store.lock().unwrap().doc_awaiting(&id).unwrap(), Some(false));
    (id, target)
}

/// Ce que A écrit pendant que la page est à la corbeille de B : un paragraphe, une mention de
/// page et une tâche datée.
fn written_by_a(target: &str) -> Value {
    document(vec![
        paragraph("Intro"),
        paragraph("Ornithorynque"),
        json!({ "type": "paragraph", "content": [
            { "type": "text", "text": "Voir " },
            { "type": "pageMention", "attrs": { "pageId": target, "title": "Cible" } },
        ] }),
        json!({ "type": "taskList", "content": [{
            "type": "taskItem",
            "attrs": { "id": "t1", "due": "2026-12-24", "checked": false },
            "content": [paragraph("Emballer")],
        }] }),
    ])
}

#[test]
fn document_ce_qui_est_recu_pendant_la_corbeille_est_range_au_retour() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let (id, target) = shared_document(&a, &b, root);

    b.trash(&id);
    a.write(&id, written_by_a(&target));
    a.sync(root);
    b.sync(root);

    b.restore(&id);
    // Contenu rangé, recherche, relations et tâches : au niveau de l'état dès le retour, sans
    // attendre qu'un éditeur ouvre la page et l'enregistre.
    assert_eq!(b.texts(&id), ["Intro", "Ornithorynque", "Voir ", "Emballer"]);
    assert_eq!(
        ydoc::normalize(&b.content(&id)),
        ydoc::normalize(&b.held_by_states(&id))
    );
    assert_eq!(b.found("ornithorynque"), std::slice::from_ref(&id));
    assert_eq!(b.backlinks(&target), std::slice::from_ref(&id));
    assert_eq!(b.tasks(&id), [("t1".to_owned(), false)]);

    // Écriture hors de l'éditeur (agenda : la tâche est cochée) : rien de A ne part.
    let mut on_b = b.content(&id);
    on_b["content"][3]["content"][0]["attrs"]["checked"] = json!(true);
    b.write(&id, on_b);
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.texts(&id), ["Intro", "Ornithorynque", "Voir ", "Emballer"]);
        assert_eq!(device.tasks(&id), [("t1".to_owned(), true)]);
        assert_eq!(device.backlinks(&target), std::slice::from_ref(&id));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn document_une_ecriture_hors_de_l_editeur_apres_le_retour_garde_le_bloc_recu() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let (id, _) = shared_document(&a, &b, root);

    b.trash(&id);
    a.type_paragraph(&id, "Partie A");
    a.sync(root);
    b.sync(root);
    b.restore(&id);

    // B ajoute un bloc par `update_page` (outil de l'IA, modèle), d'après ce que la page montre.
    let mut on_b = b.content(&id);
    on_b["content"].as_array_mut().unwrap().push(paragraph("Partie B"));
    b.write(&id, on_b);
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.texts(&id), ["Intro", "Partie A", "Partie B"]);
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn branche_restauree_chaque_page_revient_au_niveau_de_ses_etats() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let folder_id = a.create_under(None, PageKind::Folder, "Projet", None);
    let book = a.create_under(
        Some(&folder_id),
        PageKind::Notebook,
        "Carnet",
        Some(notebook(vec![sheet("p1", "lined", &["a"])])),
    );
    let chart = a.create_under(Some(&folder_id), PageKind::Diagram, "Schéma", Some(diagram(&["n1"])));
    let text = a.create_under(
        Some(&folder_id),
        PageKind::Document,
        "Notes",
        Some(document(vec![paragraph("Intro")])),
    );
    a.open(&text);
    settle(root, &a, &b);

    // B met le dossier à la corbeille : les trois pages partent avec lui.
    b.trash(&folder_id);
    a.write(&book, notebook(vec![sheet("p1", "lined", &["a", "b"])]));
    a.write(&chart, diagram(&["n1", "n2"]));
    a.type_paragraph(&text, "Partie A");
    a.sync(root);
    b.sync(root);

    b.restore(&folder_id);
    assert_eq!(b.strokes(&book), pages(&[("p1", &["a", "b"])]));
    assert_eq!(b.nodes(&chart), ["n1", "n2"]);
    assert_eq!(b.texts(&text), ["Intro", "Partie A"]);

    let mut on_b = b.content(&book);
    on_b["pages"][0]["strokes"].as_array_mut().unwrap().push(stroke("c"));
    b.write(&book, on_b);
    let mut on_b = b.content(&chart);
    on_b["nodes"].as_array_mut().unwrap().push(node("n3"));
    b.write(&chart, on_b);
    b.type_paragraph(&text, "Partie B");
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&book), pages(&[("p1", &["a", "b", "c"])]));
        assert_eq!(device.nodes(&chart), ["n1", "n2", "n3"]);
        assert_eq!(device.texts(&text), ["Intro", "Partie A", "Partie B"]);
        assert_eq!(device.conflicts(), 0);
    }
}

fn base(rows: &[(&str, &str)]) -> Value {
    json!({
        "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
        "rows": rows.iter().map(|(id, title)| json!({ "id": id, "cells": { "t": title } })).collect::<Vec<_>>(),
        "views": []
    })
}

fn rows(content: &Value) -> Vec<(String, String)> {
    content["rows"]
        .as_array()
        .expect("lignes")
        .iter()
        .map(|row| {
            (
                row["id"].as_str().expect("identifiant").to_owned(),
                row["cells"]["t"].as_str().expect("titre").to_owned(),
            )
        })
        .collect()
}

/// Une sous-page revenue par la synchronisation avant que sa branche soit restaurée garde sa
/// version : ses lignes et ses pages ne sont pas remplacées par celles de la corbeille, plus
/// anciennes.
#[test]
fn branche_restauree_une_sous_page_revenue_entre_temps_garde_sa_version() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let folder_id = a.create_under(None, PageKind::Folder, "Projet", None);
    let table = a.create_under(
        Some(&folder_id),
        PageKind::Database,
        "Base",
        Some(base(&[("r1", "un"), ("r2", "deux")])),
    );
    let book = a.create_under(
        Some(&folder_id),
        PageKind::Notebook,
        "Carnet",
        Some(notebook(vec![sheet("p1", "lined", &["a"])])),
    );
    settle(root, &a, &b);

    // B met le dossier à la corbeille ; A, qui ne le sait pas encore, continue dans la base et
    // dans le carnet, qu'il renomme : ils reviennent chez B avec la version de A.
    b.trash(&folder_id);
    a.write(&table, base(&[("r1", "UN modifié")]));
    a.rename(&book, "Carnet de A");
    a.write(
        &book,
        notebook(vec![sheet("p1", "lined", &["a", "b"]), sheet("p2", "grid", &["x"])]),
    );
    a.sync(root);
    b.sync(root);
    a.sync(root);
    b.sync(root);
    let kept = [("r1".to_owned(), "UN modifié".to_owned())];
    let drawn = pages(&[("p1", &["a", "b"]), ("p2", &["x"])]);
    assert_eq!(rows(&b.content(&table)), kept);
    assert_eq!(b.strokes(&book), drawn);
    let written = |id: &str| b.store.lock().unwrap().get_page(id).unwrap().updated_at;
    let before = (written(&table), written(&book));

    b.restore(&folder_id);
    assert_eq!(rows(&b.content(&table)), kept);
    assert_eq!(b.strokes(&book), drawn);
    assert_eq!(
        (written(&table), written(&book)),
        before,
        "aucune des deux n'est réécrite"
    );

    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(rows(&device.content(&table)), kept);
        assert_eq!(device.strokes(&book), drawn);
        assert_eq!(device.conflicts(), 0);
    }
}
