//! Carnets synchronisés tracé par tracé (#109) : deux appareils qui écrivent en même temps dans le
//! même carnet gardent tous leurs tracés, sans copie en conflit.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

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

    /// Identifiants des tracés de chaque page, dans l'ordre des pages.
    fn strokes(&self, id: &str) -> Vec<(String, Vec<String>)> {
        self.notebook(id)["pages"]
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

fn stroke(id: &str) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] })
}

fn page(id: &str, strokes: &[&str]) -> Value {
    json!({ "id": id, "paper": "lined", "strokes": strokes.iter().map(|s| stroke(s)).collect::<Vec<_>>() })
}

fn setup() -> (TempDir, Device, Device, String) {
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
            title: "Carnet".into(),
            icon: None,
            kind: PageKind::Notebook,
        })
        .unwrap()
        .id;
    a.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a"])] }));
    (folder, a, b, id)
}

#[test]
fn strokes_drawn_at_the_same_time_on_two_devices_are_all_kept() {
    let (folder, a, b, id) = setup();
    let root = folder.path();
    a.sync(root);
    b.sync(root);
    assert_eq!(b.strokes(&id), [("p1".to_owned(), vec!["a".to_owned()])]);
    // Les deux appareils ont amorcé les états du carnet : un passage de plus de chaque côté
    // les met d'accord.
    a.sync(root);
    b.sync(root);
    for device in [&a, &b] {
        let states = device.store.lock().unwrap().doc_state_ids().unwrap();
        assert!(
            states.contains(&id) && states.contains(&format!("{id}#p1")),
            "{states:?}"
        );
    }

    // En même temps : A dessine « b » sur la page, B dessine « c » et ajoute une page.
    a.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a", "b"])] }));
    b.write(
        &id,
        json!({ "paper": "lined", "pages": [page("p1", &["a", "c"]), page("p2", &["d"])] }),
    );
    a.sync(root);
    b.sync(root);
    a.sync(root);

    for device in [&a, &b] {
        let pages = device.strokes(&id);
        assert_eq!(pages.len(), 2, "{pages:?}");
        let mut first = pages[0].1.clone();
        first.sort();
        assert_eq!(first, ["a", "b", "c"]);
        assert_eq!(pages[1], ("p2".to_owned(), vec!["d".to_owned()]));
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.notebook(&id), b.notebook(&id));

    // Une gomme d'un côté, un tracé de l'autre : le tracé effacé reste effacé.
    let mut on_a = a.notebook(&id);
    let kept: Vec<Value> = on_a["pages"][0]["strokes"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["id"] != "a")
        .cloned()
        .collect();
    on_a["pages"][0]["strokes"] = Value::Array(kept);
    a.write(&id, on_a);
    let mut on_b = b.notebook(&id);
    on_b["pages"][1]["strokes"].as_array_mut().unwrap().push(stroke("e"));
    b.write(&id, on_b);
    a.sync(root);
    b.sync(root);
    a.sync(root);
    for device in [&a, &b] {
        let pages = device.strokes(&id);
        assert!(!pages[0].1.contains(&"a".to_owned()), "{pages:?}");
        assert_eq!(pages[1].1, ["d", "e"]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.notebook(&id), b.notebook(&id));
}

#[test]
fn a_notebook_edited_before_its_first_sync_still_reaches_the_other_device() {
    let (folder, a, b, id) = setup();
    let root = folder.path();
    a.sync(root);
    // B reçoit le carnet et le modifie avant que les états ne circulent.
    b.sync(root);
    b.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a", "z"])] }));
    b.sync(root);
    a.sync(root);
    b.sync(root);
    a.sync(root);
    assert_eq!(a.notebook(&id), b.notebook(&id));
    assert_eq!(
        a.strokes(&id),
        [("p1".to_owned(), vec!["a".to_owned(), "z".to_owned()])]
    );
}
