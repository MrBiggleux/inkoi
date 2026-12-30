//! Sonde du lot 1 de l'ADR 0022, gardée pour mémoire : ce que fait **le code d'avant le garde-fou**
//! (commit `84ef55a`, version 0.2.0-beta.11) devant un carnet dont une page porte `size`. Elle a
//! été exécutée sur ce commit et n'est pas compilée ici : le code d'après pose le schéma 3 et le
//! format 3 lui-même, ce que cette sonde fait à la main.
//!
//! ```text
//! git worktree add /tmp/avant 84ef55a && cd /tmp/avant && git submodule update --init
//! cp <dépôt>/crates/inkoi-sync/tests/fixtures/sonde_taille_avant.rs crates/inkoi-sync/tests/
//! cargo test -p inkoi-sync --test sonde_taille_avant -- --nocapture
//! ```
//!
//! Tous les appareils tournent sur le code d'avant. Un appareil « à jour » y est joué par ce
//! qu'il écrit dans le coffre : une version de page au schéma 3, et des fichiers de journal au
//! format 3, dont la trame est écrite ici d'après `docs/SYNC-FORMAT.md` § 5 (le code d'avant
//! refuse d'en écrire).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use flate2::write::DeflateEncoder;
use flate2::Compression;
use inkoi_core::ydoc::DocPush;
use inkoi_core::{ynotebook, CoreError, NewPage, Page, PageKind, PagePatch, SqliteStore};
use inkoi_sync::record::{seal_json, PageRecord};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
use serde_json::{json, Value};
use tempfile::TempDir;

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

    fn sync(&self, root: &Path) -> SyncReport {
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
        .unwrap()
    }

    fn try_write(&self, id: &str, content: Value) -> inkoi_core::Result<Page> {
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

    fn page(&self, id: &str) -> Page {
        self.store.lock().unwrap().get_page(id).unwrap()
    }

    fn notebook(&self, id: &str) -> Value {
        self.page(id).content
    }

    fn page_ids(&self, id: &str) -> Vec<String> {
        self.notebook(id)["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].as_str().unwrap().to_owned())
            .collect()
    }

    /// Le carnet tel que l'interface l'ouvre.
    fn light(&self, id: &str) -> Value {
        self.store.lock().unwrap().get_page_light(id).unwrap().content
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

    fn has_state(&self, doc_id: &str) -> bool {
        self.store.lock().unwrap().doc_state_ids().unwrap().contains(doc_id)
    }
}

fn stroke(id: &str) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] })
}

fn page(id: &str, strokes: &[&str]) -> Value {
    json!({ "id": id, "paper": "lined", "strokes": strokes.iter().map(|s| stroke(s)).collect::<Vec<_>>() })
}

/// Page à taille propre : un A4 en paysage, en points.
fn sized(id: &str, strokes: &[&str]) -> Value {
    let mut value = page(id, strokes);
    value["size"] = json!({ "width": 841.89, "height": 595.28 });
    value
}

fn vault_and_devices() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new(1, folder.path(), &key);
    let b = Device::new(2, folder.path(), &key);
    (folder, a, b)
}

fn create_notebook(device: &Device, content: Value) -> String {
    let id = device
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
    device.write(&id, content);
    id
}

