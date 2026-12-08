//! Schéma 2 d'une page qui cite une image en pièce jointe (ADR 0020 §7, lot M1.6), de bout en
//! bout : deux appareils à jour échangent la page et son schéma sans conflit, les mises à jour
//! d'un document au schéma 2 partent au format 2 du journal, et un appareil resté sur une version
//! d'avant ne relance pas l'échange sans fin.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::versions::VersionOrigin;
use inkoi_core::{ydoc, NewPage, Page, PageKind, PagePatch, SqliteStore, ATTACHMENT_IMAGE_SCHEMA};
use inkoi_sync::record::{open_json, seal_json, PageRecord};
use inkoi_sync::{create_vault, read_header, sync, Cursors, Journal, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

const FILE: &str = "0f8fad5b-d9cb-469f-a165-70867728950e.png";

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

    fn create(&self, kind: PageKind, content: Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Carnet de bord".into(),
                icon: None,
                kind,
            })
            .unwrap();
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
    }

    /// Ce que fait l'éditeur : la mise à jour Yjs qui mène à `content`, enregistrée avec lui.
    fn edit(&self, id: &str, content: Value) {
        std::thread::sleep(std::time::Duration::from_millis(5));
        let store = self.store.lock().unwrap();
        let state = store.doc_state(id).unwrap();
        assert!(!state.awaiting, "document en attente de son journal");
        let before = store.get_page(id).unwrap().content;
        let (update, _) = ydoc::replace_update(&[&state.state], &content, Some(&before), self.client)
            .unwrap()
            .expect("une modification");
        store.save_doc(id, &update, content).unwrap();
    }

    fn page(&self, id: &str) -> Page {
        self.store.lock().unwrap().get_page(id).unwrap()
    }

    /// Contenu que donne l'état Yjs du document.
    fn yjs(&self, id: &str) -> Value {
        self.store.lock().unwrap().doc_content(id).unwrap().expect("état Yjs")
    }

    fn titles(&self) -> Vec<String> {
        let store = self.store.lock().unwrap();
        store.list_pages().unwrap().into_iter().map(|p| p.title).collect()
    }

    fn origins(&self, id: &str) -> Vec<VersionOrigin> {
        let store = self.store.lock().unwrap();
        store.list_versions(id).unwrap().into_iter().map(|v| v.origin).collect()
    }
}

fn text(value: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": value }] })
}

fn image() -> Value {
    json!({ "type": "image", "attrs": { "attachment": FILE, "caption": "Vue du port" } })
}

fn doc(blocks: &[Value]) -> Value {
    json!({ "type": "doc", "content": blocks })
}

