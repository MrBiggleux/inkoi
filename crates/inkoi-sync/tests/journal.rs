//! Journal des mises à jour Yjs du coffre v2 (#100) : deux appareils, compactage, fichiers
//! incomplets ou déplacés.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, SqliteStore};
use inkoi_sync::{create_vault, sync, CompactPolicy, Cursors, Journal, SyncOptions, Vault};
use tempfile::TempDir;
use yrs::updates::decoder::Decode;
use yrs::{Doc, GetString, OffsetKind, Options, ReadTxn, StateVector, Text, Transact, Update};

const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DOC: &str = "page-1";

/// Un appareil : son document Yjs, ses curseurs de lecture.
struct Device {
    id: &'static str,
    doc: Doc,
    cursors: Cursors,
}

impl Device {
    fn new(id: &'static str, client: u64) -> Self {
        Self {
            id,
            // Positions en UTF-16, comme `yjs` côté interface (par défaut, `yrs` compte en octets).
            doc: Doc::with_options(Options {
                client_id: yrs::block::ClientID::new(client),
                offset_kind: OffsetKind::Utf16,
                ..Options::default()
            }),
            cursors: Cursors::default(),
        }
    }

    fn text(&self) -> String {
        let text = self.doc.get_or_insert_text("t");
        text.get_string(&self.doc.transact())
    }

    /// Modifie le texte et publie la mise à jour dans le journal.
    fn edit(&self, journal: &Journal, at: u32, insert: &str) -> u64 {
        let text = self.doc.get_or_insert_text("t");
        let update = {
            let mut txn = self.doc.transact_mut();
            text.insert(&mut txn, at, insert);
            txn.encode_update_v1()
        };
        journal.append(DOC, &update, 1).unwrap()
    }

    /// Lit le coffre et applique ce qui est arrivé.
    fn pull(&mut self, journal: &Journal) -> inkoi_sync::JournalRead {
        let read = journal.read_remote(&mut self.cursors).unwrap();
        for doc in &read.docs {
            assert_eq!(doc.doc_id, DOC);
            let mut txn = self.doc.transact_mut();
            txn.apply_update(Update::decode_v1(&doc.update).unwrap()).unwrap();
        }
        read
    }
}

fn vault(dir: &Path) -> Vault {
    create_vault(dir, "phrase de test", true).unwrap()
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.path().is_dir() {
                out.extend(files(&entry.path()));
            } else {
                out.push(entry.path());
            }
        }
    }
    out.sort();
    out
}

fn doc_dir(root: &Path, vault: &Vault, device: &str, doc: &str) -> PathBuf {
    root.join("devices")
        .join(device)
        .join("docs")
        .join(vault.file_name("doc", doc))
}

fn update_path(root: &Path, vault: &Vault, device: &str, seq: u64) -> PathBuf {
    doc_dir(root, vault, device, DOC).join(format!("{seq:016x}.enc"))
}

#[test]
fn concurrent_edits_of_two_devices_merge() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let (ja, jb) = (Journal::new(dir.path(), &vault, A), Journal::new(dir.path(), &vault, B));
    let (mut a, mut b) = (Device::new(A, 1), Device::new(B, 2));

    a.edit(&ja, 0, "Bonjour");
    b.pull(&jb);
    assert_eq!(b.text(), "Bonjour");

    // Modifications parallèles, sans passage entre les deux : aucune ne se perd.
    a.edit(&ja, 7, " le monde");
    b.edit(&jb, 0, "« ");
    b.edit(&jb, 9, " »");
    let ra = a.pull(&ja);
    let rb = b.pull(&jb);
    assert_eq!(a.text(), b.text());
    // Deux insertions au même endroit : Yjs les ordonne par appareil, la même façon partout.
    let merged = a.text();
    assert!(merged.starts_with("« Bonjour"), "{merged}");
    assert!(merged.contains(" le monde") && merged.contains(" »"), "{merged}");
    assert_eq!(merged.chars().count(), "« Bonjour le monde »".chars().count());
    assert_eq!(ra.docs[0].devices, vec![B.to_owned()]);
    assert_eq!((ra.unreadable, ra.missing, ra.newer), (0, 0, 0));
    assert_eq!(rb.docs.len(), 1);

    // Rien de neuf : aucun fichier déchiffré.
    let again = a.pull(&ja);
    assert!(again.docs.is_empty());
    assert_eq!(again.files_read, 0);

    // L'état publié par chaque appareil suffit à reconstruire le document.
    let rebuilt = Doc::new();
    {
        let mut txn = rebuilt.transact_mut();
        for journal in [&ja, &jb] {
            let state = journal.own_state(DOC).unwrap().unwrap();
            txn.apply_update(Update::decode_v1(&state).unwrap()).unwrap();
        }
    }
    let text = rebuilt.get_or_insert_text("t");
    assert_eq!(text.get_string(&rebuilt.transact()), a.text());
}

