//! Fichiers du coffre que le client de synchronisation n'a pas téléchargés (#659), de bout en bout.
//!
//! Le cas de l'issue : sur le Mac, tous les fichiers écrits par le PC ont la bonne taille mais ne
//! contiennent que des zéros. Le passage réussit, les annonce à part (pas comme illisibles), ne
//! dépasse aucun d'eux, n'écrit rien chez le PC, et tout arrive au passage qui suit leur
//! téléchargement, une seule fois.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{Duration, Utc};
use inkoi_core::citations::{ASIDE_DAYS, ORPHAN_AFTER_DAYS};
use inkoi_core::versions::VersionOrigin;
use inkoi_core::ydoc::{self, FRAGMENT};
use inkoi_core::{NewPage, NewSpace, PageKind, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault};
use serde_json::{json, Value};
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, Options, Transact, Update, XmlElementPrelim, XmlFragment, XmlTextPrelim};

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
    client: u64,
}

impl Device {
    fn new(n: u64, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
            attachments: TempDir::new().unwrap(),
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
                attachments: Some(self.attachments.path()),
            },
        )
        .unwrap()
    }

    fn create(&self, title: &str, kind: PageKind, content: Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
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

    /// Ce que fait l'éditeur : un paragraphe ajouté à l'état Yjs, enregistré avec le JSON.
    fn type_paragraph(&self, id: &str, text: &str) {
        let store = self.store.lock().unwrap();
        let state = store.doc_state(id).unwrap();
        let doc = Doc::with_options(Options {
            client_id: yrs::block::ClientID::new(self.client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..Options::default()
        });
        doc.transact_mut()
            .apply_update(Update::decode_v1(&state.state).unwrap())
            .unwrap();
        let before = yrs::ReadTxn::state_vector(&doc.transact());
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        {
            let mut txn = doc.transact_mut();
            let len = fragment.len(&txn);
            let p = fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
            p.insert(&mut txn, 0, XmlTextPrelim::new(text));
        }
        let update = yrs::ReadTxn::encode_state_as_update_v1(&doc.transact(), &before);
        let full = yrs::ReadTxn::encode_state_as_update_v1(&doc.transact(), &yrs::StateVector::default());
        store.save_doc(id, &update, ydoc::to_json(&full).unwrap()).unwrap();
    }

    fn texts(&self, id: &str) -> Option<Vec<String>> {
        let page = self.store.lock().unwrap().get_page(id).ok()?;
        Some(paragraphs(&page.content))
    }

    fn content(&self, id: &str) -> Option<Value> {
        self.store.lock().unwrap().get_page(id).ok().map(|p| p.content)
    }

    fn space_names(&self) -> Vec<String> {
        let mut names: Vec<String> = self
            .store
            .lock()
            .unwrap()
            .list_spaces()
            .unwrap()
            .into_iter()
            .map(|s| s.name)
            .collect();
        names.sort();
        names
    }

    /// Curseurs du journal (`sync.docCursors`) : derniers numéros lus de chaque autre appareil.
    fn cursors(&self) -> BTreeMap<String, u64> {
        self.store
            .lock()
            .unwrap()
            .get_setting(ydoc::CURSORS_KEY)
            .unwrap()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }

    /// Empreintes des versions de pages déjà lues (chemins dans le coffre).
    fn stamps(&self) -> Vec<String> {
        let mut paths: Vec<String> = self
            .store
            .lock()
            .unwrap()
            .sync_file_stamps()
            .unwrap()
            .into_keys()
            .collect();
        paths.sort();
        paths
    }
}

fn doc_json(paragraphs: &[&str]) -> Value {
    json!({
        "type": "doc",
        "content": paragraphs
            .iter()
            .map(|t| json!({ "type": "paragraph", "content": [{ "type": "text", "text": t }] }))
            .collect::<Vec<_>>()
    })
}

fn paragraphs(content: &Value) -> Vec<String> {
    content["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            p["content"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|t| t["text"].as_str())
                .collect::<String>()
        })
        .collect()
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let pc = Device::new(1, folder.path(), &key);
    let mac = Device::new(2, folder.path(), &key);
    (folder, pc, mac)
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_type().unwrap().is_dir() {
            found.extend(files(&entry.path()));
        } else {
            found.push(entry.path());
        }
    }
    found.sort();
    found
}