fn cites(content: &Value) -> bool {
    content.to_string().contains(FILE)
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let b = Device::new(2, folder.path(), &key);
    (folder, a, b)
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

/// Un document ouvert sur les deux appareils (tenu en Yjs des deux côtés), au schéma 1.
fn shared_document() -> (TempDir, Device, Device, String) {
    let (folder, a, b) = setup();
    let id = a.create(PageKind::Document, doc(&[text("Départ")]));
    a.edit(&id, doc(&[text("Départ"), text("Escale")]));
    settle(folder.path(), &[&a, &b]);
    b.edit(&id, doc(&[text("Départ"), text("Escale"), text("Retour")]));
    settle(folder.path(), &[&a, &b]);
    assert_eq!((a.page(&id).schema, b.page(&id).schema), (1, 1));
    (folder, a, b, id)
}

#[test]
fn two_up_to_date_devices_exchange_the_page_and_its_schema_both_ways() {
    let (folder, a, b, id) = shared_document();
    let root = folder.path();

    // A ajoute une image en pièce jointe : la page passe au schéma 2 chez lui, puis chez B.
    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    assert_eq!(a.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    for device in [&a, &b] {
        let page = device.page(&id);
        assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
        assert_eq!(page.content["content"][1]["attrs"]["attachment"], FILE);
        assert_eq!(device.yjs(&id)["content"][1]["attrs"]["attachment"], FILE);
        assert!(device.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
        assert!(
            !device.origins(&id).contains(&VersionOrigin::BeforeSync),
            "aucune version « avant synchronisation »"
        );
    }

    // Dans l'autre sens : B écrit à côté de l'image, A la retire ; tout fusionne.
    b.edit(
        &id,
        doc(&[text("Départ"), image(), text("Escale"), text("Retour"), text("Bilan")]),
    );
    settle(root, &[&a, &b]);
    assert_eq!(a.page(&id).content, b.page(&id).content);
    assert!(cites(&a.page(&id).content));
    a.edit(
        &id,
        doc(&[text("Départ"), text("Escale"), text("Retour"), text("Bilan")]),
    );
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    for device in [&a, &b] {
        // Image retirée : le schéma ne redescend pas, sur aucun des deux.
        assert_eq!(device.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
        assert!(!cites(&device.page(&id).content));
    }
    assert_eq!(a.titles(), b.titles());
}

#[test]
fn the_page_version_arriving_before_its_journal_settles_at_once() {
    let (folder, a, b, id) = shared_document();
    let root = folder.path();
    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    // L'image seule ne publie pas de version de page (le schéma d'un document tenu en Yjs n'entre
    // pas dans son empreinte) ; un renommage, si, et la version porte alors le schéma 2.
    assert_eq!(a.sync(root).sent, 0);
    rename(&a, &id, "Carnet de bord illustré");
    assert_eq!(a.sync(root).sent, 1);

    // Le client de synchronisation n'a pas encore copié le journal de A : seule la version de page arrive.
    let docs = root.join("devices").join(&a.id).join("docs");
    let held = root.join("en-route");
    std::fs::rename(&docs, &held).unwrap();
    b.sync(root);
    let waiting = b.page(&id);
    assert_eq!(
        waiting.schema, ATTACHMENT_IMAGE_SCHEMA,
        "le schéma reçu devance le contenu"
    );
    assert!(!cites(&waiting.content));
    // Personne ne renvoie la page en attendant.
    for device in [&a, &b] {
        let report = device.sync(root);
        assert_eq!((report.sent, report.received), (0, 0));
    }

    std::fs::rename(&held, &docs).unwrap();
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty() && r.sent == 0));
    assert_eq!(b.page(&id).content, a.page(&id).content);
    assert!(cites(&b.page(&id).content));
}

#[test]
fn a_database_and_its_schema_travel_both_ways() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let base = json!({
        "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
        "rows": [{ "id": "r1", "cells": { "title": "Un" } }, { "id": "r2", "cells": { "title": "Deux" } }],
        "views": [{ "id": "v", "type": "table", "name": "Tout" }],
    });
    let id = a.create(PageKind::Database, base);
    settle(root, &[&a, &b]);
    assert_eq!(b.page(&id).schema, 1);

    // Une image dans la fiche d'une ligne, sur A.
    std::thread::sleep(std::time::Duration::from_millis(5));
    a.store
        .lock()
        .unwrap()
        .set_row_content(&id, "r2", Some(doc(&[image()])))
        .unwrap();
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    let received = b.page(&id);
    assert_eq!(received.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(received.content["rows"][1]["content"], doc(&[image()]));

    // Une cellule modifiée sur B revient sur A, fiche et schéma intacts.
    std::thread::sleep(std::time::Duration::from_millis(5));
    let mut content = received.content.clone();
    content["rows"][0]["cells"]["title"] = json!("Premier");
    for row in content["rows"].as_array_mut().unwrap() {
        row.as_object_mut().unwrap().remove("content");
    }
    b.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
        .unwrap();
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    let back = a.page(&id);
    assert_eq!(back.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(back.content["rows"][0]["cells"]["title"], "Premier");
    assert_eq!(back.content["rows"][1]["content"], doc(&[image()]));
    assert_eq!(a.titles(), b.titles());
}

/// Document qu'aucun des deux appareils n'a ouvert dans l'éditeur (pas d'état Yjs) : le schéma
/// arrive avec la version de page, et son contenu avec lui.
#[test]
fn a_document_never_opened_takes_its_schema_from_the_page_version() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let id = a.create(PageKind::Document, doc(&[text("Départ")]));
    settle(root, &[&a, &b]);
    assert_eq!(b.page(&id).schema, 1);

    // Écrit hors de l'éditeur (import, modèle, action « Alléger les pages ») : JSON seul.
    std::thread::sleep(std::time::Duration::from_millis(5));
    a.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(doc(&[text("Départ"), image()])),
                ..Default::default()
            },
        )
        .unwrap();
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    assert_eq!(
        reports.iter().map(|r| r.sent).sum::<usize>(),
        1,
        "une seule version, pas de va-et-vient"
    );
    let received = b.page(&id);
    assert_eq!(received.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(received.content, a.page(&id).content);
    assert!(cites(&received.content));
    for device in [&a, &b] {
        assert!(device.store.lock().unwrap().doc_content(&id).unwrap().is_none());
        assert!(!device.origins(&id).contains(&VersionOrigin::BeforeSync));
    }
}

/// Ce que lit du journal un appareil resté sur une version qui ne connaît que le format 1.
fn read_as_older(root: &Path, vault: &Vault) -> inkoi_sync::JournalRead {
    let reader = format!("{:032x}", 99);
    Journal::new(root, vault, &reader)
        .reading_up_to(1)
        .read_remote(&mut Cursors::default())
        .unwrap()
}

#[test]
fn updates_of_a_schema_2_document_stop_a_reader_of_the_first_format() {
    let (folder, a, b, id) = shared_document();
    let root = folder.path();
    // Schéma 1 : tout le journal se lit avec le premier format.
    let before = read_as_older(root, &a.vault);
    assert_eq!((before.newer, before.docs.len()), (0, 1));
    assert_eq!(before.docs[0].doc_id, id);

    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    settle(root, &[&a, &b]);
    // B, lui aussi au schéma 2, écrit à son tour : format 2 également.
    b.edit(
        &id,
        doc(&[text("Départ"), image(), text("Escale"), text("Retour"), text("Bilan")]),
    );
    settle(root, &[&a, &b]);

    // La version d'avant s'arrête devant les deux journaux : ce qu'elle lit ne porte pas l'image.
    let older = read_as_older(root, &a.vault);
    assert_eq!(older.newer, 2);
    let seen = ydoc::to_json(&older.docs[0].update).unwrap();
    assert!(!cites(&seen), "{seen}");
    assert_eq!(seen["content"].as_array().unwrap().len(), 3);
    // Un autre document, sans image, reste lisible par elle.
    let plain = a.create(PageKind::Document, doc(&[text("Liste")]));
    a.edit(&plain, doc(&[text("Liste"), text("Pain")]));
    settle(root, &[&a, &b]);
    let older = read_as_older(root, &a.vault);
    assert_eq!(older.newer, 2);
    assert!(older.docs.iter().any(|d| d.doc_id == plain));
}

/// Une version d'avant garde son schéma pour un document qu'elle tient en Yjs, et republie la page
/// au schéma 1. L'appareil à jour garde le sien et ne répond pas : l'échange s'arrête là.
#[test]
fn a_device_left_on_an_older_version_does_not_start_an_endless_exchange() {
    let (folder, a, b, id) = shared_document();
    let root = folder.path();
    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    rename(&a, &id, "Carnet de bord illustré");
    settle(root, &[&a, &b]);

    // Version de page publiée par un troisième appareil, resté en arrière : schéma 1, contenu
    // d'avant l'image (son journal s'est arrêté devant le format 2).
    let name = format!("{}.enc", a.vault.file_name("page", &id));
    let published: PageRecord = open_json(
        &a.vault,
        "page",
        &std::fs::read(root.join("devices").join(&a.id).join("pages").join(&name)).unwrap(),
    )
    .unwrap();
    assert_eq!(published.page.as_ref().unwrap().schema, ATTACHMENT_IMAGE_SCHEMA);
    let older = format!("{:032x}", 3);
    let mut vv = published.vv.clone();
    vv.insert(older.clone(), 1);
    let stale = Page {
        schema: 1,
        content: doc(&[text("Départ"), text("Escale"), text("Retour")]),
        ..published.page.clone().unwrap()
    };
    let record = PageRecord {
        device: older.clone(),
        vv,
        page: Some(stale),
        ..published
    };
    let dir = root.join("devices").join(&older).join("pages");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join(&name), seal_json(&a.vault, "page", &record).unwrap()).unwrap();

    for _ in 0..3 {
        for device in [&a, &b] {
            let report = device.sync(root);
            assert_eq!(report.sent, 0, "aucune réponse à la version de l'ancien appareil");
            assert!(report.conflicts.is_empty());
            let page = device.page(&id);
            assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
            assert!(cites(&page.content) && cites(&device.yjs(&id)));
        }
    }
    assert!(a.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
}

/// Appareil resté sur une version d'avant, joué par ce qu'il peut lire et écrire dans le coffre :
/// il lit le journal jusqu'au format 1, et y écrit au format 1.
struct OlderDevice {
    id: String,
    cursors: Cursors,
    /// État Yjs du document tel que cet appareil l'a reçu.
    state: Vec<u8>,
}

impl OlderDevice {
    fn new(n: u64) -> Self {
        Self {
            id: format!("{n:032x}"),
            cursors: Cursors::default(),
            state: ydoc::empty_update(),
        }
    }

    /// Un passage : lit ce qu'il sait lire du document `id` ; renvoie le nombre de journaux
    /// devant lesquels il s'arrête.
    fn pull(&mut self, root: &Path, vault: &Vault, id: &str) -> usize {
        let read = Journal::new(root, vault, &self.id)
            .reading_up_to(1)
            .read_remote(&mut self.cursors)
            .unwrap();
        for received in read.docs.iter().filter(|d| d.doc_id == id) {
            self.state = ydoc::apply(&self.state, &[&received.update]).unwrap();
        }
        read.newer
    }

    fn content(&self) -> Value {
        ydoc::to_json(&self.state).unwrap()
    }

    /// Ce que lit du document un ancien appareil qui rejoint le coffre à l'instant.
    fn fresh(root: &Path, vault: &Vault, id: &str) -> Value {
        let mut device = Self::new(98);
        device.pull(root, vault, id);
        device.content()
    }

    /// Ce que fait son éditeur : un paragraphe de plus, publié au format 1.
    fn type_paragraph(&mut self, root: &Path, vault: &Vault, id: &str, value: &str) {
        let before = self.content();
        let mut content = before.clone();
        content["content"].as_array_mut().unwrap().push(text(value));
        let (update, state) = ydoc::replace_update(&[&self.state], &content, Some(&before), 3)
            .unwrap()
            .unwrap();
        self.state = state;
        Journal::new(root, vault, &self.id).append(id, &update, 1).unwrap();
    }
}

/// Fichiers du journal du document `id` écrits par `device` : (mises à jour, instantanés).
fn journal_files(root: &Path, vault: &Vault, device: &str, id: &str) -> (usize, usize) {
    let dir = root
        .join("devices")
        .join(device)
        .join("docs")
        .join(vault.file_name("doc", id));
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

/// Trois appareils : A et C à jour, B resté sur une version d'avant. A ajoute l'image ; C la
/// fusionne, réécrit le bloc image hors de l'éditeur (son propre journal porte alors l'image),
/// écrit beaucoup, et son journal est compacté par la synchronisation. Rien de ce que B peut lire
/// ne porte l'image, ni les mises à jour ni l'instantané de C, et ce que B écrit au format 1
/// fusionne chez A et C sans conflit ni copie.
#[test]
fn two_up_to_date_devices_never_hand_the_image_to_an_older_one() {
    let (folder, a, c, id) = shared_document();
    let root = folder.path();
    let vault = &a.vault;
    let mut b = OlderDevice::new(3);
    assert_eq!(b.pull(root, vault, &id), 0);
    assert_eq!(b.content(), a.page(&id).content, "B part du même document, au schéma 1");

    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    settle(root, &[&a, &c]);
    assert_eq!(c.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
    assert!(cites(&c.yjs(&id)), "C a fusionné l'image de A");

    // C change la légende hors de l'éditeur : le bloc image est remplacé dans son état Yjs, et
    // la mise à jour de C porte à son tour un nœud image avec sa pièce jointe.
    let mut captioned = image();
    captioned["attrs"]["caption"] = json!("Le port, au matin");
    let mut blocks = vec![text("Départ"), captioned, text("Escale"), text("Retour")];
    std::thread::sleep(std::time::Duration::from_millis(5));
    c.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(doc(&blocks)),
                ..Default::default()
            },
        )
        .unwrap();
    c.sync(root);
    // Puis C écrit assez pour que son journal soit compacté par les passages eux-mêmes.
    for round in 0..70 {
        blocks.push(text(&format!("Note {round}")));
        c.edit(&id, doc(&blocks));
        c.sync(root);
    }
    let (_, snapshots) = journal_files(root, vault, &c.id, &id);
    assert!(snapshots >= 1, "le journal de C a été compacté");
    settle(root, &[&a, &c]);
    assert!(a.page(&id).content.to_string().contains("Le port, au matin"));

    // B s'arrête devant le journal de A et devant celui de C, instantané compris.
    assert_eq!(b.pull(root, vault, &id), 2);
    assert!(!cites(&b.content()), "{}", b.content());
    assert_eq!(
        b.content()["content"].as_array().unwrap().len(),
        3,
        "copie figée d'avant l'image"
    );
    // Un autre appareil ancien, qui rejoint le coffre maintenant, ne lit pas l'image non plus.
    let mut late = OlderDevice::new(4);
    assert_eq!(late.pull(root, vault, &id), 2);
    assert!(!cites(&late.content()));

    // B continue d'écrire sur sa copie : ses fichiers au format 1 se lisent partout.
    b.type_paragraph(root, vault, &id, "Écrit depuis l'ancienne version");
    let reports = settle(root, &[&a, &c]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty() && r.sent == 0));
    for device in [&a, &c] {
        let page = device.page(&id);
        assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
        assert!(cites(&page.content) && cites(&device.yjs(&id)));
        assert!(page.content.to_string().contains("Écrit depuis l'ancienne version"));
        assert!(page.content.to_string().contains("Note 69"));
        assert!(device.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
        assert!(!device.origins(&id).contains(&VersionOrigin::BeforeSync));
    }
    assert_eq!(a.page(&id).content, c.page(&id).content);

    // Ce que A écrit ensuite reste hors de portée de B.
    let mut next = a.page(&id).content;
    next["content"].as_array_mut().unwrap().push(text("Suite de A"));
    a.edit(&id, next);
    settle(root, &[&a, &c]);
    assert_eq!(b.pull(root, vault, &id), 2);
    assert!(!cites(&b.content()));
}

fn database() -> Value {
    json!({
        "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
        "rows": [{ "id": "r1", "cells": { "title": "Un" } }, { "id": "r2", "cells": { "title": "Deux" } }],
        "views": [{ "id": "v", "type": "table", "name": "Tout" }],
    })
}

fn rename(device: &Device, id: &str, title: &str) {
    std::thread::sleep(std::time::Duration::from_millis(5));
    device
        .store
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

/// Écrit le contenu d'une page hors de l'éditeur (JSON seul).
fn write(device: &Device, id: &str, content: Value) {
    std::thread::sleep(std::time::Duration::from_millis(5));
    device
        .store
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

fn row_cites(device: &Device, id: &str, row: usize) -> bool {
    cites(&device.page(id).content["rows"][row]["content"])
}

/// Relecture de la PR, point 1 : une version concurrente, écrite au schéma 1 par un appareil
/// qui n'a pas encore reçu l'image, gagne à l'horloge. La base ne redescend pas : la fiche garde
/// son image (une ligne reçue sans `content` garde le sien), donc son schéma aussi.
#[test]
fn a_winning_version_written_at_schema_1_never_lowers_a_database() {
    for b_first in [false, true] {
        for change in ["titre", "cellule"] {
            let (folder, a, b) = setup();
            let root = folder.path();
            let id = a.create(PageKind::Database, database());
            settle(root, &[&a, &b]);

            std::thread::sleep(std::time::Duration::from_millis(5));
            a.store
                .lock()
                .unwrap()
                .set_row_content(&id, "r2", Some(doc(&[image()])))
                .unwrap();
            assert_eq!(a.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
            // B, pas encore au courant, modifie la base plus tard à l'horloge.
            if change == "titre" {
                rename(&b, &id, "Renommée par B");
            } else {
                let mut content = b.page(&id).content;
                content["rows"][0]["cells"]["title"] = json!("Premier");
                write(&b, &id, content);
            }
            let order: [&Device; 3] = if b_first { [&b, &a, &b] } else { [&a, &b, &a] };
            for device in order {
                device.sync(root);
                let page = a.page(&id);
                assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA, "{change}, B d'abord : {b_first}");
                assert!(row_cites(&a, &id, 1), "la fiche de r2 garde son image");
            }
            // Les deux appareils s'accordent sur le schéma 2, sans échange sans fin.
            settle(root, &[&a, &b]);
            for device in [&a, &b] {
                assert_eq!(
                    device.page(&id).schema,
                    ATTACHMENT_IMAGE_SCHEMA,
                    "{change}, B d'abord : {b_first}"
                );
            }
            assert_eq!(a.page(&id).title, b.page(&id).title);
        }
    }
}

/// Même question pour un document que personne ne tient en Yjs : son contenu est remplacé d'un
/// bloc par la version gagnante, et son schéma ne redescend pas pour autant.
#[test]
fn a_winning_version_written_at_schema_1_never_lowers_a_document_nobody_opened() {
    for b_first in [false, true] {
        let (folder, a, b) = setup();
        let root = folder.path();
        let id = a.create(PageKind::Document, doc(&[text("Départ")]));
        settle(root, &[&a, &b]);
        write(&a, &id, doc(&[text("Départ"), image()]));
        rename(&b, &id, "Renommé par B");
        let order: [&Device; 3] = if b_first { [&b, &a, &b] } else { [&a, &b, &a] };
        for device in order {
            device.sync(root);
            assert_eq!(a.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA, "B d'abord : {b_first}");
        }
        settle(root, &[&a, &b]);
        for device in [&a, &b] {
            assert_eq!(
                device.page(&id).schema,
                ATTACHMENT_IMAGE_SCHEMA,
                "B d'abord : {b_first}"
            );
            assert_eq!(device.page(&id).title, "Renommé par B");
            // L'image n'est perdue nulle part : dans la page, ou dans sa copie « version en conflit ».
            let ids: Vec<String> = {
                let store = device.store.lock().unwrap();
                store.list_pages().unwrap().into_iter().map(|p| p.id).collect()
            };
            let kept = ids.iter().any(|page| cites(&device.page(page).content));
            assert!(kept, "B d'abord : {b_first}");
        }
    }
}

/// Relecture de la PR, point 2 : l'état Yjs d'une page partie à la corbeille reste en base avec
/// ses modifications à publier. Il n'est pas publié tant que sa page est absente (son format se
/// lit sur elle) ; revenue de la corbeille, il part au format 2.
#[test]
fn the_yjs_state_of_a_trashed_page_is_not_published_until_the_page_is_back() {
    let (folder, a, b, id) = shared_document();
    let root = folder.path();
    let mut older = OlderDevice::new(3);
    assert_eq!(older.pull(root, &a.vault, &id), 0);

    a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
    a.store.lock().unwrap().trash_page(&id).unwrap();
    let report = a.sync(root);
    assert_eq!(report.docs_sent, 0, "rien du document n'est publié sans sa page");
    b.sync(root);
    // Un lecteur du premier format ne lit aucune mise à jour qui cite le fichier.
    assert_eq!(older.pull(root, &a.vault, &id), 0);
    assert!(!cites(&older.content()), "{}", older.content());
    assert!(!cites(&OlderDevice::fresh(root, &a.vault, &id)));

    // Revenue de la corbeille : la modification part enfin, au format 2.
    a.store.lock().unwrap().trash_restore(&id, None).unwrap();
    assert_eq!(a.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
    settle(root, &[&a, &b]);
    assert!(cites(&b.page(&id).content), "B, à jour, reçoit l'image");
    assert_eq!(
        older.pull(root, &a.vault, &id),
        1,
        "le lecteur du premier format s'arrête"
    );
    assert!(!cites(&older.content()));
    assert!(!cites(&OlderDevice::fresh(root, &a.vault, &id)));
}

fn conflict_copies(device: &Device) -> Vec<String> {
    device
        .titles()
        .into_iter()
        .filter(|t| t.ends_with(CONFLICT_SUFFIX))
        .collect()
}

/// Relecture de la PR, point 3 : la première image d'un document tenu en Yjs n'est pas une
/// modification de la page. Elle ne publie pas de version, donc ne défait pas un renommage fait
/// ailleurs au même moment, même plus tôt à l'horloge.
#[test]
fn the_first_image_of_a_document_does_not_undo_a_rename_made_elsewhere() {
    for a_first in [true, false] {
        let (folder, a, c, id) = shared_document();
        let root = folder.path();
        // C renomme ; A, pas encore au courant, ajoute sa première image plus tard à l'horloge.
        rename(&c, &id, "Carnet renommé par C");
        a.edit(&id, doc(&[text("Départ"), image(), text("Escale"), text("Retour")]));
        let order: [&Device; 2] = if a_first { [&a, &c] } else { [&c, &a] };
        let mut reports = vec![order[0].sync(root), order[1].sync(root)];
        reports.extend(settle(root, &[&a, &c]));
        assert!(reports.iter().all(|r| r.conflicts.is_empty()), "A d'abord : {a_first}");
        for device in [&a, &c] {
            let page = device.page(&id);
            assert_eq!(page.title, "Carnet renommé par C", "A d'abord : {a_first}");
            assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
            assert!(cites(&page.content) && cites(&device.yjs(&id)));
            assert!(conflict_copies(device).is_empty());
        }
    }
}

/// Variante pour une base, qui ne fusionne pas par le journal : une image ajoutée puis retirée
/// d'une fiche laisse la base au schéma 2 avec le même contenu. Face à un renommage concurrent,
/// cela ne fait pas de copie « version en conflit » au contenu identique, et le schéma se fusionne
/// au plus grand.
#[test]
fn a_schema_only_difference_makes_no_conflict_copy() {
    for (rename_last, a_first) in [(true, true), (true, false), (false, true), (false, false)] {
        let (folder, a, c) = setup();
        let root = folder.path();
        let id = a.create(PageKind::Database, database());
        settle(root, &[&a, &c]);
        let fiche = |device: &Device, content: Option<Value>| {
            std::thread::sleep(std::time::Duration::from_millis(5));
            device
                .store
                .lock()
                .unwrap()
                .set_row_content(&id, "r2", content)
                .unwrap();
        };
        if !rename_last {
            rename(&c, &id, "Renommée par C");
        }
        fiche(&a, Some(doc(&[image()])));
        fiche(&a, None);
        if rename_last {
            rename(&c, &id, "Renommée par C");
        }
        let case = format!("renommage en dernier : {rename_last}, A d'abord : {a_first}");
        let order: [&Device; 2] = if a_first { [&a, &c] } else { [&c, &a] };
        order[0].sync(root);
        order[1].sync(root);
        settle(root, &[&a, &c]);
        for device in [&a, &c] {
            assert!(conflict_copies(device).is_empty(), "{case} : {:?}", device.titles());
            assert_eq!(device.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA, "{case}");
        }
        assert_eq!(a.page(&id).title, c.page(&id).title, "{case}");
        // La modification la plus récente l'emporte, comme pour toute base : un renommage fait
        // après garde son titre ; fait avant, il cède à la base modifiée ensuite (limite connue).
        let expected = if rename_last {
            "Renommée par C"
        } else {
            "Carnet de bord"
        };
        assert_eq!(a.page(&id).title, expected, "{case}");
    }
}

/// La fusion du schéma au plus grand ne vaut que pour un document ou une base. Un carnet change
/// de forme entre ses schémas 1 et 2 : une version au schéma 1 qui gagne est convertie, jamais
/// étiquetée 2 avec son contenu d'avant.
#[test]
fn a_notebook_version_at_schema_1_is_converted_not_relabelled() {
    let (folder, a, _b) = setup();
    let root = folder.path();
    let stroke = |id: &str| json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] });
    let now = chrono::Utc::now();
    let notebook = |schema: u16, content: Value, minutes: i64| Page {
        id: "carnet".into(),
        parent_id: None,
        title: "Croquis".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content,
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now + chrono::Duration::minutes(minutes),
    };
    // Deux versions concurrentes écrites par deux autres appareils : la plus récente au schéma 1
    // (tracés à la racine), l'autre au schéma 2 (pages).
    let versions = [
        (
            5u64,
            notebook(
                1,
                json!({ "paper": "dotted", "strokes": [stroke("s1"), stroke("s2")] }),
                2,
            ),
        ),
        (
            6u64,
            notebook(
                2,
                json!({ "paper": "dotted", "pages": [{ "id": "p1", "strokes": [stroke("s9")] }] }),
                1,
            ),
        ),
    ];
    for (n, page) in versions {
        let device = format!("{n:032x}");
        let record = PageRecord {
            format: 1,
            id: page.id.clone(),
            device: device.clone(),
            vv: [(device.clone(), 1)].into(),
            page: Some(page),
            meta: None,
            yjs: false,
            space: None,
        };
        let dir = root.join("devices").join(&device).join("pages");
        std::fs::create_dir_all(&dir).unwrap();
        let name = format!("{}.enc", a.vault.file_name("page", "carnet"));
        std::fs::write(dir.join(name), seal_json(&a.vault, "page", &record).unwrap()).unwrap();
    }
    a.sync(root);
    let page = a.page("carnet");
    assert_eq!(page.schema, 2);
    let pages = page.content["pages"].as_array().expect("carnet de pages");
    assert_eq!(pages.len(), 1);
    assert_eq!(
        pages[0]["strokes"].as_array().unwrap().len(),
        2,
        "tracés de la version gagnante"
    );
    assert!(page.content.get("strokes").is_none(), "{}", page.content);
    // L'autre version, au contenu différent, devient une copie.
    assert_eq!(conflict_copies(&a).len(), 1);
}

/// Seconde relecture de la PR 495 : un carnet tenu en Yjs ici garde son contenu, donc son schéma.
/// Une version retenue d'un schéma que cette version ne connaît pas (appareil plus à jour) ne le
/// lui donne pas : le contenu d'ici serait étiqueté d'un schéma dont il n'a pas la forme, et le
/// carnet deviendrait illisible à l'écriture. Entre les schémas 2 et 3, que cette version range
/// tous deux, le plus grand est gardé (ADR 0022 §4, `sized_page_schema.rs`).
#[test]
fn a_notebook_held_in_yjs_keeps_its_schema_whatever_the_winning_version_says() {
    let (folder, a, _b) = setup();
    let root = folder.path();
    let stroke = |id: &str| json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] });
    let pages = json!({ "paper": "dotted", "pages": [{ "id": "p1", "strokes": [stroke("s1")] }] });
    let id = a.create(PageKind::Notebook, pages.clone());
    // Publié, puis amorcé : le carnet est tenu en Yjs.
    settle(root, &[&a]);
    assert!(a.store.lock().unwrap().doc_state_ids().unwrap().contains(&id));
    let local = a.page(&id);
    assert_eq!(local.schema, inkoi_core::notebook_pages::NOTEBOOK_SCHEMA);

    // Version concurrente d'un appareil plus à jour, plus récente : schéma et forme inconnus ici.
    let newer = inkoi_core::content::current_schema(&PageKind::Notebook).unwrap() + 1;
    let device = format!("{:032x}", 7);
    let record = PageRecord {
        format: 1,
        id: id.clone(),
        device: device.clone(),
        vv: [(device.clone(), 1)].into(),
        page: Some(Page {
            title: "Carnet de bord, repris".into(),
            content: json!({ "paper": "dotted", "sheets": { "p1": { "ink": [stroke("s9")] } } }),
            schema: newer,
            updated_at: local.updated_at + chrono::Duration::minutes(5),
            ..local.clone()
        }),
        meta: None,
        yjs: true,
        space: None,
    };
    let dir = root.join("devices").join(&device).join("pages");
    std::fs::create_dir_all(&dir).unwrap();
    let name = format!("{}.enc", a.vault.file_name("page", &id));
    std::fs::write(dir.join(name), seal_json(&a.vault, "page", &record).unwrap()).unwrap();

    a.sync(root);
    let kept = a.page(&id);
    // Les métadonnées de la version retenue, le contenu et le schéma d'ici.
    assert_eq!(kept.title, "Carnet de bord, repris");
    assert_eq!(kept.content, local.content);
    assert_eq!(kept.schema, local.schema, "le schéma suit le contenu gardé");
    // Le carnet s'écrit toujours.
    let more = json!({ "paper": "dotted", "pages": [{ "id": "p1", "strokes": [stroke("s1"), stroke("s2")] }] });
    write(&a, &id, more);
    assert_eq!(
        a.page(&id).content["pages"][0]["strokes"].as_array().map(Vec::len),
        Some(2)
    );
}

