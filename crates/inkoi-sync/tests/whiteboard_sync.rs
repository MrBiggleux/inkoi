//! Tableau blanc (ADR 0023 §4, lot W1.1), de bout en bout, par de vrais passages de
//! synchronisation dans un vrai coffre : deux et trois appareils à jour dessinent sur le même
//! tableau sans copie en conflit ; tous ses états partent au format 4 du journal ; un appareil
//! resté sur une version d'avant ne lit aucun de ces journaux.
//!
//! Rien ne crée encore de tableau dans l'interface (lot W1.2) : ceux de ces essais sont
//! fabriqués. Ce que fait le vrai code d'avant devant ces fichiers a été relevé à part, sur ce
//! code (`fixtures/sonde_tableau_avant.rs`) ; le dernier essai de ce fichier montre ce que fait
//! un appareil à jour devant ce que cet appareil d'avant publie.
//!
//! Un tableau est tenu en Yjs dès sa création (#653, amendement du 9 décembre 2026) : aucun passage
//! n'amorce plus ses états, et un appareil qui le reçoit sans ses journaux attend. Les essais de
//! la fin du fichier le tiennent, dont celui de l'appareil qui ne lit que le dossier d'un appareil
//! d'avant.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use inkoi_core::versions::VersionOrigin;
use inkoi_core::whiteboard::{RegionKey, WhiteboardWrite};
use inkoi_core::{ydoc, CoreError, NewPage, Page, PageKind, PagePatch, SqliteStore};
use inkoi_sync::record::{open_json, seal_json, PageRecord};
use inkoi_sync::{
    create_vault, read_header, sync, Cursors, Journal, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX, JOURNAL_FORMAT,
};
use serde_json::{json, Value};
use tempfile::TempDir;