/// Ce que laisse le client de synchronisation : chaque fichier à sa taille, rien que des zéros.
/// Rend les vrais octets, pour les « télécharger » ensuite.
fn blank(paths: &[PathBuf]) -> Vec<(PathBuf, Vec<u8>)> {
    paths
        .iter()
        .map(|path| {
            let bytes = std::fs::read(path).unwrap();
            assert!(!bytes.is_empty(), "{}", path.display());
            std::fs::write(path, vec![0u8; bytes.len()]).unwrap();
            (path.clone(), bytes)
        })
        .collect()
}

fn download(saved: &[(PathBuf, Vec<u8>)]) {
    for (path, bytes) in saved {
        std::fs::write(path, bytes).unwrap();
    }
}

/// Le cas de l'issue : tous les fichiers du PC sont des zéros sur le Mac (fiche, espaces, journal,
/// version de page, pièce jointe).
#[test]
fn les_fichiers_d_un_appareil_non_telecharges_sont_annonces_puis_lus_une_fois_arrives() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    pc.store
        .lock()
        .unwrap()
        .create_space(NewSpace {
            name: "Travail".into(),
            ..NewSpace::default()
        })
        .unwrap();
    let doc = pc.create("Courses", PageKind::Document, doc_json(&["Pain"]));
    pc.type_paragraph(&doc, "Lait");
    std::fs::write(pc.attachments.path().join("1b2c.pdf"), b"%PDF-1.7 facture").unwrap();
    let sent = pc.sync(root);
    assert_eq!((sent.sent, sent.docs_sent, sent.attachments_sent), (1, 1, 1));

    // Les fichiers du PC : fiche, espaces, une version de page, un journal d'un seul fichier, et
    // la pièce jointe qu'il a déposée.
    let own = root.join("devices").join(&pc.id);
    let mut written = files(&own);
    let names: Vec<String> = written
        .iter()
        .map(|p| p.strip_prefix(&own).unwrap().to_string_lossy().into_owned())
        .collect();
    assert_eq!(written.len(), 4, "{names:?}");
    assert!(names.contains(&"device.enc".to_owned()) && names.contains(&"spaces.enc".to_owned()));
    assert_eq!(names.iter().filter(|n| n.starts_with("pages")).count(), 1, "{names:?}");
    assert_eq!(names.iter().filter(|n| n.starts_with("docs")).count(), 1, "{names:?}");
    written.extend(files(&root.join("attachments")));
    assert_eq!(written.len(), 5);
    let saved = blank(&written);

    // Deux passages sans les fichiers : chacun réussit et les annonce, exactement, à part des
    // fichiers illisibles ; rien n'est lu, aucun curseur n'avance, rien n'est écrit chez le PC.
    for _ in 0..2 {
        let report = mac.sync(root);
        assert_eq!((report.not_downloaded, report.unreadable), (5, 0), "{report:?}");
        assert_eq!(
            (report.received, report.docs_received, report.attachments_received),
            (0, 0, 0)
        );
        assert!(!report.spaces_changed);
        // Le PC est là, pas encore lu : son identifiant, pas sa fiche.
        assert_eq!(
            report.devices.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(),
            [mac.id.as_str()]
        );
        assert_eq!(report.unread_devices, std::slice::from_ref(&pc.id));
        assert!(mac.cursors().is_empty(), "{:?}", mac.cursors());
        assert!(
            mac.stamps().iter().all(|path| !path.contains(&pc.id)),
            "{:?}",
            mac.stamps()
        );
        assert_eq!(mac.texts(&doc), None);
        assert!(!mac.space_names().contains(&"Travail".to_owned()));
        assert!(!mac.attachments.path().join("1b2c.pdf").exists());
        for (path, bytes) in &saved {
            assert_eq!(
                std::fs::read(path).unwrap(),
                vec![0u8; bytes.len()],
                "{}",
                path.display()
            );
        }
    }

    // Le client télécharge enfin les fichiers : tout arrive au passage suivant.
    download(&saved);
    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 0), "{report:?}");
    assert_eq!(
        (report.received, report.docs_received, report.attachments_received),
        (1, 1, 1)
    );
    assert!(report.spaces_changed);
    assert!(report.unread_devices.is_empty());
    let mut devices: Vec<&str> = report.devices.iter().map(|d| d.id.as_str()).collect();
    devices.sort();
    assert_eq!(devices, [pc.id.as_str(), mac.id.as_str()]);
    assert_eq!(mac.texts(&doc).unwrap(), ["Pain", "Lait"]);
    assert!(mac.space_names().contains(&"Travail".to_owned()));
    assert_eq!(
        std::fs::read(mac.attachments.path().join("1b2c.pdf")).unwrap(),
        b"%PDF-1.7 facture"
    );
    assert_eq!(mac.cursors().len(), 1);
    // Rien n'a été écrit chez le PC.
    for (path, bytes) in &saved {
        assert_eq!(&std::fs::read(path).unwrap(), bytes, "{}", path.display());
    }

    // Une seule fois.
    let quiet = mac.sync(root);
    assert_eq!(
        (
            quiet.received,
            quiet.docs_received,
            quiet.attachments_received,
            quiet.not_downloaded
        ),
        (0, 0, 0, 0)
    );
    assert_eq!(mac.texts(&doc).unwrap(), ["Pain", "Lait"]);
}

