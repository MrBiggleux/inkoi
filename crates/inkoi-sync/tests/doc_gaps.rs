//! Pages touchées par #635, réparées une fois (#638) : le comblement part vers le coffre comme une
//! écriture ordinaire. Un autre appareil qui le reçoit intègre ce qui attendait, et deux appareils
//! qui comblent le même client chacun de leur côté écrivent les mêmes octets : ils convergent.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use inkoi_core::ydoc::{self, FRAGMENT};
use inkoi_core::ygaps::{fill_update, Outcome, SCANNED_KEY};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault};
use serde_json::{json, Value};
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, Options, ReadTxn, Text, Transact, Update, XmlElementPrelim, XmlFragment, XmlOut};

/// Client Yjs de l'éditeur d'avant #637 qui a perdu son horloge 0 (sur l'appareil 1).
const EDITOR: u64 = 6_350_001;

struct Device {
    id: String,
    path: PathBuf,
    store: Mutex<SqliteStore>,
    vault: Vault,
}

impl Device {
    fn new(n: u64, root: &Path, key: &[u8; 32], data: &Path) -> Self {
        let header = read_header(root).unwrap().unwrap();
        let dir = data.join(format!("appareil-{n}"));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notylus.db");
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open(&path).unwrap()),
            path,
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

    fn state(&self, id: &str) -> Vec<u8> {
        self.store.lock().unwrap().doc_state(id).unwrap().state
    }

    fn content(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page(id).unwrap().content
    }

    /// La mise à jour de la version d'Inkoi : le repérage est à refaire au passage suivant.
    fn upgrade(&self) {
        self.store
            .lock()
            .unwrap()
            .set_setting(SCANNED_KEY, &json!(false))
            .unwrap();
    }

