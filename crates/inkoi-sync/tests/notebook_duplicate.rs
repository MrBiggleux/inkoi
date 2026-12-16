//! Page de carnet dupliquée (#666), entre deux appareils : la copie arrive avec ses propres
//! identifiants (page, tracés, images, textes, décorations), modifier l'une ne change pas l'autre
//! d'un côté comme de l'autre, le PDF de fond cité par les deux pages reste cité tant qu'il en
//! reste une, et une copie retirée puis remise (annuler, rétablir) revient entière, une seule fois.
//!
//! La copie est faite par l'interface (`duplicatePage`, `src/features/ink/notebookPages.ts`) et
//! écrite par l'enregistrement ordinaire. Ce que l'interface écrit alors est une donnée d'essai
//! (`duplicatedPage.json`), produite et tenue à jour par l'essai de cette fonction
//! (`notebookPages.test.ts`) : c'est elle qui est rejouée ici, pas une imitation.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;

use chrono::{Duration, Utc};
use inkoi_core::citations::{AttachmentStatus, ORPHAN_AFTER_DAYS};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

/// `stored` : le carnet tel que le cœur le garde ; `written` : ce que l'interface envoie après
/// « Dupliquer la page » sur sa deuxième page, jamais affichée.
const FIXTURE: &str = include_str!("../../../src/features/ink/test-fixtures/duplicatedPage.json");

const SOURCE: &str = "semaine";
const COPY: &str = "copie-1";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(n: u8, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:0>32}"),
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

    fn notebook(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
    }

    /// Page `page` du carnet, entière.
    fn page(&self, id: &str, page: &str) -> Value {
        self.notebook(id)["pages"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["id"] == page)
            .unwrap_or_else(|| panic!("page « {page} » absente"))
            .clone()
    }

    fn page_ids(&self, id: &str) -> Vec<String> {
        ids(&self.notebook(id)["pages"])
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

    /// Statut d'une pièce jointe dans l'inventaire, passé le délai où elle est dite « récente ».
    fn status(&self, file: &str) -> AttachmentStatus {
        let later = Utc::now() + Duration::days(ORPHAN_AFTER_DAYS + 1);
        self.store
            .lock()
            .unwrap()
            .attachment_inventory_at(self.attachments.path(), later)
            .unwrap()
            .files
            .into_iter()
            .find(|f| f.id == file)
            .unwrap_or_else(|| panic!("« {file} » absent du dossier"))
            .status
    }
}

/// Identifiants d'une liste d'objets (pages, tracés, images, textes, décorations).
fn ids(list: &Value) -> Vec<String> {
    list.as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect()
}

/// Tous les identifiants d'une page : le sien, puis ceux de ce qu'elle porte.
fn all_ids(page: &Value) -> Vec<String> {
    let mut all = vec![page["id"].as_str().unwrap().to_owned()];
    for key in ["strokes", "images", "texts", "decorations"] {
        all.extend(ids(&page[key]));
    }
    all
}

/// Le carnet comme l'interface l'enregistre : seules les pages `changed` partent avec leurs
/// tracés, les autres avec leur nombre (`savePayload`).
fn as_saved(mut notebook: Value, changed: &[&str]) -> Value {
    for page in notebook["pages"].as_array_mut().unwrap() {
        if changed.contains(&page["id"].as_str().unwrap()) {
            continue;
        }
        let object = page.as_object_mut().unwrap();
        let count = object.remove("strokes").map_or(0, |s| s.as_array().map_or(0, Vec::len));
        object.insert("strokeCount".into(), json!(count));
    }
    notebook
}

fn stroke(id: &str) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] })
}

struct Scene {
    folder: TempDir,
    a: Device,
    b: Device,
    /// Le carnet.
    id: String,
    /// Ce que l'interface écrit pour la copie.
    written: Value,
    /// Pièce jointe du PDF de fond, citée par la page et par sa copie.
    pdf: String,
}

impl Scene {
    /// Un passage de chaque côté, deux fois : les états amorcés des deux côtés se rejoignent.
    fn settle(&self) {
        let root = self.folder.path();
        for _ in 0..2 {
            self.a.sync(root);
            self.b.sync(root);
        }
    }

    fn devices(&self) -> [&Device; 2] {
        [&self.a, &self.b]
    }
}

/// Deux appareils au même carnet, synchronisés ; puis la page dupliquée sur A, et synchronisée.
fn duplicated() -> Scene {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let b = Device::new(2, folder.path(), &key);
    let id = a
        .store
        .lock()
        .unwrap()
        .create_page(NewPage {
            parent_id: None,
            title: "Planificateur".into(),
            icon: None,
            kind: PageKind::Notebook,
        })
        .unwrap()
        .id;
    let stored = fixture["stored"].clone();
    let pdf = stored["pages"][1]["pdf"]["ref"].as_str().unwrap().to_owned();
    let photo = stored["pages"][1]["images"][0]["ref"].as_str().unwrap().to_owned();
    for file in [&pdf, &photo] {
        std::fs::write(a.attachments.path().join(file), b"fichier d'essai").unwrap();
    }
    a.write(&id, stored);
    let scene = Scene {
        folder,
        a,
        b,
        id,
        written: fixture["written"].clone(),
        pdf,
    };
    scene.settle();
    assert_eq!(scene.b.page_ids(&scene.id), ["sommaire", SOURCE, "notes"]);
    // « Dupliquer la page » sur A : l'enregistrement ordinaire, puis la synchronisation.
    scene.a.write(&scene.id, scene.written.clone());
    scene.settle();
    scene
}