/// Dernier format du journal que lit une version d'avant ce lot.
const FORMAT_BEFORE: u16 = 3;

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

    /// Un tableau fabriqué : la page, puis son contenu entier.
    fn create(&self, content: Value) -> String {
        let store = self.store.lock().unwrap();
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: "Atelier".into(),
                icon: None,
                kind: PageKind::Whiteboard,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        id
    }

    /// Ce que fera l'interface : des objets écrits ou retirés par `whiteboards_write`.
    fn write(&self, id: &str, items: Vec<Value>, removed: &[&str]) {
        std::thread::sleep(std::time::Duration::from_millis(5));
        self.store
            .lock()
            .unwrap()
            .whiteboard_write(
                id,
                WhiteboardWrite {
                    items,
                    removed: removed.iter().map(|id| (*id).to_owned()).collect(),
                    ..WhiteboardWrite::default()
                },
            )
            .unwrap();
    }

    /// Faux si le tableau est en lecture seule (il attend un journal).
    fn try_write(&self, id: &str, items: Vec<Value>, removed: &[&str]) -> bool {
        std::thread::sleep(std::time::Duration::from_millis(5));
        let write = WhiteboardWrite {
            items,
            removed: removed.iter().map(|id| (*id).to_owned()).collect(),
            ..WhiteboardWrite::default()
        };
        match self.store.lock().unwrap().whiteboard_write(id, write) {
            Ok(_) => true,
            Err(CoreError::AwaitingJournal(_)) => false,
            Err(e) => panic!("écriture refusée : {e}"),
        }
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

    fn board(&self, id: &str) -> Value {
        self.page(id).content
    }

    fn item(&self, id: &str, item: &str) -> Option<Value> {
        self.board(id)["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == item)
            .cloned()
    }

    fn states(&self, id: &str) -> Vec<String> {
        let mut ids: Vec<String> = self
            .store
            .lock()
            .unwrap()
            .doc_state_ids()
            .unwrap()
            .into_iter()
            .filter(|state| ydoc::route_state(state).owner == id)
            .collect();
        ids.sort();
        ids
    }

    fn conflicts(&self) -> usize {
        let store = self.store.lock().unwrap();
        let pages = store.list_pages().unwrap();
        pages.iter().filter(|p| p.title.ends_with(CONFLICT_SUFFIX)).count()
    }

    fn found(&self, query: &str) -> Vec<String> {
        let store = self.store.lock().unwrap();
        store.search(query, 20).unwrap().into_iter().map(|h| h.block).collect()
    }
}

fn stroke(id: &str, x: f64, y: f64) -> Value {
    json!({ "id": id, "type": "stroke", "tool": "pen", "color": "currentColor", "size": 4,
            "points": [{ "x": x, "y": y, "p": 0.5 }, { "x": x + 10.0, "y": y + 10.0, "p": 0.6 }] })
}

fn note(id: &str, x: f64, y: f64, text: &str) -> Value {
    json!({ "id": id, "type": "note", "x": x, "y": y, "width": 200, "height": 200, "rotate": 0,
            "hue": "yellow", "text": text, "fontSize": 20, "bold": false })
}

fn with(mut item: Value, field: &str, value: Value) -> Value {
    item[field] = value;
    item
}

/// Trois régions, un tracé dans chacune (une région sans tracé n'a pas d'état à elle : ses
/// objets sont dans l'état de l'enveloppe), un cadre, un connecteur.
fn board_content() -> Value {
    let z = |mut item: Value, z: &str| {
        item["z"] = json!(z);
        item
    };
    json!({
        "schema": 1,
        "background": "dots",
        "items": [
            z(json!({ "id": "c1", "type": "frame", "x": -40, "y": -40, "width": 1600, "height": 900,
                      "title": "Atelier du lundi", "hue": null }), "a0"),
            z(json!({ "id": "k1", "type": "connector",
                      "from": { "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } },
                      "to": { "item": "n2", "point": { "x": 5000, "y": -2900 } },
                      "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": "mène à" }), "a1"),
            z(stroke("s1", 120.0, 80.0), "a2"),
            z(note("n1", 0.0, 0.0, "Idée lumineuse"), "a3"),
            z(note("n2", 5000.0, -3000.0, "Plus loin"), "a4"),
            z(json!({ "id": "t1", "type": "text", "x": -500, "y": 260, "width": 420, "text": "Titre libre",
                      "fontSize": 24, "font": "inter", "hue": null, "rotate": 0, "bold": false }), "a5"),
            z(stroke("s2", 5100.0, -2900.0), "a6"),
            z(stroke("s3", -1000.0, 100.0), "a7"),
        ]
    })
}

fn setup(devices: u64) -> (TempDir, Vec<Device>) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let devices = (1..=devices).map(|n| Device::new(n, folder.path(), &key)).collect();
    (folder, devices)
}

/// Passages alternés jusqu'au calme ; échoue si les appareils ne cessent pas de s'écrire.
fn settle(root: &Path, devices: &[&Device]) -> Vec<SyncReport> {
    let mut reports = Vec::new();
    for _ in 0..8 {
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

fn region_states(id: &str) -> Vec<String> {
    vec![
        id.to_owned(),
        format!("{id}@-1,0"),
        format!("{id}@0,0"),
        format!("{id}@2,-2"),
    ]
}

/// Le tableau de [`board_content`], tenu en Yjs par tous les appareils.
fn shared_board(devices: u64) -> (TempDir, Vec<Device>, String) {
    let (folder, all) = setup(devices);
    let id = all[0].create(board_content());
    settle(folder.path(), &all.iter().collect::<Vec<_>>());
    for device in &all {
        assert_eq!(
            device.states(&id),
            region_states(&id),
            "un état pour l'enveloppe, un par région qui porte des tracés"
        );
        assert_eq!(device.board(&id), all[0].board(&id));
        assert_eq!(device.conflicts(), 0);
    }
    (folder, all, id)
}

/// Tous les fichiers du coffre, avec leur taille : pour dire qu'un passage n'a rien écrit.
fn vault_files(root: &Path) -> BTreeMap<String, u64> {
    fn walk(dir: &Path, root: &Path, out: &mut BTreeMap<String, u64>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk(&path, root, out);
            } else {
                let name = path.strip_prefix(root).unwrap().to_string_lossy().into_owned();
                out.insert(name, entry.metadata().unwrap().len());
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

// ---------------------------------------------------------------------------------------------

#[test]
fn two_devices_draw_on_the_same_board_and_keep_everything_without_a_copy() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    // Le tableau reçu est rangé par régions chez B, et son texte s'y cherche.
    {
        let store = b.store.lock().unwrap();
        let light = store.get_page_light(&id).unwrap().content;
        assert_eq!(light["regions"].as_array().unwrap().len(), 3);
        assert_eq!(light["items"].as_array().unwrap().len(), 2, "cadre et connecteur");
        let read = store.whiteboard_regions(&id, &[RegionKey { rx: 2, ry: -2 }]).unwrap();
        assert_eq!(read[0].items.len(), 2, "le post-it et le tracé de la région");
    }
    assert_eq!(b.found("lumineuse"), ["w:n1"]);
    assert_eq!(b.found("lundi"), ["w:c1"]);

    // Hors ligne tous les deux : A déplace n1, y tape, dessine ; B change sa teinte, y tape
    // ailleurs, dessine dans une région nouvelle et retire le texte libre.
    let n1 = a.item(&id, "n1").unwrap();
    a.write(
        &id,
        vec![
            with(with(n1.clone(), "x", json!(300)), "text", json!("Belle idée lumineuse")),
            stroke("sa", 150.0, 150.0),
        ],
        &[],
    );
    b.write(
        &id,
        vec![
            with(
                with(n1, "hue", json!("pink")),
                "text",
                json!("Idée lumineuse à creuser"),
            ),
            stroke("sb", 9000.0, 9000.0),
        ],
        &["t1"],
    );
    settle(root, &[a, b]);
    for device in [a, b] {
        let merged = device.item(&id, "n1").unwrap();
        assert_eq!(merged["x"], 300, "le déplacement de A");
        assert_eq!(merged["hue"], "pink", "la teinte de B");
        assert_eq!(merged["text"], "Belle idée lumineuse à creuser", "les deux frappes");
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.item(&id, "t1"), None);
        assert_eq!(device.conflicts(), 0);
        assert_eq!(device.found("creuser"), ["w:n1"]);
        assert!(device.found("libre").is_empty());
    }
    assert_eq!(a.board(&id), b.board(&id));
    assert_eq!(a.page(&id).schema, 1);
    // Un titre changé d'un côté pendant que l'autre dessine : les deux, sans copie.
    a.rename(&id, "Atelier relu");
    b.write(&id, vec![stroke("sc", 0.0, 500.0)], &[]);
    settle(root, &[a, b]);
    for device in [a, b] {
        assert_eq!(device.page(&id).title, "Atelier relu");
        assert!(device.item(&id, "sc").is_some());
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.board(&id), b.board(&id));
}

/// « Redresser » (#702) : le tracé garde son identifiant, seuls ses points changent. Il est
/// réécrit entier, comme un tracé déplacé : l'autre appareil le reçoit tel quel, à la place de
/// l'ancien, sans doublon. Redressé d'un côté pendant que l'autre le recolore hors ligne : un
/// tracé est une seule valeur, le dernier écrivain l'emporte, et il n'y en a toujours qu'un.
#[test]
fn a_stroke_straightened_on_one_device_reaches_the_other_as_is_without_a_copy() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let strokes = |device: &Device| {
        let board = device.board(&id);
        let items = board["items"].as_array().unwrap();
        items.iter().filter(|i| i["type"] == "stroke").count()
    };
    a.write(&id, vec![stroke("forme", 150.0, 150.0)], &[]);
    settle(root, &[a, b]);
    let drawn = b.item(&id, "forme").unwrap();
    let count = strokes(a);
    assert_eq!(strokes(b), count);

    let triangle = json!([
        { "x": 150.0, "y": 150.0, "p": 0.55 }, { "x": 250.0, "y": 150.0, "p": 0.55 },
        { "x": 200.0, "y": 230.0, "p": 0.55 }, { "x": 150.0, "y": 150.0, "p": 0.55 },
    ]);
    a.write(
        &id,
        vec![with(a.item(&id, "forme").unwrap(), "points", triangle.clone())],
        &[],
    );
    settle(root, &[a, b]);
    for device in [a, b] {
        let item = device.item(&id, "forme").unwrap();
        assert_eq!(item["points"], triangle, "les points de la forme, tels quels");
        for field in ["z", "tool", "color", "size"] {
            assert_eq!(item[field], drawn[field], "{field} ne change pas");
        }
        assert_eq!(strokes(device), count, "aucun doublon");
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.board(&id), b.board(&id));

    // Hors ligne tous les deux : A redresse de nouveau (un losange), B recolore.
    let diamond = json!([
        { "x": 200.0, "y": 150.0, "p": 0.55 }, { "x": 250.0, "y": 190.0, "p": 0.55 },
        { "x": 200.0, "y": 230.0, "p": 0.55 }, { "x": 150.0, "y": 190.0, "p": 0.55 },
        { "x": 200.0, "y": 150.0, "p": 0.55 },
    ]);
    a.write(
        &id,
        vec![with(a.item(&id, "forme").unwrap(), "points", diamond.clone())],
        &[],
    );
    b.write(
        &id,
        vec![with(b.item(&id, "forme").unwrap(), "color", json!("#c0392b"))],
        &[],
    );
    settle(root, &[a, b]);
    assert_eq!(a.board(&id), b.board(&id));
    for device in [a, b] {
        let item = device.item(&id, "forme").unwrap();
        // L'un des deux tracés entiers, jamais un mélange ni les deux.
        let straightened = item["points"] == diamond && item["color"] == drawn["color"];
        let recoloured = item["points"] == triangle && item["color"] == "#c0392b";
        assert!(straightened || recoloured, "{item}");
        assert_eq!(strokes(device), count, "aucun doublon");
        assert_eq!(device.conflicts(), 0);
    }
}

#[test]
fn three_devices_one_left_behind_converge_when_it_comes_back() {
    let (folder, devices, id) = shared_board(3);
    let (a, b, c) = (&devices[0], &devices[1], &devices[2]);
    let root = folder.path();
    // C reste hors ligne et travaille : une frappe dans n1, un tracé, n2 recoloré, s1 effacé.
    let n1 = c.item(&id, "n1").unwrap();
    let n2 = c.item(&id, "n2").unwrap();
    c.write(
        &id,
        vec![
            with(n1.clone(), "text", json!("Idée lumineuse, vue de loin")),
            with(n2.clone(), "hue", json!("green")),
            stroke("sc", -3000.0, -3000.0),
        ],
        &["s1"],
    );
    // Pendant ce temps, A et B échangent plusieurs fois : frappes dans n1, n2 supprimé par A
    // (que C recolore), cadre renommé, tracés, une région nouvelle, le fond.
    a.write(&id, vec![with(n1.clone(), "text", json!("Une idée lumineuse"))], &[]);
    settle(root, &[a, b]);
    b.write(
        &id,
        vec![stroke("sb", 150.0, 150.0), note("n3", 20_000.0, 0.0, "Très à l'est")],
        &[],
    );
    a.write(&id, vec![stroke("sa", 160.0, 160.0)], &["n2"]);
    settle(root, &[a, b]);
    let frame = b.item(&id, "c1").unwrap();
    b.write(&id, vec![with(frame, "title", json!("Atelier du mardi"))], &[]);
    a.store
        .lock()
        .unwrap()
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                background: Some("grid".into()),
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    settle(root, &[a, b]);
    assert_eq!(a.board(&id), b.board(&id));
    assert_eq!(a.item(&id, "n1").unwrap()["text"], "Une idée lumineuse");

    // C revient.
    settle(root, &[a, b, c]);
    for device in [a, b, c] {
        assert_eq!(device.board(&id), a.board(&id));
        assert_eq!(device.conflicts(), 0, "aucune copie en conflit");
        let board = device.board(&id);
        assert_eq!(board["background"], "grid");
        // Les deux frappes dans n1, celle de A et celle de C.
        assert_eq!(
            device.item(&id, "n1").unwrap()["text"],
            "Une idée lumineuse, vue de loin"
        );
        // n2 : supprimé par A, recoloré par C → supprimé.
        assert_eq!(device.item(&id, "n2"), None);
        // Ce que chacun a dessiné, et ce que C a effacé.
        for kept in ["sa", "sb", "sc", "n3"] {
            assert!(device.item(&id, kept).is_some(), "{kept}");
        }
        assert_eq!(device.item(&id, "s1"), None);
        assert_eq!(device.item(&id, "c1").unwrap()["title"], "Atelier du mardi");
        assert_eq!(device.found("mardi"), ["w:c1"]);
        assert!(device.found("loin").contains(&"w:n1".to_owned()));
    }
}

#[test]
fn a_device_that_joins_later_receives_the_whole_board() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    a.write(
        &id,
        vec![stroke("sa", 150.0, 150.0), note("n3", 20_000.0, 0.0, "Très à l'est")],
        &["t1"],
    );
    settle(root, &[a, b]);
    // Un troisième appareil rejoint le coffre : le journal lui arrive avant la page.
    let key = a.vault.master_key();
    let c = Device::new(3, root, &key);
    settle(root, &[a, b, &c]);
    assert_eq!(c.board(&id), a.board(&id));
    assert_eq!(c.page(&id).kind, PageKind::Whiteboard);
    assert_eq!(c.conflicts(), 0);
    assert_eq!(c.found("est"), ["w:n3"]);
    // Il tient le tableau en Yjs, et ce qu'il y écrit fusionne.
    c.write(&id, vec![stroke("sc", 0.0, 0.0)], &[]);
    b.write(&id, vec![stroke("sb", 10.0, 10.0)], &[]);
    settle(root, &[a, b, &c]);
    for device in [a, b, &c] {
        assert!(device.item(&id, "sc").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.board(&id), a.board(&id));
        assert_eq!(device.conflicts(), 0);
    }
}

/// L'état de l'enveloppe d'un tableau sans champ, ni cadre, ni objet autre qu'un tracé est vide :
/// lu sans le type de la page, il passerait pour un document.
#[test]
fn a_board_without_a_frame_received_journal_first_is_still_a_board() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    // Ni champ (pas même `schema`), ni cadre, ni connecteur, ni aucun autre objet : des tracés
    // seulement, donc rien dans l'enveloppe.
    let bare = json!({ "items": [
        with(stroke("s1", 120.0, 80.0), "z", json!("a0")),
        with(stroke("s2", 300.0, 200.0), "z", json!("a1")),
    ] });
    let id = a.create(bare);
    settle(root, &[a, b]);
    // Le troisième appareil lit le journal avant la version de page.
    let key = a.vault.master_key();
    let c = Device::new(3, root, &key);
    settle(root, &[a, b, &c]);
    for device in [b, &c] {
        let page = device.page(&id);
        assert_eq!(page.kind, PageKind::Whiteboard);
        assert_eq!(page.content, a.board(&id));
        assert!(device.item(&id, "s1").is_some() && device.item(&id, "s2").is_some());
        assert_eq!(device.states(&id), [id.clone(), format!("{id}@0,0")]);
        assert_eq!(device.conflicts(), 0);
    }
}

