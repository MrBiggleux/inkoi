//! Garde-fou des pages de carnet à taille propre (ADR 0022 §4, lot 1), de bout en bout : deux
//! appareils à jour échangent un carnet dont une page porte sa taille, sans conflit ; tous ses
//! états partent au format 3 du journal ; un appareil resté sur une version d'avant ne reçoit ni
//! la taille ni la page, ne détruit rien, et ce qu'il écrit reste fusionné.
//!
//! Rien n'écrit encore `size` dans l'interface : les carnets de ces essais sont fabriqués. Ce que
//! fait le vrai code d'avant devant ces fichiers a été relevé à part, sur ce code
//! (`fixtures/sonde_taille_avant.rs`).

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Mutex;

use inkoi_core::notebook_pages::NOTEBOOK_SCHEMA;
use inkoi_core::versions::VersionOrigin;
use inkoi_core::ynotebook::{self, page_doc_id};
use inkoi_core::{ydoc, NewPage, Page, PageKind, PagePatch, SqliteStore, SIZED_PAGE_SCHEMA};
use inkoi_sync::record::{open_json, seal_json, PageRecord};
use inkoi_sync::{create_vault, read_header, sync, Cursors, Journal, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

/// Dernier format du journal que lit une version d'avant ce lot.
const FORMAT_BEFORE: u16 = 2;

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

    fn create(&self, content: Value) -> String {
        let id = self
            .store
            .lock()
            .unwrap()
            .create_page(NewPage {
                parent_id: None,
                title: "Carnet de terrain".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap()
            .id;
        self.write(&id, content);
        id
    }

    /// Ce que fait l'interface : le carnet enregistré par `update_page`.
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
            .update_page_fields(
                id,
                PagePatch {
                    title: Some(title.into()),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    fn page(&self, id: &str) -> Page {
        self.store.lock().unwrap().get_page(id).unwrap()
    }

    fn notebook(&self, id: &str) -> Value {
        self.page(id).content
    }

    fn holds_in_yjs(&self, id: &str) -> bool {
        self.store.lock().unwrap().doc_awaiting(id).unwrap() == Some(false)
    }

    fn conflicts(&self) -> usize {
        let store = self.store.lock().unwrap();
        let pages = store.list_pages().unwrap();
        pages.iter().filter(|p| p.title.ends_with(CONFLICT_SUFFIX)).count()
    }

    fn origins(&self, id: &str) -> Vec<VersionOrigin> {
        let store = self.store.lock().unwrap();
        store.list_versions(id).unwrap().into_iter().map(|v| v.origin).collect()
    }
}

fn stroke(id: &str, y: i64) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 12, "y": y, "p": 0.5 }] })
}

fn page(id: &str, strokes: &[(&str, i64)]) -> Value {
    json!({ "id": id, "paper": "lined", "strokes": strokes.iter().map(|(s, y)| stroke(s, *y)).collect::<Vec<_>>() })
}

/// A4 en paysage, en points.
fn landscape() -> Value {
    json!({ "width": 841.89, "height": 595.28 })
}

fn sized(id: &str, strokes: &[(&str, i64)]) -> Value {
    let mut value = page(id, strokes);
    value["size"] = landscape();
    value
}

fn notebook(pages: Vec<Value>) -> Value {
    json!({ "paper": "dotted", "pages": pages })
}

/// Identifiants des tracés de chaque page, triés, dans l'ordre des pages.
fn strokes(notebook: &Value) -> Vec<(String, Vec<String>)> {
    notebook["pages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let mut ids: Vec<String> = p["strokes"]
                .as_array()
                .map(|strokes| strokes.iter().map(|s| s["id"].as_str().unwrap().to_owned()).collect())
                .unwrap_or_default();
            ids.sort();
            (p["id"].as_str().unwrap().to_owned(), ids)
        })
        .collect()
}

fn ids(of: &[&str]) -> Vec<String> {
    of.iter().map(|s| (*s).to_owned()).collect()
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let c = Device::new(2, folder.path(), &key);
    (folder, a, c)
}

