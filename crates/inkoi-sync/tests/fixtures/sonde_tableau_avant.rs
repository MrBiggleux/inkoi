//! Sonde du lot W1.1 de l'ADR 0023, gardée pour mémoire : ce que fait **le code d'avant le
//! tableau blanc** (commit `e87132f`, version 0.2.0-beta.11) devant une page `whiteboard`. Elle a
//! été exécutée sur ce commit et n'est pas compilée ici : le code d'après connaît le type, range
//! ses régions et écrit lui-même le format 4, ce que cette sonde fait à la main.
//!
//! ```text
//! git worktree add /tmp/avant e87132f && cd /tmp/avant && git submodule update --init
//! cp <dépôt>/crates/inkoi-sync/tests/fixtures/sonde_tableau_avant.rs crates/inkoi-sync/tests/
//! cargo test -p inkoi-sync --test sonde_tableau_avant -- --nocapture
//! ```
//!
//! L'appareil observé tourne sur le code d'avant. Un appareil « à jour » y est joué par ce qu'il
//! écrit dans le coffre : une version de page de type `whiteboard`, des fichiers de journal au
//! format 4 (trame écrite ici d'après `docs/SYNC-FORMAT.md` § 5), une version nommée dont le
//! manifeste porte un rangement que le code d'avant ne connaît pas.

use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use flate2::write::DeflateEncoder;
use flate2::Compression;
use inkoi_core::versions::VersionOrigin;
use inkoi_core::{CoreError, NewPage, Page, PageKind, PagePatch, SqliteStore};
use inkoi_sync::record::{open_json, seal_json, PageRecord};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;
use yrs::{Doc, Map, MapPrelim, ReadTxn, StateVector, Text, Transact};

const BOARD: &str = "6f1d2c3b-0000-4000-8000-00000000b0a2";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
}

impl Device {
    fn new(n: u8, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:0>32}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
        }
    }

    fn try_sync(&self, root: &Path) -> inkoi_sync::Result<SyncReport> {
        sync(
            &self.store,
            &SyncOptions {
                root,
                vault: &self.vault,
                device: &self.id,
                device_name: "Appareil de test",
                attachments: None,
            },
        )
    }

    fn sync(&self, root: &Path) -> SyncReport {
        self.try_sync(root).unwrap()
    }

    fn page(&self, id: &str) -> Page {
        self.store.lock().unwrap().get_page(id).unwrap()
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

    fn states(&self) -> Vec<String> {
        let mut ids: Vec<String> = self.store.lock().unwrap().doc_state_ids().unwrap().into_iter().collect();
        ids.sort();
        ids
    }
}

fn vault_and_device() -> (TempDir, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let b = Device::new(2, folder.path(), &key);
    (folder, b)
}