#[test]
fn a_duplicated_page_reaches_the_other_device_with_its_own_identifiers() {
    let scene = duplicated();
    let id = &scene.id;
    for device in scene.devices() {
        assert_eq!(device.page_ids(id), ["sommaire", SOURCE, COPY, "notes"]);
        let (source, copy) = (device.page(id, SOURCE), device.page(id, COPY));
        // La page d'origine, écrite sans ses tracés, a gardé les siens.
        assert_eq!(ids(&source["strokes"]), ["a", "b"]);
        // La copie porte les mêmes tracés, objets et décorations, sous d'autres identifiants.
        assert_eq!(ids(&copy["strokes"]), ["copie-2", "copie-3"]);
        let (mine, theirs) = (all_ids(&copy), all_ids(&source));
        assert_eq!(mine.len(), theirs.len());
        let taken: HashSet<&String> = theirs.iter().collect();
        assert!(mine.iter().all(|id| !taken.contains(id)), "{mine:?} / {theirs:?}");
        assert_eq!(mine.iter().collect::<HashSet<_>>().len(), mine.len());
        for key in ["strokes", "images", "texts", "decorations"] {
            let strip = |page: &Value| {
                let mut item = page[key][0].clone();
                item.as_object_mut().unwrap().remove("id");
                item
            };
            assert_eq!(strip(&copy), strip(&source), "{key}");
        }
        // Même papier, même taille, et le même PDF : même pièce jointe, même page.
        for key in ["paper", "paperColor", "size", "pdf"] {
            assert_eq!(copy[key], source[key], "{key}");
        }
        assert_eq!(copy["pdf"]["ref"], scene.pdf.as_str());
        assert!(device.attachments.path().join(&scene.pdf).is_file());
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}

#[test]
fn changing_the_copy_on_one_device_and_the_original_on_the_other_keeps_them_apart() {
    let scene = duplicated();
    let id = &scene.id;

    // Sur B, la copie : un tracé effacé, le texte réécrit.
    let mut on_b = scene.b.notebook(id);
    {
        let copy = &mut on_b["pages"][2];
        assert_eq!(copy["id"], COPY);
        copy["strokes"].as_array_mut().unwrap().remove(0);
        copy["texts"][0]["text"] = json!("Mardi : gratin");
    }
    scene.b.write(id, as_saved(on_b, &[COPY]));
    // En même temps sur A, la page d'origine : un tracé de plus, la décoration retirée.
    let mut on_a = scene.a.notebook(id);
    {
        let source = &mut on_a["pages"][1];
        assert_eq!(source["id"], SOURCE);
        source["strokes"].as_array_mut().unwrap().push(stroke("c"));
        source.as_object_mut().unwrap().remove("decorations");
    }
    scene.a.write(id, as_saved(on_a, &[SOURCE]));
    scene.settle();

    for device in scene.devices() {
        let (source, copy) = (device.page(id, SOURCE), device.page(id, COPY));
        // Chaque page n'a reçu que ce qui lui a été fait.
        assert_eq!(ids(&source["strokes"]), ["a", "b", "c"]);
        assert_eq!(source["texts"][0]["text"], "Lundi : soupe");
        assert!(source.get("decorations").is_none(), "{source}");
        assert_eq!(ids(&copy["strokes"]), ["copie-3"]);
        assert_eq!(copy["texts"][0]["text"], "Mardi : gratin");
        assert_eq!(ids(&copy["decorations"]), ["copie-6"]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}

#[test]
fn removing_one_of_the_two_pages_keeps_the_pdf_cited_on_both_devices() {
    let scene = duplicated();
    let id = &scene.id;
    // La page d'origine est supprimée sur A : la copie cite encore le fichier.
    let mut pages = scene.written["pages"].as_array().unwrap().clone();
    pages.retain(|p| p["id"] != SOURCE);
    let mut without = scene.written.clone();
    without["pages"] = Value::Array(pages);
    scene.a.write(id, as_saved(without, &[]));
    scene.settle();
    for device in scene.devices() {
        assert_eq!(device.page_ids(id), ["sommaire", COPY, "notes"]);
        assert_eq!(device.page(id, COPY)["pdf"]["ref"], scene.pdf.as_str());
        assert_eq!(ids(&device.page(id, COPY)["strokes"]), ["copie-2", "copie-3"]);
        assert_eq!(device.status(&scene.pdf), AttachmentStatus::Cited);
        assert!(device.attachments.path().join(&scene.pdf).is_file());
    }
}

#[test]
fn a_copy_removed_then_put_back_comes_back_whole_and_once() {
    let scene = duplicated();
    let id = &scene.id;
    // « Annuler » sur A : la copie est retirée.
    let mut pages = scene.written["pages"].as_array().unwrap().clone();
    pages.retain(|p| p["id"] != COPY);
    let mut undone = scene.written.clone();
    undone["pages"] = Value::Array(pages);
    scene.a.write(id, undone);
    scene.settle();
    for device in scene.devices() {
        assert_eq!(device.page_ids(id), ["sommaire", SOURCE, "notes"]);
        assert_eq!(ids(&device.page(id, SOURCE)["strokes"]), ["a", "b"]);
    }
    // « Rétablir » : la même page revient, avec ses identifiants et ses tracés.
    scene.a.write(id, scene.written.clone());
    scene.settle();
    for device in scene.devices() {
        assert_eq!(device.page_ids(id), ["sommaire", SOURCE, COPY, "notes"]);
        let copy = device.page(id, COPY);
        assert_eq!(ids(&copy["strokes"]), ["copie-2", "copie-3"]);
        assert_eq!(ids(&copy["images"]), ["copie-4"]);
        assert_eq!(ids(&copy["texts"]), ["copie-5"]);
        assert_eq!(ids(&copy["decorations"]), ["copie-6"]);
        assert_eq!(ids(&device.page(id, SOURCE)["strokes"]), ["a", "b"]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}
