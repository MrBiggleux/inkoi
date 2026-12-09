//! Écriture pendant qu'un journal manque (#646).
//!
//! Le client de fichiers (iCloud Drive, Dropbox…) copie les journaux d'une page dans n'importe
//! quel ordre : un appareil peut faire un passage alors qu'un journal manque encore. Une partie
//! dont le journal n'est pas arrivé attend : elle se lit, ne s'écrit pas, et rien n'est amorcé ni
//! retiré à sa place. Un état ne s'aligne jamais sur une page qui ne l'a pas absorbé.
//!
//! Une page qui attend peut en sortir par une copie modifiable (#649) : une page sœur neuve, avec
//! ses propres états, qui rejoint les autres appareils comme une page créée ici ; l'original
//! continue d'attendre, et rien ne se double quand son journal arrive. Un tableau blanc en sort de
//! même (#653) : sa copie est un tableau créé ici, tenu en Yjs dès sa création.
//!
//! Chaque essai fait de vrais passages de synchronisation entre deux appareils, en retenant le
//! dossier d'un seul journal (`Held`), comme un fichier pas encore copié.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use inkoi_core::awaiting_copy::AwaitingCopy;
use inkoi_core::error::CoreError;
use inkoi_core::versions::VersionOrigin;
use inkoi_core::whiteboard::WhiteboardWrite;
use inkoi_core::{NewPage, Page, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
}

impl Device {
    fn new(n: u64, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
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
        let id = self
            .store
            .lock()
            .unwrap()
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        self.write(&id, content);
        id
    }