/// Un tableau tel que l'ADR 0023 § 3 le décrit : deux régions, un cadre et un connecteur.
fn board_content() -> Value {
    json!({
        "schema": 1,
        "background": "dots",
        "items": [
            { "id": "s1", "type": "stroke", "z": "a0", "tool": "pen", "color": "currentColor", "size": 3,
              "points": [{ "x": 120, "y": 80, "p": 0.5 }] },
            { "id": "n1", "type": "note", "z": "a1", "x": 0, "y": 0, "width": 200, "height": 200, "rotate": 0,
              "hue": "yellow", "text": "Idée lumineuse", "fontSize": 20, "bold": false },
            { "id": "n2", "type": "note", "z": "a2", "x": 5000, "y": -3000, "width": 200, "height": 200,
              "rotate": 0, "hue": "blue", "text": "Plus loin", "fontSize": 20 },
            { "id": "c1", "type": "frame", "z": "a3", "x": -40, "y": -40, "width": 1600, "height": 900,
              "title": "Atelier", "hue": null },
            { "id": "k1", "type": "connector", "z": "a4",
              "from": { "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } },
              "to": { "item": "n2", "point": { "x": 5000, "y": -2900 } },
              "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": "mène à" }
        ]
    })
}

fn board_page(title: &str) -> Page {
    let now = chrono::Utc::now();
    Page {
        id: BOARD.into(),
        parent_id: None,
        title: title.into(),
        icon: None,
        cover: None,
        kind: PageKind::parse("whiteboard"),
        content: board_content(),
        schema: 1,
        position: 1.0,
        created_at: now,
        updated_at: now,
    }
}

// ---------------------------------------------------------------------------------------------
// Ce qu'un appareil à jour écrirait dans le coffre.

fn journal_dir(root: &Path, vault: &Vault, device: &str, doc_id: &str) -> PathBuf {
    root.join("devices")
        .join(device)
        .join("docs")
        .join(vault.file_name("doc", doc_id))
}

/// Écrit une mise à jour dans le journal de `device`, au format `format`, à la suite des autres.
fn append_frame(root: &Path, vault: &Vault, device: &str, doc_id: &str, format: u16, update: &[u8]) {
    let dir = journal_dir(root, vault, device, doc_id);
    std::fs::create_dir_all(&dir).unwrap();
    let last = std::fs::read_dir(&dir)
        .unwrap()
        .flatten()
        .filter_map(|f| {
            let name = f.file_name().into_string().ok()?;
            let stem = name.strip_suffix(".enc")?;
            u64::from_str_radix(stem.trim_start_matches('s'), 16).ok()
        })
        .max()
        .unwrap_or(0);
    let seq = last + 1;
    let mut plain = Vec::new();
    plain.extend_from_slice(b"IKJ1");
    plain.extend_from_slice(&format.to_be_bytes());
    plain.push(0); // mise à jour
    plain.extend_from_slice(&seq.to_be_bytes());
    plain.push(device.len() as u8);
    plain.extend_from_slice(device.as_bytes());
    plain.extend_from_slice(&(doc_id.len() as u16).to_be_bytes());
    plain.extend_from_slice(doc_id.as_bytes());
    plain.extend_from_slice(update);
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(&plain).unwrap();
    let sealed = vault.seal("doc-update", &encoder.finish().unwrap()).unwrap();
    std::fs::write(dir.join(format!("{seq:016x}.enc")), sealed).unwrap();
}

/// Version de page écrite par un appareil à jour `n`.
fn write_record(root: &Path, vault: &Vault, n: u8, counter: u64, page: Page, yjs: bool) {
    let device = format!("{n:0>32}");
    let record = PageRecord {
        format: 1,
        id: page.id.clone(),
        device: device.clone(),
        vv: [(device.clone(), counter)].into(),
        page: Some(page.clone()),
        meta: None,
        yjs,
        space: None,
    };
    let dir = root.join("devices").join(&device).join("pages");
    std::fs::create_dir_all(&dir).unwrap();
    let name = format!("{}.enc", vault.file_name("page", &page.id));
    std::fs::write(dir.join(name), seal_json(vault, "page", &record).unwrap()).unwrap();
}

/// La version de page que `device` a publiée pour `id`, s'il en a publié une.
fn published_record(root: &Path, device: &Device, id: &str) -> Option<PageRecord> {
    let name = format!("{}.enc", device.vault.file_name("page", id));
    let path = root.join("devices").join(&device.id).join("pages").join(name);
    let data = std::fs::read(path).ok()?;
    Some(open_json(&device.vault, "page", &data).unwrap())
}

/// État Yjs d'une région comme le lot W1.1 l'écrira : `wbItems`, une carte de champs par objet,
/// le texte en `Y.Text`.
fn region_update() -> Vec<u8> {
    let doc = Doc::new();
    let items = doc.get_or_insert_map("wbItems");
    {
        let mut txn = doc.transact_mut();
        let note = items.insert(&mut txn, "n1", MapPrelim::default());
        note.insert(&mut txn, "type", "\"note\"");
        note.insert(&mut txn, "x", "0");
        let text = note.insert(&mut txn, "text", yrs::TextPrelim::new(""));
        text.insert(&mut txn, 0, "Idée lumineuse");
    }
    let txn = doc.transact();
    txn.encode_state_as_update_v1(&StateVector::default())
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Base64 standard, pour retoucher le manifeste d'une version (ce crate n'a pas `base64`).
fn b64_decode(text: &str) -> Vec<u8> {
    let mut out = Vec::new();
    let (mut acc, mut bits) = (0u32, 0);
    for c in text.bytes().filter(|c| *c != b'=') {
        acc = (acc << 6) | B64.iter().position(|b| *b == c).unwrap() as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

fn b64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let n = chunk.iter().fold(0u32, |n, b| (n << 8) | u32::from(*b)) << (8 * (3 - chunk.len()));
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * i)) as usize & 63] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