/// Le Mac a déjà reçu la page ; ce que le PC y ajoute ensuite n'est pas téléchargé. Ce qui
/// précède le fichier manquant du journal est lu, le curseur s'arrête devant lui, et la page du
/// Mac ne change pas avant son arrivée.
#[test]
fn seul_le_dernier_fichier_du_journal_manque_le_curseur_s_arrete_devant_lui() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    let doc = pc.create("Journal de bord", PageKind::Document, doc_json(&["Lundi"]));
    pc.sync(root);
    mac.sync(root);
    assert_eq!(mac.texts(&doc).unwrap(), ["Lundi"]);
    let name = |cursors: &BTreeMap<String, u64>| cursors.values().copied().collect::<Vec<_>>();
    // Le journal du PC n'a peut-être encore rien : curseur absent, qui vaut 0.
    let start = name(&mac.cursors()).first().copied().unwrap_or(0);

    pc.type_paragraph(&doc, "Mardi");
    pc.sync(root);
    let journal = root.join("devices").join(&pc.id).join("docs");
    let before = files(&journal);
    pc.type_paragraph(&doc, "Mercredi");
    pc.sync(root);
    let last: Vec<PathBuf> = files(&journal).into_iter().filter(|f| !before.contains(f)).collect();
    assert_eq!(last.len(), 1, "un seul fichier de plus : {last:?}");
    let content = mac.content(&doc);
    let saved = blank(&last);

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (1, 0), "{report:?}");
    assert_eq!(report.docs_received, 1);
    // « Mardi » est arrivé, « Mercredi » attend son fichier : le curseur s'arrête devant lui.
    assert_eq!(mac.texts(&doc).unwrap(), ["Lundi", "Mardi"]);
    let stopped = name(&mac.cursors());
    assert_eq!(stopped.len(), 1);
    assert_eq!(stopped[0], start + 1);
    assert_ne!(mac.content(&doc), content);

    // Toujours pas là : la page ne change pas, le curseur non plus.
    let content = mac.content(&doc);
    let again = mac.sync(root);
    assert_eq!((again.not_downloaded, again.docs_received), (1, 0), "{again:?}");
    assert_eq!(mac.content(&doc), content);
    assert_eq!(name(&mac.cursors()), stopped);

    download(&saved);
    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.docs_received), (0, 1), "{report:?}");
    assert_eq!(mac.texts(&doc).unwrap(), ["Lundi", "Mardi", "Mercredi"]);
    assert_eq!(name(&mac.cursors()), [stopped[0] + 1]);
}