    /// Écriture comme l'interface l'envoie (`pages_update`).
    fn try_write(&self, id: &str, content: Value) -> Result<Page, CoreError> {
        std::thread::sleep(std::time::Duration::from_millis(5));
        self.store.lock().unwrap().update_page(
            id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
    }

    fn write(&self, id: &str, content: Value) {
        self.try_write(id, content).unwrap();
    }

    fn content(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
    }

    fn awaiting(&self, id: &str) -> Option<bool> {
        self.store.lock().unwrap().doc_awaiting(id).unwrap()
    }

    /// Ce que l'éditeur demande (`pages_awaiting`) : la page, ou une page de son carnet, attend.
    fn awaits(&self, id: &str) -> bool {
        self.store.lock().unwrap().awaits_journal(id).unwrap()
    }

    /// Ce carnet avec un tracé de plus sur la page `page`, comme l'éditeur l'envoie : les autres
    /// pages sans leurs tracés (`savePayload`), qu'elles gardent.
    fn with_stroke(&self, id: &str, page: &str, stroke_id: &str) -> Value {
        let mut content = self.content(id);
        let mut found = false;
        for sheet in content["pages"].as_array_mut().unwrap() {
            if sheet["id"] == page {
                sheet["strokes"].as_array_mut().unwrap().push(stroke(stroke_id));
                found = true;
            } else {
                sheet.as_object_mut().unwrap().remove("strokes");
            }
        }
        assert!(found, "page du carnet");
        content
    }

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

    /// Tableau blanc : des objets écrits ou retirés, comme la vue les enverra (`whiteboards_write`).
    fn draw(&self, id: &str, items: Vec<Value>, removed: &[&str]) -> Result<(), CoreError> {
        std::thread::sleep(std::time::Duration::from_millis(5));
        let write = WhiteboardWrite {
            items,
            removed: removed.iter().map(|id| (*id).to_owned()).collect(),
            ..WhiteboardWrite::default()
        };
        self.store.lock().unwrap().whiteboard_write(id, write).map(|_| ())
    }

    /// Identifiants des objets d'un tableau, triés : un objet doublé s'y voit.
    fn items(&self, id: &str) -> Vec<String> {
        let mut ids: Vec<String> = self.content(id)["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap().to_owned())
            .collect();
        ids.sort();
        ids
    }

    /// « Faire une copie modifiable » (#649), comme l'interface l'envoie (`pages_copy_awaiting`).
    fn copy(&self, id: &str, title: &str) -> AwaitingCopy {
        self.store.lock().unwrap().copy_awaiting_page(id, Some(title)).unwrap()
    }

    /// Textes des paragraphes d'un document, dans l'ordre : un texte doublé s'y voit.
    fn texts(&self, id: &str) -> Vec<String> {
        self.content(id)["content"]
            .as_array()
            .unwrap()
            .iter()
            .map(|block| {
                block["content"]
                    .as_array()
                    .map(|inline| inline.iter().filter_map(|t| t["text"].as_str()).collect::<String>())
                    .unwrap_or_default()
            })
            .collect()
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

/// Dossier du journal d'un document de `author`, mis de côté : le client de fichiers ne l'a pas
/// encore copié. Rendu par [`Held::release`].
struct Held {
    folder: PathBuf,
    aside: PathBuf,
}

impl Held {
    fn new(root: &Path, author: &Device, doc_id: &str) -> Self {
        let folder = root
            .join("devices")
            .join(&author.id)
            .join("docs")
            .join(author.vault.file_name("doc", doc_id));
        assert!(folder.is_dir(), "journal publié : {doc_id}");
        let aside = root.join(format!("en-route-{}", author.vault.file_name("doc", doc_id)));
        std::fs::rename(&folder, &aside).unwrap();
        Self { folder, aside }
    }

    fn release(self) {
        std::fs::rename(&self.aside, &self.folder).unwrap();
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

fn sheet(id: &str, strokes: &[&str]) -> Value {
    json!({ "id": id, "paper": "lined", "strokes": strokes.iter().map(|s| stroke(s)).collect::<Vec<_>>() })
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

fn document(texts: &[&str]) -> Value {
    json!({ "type": "doc", "content": texts.iter().map(|t| paragraph(t)).collect::<Vec<_>>() })
}

fn pages(expected: &[(&str, &[&str])]) -> Vec<(String, Vec<String>)> {
    expected
        .iter()
        .map(|(id, strokes)| ((*id).to_owned(), strokes.iter().map(|s| (*s).to_owned()).collect()))
        .collect()
}

fn refused<T: std::fmt::Debug>(written: Result<T, CoreError>) {
    match written {
        Err(CoreError::AwaitingJournal(_)) => {}
        other => panic!("écriture refusée attendue, obtenu {other:?}"),
    }
}

/// Carnet d'une page (« p1 », tracé « a ») connu des deux appareils, états Yjs en place.
fn shared_notebook(a: &Device, b: &Device, root: &Path) -> String {
    let id = a.create(PageKind::Notebook, "Carnet", notebook(vec![sheet("p1", &["a"])]));
    settle(root, a, b);
    assert_eq!(b.awaiting(&id), Some(false));
    id
}

#[test]
fn carnet_page_ajoutee_dont_le_journal_arrive_apres_celui_du_carnet() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);

    // A ajoute p2 ; le journal de p2 n'est pas encore copié quand B fait son passage.
    a.write(&id, notebook(vec![sheet("p1", &["a"]), sheet("p2", &["x"])]));
    a.sync(root);
    let held = Held::new(root, &a, &format!("{id}#p2"));
    b.sync(root);
    // B ne peut pas montrer p2, dont il n'a que la place dans l'ordre du carnet.
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a"])]));

    // B dessine sur p1 : l'ordre du carnet garde p2, qui attend son journal.
    b.write(&id, b.with_stroke(&id, "p1", "c"));
    held.release();
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "c"]), ("p2", &["x"])]));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn carnet_page_dont_le_journal_manque_se_lit_et_ne_s_ecrit_pas() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(
        PageKind::Notebook,
        "Carnet",
        notebook(vec![sheet("p1", &["a"]), sheet("p2", &["x"])]),
    );
    a.sync(root);
    a.sync(root);
    // B reçoit le carnet sans aucun journal : il attend, se lit, ne s'écrit pas.
    let held_root = Held::new(root, &a, &id);
    let held_page = Held::new(root, &a, &format!("{id}#p2"));
    b.sync(root);
    assert_eq!(b.awaiting(&id), Some(true));
    assert!(b.awaits(&id));
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a"]), ("p2", &["x"])]));
    refused(b.try_write(&id, b.with_stroke(&id, "p1", "refusé")));