/// La version de page d'un tableau tenu en Yjs arrive avant son journal (le client de
/// synchronisation des fichiers ne copie pas tout d'un coup) : le tableau attend ses états, en
/// lecture seule, au lieu d'en amorcer d'autres à partir de rien.
#[test]
fn a_board_received_before_its_journal_waits_for_it_read_only() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create(board_content());
    a.sync(root);
    let docs = root.join("devices").join(&a.id).join("docs");
    let held = root.join("en-route");
    std::fs::rename(&docs, &held).unwrap();

    b.sync(root);
    assert_eq!(b.page(&id).kind, PageKind::Whiteboard);
    {
        let store = b.store.lock().unwrap();
        assert_eq!(
            store.doc_awaiting(&id).unwrap(),
            Some(true),
            "le tableau attend son journal"
        );
        let refused = store.whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![stroke("sb", 0.0, 0.0)],
                ..WhiteboardWrite::default()
            },
        );
        assert!(matches!(refused, Err(inkoi_core::CoreError::AwaitingJournal(_))));
        // Le même code que toute page qui attend (#646), et la commande `pages_awaiting` le dit.
        assert!(store.awaits_journal(&id).unwrap());
    }
    // Personne n'écrit rien en attendant : ni états amorcés ici, ni version de page renvoyée.
    let published = || -> Vec<String> {
        let files = vault_files(root);
        files
            .into_keys()
            .filter(|f| f.contains("/pages/") || f.contains("/docs/"))
            .collect()
    };
    let before = published();
    for device in [a, b] {
        let report = device.sync(root);
        assert_eq!((report.sent, report.docs_sent), (0, 0));
    }
    assert_eq!(published(), before);
    // Chaque partie de la copie attend son journal : aucune n'est amorcée ici.
    assert_eq!(b.states(&id), region_states(&id));
    for state in region_states(&id) {
        let awaited = b.store.lock().unwrap().doc_awaiting(&state).unwrap();
        assert_eq!(awaited, Some(true), "{state}");
    }

    std::fs::rename(&held, &docs).unwrap();
    // Les journaux arrivent : le tableau est annoncé sous son identifiant (pas celui d'une région),
    // pour que sa vue repasse en écriture ; les écritures tirées des états passent.
    let report = b.sync(root);
    assert_eq!(report.changed, vec![id.clone()]);
    assert!(!b.store.lock().unwrap().awaits_journal(&id).unwrap());
    settle(root, &[a, b]);
    assert!(!waits(b, &id));
    assert_eq!(b.states(&id), region_states(&id));
    assert_eq!(b.board(&id), a.board(&id));
    assert_eq!((a.conflicts(), b.conflicts()), (0, 0));
    // Il se tient alors en Yjs comme les autres.
    b.write(&id, vec![stroke("sb", 0.0, 0.0)], &[]);
    settle(root, &[a, b]);
    assert!(a.item(&id, "sb").is_some());
}

#[test]
fn a_pass_without_a_change_writes_nothing_and_a_stroke_sends_one_region() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let files = vault_files(root);
    for _ in 0..2 {
        for device in [a, b] {
            let report = device.sync(root);
            assert_eq!(
                (report.sent, report.docs_sent, report.received, report.docs_received),
                (0, 0, 0, 0)
            );
        }
    }
    assert_eq!(vault_files(root), files, "aucun fichier écrit ni réécrit");
    // Un tracé : un seul journal reçoit un fichier, celui de sa région ; aucune version de page.
    a.write(&id, vec![stroke("sa", 5100.0, -2900.0)], &[]);
    let report = a.sync(root);
    assert_eq!((report.sent, report.docs_sent), (0, 1));
    let added: Vec<String> = vault_files(root)
        .into_keys()
        .filter(|name| !files.contains_key(name))
        .collect();
    assert_eq!(added.len(), 1, "{added:?}");
    let journal = a.vault.file_name("doc", &format!("{id}@2,-2"));
    assert!(added[0].contains(&journal), "{added:?}");
    let report = b.sync(root);
    assert_eq!((report.received, report.docs_received), (0, 1));
    // Annoncé sous l'identifiant du tableau, pas sous celui de la région.
    assert_eq!(report.changed, vec![id.clone()]);
    assert!(b.item(&id, "sa").is_some());
}

#[test]
fn every_state_of_a_board_stops_a_reader_of_the_formats_before() {
    assert_eq!(JOURNAL_FORMAT, 4);
    assert_eq!(ydoc::WHITEBOARD_UPDATE_FORMAT, JOURNAL_FORMAT);
    assert_eq!(ydoc::update_format(&PageKind::Whiteboard, 1), 4);
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    // Un document, à côté : son journal reste lisible par toutes les versions.
    let document = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Note".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({ "type": "doc", "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "Bonjour" }] }
                    ] })),
                    ..Default::default()
                },
            )
            .unwrap();
        store.doc_state(&page.id).unwrap();
        page.id
    };
    b.write(&id, vec![stroke("sb", 9000.0, 9000.0)], &[]);
    settle(root, &[a, b]);
    let read_as = |known: u16| {
        Journal::new(root, &a.vault, &format!("{:032x}", 99))
            .reading_up_to(known)
            .read_remote(&mut Cursors::default())
            .unwrap()
    };
    // Une version d'avant (formats 1 à 3) s'arrête devant chaque journal du tableau : celui de
    // l'enveloppe et ceux des trois régions chez A, celui de la région nouvelle chez B. Elle ne
    // reçoit aucun état du tableau, pas même celui de l'enveloppe.
    for known in 1..=FORMAT_BEFORE {
        let stopped = read_as(known);
        assert_eq!(stopped.newer, 5, "format {known}");
        assert!(
            stopped
                .docs
                .iter()
                .all(|doc| ydoc::route_state(&doc.doc_id).owner != id),
            "format {known}"
        );
        assert!(stopped.docs.iter().any(|doc| doc.doc_id == document), "format {known}");
    }
    // Cette version les lit tous.
    let read = read_as(JOURNAL_FORMAT);
    assert_eq!(read.newer, 0);
    let mut received: Vec<&str> = read
        .docs
        .iter()
        .map(|doc| doc.doc_id.as_str())
        .filter(|doc| ydoc::route_state(doc).owner == id)
        .collect();
    received.sort();
    received.dedup();
    let mut expected = region_states(&id);
    expected.push(format!("{id}@4,4"));
    expected.sort();
    assert_eq!(received, expected);
}

#[test]
fn a_named_version_of_a_board_reaches_the_other_device() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let then = a.board(&id);
    let named = a
        .store
        .lock()
        .unwrap()
        .create_version(&id, VersionOrigin::Manual, Some("Avant l'atelier"))
        .unwrap();
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &["n2"]);
    settle(root, &[a, b]);
    let received = b.store.lock().unwrap().get_version(&named.id).unwrap();
    assert_eq!(received.summary.label.as_deref(), Some("Avant l'atelier"));
    assert_eq!(received.page.content, then);
    // B la restaure : A reçoit la restauration comme une modification ordinaire.
    b.store.lock().unwrap().restore_version(&named.id).unwrap();
    settle(root, &[a, b]);
    assert_eq!(a.board(&id), then);
    assert_eq!(b.board(&id), then);
    assert_eq!(a.conflicts() + b.conflicts(), 0);
}

// ---------------------------------------------------------------------------------------------
// Devant un appareil resté sur une version d'avant