#[test]
fn compaction_keeps_the_document_and_shrinks_the_log() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let (ja, jb) = (Journal::new(dir.path(), &vault, A), Journal::new(dir.path(), &vault, B));
    let (a, mut b) = (Device::new(A, 1), Device::new(B, 2));
    let policy = CompactPolicy {
        max_updates: 10,
        max_bytes: u64::MAX,
    };

    // B lit une première partie, puis A écrit et compacte plusieurs fois.
    for i in 0..5 {
        a.edit(&ja, i, "x");
    }
    b.pull(&jb);
    let mut compactions = 0;
    for i in 5..95 {
        a.edit(&ja, i, if i % 2 == 0 { "y" } else { "z" });
        if let Some(c) = ja.compact(DOC, policy, 1).unwrap() {
            assert_eq!(c.seq, u64::from(i) + 1);
            compactions += 1;
        }
    }
    assert!(compactions >= 8, "{compactions} compactages");
    let log = files(&doc_dir(dir.path(), &vault, A, DOC));
    assert!(log.len() <= 10, "{} fichiers après compactage", log.len());
    assert_eq!(log.iter().filter(|p| file_name(p).starts_with('s')).count(), 1);

    // B, dont le curseur est antérieur au compactage, repart de l'instantané.
    let read = b.pull(&jb);
    assert_eq!((read.unreadable, read.missing), (0, 0));
    assert_eq!(b.text(), a.text());
    assert_eq!(b.text().len(), 95);

    // Un nouvel appareil lit tout depuis l'instantané et les mises à jour suivantes.
    let mut c = Device::new("cccccccccccccccccccccccccccccccc", 3);
    let jc = Journal::new(dir.path(), &vault, c.id);
    let read = c.pull(&jc);
    assert!(read.files_read <= log.len());
    assert_eq!(c.text(), a.text());

    // L'état de A n'a pas changé avec le compactage.
    let state = ja.own_state(DOC).unwrap().unwrap();
    let expected = a.doc.transact().encode_state_as_update_v1(&StateVector::default());
    let (left, right) = (Doc::new(), Doc::new());
    left.transact_mut()
        .apply_update(Update::decode_v1(&state).unwrap())
        .unwrap();
    right
        .transact_mut()
        .apply_update(Update::decode_v1(&expected).unwrap())
        .unwrap();
    assert_eq!(
        left.get_or_insert_text("t").get_string(&left.transact()),
        right.get_or_insert_text("t").get_string(&right.transact())
    );
}

#[test]
fn small_logs_are_not_compacted() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let ja = Journal::new(dir.path(), &vault, A);
    let a = Device::new(A, 1);
    a.edit(&ja, 0, "court");
    assert_eq!(ja.compact(DOC, CompactPolicy::default(), 1).unwrap(), None);
    // La taille compte aussi.
    let by_size = CompactPolicy {
        max_updates: 1000,
        max_bytes: 1,
    };
    let done = ja.compact(DOC, by_size, 1).unwrap().unwrap();
    assert_eq!((done.seq, done.merged, done.removed), (1, 1, 1));
    // Numéros toujours croissants après un compactage.
    assert_eq!(a.edit(&ja, 0, "!"), 2);
}

#[test]
fn incomplete_files_are_read_later() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let (ja, jb) = (Journal::new(dir.path(), &vault, A), Journal::new(dir.path(), &vault, B));
    let (a, mut b) = (Device::new(A, 1), Device::new(B, 2));
    a.edit(&ja, 0, "un ");
    a.edit(&ja, 3, "deux ");
    a.edit(&ja, 8, "trois");

    // Le client de synchronisation n'a copié que la moitié du n° 2.
    let second = update_path(dir.path(), &vault, A, 2);
    let full = std::fs::read(&second).unwrap();
    std::fs::write(&second, &full[..full.len() / 2]).unwrap();
    let read = b.pull(&jb);
    assert_eq!((read.unreadable, read.missing), (1, 0));
    assert_eq!(b.text(), "un ");

    std::fs::write(&second, &full).unwrap();
    let read = b.pull(&jb);
    assert_eq!(read.unreadable, 0);
    assert_eq!(b.text(), "un deux trois");
}