    // Le journal du carnet arrive, pas celui de p2 : p2 se lit d'ici, ne s'écrit pas. Le carnet
    // est annoncé (son éditeur se relit), et attend encore pour l'éditeur.
    held_root.release();
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert_eq!(b.awaiting(&id), Some(false));
    assert!(b.awaits(&id));
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a"]), ("p2", &["x"])]));
    refused(b.try_write(&id, b.with_stroke(&id, "p2", "refusé")));
    // p1, elle, a son état : elle s'écrit, et p2 reste.
    b.write(&id, b.with_stroke(&id, "p1", "c"));
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a", "c"]), ("p2", &["x"])]));

    // Le journal de p2 arrive : l'attente est levée, annoncée sous le nom du carnet (celui que
    // l'éditeur suit), et p2 s'écrit.
    held_page.release();
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert!(
        !report.changed.iter().any(|changed| changed.contains('#')),
        "{:?}",
        report.changed
    );
    assert!(!b.awaits(&id));
    b.write(&id, b.with_stroke(&id, "p2", "y"));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "c"]), ("p2", &["x", "y"])]));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn carnet_page_supprimee_ailleurs_dont_le_journal_du_carnet_manque() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(
        PageKind::Notebook,
        "Carnet",
        notebook(vec![sheet("p1", &["a"]), sheet("p2", &["x"])]),
    );
    settle(root, &a, &b);

    // A supprime p2 ; le journal du carnet (l'ordre) n'est pas encore copié.
    a.write(&id, notebook(vec![sheet("p1", &["a"])]));
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    // B ne sait rien de la suppression : il dessine sur p1, p2 reste chez lui.
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a"]), ("p2", &["x"])]));
    b.write(&id, b.with_stroke(&id, "p1", "c"));
    held.release();
    settle(root, &a, &b);
    // La suppression de A passe, le tracé de B aussi.
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "c"])]));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn carnet_journal_d_une_page_arrive_avant_celui_du_carnet() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);

    // A ajoute p2 ; c'est le journal du carnet qui est en retard, celui de p2 est là.
    a.write(&id, notebook(vec![sheet("p1", &["a"]), sheet("p2", &["x"])]));
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    assert_eq!(b.strokes(&id), pages(&[("p1", &["a"])]));
    b.write(&id, b.with_stroke(&id, "p1", "c"));
    held.release();
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p1", &["a", "c"]), ("p2", &["x"])]));
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn carnet_sans_rien_en_attente_s_ecrit_comme_avant() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    b.write(&id, b.with_stroke(&id, "p1", "c"));
    b.write(&id, notebook(vec![sheet("p0", &["z"]), sheet("p1", &["a", "c"])]));
    a.write(&id, a.with_stroke(&id, "p1", "d"));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.strokes(&id), pages(&[("p0", &["z"]), ("p1", &["a", "c", "d"])]));
        assert_eq!(device.conflicts(), 0);
        assert!(!device.awaits(&id));
    }
    // Un tracé reçu d'ailleurs est annoncé sous le nom du carnet, que son éditeur suit.
    a.write(&id, a.with_stroke(&id, "p0", "e"));
    a.sync(root);
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert_eq!(b.strokes(&id), pages(&[("p0", &["e", "z"]), ("p1", &["a", "c", "d"])]));
}