/// Passages alternés jusqu'au calme ; échoue si les appareils ne cessent pas de s'écrire.
fn settle(root: &Path, devices: &[&Device]) -> Vec<SyncReport> {
    let mut reports = Vec::new();
    for _ in 0..6 {
        let round: Vec<SyncReport> = devices.iter().map(|d| d.sync(root)).collect();
        let quiet = round
            .iter()
            .all(|r| r.sent + r.docs_sent + r.received + r.docs_received == 0);
        reports.extend(round);
        if quiet {
            return reports;
        }
    }
    let trace: Vec<_> = reports
        .iter()
        .map(|r| (r.sent, r.received, r.docs_sent, r.docs_received))
        .collect();
    panic!("les appareils ne cessent pas de s'écrire : {trace:?}");
}

/// Un carnet de deux pages ordinaires, tenu en Yjs par les deux appareils, au schéma 2.
fn shared_notebook() -> (TempDir, Device, Device, String) {
    let (folder, a, c) = setup();
    let id = a.create(notebook(vec![page("p1", &[("a", 40)]), page("p2", &[("b", 60)])]));
    settle(folder.path(), &[&a, &c]);
    for device in [&a, &c] {
        assert!(device.holds_in_yjs(&id) && device.holds_in_yjs(&page_doc_id(&id, "p2")));
        assert_eq!(device.page(&id).schema, NOTEBOOK_SCHEMA);
    }
    assert_eq!(a.notebook(&id), c.notebook(&id));
    (folder, a, c, id)
}

/// Appareil resté sur une version d'avant, joué par ce qu'il peut lire et écrire dans le coffre :
/// il lit le journal jusqu'au format 2, y écrit au format 1 (celui de tout carnet avant ce lot),
/// et publie ses versions de page au schéma 2.
struct OlderDevice {
    id: String,
    cursors: Cursors,
    /// États Yjs reçus : le carnet et chacune de ses pages.
    states: BTreeMap<String, Vec<u8>>,
}

impl OlderDevice {
    fn new(n: u64) -> Self {
        Self {
            id: format!("{n:032x}"),
            cursors: Cursors::default(),
            states: BTreeMap::new(),
        }
    }

    /// Un passage : lit ce qu'il sait lire ; renvoie le nombre de journaux devant lesquels il
    /// s'arrête.
    fn pull(&mut self, root: &Path, vault: &Vault) -> usize {
        let read = Journal::new(root, vault, &self.id)
            .reading_up_to(FORMAT_BEFORE)
            .read_remote(&mut self.cursors)
            .unwrap();
        for received in &read.docs {
            let state = self
                .states
                .entry(received.doc_id.clone())
                .or_insert_with(ydoc::empty_update);
            *state = ydoc::apply(state, &[&received.update]).unwrap();
        }
        read.newer
    }

    /// Le carnet tel qu'il le lit dans ses états : champs, puis pages dans l'ordre.
    fn notebook(&self, id: &str) -> Value {
        let (mut fields, order) = ynotebook::notebook_from_state(&self.states[id]).unwrap();
        let pages: Vec<Value> = order
            .iter()
            .filter_map(|page| {
                let state = self.states.get(&page_doc_id(id, page))?;
                Some(ynotebook::page_from_state(state, page).unwrap())
            })
            .collect();
        fields.insert("pages".into(), Value::Array(pages));
        Value::Object(fields)
    }

    /// Ce que fait son interface : un tracé de plus sur une page, publié au format 1.
    fn draw(&mut self, root: &Path, vault: &Vault, id: &str, page: &str, drawn: Value) {
        let doc = page_doc_id(id, page);
        let mut content = ynotebook::page_from_state(&self.states[&doc], page).unwrap();
        content["strokes"].as_array_mut().unwrap().push(drawn);
        let (update, state) = ynotebook::reconcile_page(&[&self.states[&doc]], &content, 3)
            .unwrap()
            .expect("un tracé de plus");
        self.states.insert(doc.clone(), state);
        Journal::new(root, vault, &self.id).append(&doc, &update, 1).unwrap();
    }