/// Appareil resté sur une version d'avant, joué par ce que l'essai sur le code d'avant a relevé
/// (`fixtures/sonde_tableau_avant.rs`, [1], [1b] et [2]) : il ne lit aucun journal du tableau
/// (format 4), garde la copie de la dernière version de page reçue sous un type qu'il ne connaît
/// pas, et, **un passage après chaque réception**, republie cette copie figée sans `yjs`, sous un
/// vecteur qui domine celui qu'il a reçu.
struct OlderDevice {
    id: String,
    counter: u64,
    /// Copie figée : la dernière version de page reçue.
    frozen: Option<PageRecord>,
}

impl OlderDevice {
    fn new(n: u64) -> Self {
        Self {
            id: format!("{n:032x}"),
            counter: 0,
            frozen: None,
        }
    }

    /// Un passage : reçoit la version de `author` si elle prolonge la sienne, puis republie sa
    /// copie. Renvoie vrai s'il a publié.
    fn pass(&mut self, root: &Path, vault: &Vault, author: &Device, id: &str) -> bool {
        let stopped = Journal::new(root, vault, &self.id)
            .reading_up_to(FORMAT_BEFORE)
            .read_remote(&mut Cursors::default())
            .unwrap();
        assert!(stopped
            .docs
            .iter()
            .all(|doc| ydoc::route_state(&doc.doc_id).owner != id));
        let name = format!("{}.enc", vault.file_name("page", id));
        let path = root.join("devices").join(&author.id).join("pages").join(&name);
        let published: PageRecord = open_json(vault, "page", &std::fs::read(path).unwrap()).unwrap();
        let newer = match &self.frozen {
            Some(frozen) => published.vv.iter().any(|(device, n)| frozen.vv.get(device) < Some(n)),
            None => true,
        };
        if !newer {
            return false;
        }
        self.publish(root, vault, published);
        true
    }

    /// Publie `record` sous le nom de cet appareil, sans `yjs` : c'est sa nouvelle copie figée.
    fn publish(&mut self, root: &Path, vault: &Vault, record: PageRecord) {
        self.counter += 1;
        let mut vv = record.vv.clone();
        vv.insert(self.id.clone(), self.counter);
        let record = PageRecord {
            device: self.id.clone(),
            vv,
            yjs: false,
            ..record
        };
        let name = format!("{}.enc", vault.file_name("page", &record.id));
        let dir = root.join("devices").join(&self.id).join("pages");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(name), seal_json(vault, "page", &record).unwrap()).unwrap();
        self.frozen = Some(record);
    }

    /// Ce que l'appareil d'avant peut encore faire d'un tableau : le renommer dans l'arborescence.
    /// Sa copie figée repart avec le nouveau titre.
    fn rename(&mut self, root: &Path, vault: &Vault, title: &str) {
        let mut record = self.frozen.clone().expect("une copie figée");
        let page = record.page.as_mut().expect("une page");
        page.title = title.into();
        page.updated_at += std::time::Duration::from_secs(1);
        self.publish(root, vault, record);
    }
}

/// Ce que les passages d'un appareil ont publié et créé : versions de page, mises à jour de
/// journal, copies en conflit.
fn told(reports: &[SyncReport]) -> (usize, usize, usize) {
    reports.iter().fold((0, 0, 0), |(sent, docs, conflicts), r| {
        (sent + r.sent, docs + r.docs_sent, conflicts + r.conflicts.len())
    })
}

/// **Amendement du 8 décembre 2026 à l'ADR 0023 § 4.** L'essai sur le code d'avant l'a montré :
/// l'appareil resté en arrière ne réécrit pas sa copie figée, mais il la **republie** après
/// chaque réception, sans `yjs`, sous un vecteur qui domine celui qu'il a reçu. Pour un tableau
/// tenu en Yjs, cette version n'apporte que ses métadonnées :
///
/// - le contenu du tableau n'est jamais remplacé par la copie figée ;
/// - elle ne devient jamais une page « (version en conflit) », même si l'appareil à jour a
///   dessiné entre deux passages ;
/// - si ses métadonnées sont déjà celles d'ici, l'appareil à jour ne lui répond pas : les deux
///   appareils ne se renvoient plus la page à chaque passage.
#[test]
fn what_an_up_to_date_device_does_with_the_frozen_copy_an_older_one_publishes_back() {
    let (folder, devices, id) = shared_board(1);
    let a = &devices[0];
    let root = folder.path();
    let mut older = OlderDevice::new(7);
    // L'appareil d'avant reçoit le tableau, puis republie sa copie : le même contenu qu'ici.
    assert!(older.pass(root, &a.vault, a, &id));
    let before = a.board(&id);
    let files = vault_files(root);
    let report = a.sync(root);
    assert_eq!(a.board(&id), before, "le contenu tenu en Yjs reste celui d'ici");
    assert_eq!(a.states(&id), region_states(&id));
    assert_eq!(told(&[report]), (0, 0, 0), "mêmes métadonnées : rien à répondre");
    assert_eq!(vault_files(root), files, "rien n'est écrit dans le coffre");
    // Faute de réponse, l'appareil d'avant n'a rien à republier : l'aller-retour s'arrête.
    for round in 0..3 {
        assert!(!older.pass(root, &a.vault, a, &id), "tour {round}");
        assert_eq!(told(&[a.sync(root)]), (0, 0, 0), "tour {round}");
    }
    // Un titre changé ici part en version de page, que l'appareil d'avant republie : un seul
    // aller-retour, puis le calme.
    a.rename(&id, "Atelier relu");
    assert_eq!(told(&[a.sync(root)]), (1, 0, 0));
    assert!(older.pass(root, &a.vault, a, &id));
    // Entre ces deux passages, l'appareil à jour dessine et écrit dans un post-it : la copie
    // figée qui revient n'a ni l'un ni l'autre, et ne devient pas une copie en conflit.
    let n1 = a.item(&id, "n1").unwrap();
    a.write(
        &id,
        vec![stroke("sa", 150.0, 150.0), with(n1, "text", json!("Idée relue"))],
        &[],
    );
    let drawn = a.board(&id);
    let report = a.sync(root);
    assert_eq!(
        (report.sent, report.docs_sent),
        (0, 2),
        "la région et l'enveloppe, par leurs journaux"
    );
    assert_eq!(report.conflicts, [], "aucune copie, aucun conflit signalé");
    assert_eq!(a.conflicts(), 0);
    assert_eq!(a.board(&id), drawn, "rien n'est perdu ici");
    assert_eq!(a.page(&id).title, "Atelier relu");
    assert_eq!(a.store.lock().unwrap().list_pages().unwrap().len(), 1);
    assert!(!older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&[a.sync(root)]), (0, 0, 0));
    // Copie figée encore en route pendant que l'appareil à jour renomme et dessine : les deux
    // versions sont rivales, celle d'ici l'emporte (elle est tenue en Yjs) et clôt le conflit ;
    // la copie figée, d'avant le dessin, ne devient toujours pas une page.
    a.rename(&id, "Atelier du mardi");
    assert_eq!(told(&[a.sync(root)]), (1, 0, 0));
    assert!(older.pass(root, &a.vault, a, &id));
    a.rename(&id, "Atelier du mercredi");
    a.write(&id, vec![stroke("sb", 160.0, 160.0)], &[]);
    let report = a.sync(root);
    assert_eq!((report.sent, report.docs_sent), (1, 1));
    assert!(report.conflicts.iter().all(|c| c.copy_id.is_none()));
    assert_eq!(a.conflicts(), 0, "jamais de copie en conflit pour une copie figée");
    assert_eq!(a.store.lock().unwrap().list_pages().unwrap().len(), 1);
    assert_eq!(a.page(&id).title, "Atelier du mercredi");
    assert!(a.item(&id, "sa").is_some() && a.item(&id, "sb").is_some());
    assert_eq!(a.states(&id), region_states(&id));
    // L'appareil d'avant republie cette dernière version, et tout se tait.
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&[a.sync(root)]), (0, 0, 0));
    assert!(!older.pass(root, &a.vault, a, &id));
}

/// L'appareil d'avant renomme vraiment le tableau pendant que deux appareils à jour y dessinent :
/// son titre arrive partout, les dessins restent, et l'échange s'arrête après une réponse.
#[test]
fn a_rename_made_by_an_older_device_reaches_the_others_and_nothing_drawn_is_lost() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let mut older = OlderDevice::new(7);
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&settle(root, &[a, b])), (0, 0, 0));
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);
    b.write(&id, vec![stroke("sb", 5200.0, -2800.0)], &[]);
    older.rename(root, &a.vault, "Renommé sur l'ancien");
    // A reçoit le titre, et le dit une fois : sa version, tenue en Yjs, prolonge celle de
    // l'appareil d'avant. B la reçoit de A et n'a rien à ajouter.
    let report = a.sync(root);
    assert_eq!((report.sent, report.received), (1, 1));
    let reports = settle(root, &[a, b]);
    assert_eq!(reports.iter().map(|r| r.sent).sum::<usize>(), 0);
    for device in [a, b] {
        assert_eq!(device.page(&id).title, "Renommé sur l'ancien");
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.conflicts(), 0);
        assert_eq!(device.states(&id), region_states(&id));
    }
    assert_eq!(a.board(&id), b.board(&id));
    // L'appareil d'avant republie la réponse de A, avec son propre titre : plus rien à dire.
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&settle(root, &[a, b])), (0, 0, 0));
    assert!(!older.pass(root, &a.vault, a, &id));
    assert_eq!(a.page(&id).title, "Renommé sur l'ancien");
}