/// De l'éditeur au coffre (lot M1.3) : la mise à jour Yjs que `y-tiptap` écrit pour une image
/// ajoutée à la main (suite partagée `ydoc_cases.json`, lue aussi par l'éditeur) est publiée au
/// format 2 dès le premier passage. Un appareil resté sur une version d'avant ne la lit pas.
#[test]
fn the_first_image_added_in_the_editor_goes_out_in_journal_format_2() {
    let fixture: Value = serde_json::from_str(
        &std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../inkoi-core/tests/fixtures/ydoc_cases.json"
        ))
        .unwrap(),
    )
    .unwrap();
    let case = fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["name"] == "image en pièce jointe")
        .expect("cas de l'image en pièce jointe");
    let content = case["content"].clone();
    let update = ydoc::from_base64(case["yjs"].as_str().unwrap()).unwrap();

    let (folder, a, b) = setup();
    let root = folder.path();
    // Page vide ouverte dans l'éditeur, synchronisée, puis l'image y est ajoutée.
    let id = a.create(PageKind::Document, Value::Null);
    a.store.lock().unwrap().doc_state(&id).unwrap();
    settle(root, &[&a, &b]);
    let mut older = OlderDevice::new(3);
    assert_eq!(older.pull(root, &a.vault, &id), 0);

    a.store.lock().unwrap().save_doc(&id, &update, content.clone()).unwrap();
    assert_eq!(a.page(&id).schema, ATTACHMENT_IMAGE_SCHEMA);
    let report = a.sync(root);
    assert_eq!(
        (report.sent, report.docs_sent),
        (0, 1),
        "le journal seul, pas de version de page"
    );
    settle(root, &[&a, &b]);
    // L'autre appareil à jour reçoit l'image et passe au schéma 2 de lui-même.
    let received = b.page(&id);
    assert_eq!(received.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(ydoc::normalize(&received.content), ydoc::normalize(&content));
    // L'ancien s'arrête devant le fichier : il n'a rien lu qui cite la pièce jointe.
    assert_eq!(older.pull(root, &a.vault, &id), 1);
    let attachment = content["content"][0]["attrs"]["attachment"].as_str().unwrap();
    assert!(!older.content().to_string().contains(attachment), "{}", older.content());
}