    /// Il renomme le carnet : une version de page au schéma 2, avec le contenu de sa copie.
    fn rename(&self, root: &Path, vault: &Vault, id: &str, author: &Device, title: &str) {
        let name = format!("{}.enc", vault.file_name("page", id));
        let published: PageRecord = open_json(
            vault,
            "page",
            &std::fs::read(root.join("devices").join(&author.id).join("pages").join(&name)).unwrap(),
        )
        .unwrap();
        let known = published.page.clone().unwrap();
        let mut vv = published.vv.clone();
        vv.insert(self.id.clone(), 1);
        let record = PageRecord {
            device: self.id.clone(),
            vv,
            page: Some(Page {
                title: title.into(),
                content: self.notebook(id),
                schema: NOTEBOOK_SCHEMA,
                updated_at: known.updated_at + chrono::Duration::minutes(5),
                ..known
            }),
            yjs: true,
            ..published
        };
        let dir = root.join("devices").join(&self.id).join("pages");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(name), seal_json(vault, "page", &record).unwrap()).unwrap();
    }
}

/// Fichiers du journal du document `doc` écrits par `device` : (mises à jour, instantanés).
fn journal_files(root: &Path, vault: &Vault, device: &str, doc: &str) -> (usize, usize) {
    let dir = root
        .join("devices")
        .join(device)
        .join("docs")
        .join(vault.file_name("doc", doc));
    let names: Vec<String> = std::fs::read_dir(dir)
        .map(|files| {
            files
                .flatten()
                .filter_map(|f| f.file_name().to_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let snapshots = names.iter().filter(|n| n.starts_with('s')).count();
    (names.len() - snapshots, snapshots)
}

/// Trois appareils : A et C à jour, B resté sur la version d'avant. A donne sa taille à une page
/// et en ajoute une autre ; C fusionne, écrit beaucoup, et son journal est compacté. B ne reçoit
/// ni la taille ni la nouvelle page, garde sa copie entière, et ce qu'il écrit au format 1 (un
/// tracé, un titre) fusionne chez A et C sans rien détruire ni tronquer.
#[test]
fn an_older_device_destroys_nothing_and_the_two_recent_ones_converge() {
    let (folder, a, c, id) = shared_notebook();
    let root = folder.path();
    let vault = &a.vault;
    let mut b = OlderDevice::new(3);
    assert_eq!(
        b.pull(root, vault),
        0,
        "au schéma 2, tout se lit avec les formats d'avant"
    );
    let frozen = b.notebook(&id);
    assert_eq!(frozen, a.notebook(&id), "B part du même carnet");

    // A met p2 en paysage, y dessine, et ajoute une page p3, elle aussi à sa taille.
    a.write(
        &id,
        notebook(vec![
            page("p1", &[("a", 40)]),
            sized("p2", &[("b", 60), ("c", 500)]),
            sized("p3", &[("d", 80)]),
        ]),
    );
    assert_eq!(a.page(&id).schema, SIZED_PAGE_SCHEMA);
    settle(root, &[&a, &c]);
    assert_eq!(c.page(&id).schema, SIZED_PAGE_SCHEMA);
    assert_eq!(c.notebook(&id), a.notebook(&id));
    assert_eq!(c.notebook(&id)["pages"][1]["size"], landscape());

    // B s'arrête devant le carnet (son ordre cite p3), p2 et p3 : il ne reçoit ni la taille ni
    // la page, et sa copie reste entière.
    assert_eq!(b.pull(root, vault), 3);
    assert_eq!(b.notebook(&id), frozen, "copie figée, rien de tronqué");

    // C dessine assez sur p2 pour que son journal soit compacté par les passages eux-mêmes.
    let mut drawn = c.notebook(&id);
    for round in 0..70 {
        drawn["pages"][1]["strokes"]
            .as_array_mut()
            .unwrap()
            .push(stroke(&format!("c{round}"), 100 + round));
        c.write(&id, drawn.clone());
        c.sync(root);
    }
    let (_, snapshots) = journal_files(root, vault, &c.id, &page_doc_id(&id, "p2"));
    assert!(snapshots >= 1, "le journal de C a été compacté");
    settle(root, &[&a, &c]);
    // Ni les mises à jour ni l'instantané de C ne sont à la portée de B.
    assert_eq!(b.pull(root, vault), 4, "le carnet, p2 et p3 chez A ; p2 chez C");
    assert_eq!(b.notebook(&id), frozen);
    // Un autre appareil ancien, qui rejoint le coffre maintenant, lit le carnet d'avant : deux
    // pages, sans taille, sans aucun des tracés faits depuis.
    let mut late = OlderDevice::new(4);
    late.pull(root, vault);
    assert_eq!(late.notebook(&id), frozen);
    assert!(!late.notebook(&id).to_string().contains("\"size\":{"));

    // B continue sur sa copie : un tracé sur p1, un autre sur p2 (dont il ignore la taille),
    // puis il renomme le carnet. Ses fichiers se lisent partout.
    b.draw(root, vault, &id, "p1", stroke("de-b", 70));
    b.draw(root, vault, &id, "p2", stroke("de-b-2", 900));
    b.rename(root, vault, &id, &a, "Carnet renommé par B");
    let reports = settle(root, &[&a, &c]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    for device in [&a, &c] {
        let page = device.page(&id);
        assert_eq!(page.schema, SIZED_PAGE_SCHEMA, "le schéma ne redescend pas");
        assert_eq!(page.title, "Carnet renommé par B");
        let content = &page.content;
        // Rien de perdu : la taille des deux pages, la page p3, chaque tracé de A, de B et de C.
        assert_eq!(content["pages"][1]["size"], landscape());
        assert_eq!(content["pages"][2]["size"], landscape());
        let pages = strokes(content);
        assert_eq!(pages.len(), 3, "{pages:?}");
        assert_eq!(pages[0], ("p1".to_owned(), ids(&["a", "de-b"])));
        assert_eq!(pages[1].1.len(), 2 + 70 + 1, "{:?}", pages[1]);
        assert!(pages[1].1.contains(&"de-b-2".to_owned()) && pages[1].1.contains(&"c69".to_owned()));
        assert_eq!(pages[2], ("p3".to_owned(), ids(&["d"])));
        assert_eq!(device.conflicts(), 0);
        assert!(!device.origins(&id).contains(&VersionOrigin::BeforeSync));
    }
    assert_eq!(a.notebook(&id), c.notebook(&id));

    // Les passages suivants sont calmes, et B reste devant les mêmes journaux.
    for _ in 0..2 {
        for device in [&a, &c] {
            let report = device.sync(root);
            assert_eq!((report.sent, report.docs_sent, report.received), (0, 0, 0));
        }
    }
    // Ce que A écrit ensuite reste hors de portée de B, sur chaque page.
    let mut next = a.notebook(&id);
    next["pages"][0]["strokes"]
        .as_array_mut()
        .unwrap()
        .push(stroke("suite", 90));
    a.write(&id, next);
    settle(root, &[&a, &c]);
    b.pull(root, vault);
    let on_b = strokes(&b.notebook(&id));
    assert_eq!(
        on_b[0],
        ("p1".to_owned(), ids(&["a", "de-b"])),
        "p1 passe au format 3 elle aussi"
    );
    assert_eq!(on_b.len(), 2);

    // Un appareil à jour qui rejoint le coffre reçoit le carnet au schéma 3, entier.
    let d = Device::new(5, root, &vault.master_key());
    settle(root, &[&d, &a]);
    assert_eq!(d.page(&id).schema, SIZED_PAGE_SCHEMA);
    assert_eq!(d.notebook(&id), a.notebook(&id));
}

/// Tous les états d'un carnet au schéma 3 partent au format 3 : après la première taille propre,
/// une version d'avant ne lit plus rien de ce qui s'écrit dans ce carnet, sur aucune page. Un
/// carnet resté au schéma 2 se lit toujours avec le premier format.
#[test]
fn every_state_of_a_schema_3_notebook_stops_a_reader_of_the_formats_before() {
    let (folder, a, c, id) = shared_notebook();
    let root = folder.path();
    let other = a.create(notebook(vec![page("p1", &[("x", 10)])]));
    settle(root, &[&a, &c]);
    let read_as_older = |known: u16| {
        Journal::new(root, &a.vault, &format!("{:032x}", 99))
            .reading_up_to(known)
            .read_remote(&mut Cursors::default())
            .unwrap()
    };
    assert_eq!(read_as_older(1).newer, 0);

    // La taille de p2 seule : le carnet et p2 changent ; p1 n'a rien de neuf à publier.
    a.write(&id, notebook(vec![page("p1", &[("a", 40)]), sized("p2", &[("b", 60)])]));
    settle(root, &[&a, &c]);
    let stopped = read_as_older(FORMAT_BEFORE);
    assert_eq!(stopped.newer, 1, "p2 chez A");
    // Puis un tracé sur p1, qui n'a pas de taille propre : format 3 lui aussi, écrit par C.
    c.write(
        &id,
        notebook(vec![page("p1", &[("a", 40), ("z", 90)]), sized("p2", &[("b", 60)])]),
    );
    a.write(&other, notebook(vec![page("p1", &[("x", 10), ("y", 20)])]));
    settle(root, &[&a, &c]);
    let stopped = read_as_older(FORMAT_BEFORE);
    assert_eq!(stopped.newer, 2, "p2 chez A, p1 chez C");
    for doc in &stopped.docs {
        let seen = if doc.doc_id.contains('#') {
            let (_, page) = ynotebook::split_doc_id(&doc.doc_id).unwrap();
            ynotebook::page_from_state(&doc.update, page).unwrap()
        } else {
            Value::Object(ynotebook::notebook_from_state(&doc.update).unwrap().0)
        };
        assert!(seen.get("size").is_none(), "{} : {seen}", doc.doc_id);
        assert!(!seen.to_string().contains("\"z\""), "{} : {seen}", doc.doc_id);
    }
    // L'autre carnet, au schéma 2, reste lisible par la toute première version du journal.
    let first = read_as_older(1);
    let page_of_other = page_doc_id(&other, "p1");
    let seen = first.docs.iter().find(|d| d.doc_id == page_of_other).unwrap();
    assert_eq!(
        strokes(&notebook(vec![ynotebook::page_from_state(&seen.update, "p1").unwrap()]))[0].1,
        ids(&["x", "y"])
    );
    assert_eq!(a.page(&other).schema, NOTEBOOK_SCHEMA);
}

/// Écrit dans le coffre la version de page d'un autre appareil.
fn write_record(root: &Path, vault: &Vault, n: u64, counter: u64, page: Page, yjs: bool) {
    let device = format!("{n:032x}");
    let record = PageRecord {
        format: 1,
        id: page.id.clone(),
        device: device.clone(),
        vv: [(device.clone(), counter)].into(),
        page: Some(page),
        meta: None,
        yjs,
        space: None,
    };
    let dir = root.join("devices").join(&device).join("pages");
    std::fs::create_dir_all(&dir).unwrap();
    let name = format!("{}.enc", vault.file_name("page", &record.id));
    std::fs::write(dir.join(name), seal_json(vault, "page", &record).unwrap()).unwrap();
}

/// Fusion des schémas : un carnet tenu en Yjs ici, au schéma 2, prend le schéma 3 de la version
/// d'un appareil à jour dès qu'elle arrive, avant même son journal. Il garde son contenu, qui a
/// la forme des deux schémas, et ce qu'il écrit ensuite part au format 3.
#[test]
fn a_notebook_held_in_yjs_takes_the_greater_schema_of_the_versions_merged() {
    let (folder, a, _c) = setup();
    let root = folder.path();
    let content = notebook(vec![page("p1", &[("a", 40)])]);
    let id = a.create(content.clone());
    settle(root, &[&a]);
    assert!(a.holds_in_yjs(&id));
    let local = a.page(&id);
    assert_eq!(local.schema, NOTEBOOK_SCHEMA);

    // Version concurrente d'un appareil à jour, plus récente, au schéma 3 ; son journal n'est
    // pas encore arrivé.
    let ahead = Page {
        title: "Carnet de terrain, repris".into(),
        content: notebook(vec![page("p1", &[("a", 40)]), sized("p2", &[("b", 60)])]),
        schema: SIZED_PAGE_SCHEMA,
        updated_at: local.updated_at + chrono::Duration::minutes(5),
        ..local.clone()
    };
    write_record(root, &a.vault, 7, 1, ahead, true);
    a.sync(root);
    let kept = a.page(&id);
    assert_eq!(kept.title, "Carnet de terrain, repris");
    assert_eq!(
        kept.content, local.content,
        "le contenu d'ici, qui fusionne par le journal"
    );
    assert_eq!(kept.schema, SIZED_PAGE_SCHEMA, "le plus grand des deux schémas");
    assert_eq!(a.conflicts(), 0);
    // Ce qu'il écrit ensuite est hors de portée d'une version d'avant.
    a.write(&id, notebook(vec![page("p1", &[("a", 40), ("z", 90)])]));
    settle(root, &[&a]);
    let older = Journal::new(root, &a.vault, &format!("{:032x}", 99))
        .reading_up_to(FORMAT_BEFORE)
        .read_remote(&mut Cursors::default())
        .unwrap();
    assert_eq!(older.newer, 1);

    // Une version d'un appareil resté en arrière, au schéma 2, plus récente encore : le schéma
    // ne redescend pas.
    let behind = Page {
        title: "Titre de l'ancien appareil".into(),
        content,
        schema: NOTEBOOK_SCHEMA,
        updated_at: kept.updated_at + chrono::Duration::minutes(10),
        ..kept.clone()
    };
    write_record(root, &a.vault, 8, 1, behind, true);
    settle(root, &[&a]);
    let after = a.page(&id);
    assert_eq!(
        (after.title.as_str(), after.schema),
        ("Titre de l'ancien appareil", SIZED_PAGE_SCHEMA)
    );
    assert_eq!(strokes(&after.content)[0].1, ids(&["a", "z"]));
}

/// Fusion des schémas, sans Yjs : deux versions concurrentes du même carnet, au même contenu,
/// l'une au schéma 2 (la plus récente) et l'autre au schéma 3. Le carnet reçu prend le schéma 3,
/// sans copie en conflit ; un second appareil qui lit les mêmes versions arrive au même carnet.
#[test]
fn two_versions_with_the_same_content_merge_to_the_greater_schema_without_a_copy() {
    let (folder, a, c) = setup();
    let root = folder.path();
    let now = chrono::Utc::now();
    let content = notebook(vec![page("p1", &[("a", 40)])]);
    let version = |schema: u16, minutes: i64| Page {
        id: "carnet".into(),
        parent_id: None,
        title: "Carnet".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content: content.clone(),
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now + chrono::Duration::minutes(minutes),
    };
    write_record(root, &a.vault, 7, 1, version(SIZED_PAGE_SCHEMA, 0), false);
    write_record(root, &a.vault, 8, 1, version(NOTEBOOK_SCHEMA, 5), false);
    for device in [&a, &c] {
        device.sync(root);
        let page = device.page("carnet");
        assert_eq!(page.schema, SIZED_PAGE_SCHEMA);
        assert_eq!(page.content, content);
        assert_eq!(device.conflicts(), 0);
    }
    settle(root, &[&a, &c]);
    assert_eq!(a.page("carnet").schema, SIZED_PAGE_SCHEMA);
    assert_eq!(c.page("carnet").schema, SIZED_PAGE_SCHEMA);
    assert_eq!(a.conflicts() + c.conflicts(), 0);
}

/// Version de page que `device` a publiée pour la page `id`, s'il en a publié une.
fn published(root: &Path, vault: &Vault, device: &str, id: &str) -> Option<PageRecord> {
    let name = format!("{}.enc", vault.file_name("page", id));
    let sealed = std::fs::read(root.join("devices").join(device).join("pages").join(name)).ok()?;
    Some(open_json(vault, "page", &sealed).unwrap())
}

/// Une version de page écrite au schéma 2 alors qu'une de ses pages porte `size` : c'est ce que
/// publie une version sans garde-fou (l'essai sur le code d'avant le montre : elle garde `size`
/// sans changer de schéma). Le cœur de l'appareil à jour la range au schéma 3 : la page en base
/// n'est plus la version reçue. Elle est réexaminée au passage suivant, qui la publie telle
/// qu'elle est. Sans cela, le coffre garderait une version au schéma 2 que personne ne tient.
#[test]
fn a_sized_page_received_at_schema_2_is_published_again_at_schema_3() {
    let (folder, a, c) = setup();
    let root = folder.path();
    let now = chrono::Utc::now();
    let content = notebook(vec![page("p1", &[("a", 40)]), sized("p2", &[("b", 600)])]);
    let received = Page {
        id: "carnet".into(),
        parent_id: None,
        title: "Carnet".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content: content.clone(),
        schema: NOTEBOOK_SCHEMA,
        position: 1.0,
        created_at: now,
        updated_at: now,
    };
    write_record(root, &a.vault, 7, 1, received, false);
    a.sync(root);
    assert_eq!(a.page("carnet").schema, SIZED_PAGE_SCHEMA);
    assert_eq!(a.notebook("carnet"), content);
    assert!(published(root, &a.vault, &a.id, "carnet").is_none());
    // Le passage suivant réexamine la page, et la publie.
    a.sync(root);
    let record = published(root, &a.vault, &a.id, "carnet").expect("la page est publiée telle qu'elle est rangée");
    assert_eq!(record.page.unwrap().schema, SIZED_PAGE_SCHEMA);
    settle(root, &[&a, &c]);
    for device in [&a, &c] {
        assert_eq!(device.page("carnet").schema, SIZED_PAGE_SCHEMA);
        assert_eq!(device.notebook("carnet"), content);
        assert_eq!(device.conflicts(), 0);
    }
}

/// Un schéma de carnet que cette version ne connaît pas ne se fusionne pas : la forme du contenu
/// peut y avoir changé. Deux versions au même contenu mais de schémas 2 et 4 restent deux
/// versions, comme avant ce lot.
#[test]
fn a_notebook_schema_unknown_here_is_not_merged() {
    let (folder, a, _c) = setup();
    let root = folder.path();
    let now = chrono::Utc::now();
    let content = notebook(vec![page("p1", &[("a", 40)])]);
    let unknown = inkoi_core::content::current_schema(&PageKind::Notebook).unwrap() + 1;
    let version = |schema: u16, minutes: i64| Page {
        id: "carnet".into(),
        parent_id: None,
        title: "Carnet".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content: content.clone(),
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now + chrono::Duration::minutes(minutes),
    };
    write_record(root, &a.vault, 7, 1, version(unknown, 0), false);
    write_record(root, &a.vault, 8, 1, version(NOTEBOOK_SCHEMA, 5), false);
    a.sync(root);
    assert_eq!(
        a.page("carnet").schema,
        NOTEBOOK_SCHEMA,
        "la version retenue, telle quelle"
    );
    assert_eq!(a.conflicts(), 1, "l'autre version devient une copie");
}

/// La première page à taille propre publie une version de page : le schéma d'un carnet entre
/// dans son empreinte, même tenu en Yjs (`record::hashed_schema`, inchangé par ce lot), et c'est
/// cette version qui porte le schéma 3 aux appareils qui ne tiennent pas le carnet en Yjs. Elle ne
/// défait pas un renommage fait ailleurs au même moment, quel que soit l'ordre des écritures et
/// des passages : l'appareil qui renomme reçoit la taille par le journal, sa page est alors la
/// plus récente, et son titre l'emporte.
#[test]
fn the_first_sized_page_does_not_undo_a_rename_made_elsewhere() {
    for size_last in [true, false] {
        for sizer_first in [true, false] {
            for swap in [false, true] {
                let (folder, a, c, id) = shared_notebook();
                let root = folder.path();
                let (sizer, renamer) = if swap { (&c, &a) } else { (&a, &c) };
                let with_size = notebook(vec![page("p1", &[("a", 40)]), sized("p2", &[("b", 60)])]);
                if size_last {
                    renamer.rename(&id, "Carnet renommé ailleurs");
                    sizer.write(&id, with_size.clone());
                } else {
                    sizer.write(&id, with_size.clone());
                    renamer.rename(&id, "Carnet renommé ailleurs");
                }
                let order = if sizer_first {
                    [sizer, renamer]
                } else {
                    [renamer, sizer]
                };
                assert_eq!(order[0].sync(root).sent, 1, "chacun publie une version de page");
                settle(root, &[order[1], order[0]]);
                for device in [&a, &c] {
                    let page = device.page(&id);
                    let case = format!(
                        "taille en dernier : {size_last}, d'abord publiée : {sizer_first}, rôles échangés : {swap}"
                    );
                    assert_eq!(page.title, "Carnet renommé ailleurs", "{case}");
                    assert_eq!(page.schema, SIZED_PAGE_SCHEMA, "{case}");
                    assert_eq!(page.content, with_size, "{case}");
                    assert_eq!(device.conflicts(), 0, "{case}");
                }
            }
        }
    }
}