/// Un fichier vraiment abîmé (octets changés), tronqué ou vide reste compté comme illisible ;
/// seul un fichier de zéros de taille non nulle est compté comme non téléchargé.
#[test]
fn un_fichier_abime_tronque_ou_vide_reste_illisible() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    let ids: Vec<String> = ["Zéros", "Abîmée", "Tronquée", "Vide"]
        .iter()
        .enumerate()
        .map(|(i, title)| pc.create(title, PageKind::Spreadsheet, json!({ "v": i })))
        .collect();
    pc.sync(root);
    let versions = files(&root.join("devices").join(&pc.id).join("pages"));
    assert_eq!(versions.len(), 4);
    // Chaque version, rangée sous un nom opaque, est retrouvée par son contenu.
    let path_of = |id: &str| -> PathBuf {
        let name = format!("{}.enc", pc.vault.file_name("page", id));
        versions.iter().find(|p| p.ends_with(&name)).unwrap().clone()
    };
    let mut saved = blank(&[path_of(&ids[0])]);
    for (id, damage) in ids[1..].iter().zip([
        (|b: &mut Vec<u8>| {
            let last = b.len() - 1;
            b[last] ^= 0xff;
        }) as fn(&mut Vec<u8>),
        |b| b.truncate(b.len() / 2),
        |b| b.clear(),
    ]) {
        let path = path_of(id);
        let bytes = std::fs::read(&path).unwrap();
        let mut damaged = bytes.clone();
        damage(&mut damaged);
        std::fs::write(&path, &damaged).unwrap();
        saved.push((path, bytes));
    }

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (1, 3), "{report:?}");
    assert_eq!(report.received, 0);
    assert!(ids.iter().all(|id| mac.content(id).is_none()));

    download(&saved);
    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable, report.received), (0, 0, 4));
}

/// Une fiche d'appareil abîmée (pas faite de zéros) montre aussi l'appareil comme présent mais
/// pas encore lu ; elle est comptée comme illisible.
#[test]
fn une_fiche_abimee_montre_l_appareil_pas_encore_lu() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    pc.sync(root);
    let card = root.join("devices").join(&pc.id).join("device.enc");
    let bytes = std::fs::read(&card).unwrap();
    let mut damaged = bytes.clone();
    damaged[10] ^= 0xff;
    std::fs::write(&card, &damaged).unwrap();
    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 1), "{report:?}");
    assert_eq!(report.unread_devices, std::slice::from_ref(&pc.id));
    assert!(report.devices.iter().all(|d| d.id != pc.id));

    std::fs::write(&card, &bytes).unwrap();
    let report = mac.sync(root);
    assert!(report.unread_devices.is_empty());
    assert!(report.devices.iter().any(|d| d.id == pc.id));
}

/// Les autres fichiers qu'un appareil dépose : une version nommée et les clés du journal intime.
/// Non téléchargés, ils sont comptés de même, et lus une fois arrivés.
#[test]
fn une_version_nommee_et_les_cles_du_journal_intime_sont_comptees_aussi() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    let page = pc.create("Devis", PageKind::Spreadsheet, json!({ "v": 1 }));
    pc.sync(root);
    mac.sync(root);
    {
        let store = pc.store.lock().unwrap();
        store
            .create_version(&page, VersionOrigin::Manual, Some("Envoyé au client"))
            .unwrap();
        store.journal_enable("une phrase longue et secrète", "fr").unwrap();
    }
    let own = root.join("devices").join(&pc.id);
    let before = files(&own);
    let report = pc.sync(root);
    assert_eq!(report.versions_sent, 1);
    let added: Vec<PathBuf> = files(&own)
        .into_iter()
        .filter(|f| !before.contains(f) && !f.ends_with("device.enc"))
        .collect();
    let names: Vec<String> = added.iter().map(|p| p.display().to_string()).collect();
    assert_eq!(added.len(), 2, "{names:?}");
    assert!(added.iter().any(|f| f.ends_with("journal-keys.enc")), "{names:?}");
    let saved = blank(&added);

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (2, 0), "{report:?}");
    assert_eq!(report.versions_received, 0);
    assert!(mac.store.lock().unwrap().journal_envelopes().unwrap().is_empty());

    download(&saved);
    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.versions_received), (0, 1), "{report:?}");
    assert!(!mac.store.lock().unwrap().journal_envelopes().unwrap().is_empty());
}

/// Une pièce jointe déjà ici n'est jamais relue depuis le coffre : sa copie du coffre, devenue
/// des zéros (le client l'a libérée), ne la remplace pas et ne la met pas de côté. Aucun fichier
/// non téléchargé n'est compté, puisqu'aucun n'est lu.
#[test]
fn une_piece_jointe_saine_n_est_ni_remplacee_ni_mise_de_cote() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    std::fs::write(pc.attachments.path().join("1b2c.pdf"), b"%PDF-1.7 facture").unwrap();
    pc.sync(root);
    assert_eq!(mac.sync(root).attachments_received, 1);
    let saved = blank(&files(&root.join("attachments")));
    for device in [&pc, &mac] {
        let report = device.sync(root);
        assert_eq!(
            (report.not_downloaded, report.unreadable, report.attachments_set_aside),
            (0, 0, 0),
            "{report:?}"
        );
        assert_eq!(
            std::fs::read(device.attachments.path().join("1b2c.pdf")).unwrap(),
            b"%PDF-1.7 facture"
        );
    }
    // Rien n'a été réécrit dans le coffre : la copie y est toujours des zéros.
    for (path, bytes) in &saved {
        assert_eq!(std::fs::read(path).unwrap(), vec![0u8; bytes.len()]);
    }
}