fn quiet(report: &SyncReport) -> bool {
    report.sent + report.docs_sent + report.received + report.docs_received == 0
}

// ---------------------------------------------------------------------------------------------
// 1. La page reçue : type inconnu, gardée entière, jamais réécrite.

#[test]
fn un_tableau_recu_est_garde_tel_quel_et_n_est_jamais_reecrit() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);

    let report = b.sync(root);
    eprintln!(
        "[1] premier passage : reçu {} ; envoyé {} ; plus récent {}",
        report.received, report.sent, report.newer
    );
    let got = b.page(BOARD);
    eprintln!("[1] type en base : {:?} ; schéma : {}", got.kind, got.schema);
    assert_eq!(got.kind, PageKind::Unknown("whiteboard".into()));
    assert_eq!(got.schema, 1);
    assert_eq!(got.content, board_content(), "contenu gardé entier, dans la page");

    let store = b.store.lock().unwrap();
    let awaiting = store.doc_awaiting(BOARD).unwrap();
    eprintln!("[1] état Yjs attendu : {awaiting:?}");
    assert_eq!(awaiting, None, "aucun état, même en attente");

    // L'écriture du contenu est refusée ; la page légère rend tout le contenu.
    let refused = store.update_page(
        BOARD,
        PagePatch {
            content: Some(json!({ "schema": 1, "background": "none", "items": [] })),
            ..Default::default()
        },
    );
    eprintln!("[1] écriture du contenu : {:?}", refused.as_ref().err());
    assert!(matches!(refused, Err(CoreError::ReadOnlyContent(_))));
    let light = store.get_page_light(BOARD).unwrap();
    assert_eq!(light.content, board_content());
    eprintln!(
        "[1] page légère : {} objet(s), comme la page entière",
        light.content["items"].as_array().unwrap().len()
    );

    // Création refusée, recherche muette (le texte d'un type inconnu n'est pas indexé).
    let created = store.create_page(NewPage {
        parent_id: None,
        title: "Nouveau tableau".into(),
        icon: None,
        kind: PageKind::parse("whiteboard"),
    });
    eprintln!("[1] création d'un tableau : {:?}", created.as_ref().err());
    assert!(created.is_err());
    let hits = store.search("lumineuse", 10).unwrap();
    let by_title = store.search("Atelier", 10).unwrap();
    eprintln!(
        "[1] recherche du texte d'un post-it : {} résultat(s) ; du titre : {}",
        hits.len(),
        by_title.len()
    );
    assert!(hits.is_empty());

    // Version de la page : elle se crée, entière, et se relit.
    let version = store.create_version(BOARD, VersionOrigin::Manual, Some("Avant")).unwrap();
    let read = store.get_version(&version.id).unwrap();
    eprintln!("[1] version nommée d'un type inconnu : {} octets", version.bytes);
    assert_eq!(read.page.content, board_content());
    store.delete_version(&version.id).unwrap();

    // Corbeille et retour.
    store.trash_page(BOARD).unwrap();
    store.trash_restore(BOARD, None).unwrap();
    let back = store.get_page(BOARD).unwrap();
    assert_eq!(back.content, board_content());
    assert_eq!(back.kind, PageKind::Unknown("whiteboard".into()));
    eprintln!("[1] corbeille puis retour : type et contenu gardés");

    // Archive : la copie figée part entière, et revient entière sur un autre appareil d'avant.
    let dir = TempDir::new().unwrap();
    let mut archive = Cursor::new(Vec::new());
    inkoi_core::archive::export(&store, &[], dir.path(), "sonde", &mut archive).unwrap();
    let other = SqliteStore::open_in_memory().unwrap();
    archive.set_position(0);
    let imported = inkoi_core::archive::import(&other, dir.path(), &|_| false, "Import", None, archive).unwrap();
    let pages = other.all_pages().unwrap();
    let copy = pages.iter().find(|p| p.title == "Atelier").unwrap();
    eprintln!(
        "[1] archive : {} page(s) importée(s), type {:?}",
        imported.pages, copy.kind
    );
    assert_eq!(copy.content, board_content());
    drop(store);

    assert_eq!(b.conflicts(), 0);
    assert_eq!(b.page(BOARD).content, board_content());
}