/// « Tenu en Yjs ailleurs » ne se lit pas sur la seule version qui l'emporte. A, à jour, tient le
/// tableau en Yjs ; V, d'avant, republie sa copie figée, qui prolonge la version de A ; A dessine
/// ensuite. C rejoint alors que le client de synchronisation des fichiers n'a pas encore copié le
/// dossier `docs` de A : la version retenue est celle de V, sans `yjs`, mais celle de A est dans
/// le coffre et dit que le tableau est tenu en Yjs. C attend donc les journaux, en lecture seule,
/// au lieu d'amorcer ses propres états depuis la copie figée.
///
/// Depuis #653, C attendrait même sans lire la version de A (un tableau n'est plus jamais amorcé) :
/// c'est `a_device_that_only_reads_the_frozen_copy_of_an_older_one_seeds_nothing_and_waits`. Cet
/// essai reste tel qu'il était.
#[test]
fn a_device_that_joins_after_an_older_one_published_back_waits_for_the_journals() {
    let (folder, devices) = setup(2);
    let (a, c) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create(board_content());
    a.sync(root);
    assert_eq!(a.states(&id), region_states(&id));
    let mut older = OlderDevice::new(7);
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&[a.sync(root)]), (0, 0, 0));
    let n2 = a.item(&id, "n2").unwrap();
    a.write(
        &id,
        vec![stroke("sa", 150.0, 150.0), with(n2, "text", json!("Bien plus loin"))],
        &[],
    );
    assert_eq!(told(&[a.sync(root)]), (0, 2, 0));
    // Le dossier `docs` de A n'est pas encore copié.
    let held = hold(root, a, &region_states(&id));
    let files = vault_files(root);
    let reports = [c.sync(root), c.sync(root)];
    assert_eq!(c.page(&id).kind, PageKind::Whiteboard);
    assert!(waits(c, &id), "tenu en Yjs par A : C attend ses journaux");
    assert_eq!(
        c.states(&id),
        region_states(&id),
        "des états attendus, aucun amorcé ici"
    );
    assert!(c.item(&id, "s1").is_some(), "la copie figée se lit en attendant");
    assert_eq!(c.item(&id, "sa"), None);
    assert!(
        !c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]),
        "lecture seule"
    );
    assert_eq!(told(&reports), (0, 0, 0), "C ne publie ni version ni état rival");
    let docs = root.join("devices").join(&c.id).join("docs");
    assert!(!docs.exists() || std::fs::read_dir(&docs).unwrap().next().is_none());
    assert_eq!(
        vault_files(root)
            .into_iter()
            .filter(|(name, _)| name.contains("/pages/") || name.contains("/docs/"))
            .collect::<BTreeMap<_, _>>(),
        files
            .into_iter()
            .filter(|(name, _)| name.contains("/pages/") || name.contains("/docs/"))
            .collect::<BTreeMap<_, _>>(),
    );
    // Les journaux arrivent : C a tout ce que A a dessiné, et peut écrire.
    held.release();
    settle(root, &[a, c]);
    assert!(!waits(c, &id));
    assert!(c.item(&id, "sa").is_some(), "le tracé de A");
    assert_eq!(c.item(&id, "n2").unwrap()["text"], "Bien plus loin");
    assert_eq!(a.board(&id), c.board(&id));
    assert!(c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]));
    settle(root, &[a, c]);
    assert!(a.item(&id, "sc").is_some());
    assert_eq!(a.board(&id), c.board(&id));
    assert_eq!(a.conflicts() + c.conflicts(), 0);
    assert_eq!(c.found("loin"), ["w:n2"]);
    // L'appareil d'avant n'a rien reçu de plus de A, et ne relance rien.
    assert!(!older.pass(root, &a.vault, a, &id));
}

// ---------------------------------------------------------------------------------------------
// Tenu en Yjs dès sa création (ADR 0023 § 4, amendement du 9 décembre 2026, #653)

/// La version de page que `device` a publiée pour `id`, telle qu'elle est dans le coffre.
fn published(root: &Path, device: &Device, id: &str) -> PageRecord {
    let name = format!("{}.enc", device.vault.file_name("page", id));
    let path = root.join("devices").join(&device.id).join("pages").join(name);
    open_json(&device.vault, "page", &std::fs::read(path).unwrap()).unwrap()
}

/// Les dossiers entiers de ces appareils (versions de page et journaux) ne sont pas encore
/// copiés par le client de synchronisation des fichiers : mis de côté, puis rendus.
fn hold_devices(root: &Path, devices: &[&Device]) -> Held {
    let aside = root.join("en-route");
    std::fs::create_dir_all(&aside).unwrap();
    let moved = devices
        .iter()
        .map(|device| {
            let folder = root.join("devices").join(&device.id);
            let kept = aside.join(&device.id);
            std::fs::rename(&folder, &kept).unwrap_or_else(|e| panic!("dossier de {} : {e}", device.id));
            (folder, kept)
        })
        .collect();
    Held(moved)
}

/// Attente de chaque état du tableau sur cet appareil.
fn awaited(device: &Device, id: &str) -> Vec<Option<bool>> {
    // Lus d'abord : `states` prend le même verrou.
    let states = device.states(id);
    let store = device.store.lock().unwrap();
    states.iter().map(|state| store.doc_awaiting(state).unwrap()).collect()
}

/// **Le cas de l'issue #653.** Trois appareils, dont un resté sur une version d'avant. A crée le
/// tableau, y dessine, le renomme ; V, d'avant, reçoit cette version et republie sa copie figée,
/// sans `yjs` ; A dessine encore et efface un tracé, ce qui ne part que par les journaux. C
/// rejoint alors que le client de synchronisation des fichiers n'a copié que le dossier de V :
/// **la seule version qu'il lit est la copie figée**, et rien dans ce qu'il lit ne dit que le
/// tableau est tenu en Yjs.
///
/// Avant ce lot, C rangeait cette copie comme un tableau ordinaire et amorçait ses propres états,
/// rivaux de ceux de A : le tracé effacé revenait chez tous. Un tableau est tenu en Yjs dès sa
/// création : une version sans `yjs` est toujours une copie figée. C n'amorce rien, attend les
/// journaux en lecture seule, et à leur arrivée les trois ont le même tableau.
#[test]
fn a_device_that_only_reads_the_frozen_copy_of_an_older_one_seeds_nothing_and_waits() {
    let (folder, devices) = setup(2);
    let (a, c) = (&devices[0], &devices[1]);
    let root = folder.path();
    // Tenu en Yjs dès sa création : un seul passage publie la page, dite `yjs`, et ses états.
    let id = a.create(board_content());
    assert_eq!(told(&[a.sync(root)]), (1, 4, 0));
    assert!(published(root, a, &id).yjs);
    // Dessiné, puis renommé.
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);
    a.rename(&id, "Atelier du mardi");
    assert_eq!(told(&[a.sync(root)]), (1, 1, 0));
    // L'appareil d'avant reçoit cette version et republie sa copie figée.
    let mut older = OlderDevice::new(7);
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&[a.sync(root)]), (0, 0, 0));
    // A continue : la copie figée n'aura ni ce tracé, ni ce mot, et garde le tracé effacé.
    let n2 = a.item(&id, "n2").unwrap();
    a.write(
        &id,
        vec![stroke("sb", 160.0, 160.0), with(n2, "text", json!("Bien plus loin"))],
        &["s1"],
    );
    assert_eq!(told(&[a.sync(root)]), (0, 2, 0));

    // C rejoint : seul le dossier de l'appareil d'avant est copié.
    let held = hold_devices(root, &[a]);
    let reports = [c.sync(root), c.sync(root)];
    assert_eq!(c.page(&id).kind, PageKind::Whiteboard);
    assert_eq!(c.page(&id).title, "Atelier du mardi");
    assert!(waits(c, &id), "une version sans `yjs` est une copie figée : C attend");
    assert_eq!(c.states(&id), region_states(&id));
    assert_eq!(awaited(c, &id), [Some(true); 4], "des états attendus, aucun amorcé ici");
    // La copie figée se lit en attendant, et ne s'écrit pas.
    assert!(c.item(&id, "s1").is_some() && c.item(&id, "sa").is_some());
    assert_eq!(c.item(&id, "sb"), None);
    assert_eq!(c.item(&id, "n2").unwrap()["text"], "Plus loin");
    assert!(
        !c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]),
        "lecture seule"
    );
    assert_eq!(told(&reports), (0, 0, 0), "C ne publie ni version ni état rival");
    let own = root.join("devices").join(&c.id);
    for kind in ["docs", "pages"] {
        let dir = own.join(kind);
        assert!(
            !dir.exists() || std::fs::read_dir(&dir).unwrap().next().is_none(),
            "{kind}"
        );
    }

    // Le dossier de A arrive : C a tout ce que A a fait, le tracé effacé l'est aussi, et il écrit.
    held.release();
    settle(root, &[a, c]);
    assert!(!waits(c, &id));
    assert_eq!(awaited(c, &id), [Some(false); 4]);
    for device in [a, c] {
        assert_eq!(device.item(&id, "s1"), None, "le tracé effacé par A ne revient pas");
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.item(&id, "n2").unwrap()["text"], "Bien plus loin");
    }
    assert_eq!(a.board(&id), c.board(&id));
    assert!(c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]));
    settle(root, &[a, c]);
    assert!(a.item(&id, "sc").is_some());
    assert_eq!(a.board(&id), c.board(&id));
    assert_eq!(a.states(&id), c.states(&id));
    // Les trois ont le même tableau : même titre partout, aucune copie, aucun conflit, et
    // l'appareil d'avant, qui garde sa copie figée, n'a plus rien à republier.
    assert!(!older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&settle(root, &[a, c])), (0, 0, 0));
    let frozen = older.frozen.as_ref().and_then(|record| record.page.as_ref()).unwrap();
    for device in [a, c] {
        assert_eq!(device.page(&id).title, frozen.title);
        assert_eq!(device.conflicts(), 0);
        assert_eq!(device.store.lock().unwrap().list_pages().unwrap().len(), 1);
    }
    assert_eq!(c.found("loin"), ["w:n2"]);
}