#[test]
fn diagramme_recu_sans_son_journal_ne_s_ecrit_pas() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Diagram, "Schéma", diagram(&["n1"]));
    a.sync(root);
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    assert_eq!(b.awaiting(&id), Some(true));
    assert!(b.awaits(&id));
    assert_eq!(b.nodes(&id), ["n1"]);
    refused(b.try_write(&id, diagram(&["n1", "refusé"])));
    assert_eq!(b.nodes(&id), ["n1"]);

    // Le journal arrive : l'attente est levée, et annoncée même si le contenu ne change pas ;
    // l'écriture repasse et atteint A.
    held.release();
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert_eq!(b.awaiting(&id), Some(false));
    assert!(!b.awaits(&id));
    b.write(&id, diagram(&["n1", "n2"]));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.nodes(&id), ["n1", "n2"]);
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn document_recu_sans_son_journal_ne_s_ecrit_pas_hors_de_l_editeur() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Document, "Notes", document(&["Intro"]));
    a.store.lock().unwrap().doc_state(&id).unwrap();
    a.sync(root);
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    assert_eq!(b.awaiting(&id), Some(true));
    // Ce que ferait une tâche cochée depuis l'agenda : refusé, plutôt que perdu au journal.
    refused(b.try_write(&id, document(&["Intro", "Refusé"])));

    held.release();
    b.sync(root);
    assert_eq!(b.awaiting(&id), Some(false));
    b.write(&id, document(&["Intro", "Ajouté par B"]));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.content(&id)["content"][1]["content"][0]["text"], "Ajouté par B");
        assert_eq!(device.conflicts(), 0);
    }
}

/// Garde contre une fausse attente : un geste local ne laisse jamais une page que l'ordre cite
/// sans état. L'éditeur mettrait tout le carnet en lecture seule, sans sortie, sur l'appareil
/// même qui l'a écrit. Vérifié après chaque geste, avant et après les passages, des deux côtés.
#[test]
fn carnet_aucun_geste_local_ne_le_met_en_attente() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    let check = |id: &str, gesture: &str| {
        assert!(!a.awaits(id), "{gesture} : attente sur l'appareil qui l'a fait");
        settle(root, &a, &b);
        for device in [&a, &b] {
            assert!(!device.awaits(id), "{gesture} : attente après les passages");
        }
    };

    a.write(&id, notebook(vec![sheet("p1", &["a"]), sheet("p2", &["x"])]));
    check(&id, "page ajoutée");
    b.write(&id, b.with_stroke(&id, "p2", "y"));
    check(&id, "tracé");
    a.write(&id, notebook(vec![sheet("p2", &["x", "y"]), sheet("p1", &["a"])]));
    check(&id, "pages réordonnées");
    let version = a
        .store
        .lock()
        .unwrap()
        .create_version(&id, VersionOrigin::Manual, Some("deux pages"))
        .unwrap()
        .id;
    b.write(&id, notebook(vec![sheet("p2", &["x", "y"])]));
    check(&id, "page supprimée");

    // Version restaurée : elle ramène p1, supprimée depuis.
    a.store.lock().unwrap().restore_version(&version).unwrap();
    assert_eq!(a.strokes(&id).len(), 2, "la version ramène deux pages");
    check(&id, "version restaurée");

    {
        let store = a.store.lock().unwrap();
        store.trash_page(&id).unwrap();
        store.trash_restore(&id, None).unwrap();
    }
    check(&id, "corbeille puis retour");

    // Carnet dupliqué, comme l'interface le fait : une page neuve, au contenu complet.
    let copy = a.create(PageKind::Notebook, "Copie", a.content(&id));
    check(&copy, "carnet dupliqué");
    check(&id, "carnet dupliqué (original)");

    // PDF et image importés : des champs de page, et une page de plus.
    let mut content = a.content(&id);
    content["pages"][0]["images"] =
        json!([{ "id": "i1", "ref": "0b6c6f2e-image.png", "x": 10, "y": 10, "width": 200, "ratio": 1 }]);
    content["pages"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "id": "pdf1", "paper": "blank", "strokes": [], "pdf": { "ref": "0b6c6f2e-cours.pdf", "page": 1, "width": 600, "height": 800 } }));
    a.write(&id, content);
    check(&id, "PDF et image importés");
    assert_eq!(b.strokes(&id).len(), a.strokes(&id).len());
}