// ---------------------------------------------------------------------------------------------
// 1 bis. Sans que personne n'y touche, l'appareil d'avant republie sa copie figée.

/// La version reçue dit `yjs = true` : son empreinte ne compte pas le contenu. L'appareil
/// d'avant ne tient aucun état pour cette page (il n'en attend que pour les types qu'il sait
/// fusionner), donc l'empreinte qu'il recalcule au passage suivant compte le contenu, diffère, et
/// la page lui paraît modifiée ici.
#[test]
fn l_appareil_d_avant_republie_sa_copie_figee_apres_chaque_reception() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);
    let report = b.sync(root);
    eprintln!("[1b] passage 1 : reçu {} ; envoyé {}", report.received, report.sent);
    assert_eq!((report.received, report.sent), (1, 0));
    assert!(published_record(root, &b, BOARD).is_none());

    let report = b.sync(root);
    eprintln!("[1b] passage 2, sans rien toucher : envoyé {}", report.sent);
    assert_eq!(report.sent, 1);
    let record = published_record(root, &b, BOARD).unwrap();
    eprintln!("[1b] version publiée : yjs = {} ; vv {:?}", record.yjs, record.vv);
    assert!(!record.yjs);
    assert_eq!(record.page.as_ref().unwrap().content, board_content());
    for n in 3..5 {
        let report = b.sync(root);
        eprintln!("[1b] passage {n} : envoyé {}", report.sent);
        assert!(quiet(&report));
    }

    // L'appareil à jour répond (version de fusion, `yjs = true`, contenu du jour) : l'appareil
    // d'avant la reçoit, puis republie de nouveau sa copie figée au passage d'après.
    let mut merged = board_page("Atelier");
    merged.content["items"].as_array_mut().unwrap().pop();
    let device = format!("{:0>32}", 7);
    let answer = PageRecord {
        format: 1,
        id: BOARD.into(),
        device: device.clone(),
        vv: [(device.clone(), 2), (b.id.clone(), 1)].into(),
        page: Some(merged.clone()),
        meta: None,
        yjs: true,
        space: None,
    };
    let name = format!("{}.enc", b.vault.file_name("page", BOARD));
    let path = root.join("devices").join(&device).join("pages").join(name);
    std::fs::write(path, seal_json(&b.vault, "page", &answer).unwrap()).unwrap();
    let report = b.sync(root);
    eprintln!("[1b] réponse de l'appareil à jour : reçu {} ; envoyé {}", report.received, report.sent);
    let report = b.sync(root);
    let record = published_record(root, &b, BOARD).unwrap();
    eprintln!(
        "[1b] passage d'après : envoyé {} ; yjs = {} ; vv {:?}",
        report.sent, record.yjs, record.vv
    );
    assert_eq!(report.sent, 1, "la copie figée repart : un aller et retour sans fin");
    assert!(!record.yjs);
    assert_eq!(record.page.as_ref().unwrap().content, merged.content);
    assert_eq!(b.conflicts(), 0);
}