#[test]
fn a_missing_update_waits_for_its_file() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let (ja, jb) = (Journal::new(dir.path(), &vault, A), Journal::new(dir.path(), &vault, B));
    let (a, mut b) = (Device::new(A, 1), Device::new(B, 2));
    a.edit(&ja, 0, "a");
    a.edit(&ja, 1, "b");
    a.edit(&ja, 2, "c");

    // Le n° 2 n'est pas encore arrivé : on s'arrête au trou, le n° 3 attend.
    let second = update_path(dir.path(), &vault, A, 2);
    let held = dir.path().join("en-route");
    std::fs::rename(&second, &held).unwrap();
    let read = b.pull(&jb);
    assert_eq!((read.unreadable, read.missing), (0, 1));
    assert_eq!(b.text(), "a");

    std::fs::rename(&held, &second).unwrap();
    let read = b.pull(&jb);
    assert_eq!(read.missing, 0);
    assert_eq!(b.text(), "abc");
}

#[test]
fn displaced_or_renamed_files_are_refused() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let ja = Journal::new(dir.path(), &vault, A);
    let a = Device::new(A, 1);
    a.edit(&ja, 0, "secret");

    // Copié dans le dossier d'un autre document, d'un autre appareil, ou renuméroté.
    let source = update_path(dir.path(), &vault, A, 1);
    let other_doc = doc_dir(dir.path(), &vault, A, "page-2").join(format!("{:016x}.enc", 1));
    let other_device = update_path(dir.path(), &vault, B, 1);
    for target in [&other_doc, &other_device] {
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::copy(&source, target).unwrap();
    }
    let renumbered = update_path(dir.path(), &vault, A, 2);
    std::fs::copy(&source, &renumbered).unwrap();
    // Une mise à jour présentée comme un instantané.
    let as_snapshot = doc_dir(dir.path(), &vault, A, DOC).join(format!("s{:016x}.enc", 3));
    std::fs::copy(&source, &as_snapshot).unwrap();

    let mut c = Device::new("cccccccccccccccccccccccccccccccc", 3);
    let jc = Journal::new(dir.path(), &vault, c.id);
    let read = c.pull(&jc);
    // A/page-1 : n° 1 lu, n° 2 et l'instantané refusés ; A/page-2 et B/page-1 refusés.
    assert_eq!(read.unreadable, 4);
    assert_eq!(c.text(), "secret");
    assert_eq!(read.docs.len(), 1);
}

#[test]
fn another_vault_cannot_read_the_log() {
    let dir = TempDir::new().unwrap();
    let vault_a = vault(dir.path());
    let ja = Journal::new(dir.path(), &vault_a, A);
    Device::new(A, 1).edit(&ja, 0, "texte privé");

    let other = TempDir::new().unwrap();
    let vault_b = create_vault(other.path(), "autre phrase", true).unwrap();
    let jb = Journal::new(dir.path(), &vault_b, B);
    let read = jb.read_remote(&mut Cursors::default()).unwrap();
    assert!(read.docs.is_empty());

    // Ni le texte ni l'identifiant du document n'apparaissent dans le coffre.
    for file in files(&dir.path().join("devices")) {
        let data = std::fs::read(&file).unwrap();
        let name = file.to_string_lossy();
        assert!(!name.contains(DOC));
        for needle in [b"texte".as_slice(), DOC.as_bytes()] {
            assert!(!data.windows(needle.len()).any(|w| w == needle), "{name}");
        }
    }
}

#[test]
fn page_sync_ignores_the_documents_log() {
    let dir = TempDir::new().unwrap();
    let vault = vault(dir.path());
    let ja = Journal::new(dir.path(), &vault, A);
    Device::new(A, 1).edit(&ja, 0, "journal");

    // Un appareil synchronise ses pages (format 1) à côté du journal d'un autre.
    let db = dir.path().join("b.db");
    let store = Mutex::new(SqliteStore::open(&db).unwrap());
    store
        .lock()
        .unwrap()
        .create_page(NewPage {
            parent_id: None,
            title: "Page".into(),
            kind: PageKind::Document,
            icon: None,
        })
        .unwrap();
    let options = SyncOptions {
        root: dir.path(),
        vault: &vault,
        device: B,
        device_name: "B",
        attachments: None,
    };
    let report = sync(&store, &options).unwrap();
    assert_eq!((report.sent, report.unreadable), (1, 0));
    // Et le journal ignore les versions de pages.
    let mut b = Device::new(B, 2);
    let jb = Journal::new(dir.path(), &vault, B);
    let read = b.pull(&jb);
    assert_eq!(read.unreadable, 0);
    assert_eq!(b.text(), "journal");
}

fn file_name(path: &Path) -> String {
    path.file_name().unwrap().to_string_lossy().into_owned()
}