/// Les appareils pas encore lus sont rangés par identifiant ; un appareil sans fiche du tout n'y
/// est pas (comme avant : rien ne dit qu'il existe) ; la fiche abîmée de cet appareil ne le fait
/// pas passer pour un autre, elle est réécrite.
#[test]
fn les_appareils_pas_encore_lus_sont_ranges_et_seulement_eux() {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "phrase de test", true).unwrap();
    let key = vault.master_key();
    let root = folder.path();
    let devices: Vec<Device> = (1..=5).map(|n| Device::new(n, root, &key)).collect();
    for device in &devices {
        device.sync(root);
    }
    let card = |device: &Device| root.join("devices").join(&device.id).join("device.enc");
    // Fiches de 1 à 4 non téléchargées ; celle de 5 (cet appareil) abîmée.
    let saved = blank(&devices[..4].iter().map(card).collect::<Vec<_>>());
    let own = card(&devices[4]);
    let mut damaged = std::fs::read(&own).unwrap();
    damaged[8] ^= 0xff;
    std::fs::write(&own, &damaged).unwrap();
    // L'appareil 1 n'a plus de fiche du tout.
    std::fs::remove_file(card(&devices[0])).unwrap();

    let report = devices[4].sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (3, 1), "{report:?}");
    let expected: Vec<String> = devices[1..4].iter().map(|d| d.id.clone()).collect();
    assert_eq!(report.unread_devices, expected);
    assert_eq!(
        report.devices.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(),
        [devices[4].id.as_str()]
    );
    // Sa fiche est réécrite : au passage suivant, elle se lit.
    download(&saved[1..]);
    let report = devices[4].sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 0), "{report:?}");
    assert!(report.unread_devices.is_empty());
    assert_eq!(report.devices.len(), 4);
}

/// Abîme le premier fichier (dernier octet changé), tronque le deuxième de moitié et vide le
/// troisième. Rend les vrais octets, pour les rendre ensuite.
fn damage(paths: &[PathBuf]) -> Vec<(PathBuf, Vec<u8>)> {
    assert_eq!(paths.len(), 3);
    paths
        .iter()
        .zip([
            (|b: &mut Vec<u8>| {
                let last = b.len() - 1;
                b[last] ^= 0xff;
            }) as fn(&mut Vec<u8>),
            |b| b.truncate(b.len() / 2),
            |b| b.clear(),
        ])
        .map(|(path, damage)| {
            let bytes = std::fs::read(path).unwrap();
            let mut damaged = bytes.clone();
            damage(&mut damaged);
            std::fs::write(path, &damaged).unwrap();
            (path.clone(), bytes)
        })
        .collect()
}

/// Une pièce jointe du coffre abîmée, tronquée ou vide est illisible, pas « pas encore
/// téléchargée » : rien n'est écrit ici, et elle descend une fois rendue.
#[test]
fn une_piece_jointe_abimee_tronquee_ou_vide_reste_illisible() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    let ids = ["a1.pdf", "b2.pdf", "c3.pdf"];
    for id in ids {
        std::fs::write(pc.attachments.path().join(id), format!("%PDF-1.7 {id}")).unwrap();
    }
    assert_eq!(pc.sync(root).attachments_sent, 3);
    let paths: Vec<PathBuf> = ids
        .iter()
        .map(|id| {
            root.join("attachments")
                .join(format!("{}.enc", pc.vault.file_name("attachment", id)))
        })
        .collect();
    let saved = damage(&paths);

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 3), "{report:?}");
    assert_eq!(report.attachments_received, 0);
    assert!(files(mac.attachments.path()).is_empty());

    download(&saved);
    let report = mac.sync(root);
    assert_eq!(
        (report.not_downloaded, report.unreadable, report.attachments_received),
        (0, 0, 3),
        "{report:?}"
    );
    for id in ids {
        assert_eq!(
            std::fs::read(mac.attachments.path().join(id)).unwrap(),
            format!("%PDF-1.7 {id}").into_bytes()
        );
    }
}

