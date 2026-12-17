//! PDF importé dans un carnet, puis page vierge ajoutée (ADR 0022, lot 4), entre deux appareils :
//! un PDF en paysage arrive avec ses pages à leur taille et fait passer le carnet au schéma 3 des
//! deux côtés ; la page vierge qui suit arrive à la taille de sa voisine, et un tracé posé dessus
//! par l'autre appareil revient ; un PDF en A4 portrait laisse le carnet au schéma 2 partout.
//!
//! Le garde-fou lui-même (schéma 3, journal au format 3, appareil resté en arrière) est essayé par
//! `sized_page_schema.rs` sur des carnets fabriqués à la main. Ici, c'est ce que l'interface écrit
//! vraiment qui est rejoué : `importedPdf.json`, produit et tenu à jour par l'essai de ses
//! opérations (`src/features/ink/notebookPages.sized.test.ts`).

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

/// `imported` : ce que l'interface envoie après l'import du PDF ; `withBlank` : après l'ajout
/// d'une page vierge à la suite de la deuxième page, à une autre ouverture du carnet.
const FIXTURE: &str = include_str!("../../../src/features/ink/test-fixtures/importedPdf.json");

/// Schémas d'un carnet : rangé page par page, puis avec une page à taille propre.
const NOTEBOOK_SCHEMA: u16 = 2;
const SIZED_PAGE_SCHEMA: u16 = 3;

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

    fn schema(&self, id: &str) -> u16 {
        self.store.lock().unwrap().get_page(id).unwrap().schema
    }

    fn pages(&self, id: &str) -> Vec<Value> {
        self.notebook(id)["pages"].as_array().unwrap().clone()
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

struct Scene {
    folder: TempDir,
    a: Device,
    b: Device,
    /// Le carnet.
    id: String,
    /// La scène de la donnée d'essai : `imported`, `withBlank`, `blank`, `pdf`.
    written: Value,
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

/// Deux appareils ; sur A, un carnet neuf reçoit le PDF `name` de la donnée d'essai, comme
/// l'interface l'écrit. Synchronisés.
fn imported(name: &str) -> Scene {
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
    let written = fixture[name].clone();
    // Le PDF, en pièce jointe sur A : un fichier d'essai, seul son nom compte ici.
    let pdf = written["pdf"].as_str().unwrap();
    std::fs::write(a.attachments.path().join(pdf), b"fichier d'essai").unwrap();
    a.write(&id, written["imported"].clone());
    let scene = Scene {
        folder,
        a,
        b,
        id,
        written,
    };
    scene.settle();
    scene
}

fn sizes(pages: &[Value]) -> Vec<Value> {
    pages.iter().map(|page| page["size"].clone()).collect()
}

fn ids(pages: &[Value]) -> Vec<String> {
    pages
        .iter()
        .map(|page| page["id"].as_str().unwrap().to_owned())
        .collect()
}

fn landscape() -> Value {
    json!({ "width": 841.89, "height": 595.28 })
}

#[test]
fn a_landscape_pdf_and_the_blank_page_after_it_reach_the_other_device_at_their_size() {
    let scene = imported("landscape");
    let id = &scene.id;
    let pdf = scene.written["pdf"].as_str().unwrap();
    // L'import : trois pages à la taille de leur page de PDF, et le carnet au schéma 3 partout.
    for device in scene.devices() {
        let pages = device.pages(id);
        assert_eq!(ids(&pages), ["page-1", "page-2", "page-3"]);
        assert_eq!(sizes(&pages), vec![landscape(); 3]);
        assert!(pages.iter().all(|page| page["pdf"]["ref"] == pdf));
        assert_eq!(device.schema(id), SIZED_PAGE_SCHEMA);
        assert!(device.attachments.path().join(pdf).is_file());
    }
    // La page vierge, ajoutée sur A après la deuxième page : l'enregistrement ordinaire.
    let blank = scene.written["blank"].as_str().unwrap();
    scene.a.write(id, scene.written["withBlank"].clone());
    scene.settle();
    for device in scene.devices() {
        let pages = device.pages(id);
        assert_eq!(ids(&pages), ["page-1", "page-2", blank, "page-3"]);
        // Elle a la taille de la page qu'elle suit, sans son fond.
        assert_eq!(sizes(&pages), vec![landscape(); 4]);
        assert!(pages[2].get("pdf").is_none());
        assert_eq!(pages[2]["strokes"], json!([]));
        assert_eq!(device.schema(id), SIZED_PAGE_SCHEMA);
    }
    // B écrit sur la page vierge, près de son bord bas (650 unités sur 707,1) : le tracé revient
    // sur A, dans la même page, et rien d'autre ne bouge.
    let mut notebook = scene.b.notebook(id);
    notebook["pages"][2]["strokes"] = json!([scene_stroke()]);
    scene.b.write(id, notebook);
    scene.settle();
    for device in scene.devices() {
        let pages = device.pages(id);
        assert_eq!(ids(&pages), ["page-1", "page-2", blank, "page-3"]);
        assert_eq!(pages[2]["strokes"], json!([scene_stroke()]));
        assert_eq!(sizes(&pages), vec![landscape(); 4]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}

/// Le tracé de la donnée d'essai, posé sur la page vierge.
fn scene_stroke() -> Value {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    fixture["stroke"].clone()
}

/// ADR 0022 §1 et décision 4 : un PDF en A4 portrait ne pose aucune taille. Son carnet garde son
/// schéma sur chaque appareil, page vierge comprise : une version d'avant continue de le modifier.
#[test]
fn an_a4_portrait_pdf_leaves_the_notebook_at_schema_2_on_both_devices() {
    let scene = imported("a4");
    let id = &scene.id;
    scene.a.write(id, scene.written["withBlank"].clone());
    scene.settle();
    for device in scene.devices() {
        let pages = device.pages(id);
        assert_eq!(pages.len(), 4);
        assert!(pages.iter().all(|page| page.get("size").is_none()));
        assert_eq!(device.schema(id), NOTEBOOK_SCHEMA);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}

/// PDF mêlé : pages A4 sans taille, pages en paysage et Letter à leur taille, pages plus étirées
/// que les bornes à la borne. Tout arrive tel qu'écrit, et la page vierge suit sa voisine.
#[test]
fn a_mixed_pdf_reaches_the_other_device_with_each_page_at_its_size() {
    let scene = imported("mixed");
    let id = &scene.id;
    scene.a.write(id, scene.written["withBlank"].clone());
    scene.settle();
    let expected: Vec<Value> = scene.written["withBlank"]["pages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|page| page["size"].clone())
        .collect();
    assert_eq!(
        expected,
        [
            Value::Null,
            landscape(),
            landscape(),
            json!({ "width": 612, "height": 792 }),
            json!({ "width": 1060.83, "height": 3000 }),
            json!({ "width": 3000, "height": 1062 }),
        ]
    );
    for device in scene.devices() {
        assert_eq!(sizes(&device.pages(id)), expected);
        assert_eq!(device.schema(id), SIZED_PAGE_SCHEMA);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(scene.a.notebook(id), scene.b.notebook(id));
}