// ---------------------------------------------------------------------------------------------
// Copie modifiable d'une page qui attend (#649)

/// Document : la copie s'écrit tout de suite, l'original refuse ; le journal de l'original arrive
/// après la copie : l'original se rouvre, la copie garde ses écritures, rien n'est doublé, et la
/// copie se modifie des deux côtés.
#[test]
fn document_en_attente_copie_modifiable() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Document, "Notes", document(&["Intro"]));
    a.store.lock().unwrap().doc_state(&id).unwrap();
    a.write(&id, document(&["Intro", "Suite de A"]));
    a.sync(root);
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    assert!(b.awaits(&id));

    let copy = b.copy(&id, "Notes (copie)");
    let copy_id = copy.page.id.clone();
    assert_eq!(copy.missing_pages, 0);
    assert_eq!(b.texts(&copy_id), ["Intro", "Suite de A"]);
    // La copie s'ouvre et s'écrit tout de suite ; l'original attend toujours.
    assert!(!b.awaits(&copy_id));
    b.store.lock().unwrap().doc_state(&copy_id).unwrap();
    b.write(&copy_id, document(&["Intro", "Suite de A", "Écrit sur la copie"]));
    refused(b.try_write(&id, document(&["Intro", "Refusé"])));
    assert_eq!(b.awaiting(&id), Some(true));
    b.sync(root);
    refused(b.try_write(&id, document(&["Intro", "Refusé"])));

    // Le journal de l'original arrive : il se rouvre à l'écriture.
    held.release();
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert!(!b.awaits(&id));
    b.write(&id, document(&["Intro", "Suite de A", "Ajouté par B"]));
    settle(root, &a, &b);
    // La copie a rejoint A comme une page créée sur B : elle s'y écrit.
    assert!(!a.awaits(&copy_id));
    a.store.lock().unwrap().doc_state(&copy_id).unwrap();
    a.write(
        &copy_id,
        document(&["Intro", "Suite de A", "Écrit sur la copie", "Ajouté par A"]),
    );
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.texts(&id), ["Intro", "Suite de A", "Ajouté par B"]);
        assert_eq!(
            device.texts(&copy_id),
            ["Intro", "Suite de A", "Écrit sur la copie", "Ajouté par A"]
        );
        assert!(!device.awaits(&id) && !device.awaits(&copy_id));
        assert_eq!(device.conflicts(), 0);
    }
}

/// Diagramme : mêmes règles, formes jamais doublées.
#[test]
fn diagramme_en_attente_copie_modifiable() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Diagram, "Schéma", diagram(&["n1"]));
    a.sync(root);
    a.sync(root);
    let held = Held::new(root, &a, &id);
    b.sync(root);
    assert!(b.awaits(&id));

    let copy_id = b.copy(&id, "Schéma (copie)").page.id;
    assert_eq!(b.nodes(&copy_id), ["n1"]);
    b.write(&copy_id, diagram(&["n1", "copie"]));
    refused(b.try_write(&id, diagram(&["n1", "refusé"])));

    held.release();
    b.sync(root);
    assert!(!b.awaits(&id));
    b.write(&id, diagram(&["n1", "n2"]));
    settle(root, &a, &b);
    a.write(&copy_id, diagram(&["n1", "copie", "par-a"]));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(device.nodes(&id), ["n1", "n2"]);
        assert_eq!(device.nodes(&copy_id), ["copie", "n1", "par-a"]);
        assert_eq!(device.conflicts(), 0);
    }
}