// ---------------------------------------------------------------------------------------------
// 2. Les journaux au format 4 : lecture arrêtée, aucun état.

#[test]
fn les_journaux_au_format_4_arretent_la_lecture_et_ne_laissent_aucun_etat() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);
    let device = format!("{:0>32}", 7);
    let update = region_update();
    for doc in [BOARD.to_owned(), format!("{BOARD}@0,0"), format!("{BOARD}@2,-2")] {
        append_frame(root, &b.vault, &device, &doc, 4, &update);
    }
    for n in 1..4 {
        let report = b.sync(root);
        eprintln!(
            "[2] passage {n} : reçu {} ; états reçus {} ; journaux d'une version plus récente {} ; illisibles {}",
            report.received, report.docs_received, report.newer, report.unreadable
        );
        assert_eq!(report.newer, 3, "un journal arrêté par état");
        assert_eq!(report.docs_received, 0);
    }
    eprintln!("[2] états en base : {:?}", b.states());
    assert!(b.states().is_empty());
    assert_eq!(b.page(BOARD).content, board_content());
}

// ---------------------------------------------------------------------------------------------
// 3. Variante écartée par l'ADR : les mêmes états au format 1, que le code d'avant lit.

#[test]
fn au_format_1_l_appareil_d_avant_garde_des_etats_qu_il_ne_comprend_pas() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);
    b.sync(root);
    let device = format!("{:0>32}", 7);
    let update = region_update();
    let region = format!("{BOARD}@0,0");
    for doc in [BOARD.to_owned(), region.clone()] {
        append_frame(root, &b.vault, &device, &doc, 1, &update);
    }
    for n in 1..4 {
        match b.try_sync(root) {
            Ok(report) => eprintln!(
                "[3] passage {n} : états reçus {} ; envoyés {} ; pages envoyées {} ; modifiées {:?}",
                report.docs_received, report.docs_sent, report.sent, report.changed
            ),
            Err(e) => eprintln!("[3] passage {n} : erreur {e}"),
        }
    }
    eprintln!("[3] états en base : {:?}", b.states());
    let page = b.page(BOARD);
    eprintln!(
        "[3] type {:?} ; contenu inchangé : {}",
        page.kind,
        page.content == board_content()
    );
    if page.content != board_content() {
        eprintln!("[3] contenu réécrit : {}", page.content);
    }
    let published = published_record(root, &b, BOARD);
    eprintln!(
        "[3] version publiée par l'appareil d'avant : {:?}",
        published.as_ref().map(|r| (r.yjs, r.page.as_ref().map(|p| p.content.clone())))
    );
}

// ---------------------------------------------------------------------------------------------
// 4. L'appareil d'avant renomme ou déplace le tableau : que publie-t-il ?