/// « Alléger les pages » (ADR 0020 §4, lot M1.5) est une modification ordinaire : la page
/// allégée sur un appareil arrive sur l'autre par le journal du document, au format 2, et la
/// base par sa ligne de page. L'autre appareil garde sa version d'avant, images incorporées
/// comprises, même quand la page ne rétrécit presque pas (une petite image dans un long texte).
#[test]
fn a_lightened_page_reaches_the_other_device_which_keeps_its_previous_version() {
    const SVG: &str = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnLz4=";
    let (folder, a, b, id) = shared_document();
    let root = folder.path();
    // Comme dans l'application : les versions automatiques sont actives sur l'appareil qui reçoit.
    b.store.lock().unwrap().set_auto_versions(true);
    let embedded = json!({ "type": "image", "attrs": { "src": SVG, "alt": "Plan", "caption": "Le plan" } });
    let long = "Une escale racontée longuement. ".repeat(120);
    a.edit(
        &id,
        doc(&[text(&long), embedded.clone(), text("Escale"), text("Retour")]),
    );
    // Une base aussi, l'image dans le contenu d'une de ses lignes.
    let base = a.create(
        PageKind::Database,
        json!({
            "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
            "rows": [{ "id": "r1", "cells": { "t": "Escale" }, "content": doc(&[text(&long), embedded]) }],
            "views": [],
            "activeViewId": "v",
        }),
    );
    settle(root, &[&a, &b]);
    assert_eq!((a.page(&id).schema, b.page(&id).schema), (1, 1));
    assert!(b.page(&id).content.to_string().contains(SVG));
    assert!(b.page(&base).content.to_string().contains(SVG));
    assert!(b.origins(&id).is_empty() && b.origins(&base).is_empty());

    let files = TempDir::new().unwrap();
    for page in [&id, &base] {
        let done = a.store.lock().unwrap().lighten_page(page, files.path()).unwrap();
        assert_eq!(done.images, 1, "{done:?}");
    }
    // Les deux pages portaient la même image : un seul fichier.
    assert_eq!(std::fs::read_dir(files.path()).unwrap().count(), 1);
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    for device in [&a, &b] {
        let page = device.page(&id);
        assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
        let image = &page.content["content"][1]["attrs"];
        assert!(
            image["attachment"].as_str().is_some_and(|file| file.ends_with(".svg")),
            "{image}"
        );
        assert!(image.get("src").is_none(), "{image}");
        assert_eq!(image["caption"], "Le plan");
        assert!(!page.content.to_string().contains("data:"));
        assert_eq!(device.yjs(&id)["content"][1]["attrs"], *image);
        // La base : la même pièce jointe, citée par le contenu de sa ligne.
        let sheet = device.page(&base);
        assert_eq!(sheet.schema, ATTACHMENT_IMAGE_SCHEMA);
        let cited = &sheet.content["rows"][0]["content"]["content"][1]["attrs"];
        assert_eq!(cited["attachment"], image["attachment"]);
        assert_eq!(cited["caption"], "Le plan");
        assert!(!sheet.content.to_string().contains("data:"));
        assert!(device.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
    }
    // L'appareil qui reçoit garde une version d'avant de chaque page, avec l'image dans le contenu.
    let store = b.store.lock().unwrap();
    for page in [&id, &base] {
        let versions = store.list_versions(page).unwrap();
        let before: Vec<_> = versions
            .iter()
            .filter(|v| v.origin == VersionOrigin::BeforeSync)
            .collect();
        assert_eq!(before.len(), 1, "une version « avant synchronisation » : {versions:?}");
        let kept = store.get_version(&before[0].id).unwrap().page.content.to_string();
        assert!(kept.contains(SVG), "la version d'avant garde l'image");
    }
}

/// Document partagé par les deux appareils, deux images incorporées et des paragraphes autour.
fn shared_with_two_images() -> (TempDir, Device, Device, String) {
    const SVG: &str = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnLz4=";
    const DOT: &str = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnPjxjaXJjbGUgcj0nMScvPjwvc3ZnPg==";
    let embedded =
        |src: &str, alt: &str| json!({ "type": "image", "attrs": { "src": src, "alt": alt, "caption": alt } });
    let (folder, a, b, id) = shared_document();
    a.edit(
        &id,
        doc(&[
            text("Un"),
            embedded(SVG, "A"),
            text("Deux"),
            text("Trois"),
            embedded(DOT, "B"),
            text("Quatre"),
        ]),
    );
    settle(folder.path(), &[&a, &b]);
    assert_eq!(a.page(&id).content, b.page(&id).content);
    (folder, a, b, id)
}

/// Un mot par bloc : texte d'un paragraphe, ou `image <alt> jointe | incorporée`.
fn outline(content: &Value) -> Vec<String> {
    let blocks = content["content"].as_array().into_iter().flatten();
    blocks
        .map(|block| match block["type"].as_str() {
            Some("image") => format!(
                "image {} {}",
                block["attrs"]["alt"].as_str().unwrap_or("?"),
                match (
                    block["attrs"]["attachment"].is_string(),
                    block["attrs"]["src"].is_string()
                ) {
                    (true, false) => "jointe",
                    (false, true) => "incorporée",
                    _ => "?",
                }
            ),
            _ => block["content"][0]["text"].as_str().unwrap_or("").to_owned(),
        })
        .collect()
}

/// Ce que fait l'éditeur quand on tape : du texte ajouté à la fin du paragraphe de rang `index`,
/// dans son texte Yjs (aucun bloc remplacé), enregistré avec le JSON qui en résulte.
fn type_at_end(device: &Device, id: &str, index: u32, suffix: &str) {
    use yrs::updates::decoder::Decode;
    use yrs::{GetString, ReadTxn, Text, Transact, XmlFragment};
    let store = device.store.lock().unwrap();
    let state = store.doc_state(id).unwrap().state;
    let doc = yrs::Doc::with_options(yrs::Options {
        client_id: yrs::block::ClientID::new(device.client),
        offset_kind: yrs::OffsetKind::Utf16,
        ..yrs::Options::default()
    });
    doc.transact_mut()
        .apply_update(yrs::Update::decode_v1(&state).unwrap())
        .unwrap();
    let fragment = doc.get_or_insert_xml_fragment(ydoc::FRAGMENT);
    let update = {
        let mut txn = doc.transact_mut();
        let Some(yrs::XmlOut::Element(paragraph)) = fragment.get(&txn, index) else {
            panic!("pas de paragraphe au rang {index}");
        };
        let Some(yrs::XmlOut::Text(text)) = paragraph.get(&txn, 0) else {
            panic!("paragraphe sans texte");
        };
        let len = text.get_string(&txn).encode_utf16().count() as u32;
        text.insert(&mut txn, len, suffix);
        txn.encode_update_v1()
    };
    let full = doc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
    store.save_doc(id, &update, ydoc::to_json(&full).unwrap()).unwrap();
}

/// Deux appareils allègent la même page avant d'avoir échangé (l'avis de page lourde invite à
/// cliquer sur chacun) : après la synchronisation, la page est celle d'un seul allègement, sans
/// bloc en double, dans le JSON comme dans l'état Yjs.
#[test]
fn two_devices_lightening_the_same_page_end_with_one_copy_of_each_block() {
    let (folder, a, b, id) = shared_with_two_images();
    let (files_a, files_b) = (TempDir::new().unwrap(), TempDir::new().unwrap());
    for (device, files) in [(&a, &files_a), (&b, &files_b)] {
        let done = device.store.lock().unwrap().lighten_page(&id, files.path()).unwrap();
        assert_eq!(done.images, 2, "{done:?}");
    }
    let reports = settle(folder.path(), &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    let expected = ["Un", "image A jointe", "Deux", "Trois", "image B jointe", "Quatre"];
    for device in [&a, &b] {
        assert_eq!(outline(&device.page(&id).content), expected);
        assert_eq!(device.yjs(&id), device.page(&id).content);
        assert!(device.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
    }
    assert_eq!(a.page(&id).content, b.page(&id).content);
}

/// Un appareil allège la page ; l'autre, pas encore synchronisé, a tapé dans un paragraphe situé
/// entre les deux images et dans un autre après la dernière : les deux saisies sont gardées.
#[test]
fn typing_on_another_device_between_two_images_survives_the_lightening() {
    let (folder, a, b, id) = shared_with_two_images();
    let files = TempDir::new().unwrap();
    assert_eq!(
        a.store.lock().unwrap().lighten_page(&id, files.path()).unwrap().images,
        2
    );
    type_at_end(&b, &id, 2, ", complété sur B");
    type_at_end(&b, &id, 5, ", complété sur B");
    let reports = settle(folder.path(), &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()));
    let expected = [
        "Un",
        "image A jointe",
        "Deux, complété sur B",
        "Trois",
        "image B jointe",
        "Quatre, complété sur B",
    ];
    for device in [&a, &b] {
        assert_eq!(outline(&device.page(&id).content), expected);
        assert_eq!(device.yjs(&id), device.page(&id).content);
    }
}

/// Un appareil n'a jamais ouvert le document, l'autre vient de l'ouvrir (son état Yjs n'est pas
/// encore parti), et les deux l'allègent : le premier part de l'état que le document aurait eu à
/// sa première ouverture, le même que celui du second. Même contenu partout, sans conflit
/// annoncé ni copie.
#[test]
fn a_device_that_never_opened_the_document_and_one_that_did_lighten_it_without_conflict() {
    const SVG: &str = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnLz4=";
    let (folder, a, b) = setup();
    let root = folder.path();
    let embedded = json!({ "type": "image", "attrs": { "src": SVG, "alt": "A", "caption": "A" } });
    let id = a.create(PageKind::Document, doc(&[text("Un"), embedded, text("Deux")]));
    settle(root, &[&a, &b]);
    // B ouvre le document (amorce), sans rien taper ; A ne l'ouvre pas.
    b.store.lock().unwrap().doc_state(&id).unwrap();
    assert_eq!(a.store.lock().unwrap().doc_awaiting(&id).unwrap(), None);
    let (files_a, files_b) = (TempDir::new().unwrap(), TempDir::new().unwrap());
    for (device, files) in [(&a, &files_a), (&b, &files_b)] {
        let done = device.store.lock().unwrap().lighten_page(&id, files.path()).unwrap();
        assert_eq!(done.images, 1, "{done:?}");
    }
    let reports = settle(root, &[&a, &b]);
    assert!(reports.iter().all(|r| r.conflicts.is_empty()), "conflit annoncé");
    for device in [&a, &b] {
        assert_eq!(outline(&device.page(&id).content), ["Un", "image A jointe", "Deux"]);
        assert_eq!(device.yjs(&id), device.page(&id).content);
        assert!(device.titles().iter().all(|t| !t.ends_with(CONFLICT_SUFFIX)));
    }
}