/// Carnet dont une page n'est pas arrivée : la copie porte les pages présentes, dans l'ordre, et
/// dit combien manquent ; quand le journal de la page arrive, l'original la montre, la copie garde
/// ses tracés, aucun tracé n'est doublé, et la copie se modifie des deux côtés.
#[test]
fn carnet_en_attente_copie_avec_les_pages_presentes() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    a.write(
        &id,
        notebook(vec![sheet("p0", &["z"]), sheet("p1", &["a"]), sheet("p2", &["x"])]),
    );
    a.sync(root);
    let held = Held::new(root, &a, &format!("{id}#p2"));
    b.sync(root);
    assert!(b.awaits(&id));
    assert_eq!(b.strokes(&id), pages(&[("p0", &["z"]), ("p1", &["a"])]));

    let copy = b.copy(&id, "Carnet (copie)");
    let copy_id = copy.page.id.clone();
    assert_eq!(copy.missing_pages, 1);
    assert_eq!(b.strokes(&copy_id), pages(&[("p0", &["z"]), ("p1", &["a"])]));
    assert!(!b.awaits(&copy_id));
    b.write(&copy_id, b.with_stroke(&copy_id, "p1", "c"));
    // L'original refuse toujours une écriture qui touche la page attendue.
    refused(b.try_write(&id, b.with_stroke(&id, "p0", "refusé").tap_page("p2")));
    b.sync(root);

    held.release();
    settle(root, &a, &b);
    assert!(!b.awaits(&id));
    a.write(&copy_id, a.with_stroke(&copy_id, "p0", "d"));
    b.write(&id, b.with_stroke(&id, "p2", "y"));
    settle(root, &a, &b);
    for device in [&a, &b] {
        assert_eq!(
            device.strokes(&id),
            pages(&[("p0", &["z"]), ("p1", &["a"]), ("p2", &["x", "y"])])
        );
        assert_eq!(
            device.strokes(&copy_id),
            pages(&[("p0", &["d", "z"]), ("p1", &["a", "c"])])
        );
        assert!(!device.awaits(&id) && !device.awaits(&copy_id));
        assert_eq!(device.conflicts(), 0);
    }
}

/// Une page qui n'attend pas ne se copie pas par ce chemin : il y a la duplication.
fn board_stroke(id: &str, x: f64, y: f64) -> Value {
    json!({ "id": id, "type": "stroke", "tool": "pen", "color": "currentColor", "size": 4,
            "points": [{ "x": x, "y": y, "p": 0.5 }, { "x": x + 10.0, "y": y + 10.0, "p": 0.6 }] })
}

/// Un cadre, un post-it et un tracé dans la région (0,0), un post-it et un tracé dans la région
/// (2,-2).
fn board() -> Value {
    let note = |id: &str, x: f64, y: f64, text: &str| {
        json!({ "id": id, "type": "note", "x": x, "y": y, "width": 200, "height": 200, "rotate": 0,
                "hue": "yellow", "text": text, "fontSize": 20, "bold": false })
    };
    json!({ "schema": 1, "background": "dots", "items": [
        { "id": "c1", "type": "frame", "x": -40, "y": -40, "width": 1600, "height": 900,
          "title": "Atelier du lundi", "hue": null },
        note("n1", 0.0, 0.0, "Idée lumineuse"),
        board_stroke("s1", 120.0, 80.0),
        note("n2", 5000.0, -3000.0, "Plus loin"),
        board_stroke("s2", 5100.0, -2900.0),
    ] })
}