/// Une version nommée abîmée, tronquée ou vide est illisible, pas « pas encore téléchargée », et
/// elle est reçue une fois rendue.
#[test]
fn une_version_nommee_abimee_tronquee_ou_vide_reste_illisible() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    let pages: Vec<String> = ["Devis", "Facture", "Avoir"]
        .iter()
        .enumerate()
        .map(|(i, title)| pc.create(title, PageKind::Spreadsheet, json!({ "v": i })))
        .collect();
    pc.sync(root);
    mac.sync(root);
    {
        let store = pc.store.lock().unwrap();
        for page in &pages {
            store
                .create_version(page, VersionOrigin::Manual, Some("Envoyé"))
                .unwrap();
        }
    }
    assert_eq!(pc.sync(root).versions_sent, 3);
    let versions = files(&root.join("devices").join(&pc.id).join("versions"));
    assert_eq!(versions.len(), 3, "{versions:?}");
    let saved = damage(&versions);

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 3), "{report:?}");
    assert_eq!(report.versions_received, 0);

    download(&saved);
    let report = mac.sync(root);
    assert_eq!(
        (report.not_downloaded, report.unreadable, report.versions_received),
        (0, 0, 3),
        "{report:?}"
    );
}

/// Une fiche d'appareil dont la lecture échoue sans que le système la dise sans données (ici, un
/// dossier à sa place : rien ne dépend des droits) n'est comptée ni illisible ni non téléchargée,
/// comme avant ; l'appareil est montré présent mais pas encore lu.
#[test]
fn une_fiche_que_la_lecture_n_atteint_pas_n_est_pas_comptee() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    pc.sync(root);
    let card = root.join("devices").join(&pc.id).join("device.enc");
    let bytes = std::fs::read(&card).unwrap();
    std::fs::remove_file(&card).unwrap();
    std::fs::create_dir(&card).unwrap();

    let report = mac.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 0), "{report:?}");
    assert_eq!(report.unread_devices, std::slice::from_ref(&pc.id));
    assert!(report.devices.iter().all(|d| d.id != pc.id));

    std::fs::remove_dir(&card).unwrap();
    std::fs::write(&card, &bytes).unwrap();
    let report = mac.sync(root);
    assert!(report.unread_devices.is_empty());
    assert!(report.devices.iter().any(|d| d.id == pc.id));
}