#[test]
fn renommer_le_tableau_sur_l_appareil_d_avant_publie_sa_copie_figee() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);
    b.sync(root);
    assert!(published_record(root, &b, BOARD).is_none(), "rien publié à la réception");

    std::thread::sleep(std::time::Duration::from_millis(5));
    let renamed = b.store.lock().unwrap().update_page(
        BOARD,
        PagePatch {
            title: Some("Renommé sur l'ancien appareil".into()),
            ..Default::default()
        },
    );
    eprintln!("[4] renommer : {:?}", renamed.as_ref().map(|p| p.title.clone()));
    let report = b.sync(root);
    eprintln!("[4] passage après le renommage : envoyé {}", report.sent);
    let record = published_record(root, &b, BOARD).expect("version publiée");
    let page = record.page.as_ref().unwrap();
    eprintln!(
        "[4] version publiée : yjs = {} ; type {:?} ; schéma {} ; {} objet(s) dans le contenu ; vv {:?}",
        record.yjs,
        page.kind,
        page.schema,
        page.content["items"].as_array().map_or(0, Vec::len),
        record.vv
    );
    assert_eq!(page.content, board_content(), "la copie figée part avec la version");

    // Dossier puis déplacement dedans : même effet.
    let folder_id = b
        .store
        .lock()
        .unwrap()
        .create_page(NewPage {
            parent_id: None,
            title: "Dossier".into(),
            icon: None,
            kind: PageKind::Folder,
        })
        .unwrap()
        .id;
    let moved = b.store.lock().unwrap().move_page(BOARD, Some(&folder_id), None);
    eprintln!("[4] déplacer dans un dossier : {:?}", moved.as_ref().map(|p| p.parent_id.clone()));
    assert_eq!(b.page(BOARD).content, board_content());
}

// ---------------------------------------------------------------------------------------------
// 5. Version nommée d'un tableau : manifeste au rangement inconnu du code d'avant.

#[test]
fn une_version_nommee_au_rangement_inconnu_est_relue_a_chaque_passage() {
    let (folder, b) = vault_and_device();
    let root = folder.path();
    write_record(root, &b.vault, 7, 1, board_page("Atelier"), true);
    b.sync(root);

    // Un enregistrement de version fabriqué avec le code d'avant, puis son manifeste passé au
    // rangement 4 (« régions »), que seul le code d'après connaît.
    let scratch = SqliteStore::open_in_memory().unwrap();
    let page = scratch
        .create_page(NewPage {
            parent_id: None,
            title: "Atelier".into(),
            icon: None,
            kind: PageKind::Diagram,
        })
        .unwrap();
    let version = scratch.create_version(&page.id, VersionOrigin::Manual, Some("Jalon")).unwrap();
    let mut record = scratch.version_record(&version.id).unwrap();
    record.page_id = BOARD.into();
    record.kind = "whiteboard".into();
    let mut manifest = b64_decode(&record.manifest);
    eprintln!("[5] manifeste d'origine : format {}, rangement {}", manifest[0], manifest[1]);
    manifest[1] = 4;
    record.manifest = b64_encode(&manifest);
    let device = format!("{:0>32}", 7);
    let dir = root
        .join("devices")
        .join(&device)
        .join("versions")
        .join(b.vault.file_name("page", BOARD));
    std::fs::create_dir_all(&dir).unwrap();
    let name = format!("{}.enc", b.vault.file_name("version", &record.id));

    let path = dir.join(name);
    std::fs::write(&path, seal_json(&b.vault, "version", &record).unwrap()).unwrap();

    for n in 1..4 {
        let report = b.sync(root);
        eprintln!(
            "[5] passage {n} : versions reçues {} ; illisibles {} ; plus récent {}",
            report.versions_received, report.unreadable, report.newer
        );
        assert_eq!((report.unreadable, report.newer), (1, 0));
    }
    let kept = b.store.lock().unwrap().list_versions(BOARD).unwrap();
    eprintln!("[5] versions rangées pour le tableau : {}", kept.len());
    assert!(kept.is_empty());

    // Le même enregistrement au format 2 : laissé de côté comme celui d'une version plus récente.
    record.format = 2;
    std::fs::write(&path, seal_json(&b.vault, "version", &record).unwrap()).unwrap();
    for n in 1..4 {
        let report = b.sync(root);
        eprintln!(
            "[5] enregistrement au format 2, passage {n} : versions reçues {} ; illisibles {} ; plus récent {}",
            report.versions_received, report.unreadable, report.newer
        );
        assert_eq!((report.unreadable, report.newer), (0, 1));
    }
    assert!(b.store.lock().unwrap().list_versions(BOARD).unwrap().is_empty());
}