/// Le même cas avec deux appareils à jour qui dessinent, et l'appareil d'avant qui renomme
/// vraiment le tableau : C, qui ne lit que lui, prend son titre, attend, puis rejoint les deux
/// autres sans que rien de dessiné ne soit perdu ni doublé.
#[test]
fn a_device_that_joins_through_an_older_one_that_renamed_the_board_joins_the_two_others() {
    let (folder, devices) = setup(3);
    let (a, b, c) = (&devices[0], &devices[1], &devices[2]);
    let root = folder.path();
    let id = a.create(board_content());
    settle(root, &[a, b]);
    let mut older = OlderDevice::new(7);
    assert!(older.pass(root, &a.vault, a, &id));
    assert_eq!(told(&settle(root, &[a, b])), (0, 0, 0));
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);
    b.write(&id, vec![stroke("sb", 5200.0, -2800.0)], &["s3"]);
    settle(root, &[a, b]);
    older.rename(root, &a.vault, "Renommé sur l'ancien");
    // C ne lit que le dossier de l'appareil d'avant.
    let held = hold_devices(root, &[a, b]);
    let reports = [c.sync(root), c.sync(root)];
    assert_eq!(c.page(&id).title, "Renommé sur l'ancien");
    assert!(waits(c, &id));
    assert_eq!(awaited(c, &id), [Some(true); 4]);
    assert!(
        c.item(&id, "s3").is_some(),
        "la copie figée garde le tracé effacé depuis"
    );
    assert_eq!(told(&reports), (0, 0, 0));
    held.release();
    settle(root, &[a, b, c]);
    for device in [a, b, c] {
        assert!(!waits(device, &id));
        assert_eq!(device.page(&id).title, "Renommé sur l'ancien");
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.item(&id, "s3"), None, "le tracé effacé par B ne revient pas");
        assert_eq!(device.conflicts(), 0);
        assert_eq!(device.board(&id), a.board(&id));
    }
    // L'appareil d'avant republie la réponse reçue, puis tout se tait.
    older.pass(root, &a.vault, a, &id);
    assert_eq!(told(&settle(root, &[a, b, c])), (0, 0, 0));
    assert!(!older.pass(root, &a.vault, a, &id));
}

/// Création ordinaire : un tableau créé et jamais écrit est déjà tenu en Yjs. Sa page part dite
/// `yjs`, avec le journal (vide) de son enveloppe ; l'appareil qui reçoit la page avant ce journal
/// attend, puis écrit, sans qu'aucun des deux n'amorce quoi que ce soit.
#[test]
fn a_board_just_created_is_held_and_published_as_such_in_a_single_pass() {
    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a
        .store
        .lock()
        .unwrap()
        .create_page(NewPage {
            parent_id: None,
            title: "Atelier".into(),
            icon: None,
            kind: PageKind::Whiteboard,
        })
        .unwrap()
        .id;
    assert_eq!(
        a.states(&id),
        std::slice::from_ref(&id),
        "son enveloppe, avant toute écriture"
    );
    assert_eq!(told(&[a.sync(root)]), (1, 1, 0));
    assert!(published(root, a, &id).yjs);
    assert_eq!(told(&[a.sync(root)]), (0, 0, 0), "rien à amorcer au passage suivant");
    // B reçoit la page avant le journal : il attend.
    let held = hold(root, a, std::slice::from_ref(&id));
    b.sync(root);
    assert!(waits(b, &id));
    assert!(!b.try_write(&id, vec![stroke("sb", 160.0, 160.0)], &[]));
    held.release();
    b.sync(root);
    assert!(!waits(b, &id));
    assert_eq!(b.board(&id), Value::Null, "rien n'a été rangé : le tableau est neuf");
    // B y dessine le premier, A aussi sans l'avoir reçu : un seul tableau, les deux tracés.
    assert!(b.try_write(&id, vec![stroke("sb", 160.0, 160.0)], &[]));
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);
    settle(root, &[a, b]);
    for device in [a, b] {
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
        assert_eq!(device.states(&id), [id.clone(), format!("{id}@0,0")]);
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.board(&id), b.board(&id));
}

/// Un tableau présent sur un appareil à jour **sans état** (venu d'une archive, ou d'une base
/// d'avant ce lot) n'est pas amorcé par la synchronisation : il attend. Sa version de page part
/// dite `yjs`, comme toute version de tableau d'un appareil à jour, et il rejoint les états de
/// l'appareil qui le tient quand ils arrivent.
#[test]
fn a_board_without_a_state_is_never_seeded_by_a_pass_and_joins_the_journals() {
    let (folder, devices) = setup(2);
    let (a, c) = (&devices[0], &devices[1]);
    let root = folder.path();
    let id = a.create(board_content());
    a.sync(root);
    // C a ce tableau par une archive : la page, sans aucun état. Le dossier de A n'est pas copié.
    c.store.lock().unwrap().import_page(&a.page(&id)).unwrap();
    assert_eq!(c.states(&id), Vec::<String>::new());
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &["s1"]);
    a.sync(root);
    let held = hold_devices(root, &[a]);
    let reports = [c.sync(root), c.sync(root), c.sync(root)];
    assert_eq!(told(&reports), (1, 0, 0), "sa page, une fois ; aucun état");
    assert!(published(root, c, &id).yjs, "jamais de version de tableau sans `yjs`");
    assert_eq!(
        c.states(&id),
        Vec::<String>::new(),
        "aucun état amorcé par les passages"
    );
    assert!(waits(c, &id));
    assert!(!c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]));
    // Le dossier de A arrive : C rejoint ses états, et ce que A a effacé l'est ici aussi.
    held.release();
    settle(root, &[a, c]);
    assert!(!waits(c, &id));
    assert_eq!(c.item(&id, "s1"), None);
    assert!(c.item(&id, "sa").is_some());
    assert_eq!(a.board(&id), c.board(&id));
    assert!(c.try_write(&id, vec![stroke("sc", 170.0, 170.0)], &[]));
    settle(root, &[a, c]);
    assert_eq!(a.board(&id), c.board(&id));
    assert!(a.item(&id, "sc").is_some());
    assert_eq!(a.conflicts() + c.conflicts(), 0);
    assert_eq!(a.store.lock().unwrap().list_pages().unwrap().len(), 1);
}

// ---------------------------------------------------------------------------------------------
// Journaux arrivés dans le désordre : le client de synchronisation des fichiers copie un dossier
// après l'autre, et un tableau a un journal par état.

/// Des journaux de `from` que le client de synchronisation des fichiers n'a pas encore copiés :
/// leurs dossiers sont mis de côté, puis rendus.
struct Held(Vec<(PathBuf, PathBuf)>);

fn hold(root: &Path, from: &Device, states: &[String]) -> Held {
    let aside = root.join("en-route");
    std::fs::create_dir_all(&aside).unwrap();
    let moved = states
        .iter()
        .map(|state| {
            let name = from.vault.file_name("doc", state);
            let journal = root.join("devices").join(&from.id).join("docs").join(&name);
            let kept = aside.join(&name);
            std::fs::rename(&journal, &kept).unwrap_or_else(|e| panic!("journal de {state} : {e}"));
            (journal, kept)
        })
        .collect();
    Held(moved)
}

impl Held {
    fn release(self) {
        for (journal, kept) in self.0 {
            std::fs::rename(kept, journal).unwrap();
        }
    }
}