/// Une façon d'abîmer un fichier, et son nom.
type Damage = (&'static str, fn(&mut Vec<u8>));

/// Les trois façons dont un fichier lu peut ne pas se déchiffrer sans être fait de zéros : abîmé
/// (dernier octet changé), tronqué de moitié, vide.
const DAMAGES: [Damage; 3] = [
    ("abîmé", |b| {
        let last = b.len() - 1;
        b[last] ^= 0xff;
    }),
    ("tronqué", |b| b.truncate(b.len() / 2)),
    ("vide", |b| b.clear()),
];

/// Abîme le fichier, et rend ses vrais octets.
fn spoil(path: &Path, damage: fn(&mut Vec<u8>)) -> Vec<u8> {
    let bytes = std::fs::read(path).unwrap();
    let mut damaged = bytes.clone();
    damage(&mut damaged);
    std::fs::write(path, &damaged).unwrap();
    bytes
}

/// #662 (point 2 des « À décider » de #660) : les espaces d'un autre appareil qui ne se lisent pas
/// sont comptés parmi les fichiers illisibles, comme une version de page, et lus une fois rendus.
#[test]
fn des_espaces_illisibles_sont_comptes_puis_lus() {
    for (label, damage) in DAMAGES {
        let (folder, pc, mac) = setup();
        let root = folder.path();
        pc.store
            .lock()
            .unwrap()
            .create_space(NewSpace {
                name: "Travail".into(),
                ..NewSpace::default()
            })
            .unwrap();
        pc.sync(root);
        let spaces = root.join("devices").join(&pc.id).join("spaces.enc");
        let bytes = spoil(&spaces, damage);

        for _ in 0..2 {
            let report = mac.sync(root);
            assert_eq!(
                (report.unreadable, report.not_downloaded),
                (1, 0),
                "{label} : {report:?}"
            );
            assert!(!mac.space_names().contains(&"Travail".to_owned()), "{label}");
        }
        std::fs::write(&spaces, &bytes).unwrap();
        let report = mac.sync(root);
        assert_eq!(
            (report.unreadable, report.not_downloaded),
            (0, 0),
            "{label} : {report:?}"
        );
        assert!(mac.space_names().contains(&"Travail".to_owned()), "{label}");
    }
}

/// #662 (point 2) : les clés du journal intime d'un autre appareil qui ne se lisent pas sont
/// comptées de même, et lues une fois rendues.
#[test]
fn des_cles_du_journal_intime_illisibles_sont_comptees_puis_lues() {
    for (label, damage) in DAMAGES {
        let (folder, pc, mac) = setup();
        let root = folder.path();
        pc.store
            .lock()
            .unwrap()
            .journal_enable("une phrase longue et secrète", "fr")
            .unwrap();
        pc.sync(root);
        let keys = root.join("devices").join(&pc.id).join("journal-keys.enc");
        let bytes = spoil(&keys, damage);

        for _ in 0..2 {
            let report = mac.sync(root);
            assert_eq!(
                (report.unreadable, report.not_downloaded),
                (1, 0),
                "{label} : {report:?}"
            );
            assert!(
                mac.store.lock().unwrap().journal_envelopes().unwrap().is_empty(),
                "{label}"
            );
        }
        std::fs::write(&keys, &bytes).unwrap();
        let report = mac.sync(root);
        assert_eq!(
            (report.unreadable, report.not_downloaded),
            (0, 0),
            "{label} : {report:?}"
        );
        assert!(
            !mac.store.lock().unwrap().journal_envelopes().unwrap().is_empty(),
            "{label}"
        );
    }
}

/// #662 (point 2) : la liste des retraits de pièces jointes d'un autre appareil qui ne se lit pas
/// est comptée de même. Une fois rendue, le retrait est reçu : le fichier est mis de côté ici.
#[test]
fn une_liste_de_retraits_illisible_est_comptee_puis_lue() {
    for (label, damage) in DAMAGES {
        let (folder, pc, mac) = setup();
        let root = folder.path();
        let id = format!("{}.png", uuid::Uuid::new_v4());
        std::fs::write(pc.attachments.path().join(&id), b"image").unwrap();
        pc.sync(root);
        assert_eq!(mac.sync(root).attachments_received, 1, "{label}");
        // Le PC retire le fichier (mis de côté, puis retiré à l'échéance) : son passage publie la
        // liste de ses retraits.
        {
            let store = pc.store.lock().unwrap();
            let settled = Utc::now() + Duration::days(ORPHAN_AFTER_DAYS + 1);
            let aside = store
                .attachments_set_aside_at(pc.attachments.path(), std::slice::from_ref(&id), settled)
                .unwrap();
            assert_eq!(aside.ids, vec![id.clone()], "{label}");
            let purged = store
                .attachments_purge_due_at(pc.attachments.path(), settled + Duration::days(ASIDE_DAYS))
                .unwrap();
            assert_eq!(purged.removed, vec![id.clone()], "{label}");
        }
        pc.sync(root);
        let list = root.join("devices").join(&pc.id).join("attachments-removed.enc");
        let bytes = spoil(&list, damage);

        let report = mac.sync(root);
        assert_eq!(
            (report.unreadable, report.not_downloaded, report.attachments_set_aside),
            (1, 0, 0),
            "{label} : {report:?}"
        );
        std::fs::write(&list, &bytes).unwrap();
        let report = mac.sync(root);
        assert_eq!(
            (report.unreadable, report.not_downloaded, report.attachments_set_aside),
            (0, 0, 1),
            "{label} : {report:?}"
        );
    }
}

/// Un fichier posé dans `devices/`, qui n'est pas un dossier d'appareil, n'a ni espaces, ni clés,
/// ni liste de retraits : rien n'est compté pour lui.
#[test]
fn un_fichier_pose_parmi_les_dossiers_des_appareils_n_est_pas_compte() {
    let (folder, pc, mac) = setup();
    let root = folder.path();
    pc.sync(root);
    mac.sync(root);
    std::fs::write(root.join("devices").join("notes.txt"), "posé là à la main").unwrap();
    let report = mac.sync(root);
    assert_eq!((report.unreadable, report.not_downloaded), (0, 0), "{report:?}");
}