    /// Ce que fait l'éditeur d'aujourd'hui : un paragraphe ajouté à la fin, enregistré.
    fn type_paragraph(&self, id: &str, client: u64, text: &str) {
        let store = self.store.lock().unwrap();
        let state = store.doc_state(id).unwrap().state;
        let doc = Doc::with_options(Options {
            client_id: yrs::block::ClientID::new(client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..Options::default()
        });
        doc.transact_mut()
            .apply_update(Update::decode_v1(&state).unwrap())
            .unwrap();
        let before = doc.transact().state_vector();
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        {
            let mut txn = doc.transact_mut();
            let len = fragment.len(&txn);
            let p = fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
            p.insert(&mut txn, 0, yrs::XmlTextPrelim::new(text));
        }
        let update = doc.transact().encode_state_as_update_v1(&before);
        let full = doc.transact().encode_state_as_update_v1(&Default::default());
        store.save_doc(id, &update, ydoc::to_json(&full).unwrap()).unwrap();
    }

    /// Fichier `seq` du journal de cet appareil pour ce document.
    fn journal_file(&self, root: &Path, id: &str, seq: u64) -> PathBuf {
        root.join("devices")
            .join(&self.id)
            .join("docs")
            .join(self.vault.file_name("doc", id))
            .join(format!("{seq:016x}.enc"))
    }

    fn outcome(&self, id: &str) -> Option<Outcome> {
        self.store.lock().unwrap().doc_gap_outcome(id).unwrap()
    }

    /// Ce que faisait `save_doc` avant #637 : la mise à jour ajoutée sans contrôle, à publier, et
    /// le JSON de l'éditeur pour contenu. Écrit directement dans la base, comme par cette version.
    fn save_before_637(&self, id: &str, update: &[u8], content: &Value) {
        let conn = rusqlite::Connection::open(&self.path).unwrap();
        conn.execute(
            "INSERT INTO doc_pending (page_id, data) VALUES (?1, ?2)",
            rusqlite::params![id, update],
        )
        .unwrap();
        conn.execute("UPDATE doc_states SET dirty = dirty + 1 WHERE page_id = ?1", [id])
            .unwrap();
        conn.execute(
            "UPDATE pages SET content = ?2, updated_at = ?3 WHERE id = ?1",
            rusqlite::params![id, content.to_string(), chrono_now()],
        )
        .unwrap();
    }
}

fn chrono_now() -> String {
    // Date de modification au format du cœur, plus récente que tout passage.
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let days = secs / 86_400;
    // Calendrier civil (algorithme de Howard Hinnant), pour ne pas dépendre de chrono ici.
    let z = days as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    let rest = secs % 86_400;
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

fn ends_with_rule() -> Value {
    json!({ "type": "doc", "content": [
        { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Titre" }] },
        { "type": "horizontalRule" }
    ]})
}

fn setup() -> (TempDir, TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let data = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let one = Device::new(1, folder.path(), &key, data.path());
    let two = Device::new(2, folder.path(), &key, data.path());
    (folder, data, one, two)
}

/// Le document, créé sur l'appareil 1, reçu par l'appareil 2 ; puis, sur l'appareil 1, un éditeur
/// d'avant #637 complète le titre, et son paragraphe ajouté à l'ouverture se perd. Les deux
/// appareils passent : l'appareil 2 reçoit la modification, qui y attend (trou `[0, 1)`).
fn touched_on_one(root: &Path, one: &Device, two: &Device) -> String {
    touched_on_one_after(root, one, two, |_| {})
}

/// [`touched_on_one`], avec `before` fait une fois la page reçue par l'appareil 2, avant le trou.
fn touched_on_one_after(root: &Path, one: &Device, two: &Device, before: impl FnOnce(&str)) -> String {
    let id = {
        let store = one.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Doc".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(ends_with_rule()),
                    ..Default::default()
                },
            )
            .unwrap();
        store.doc_state(&page.id).unwrap();
        page.id
    };
    one.sync(root);
    one.sync(root);
    two.sync(root);
    assert_eq!(two.content(&id)["content"][0]["content"][0]["text"], "Titre");
    before(&id);
    // L'éditeur d'avant #637, sur l'appareil 1.
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(EDITOR),
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&one.state(&id)).unwrap())
        .unwrap();
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    {
        let mut txn = doc.transact_mut();
        let len = fragment.len(&txn);
        fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
    }
    let update = {
        let mut txn = doc.transact_mut();
        let Some(XmlOut::Element(title)) = fragment.get(&txn, 0) else {
            panic!("titre")
        };
        let Some(XmlOut::Text(text)) = title.get(&txn, 0) else {
            panic!("texte du titre")
        };
        text.insert(&mut txn, "Titre".len() as u32, " changé");
        txn.encode_update_v1()
    };
    let content = ydoc::to_json(&doc.transact().encode_state_as_update_v1(&Default::default())).unwrap();
    one.save_before_637(&id, &update, &content);
    one.sync(root);
    two.sync(root);
    // Des deux côtés, le client de l'éditeur commence à l'horloge 1 : Yjs (l'éditeur) laisse sa
    // modification en attente, yrs l'intègre par-dessus le trou.
    for device in [one, two] {
        assert!(!starts_at_zero(&device.state(&id)), "trou à l'horloge 0");
    }
    id
}

/// Ce qu'un `Y.Doc` neuf laisse en attente après cet état.
fn waits(state: &[u8]) -> bool {
    let doc = Doc::new();
    doc.transact_mut()
        .apply_update(Update::decode_v1(state).unwrap())
        .unwrap();
    let waiting = doc.transact().has_missing_updates();
    waiting
}

/// Le client de l'éditeur est-il connu de l'horloge 0 jusqu'au bout ?
fn starts_at_zero(state: &[u8]) -> bool {
    let update = Update::decode_v1(state).unwrap();
    let insertions = update.insertions(true);
    let ranges = insertions.get(&yrs::block::ClientID::new(EDITOR)).unwrap();
    ranges.iter().any(|r| r.0.start == 0)
}

fn title(content: &Value) -> String {
    content["content"][0]["content"][0]["text"].as_str().unwrap().to_owned()
}