/// Tableau blanc (#653) : il attend le journal de son enveloppe et celui d'une région, qui ne
/// viennent pas. La copie est un tableau neuf, tenu en Yjs dès sa création, avec tout ce qui est
/// présent ici, rangé par régions : elle s'écrit tout de suite et rejoint l'autre appareil comme
/// un tableau créé ici. L'original refuse ; ses journaux arrivent après la copie : il se met à
/// jour et se rouvre, sans rien doubler, et la copie garde ce qui y a été écrit.
#[test]
fn tableau_en_attente_copie_modifiable() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Whiteboard, "Atelier", board());
    a.sync(root);
    // Ce que A écrit ensuite ne part que par les journaux.
    a.draw(&id, vec![board_stroke("sa", 150.0, 150.0)], &["n1"]).unwrap();
    a.sync(root);
    let near = format!("{id}@0,0");
    let held = [Held::new(root, &a, &id), Held::new(root, &a, &near)];
    b.sync(root);
    assert!(b.awaits(&id));
    assert_eq!((b.awaiting(&id), b.awaiting(&near)), (Some(true), Some(true)));
    // La copie de la page reçue se lit : elle a encore le post-it que A a retiré, pas son tracé.
    assert_eq!(b.items(&id), ["c1", "n1", "n2", "s1", "s2"]);
    refused(b.draw(&id, vec![board_stroke("refusé", 160.0, 160.0)], &[]));

    let copy = b.copy(&id, "Atelier (copie)");
    let copy_id = copy.page.id.clone();
    assert_eq!(copy.missing_pages, 0);
    assert_eq!(copy.page.kind, PageKind::Whiteboard);
    assert_eq!(b.items(&copy_id), b.items(&id), "tout ce qui est présent ici");
    assert_eq!(b.content(&copy_id)["background"], "dots");
    // La copie s'écrit tout de suite ; l'original attend toujours, avant et après un passage.
    assert!(!b.awaits(&copy_id));
    assert_eq!(b.awaiting(&copy_id), Some(false));
    b.draw(&copy_id, vec![board_stroke("sc", 160.0, 160.0)], &[]).unwrap();
    refused(b.draw(&id, vec![board_stroke("refusé", 160.0, 160.0)], &[]));
    let report = b.sync(root);
    assert_eq!(report.conflicts, []);
    refused(b.draw(&id, vec![board_stroke("refusé", 160.0, 160.0)], &[]));
    assert_eq!((b.awaiting(&id), b.awaiting(&near)), (Some(true), Some(true)));

    // Les journaux de l'original arrivent : il se met à jour et se rouvre à l'écriture.
    for journal in held {
        journal.release();
    }
    let report = b.sync(root);
    assert!(report.changed.contains(&id), "{:?}", report.changed);
    assert!(!b.awaits(&id));
    assert_eq!(b.items(&id), ["c1", "n2", "s1", "s2", "sa"]);
    b.draw(&id, vec![board_stroke("sb", 170.0, 170.0)], &[]).unwrap();
    settle(root, &a, &b);
    // La copie a rejoint A comme un tableau créé sur B : elle n'y attend rien, et s'y écrit.
    assert!(!a.awaits(&copy_id));
    assert_eq!(
        a.store.lock().unwrap().get_page(&copy_id).unwrap().title,
        "Atelier (copie)"
    );
    a.draw(&copy_id, vec![board_stroke("sd", 180.0, 180.0)], &[]).unwrap();
    settle(root, &a, &b);
    for device in [&a, &b] {
        // Rien de doublé dans l'original, rien de la copie dedans ; la copie garde ses écritures
        // et le post-it que l'original a perdu.
        assert_eq!(device.items(&id), ["c1", "n2", "s1", "s2", "sa", "sb"]);
        assert_eq!(device.items(&copy_id), ["c1", "n1", "n2", "s1", "s2", "sc", "sd"]);
        assert!(!device.awaits(&id) && !device.awaits(&copy_id));
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.content(&id), b.content(&id));
    assert_eq!(a.content(&copy_id), b.content(&copy_id));
}

#[test]
fn page_qui_n_attend_pas_ne_se_copie_pas() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = shared_notebook(&a, &b, root);
    let before = b.store.lock().unwrap().list_pages().unwrap().len();
    match b.store.lock().unwrap().copy_awaiting_page(&id, None) {
        Err(CoreError::NotAwaitingJournal(_)) => {}
        other => panic!("refus attendu, obtenu {other:?}"),
    }
    assert_eq!(b.store.lock().unwrap().list_pages().unwrap().len(), before);
}

/// Une page du carnet ajoutée au contenu, comme l'éditeur l'envoie quand on y dessine.
trait TapPage {
    fn tap_page(self, page: &str) -> Value;
}

impl TapPage for Value {
    fn tap_page(mut self, page: &str) -> Value {
        self["pages"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "id": page, "paper": "lined", "strokes": [stroke("refusé")] }));
        self
    }
}
