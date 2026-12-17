//! L'archive « toutes mes données » emporte les états Yjs des tableaux blancs (#656, ADR 0023
//! § 4), de bout en bout : de vrais passages de synchronisation dans un vrai coffre.
//!
//! Un tableau est tenu en Yjs dès sa création et n'est jamais amorcé (#653). Avant ce lot,
//! l'archive n'en portait que la page : restauré, il attendait des journaux, en lecture seule, et
//! l'appareil qui rejoignait le coffre avec lui n'avait rien à y apporter. Avec ses états, le
//! tableau restauré est **le même document Yjs** que celui des autres appareils, à un moment
//! antérieur : il s'écrit aussitôt, et rejoindre le coffre n'est qu'une fusion.
//!
//! Les essais du cœur (format, états écartés, archive sans états) sont dans
//! `crates/inkoi-core/src/archive/states_tests.rs`.

use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::Path;
use std::sync::Mutex;

use inkoi_core::archive::{self, ImportReport};
use inkoi_core::whiteboard::WhiteboardWrite;
use inkoi_core::{ydoc, CoreError, NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, ReadTxn, StateVector, Transact, Update};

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

    /// Ce que fera la vue : des objets écrits ou retirés par `whiteboards_write`. Faux si le
    /// tableau est en lecture seule (il attend un journal).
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

    fn write(&self, id: &str, items: Vec<Value>, removed: &[&str]) {
        assert!(self.try_write(id, items, removed), "le tableau s'écrit");
    }

    fn board(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
    }

    fn item(&self, id: &str, item: &str) -> Option<Value> {
        self.board(id)["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|i| i["id"] == item)
            .cloned()
    }

    /// Identifiants des objets du tableau, triés : un identifiant deux fois, c'est un doublon.
    fn items(&self, id: &str) -> Vec<String> {
        let mut ids: Vec<String> = self.board(id)["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap().to_owned())
            .collect();
        ids.sort();
        ids
    }

    /// États du tableau : identifiant, attente, état entier.
    fn states(&self, id: &str) -> BTreeMap<String, (Option<bool>, Vec<u8>)> {
        let store = self.store.lock().unwrap();
        let ids = store.doc_state_ids().unwrap();
        ids.into_iter()
            .filter(|state| ydoc::route_state(state).owner == id)
            .map(|state| {
                let awaiting = store.doc_awaiting(&state).unwrap();
                let bytes = store.doc_state(&state).unwrap().state;
                (state, (awaiting, bytes))
            })
            .collect()
    }

    fn waits(&self, id: &str) -> bool {
        self.store.lock().unwrap().whiteboard_awaiting(id).unwrap()
    }

    fn boards(&self) -> usize {
        let store = self.store.lock().unwrap();
        let pages = store.list_pages().unwrap();
        pages.iter().filter(|p| p.kind == PageKind::Whiteboard).count()
    }

    fn conflicts(&self) -> usize {
        let store = self.store.lock().unwrap();
        let pages = store.list_pages().unwrap();
        pages.iter().filter(|p| p.title.ends_with(CONFLICT_SUFFIX)).count()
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

/// Trois régions, un tracé dans chacune, un cadre, un connecteur, deux post-its et un texte.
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

fn setup() -> (TempDir, [u8; 32]) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    (folder, *key)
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

/// Vecteur d'état d'un état Yjs : jusqu'où il connaît chaque client.
fn vector(state: &[u8]) -> StateVector {
    let doc = Doc::new();
    doc.transact_mut()
        .apply_update(Update::decode_v1(state).unwrap())
        .unwrap();
    let vector = doc.transact().state_vector();
    vector
}

/// Les deux appareils tiennent le même tableau : même contenu, mêmes états (aucun en attente, et
/// chacun connaît de chaque client Yjs exactement ce que l'autre en connaît), aucun objet en
/// double, une seule page de tableau, aucune copie en conflit.
fn assert_same_board(x: &Device, y: &Device, id: &str) {
    assert_eq!(x.board(id), y.board(id));
    let (here, there) = (x.states(id), y.states(id));
    assert_eq!(
        here.keys().collect::<Vec<_>>(),
        there.keys().collect::<Vec<_>>(),
        "les mêmes états"
    );
    for (state, (awaiting, bytes)) in &here {
        assert_eq!(*awaiting, Some(false), "{state}");
        assert_eq!(there[state].0, Some(false), "{state}");
        assert_eq!(vector(bytes), vector(&there[state].1), "{state}");
    }
    for device in [x, y] {
        let ids = device.items(id);
        let mut once = ids.clone();
        once.dedup();
        assert_eq!(ids, once, "rien n'est doublé");
        assert_eq!(device.boards(), 1);
        assert_eq!(device.conflicts(), 0);
        assert!(!device.waits(id));
    }
}

// ---------------------------------------------------------------------------------------------

/// **Le critère de l'issue.** Deux appareils synchronisés ; l'un fait une archive, perd sa base,
/// la restaure sur une base neuve et rejoint le coffre comme un nouvel appareil. Le tableau
/// restauré n'attend pas : il s'écrit avant même le premier passage. Après les passages, les
/// deux appareils ont le même tableau, aucun état rival, rien de doublé ; ce que l'appareil perdu
/// avait dessiné sans l'avoir publié arrive par l'archive.
#[test]
fn a_device_restored_from_an_archive_on_a_new_base_joins_the_vault_with_the_same_board() {
    let (folder, key) = setup();
    let root = folder.path();
    let (a, b) = (Device::new(1, root, &key), Device::new(2, root, &key));
    let id = a.create(board_content());
    settle(root, &[&a, &b]);
    assert_same_board(&a, &b, &id);
    // A dessine encore, sans synchroniser : ce tracé n'existe que chez lui, donc dans l'archive.
    // Il est dans une région où l'appareil restauré n'écrira pas : seul l'état reposé, à publier
    // en entier, peut le porter jusqu'à B.
    a.write(&id, vec![stroke("sa", 5200.0, -2950.0)], &[]);
    let archived = a.export();
    let states_at_export = a.states(&id);
    let board_at_export = a.board(&id);
    drop(a);

    // Base neuve, nouvel appareil : l'archive, puis le coffre.
    let a2 = Device::new(3, root, &key);
    let report = a2.import(&archived);
    assert_eq!((report.whiteboards_held, report.whiteboards_awaiting), (1, 0));
    assert_eq!(report.states_rejected, []);
    assert!(!a2.waits(&id), "il n'attend pas");
    assert_eq!(a2.board(&id), board_at_export);
    // Les mêmes états que l'appareil d'origine, à l'octet près : le même document, pas un rival.
    assert_eq!(a2.states(&id), states_at_export);
    a2.write(&id, vec![stroke("sn", 160.0, 160.0)], &[]);
    // Pendant ce temps, B a continué : un tracé de plus, un autre effacé, un post-it réécrit.
    let n2 = b.item(&id, "n2").unwrap();
    b.write(
        &id,
        vec![stroke("sb", 170.0, 170.0), with(n2, "text", json!("Bien plus loin"))],
        &["s3"],
    );

    settle(root, &[&a2, &b]);
    assert_same_board(&a2, &b, &id);
    for device in [&a2, &b] {
        assert_eq!(
            device.items(&id),
            ["c1", "k1", "n1", "n2", "s1", "s2", "sa", "sb", "sn", "t1"],
            "tout ce qui a été dessiné, une fois ; le tracé effacé par B ne revient pas"
        );
        assert_eq!(device.item(&id, "n2").unwrap()["text"], "Bien plus loin");
    }
    // Calme : un passage de plus n'écrit rien.
    let quiet = settle(root, &[&a2, &b]);
    assert!(quiet.iter().all(|r| r.sent + r.docs_sent == 0));
    // Et chacun écrit encore, l'autre le reçoit.
    a2.write(&id, vec![stroke("s4", 180.0, 180.0)], &[]);
    b.write(&id, vec![stroke("s5", 5300.0, -2850.0)], &[]);
    settle(root, &[&a2, &b]);
    assert_same_board(&a2, &b, &id);
    assert!(b.item(&id, "s4").is_some() && a2.item(&id, "s5").is_some());
}

/// **Archive plus ancienne que le coffre.** L'archive est faite, puis les deux appareils
/// continuent longtemps : des tracés ajoutés et supprimés, un post-it réécrit, un autre déplacé,
/// tout cela synchronisé. L'un restaure alors l'archive sur une base neuve, y écrit, et rejoint
/// le coffre.
///
/// L'archive porte un état antérieur du **même** document Yjs : la fusion donne l'état du
/// coffre, plus ce que l'appareil restauré vient d'écrire. Rien de ce qui a été effacé depuis ne
/// revient, rien de ce qui a été ajouté depuis ne se perd, et ce que l'appareil restauré change
/// se fusionne champ par champ. Une amorce depuis le contenu de l'archive aurait réécrit chaque
/// objet : les tracés effacés seraient revenus chez tous.
#[test]
fn an_archive_older_than_the_vault_brings_nothing_back_and_loses_nothing() {
    let (folder, key) = setup();
    let root = folder.path();
    let (a, b) = (Device::new(1, root, &key), Device::new(2, root, &key));
    let id = a.create(board_content());
    settle(root, &[&a, &b]);
    let archived = a.export();
    let board_at_export = a.board(&id);

    // La vie continue, des deux côtés, sur plusieurs passages.
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &["s1"]);
    let n1 = b.item(&id, "n1").unwrap();
    b.write(
        &id,
        vec![stroke("sb", 5200.0, -2950.0), with(n1, "x", json!(300))],
        &["s3"],
    );
    settle(root, &[&a, &b]);
    let n2 = a.item(&id, "n2").unwrap();
    a.write(&id, vec![with(n2, "text", json!("Bien plus loin"))], &["t1"]);
    b.write(&id, vec![stroke("sb2", -900.0, 120.0)], &["sa"]);
    settle(root, &[&a, &b]);
    assert_same_board(&a, &b, &id);
    let current = ["c1", "k1", "n1", "n2", "s2", "sb", "sb2"];
    assert_eq!(b.items(&id), current);
    drop(a);

    // L'archive d'avant tout cela, sur une base neuve.
    let a2 = Device::new(3, root, &key);
    assert_eq!(a2.import(&archived).whiteboards_held, 1);
    assert_eq!(a2.board(&id), board_at_export, "le tableau du jour de l'archive");
    assert_eq!(
        a2.items(&id),
        ["c1", "k1", "n1", "n2", "s1", "s2", "s3", "t1"],
        "avec ce qui a été effacé depuis"
    );
    // Il y écrit avant de rejoindre : un tracé, et la teinte d'un post-it réécrit ailleurs.
    let n2 = a2.item(&id, "n2").unwrap();
    a2.write(
        &id,
        vec![stroke("sn", 160.0, 160.0), with(n2, "hue", json!("green"))],
        &[],
    );

    settle(root, &[&a2, &b]);
    assert_same_board(&a2, &b, &id);
    for device in [&a2, &b] {
        assert_eq!(
            device.items(&id),
            ["c1", "k1", "n1", "n2", "s2", "sb", "sb2", "sn"],
            "s1, s3, sa et t1, effacés depuis l'archive, ne reviennent pas"
        );
        let n2 = device.item(&id, "n2").unwrap();
        assert_eq!(n2["text"], "Bien plus loin", "le texte écrit depuis l'archive");
        assert_eq!(n2["hue"], "green", "la teinte posée après la restauration");
        assert_eq!(device.item(&id, "n1").unwrap()["x"], 300, "le déplacement fait depuis");
    }
    b.write(&id, vec![stroke("s9", 180.0, 180.0)], &[]);
    settle(root, &[&a2, &b]);
    assert_same_board(&a2, &b, &id);
}

/// Le même appareil, sans changer de base : il supprime le tableau pour de bon **après** avoir
/// synchronisé (ses états restent alors en base, `docs/SYNC-FORMAT.md` § 5), l'autre appareil
/// reçoit la suppression, puis l'archive, plus ancienne, est importée. La page manque : elle est
/// écrite, et ses états d'ici, plus récents que l'archive, sont fusionnés avec ceux qu'elle
/// porte. Le tableau revient au niveau de ses états, chez les deux.
#[test]
fn a_board_deleted_for_good_after_a_pass_then_restored_from_an_older_archive_rejoins_its_states() {
    let (folder, key) = setup();
    let root = folder.path();
    let (a, b) = (Device::new(1, root, &key), Device::new(2, root, &key));
    let id = a.create(board_content());
    settle(root, &[&a, &b]);
    let archived = a.export();
    // Depuis l'archive : B efface un tracé et en ajoute un, A le reçoit.
    b.write(&id, vec![stroke("sb", 170.0, 170.0)], &["s1"]);
    settle(root, &[&a, &b]);
    // A supprime le tableau pour de bon ; la suppression arrive chez B.
    {
        let store = a.store.lock().unwrap();
        store.trash_page(&id).unwrap();
        store.trash_delete(&id).unwrap();
    }
    assert!(!a.states(&id).is_empty(), "après un passage, les états restent en base");
    settle(root, &[&a, &b]);
    assert_eq!(a.boards() + b.boards(), 0);

    // L'archive, plus ancienne que ces états, est importée chez A.
    let report = a.import(&archived);
    assert_eq!((report.pages, report.whiteboards_held), (1, 1));
    assert_eq!(
        report.whiteboards_realigned, 1,
        "le tableau rangé suit ses états, pas l'archive"
    );
    assert_eq!(a.item(&id, "s1"), None, "le tracé effacé depuis ne revient pas");
    assert!(a.item(&id, "sb").is_some(), "celui qui a été ajouté depuis est là");
    assert!(!a.waits(&id));
    a.write(&id, vec![stroke("sa", 150.0, 150.0)], &[]);

    settle(root, &[&a, &b]);
    assert_same_board(&a, &b, &id);
    for device in [&a, &b] {
        assert_eq!(
            device.items(&id),
            ["c1", "k1", "n1", "n2", "s2", "s3", "sa", "sb", "t1"]
        );
    }
}