/// Carnet d'une page A4, tenu en Yjs par les deux appareils.
fn shared_notebook() -> (TempDir, Device, Device, String) {
    let (folder, a, b) = vault_and_devices();
    let id = create_notebook(&a, json!({ "paper": "lined", "pages": [page("p1", &["a"])] }));
    for _ in 0..3 {
        a.sync(folder.path());
        b.sync(folder.path());
    }
    for device in [&a, &b] {
        assert!(device.has_state(&id) && device.has_state(&format!("{id}#p1")));
    }
    assert_eq!(a.notebook(&id), b.notebook(&id));
    (folder, a, b, id)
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

/// Publie les états modifiés de `device` comme le ferait un appareil à jour : au format rendu
/// par `format_of` pour chaque état.
fn publish_states(root: &Path, device: &Device, format_of: impl Fn(&DocPush) -> u16) -> Vec<(String, u16)> {
    let store = device.store.lock().unwrap();
    let mut written = Vec::new();
    for push in store.doc_pushes().unwrap() {
        let format = format_of(&push);
        append_frame(root, &device.vault, &device.id, &push.page_id, format, &push.update);
        store.doc_published(&push).unwrap();
        written.push((push.page_id.clone(), format));
    }
    written
}

/// Version de page écrite par un appareil à jour `n`, à la suite de celle de `after`.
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

fn quiet(report: &SyncReport) -> bool {
    report.sent + report.docs_sent + report.received + report.docs_received == 0
}

// ---------------------------------------------------------------------------------------------
// 1. Sans garde-fou : `size` voyage et l'appareil d'avant écrit dans la page.

#[test]
fn sans_garde_fou_size_voyage_au_format_1_et_l_appareil_d_avant_ecrit() {
    let (folder, a, b, id) = shared_notebook();
    let root = folder.path();

    // A pose une page en paysage (ce que fera le lot 4). Le cœur d'avant ne valide rien.
    a.write(
        &id,
        json!({ "paper": "lined", "pages": [page("p1", &["a"]), sized("p2", &["b"])] }),
    );
    eprintln!("[1] schéma chez A après l'écriture de size : {}", a.page(&id).schema);
    assert_eq!(a.page(&id).schema, 2, "le code d'avant ne connaît pas le schéma 3");
    assert!(a
        .try_write(
            &id,
            json!({ "paper": "lined", "pages": [page("p1", &["a"]), { "id": "p2", "size": "n'importe quoi" }] })
        )
        .is_ok());
    eprintln!("[1] une taille qui n'en est pas une est acceptée par le cœur d'avant");
    a.write(
        &id,
        json!({ "paper": "lined", "pages": [page("p1", &["a"]), sized("p2", &["b"])] }),
    );

    let formats: Vec<u16> = a
        .store
        .lock()
        .unwrap()
        .doc_pushes()
        .unwrap()
        .iter()
        .map(|p| p.format)
        .collect();
    eprintln!("[1] formats du journal demandés par le cœur d'avant : {formats:?}");
    assert!(formats.iter().all(|f| *f == 1));

    for _ in 0..3 {
        a.sync(root);
        b.sync(root);
    }
    let on_b = b.notebook(&id);
    eprintln!("[1] page reçue par B : {}", on_b["pages"][1]);
    assert_eq!(on_b["pages"][1]["size"], json!({ "width": 841.89, "height": 595.28 }));
    assert_eq!(b.page(&id).schema, 2);

    // Ce que l'interface d'avant envoie quand on dessine : elle a lu la page légère (qui garde
    // `size`, champ inconnu rendu tel quel) et renvoie la page avec ses tracés.
    let light = b.light(&id);
    eprintln!("[1] page légère chez B : {}", light["pages"][1]);
    assert_eq!(light["pages"][1]["size"]["width"], json!(841.89));
    let mut drawn = sized("p2", &["b", "hors-page"]);
    // Un tracé à 1 200 unités de haut : dans la page A4 que dessine B, hors de la page de 707.
    drawn["strokes"][1]["points"] = json!([{ "x": 500, "y": 1200, "p": 0.5 }]);
    b.write(&id, json!({ "paper": "lined", "pages": [{ "id": "p1" }, drawn] }));
    for _ in 0..3 {
        b.sync(root);
        a.sync(root);
    }
    let on_a = a.notebook(&id);
    eprintln!(
        "[1] tracés de p2 chez A après l'écriture de B : {}",
        on_a["pages"][1]["strokes"]
    );
    assert_eq!(on_a["pages"][1]["strokes"][1]["points"][0]["y"], json!(1200));
    assert_eq!(
        on_a["pages"][1]["size"]["height"],
        json!(595.28),
        "size gardé par le cœur d'avant"
    );
    assert_eq!(a.conflicts() + b.conflicts(), 0);
}

// ---------------------------------------------------------------------------------------------
// 2. Moitié « schéma » : un carnet que l'appareil d'avant ne tient pas en Yjs.

#[test]
fn un_carnet_nouveau_au_schema_3_s_ouvre_en_lecture_seule_et_reste_entier() {
    let (folder, _a, b) = vault_and_devices();
    let root = folder.path();
    let now = chrono::Utc::now();
    let content = json!({ "paper": "lined", "pages": [page("p1", &["a"]), sized("p2", &["b", "c"])] });
    let received = Page {
        id: "carnet".into(),
        parent_id: None,
        title: "Planificateur".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content: content.clone(),
        schema: 3,
        position: 1.0,
        created_at: now,
        updated_at: now,
    };
    write_record(root, &b.vault, 7, 1, received, true);

    let report = b.sync(root);
    eprintln!("[2] reçu : {} ; plus récent : {}", report.received, report.newer);
    let got = b.page("carnet");
    eprintln!("[2] schéma en base chez B : {}", got.schema);
    assert_eq!(got.schema, 3);
    assert_eq!(got.content, content, "contenu gardé entier");
    let refused = b.try_write("carnet", json!({ "paper": "grid", "pages": [page("p1", &[])] }));
    eprintln!("[2] écriture : {:?}", refused.as_ref().err());
    assert!(matches!(refused, Err(CoreError::ReadOnlyContent(_))));
    assert_eq!(b.page("carnet").content, content);
    let awaiting = b.store.lock().unwrap().doc_awaiting("carnet").unwrap();
    eprintln!("[2] état Yjs attendu : {awaiting:?}");

    // Où est-il rangé ? La page légère rend tous les tracés (le carnet n'est pas « rangé »), et
    // la lecture des tracés à la demande ne trouve rien : ses pages sont dans le JSON de la page.
    let light = b.light("carnet");
    eprintln!(
        "[2] page légère, tracés de p2 : {}",
        light["pages"][1]["strokes"].as_array().map_or(0, Vec::len)
    );
    let on_demand = b
        .store
        .lock()
        .unwrap()
        .notebook_pages("carnet", &["p1".into(), "p2".into()])
        .unwrap();
    eprintln!(
        "[2] tracés à la demande (table notebook_pages) : {} page(s)",
        on_demand.len()
    );
    assert!(
        on_demand.is_empty(),
        "le code d'avant ne range pas un carnet au schéma 3"
    );

    // Rien n'est renvoyé au coffre, et les passages suivants sont calmes.
    for _ in 0..3 {
        let report = b.sync(root);
        assert!(quiet(&report), "{:?}", (report.sent, report.docs_sent, report.received));
    }
    // Corbeille et retour : le carnet revient entier, toujours au schéma 3.
    {
        let store = b.store.lock().unwrap();
        store.trash_page("carnet").unwrap();
        store.trash_restore("carnet", None).unwrap();
    }
    assert_eq!(b.page("carnet").content, content);
    assert_eq!(b.page("carnet").schema, 3);
    eprintln!("[2] corbeille puis retour : contenu et schéma gardés");
}

/// Le même carnet, que B avait déjà (rangé page par page) sans le tenir en Yjs : il vient de le
/// modifier, donc il n'a pas été amorcé. La version au schéma 3 l'emporte.
#[test]
fn un_carnet_deja_range_qui_recoit_le_schema_3_garde_d_anciennes_lignes() {
    let (folder, _a, b) = vault_and_devices();
    let root = folder.path();
    let id = create_notebook(&b, json!({ "paper": "lined", "pages": [page("p1", &["ancien"])] }));
    assert!(!b.has_state(&id));
    let local = b.page(&id);

    let content = json!({ "paper": "lined", "pages": [page("p1", &["a", "nouveau"]), sized("p2", &["b"])] });
    let newer = Page {
        content: content.clone(),
        schema: 3,
        updated_at: local.updated_at + chrono::Duration::minutes(5),
        ..local.clone()
    };
    write_record(root, &b.vault, 7, 1, newer, true);
    let report = b.sync(root);
    eprintln!(
        "[2b] reçu : {} ; conflits : {} ; copies : {}",
        report.received,
        report.conflicts.len(),
        b.conflicts()
    );
    let got = b.page(&id);
    assert_eq!(got.schema, 3);
    assert_eq!(got.content, content);
    // La version d'ici n'est pas perdue : elle devient une copie « version en conflit ».
    assert_eq!(b.conflicts(), 1);
    // Mais la table des pages garde les lignes d'avant, que plus rien ne lit ici.
    let on_demand = b
        .store
        .lock()
        .unwrap()
        .notebook_pages(&id, &["p1".into(), "p2".into()])
        .unwrap();
    eprintln!("[2b] table notebook_pages après la réception : {on_demand:?}");
    assert_eq!(on_demand.len(), 1, "p1 seulement, celle d'avant");
    assert_eq!(on_demand["p1"][0]["id"], "ancien");
}

// ---------------------------------------------------------------------------------------------
// 3. Carnet tenu en Yjs par l'appareil d'avant : il garde son schéma, et le journal l'arrête.

#[test]
fn un_carnet_tenu_en_yjs_garde_son_schema_et_s_arrete_devant_le_format_3() {
    let (folder, a, b, id) = shared_notebook();
    let root = folder.path();

    // A, « mis à jour », ajoute une page en paysage et un tracé sur la première. Il publie tous
    // les états du carnet au format 3, et sa version de page au schéma 3.
    a.write(
        &id,
        json!({ "paper": "lined", "pages": [page("p1", &["a", "a2"]), sized("p2", &["b"])] }),
    );
    let written = publish_states(root, &a, |_| 3);
    eprintln!("[3] états publiés par A au format 3 : {written:?}");
    assert_eq!(written.len(), 3, "le carnet, p1 et p2");
    let mut version = a.page(&id);
    version.schema = 3;
    // Le compteur de A dans le coffre : sa version d'avant porte 1.
    let record_device: u8 = 1;
    write_record(root, &a.vault, record_device, 2, version, true);

    let before = b.notebook(&id);
    let report = b.sync(root);
    eprintln!(
        "[3] passage de B : reçu {} ; journaux d'une version plus récente {} ; envoyé {}",
        report.received, report.newer, report.sent
    );
    assert_eq!(report.newer, 3, "un journal arrêté par état écrit au format 3");
    assert_eq!(b.page(&id).schema, 2, "B garde son schéma");
    assert_eq!(b.notebook(&id), before, "copie figée : rien n'a changé");
    for _ in 0..3 {
        let report = b.sync(root);
        assert!(quiet(&report), "{:?}", (report.sent, report.docs_sent, report.received));
        assert_eq!(report.newer, 3);
    }
    eprintln!("[3] passages suivants de B : calmes, 3 journaux en attente à chaque fois");

    // B écrit sur sa copie figée : un tracé sur p1. Ses fichiers sont au format 1, et l'ordre
    // des pages qu'il publie ne retire rien (il n'a jamais reçu p2).
    b.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a", "de-b"])] }));
    let report = b.sync(root);
    eprintln!(
        "[3] B publie : {} état(s), {} version(s)",
        report.docs_sent, report.sent
    );
    assert_eq!(
        report.sent, 0,
        "pas de version de page : le contenu fusionne par le journal"
    );

    // Ce que A fusionne de B (A tourne aussi sur le code d'avant : il lit le format 1 de B).
    a.sync(root);
    let on_a = a.notebook(&id);
    eprintln!("[3] pages chez A après la fusion de B : {:?}", a.page_ids(&id));
    assert_eq!(
        a.page_ids(&id),
        ["p1", "p2"],
        "la page en paysage est toujours dans l'ordre"
    );
    let ids: Vec<&str> = on_a["pages"][0]["strokes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].as_str().unwrap())
        .collect();
    eprintln!("[3] tracés de p1 chez A : {ids:?}");
    assert!(ids.contains(&"a2") && ids.contains(&"de-b"));
    assert_eq!(on_a["pages"][1]["size"]["width"], json!(841.89));

    // B renomme le carnet : il publie une version de page à son schéma (2).
    std::thread::sleep(std::time::Duration::from_millis(5));
    b.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                title: Some("Renommé sur l'ancien appareil".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let report = b.sync(root);
    eprintln!("[3] B renomme : {} version(s) envoyée(s)", report.sent);
    assert_eq!(report.sent, 1);
}

// ---------------------------------------------------------------------------------------------
// 4. Pourquoi tout le carnet passe au format 3, et pas seulement ses pages à taille propre.

#[test]
fn l_ordre_au_format_1_sans_la_page_la_fait_retirer_par_l_appareil_d_avant() {
    let (folder, a, b, id) = shared_notebook();
    let root = folder.path();
    let p2 = format!("{id}#p2");

    a.write(
        &id,
        json!({ "paper": "lined", "pages": [page("p1", &["a"]), sized("p2", &["b"])] }),
    );
    // Variante écartée par l'ADR : seul l'état de la page à taille propre est au format 3.
    let written = publish_states(root, &a, |push| if push.page_id == p2 { 3 } else { 1 });
    eprintln!("[4] états publiés par A : {written:?}");

    let report = b.sync(root);
    eprintln!("[4] B : journaux d'une version plus récente {}", report.newer);
    assert_eq!(report.newer, 1);
    eprintln!(
        "[4] pages chez B (il a reçu l'ordre, pas la page) : {:?}",
        b.page_ids(&id)
    );
    assert_eq!(b.page_ids(&id), ["p1"]);

    // B dessine sur p1 : son interface renvoie le carnet qu'elle voit, une seule page.
    b.write(&id, json!({ "paper": "lined", "pages": [page("p1", &["a", "de-b"])] }));
    b.sync(root);
    a.sync(root);
    eprintln!("[4] pages chez A après la fusion de B : {:?}", a.page_ids(&id));
    assert_eq!(
        a.page_ids(&id),
        ["p1"],
        "p2 a été retirée de l'ordre par B : elle disparaît chez A"
    );
    // Son état reste en base chez A, inutilisé.
    let state = a.store.lock().unwrap().doc_content(&id).unwrap().unwrap();
    assert_eq!(state["pages"].as_array().unwrap().len(), 1);
    let _ = ynotebook::page_doc_id(&id, "p2");
}