/// A a créé le tableau, l'a publié, puis y a écrit : un tracé dans la région (0,0), un autre dans
/// la région (2,-2) et un mot de plus dans le post-it de cette région (il est dans l'état de
/// l'enveloppe). Ces écritures ne partent que par les journaux.
fn board_written_after_its_seed() -> (TempDir, Vec<Device>, String) {
    let (folder, devices) = setup(2);
    let a = &devices[0];
    let id = a.create(board_content());
    a.sync(folder.path());
    let n2 = a.item(&id, "n2").unwrap();
    a.write(
        &id,
        vec![
            stroke("sa", 150.0, 150.0),
            stroke("sf", 5200.0, -2950.0),
            with(n2, "text", json!("Bien plus loin")),
        ],
        &[],
    );
    a.sync(folder.path());
    assert_eq!(a.states(&id), region_states(&id));
    (folder, devices, id)
}

/// Ce que B écrit dès qu'il le peut : un tracé dans la région (0,0), le post-it de la région
/// (2,-2) déplacé (sans changer de région). Faux si le tableau attend encore un journal.
fn b_writes(b: &Device, id: &str) -> bool {
    let Some(n2) = b.item(id, "n2") else {
        return false;
    };
    b.try_write(id, vec![stroke("sb", 160.0, 160.0), with(n2, "x", json!(5100))], &[])
}

/// La fin attendue de chaque désordre : les deux tableaux égaux, rien de perdu, aucune copie.
fn assert_nothing_lost(root: &Path, a: &Device, b: &Device, id: &str) {
    settle(root, &[a, b]);
    assert!(b_writes(b, id), "tous les journaux sont arrivés : B écrit");
    settle(root, &[a, b]);
    assert!(!waits(b, id));
    assert_eq!(b.states(id), region_states(id));
    for device in [a, b] {
        assert!(device.item(id, "sa").is_some(), "le tracé de A");
        assert!(device.item(id, "sf").is_some(), "le tracé de A dans la région (2,-2)");
        assert!(device.item(id, "sb").is_some(), "le tracé de B");
        let n2 = device.item(id, "n2").unwrap();
        assert_eq!(n2["text"], "Bien plus loin", "le mot ajouté par A");
        assert_eq!(n2["x"], 5100, "le déplacement fait par B");
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.board(id), b.board(id));
    assert_eq!(b.found("loin"), ["w:n2"]);
}

/// Le tableau attend-il encore un journal (enveloppe ou région) ?
fn waits(device: &Device, id: &str) -> bool {
    device.store.lock().unwrap().whiteboard_awaiting(id).unwrap()
}

#[test]
fn the_envelope_s_journal_arrives_after_the_regions_and_nothing_is_lost() {
    let (folder, devices, id) = board_written_after_its_seed();
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let held = hold(root, a, std::slice::from_ref(&id));
    b.sync(root);
    // Les régions sont arrivées avant la page, la page avant l'enveloppe : le tableau attend,
    // en lecture seule, avec ce que ses régions ont reçu.
    assert!(waits(b, &id));
    assert!(!b_writes(b, &id), "tableau en attente de son enveloppe : lecture seule");
    assert!(
        b.item(&id, "sa").is_some() && b.item(&id, "sf").is_some(),
        "les régions reçues avant la page sont rangées avec elle"
    );
    assert_eq!(
        b.item(&id, "n2").unwrap()["text"],
        "Plus loin",
        "les objets attendent l'enveloppe : ceux de la copie reçue avec la page"
    );
    held.release();
    assert_nothing_lost(root, a, b, &id);
}

#[test]
fn one_region_s_journal_arrives_last_and_nothing_is_lost() {
    for page_first in [false, true] {
        let (folder, devices, id) = board_written_after_its_seed();
        let (a, b) = (&devices[0], &devices[1]);
        let root = folder.path();
        let far = format!("{id}@2,-2");
        if page_first {
            // La page d'abord, seule ; puis tous les journaux sauf celui de la région (2,-2).
            let all = hold(root, a, &region_states(&id));
            b.sync(root);
            all.release();
        }
        let held = hold(root, a, std::slice::from_ref(&far));
        b.sync(root);
        // Le tableau se lit en entier (les tracés de la région qui manque sont ceux de la copie
        // reçue avec la page), mais cette région attend son journal avant de recevoir un tracé.
        assert!(b.item(&id, "sa").is_some(), "page d'abord : {page_first}");
        assert!(b.item(&id, "s2").is_some(), "page d'abord : {page_first}");
        assert_eq!(b.item(&id, "sf"), None, "page d'abord : {page_first}");
        assert_eq!(b.item(&id, "n2").unwrap()["text"], "Bien plus loin");
        assert!(waits(b, &id));
        // L'enveloppe est là, une région attend : le tableau attend (#646), et le dit.
        assert_eq!(b.store.lock().unwrap().doc_awaiting(&id).unwrap(), Some(false));
        assert!(
            b.store.lock().unwrap().awaits_journal(&id).unwrap(),
            "page d'abord : {page_first}"
        );
        assert!(
            !b.try_write(&id, vec![stroke("loin", 5300.0, -2800.0)], &[]),
            "aucun tracé dans la région qui attend son journal (page d'abord : {page_first})"
        );
        assert!(!b.try_write(&id, vec![], &["s2"]), "ni retrait d'un de ses tracés");
        // Ailleurs, le tableau s'écrit déjà ; les objets de cette région aussi, par l'enveloppe.
        assert!(b.try_write(&id, vec![stroke("tôt", 170.0, 170.0)], &[]));
        assert!(b_writes(b, &id), "page d'abord : {page_first}");
        held.release();
        assert_nothing_lost(root, a, b, &id);
        assert!(!b.store.lock().unwrap().awaits_journal(&id).unwrap());
        assert!(a.item(&id, "tôt").is_some() && b.item(&id, "tôt").is_some());
    }
}

#[test]
fn one_region_s_journal_arrives_first_and_nothing_is_lost() {
    for page_first in [false, true] {
        let (folder, devices, id) = board_written_after_its_seed();
        let (a, b) = (&devices[0], &devices[1]);
        let root = folder.path();
        let near = format!("{id}@0,0");
        let others: Vec<String> = region_states(&id).into_iter().filter(|s| *s != near).collect();
        if page_first {
            let all = hold(root, a, &region_states(&id));
            b.sync(root);
            all.release();
        }
        let held = hold(root, a, &others);
        b.sync(root);
        assert!(waits(b, &id), "page d'abord : {page_first}");
        assert!(
            b.store.lock().unwrap().awaits_journal(&id).unwrap(),
            "page d'abord : {page_first}"
        );
        assert!(b.item(&id, "sa").is_some(), "page d'abord : {page_first}");
        assert!(!b_writes(b, &id));
        held.release();
        assert_nothing_lost(root, a, b, &id);
        assert!(!b.store.lock().unwrap().awaits_journal(&id).unwrap());
    }
}

#[test]
fn a_board_back_from_the_trash_after_a_pass_keeps_what_the_other_device_drew() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    // B met le tableau à la corbeille ; A, qui ne le sait pas encore, y dessine.
    b.store.lock().unwrap().trash_page(&id).unwrap();
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);
    a.sync(root);
    b.sync(root);
    // Le journal de la région est arrivé chez B, qui n'a plus de page où le ranger.
    assert!(b.store.lock().unwrap().get_page(&id).is_err());
    b.store.lock().unwrap().trash_restore(&id, None).unwrap();
    assert!(b.item(&id, "sa").is_some(), "le tracé de A, reçu pendant la corbeille");
    // La première écriture de B ne retire donc rien à personne.
    b.write(&id, vec![stroke("sb", 160.0, 160.0)], &[]);
    settle(root, &[a, b]);
    for device in [a, b] {
        assert!(device.item(&id, "sa").is_some() && device.item(&id, "sb").is_some());
    }
    assert_eq!(a.board(&id), b.board(&id));
}