/// Les deux appareils au repos : même document, rien n'attend, l'horloge 0 comblée.
fn converged(id: &str, one: &Device, two: &Device) {
    let (a, b) = (one.state(id), two.state(id));
    for state in [&a, &b] {
        assert!(!waits(state));
        assert!(starts_at_zero(state));
    }
    assert_eq!(ydoc::to_json(&a).unwrap(), ydoc::to_json(&b).unwrap());
    assert_eq!(
        Update::decode_v1(&a).unwrap().state_vector(),
        Update::decode_v1(&b).unwrap().state_vector()
    );
    for device in [one, two] {
        assert_eq!(title(&device.content(id)), "Titre changé");
    }
}

#[test]
fn the_author_device_repairs_once_and_the_other_device_receives_the_fill() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    let id = touched_on_one(root, &one, &two);
    one.upgrade();
    two.upgrade();
    // L'appareil 1 a écrit ce client, que le journal de l'appareil 2 ne porte pas : comblé.
    let report = one.sync(root);
    assert_eq!((report.docs_repaired, report.docs_left_aside), (1, 0));
    assert!(report.changed.contains(&id));
    assert_eq!(one.outcome(&id), Some(Outcome::Repaired));
    assert!(report.docs_sent >= 1, "le comblement est publié dans le même passage");
    // L'appareil 2 reçoit le comblement avant de juger : plus rien à faire chez lui.
    let report = two.sync(root);
    assert_eq!((report.docs_repaired, report.docs_left_aside), (0, 0));
    assert_eq!(two.outcome(&id), None);
    converged(&id, &one, &two);
    // Relancés, les passages ne réparent plus rien et ne disent plus rien.
    for device in [&one, &two] {
        let report = device.sync(root);
        assert_eq!((report.docs_repaired, report.docs_left_aside), (0, 0));
    }
    converged(&id, &one, &two);
}

#[test]
fn the_other_device_judging_first_leaves_the_page_and_is_repaired_by_the_author() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    let id = touched_on_one(root, &one, &two);
    one.upgrade();
    two.upgrade();
    // L'appareil 2 juge d'abord : le journal de l'appareil 1 porte ce client, il n'est pas de
    // l'appareil 2. La page est laissée telle quelle, et dite.
    let before = two.state(&id);
    let report = two.sync(root);
    assert_eq!((report.docs_repaired, report.docs_left_aside), (0, 1));
    assert_eq!(two.outcome(&id), Some(Outcome::Foreign));
    assert_eq!(two.state(&id), before);
    // L'appareil 1 répare ; l'appareil 2 reçoit le comblement : ce qui attendait s'intègre.
    assert_eq!(one.sync(root).docs_repaired, 1);
    assert_eq!(two.sync(root).docs_repaired, 0);
    converged(&id, &one, &two);
}

#[test]
fn two_devices_filling_the_same_client_on_their_own_converge() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    let id = touched_on_one(root, &one, &two);
    // L'appareil 2 comble lui aussi ce client, de son côté (mêmes octets), avant de recevoir quoi
    // que ce soit de l'appareil 1.
    {
        let store = two.store.lock().unwrap();
        store.set_setting(SCANNED_KEY, &json!(false)).unwrap();
        assert_eq!(store.doc_gaps_pending().unwrap().pages, [id.as_str()]);
        let alone: HashMap<String, HashSet<u64>> = [(id.clone(), HashSet::new())].into();
        assert_eq!(store.repair_doc_gaps(&alone).unwrap().repaired, [id.as_str()]);
    }
    one.upgrade();
    assert_eq!(one.sync(root).docs_repaired, 1);
    // Chacun reçoit le comblement de l'autre, identique au sien : rien ne change.
    two.sync(root);
    one.sync(root);
    converged(&id, &one, &two);
}