/// Le tableau converti d'un diagramme en mode `board` (ADR 0023 §5, lot W1.6) est un tableau
/// créé ici (`create_whiteboard_beside`) : tenu dès sa création, publié en un passage, reçu en
/// entier par l'autre appareil, et les deux y écrivent sans copie en conflit. Le diagramme
/// d'origine, lui, se synchronise comme avant.
#[test]
fn a_board_converted_from_a_diagram_syncs_like_any_other() {
    use inkoi_core::whiteboard_beside::NewWhiteboard;

    let (folder, devices) = setup(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let diagram = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Rétro".into(),
                icon: None,
                kind: PageKind::Diagram,
            })
            .unwrap();
        let content = json!({ "schema": 1, "mode": "board", "nodes": [
            { "id": "n1", "shape": "note", "x": 0, "y": 0, "width": 160, "height": 120, "text": "Idée" }
        ], "edges": [], "ink": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } });
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    };
    // Ce que l'interface envoie : les objets dans l'ordre d'empilement, sans clé `z`.
    let converted = json!({ "schema": 1, "background": "dots", "items": [
        { "id": "k1", "type": "connector",
          "from": { "item": "n1", "point": { "x": 200, "y": 100 } },
          "to": { "item": "n2", "point": { "x": 5000, "y": -2900 } },
          "path": "step", "arrow": "end", "dashed": false, "hue": null, "label": "mène à" },
        { "id": "c1", "type": "frame", "x": -40, "y": -40, "width": 1600, "height": 900,
          "title": "Atelier du lundi", "hue": null },
        note("n1", 0.0, 0.0, "Idée lumineuse"),
        note("n2", 5000.0, -3000.0, "Plus loin"),
        stroke("s1", 120.0, 80.0),
        stroke("s2", 5100.0, -2900.0),
        { "id": "ink~1", "type": "diagramInk", "entry": { "futur": true } },
    ] });
    let id = a
        .store
        .lock()
        .unwrap()
        .create_whiteboard_beside(
            &diagram,
            NewWhiteboard {
                title: "Rétro (tableau blanc)".into(),
                icon: None,
                cover: None,
                content: converted,
            },
        )
        .unwrap()
        .id;
    // Tenu dès sa création : l'enveloppe, et un état par région qui porte un tracé.
    assert_eq!(a.states(&id), [id.clone(), format!("{id}@0,0"), format!("{id}@2,-2")]);

    settle(root, &[a, b]);
    assert!(published(root, a, &id).yjs);
    assert!(!waits(b, &id));
    assert_eq!(b.board(&id), a.board(&id));
    assert_eq!(b.board(&id)["items"].as_array().unwrap().len(), 7);
    assert_eq!(b.states(&id), a.states(&id));
    assert_eq!(b.page(&id).title, "Rétro (tableau blanc)");
    // L'objet inconnu a fait le voyage, entier.
    assert_eq!(b.item(&id, "ink~1").unwrap()["entry"], json!({ "futur": true }));
    assert_eq!(b.found("lumineuse"), ["w:n1"]);
    // Le diagramme d'origine est arrivé tel quel, à côté.
    assert_eq!(b.page(&diagram).content, a.page(&diagram).content);

    // Les deux appareils écrivent dans le tableau converti : tout est gardé, sans copie.
    a.write(
        &id,
        vec![with(note("n1", 300.0, 0.0, "Idée lumineuse"), "z", json!("a2"))],
        &[],
    );
    assert!(b.try_write(&id, vec![stroke("sb", 160.0, 160.0)], &["s1"]));
    settle(root, &[a, b]);
    for device in [a, b] {
        assert_eq!(device.item(&id, "n1").unwrap()["x"], json!(300.0));
        assert!(device.item(&id, "sb").is_some());
        assert!(device.item(&id, "s1").is_none());
        assert_eq!(device.conflicts(), 0);
    }
    assert_eq!(a.board(&id), b.board(&id));
}

// ---------------------------------------------------------------------------------------------
// Lot W1.8 (ADR 0023 § 8) : un modèle posé. L'interface l'envoie en une seule écriture
// (`whiteboards_write`) : cadres, post-its et textes sans clé `z`, sous des identifiants neufs.

/// Ce que l'interface envoie pour un modèle : quatre cadres, deux post-its dans chacun, un titre.
fn template(prefix: &str, x0: f64) -> Vec<Value> {
    let mut items = vec![
        json!({ "id": format!("{prefix}-titre"), "type": "text", "x": x0, "y": 2000,
        "width": 460, "text": "Analyse SWOT", "fontSize": 24, "font": "inter", "hue": null,
        "rotate": 0, "bold": true }),
    ];
    let cells = [
        ("Forces", "green"),
        ("Faiblesses", "orange"),
        ("Opportunités", "blue"),
        ("Menaces", "red"),
    ];
    for (index, (title, hue)) in cells.iter().enumerate() {
        let (x, y) = (x0 + (index % 2) as f64 * 500.0, 2080.0 + (index / 2) as f64 * 300.0);
        items.push(
            json!({ "id": format!("{prefix}-c{index}"), "type": "frame", "x": x, "y": y,
            "width": 460, "height": 240, "title": title, "hue": hue }),
        );
    }
    for (index, (_, hue)) in cells.iter().enumerate() {
        let (x, y) = (x0 + (index % 2) as f64 * 500.0, 2080.0 + (index / 2) as f64 * 300.0);
        for side in 0..2 {
            let id = format!("{prefix}-n{index}{side}");
            let text = format!("Amorce {index}{side}");
            let sticky = note(&id, x + 20.0 + f64::from(side) * 220.0, y + 20.0, &text);
            items.push(with(sticky, "hue", json!(hue)));
        }
    }
    items
}

/// Identifiants d'un tableau entier, du fond vers le devant.
fn stacked(device: &Device, id: &str) -> Vec<String> {
    let mut items: Vec<(String, String)> = device.board(id)["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["z"].as_str().unwrap().to_owned(),
                i["id"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    items.sort();
    items.into_iter().map(|(_, id)| id).collect()
}

#[test]
fn a_template_posed_on_one_device_arrives_whole_on_the_other_in_one_journal() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let before = stacked(a, &id);
    let files = vault_files(root);
    let posed = template("a", -3000.0);
    let ids: Vec<String> = posed.iter().map(|i| i["id"].as_str().unwrap().to_owned()).collect();
    assert_eq!(ids.len(), 13);
    a.write(&id, posed, &[]);
    // Au-dessus de l'empilement, dans l'ordre de la liste : le cœur a calculé les clés.
    assert_eq!(stacked(a, &id), [before.clone(), ids.clone()].concat());

    // Un seul lot : le modèle n'a pas de tracé, tous ses objets sont dans l'état de l'enveloppe.
    // Un seul journal reçoit un seul fichier, aucune version de page ne part.
    let report = a.sync(root);
    assert_eq!((report.sent, report.docs_sent), (0, 1));
    let added: Vec<String> = vault_files(root)
        .into_keys()
        .filter(|name| !files.contains_key(name))
        .collect();
    assert_eq!(added.len(), 1, "{added:?}");
    assert!(added[0].contains(&a.vault.file_name("doc", &id)), "{added:?}");

    // B le reçoit en un passage, entier ou pas du tout : jamais une moitié.
    assert!(ids.iter().all(|item| b.item(&id, item).is_none()));
    let report = b.sync(root);
    assert_eq!((report.received, report.docs_received), (0, 1));
    assert_eq!(report.changed, vec![id.clone()]);
    assert!(ids.iter().all(|item| b.item(&id, item).is_some()));
    assert_eq!(b.board(&id), a.board(&id));
    assert_eq!(stacked(b, &id), [before, ids].concat());
    assert!(!waits(b, &id));
    assert_eq!(b.conflicts(), 0);
    // Ses textes se cherchent chez B, et ses objets s'y modifient comme les autres.
    assert_eq!(b.found("Faiblesses"), ["w:a-c1"]);
    let moved = with(b.item(&id, "a-n00").unwrap(), "x", json!(-2900));
    b.write(&id, vec![moved], &[]);
    settle(root, &[a, b]);
    assert_eq!(a.item(&id, "a-n00").unwrap()["x"], -2900);
    assert_eq!(a.board(&id), b.board(&id));
}

#[test]
fn the_same_template_posed_on_two_devices_at_once_is_kept_twice_without_a_copy() {
    let (folder, devices, id) = shared_board(2);
    let (a, b) = (&devices[0], &devices[1]);
    let root = folder.path();
    let before = a.board(&id)["items"].as_array().unwrap().len();
    // Hors ligne tous les deux : le même modèle, au même endroit, sous des identifiants neufs.
    a.write(&id, template("a", -3000.0), &[]);
    b.write(&id, template("b", -3000.0), &[]);
    settle(root, &[a, b]);
    for device in [a, b] {
        assert_eq!(device.board(&id)["items"].as_array().unwrap().len(), before + 26);
        assert_eq!(device.conflicts(), 0);
        assert!(!waits(device, &id));
    }
    // Même contenu et même empilement des deux côtés ; rien de l'un n'a remplacé l'autre.
    assert_eq!(a.board(&id), b.board(&id));
    assert_eq!(stacked(a, &id), stacked(b, &id));
    for prefix in ["a", "b"] {
        assert_eq!(a.item(&id, &format!("{prefix}-c0")).unwrap()["title"], "Forces");
    }
}

#[test]
fn a_write_that_names_an_object_twice_is_refused_whole() {
    let (_folder, devices, id) = shared_board(1);
    let a = &devices[0];
    let before = a.board(&id);
    let mut posed = template("a", -3000.0);
    posed.push(note("a-n00", 9000.0, 9000.0, "Doublon"));
    let refused = a.store.lock().unwrap().whiteboard_write(
        &id,
        WhiteboardWrite {
            items: posed,
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::InvalidContent { .. })), "{refused:?}");
    // Refusé en entier : rien du modèle n'est entré, rien n'a bougé.
    assert_eq!(a.board(&id), before);
}