#[test]
fn the_fill_received_twice_or_before_what_waits_changes_nothing() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    let id = touched_on_one(root, &one, &two);
    one.upgrade();
    one.sync(root);
    two.sync(root);
    let state = two.state(&id);
    // Reçu une seconde fois (journal relu après un changement de dossier, autre appareil) : rien.
    two.store
        .lock()
        .unwrap()
        .apply_remote_doc(&id, &fill_update(EDITOR))
        .unwrap();
    assert_eq!(ydoc::to_json(&two.state(&id)).unwrap(), ydoc::to_json(&state).unwrap());
    assert_eq!(
        Update::decode_v1(&two.state(&id)).unwrap().state_vector(),
        Update::decode_v1(&state).unwrap().state_vector()
    );
    // Un troisième appareil, qui lit tout d'un coup (le comblement avant ou avec ce qui attendait).
    let three = Device::new(3, root, &one.vault.master_key(), _data.path());
    three.sync(root);
    assert!(!waits(&three.state(&id)));
    assert_eq!(title(&three.content(&id)), "Titre changé");
    assert_eq!(
        ydoc::to_json(&three.state(&id)).unwrap(),
        ydoc::to_json(&state).unwrap()
    );
}

#[test]
fn a_journal_of_another_device_that_does_not_read_through_makes_the_page_wait() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    // L'appareil 2 écrit deux fois dans la page avant le trou : deux fichiers dans son journal,
    // qui ne portent pas le client touché.
    let id = touched_on_one_after(root, &one, &two, |id| {
        two.type_paragraph(id, 2_000_001, "un");
        two.sync(root);
        two.type_paragraph(id, 2_000_002, "deux");
        two.sync(root);
        one.sync(root);
    });
    // Le premier n'est pas (encore) arrivé chez l'appareil 1 : ce journal s'arrête devant le trou.
    let first = two.journal_file(root, &id, 1);
    assert!(first.exists());
    let aside = first.with_extension("ailleurs");
    std::fs::rename(&first, &aside).unwrap();
    one.upgrade();
    let before = one.state(&id);
    let content = one.content(&id);
    for _ in 0..2 {
        let report = one.sync(root);
        assert_eq!((report.docs_repaired, report.docs_left_aside), (0, 0), "rien n'est dit");
        assert_eq!(one.outcome(&id), Some(Outcome::Pending));
        assert_eq!(one.state(&id), before, "rien n'est écrit");
        assert_eq!(one.content(&id), content);
    }
    // Le fichier arrive : le journal se relit, la page est jugée au passage suivant, et réparée.
    std::fs::rename(&aside, &first).unwrap();
    let report = one.sync(root);
    assert_eq!((report.docs_repaired, report.docs_left_aside), (1, 0));
    assert_eq!(one.outcome(&id), Some(Outcome::Repaired));
    two.sync(root);
    converged(&id, &one, &two);
}

/// Limite du critère, tenue ici : un appareil qui tient le même trou republie à chaque envoi
/// tout le client troué (le vecteur d'état d'un état troué ne compte pas ce client, la
/// différence à publier le reprend donc en entier). Dès que l'appareil 2 écrit dans la page
/// touchée, son journal porte le client : l'appareil 1, son auteur, le tient pour étranger et
/// laisse la page, comme l'appareil 2. Rien n'est écrit, c'est dit une fois de chaque côté.
#[test]
fn a_client_republished_by_another_device_is_left_aside_on_both() {
    let (folder, _data, one, two) = setup();
    let root = folder.path();
    let id = touched_on_one(root, &one, &two);
    two.type_paragraph(&id, 2_000_001, "un");
    two.sync(root);
    one.sync(root);
    one.upgrade();
    two.upgrade();
    for device in [&one, &two] {
        let before = device.state(&id);
        let report = device.sync(root);
        assert_eq!((report.docs_repaired, report.docs_left_aside), (0, 1));
        assert_eq!(device.outcome(&id), Some(Outcome::Foreign));
        assert_eq!(device.state(&id), before);
        assert!(!starts_at_zero(&device.state(&id)), "le trou reste");
    }
}
