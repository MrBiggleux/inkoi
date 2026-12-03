//! Déplacer ou copier le coffre (M2.5, #514) : copie contrôlée, changement de dossier sans
//! copier, ancien dossier. Plusieurs appareils (bases en mémoire) et des dossiers temporaires.

use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::adopt::{self, Adopted};
use inkoi_sync::record::{open_attachment, seal_attachment};
use inkoi_sync::relocate::{
    complete_vault, copy_vault, inspect_destination, remove_vault, uncovered_files, verify_vault, Completed, CopyHooks,
    CopyProgress, CopyStep, Destination, STAGING_PREFIX,
};
use inkoi_sync::{
    create_vault, is_vault, read_header, sync, CompactPolicy, Journal, SyncError, SyncOptions, SyncReport, Vault,
};
use serde_json::json;
use tempfile::TempDir;

const PASSPHRASE: &str = "cheval correct agrafe";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(n: u64, vault: Vault) -> Self {
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault,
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

    fn create(&self, title: &str, kind: PageKind, content: serde_json::Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap();
        tick();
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

    /// Un document à blocs avec son état Yjs : il passe par le journal du coffre.
    fn create_doc(&self, title: &str, text: &str) -> String {
        let id = self.create(title, PageKind::Document, doc(&[text]));
        self.store.lock().unwrap().doc_state(&id).unwrap();
        id
    }

    fn edit(&self, id: &str, content: serde_json::Value) {
        tick();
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

    /// Identifiant de la page de ce titre (un tableur : son contenu est libre).
    fn id_of(&self, title: &str) -> String {
        let (id, ..) = self.pages().into_iter().find(|(_, t, _)| t == title).unwrap();
        id
    }

    fn pages(&self) -> Vec<(String, String, serde_json::Value)> {
        let store = self.store.lock().unwrap();
        let mut pages: Vec<_> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .map(|s| {
                let page = store.get_page(&s.id).unwrap();
                (page.id, page.title, page.content)
            })
            .collect();
        pages.sort_by(|a, b| a.0.cmp(&b.0));
        pages
    }
}

fn tick() {
    std::thread::sleep(std::time::Duration::from_millis(5));
}

/// Deux appareils reliés au coffre `<dossier>/Inkoi`, avec des pages, un document et une pièce
/// jointe, tous synchronisés.
fn setup() -> (TempDir, PathBuf, Device, Device) {
    let dir = TempDir::new().unwrap();
    let root = dir.path().join("Inkoi");
    let vault = create_vault(&root, PASSPHRASE, true).unwrap();
    let key = vault.master_key();
    let header = read_header(&root).unwrap().unwrap();
    let a = Device::new(1, vault);
    let b = Device::new(2, Vault::from_key(&header, &key).unwrap());
    a.create("Courses", PageKind::Spreadsheet, json!({ "v": "pain" }));
    a.create_doc("Notes", "premier paragraphe");
    b.create("Budget", PageKind::Spreadsheet, json!({ "v": 12 }));
    std::fs::write(
        a.attachments.path().join("0123456789abcdef0123456789abcdef.png"),
        b"image",
    )
    .unwrap();
    // Jusqu'à ce que plus rien ne bouge : les deux appareils sont à jour.
    for _ in 0..3 {
        a.sync(&root);
        b.sync(&root);
    }
    assert_eq!(a.pages(), b.pages());
    assert_eq!(a.pages().len(), 3);
    (dir, root, a, b)
}

/// Tous les fichiers d'un dossier : chemin relatif, contenu.
fn tree(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    fn visit(dir: &Path, base: &Path, found: &mut BTreeMap<PathBuf, Vec<u8>>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let relative = base.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                visit(&entry.path(), &relative, found);
            } else {
                found.insert(relative, std::fs::read(entry.path()).unwrap());
            }
        }
    }
    let mut found = BTreeMap::new();
    visit(root, Path::new(""), &mut found);
    found
}

/// Noms des entrées d'un dossier, triés.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .flatten()
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn copy(source: &Path, dest: &Path, vault: &Vault) -> inkoi_sync::Result<inkoi_sync::relocate::CopyReport> {
    copy_vault(source, dest, vault, &CopyHooks::default())
}

/// Changer de dossier, dans l'ordre de l'application (`relocate_vault`, `switch_folder`) : la
/// destination est complétée depuis le dossier courant s'il est lisible, l'appareil y lit une
/// dernière fois les journaux des autres, puis son état est réaligné sur la destination, dans
/// une transaction.
fn relink(device: &Device, current: &Path, new: &Path) -> (Completed, Adopted) {
    let completed = complete_vault(current, new, &device.vault, &CopyHooks::default()).unwrap();
    if !completed.source_missing {
        let options = SyncOptions {
            root: current,
            vault: &device.vault,
            device: &device.id,
            device_name: "Appareil de test",
            attachments: None,
        };
        inkoi_sync::absorb_journals(&device.store, &options).unwrap();
    }
    adopt::heal_own_journals(&device.store, new, &device.vault, &device.id, &|_| {}).unwrap();
    let adoption = adopt::plan(&device.store, new, &device.vault, &device.id).unwrap();
    let adopted = device
        .store
        .lock()
        .unwrap()
        .transaction(|store| adoption.apply(store))
        .unwrap();
    (completed, adopted)
}

fn doc_json(paragraphs: &[&str]) -> serde_json::Value {
    let content: Vec<_> = paragraphs
        .iter()
        .map(|text| json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] }))
        .collect();
    json!({ "type": "doc", "content": content })
}

fn doc(paragraphs: &[&str]) -> serde_json::Value {
    doc_json(paragraphs)
}

/// Date de modification d'un fichier, décalée de `millis` par rapport à celle de `reference`.
fn set_date(path: &Path, reference: &Path, millis: i64) {
    let date = reference.metadata().unwrap().modified().unwrap();
    let shift = std::time::Duration::from_millis(millis.unsigned_abs());
    let date = if millis < 0 { date - shift } else { date + shift };
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(date)
        .unwrap();
}

/// Recule de `millis` la date de tous les fichiers d'un dossier : du temps a passé.
fn age(root: &Path, millis: i64) {
    for path in tree(root).keys() {
        set_date(&root.join(path), &root.join(path), -millis);
    }
}

/// Un fichier scellé de même longueur et d'un autre contenu.
fn scramble(path: &Path) {
    let mut bytes = std::fs::read(path).unwrap();
    for byte in bytes.iter_mut().skip(28) {
        *byte ^= 0x5a;
    }
    std::fs::write(path, bytes).unwrap();
}

/// Critère d'acceptation : après un déplacement, le passage suivant ne republie rien, et l'autre
/// appareil, une fois relié au nouveau dossier, ne voit ni appareil en double ni page revenue.
#[test]
fn apres_un_deplacement_rien_n_est_republie() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Disque").join("Inkoi");
    std::fs::create_dir_all(new.parent().unwrap()).unwrap();

    let report = copy(&old, &new, &a.vault).unwrap();
    let copied = tree(&new);
    assert_eq!(copied, tree(&old), "copie différente de l'original");
    assert_eq!(report.files as usize, copied.len());
    assert_eq!(report.bytes as usize, copied.values().map(Vec::len).sum::<usize>());
    // Chaque fichier garde sa date : l'état de synchronisation le reconnaît sans le relire.
    for path in copied.keys() {
        let date = |root: &Path| root.join(path).metadata().unwrap().modified().unwrap();
        assert_eq!(date(&new), date(&old), "{}", path.display());
    }

    // L'appareil qui a déplacé le coffre : même identifiant, même état, rien à renvoyer.
    let pages = a.pages();
    let next = a.sync(&new);
    assert_eq!(
        (next.sent, next.docs_sent, next.attachments_sent, next.versions_sent),
        (0, 0, 0, 0)
    );
    assert_eq!((next.received, next.docs_received, next.deleted), (0, 0, 0));
    assert!(next.conflicts.is_empty() && next.changed.is_empty());
    assert_eq!(tree(&new), copied, "le passage a écrit dans le coffre");
    assert_eq!(a.pages(), pages);

    // L'autre appareil s'y relie sans copier : rien à reprendre, rien à renvoyer.
    assert_eq!(inspect_destination(&new, b.vault.id()).unwrap(), Destination::SameVault);
    let (completed, adopted) = relink(&b, &old, &new);
    assert_eq!((completed.files, completed.source_missing), (0, false));
    assert_eq!(adopted, Adopted::default(), "le dossier a tout : rien à publier");
    let next = b.sync(&new);
    assert_eq!((next.sent, next.docs_sent, next.received, next.deleted), (0, 0, 0, 0));
    assert_eq!(tree(&new), copied);
    // Ni appareil en double, ni page revenue.
    let mut devices: Vec<&str> = next.devices.iter().map(|d| d.id.as_str()).collect();
    devices.sort();
    assert_eq!(devices, [a.id.as_str(), b.id.as_str()]);
    assert_eq!(names(&new.join("devices")), [a.id.clone(), b.id.clone()]);
    assert_eq!(b.pages(), pages);

    // La synchronisation continue dans le nouveau dossier ; l'ancien n'a pas bougé.
    let before = tree(&old);
    let id = a.id_of("Courses");
    a.edit(&id, json!({ "v": "pain, lait" }));
    assert_eq!(a.sync(&new).sent, 1);
    assert_eq!(b.sync(&new).received, 1);
    assert_eq!(a.pages(), b.pages());
    assert_eq!(tree(&old), before);
}

/// Un appareil qui a encore écrit dans l'ancien dossier après la copie : en changeant de dossier,
/// ses fichiers suivent. Sans cela, son état les tiendrait pour publiés et personne ne les aurait.
#[test]
fn les_ecritures_d_apres_la_copie_suivent_l_appareil() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();

    let id = b.id_of("Budget");
    b.edit(&id, json!({ "v": "modifié après la copie" }));
    let extra = b.create_doc("Écrit après", "texte");
    b.sync(&old);
    b.sync(&old);

    // Le nouveau dossier ne les a pas : l'appareil qui a déplacé le coffre ne reçoit rien.
    assert_eq!(a.sync(&new).received, 0);
    let (completed, adopted) = relink(&b, &old, &new);
    assert!(completed.files >= 2, "{completed:?}");
    // Le nouveau dossier a maintenant tout ce que l'appareil a publié : rien à republier.
    assert_eq!(adopted, Adopted::default());
    // Seuls les fichiers de cet appareil étaient en retard ; ceux que le nouveau dossier avait
    // déjà ne sont pas réécrits, et une seconde complétion ne trouve plus rien.
    let own = Path::new("devices").join(&b.id);
    let foreign = |root: &Path| -> BTreeMap<PathBuf, Vec<u8>> {
        tree(root)
            .into_iter()
            .filter(|(path, _)| !path.starts_with(&own))
            .collect()
    };
    assert_eq!(foreign(&new), foreign(&old));
    let again = complete_vault(&old, &new, &b.vault, &CopyHooks::default()).unwrap();
    assert_eq!(again, Completed::default());

    assert_eq!(b.sync(&new).sent, 0, "rien à republier : les fichiers ont suivi");
    let report = a.sync(&new);
    assert_eq!(report.received, 2, "{report:?}");
    a.sync(&new);
    assert_eq!(a.pages(), b.pages());
    assert!(a.pages().iter().any(|(page, ..)| *page == extra));
}

/// Critère d'acceptation : une copie faite sur un support externe se reprend sur un autre
/// ordinateur avec la phrase secrète, par « Rejoindre ».
#[test]
fn une_copie_se_reprend_avec_la_phrase_secrete() {
    let (dir, old, a, _) = setup();
    let usb = dir.path().join("Clé USB").join("Inkoi");
    std::fs::create_dir_all(usb.parent().unwrap()).unwrap();
    copy(&old, &usb, &a.vault).unwrap();

    let header = read_header(&usb).unwrap().unwrap();
    assert_eq!(header, read_header(&old).unwrap().unwrap());
    assert!(matches!(
        Vault::unlock(&header, "mauvaise phrase"),
        Err(SyncError::WrongPassphrase)
    ));
    // Un appareil neuf : nouvel identifiant, base vide, la phrase pour seule clé.
    let other = Device::new(3, Vault::unlock(&header, PASSPHRASE).unwrap());
    let report = other.sync(&usb);
    assert_eq!(report.received, 3);
    other.sync(&usb);
    assert_eq!(other.pages(), a.pages());
    assert!(other
        .attachments
        .path()
        .join("0123456789abcdef0123456789abcdef.png")
        .is_file());
}

/// La destination : libre, ce coffre, un autre coffre, autre chose. Copier par-dessus un coffre
/// ou dans un dossier occupé est refusé sans rien y écrire.
#[test]
fn un_autre_coffre_dans_la_destination_est_refuse() {
    let (dir, old, a, _) = setup();
    let id = a.vault.id();

    let absent = dir.path().join("Absent");
    assert_eq!(inspect_destination(&absent, id).unwrap(), Destination::Free);
    let empty = dir.path().join("Vide");
    std::fs::create_dir_all(&empty).unwrap();
    std::fs::write(empty.join(".DS_Store"), b"x").unwrap();
    assert_eq!(inspect_destination(&empty, id).unwrap(), Destination::Free);
    assert_eq!(inspect_destination(&old, id).unwrap(), Destination::SameVault);

    let other = dir.path().join("Autre");
    let other_vault = create_vault(&other, "une autre phrase", true).unwrap();
    assert_eq!(inspect_destination(&other, id).unwrap(), Destination::OtherVault);
    let occupied = dir.path().join("Photos");
    std::fs::create_dir_all(&occupied).unwrap();
    std::fs::write(occupied.join("vacances.jpg"), b"x").unwrap();
    assert_eq!(inspect_destination(&occupied, id).unwrap(), Destination::Occupied);
    let broken = dir.path().join("Abîmé");
    std::fs::create_dir_all(&broken).unwrap();
    std::fs::write(broken.join(inkoi_sync::HEADER_FILE), b"{").unwrap();
    assert_eq!(inspect_destination(&broken, id).unwrap(), Destination::Occupied);

    for (dest, expected) in [(&other, "coffre"), (&occupied, "occupé"), (&broken, "occupé")] {
        let before = tree(dest);
        let error = copy(&old, dest, &a.vault).unwrap_err();
        match expected {
            "coffre" => assert!(matches!(error, SyncError::VaultExists), "{error}"),
            _ => assert!(matches!(error, SyncError::DestinationNotEmpty), "{error}"),
        }
        assert_eq!(tree(dest), before);
        assert_eq!(names(dir.path()).iter().filter(|n| n.starts_with('.')).count(), 0);
    }
    // Copier sur une copie de ce même coffre : refusé aussi (rien n'y est remplacé).
    let copy_dir = dir.path().join("Copie");
    copy(&old, &copy_dir, &a.vault).unwrap();
    assert!(matches!(copy(&old, &copy_dir, &a.vault), Err(SyncError::VaultExists)));

    // Se relier à un autre coffre : refusé, avec la clé pour juge.
    assert!(matches!(verify_vault(&other, &a.vault), Err(SyncError::VaultDifferent)));
    assert!(matches!(
        complete_vault(&old, &other, &a.vault, &CopyHooks::default()),
        Err(SyncError::VaultDifferent)
    ));
    assert!(matches!(
        adopt::plan(&a.store, &other, &a.vault, &a.id),
        Err(SyncError::VaultDifferent)
    ));
    // Un identifiant d'appareil qui n'en est pas un ne lit rien dans le coffre.
    assert!(matches!(
        adopt::plan(&a.store, &old, &a.vault, "../ailleurs"),
        Err(SyncError::Corrupt(_))
    ));
    // Même identifiant recopié dans l'en-tête d'un autre coffre : la clé ne relit pas le texte
    // de contrôle.
    let mut forged = read_header(&other).unwrap().unwrap();
    forged.vault = id.to_owned();
    std::fs::write(
        other.join(inkoi_sync::HEADER_FILE),
        serde_json::to_vec(&forged).unwrap(),
    )
    .unwrap();
    assert_eq!(inspect_destination(&other, id).unwrap(), Destination::SameVault);
    assert!(matches!(verify_vault(&other, &a.vault), Err(SyncError::VaultDifferent)));
    assert!(verify_vault(&other, &other_vault).is_err());
    verify_vault(&copy_dir, &a.vault).unwrap();
}

/// Place libre de la destination vérifiée avant de copier : rien n'est créé si elle manque. Une
/// place que le système ne sait pas dire ne bloque pas.
#[test]
fn la_place_libre_est_verifiee_avant_de_copier() {
    let (dir, old, a, _) = setup();
    let dest = dir.path().join("Plein").join("Inkoi");
    let size: usize = tree(&old).values().map(Vec::len).sum();
    let asked = Mutex::new(Vec::new());
    let hooks = CopyHooks {
        free_space: &|path| {
            asked.lock().unwrap().push(path.to_path_buf());
            Ok(size as u64)
        },
        ..CopyHooks::default()
    };
    match copy_vault(&old, &dest, &a.vault, &hooks) {
        Err(SyncError::NoRoom { needed, available }) => {
            assert_eq!(available, size as u64);
            assert!(needed > size as u64);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(*asked.lock().unwrap(), [dest.parent().unwrap().to_path_buf()]);
    assert!(names(dest.parent().unwrap()).is_empty(), "rien ne doit être écrit");

    let unknown = CopyHooks {
        free_space: &|_| Err(std::io::Error::other("inconnue")),
        ..CopyHooks::default()
    };
    copy_vault(&old, &dest, &a.vault, &unknown).unwrap();
    assert_eq!(tree(&dest), tree(&old));
}

/// Support retiré ou réseau coupé en cours de copie, et annulation : la copie partielle est
/// retirée, le coffre d'origine n'a pas bougé, et l'avancement a suivi.
#[test]
fn une_copie_interrompue_est_retiree() {
    let (dir, old, a, _) = setup();
    let parent = dir.path().join("Externe");
    let dest = parent.join("Inkoi");
    let before = tree(&old);

    let unplugged = CopyHooks {
        step: &|step| match step {
            CopyStep::File(2) => Err(std::io::Error::other("support retiré").into()),
            _ => Ok(()),
        },
        ..CopyHooks::default()
    };
    assert!(matches!(
        copy_vault(&old, &dest, &a.vault, &unplugged),
        Err(SyncError::Io(_))
    ));
    assert!(
        names(&parent).is_empty(),
        "copie partielle restée : {:?}",
        names(&parent)
    );

    let seen = Mutex::new(Vec::<CopyProgress>::new());
    let files = AtomicU64::new(0);
    let cancelled = CopyHooks {
        progress: &|progress| {
            files.store(progress.files_done, Ordering::SeqCst);
            seen.lock().unwrap().push(progress);
        },
        cancelled: &|| files.load(Ordering::SeqCst) >= 3,
        ..CopyHooks::default()
    };
    assert!(matches!(
        copy_vault(&old, &dest, &a.vault, &cancelled),
        Err(SyncError::Cancelled)
    ));
    assert!(names(&parent).is_empty());
    assert_eq!(tree(&old), before);
    let seen = seen.into_inner().unwrap();
    assert_eq!(seen[0].files_done, 0);
    assert_eq!(seen[0].files_total as usize, before.len());
    assert_eq!(seen.last().unwrap().files_done, 3);
    assert!(seen.windows(2).all(|w| w[0].bytes_done <= w[1].bytes_done));

    // Une copie menée au bout annonce tout, puis le contrôle.
    let seen = Mutex::new(Vec::<CopyProgress>::new());
    let complete = CopyHooks {
        progress: &|progress| seen.lock().unwrap().push(progress),
        ..CopyHooks::default()
    };
    let report = copy_vault(&old, &dest, &a.vault, &complete).unwrap();
    let last = *seen.lock().unwrap().last().unwrap();
    assert!(last.verifying);
    assert_eq!((last.files_done, last.bytes_done), (report.files, report.bytes));
    assert_eq!((last.files_total, last.bytes_total), (report.files, report.bytes));
}

/// Critère d'acceptation : arrêt brutal à chaque étape de la copie (panique : aucun nettoyage ne
/// tourne). La destination n'est jamais un coffre incomplet : absente, ou complète. La copie
/// suivante retire ce qui restait et aboutit.
#[test]
fn un_arret_brutal_ne_laisse_jamais_un_coffre_incomplet() {
    let (dir, old, a, _) = setup();
    let before = tree(&old);
    let last = before.len() as u64 - 1;
    let steps = [
        CopyStep::Started,
        CopyStep::File(0),
        CopyStep::File(last / 2),
        // Avant l'en-tête, copié en dernier.
        CopyStep::File(last),
        CopyStep::Copied,
        CopyStep::Verified,
    ];
    for (n, stop) in steps.into_iter().enumerate() {
        let parent = dir.path().join(format!("essai-{n}"));
        let dest = parent.join("Inkoi");
        let hooks = CopyHooks {
            step: &|step| {
                if step == stop {
                    panic!("arrêt brutal simulé");
                }
                Ok(())
            },
            ..CopyHooks::default()
        };
        let stopped = catch_unwind(AssertUnwindSafe(|| copy_vault(&old, &dest, &a.vault, &hooks)));
        assert!(stopped.is_err(), "{stop:?}");
        // Rien à la place attendue ; ce qui reste est caché et n'est un coffre pour personne.
        assert!(!dest.exists(), "{stop:?}");
        assert!(!is_vault(&dest), "{stop:?}");
        let left = names(&parent);
        assert_eq!(left.len(), 1, "{stop:?} : {left:?}");
        assert!(left[0].starts_with(STAGING_PREFIX), "{stop:?} : {left:?}");
        // L'en-tête est copié en dernier : avant lui, même le dossier d'attente n'est pas un coffre.
        if matches!(stop, CopyStep::Started | CopyStep::File(_)) {
            assert!(!is_vault(&parent.join(&left[0])), "{stop:?}");
        }
        assert_eq!(inspect_destination(&dest, a.vault.id()).unwrap(), Destination::Free);
        assert_eq!(tree(&old), before, "{stop:?}");

        copy(&old, &dest, &a.vault).unwrap();
        assert_eq!(names(&parent), ["Inkoi"], "{stop:?}");
        assert_eq!(tree(&dest), before, "{stop:?}");
    }

    // Arrêt juste après la mise en place : la destination est un coffre complet, rien ne traîne.
    let parent = dir.path().join("essai-place");
    let dest = parent.join("Inkoi");
    let hooks = CopyHooks {
        step: &|step| {
            if step == CopyStep::Placed {
                panic!("arrêt brutal simulé");
            }
            Ok(())
        },
        ..CopyHooks::default()
    };
    assert!(catch_unwind(AssertUnwindSafe(|| copy_vault(&old, &dest, &a.vault, &hooks))).is_err());
    assert_eq!(names(&parent), ["Inkoi"]);
    verify_vault(&dest, &a.vault).unwrap();
    assert_eq!(tree(&dest), before);
}

/// Le contrôle de la copie : un fichier manquant ou tronqué, ou un en-tête qui n'est pas celui de
/// ce coffre, la font refuser et retirer.
#[test]
fn le_controle_refuse_une_copie_differente() {
    let (dir, old, a, _) = setup();
    let other = dir.path().join("Autre");
    create_vault(&other, "une autre phrase", true).unwrap();
    let parent = dir.path().join("Externe");
    let dest = parent.join("Inkoi");
    let staging = || parent.join(&names(&parent)[0]);
    let page = |root: &Path| -> PathBuf {
        let pages = root.join("devices").join(&a.id).join("pages");
        pages.join(&names(&pages)[0])
    };

    type Damage<'a> = &'a (dyn Fn() + Sync);
    let missing: Damage = &|| std::fs::remove_file(page(&staging())).unwrap();
    let truncated: Damage = &|| std::fs::write(page(&staging()), b"court").unwrap();
    let added: Damage = &|| std::fs::write(staging().join("devices").join("intrus.enc"), b"x").unwrap();
    let header: Damage = &|| {
        std::fs::copy(
            other.join(inkoi_sync::HEADER_FILE),
            staging().join(inkoi_sync::HEADER_FILE),
        )
        .unwrap();
    };
    for (name, damage, wrong_vault) in [
        ("manquant", missing, false),
        ("tronqué", truncated, false),
        ("en trop", added, false),
        ("en-tête", header, true),
    ] {
        let hooks = CopyHooks {
            step: &|step| {
                if step == CopyStep::Copied {
                    damage();
                }
                Ok(())
            },
            ..CopyHooks::default()
        };
        let error = copy_vault(&old, &dest, &a.vault, &hooks).unwrap_err();
        if wrong_vault {
            assert!(matches!(error, SyncError::VaultDifferent), "{name} : {error}");
        } else {
            assert!(matches!(error, SyncError::CopyMismatch(_)), "{name} : {error}");
        }
        assert!(names(&parent).is_empty(), "{name}");
    }
}

/// Destination déjà là, vide à part le dossier de service d'un outil de synchronisation : la
/// copie s'y installe sans y toucher.
#[test]
fn une_destination_vide_garde_ses_fichiers_caches() {
    let (dir, old, a, _) = setup();
    let dest = dir.path().join("Syncthing").join("Inkoi");
    std::fs::create_dir_all(dest.join(".stfolder")).unwrap();
    std::fs::write(dest.join(".DS_Store"), b"finder").unwrap();
    copy(&old, &dest, &a.vault).unwrap();
    assert!(dest.join(".stfolder").is_dir());
    assert_eq!(std::fs::read(dest.join(".DS_Store")).unwrap(), b"finder");
    let mut copied = tree(&dest);
    copied.remove(Path::new(".DS_Store"));
    assert_eq!(copied, tree(&old));
    assert_eq!(names(dest.parent().unwrap()), ["Inkoi"]);
    // Les fichiers cachés de l'original (temporaires, dossiers de service) ne sont pas copiés.
    std::fs::write(old.join(".notylus-sync.json.tmp"), b"x").unwrap();
    std::fs::create_dir_all(old.join(".sync")).unwrap();
    std::fs::write(old.join(".sync").join("etat"), b"x").unwrap();
    let again = dir.path().join("Encore");
    copy(&old, &again, &a.vault).unwrap();
    assert_eq!(tree(&again), copied);
}

/// L'ancien dossier n'est jamais retiré d'office ; à la demande, il ne l'est que si le nouveau
/// contient tout ce qu'il contient.
#[test]
fn l_ancien_dossier_ne_part_que_s_il_est_couvert() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    assert!(is_vault(&old), "la copie ne retire rien");
    assert_eq!(uncovered_files(&old, &new, &a.vault).unwrap().total, 0);

    // Un autre appareil écrit encore dans l'ancien dossier : il n'est pas retiré.
    let id = b.id_of("Budget");
    b.edit(&id, json!({ "v": "encore dans l'ancien dossier" }));
    b.sync(&old);
    let before = tree(&old);
    let missing = uncovered_files(&old, &new, &a.vault).unwrap();
    assert!(missing.total >= 1);
    assert!(missing
        .sample
        .iter()
        .all(|path| path.starts_with(&format!("devices/{}/", b.id))));
    match remove_vault(&old, &new, &a.vault, &CopyHooks::default()) {
        Err(SyncError::FolderAhead(found)) => assert_eq!(found, missing),
        other => panic!("{other:?}"),
    }
    assert_eq!(tree(&old), before, "rien ne doit être retiré");

    // Refus qui ne dépendent pas du contenu : même dossier, autre coffre d'un côté ou de l'autre.
    let other = dir.path().join("Autre");
    create_vault(&other, "une autre phrase", true).unwrap();
    assert!(matches!(
        remove_vault(&new, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::SameFolder)
    ));
    assert!(matches!(
        remove_vault(&old, &other, &a.vault, &CopyHooks::default()),
        Err(SyncError::VaultDifferent)
    ));
    assert!(matches!(
        remove_vault(&other, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::VaultDifferent)
    ));
    assert!(matches!(
        remove_vault(&dir.path().join("Absent"), &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::NotAVault)
    ));
    assert_eq!(tree(&old), before);
    assert!(is_vault(&other));

    // L'appareil relié au nouveau dossier, la synchronisation y continue : fichiers réécrits et
    // journal compacté dans le nouveau ne retiennent pas l'ancien.
    relink(&b, &old, &new);
    b.sync(&new);
    a.sync(&new);
    // Du temps passe : ce qui se réécrit ensuite dans le nouveau dossier (la fiche d'un appareil,
    // une page) y est nettement plus récent, et ne retient pas l'ancien.
    age(&old, 10_000);
    age(&new, 10_000);
    tick();
    a.edit(&id, json!({ "v": "depuis le nouveau dossier" }));
    a.sync(&new);
    b.sync(&new);
    assert_eq!(uncovered_files(&old, &new, &a.vault).unwrap().total, 0);
    std::fs::create_dir_all(old.join(".stfolder")).unwrap();
    std::fs::write(old.join(".DS_Store"), b"x").unwrap();
    let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert_eq!(removed.files as usize, before.len());
    // Le dossier de service de l'outil de synchronisation reste, donc le dossier aussi.
    assert!(removed.folder_kept);
    assert_eq!(names(&old), [".DS_Store", ".stfolder"]);
    assert!(!is_vault(&old));
    assert_eq!(a.pages(), b.pages());
    assert_eq!(a.sync(&new).sent, 0);
}

/// Un dossier dont il ne reste rien est retiré lui aussi ; un fichier de journal compacté depuis
/// dans le nouveau dossier ne retient pas l'ancien, parce que l'instantané le contient.
#[test]
fn l_ancien_dossier_vide_disparait() {
    let (dir, old, a, _) = setup();
    let notes = a.id_of("Notes");
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let docs = Path::new("devices").join(&a.id).join("docs");
    let doc = docs.join(a.vault.file_name("doc", &notes));
    let update = doc.join("0000000000000001.enc");
    assert!(old.join(&update).is_file(), "{:?}", names(&old.join(&doc)));
    let slash = update.to_string_lossy().replace('\\', "/");

    // La mise à jour manque au nouveau dossier, et rien d'autre n'y porte son contenu : elle
    // retient l'ancien. Un fichier qui porte son numéro sans se lire n'y change rien.
    let saved = std::fs::read(new.join(&update)).unwrap();
    std::fs::remove_file(new.join(&update)).unwrap();
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    std::fs::write(new.join(&doc).join("s0000000000000001.enc"), b"instantane").unwrap();
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    std::fs::remove_file(new.join(&doc).join("s0000000000000001.enc")).unwrap();
    std::fs::write(new.join(&update), saved).unwrap();

    // a écrit dans le nouveau dossier, où son journal est compacté : la mise à jour n° 1 n'y est
    // plus, l'instantané la contient.
    age(&old, 10_000);
    age(&new, 10_000);
    a.edit(&notes, doc_json(&["premier paragraphe", "second paragraphe"]));
    assert_eq!(a.sync(&new).docs_sent, 1);
    let policy = CompactPolicy {
        max_updates: 1,
        ..CompactPolicy::default()
    };
    Journal::new(&new, &a.vault, &a.id)
        .compact(&notes, policy, 1)
        .unwrap()
        .unwrap();
    assert!(!new.join(&update).exists(), "{:?}", names(&new.join(&doc)));
    assert!(uncovered().is_empty(), "{:?}", uncovered());

    std::fs::write(old.join(format!(".device.enc.{}.tmp", "0".repeat(32))), b"x").unwrap();
    let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!removed.folder_kept);
    assert!(!old.exists());
}

/* Relecture de la PR 550 : les sondes qui échouaient, devenues des essais. */

/// Sonde B (1a) : relier à une copie plus ancienne quand l'ancien dossier a disparu. Ce que
/// l'appareil a publié après la copie n'y est pas : il le publie de nouveau, et rien d'autre.
#[test]
fn relier_a_une_copie_ancienne_sans_l_ancien_dossier_republie_ce_qui_manque() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let id = b.id_of("Budget");
    b.edit(&id, json!({ "v": "publié après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    std::fs::remove_dir_all(&old).unwrap();

    let (completed, adopted) = relink(&b, &old, &usb);
    assert!(completed.source_missing);
    assert_eq!(adopted, Adopted { pages: 1, docs: 0 });
    let (completed, adopted) = relink(&a, &old, &usb);
    assert!(completed.source_missing);
    assert_eq!(adopted, Adopted::default(), "a n'a rien publié depuis la copie");

    let sent = b.sync(&usb);
    assert_eq!((sent.sent, sent.docs_sent), (1, 0), "seule la page qui manquait repart");
    assert_eq!(a.sync(&usb).received, 1);
    for _ in 0..2 {
        assert_eq!(b.sync(&usb).sent, 0);
        assert_eq!(a.sync(&usb).sent, 0);
    }
    assert_eq!(a.pages(), b.pages(), "la modification de b n'atteint jamais a");
    assert_eq!(a.pages().iter().filter(|(page, ..)| *page == id).count(), 1);
    // Ni conflit, ni copie « (version en conflit) » : la version republiée prolonge l'ancienne.
    assert_eq!(a.pages().len(), 3);
}

/// Même scénario pour un document tenu en Yjs, dont le texte passe par le journal ; et pour un
/// appareil dont les curseurs dépassent ce que le nouveau dossier contient.
#[test]
fn relier_a_une_copie_ancienne_republie_aussi_le_journal_des_documents() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();

    // Après la copie : a écrit dans le document, b le reçoit dans l'ancien dossier.
    a.edit(&notes, doc(&["premier paragraphe", "écrit après la copie"]));
    assert_eq!(a.sync(&old).docs_sent, 1);
    assert_eq!(b.sync(&old).docs_received, 1);
    // Puis a écrit encore, sans avoir pu synchroniser : l'ancien dossier a disparu.
    a.edit(
        &notes,
        doc(&["premier paragraphe", "écrit après la copie", "jamais publié"]),
    );
    std::fs::remove_dir_all(&old).unwrap();

    let (_, adopted) = relink(&a, &old, &usb);
    assert_eq!(adopted, Adopted { pages: 0, docs: 1 });
    assert_eq!(a.sync(&usb).docs_sent, 1);
    // b a déjà lu deux mises à jour de a dans l'ancien dossier ; le nouveau range autrement ce
    // que a vient d'y publier. Ses curseurs repartent de zéro : il relit tout, sans rien perdre.
    let (_, adopted) = relink(&b, &old, &usb);
    assert_eq!(adopted, Adopted::default());
    let report = b.sync(&usb);
    assert_eq!((report.sent, report.docs_sent), (0, 0));
    a.sync(&usb);
    assert_eq!(a.pages(), b.pages());
    let text = serde_json::to_string(&b.pages()).unwrap();
    assert!(text.contains("jamais publié"), "{text}");
    assert_eq!(
        text.matches("écrit après la copie").count(),
        1,
        "texte en double : {text}"
    );
}

/// Sonde F (1b) : « déplacer » vers une clé qui porte déjà une copie plus ancienne. La
/// destination est complétée depuis le dossier courant, pour tous les appareils : un appareil
/// qui la rejoint reçoit la page qu'un autre a publiée depuis la sauvegarde.
#[test]
fn deplacer_sur_une_copie_ancienne_la_complete_pour_tous_les_appareils() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    b.create(
        "Écrite par b après la sauvegarde",
        PageKind::Spreadsheet,
        json!({ "v": 1 }),
    );
    b.sync(&old);
    a.sync(&old);
    assert_eq!(a.pages().len(), 4);
    assert_eq!(inspect_destination(&usb, a.vault.id()).unwrap(), Destination::SameVault);

    let (completed, adopted) = relink(&a, &old, &usb);
    assert!(completed.files >= 1 && completed.bytes > 0, "{completed:?}");
    assert_eq!(adopted, Adopted::default(), "complétée, la destination a tout");
    // Tout ce que l'ancien dossier contient est maintenant dans le nouveau, à l'identique.
    let (before, after) = (tree(&old), tree(&usb));
    assert!(before.iter().all(|(path, data)| after.get(path) == Some(data)));
    assert_eq!(a.sync(&usb).sent, 0);

    let header = read_header(&usb).unwrap().unwrap();
    let c = Device::new(3, Vault::unlock(&header, PASSPHRASE).unwrap());
    c.sync(&usb);
    c.sync(&usb);
    assert_eq!(c.pages(), a.pages(), "c ne reçoit pas la page de b que a possède");
}

/// Sonde F sans l'ancien dossier : l'appareil qui a reçu la page d'un autre, et se relie à une
/// copie qui ne l'a pas, la publie lui-même. Elle n'est perdue pour personne.
#[test]
fn une_page_recue_que_la_copie_n_a_pas_est_republiee_par_qui_la_possede() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let late = b.create(
        "Écrite par b après la sauvegarde",
        PageKind::Spreadsheet,
        json!({ "v": 1 }),
    );
    b.sync(&old);
    a.sync(&old);
    std::fs::remove_dir_all(&old).unwrap();

    let (completed, adopted) = relink(&a, &old, &usb);
    assert!(completed.source_missing);
    assert_eq!(adopted.pages, 1);
    assert_eq!(a.sync(&usb).sent, 1);
    let header = read_header(&usb).unwrap().unwrap();
    let c = Device::new(3, Vault::unlock(&header, PASSPHRASE).unwrap());
    c.sync(&usb);
    c.sync(&usb);
    assert_eq!(c.pages(), a.pages());
    assert!(c.pages().iter().any(|(page, ..)| *page == late));
    // L'auteur, relié à son tour, ne la renvoie pas une troisième fois et n'en fait pas un conflit.
    relink(&b, &old, &usb);
    b.sync(&usb);
    b.sync(&usb);
    assert_eq!(b.pages(), a.pages());
    assert_eq!(b.pages().len(), 4);
}

/// La complétion ne se fie ni à la taille ni au nom : un fichier de même longueur et d'un autre
/// contenu est repris, un fichier plus récent dans le nouveau dossier n'est pas écrasé, et
/// l'avancement, l'annulation et la place libre valent comme pour la copie.
#[test]
fn completer_compare_le_contenu_et_ne_remplace_pas_le_plus_recent() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let pages = |device: &Device| Path::new("devices").join(&device.id).join("pages");
    let of_b = pages(&b).join(&names(&old.join(pages(&b)))[0]);
    let of_a = pages(&a).join(&names(&old.join(pages(&a)))[0]);

    // Même longueur, même date, autre contenu : l'ancien dossier fait foi.
    scramble(&old.join(&of_b));
    set_date(&old.join(&of_b), &new.join(&of_b), 0);
    // Réécrit depuis dans le nouveau dossier (un appareil déjà relié y a publié) : il reste.
    scramble(&new.join(&of_a));
    set_date(&new.join(&of_a), &old.join(&of_a), 60_000);
    let newer = std::fs::read(new.join(&of_a)).unwrap();

    let seen = Mutex::new(Vec::<CopyProgress>::new());
    let hooks = CopyHooks {
        progress: &|progress| seen.lock().unwrap().push(progress),
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &new, &b.vault, &hooks).unwrap();
    assert_eq!(completed.files, 1, "{completed:?}");
    assert_eq!(
        std::fs::read(new.join(&of_b)).unwrap(),
        std::fs::read(old.join(&of_b)).unwrap()
    );
    assert_eq!(std::fs::read(new.join(&of_a)).unwrap(), newer);
    let last = *seen.lock().unwrap().last().unwrap();
    assert!(last.verifying);
    assert_eq!(
        (last.files_done, last.files_total, last.bytes_done),
        (1, 1, completed.bytes)
    );
    // Aucun fichier temporaire ne reste.
    assert!(tree(&new).keys().all(|path| !path.to_string_lossy().contains(".tmp")));

    // Place libre vérifiée avant d'écrire ; annulation et support retiré : rien de partiel.
    scramble(&old.join(&of_b));
    let before = tree(&new);
    let full = CopyHooks {
        free_space: &|_| Ok(16),
        ..CopyHooks::default()
    };
    assert!(matches!(
        complete_vault(&old, &new, &b.vault, &full),
        Err(SyncError::NoRoom { .. })
    ));
    let cancelled = CopyHooks {
        cancelled: &|| true,
        ..CopyHooks::default()
    };
    assert!(matches!(
        complete_vault(&old, &new, &b.vault, &cancelled),
        Err(SyncError::Cancelled)
    ));
    let unplugged = CopyHooks {
        step: &|_| Err(std::io::Error::other("support retiré").into()),
        ..CopyHooks::default()
    };
    assert!(matches!(
        complete_vault(&old, &new, &b.vault, &unplugged),
        Err(SyncError::Io(_))
    ));
    assert_eq!(tree(&new), before);
}

/// Sonde A (2) : une publication de même taille, faite dans l'ancien dossier moins de deux
/// secondes après la copie, n'est pas tenue pour copiée. L'ancien dossier, seul à la contenir,
/// n'est pas retiré.
#[test]
fn une_publication_faite_juste_apres_la_copie_retient_l_ancien_dossier() {
    let (dir, old, a, b) = setup();
    let id = b.id_of("Budget");
    b.edit(&id, json!({ "v": 13 }));
    assert_eq!(b.sync(&old).sent, 1);
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    b.sync(&old);
    let pages = Path::new("devices").join(&b.id).join("pages");
    let page = pages.join(&names(&old.join(&pages))[0]);
    // Autre contenu chiffré, même longueur, 1,5 s après la copie.
    scramble(&old.join(&page));
    set_date(&old.join(&page), &new.join(&page), 1_500);
    let before = tree(&old);
    assert_eq!(
        uncovered_files(&old, &new, &a.vault).unwrap().sample,
        [page.to_string_lossy().replace('\\', "/")]
    );
    let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default());
    assert!(
        matches!(removed, Err(SyncError::FolderAhead(_))),
        "l'ancien dossier a été retiré malgré la publication de b qu'il était seul à contenir : {removed:?}"
    );
    assert_eq!(tree(&old), before);
}

/// Hors des versions de pages, des journaux et des pièces jointes, deux exemplaires d'un fichier
/// se départagent par leur date, et par leur contenu quand elles sont proches (deux secondes, la précision d'un
/// volume FAT).
#[test]
fn la_tolerance_de_deux_secondes_compare_le_contenu() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    // La fiche de l'appareil : ni page, ni journal, ni pièce jointe.
    let file = Path::new("devices").join(&a.id).join("device.enc");
    let slash = file.to_string_lossy().replace('\\', "/");
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;

    // Support aux dates arrondies : la copie est datée jusqu'à deux secondes avant ou après
    // l'original, à contenu égal. Elle le couvre.
    for shift in [-1_500, 1_500] {
        set_date(&new.join(&file), &old.join(&file), shift);
        assert!(uncovered().is_empty(), "décalage de {shift} ms");
    }
    // Au-delà, la date parle : une copie nettement plus ancienne ne couvre pas l'original, une
    // copie nettement plus récente le couvre, même d'un autre contenu (réécrite depuis).
    set_date(&new.join(&file), &old.join(&file), -5_000);
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    scramble(&new.join(&file));
    set_date(&new.join(&file), &old.join(&file), 5_000);
    assert!(uncovered().is_empty());
    // Dates proches, même longueur, autre contenu : le contenu départage, à 1,5 s comme à
    // l'instant près.
    for shift in [1_500, -1_500, 0] {
        set_date(&new.join(&file), &old.join(&file), shift);
        assert_eq!(uncovered(), std::slice::from_ref(&slash), "décalage de {shift} ms");
    }
}

/// Une version de page se départage par le compteur de son auteur, jamais par la date du
/// fichier : deux supports ne tiennent pas la même heure (un volume FAT garde l'heure locale, un
/// changement d'heure décale tout d'une heure).
#[test]
fn une_page_se_departage_par_son_compteur_pas_par_sa_date() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    let pages = Path::new("devices").join(&b.id).join("pages");
    let page = pages.join(format!("{}.enc", b.vault.file_name("page", &budget)));
    let slash = page.to_string_lossy().replace('\\', "/");
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;

    // b publie dans l'ancien dossier après la copie ; le fichier du nouveau paraît plus récent
    // d'une heure. Il ne couvre pas pour autant la version de l'ancien, et la complétion la
    // reprend.
    b.edit(&budget, json!({ "v": "après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    set_date(&new.join(&page), &old.join(&page), 3_600_000);
    assert!(uncovered().contains(&slash), "{:?}", uncovered());
    let completed = complete_vault(&old, &new, &b.vault, &CopyHooks::default()).unwrap();
    // La page, et la fiche de l'appareil réécrite par le même passage.
    assert_eq!(completed.files, 2);
    assert_eq!(
        std::fs::read(new.join(&page)).unwrap(),
        std::fs::read(old.join(&page)).unwrap()
    );

    // L'inverse : b, relié au nouveau dossier, y publie une version de plus ; le fichier de
    // l'ancien dossier paraît plus récent d'une heure. Il est couvert, et n'écrase rien.
    relink(&b, &old, &new);
    age(&old, 10_000);
    age(&new, 10_000);
    b.edit(&budget, json!({ "v": "depuis le nouveau dossier" }));
    assert_eq!(b.sync(&new).sent, 1);
    let latest = std::fs::read(new.join(&page)).unwrap();
    set_date(&old.join(&page), &new.join(&page), 3_600_000);
    assert!(uncovered().is_empty(), "{:?}", uncovered());
    assert_eq!(
        complete_vault(&old, &new, &b.vault, &CopyHooks::default()).unwrap(),
        Completed::default()
    );
    assert_eq!(std::fs::read(new.join(&page)).unwrap(), latest);
}

/// Sonde D (3) : un lien symbolique dans le coffre fait refuser la copie, la complétion et le
/// retrait de l'ancien dossier. Le suivre copierait autre chose que le coffre ; le sauter
/// donnerait pour entière une copie qui ne l'est pas.
#[cfg(unix)]
#[test]
fn un_lien_symbolique_fait_refuser_la_copie() {
    let (dir, old, a, _) = setup();
    let elsewhere = dir.path().join("Ailleurs");
    std::fs::rename(old.join("attachments"), &elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, old.join("attachments")).unwrap();
    assert!(!names(&old.join("attachments")).is_empty());

    let parent = dir.path().join("Disque");
    let new = parent.join("Inkoi");
    match copy(&old, &new, &a.vault) {
        Err(SyncError::SymbolicLink(path)) => assert_eq!(path, "attachments"),
        other => panic!("copie déclarée contrôlée alors que les pièces jointes manquent : {other:?}"),
    }
    assert!(names(&parent).is_empty(), "rien ne doit rester : {:?}", names(&parent));

    // Un lien vers un fichier, plus profond, est refusé de même, avec son chemin.
    std::fs::remove_file(old.join("attachments")).unwrap();
    std::fs::rename(&elsewhere, old.join("attachments")).unwrap();
    let complete = dir.path().join("Complet");
    copy(&old, &complete, &a.vault).unwrap();
    let pages = Path::new("devices").join(&a.id).join("pages");
    let page = pages.join(&names(&old.join(&pages))[0]);
    let target = dir.path().join("page.enc");
    std::fs::rename(old.join(&page), &target).unwrap();
    std::os::unix::fs::symlink(&target, old.join(&page)).unwrap();
    let expected = page.to_string_lossy().into_owned();
    for result in [
        copy(&old, &new, &a.vault).map(|_| ()),
        complete_vault(&old, &complete, &a.vault, &CopyHooks::default()).map(|_| ()),
        uncovered_files(&old, &complete, &a.vault).map(|_| ()),
        remove_vault(&old, &complete, &a.vault, &CopyHooks::default()).map(|_| ()),
    ] {
        assert!(
            matches!(&result, Err(SyncError::SymbolicLink(path)) if *path == expected),
            "{result:?}"
        );
    }
    assert!(names(&parent).is_empty());
    assert!(inkoi_sync::is_vault(&old), "l'ancien dossier ne doit pas être retiré");
}

/// Sonde E (4) : mise en place interrompue dans une destination qui existe déjà. Les entrées
/// déjà déplacées repartent, rien de ce qui s'y trouvait n'est écrasé, et la destination reste
/// comme elle était : la copie suivante y aboutit.
#[test]
fn une_mise_en_place_interrompue_ne_laisse_rien_dans_la_destination() {
    let (dir, old, a, _) = setup();
    let parent = dir.path().join("Disque");
    let dest = parent.join("Inkoi");
    std::fs::create_dir_all(&dest).unwrap();
    std::fs::write(dest.join(".DS_Store"), b"x").unwrap();
    // Un dossier « devices » apparaît dans la destination juste avant la mise en place.
    let intruder = dest.join("devices");
    let step = |step: CopyStep| {
        if step == CopyStep::Verified {
            std::fs::create_dir_all(&intruder).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &step,
        ..CopyHooks::default()
    };
    let result = copy_vault(&old, &dest, &a.vault, &hooks);
    assert!(matches!(result, Err(SyncError::DestinationNotEmpty)), "{result:?}");
    assert_eq!(
        names(&dest),
        [".DS_Store", "devices"],
        "des morceaux de la copie échouée restent dans la destination"
    );
    // Le dossier apparu n'a pas été remplacé par celui de la copie, et rien ne traîne à côté.
    assert!(names(&intruder).is_empty());
    assert_eq!(names(&parent), ["Inkoi"]);

    std::fs::remove_dir(&intruder).unwrap();
    copy(&old, &dest, &a.vault).unwrap();
    let mut copied = tree(&dest);
    copied.remove(Path::new(".DS_Store"));
    assert_eq!(copied, tree(&old));
}

/// La copie est contrôlée contre la source, relue après chaque tour : un fichier arrivé,
/// réécrit ou retiré pendant la copie (un autre appareil écrit dans le coffre) est repris.
#[test]
fn la_copie_suit_une_source_qui_change() {
    let (dir, old, a, b) = setup();
    let pages = Path::new("devices").join(&b.id).join("pages");
    let rewritten = pages.join(&names(&old.join(&pages))[0]);
    let arrived = pages.join(format!("{}.enc", "c".repeat(32)));
    let docs = Path::new("devices").join(&a.id).join("docs");
    let doc_dir = docs.join(&names(&old.join(&docs))[0]);
    let compacted = doc_dir.join(&names(&old.join(&doc_dir))[0]);
    let dest = dir.path().join("Nouveau");

    let step = |step: CopyStep| {
        if step == CopyStep::File(0) {
            // Retiré avant d'avoir été lu (journal compacté par un autre appareil).
            std::fs::remove_file(old.join(&compacted)).unwrap();
        }
        if step == CopyStep::Copied {
            // Arrivé et réécrit après avoir été copié.
            std::fs::write(old.join(&arrived), b"arrive pendant la copie".repeat(3)).unwrap();
            scramble(&old.join(&rewritten));
            set_date(&old.join(&rewritten), &old.join(&rewritten), 3_000);
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &step,
        ..CopyHooks::default()
    };
    let report = copy_vault(&old, &dest, &a.vault, &hooks).unwrap();
    assert_eq!(
        tree(&dest),
        tree(&old),
        "la copie n'est pas celle de la source telle qu'elle est"
    );
    assert!(dest.join(&arrived).is_file() && !dest.join(&compacted).exists());
    assert_eq!(report.files as usize, tree(&old).len());

    // Un en-tête qui disparaît en route : la copie échoue, rien ne reste.
    let parent = dir.path().join("Sans en-tête");
    let gone = |step: CopyStep| {
        if step == CopyStep::File(1) {
            std::fs::rename(old.join(inkoi_sync::HEADER_FILE), old.join("mis-de-cote")).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &gone,
        ..CopyHooks::default()
    };
    let result = copy_vault(&old, &parent.join("Inkoi"), &a.vault, &hooks);
    assert!(matches!(result, Err(SyncError::NotAVault)), "{result:?}");
    assert!(names(&parent).is_empty());
    std::fs::rename(old.join("mis-de-cote"), old.join(inkoi_sync::HEADER_FILE)).unwrap();

    // Une source qui ne cesse de changer n'est pas copiée à moitié : refus, rien ne reste.
    let parent = dir.path().join("Jamais stable");
    let count = AtomicU64::new(0);
    let restless = |step: CopyStep| {
        if matches!(step, CopyStep::File(_)) {
            let n = count.fetch_add(1, Ordering::SeqCst);
            std::fs::write(old.join(&pages).join(format!("{n:032x}.enc")), b"encore").unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &restless,
        ..CopyHooks::default()
    };
    let result = copy_vault(&old, &parent.join("Inkoi"), &a.vault, &hooks);
    assert!(matches!(result, Err(SyncError::CopyMismatch(_))), "{result:?}");
    assert!(names(&parent).is_empty());
}

/// Le contrôle relit chaque fichier de la copie : même longueur et autre contenu, elle est
/// refusée. Et un dossier d'attente retiré en cours de route (une autre copie lancée au même
/// endroit le prendrait pour un reste) fait échouer la copie, sans rien mettre en place.
#[test]
fn le_controle_relit_le_contenu_de_la_copie() {
    let (dir, old, a, _) = setup();
    let parent = dir.path().join("Externe");
    let dest = parent.join("Inkoi");
    let staging = || parent.join(&names(&parent)[0]);
    let pages = Path::new("devices").join(&a.id).join("pages");
    let page = pages.join(&names(&old.join(&pages))[0]);

    let altered = |step: CopyStep| {
        if step == CopyStep::Copied {
            let path = staging().join(&page);
            scramble(&path);
            set_date(&path, &old.join(&page), 0);
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &altered,
        ..CopyHooks::default()
    };
    match copy_vault(&old, &dest, &a.vault, &hooks) {
        Err(SyncError::CopyMismatch(detail)) => assert!(detail.contains("contenu différent"), "{detail}"),
        other => panic!("{other:?}"),
    }
    assert!(names(&parent).is_empty());

    let removed = |step: CopyStep| {
        if step == CopyStep::File(2) {
            std::fs::remove_dir_all(staging()).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &removed,
        ..CopyHooks::default()
    };
    assert!(copy_vault(&old, &dest, &a.vault, &hooks).is_err());
    assert!(!dest.exists());
    assert!(names(&parent).is_empty());
}

/// Ce que l'appareil a lu dans son ancien dossier ne dit rien du nouveau : un fichier d'un autre
/// appareil peut y porter la même date et la même taille, et un autre contenu. Relié, l'appareil
/// oublie ses empreintes et relit tout une fois ; sinon il passerait à côté de cette version.
#[test]
fn les_empreintes_des_fichiers_lus_ne_valent_pas_pour_un_autre_dossier() {
    let (dir, old, a, b) = setup();
    let courses = a.id_of("Courses");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let pages = Path::new("devices").join(&a.id).join("pages");
    let file = pages.join(format!("{}.enc", a.vault.file_name("page", &courses)));

    // Dans l'ancien dossier : a publie « AAAA », que b lit. Le fichier a plus de deux minutes
    // (en deçà, un fichier est relu d'office, quelle que soit son empreinte).
    a.edit(&courses, json!({ "v": "AAAA" }));
    assert_eq!(a.sync(&old).sent, 1);
    set_date(&old.join(&file), &old.join(&file), -600_000);
    let read_at = old.join(&file).metadata().unwrap();
    assert_eq!(b.sync(&old).received, 1);
    assert_eq!(b.sync(&old).received, 0);

    // L'ancien dossier disparaît ; a écrit « BBBB », se relie à la clé et l'y publie. Le
    // fichier a la taille et la date de celui que b a lu.
    std::fs::remove_dir_all(&old).unwrap();
    a.edit(&courses, json!({ "v": "BBBB" }));
    relink(&a, &old, &usb);
    assert_eq!(a.sync(&usb).sent, 1);
    // La taille d'un fichier scellé tient à sa compression : la longueur du contenu est ajustée
    // de l'écart, jusqu'à retrouver celle du fichier lu par b.
    let mut length = 4usize;
    let mut tries = 0;
    loop {
        let size = usb.join(&file).metadata().unwrap().len();
        if size == read_at.len() {
            break;
        }
        tries += 1;
        assert!(
            tries < 100,
            "taille du fichier lu jamais retrouvée ({size} pour {})",
            read_at.len()
        );
        length = (length as i64 + read_at.len() as i64 - size as i64).clamp(1, 512) as usize;
        // Lettres tirées au hasard : chacune pèse à peu près un octet une fois compressée. La
        // première suit le numéro de l'essai : deux essais de suite n'ont jamais le même contenu.
        let noise: String = uuid::Uuid::new_v4().simple().to_string().repeat(16);
        let content = format!("{:x}{}", tries % 16, &noise[..length - 1]);
        a.edit(&courses, json!({ "v": content }));
        assert_eq!(a.sync(&usb).sent, 1);
    }
    std::fs::File::options()
        .write(true)
        .open(usb.join(&file))
        .unwrap()
        .set_modified(read_at.modified().unwrap())
        .unwrap();

    relink(&b, &old, &usb);
    assert_eq!(b.sync(&usb).received, 1, "b n'a pas relu le fichier de a");
    assert_eq!(a.pages(), b.pages());
}

/* Seconde relecture (PR 554) : les sondes qui échouaient, et les mutations qui survivaient. */

fn notes_text(device: &Device) -> String {
    serde_json::to_string(&device.pages()).unwrap()
}

/// S1 : un fichier du journal déjà présent dans la destination n'est jamais remplacé. Son numéro
/// vient du dossier, pas de l'appareil : passé par deux dossiers, un appareil a écrit deux
/// contenus sous le même numéro, et ceux qui sont restés ont déjà lu celui qui s'y trouve.
#[test]
fn un_numero_du_journal_deja_la_n_est_jamais_remplace() {
    let (dir, cloud, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&cloud, &usb, &a.vault).unwrap();
    a.edit(&notes, doc(&["premier paragraphe", "écrit dans le nuage"]));
    assert_eq!(a.sync(&cloud).docs_sent, 1);
    assert_eq!(b.sync(&cloud).docs_received, 1);
    let off = dir.path().join("nuage-hors-ligne");
    std::fs::rename(&cloud, &off).unwrap();
    let (completed, _) = relink(&a, &cloud, &usb);
    assert!(completed.source_missing);
    a.edit(
        &notes,
        doc(&["premier paragraphe", "écrit dans le nuage", "écrit sur la clé"]),
    );
    assert_eq!(a.sync(&usb).docs_sent, 1);
    std::thread::sleep(std::time::Duration::from_millis(50));
    std::fs::rename(&off, &cloud).unwrap();

    let docs = Path::new("devices").join(&a.id).join("docs");
    let journal = docs.join(a.vault.file_name("doc", &notes));
    let second = journal.join("0000000000000002.enc");
    let in_cloud = std::fs::read(cloud.join(&second)).unwrap();
    assert_ne!(
        in_cloud,
        std::fs::read(usb.join(&second)).unwrap(),
        "deux contenus sous le numéro 2"
    );

    let (_, adopted) = relink(&a, &usb, &cloud);
    assert_eq!(
        std::fs::read(cloud.join(&second)).unwrap(),
        in_cloud,
        "fichier du journal remplacé"
    );
    assert_eq!(adopted.docs, 1, "le journal du nuage n'a pas tout : le document repart");
    assert_eq!(a.sync(&cloud).docs_sent, 1);
    assert!(b.sync(&cloud).docs_received >= 1);
    let text = notes_text(&b);
    assert!(
        text.contains("écrit sur la clé"),
        "b ne reçoit jamais ce que a a écrit sur la clé : {text}"
    );
    assert_eq!(
        text.matches("écrit dans le nuage").count(),
        1,
        "texte en double : {text}"
    );

    // La clé garde, sous le numéro 2, un autre fichier que celui du nuage. Un journal se compare
    // par son contenu, pas par ses numéros : tout ce que la clé contient est maintenant dans le
    // nuage, elle est couverte et se retire.
    assert!(uncovered_files(&usb, &cloud, &a.vault).unwrap().sample.is_empty());
    remove_vault(&usb, &cloud, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!is_vault(&usb) && is_vault(&cloud));
}

/// S2 : après « changer de dossier », une version nommée reçue puis supprimée ici ne revient
/// pas, et une version gardée n'est pas reçue une seconde fois.
#[test]
fn une_version_nommee_supprimee_ne_revient_pas_apres_changer_de_dossier() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let version = |label: &str| {
        a.store
            .lock()
            .unwrap()
            .create_version(&notes, inkoi_core::versions::VersionOrigin::Manual, Some(label))
            .unwrap()
    };
    let sent = version("Envoyé");
    // Une version ne se crée que si la page a changé depuis la précédente.
    a.edit(&notes, doc(&["premier paragraphe", "second paragraphe"]));
    let kept = version("Gardé");
    assert_eq!(a.sync(&old).versions_sent, 2);
    assert_eq!(b.sync(&old).versions_received, 2);
    b.store.lock().unwrap().delete_version(&sent.id).unwrap();
    assert_eq!(b.sync(&old).versions_received, 0);
    assert!(b.store.lock().unwrap().get_version(&sent.id).is_err());

    let moved = dir.path().join("Déplacé");
    copy(&old, &moved, &a.vault).unwrap();
    let (_, adopted) = relink(&b, &old, &moved);
    assert_eq!(adopted, Adopted::default());
    let report = b.sync(&moved);
    assert!(
        b.store.lock().unwrap().get_version(&sent.id).is_err(),
        "la version supprimée sur b est revenue (versions reçues : {})",
        report.versions_received
    );
    assert_eq!(report.versions_received, 0);
    assert!(b.store.lock().unwrap().get_version(&kept.id).is_ok());
}

/// Ce que relire le dossier ne doit pas rejouer : un retrait de pièce jointe reçu puis annulé
/// ici (« Remettre ») n'est pas appliqué de nouveau.
#[test]
fn un_retrait_de_piece_jointe_annule_ici_n_est_pas_rejoue() {
    use chrono::{Duration, Utc};
    use inkoi_core::citations::{ASIDE_DAYS, ORPHAN_AFTER_DAYS};
    let (dir, old, a, b) = setup();
    let lost = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(a.attachments.path().join(&lost), b"image").unwrap();
    a.sync(&old);
    b.sync(&old);
    assert!(b.attachments.path().join(&lost).is_file());
    let settled = Utc::now() + Duration::days(ORPHAN_AFTER_DAYS + 1);
    {
        let store = a.store.lock().unwrap();
        let aside = store
            .attachments_set_aside_at(a.attachments.path(), std::slice::from_ref(&lost), settled)
            .unwrap();
        assert_eq!(aside.ids, std::slice::from_ref(&lost));
        let purged = store
            .attachments_purge_due_at(a.attachments.path(), settled + Duration::days(ASIDE_DAYS))
            .unwrap();
        assert_eq!(purged.removed, std::slice::from_ref(&lost));
    }
    a.sync(&old);
    assert_eq!(b.sync(&old).attachments_set_aside, 1);
    assert_eq!(
        b.store
            .lock()
            .unwrap()
            .attachments_restore(std::slice::from_ref(&lost))
            .unwrap(),
        1
    );

    let moved = dir.path().join("Déplacé");
    copy(&old, &moved, &a.vault).unwrap();
    relink(&b, &old, &moved);
    for _ in 0..2 {
        let report = b.sync(&moved);
        assert_eq!(report.attachments_set_aside, 0, "retrait rejoué");
        assert_eq!((report.sent, report.attachments_sent), (0, 0));
    }
    assert!(b.attachments.path().join(&lost).is_file());
    let inventory = b
        .store
        .lock()
        .unwrap()
        .attachment_inventory_at(b.attachments.path(), settled)
        .unwrap();
    let file = inventory.files.into_iter().find(|f| f.id == lost).unwrap();
    assert!(file.aside.is_none(), "remise de côté après le changement de dossier");
}

/// Les espaces relus dans le nouveau dossier ne changent rien : ni ici, ni dans le coffre.
#[test]
fn les_espaces_relus_ne_changent_rien() {
    let (dir, old, a, b) = setup();
    let work = a
        .store
        .lock()
        .unwrap()
        .create_space(inkoi_core::NewSpace {
            name: "Travail".into(),
            icon: None,
            color: None,
        })
        .unwrap();
    a.sync(&old);
    assert!(b.sync(&old).spaces_changed);
    assert!(!b.sync(&old).spaces_changed);
    let spaces = |device: &Device| -> Vec<(String, String)> {
        let store = device.store.lock().unwrap();
        store
            .list_spaces()
            .unwrap()
            .into_iter()
            .map(|s| (s.id, s.name))
            .collect()
    };
    let before = spaces(&b);
    assert!(before.iter().any(|(id, _)| *id == work.id));

    let moved = dir.path().join("Déplacé");
    copy(&old, &moved, &a.vault).unwrap();
    let files = tree(&moved);
    relink(&b, &old, &moved);
    let report = b.sync(&moved);
    assert!(!report.spaces_changed);
    assert_eq!((report.sent, report.received), (0, 0));
    assert_eq!(spaces(&b), before);
    assert_eq!(tree(&moved), files, "le passage a écrit dans le coffre");
}

/// Carnets et diagrammes passent par le journal : relu depuis le début, il redonne les mêmes
/// états. Rien n'est recalculé au point de dater la page, donc rien n'est republié.
#[test]
fn les_carnets_et_les_diagrammes_relus_ne_sont_pas_republies() {
    let (dir, old, a, b) = setup();
    let stroke = |id: &str| json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] });
    let notebook = a.create(
        "Carnet",
        PageKind::Notebook,
        json!({ "paper": "lined", "pages": [{ "id": "p1", "paper": "lined", "strokes": [stroke("s1"), stroke("s2")] }] }),
    );
    let diagram = a.create(
        "Schéma",
        PageKind::Diagram,
        json!({
            "schema": 1, "mode": "board",
            "nodes": [{ "id": "n1", "shape": "rounded", "x": 0, "y": 0, "width": 160, "height": 60, "text": "Idée" }],
            "edges": [], "ink": [stroke("e1")], "viewport": { "x": 0, "y": 0, "zoom": 1 }
        }),
    );
    // Amorce des états Yjs de part et d'autre, jusqu'à ce que plus rien ne bouge.
    for _ in 0..4 {
        a.sync(&old);
        b.sync(&old);
    }
    assert_eq!(a.pages(), b.pages());
    let states = b.store.lock().unwrap().doc_state_ids().unwrap();
    assert!(states.contains(&notebook) && states.contains(&diagram), "{states:?}");
    let dates = |device: &Device| -> Vec<_> {
        let store = device.store.lock().unwrap();
        [&notebook, &diagram]
            .map(|id| store.get_page(id).unwrap().updated_at)
            .to_vec()
    };
    let (pages, dated) = (b.pages(), dates(&b));

    let moved = dir.path().join("Déplacé");
    copy(&old, &moved, &a.vault).unwrap();
    let files = tree(&moved);
    let (_, adopted) = relink(&b, &old, &moved);
    assert_eq!(adopted, Adopted::default());
    for _ in 0..2 {
        let report = b.sync(&moved);
        assert_eq!((report.sent, report.docs_sent), (0, 0), "{report:?}");
        assert!(report.changed.is_empty(), "pages recalculées : {:?}", report.changed);
    }
    assert_eq!(b.pages(), pages);
    assert_eq!(dates(&b), dated, "la relecture du journal a daté les pages");
    assert_eq!(tree(&moved), files, "le passage a écrit dans le coffre");
    let report = a.sync(&moved);
    assert_eq!((report.received, report.docs_received), (0, 0));
}

/// S4 : un fichier illisible dans le dossier courant ne bloque pas le changement de dossier. Il
/// est laissé de côté et compté ; ce que l'appareil y avait publié repart par son état.
#[cfg(unix)]
#[test]
fn un_fichier_illisible_du_dossier_courant_ne_bloque_pas() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": "publié après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    let page = Path::new("devices")
        .join(&b.id)
        .join("pages")
        .join(format!("{}.enc", b.vault.file_name("page", &budget)));
    let stale = std::fs::read(usb.join(&page)).unwrap();
    std::fs::set_permissions(old.join(&page), std::fs::Permissions::from_mode(0o000)).unwrap();
    let readable = std::fs::read(old.join(&page)).is_ok();

    let completed = complete_vault(&old, &usb, &b.vault, &CopyHooks::default());
    let adoption = adopt::plan(&b.store, &usb, &b.vault, &b.id).unwrap();
    std::fs::set_permissions(old.join(&page), std::fs::Permissions::from_mode(0o644)).unwrap();
    let completed = completed.expect("un fichier illisible a bloqué le changement de dossier");
    if readable {
        // Lancé avec les droits de root : rien n'est illisible pour lui, l'essai ne dit rien.
        eprintln!("essai sans effet : le fichier reste lisible malgré ses droits");
        return;
    }
    assert_eq!(completed.unreadable, 1, "{completed:?}");
    // La fiche de l'appareil, réécrite par le même passage, a été reprise ; la page non.
    assert_eq!(completed.files, 1, "{completed:?}");
    assert_eq!(std::fs::read(usb.join(&page)).unwrap(), stale);
    assert!(tree(&usb).keys().all(|path| !path.to_string_lossy().contains(".tmp")));
    let adopted = b
        .store
        .lock()
        .unwrap()
        .transaction(|store| adoption.apply(store))
        .unwrap();
    assert_eq!(adopted.pages, 1);
    assert_eq!(b.sync(&usb).sent, 1);
    relink(&a, &old, &usb);
    a.sync(&usb);
    assert_eq!(a.pages(), b.pages());
}

/// Entre le parcours et la mise en place d'un fichier, un appareil déjà relié à la destination
/// peut y écrire le sien, en plus récent : la complétion le revoit et ne l'écrase pas.
#[test]
fn completer_n_ecrase_pas_ce_qui_arrive_entre_temps() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": "publié après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    // La fiche de l'appareil a été réécrite par ce passage : elle est à reprendre.
    let own = Path::new("devices").join(&b.id);
    let card = own.join("device.enc");
    assert_ne!(
        std::fs::read(old.join(&card)).unwrap(),
        std::fs::read(new.join(&card)).unwrap()
    );
    let arrived = Mutex::new(Vec::new());
    let write = |step: CopyStep| {
        let waiting = names(&new.join(&own))
            .iter()
            .any(|name| name.starts_with(".device.enc."));
        if step == CopyStep::Copied && waiting && arrived.lock().unwrap().is_empty() {
            scramble(&new.join(&card));
            set_date(&new.join(&card), &old.join(&card), 60_000);
            *arrived.lock().unwrap() = std::fs::read(new.join(&card)).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &write,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &new, &b.vault, &hooks).unwrap();
    assert!(!arrived.lock().unwrap().is_empty(), "la fiche n'a pas été reprise");
    assert_eq!(std::fs::read(new.join(&card)).unwrap(), *arrived.lock().unwrap());
    // La page, elle, a été reprise ; aucun fichier temporaire ne reste.
    assert_eq!(completed.files, 1, "{completed:?}");
    assert!(tree(&new).keys().all(|path| !path.to_string_lossy().contains(".tmp")));
}

/// Une version que le dossier a en parallèle de celle d'ici ne la couvre pas : la page est
/// annoncée à publier, et les deux saisies sont gardées (l'une dans une copie en conflit).
#[test]
fn une_version_parallele_dans_le_dossier_ne_couvre_pas_celle_d_ici() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": "de b, après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    std::fs::remove_dir_all(&old).unwrap();

    relink(&a, &old, &usb);
    a.edit(&budget, json!({ "v": "de a, sur la clé" }));
    assert_eq!(a.sync(&usb).sent, 1);

    let (_, adopted) = relink(&b, &old, &usb);
    assert_eq!(adopted.pages, 1, "la version de a ne contient pas celle de b");
    for _ in 0..3 {
        b.sync(&usb);
        a.sync(&usb);
    }
    assert_eq!(a.pages(), b.pages());
    let text = notes_text(&a);
    assert!(
        text.contains("de b, après la copie") && text.contains("de a, sur la clé"),
        "{text}"
    );
}

/// Un fichier qui n'est pas à sa place ne prouve rien : la version d'un appareil rangée dans le
/// dossier d'un autre, ou sous un autre nom, ne compte pas comme publiée.
#[test]
fn une_version_mal_rangee_ne_compte_pas_comme_publiee() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": "publié après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    let name = format!("{}.enc", b.vault.file_name("page", &budget));
    let pages = |device: &Device| Path::new("devices").join(&device.id).join("pages");
    let latest = std::fs::read(old.join(pages(&b)).join(&name)).unwrap();
    std::fs::remove_dir_all(&old).unwrap();
    // La bonne version, mais chez un autre appareil, et chez le sien sous un autre nom.
    std::fs::write(usb.join(pages(&a)).join(&name), &latest).unwrap();
    std::fs::write(usb.join(pages(&b)).join(format!("{}.enc", "d".repeat(32))), &latest).unwrap();

    let (_, adopted) = relink(&b, &old, &usb);
    assert_eq!(adopted.pages, 1);
}

/// Une suppression faite après la copie repart comme une suppression : la page ne revient pas.
#[test]
fn une_suppression_faite_apres_la_copie_repart() {
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.store.lock().unwrap().delete_page(&budget).unwrap();
    assert_eq!(b.sync(&old).sent, 1);
    std::fs::remove_dir_all(&old).unwrap();

    let (_, adopted) = relink(&b, &old, &usb);
    assert_eq!(adopted.pages, 1);
    assert_eq!(b.sync(&usb).sent, 1);
    relink(&a, &old, &usb);
    let report = a.sync(&usb);
    assert_eq!((report.deleted, report.received), (1, 0), "{report:?}");
    assert_eq!(a.pages().len(), 2);
    assert_eq!(b.sync(&usb).received, 0, "la page supprimée est revenue");
    assert_eq!(a.pages(), b.pages());
}

/// La complétion relit ce qu'elle vient d'écrire avant de le mettre en place, et ne recopie pas
/// l'en-tête : la destination garde le sien.
#[test]
fn completer_relit_son_fichier_et_garde_l_en_tete_de_la_destination() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    // Même coffre, en-tête écrit autrement et plus ancien que celui du dossier courant.
    let header = read_header(&new).unwrap().unwrap();
    let compact = serde_json::to_vec(&header).unwrap();
    assert_ne!(compact, std::fs::read(old.join(inkoi_sync::HEADER_FILE)).unwrap());
    std::fs::write(new.join(inkoi_sync::HEADER_FILE), &compact).unwrap();
    set_date(
        &new.join(inkoi_sync::HEADER_FILE),
        &old.join(inkoi_sync::HEADER_FILE),
        -60_000,
    );

    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": "publié après la copie" }));
    assert_eq!(b.sync(&old).sent, 1);
    let pages = Path::new("devices").join(&b.id).join("pages");
    let page = pages.join(format!("{}.enc", b.vault.file_name("page", &budget)));
    let stale = std::fs::read(new.join(&page)).unwrap();

    // Le fichier temporaire est abîmé avant d'être relu : rien ne prend sa place.
    let damage = |step: CopyStep| {
        if step == CopyStep::Copied {
            for name in names(&new.join(&pages)) {
                if name.ends_with(".tmp") {
                    scramble(&new.join(&pages).join(name));
                }
            }
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &damage,
        ..CopyHooks::default()
    };
    let result = complete_vault(&old, &new, &b.vault, &hooks);
    assert!(matches!(result, Err(SyncError::CopyMismatch(_))), "{result:?}");
    assert_eq!(std::fs::read(new.join(&page)).unwrap(), stale);
    assert!(tree(&new).keys().all(|path| !path.to_string_lossy().contains(".tmp")));

    let completed = complete_vault(&old, &new, &b.vault, &CopyHooks::default()).unwrap();
    assert!(completed.files >= 1);
    assert_eq!(
        std::fs::read(new.join(&page)).unwrap(),
        std::fs::read(old.join(&page)).unwrap()
    );
    assert_eq!(std::fs::read(new.join(inkoi_sync::HEADER_FILE)).unwrap(), compact);
}

/// Retrait de l'ancien dossier : chaque fichier est relu juste avant d'être retiré. Un autre
/// appareil qui y écrit pendant le retrait arrête tout, et son fichier reste.
#[test]
fn un_fichier_reecrit_pendant_le_retrait_n_est_pas_retire() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    // Le dernier fichier du parcours (l'en-tête, mis de côté d'abord, n'en est pas), réécrit
    // quand le retrait commence.
    let last = tree(&old)
        .into_keys()
        .rfind(|path| path.components().count() > 1)
        .unwrap();
    let rewritten = Mutex::new(Vec::new());
    let write = |step: CopyStep| {
        if step == CopyStep::File(0) {
            scramble(&old.join(&last));
            *rewritten.lock().unwrap() = std::fs::read(old.join(&last)).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &write,
        ..CopyHooks::default()
    };
    match remove_vault(&old, &new, &a.vault, &hooks) {
        Err(SyncError::FolderAhead(found)) => {
            assert_eq!(found.sample, [last.to_string_lossy().replace('\\', "/")]);
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(std::fs::read(old.join(&last)).unwrap(), *rewritten.lock().unwrap());
}

/* Troisième relecture (PR 554, commit 9d1036e) : les six défauts, rejoués puis corrigés. */

/// 1 (grave) : un fichier de journal ne se dit jamais « couvert » sur la foi d'un numéro. Le
/// nuage a les numéros 1 à 3 de a, la clé un instantané n° 5 d'une autre suite : le n° 3 du nuage
/// (Q) n'est pas dans la clé. b, en changeant de dossier, lit Q dans le nuage avant de partir et
/// le republie sur la clé ; tant qu'il ne l'a pas fait, le nuage ne se retire pas.
#[test]
fn un_fichier_de_journal_n_est_pas_couvert_par_un_instantane_d_une_autre_suite() {
    let (dir, cloud, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&cloud, &usb, &a.vault).unwrap();

    // a passe sur la clé, y écrit quatre fois ; son journal y est compacté en un instantané.
    relink(&a, &cloud, &usb);
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=4 {
        lines.push(format!("écrit sur la clé {n}"));
        a.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(a.sync(&usb).docs_sent, 1);
    }
    let policy = CompactPolicy {
        max_updates: 1,
        ..CompactPolicy::default()
    };
    Journal::new(&usb, &a.vault, &a.id)
        .compact(&notes, policy, 1)
        .unwrap()
        .unwrap();
    let journal = Path::new("devices")
        .join(&a.id)
        .join("docs")
        .join(a.vault.file_name("doc", &notes));
    assert_eq!(names(&usb.join(&journal)), ["s0000000000000005.enc"]);

    // La clé est débranchée ; a revient au nuage, synchronise, écrit Q, synchronise.
    let off = dir.path().join("clé débranchée");
    std::fs::rename(&usb, &off).unwrap();
    let (completed, _) = relink(&a, &usb, &cloud);
    assert!(completed.source_missing);
    a.sync(&cloud);
    lines.push("Q, écrit dans le nuage".to_owned());
    a.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
    assert_eq!(a.sync(&cloud).docs_sent, 1);
    assert_eq!(
        names(&cloud.join(&journal)),
        ["0000000000000001.enc", "0000000000000002.enc", "0000000000000003.enc"]
    );
    std::fs::rename(&off, &usb).unwrap();

    // Q n'est que dans le nuage : il n'est pas couvert par l'instantané n° 5 de la clé.
    let third = journal
        .join("0000000000000003.enc")
        .to_string_lossy()
        .replace('\\', "/");
    assert_eq!(uncovered_files(&cloud, &usb, &a.vault).unwrap().sample, [third]);
    assert!(matches!(
        remove_vault(&cloud, &usb, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));

    // b, qui n'a pas synchronisé depuis la copie, passe du nuage à la clé.
    let on_usb = tree(&usb);
    let (completed, adopted) = relink(&b, &cloud, &usb);
    assert!(!completed.source_missing);
    assert_eq!(adopted.docs, 1, "b emporte Q, que la clé n'a pas");
    // Aucun fichier du journal de a n'a été posé à côté de son instantané.
    assert_eq!(names(&usb.join(&journal)), ["s0000000000000005.enc"]);
    assert!(on_usb
        .iter()
        .all(|(path, data)| std::fs::read(usb.join(path)).unwrap() == *data));
    assert_eq!(b.sync(&usb).docs_sent, 1);
    let text = notes_text(&b);
    assert!(text.contains("Q, écrit dans le nuage"), "b n'a pas Q : {text}");
    assert!(text.contains("écrit sur la clé 4"), "{text}");

    // Q est maintenant sur la clé : le nuage est couvert, et un appareil neuf qui rejoint la clé
    // reçoit tout.
    assert!(uncovered_files(&cloud, &usb, &a.vault).unwrap().sample.is_empty());
    remove_vault(&cloud, &usb, &a.vault, &CopyHooks::default()).unwrap();
    let header = read_header(&usb).unwrap().unwrap();
    let c = Device::new(3, Vault::unlock(&header, PASSPHRASE).unwrap());
    c.sync(&usb);
    c.sync(&usb);
    let text = notes_text(&c);
    assert!(
        text.contains("Q, écrit dans le nuage") && text.contains("écrit sur la clé 4"),
        "{text}"
    );
    assert_eq!(
        text.matches("écrit sur la clé 1").count(),
        1,
        "texte en double : {text}"
    );
}

/// 2 : une pièce jointe ne se juge pas à sa taille. Abîmée dans le nouveau dossier, elle retient
/// l'ancien, seul à en garder un exemplaire qui se déchiffre ; et la complétion ne remplace
/// jamais un exemplaire qui se déchiffre, seulement un qui ne se déchiffre pas par un qui le fait.
#[test]
fn une_piece_jointe_se_juge_a_son_dechiffrement() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let attachment = Path::new("attachments").join(&names(&old.join("attachments"))[0]);
    let slash = attachment.to_string_lossy().replace('\\', "/");
    let good = std::fs::read(old.join(&attachment)).unwrap();
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;
    assert!(uncovered().is_empty());

    // a. Abîmée dans le nouveau dossier, même taille, même date : elle n'est pas couverte. Si
    //    l'exemplaire de l'ancien est abîmé lui aussi, rien ne la répare : l'ancien reste.
    scramble(&new.join(&attachment));
    set_date(&new.join(&attachment), &old.join(&attachment), 0);
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    let damaged = std::fs::read(new.join(&attachment)).unwrap();
    std::fs::write(old.join(&attachment), &damaged).unwrap();
    set_date(&old.join(&attachment), &new.join(&attachment), 0);
    let before = tree(&old);
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));
    assert_eq!(tree(&old), before);
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), damaged);
    std::fs::write(old.join(&attachment), &good).unwrap();
    set_date(&old.join(&attachment), &new.join(&attachment), 0);
    // À taille égale, la complétion ne la relit pas (elle ne remplace rien) ; tronquée, donc
    // d'une autre taille et illisible, elle est réparée par l'exemplaire qui se déchiffre.
    assert_eq!(
        complete_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap(),
        Completed::default()
    );
    std::fs::write(new.join(&attachment), b"tronquee").unwrap();
    let completed = complete_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert_eq!(completed.files, 1);
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), good);
    assert!(uncovered().is_empty());

    // b. Tronquée dans le dossier courant : elle ne remplace pas l'exemplaire sain du nouveau.
    std::fs::write(old.join(&attachment), b"tronquee").unwrap();
    set_date(&old.join(&attachment), &new.join(&attachment), 0);
    let (completed, _) = relink(&a, &old, &new);
    assert_eq!((completed.files, completed.bytes), (0, 0), "{completed:?}");
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), good);
    // L'exemplaire du nouveau dossier se déchiffre : l'ancien, même abîmé, est couvert.
    assert!(uncovered().is_empty());
    // Deux exemplaires qui se déchiffrent, de tailles différentes (même identifiant, autre
    // contenu) : celui du nouveau dossier n'est jamais remplacé.
    let (id, _) = open_attachment(&a.vault, &good).unwrap();
    let other = seal_attachment(&a.vault, &id, b"un autre contenu sous le meme identifiant").unwrap();
    assert_ne!(other.len(), good.len());
    std::fs::write(old.join(&attachment), &other).unwrap();
    assert_eq!(
        complete_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap(),
        Completed::default()
    );
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), good);
    // Deux exemplaires abîmés : rien n'est remplacé par un fichier qui ne se déchiffre pas, et
    // l'ancien dossier n'est pas couvert.
    std::fs::write(old.join(&attachment), b"tronquee").unwrap();
    std::fs::write(new.join(&attachment), b"tronquee autrement").unwrap();
    assert_eq!(
        complete_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap(),
        Completed::default()
    );
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), b"tronquee autrement");
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    // Un fichier qui se déchiffre, mais qui est une autre pièce jointe rangée sous ce nom : il
    // ne couvre pas celle-ci.
    let stray = seal_attachment(&a.vault, &format!("{id}-autre"), b"une autre piece jointe").unwrap();
    std::fs::write(new.join(&attachment), &stray).unwrap();
    assert!(open_attachment(&a.vault, &stray).is_ok());
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    std::fs::write(new.join(&attachment), &good).unwrap();

    // Absente du nouveau dossier, elle y est reprise par la complétion. Le retrait de l'ancien
    // dossier, lui, ne la recopie pas (elle a pu y être retirée exprès) : il refuse.
    std::fs::write(old.join(&attachment), &good).unwrap();
    std::fs::remove_file(new.join(&attachment)).unwrap();
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));
    assert!(!new.join(&attachment).exists());
    assert_eq!(
        complete_vault(&old, &new, &a.vault, &CopyHooks::default())
            .unwrap()
            .files,
        1
    );
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), good);

    // Un exemplaire du nouveau qui n'a pas pu être lu (droits, fichier « à la demande ») n'est
    // pas abîmé pour autant : le retrait ne le remplace pas, il refuse. Droits Unix : sous
    // Windows, cette partie ne se compile pas (elle n'a pas d'équivalent simple).
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let path = new.join(&attachment);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        let readable = std::fs::read(&path).is_ok();
        let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default());
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        // La complétion non plus, même d'une autre taille.
        std::fs::write(&path, b"autre taille").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        let completed = complete_vault(&old, &new, &a.vault, &CopyHooks::default());
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        let after = std::fs::read(&path).unwrap();
        std::fs::write(&path, &good).unwrap();
        if readable {
            eprintln!("partie sans effet : le fichier reste lisible malgré ses droits");
        } else {
            assert!(matches!(removed, Err(SyncError::FolderAhead(_))), "{removed:?}");
            assert!(old.exists());
            assert_eq!(completed.unwrap().files, 0);
            assert_eq!(after, b"autre taille");
        }
    }

    // Le retrait de l'ancien dossier répare l'exemplaire du nouveau abîmé à la même taille, que
    // la complétion ne relit pas et que son auteur ne republie pas (le nom est déjà là) : sans
    // cela, l'ancien dossier ne se retirerait jamais. Puis le retrait se poursuit.
    scramble(&new.join(&attachment));
    assert_eq!(
        complete_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap(),
        Completed::default()
    );
    assert_eq!(uncovered(), std::slice::from_ref(&slash));
    let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert_eq!(removed.repaired, 1, "{removed:?}");
    assert_eq!(std::fs::read(new.join(&attachment)).unwrap(), good);
    assert!(!old.exists());
    assert!(tree(&new).keys().all(|path| !path.to_string_lossy().ends_with(".tmp")));
}

/// 1 (quatrième relecture) : un fichier du journal du nouveau dossier qui ne se lit pas un
/// instant (droits, fichier « à la demande » hors ligne) n'est pas abîmé. D'autres appareils l'ont
/// peut-être lu et dépassé : il n'est jamais remplacé. Seul un exemplaire lu en entier et refusé
/// l'est ([`un_fichier_de_journal_abime_est_repare`]).
#[cfg(unix)]
#[test]
fn un_fichier_de_journal_non_lu_n_est_pas_remplace() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, cloud, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&cloud, &usb, &a.vault).unwrap();
    // Dans le nuage, a publie deux fois ; b lit.
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=2 {
        lines.push(format!("nuage {n}"));
        a.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(a.sync(&cloud).docs_sent, 1);
    }
    b.sync(&cloud);
    // Le nuage est injoignable : a passe sur la clé et y écrit.
    let off = dir.path().join("nuage injoignable");
    std::fs::rename(&cloud, &off).unwrap();
    relink(&a, &cloud, &usb);
    a.sync(&usb);
    lines.push("écrit sur la clé".to_owned());
    a.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
    assert_eq!(a.sync(&usb).docs_sent, 1);
    std::fs::rename(&off, &cloud).unwrap();

    // a revient au nuage pendant que ses fichiers du journal qui ont un homonyme sur la clé ne
    // s'y lisent pas.
    let journal = Path::new("devices")
        .join(&a.id)
        .join("docs")
        .join(a.vault.file_name("doc", &notes));
    let homonyms: Vec<PathBuf> = names(&cloud.join(&journal))
        .into_iter()
        .filter(|name| usb.join(&journal).join(name).exists())
        .map(|name| cloud.join(&journal).join(name))
        .collect();
    assert!(!homonyms.is_empty());
    let before: Vec<Vec<u8>> = homonyms.iter().map(|path| std::fs::read(path).unwrap()).collect();
    for path in &homonyms {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o000)).unwrap();
    }
    let readable = std::fs::read(&homonyms[0]).is_ok();
    let (completed, adopted) = relink(&a, &usb, &cloud);
    for path in &homonyms {
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o644)).unwrap();
    }
    if readable {
        eprintln!("essai sans effet : le fichier reste lisible malgré ses droits");
        return;
    }
    for (path, data) in homonyms.iter().zip(&before) {
        assert_eq!(&std::fs::read(path).unwrap(), data, "remplacé : {completed:?}");
    }
    // Ce que la clé a de plus repart par l'état de a, sous un nouveau numéro, et b le reçoit :
    // le journal de a ne se lisait pas dans le nuage, l'instantané de réparation le porte déjà.
    // L'adoption compte donc la part de a, et ne republie pas le document en trop.
    let healed: Vec<String> = names(&cloud.join(&journal))
        .into_iter()
        .filter(|name| name.starts_with('s') && !usb.join(&journal).join(name).exists())
        .collect();
    assert_eq!(healed.len(), 1, "{:?}", names(&cloud.join(&journal)));
    assert_eq!(adopted.docs, 0, "{adopted:?}");
    for _ in 0..2 {
        a.sync(&cloud);
        b.sync(&cloud);
    }
    let text = notes_text(&b);
    assert!(
        text.contains("écrit sur la clé"),
        "b n'a jamais reçu la modification : {text}"
    );
    assert_eq!(text.matches("nuage 2").count(), 1, "{text}");
}

/// 2 (quatrième et cinquième relectures) : un fichier du journal de l'ancien dossier qui ne se
/// lit pas n'est jamais couvert par son nom ni par sa date. Refusé à la lecture (abîmé), il est
/// couvert par l'exemplaire que le nouveau dossier a sous ce nom, s'il y est lu, dans la même
/// suite. Pas lu (droits), seul un exemplaire identique le couvre.
#[test]
fn un_fichier_de_journal_illisible_n_est_couvert_que_dans_la_meme_suite() {
    let (dir, old, a, _) = setup();
    let notes = a.id_of("Notes");
    a.edit(&notes, doc(&["premier paragraphe", "deux"]));
    assert_eq!(a.sync(&old).docs_sent, 1);
    a.edit(&notes, doc(&["premier paragraphe", "deux", "trois"]));
    assert_eq!(a.sync(&old).docs_sent, 1);
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let journal = Path::new("devices")
        .join(&a.id)
        .join("docs")
        .join(a.vault.file_name("doc", &notes));
    let files = names(&old.join(&journal));
    assert_eq!(files.len(), 3, "{files:?}");
    let (first, second, third) = (
        journal.join(&files[0]),
        journal.join(&files[1]),
        journal.join(&files[2]),
    );
    let slash = second.to_string_lossy().replace('\\', "/");
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;
    assert!(uncovered().is_empty());
    let kept = std::fs::read(new.join(&first)).unwrap();
    // Ce qui suit un trou dans le nouveau dossier n'y est lu par personne : un fichier sain de
    // l'ancien dossier que seul ce qui suit le trou contient n'est pas couvert.
    std::fs::remove_file(new.join(&first)).unwrap();
    assert!(uncovered().contains(&slash), "{:?}", uncovered());
    std::fs::write(new.join(&first), &kept).unwrap();

    // Abîmé dans l'ancien dossier (on le quitte parce qu'il est abîmé) : le nouveau a ce fichier,
    // sain, dans la même suite. Couvert, quelle que soit sa date.
    scramble(&old.join(&second));
    set_date(&old.join(&second), &new.join(&second), 60_000);
    assert!(uncovered().is_empty());
    // Abîmé à l'identique des deux côtés : son double exact le couvre (le n° 3, que le nouveau
    // dossier ne lit plus au-delà de ce fichier abîmé, ne l'est plus, lui).
    let good = std::fs::read(new.join(&second)).unwrap();
    std::fs::copy(old.join(&second), new.join(&second)).unwrap();
    assert!(!uncovered().contains(&slash), "{:?}", uncovered());
    std::fs::write(new.join(&second), &good).unwrap();
    // Une autre suite : un autre fichier commun diffère (ici le n° 3, après celui-ci, qui laisse
    // le n° 2 lu dans le nouveau dossier). Pas couvert.
    let kept_third = std::fs::read(new.join(&third)).unwrap();
    scramble(&new.join(&third));
    assert!(uncovered().contains(&slash), "{:?}", uncovered());
    std::fs::write(new.join(&third), &kept_third).unwrap();
    assert!(uncovered().is_empty());
    // Derrière un trou dans le nouveau dossier, personne ne l'y lit : pas couvert.
    std::fs::remove_file(new.join(&first)).unwrap();
    assert!(uncovered().contains(&slash), "{:?}", uncovered());
    std::fs::write(new.join(&first), &kept).unwrap();
    assert!(uncovered().is_empty());

    // Pas lu dans l'ancien dossier : seul un exemplaire identique le couvre. Droits Unix : sous
    // Windows, cette partie ne se compile pas ; le reste de l'essai y tourne.
    std::fs::write(old.join(&second), &good).unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(old.join(&second), std::fs::Permissions::from_mode(0o000)).unwrap();
        let readable = std::fs::read(old.join(&second)).is_ok();
        let sample = uncovered();
        std::fs::set_permissions(old.join(&second), std::fs::Permissions::from_mode(0o644)).unwrap();
        if readable {
            eprintln!("fin d'essai sans effet : le fichier reste lisible malgré ses droits");
        } else {
            assert_eq!(sample, std::slice::from_ref(&slash));
        }
    }

    // Le retrait de l'ancien dossier, abîmé, aboutit.
    scramble(&old.join(&second));
    remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!old.exists());
}

/// 4b (quatrième relecture), revu au cinquième tour : une complétion interrompue au milieu d'un
/// journal que le nouveau dossier n'avait pas ne le reprend pas à la relance (il n'est plus
/// absent : rien ne dit plus que ses numéros sont ceux du dossier courant). Rien ne se perd : ce
/// qui manque voyage par l'état de l'appareil qui change de dossier.
#[test]
fn une_completion_interrompue_ne_perd_rien() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    // Après la copie, b écrit trois fois dans un document dont il n'avait encore rien publié.
    b.sync(&old);
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=3 {
        lines.push(format!("b, ligne {n}"));
        b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(b.sync(&old).docs_sent, 1);
    }
    let journal = Path::new("devices")
        .join(&b.id)
        .join("docs")
        .join(b.vault.file_name("doc", &notes));
    assert!(!usb.join(&journal).exists());
    assert!(names(&old.join(&journal)).len() >= 2);

    // Interrompue juste après le premier fichier de ce journal.
    let partial = |step: CopyStep| match step {
        CopyStep::File(_) if usb.join(&journal).is_dir() && names(&usb.join(&journal)).len() == 1 => {
            Err(SyncError::Cancelled)
        }
        _ => Ok(()),
    };
    let hooks = CopyHooks {
        step: &partial,
        ..CopyHooks::default()
    };
    assert!(matches!(
        complete_vault(&old, &usb, &a.vault, &hooks),
        Err(SyncError::Cancelled)
    ));
    assert_eq!(names(&usb.join(&journal)).len(), 1);

    // a change de dossier : le journal de b n'est pas repris au-delà, mais a, qui le lit dans le
    // dossier courant avant de partir, republie ce qui manque.
    let (_, adopted) = relink(&a, &old, &usb);
    assert_eq!(names(&usb.join(&journal)).len(), 1);
    assert_eq!(adopted.docs, 1, "{adopted:?}");
    a.sync(&usb);
    let c = Device::new(
        3,
        Vault::unlock(&read_header(&usb).unwrap().unwrap(), PASSPHRASE).unwrap(),
    );
    c.sync(&usb);
    c.sync(&usb);
    assert!(notes_text(&c).contains("b, ligne 3"), "{}", notes_text(&c));
}

/// 1 (cinquième relecture) : un journal n'est recopié que s'il est absent du nouveau dossier, et
/// seulement jusqu'où un lecteur le lit. Ce qui suit un trou n'est « présent » nulle part : le
/// retrait de l'ancien dossier ne contredit jamais le compte rendu, et l'auteur du journal reste lu.
#[test]
fn un_journal_n_est_recopie_que_jusqu_ou_il_se_lit() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let journal = Path::new("devices")
        .join(&b.id)
        .join("docs")
        .join(b.vault.file_name("doc", &notes));
    let mut lines = vec!["premier paragraphe".to_owned()];
    let mut write = |text: &str| {
        lines.push(text.to_owned());
        b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(b.sync(&old).docs_sent, 1);
    };
    // b a un journal pour Notes avant la copie.
    write("b, avant la copie");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    assert_eq!(names(&usb.join(&journal)).len(), 1);
    // Puis trois fichiers de plus dans l'ancien dossier, dont le deuxième n'y est pas encore arrivé.
    write("b, deux");
    write("b, trois");
    write("b, quatre");
    let third = names(&old.join(&journal))[2].clone();
    std::fs::remove_file(old.join(&journal).join(&third)).unwrap();

    let (completed, _) = relink(&a, &old, &usb);
    // La clé a déjà un journal de b : rien n'y est recopié, ni avant ni après le trou.
    assert_eq!(names(&usb.join(&journal)).len(), 1, "{completed:?}");
    a.sync(&usb);
    // Le n° 4 de l'ancien dossier, derrière le trou, n'a été lu par personne : l'ancien dossier
    // n'est pas couvert, comme le compte rendu le dit.
    assert!(matches!(
        remove_vault(&old, &usb, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));

    // b passe à son tour sur la clé (l'ancien dossier est débranché) et y écrit : son journal y
    // reste lisible, et tout le monde reçoit ce texte.
    let off = dir.path().join("ancien débranché");
    std::fs::rename(&old, &off).unwrap();
    let (completed, _) = relink(&b, &old, &usb);
    assert!(completed.source_missing);
    b.sync(&usb);
    lines.push("b écrit sur la clé".to_owned());
    b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
    for _ in 0..2 {
        b.sync(&usb);
        a.sync(&usb);
    }
    let c = Device::new(
        3,
        Vault::unlock(&read_header(&usb).unwrap().unwrap(), PASSPHRASE).unwrap(),
    );
    c.sync(&usb);
    c.sync(&usb);
    for device in [&a, &c] {
        let text = notes_text(device);
        assert!(
            text.contains("b écrit sur la clé") && text.contains("b, deux"),
            "{text}"
        );
    }
}

/// 1 (cinquième relecture), journal absent du nouveau dossier : seul ce qu'un lecteur en lit
/// est recopié, rien au-delà d'un trou.
#[test]
fn un_journal_absent_est_recopie_jusqu_au_trou() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let journal = Path::new("devices")
        .join(&b.id)
        .join("docs")
        .join(b.vault.file_name("doc", &notes));
    b.sync(&old);
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=3 {
        lines.push(format!("b, ligne {n}"));
        b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(b.sync(&old).docs_sent, 1);
    }
    let files = names(&old.join(&journal));
    assert_eq!(files.len(), 3, "{files:?}");
    std::fs::remove_file(old.join(&journal).join(&files[1])).unwrap();
    complete_vault(&old, &usb, &a.vault, &CopyHooks::default()).unwrap();
    assert_eq!(names(&usb.join(&journal)), [files[0].clone()]);
}

/// 4 (cinquième relecture) : un journal dont le nouveau dossier n'a que des fichiers cachés (les
/// fantômes d'iCloud « Optimiser le stockage », `.0000….enc.icloud`) n'est pas absent : rien n'y
/// est recopié à côté.
#[test]
fn un_journal_fantome_n_est_pas_absent() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let journal = Path::new("devices")
        .join(&b.id)
        .join("docs")
        .join(b.vault.file_name("doc", &notes));
    b.sync(&old);
    b.edit(&notes, doc(&["premier paragraphe", "b, une ligne"]));
    assert_eq!(b.sync(&old).docs_sent, 1);
    let file = names(&old.join(&journal))[0].clone();
    std::fs::create_dir_all(usb.join(&journal)).unwrap();
    std::fs::write(usb.join(&journal).join(format!(".{file}.icloud")), b"fantome").unwrap();
    let completed = complete_vault(&old, &usb, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!usb.join(&journal).join(&file).exists(), "{completed:?}");
}

/// 3 : un sous-dossier illisible du dossier courant n'emporte pas le reste. Il est seul laissé
/// de côté, et compté ; tout ce qui se lit est repris.
#[cfg(unix)]
#[test]
fn un_sous_dossier_illisible_ne_fait_pas_sauter_la_completion() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, old, a, b) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    // Après la copie : a et b publient chacun une page, a une pièce jointe.
    let of_a = a.create("Publiée par a", PageKind::Spreadsheet, json!({ "v": 1 }));
    b.create("Publiée par b", PageKind::Spreadsheet, json!({ "v": 2 }));
    let image = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(a.attachments.path().join(&image), b"image").unwrap();
    a.sync(&old);
    b.sync(&old);
    let page_of_a = Path::new("devices")
        .join(&a.id)
        .join("pages")
        .join(format!("{}.enc", a.vault.file_name("page", &of_a)));
    let attachment = Path::new("attachments").join(format!("{}.enc", a.vault.file_name("attachment", &image)));
    assert!(!usb.join(&page_of_a).exists() && !usb.join(&attachment).exists());

    let pages_of_b = old.join("devices").join(&b.id).join("pages");
    std::fs::set_permissions(&pages_of_b, std::fs::Permissions::from_mode(0o000)).unwrap();
    let readable = std::fs::read_dir(&pages_of_b).is_ok();
    let completed = complete_vault(&old, &usb, &a.vault, &CopyHooks::default());
    std::fs::set_permissions(&pages_of_b, std::fs::Permissions::from_mode(0o755)).unwrap();
    let completed = completed.expect("un sous-dossier illisible a bloqué le changement de dossier");
    if readable {
        eprintln!("essai sans effet : le dossier reste lisible malgré ses droits");
        return;
    }
    assert_eq!(completed.unreadable, 1, "{completed:?}");
    assert!(!completed.source_missing);
    // La page de a, sa pièce jointe et les fiches des deux appareils ont été reprises.
    assert!(completed.files >= 3, "{completed:?}");
    assert!(usb.join(&page_of_a).is_file() && usb.join(&attachment).is_file());
    // La page de b, elle, manque encore : une seconde complétion, dossier lisible, la reprend.
    assert_eq!(
        complete_vault(&old, &usb, &a.vault, &CopyHooks::default())
            .unwrap()
            .files,
        1
    );
}

/// 4 : le dossier courant disparaît pendant la complétion (support débranché). Elle s'arrête et
/// le dit : elle ne passe pas pour complète.
#[test]
fn un_dossier_courant_debranche_pendant_la_completion_est_dit() {
    let (dir, old, a, _) = setup();
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    for n in 0..8 {
        a.create(&format!("Page {n}"), PageKind::Spreadsheet, json!({ "v": n }));
    }
    assert_eq!(a.sync(&old).sent, 8);
    let off = dir.path().join("débranché");
    let unplug = |step: CopyStep| {
        if step == CopyStep::File(2) {
            std::fs::rename(&old, &off).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &unplug,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &usb, &a.vault, &hooks).unwrap();
    assert_eq!(completed.files, 2, "{completed:?}");
    assert!(
        completed.source_missing,
        "complétion interrompue donnée pour complète : {completed:?}"
    );
    assert!(tree(&usb).keys().all(|path| !path.to_string_lossy().contains(".tmp")));

    // Débranché avant le parcours, après la lecture de l'en-tête : le parcours ne trouve plus
    // rien, sans erreur, et cela ne passe pas non plus pour une complétion faite.
    std::fs::rename(&off, &old).unwrap();
    let early = |step: CopyStep| {
        if step == CopyStep::Started {
            std::fs::rename(&old, &off).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &early,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &usb, &a.vault, &hooks).unwrap();
    assert_eq!((completed.files, completed.source_missing), (0, true), "{completed:?}");

    // Un fichier seul qui disparaît (journal compacté par un autre appareil) n'arrête rien.
    std::fs::rename(&off, &old).unwrap();
    let pages = Path::new("devices").join(&a.id).join("pages");
    let missing: Vec<String> = names(&old.join(&pages))
        .into_iter()
        .filter(|name| !usb.join(&pages).join(name).exists())
        .collect();
    assert!(missing.len() >= 5, "{missing:?}");
    let vanish = |step: CopyStep| {
        if step == CopyStep::File(0) {
            std::fs::remove_file(old.join(&pages).join(missing.last().unwrap())).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &vanish,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &usb, &a.vault, &hooks).unwrap();
    assert!(!completed.source_missing, "{completed:?}");
    assert_eq!(completed.files as usize, missing.len() - 1, "{completed:?}");
}

/// 5 : une version nommée supprimée ici ne revient pas, même si son fichier est relu : la copie
/// sur une clé exFAT ou FAT n'en garde pas la date à la nanoseconde. Vaut pour « changer de
/// dossier » comme pour « déplacer » (qui ne réaligne rien).
#[test]
fn une_version_nommee_supprimee_ne_revient_pas_meme_relue() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let named = a
        .store
        .lock()
        .unwrap()
        .create_version(&notes, inkoi_core::versions::VersionOrigin::Manual, Some("Envoyé"))
        .unwrap();
    assert_eq!(a.sync(&old).versions_sent, 1);
    assert_eq!(b.sync(&old).versions_received, 1);
    b.store.lock().unwrap().delete_version(&named.id).unwrap();
    assert_eq!(b.sync(&old).versions_received, 0);

    // La date des versions nommées est arrondie par le support : décalée de 7 ms dans la copie.
    let shifted = |name: &str| -> PathBuf {
        let folder = dir.path().join(name);
        copy(&old, &folder, &a.vault).unwrap();
        for path in tree(&folder)
            .keys()
            .filter(|path| path.components().any(|part| part.as_os_str() == "versions"))
        {
            set_date(&folder.join(path), &folder.join(path), 7);
        }
        folder
    };
    // Changer de dossier.
    let moved = shifted("Clé exFAT");
    relink(&b, &old, &moved);
    for _ in 0..2 {
        let report = b.sync(&moved);
        assert_eq!(report.versions_received, 0, "la version supprimée sur b est revenue");
    }
    assert!(b.store.lock().unwrap().get_version(&named.id).is_err());
    // Déplacer : l'appareil qui a copié synchronise dans la copie, sans rien réaligner.
    let other = shifted("Autre clé");
    assert_eq!(b.sync(&other).versions_received, 0);
    assert!(b.store.lock().unwrap().get_version(&named.id).is_err());
    // Chez son auteur, elle est toujours là, et toujours publiée.
    assert!(a.store.lock().unwrap().get_version(&named.id).is_ok());
    assert_eq!(a.sync(&old).versions_sent, 0);
}

/// 6 (troisième relecture), revu au cinquième tour : un fichier du journal abîmé dans le nouveau
/// dossier n'est jamais remplacé par celui du dossier courant (rien ne prouve qu'il s'agit du même,
/// ni qu'aucun appareil n'a lu le sien). Il est signalé, et ce que l'appareil qui change de
/// dossier en connaît y repart sous son propre journal, là où tout lecteur le lit.
#[test]
fn un_fichier_de_journal_abime_dans_le_nouveau_dossier_est_signale() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let file = Path::new("devices")
        .join(&a.id)
        .join("docs")
        .join(a.vault.file_name("doc", &notes))
        .join("0000000000000001.enc");
    scramble(&new.join(&file));
    let damaged = std::fs::read(new.join(&file)).unwrap();
    assert_eq!(
        uncovered_files(&old, &new, &a.vault).unwrap().sample,
        [file.to_string_lossy().replace('\\', "/")]
    );
    // b change de dossier : le fichier n'est pas remplacé, il est signalé.
    let (completed, adopted) = relink(&b, &old, &new);
    assert_eq!((completed.files, completed.damaged), (0, 1), "{completed:?}");
    assert_eq!(std::fs::read(new.join(&file)).unwrap(), damaged);
    // Ce que b en connaît repart sous son journal : un appareil neuf le lit.
    assert_eq!(adopted.docs, 1, "{adopted:?}");
    b.sync(&new);
    let c = Device::new(
        3,
        Vault::unlock(&read_header(&new).unwrap().unwrap(), PASSPHRASE).unwrap(),
    );
    c.sync(&new);
    c.sync(&new);
    assert!(notes_text(&c).contains("premier paragraphe"), "{}", notes_text(&c));
    // Abîmé des deux côtés : rien n'est signalé (le dossier courant n'a rien de lisible).
    scramble(&old.join(&file));
    let completed = complete_vault(&old, &new, &b.vault, &CopyHooks::default()).unwrap();
    assert_eq!((completed.files, completed.damaged), (0, 0), "{completed:?}");
    assert_eq!(std::fs::read(new.join(&file)).unwrap(), damaged);
}

/// Un appareil neuf, relié au coffre de `root` avec la phrase secrète.
fn newcomer(n: u64, root: &Path) -> Device {
    Device::new(
        n,
        Vault::unlock(&read_header(root).unwrap().unwrap(), PASSPHRASE).unwrap(),
    )
}

/// Y1b (sixième relecture) : une complétion interrompue au milieu d'un journal compacté ne laisse
/// jamais à son auteur un journal qu'on ne lit plus. Le journal est recopié dans l'ordre où un
/// lecteur le lit (instantané d'abord) : toute interruption laisse un début lisible, et ce que
/// l'auteur y écrit ensuite est lu.
#[test]
fn une_completion_interrompue_dans_un_journal_compacte_ne_bloque_pas_son_auteur() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let journal = Path::new("devices")
        .join(&b.id)
        .join("docs")
        .join(b.vault.file_name("doc", &notes));
    // Après la copie, b écrit 70 fois : son journal est compacté en un instantané suivi de
    // quelques mises à jour.
    b.sync(&old);
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=70 {
        lines.push(format!("b, ligne {n}"));
        b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
        assert_eq!(b.sync(&old).docs_sent, 1);
    }
    let files = names(&old.join(&journal));
    assert!(files.iter().any(|name| name.starts_with('s')), "{files:?}");
    assert!(!usb.join(&journal).exists());

    // Interrompue juste après le premier fichier de ce journal.
    let partial = |step: CopyStep| match step {
        CopyStep::File(_) if usb.join(&journal).is_dir() && names(&usb.join(&journal)).len() == 1 => {
            Err(SyncError::Cancelled)
        }
        _ => Ok(()),
    };
    let hooks = CopyHooks {
        step: &partial,
        ..CopyHooks::default()
    };
    assert!(matches!(
        complete_vault(&old, &usb, &a.vault, &hooks),
        Err(SyncError::Cancelled)
    ));
    let copied = names(&usb.join(&journal));
    assert_eq!(copied.len(), 1);
    assert!(copied[0].starts_with('s'), "un lecteur ne lit pas {copied:?} seul");

    // a change de dossier ; l'ancien dossier disparaît ; b le suit et écrit sur la clé.
    relink(&a, &old, &usb);
    a.sync(&usb);
    std::fs::rename(&old, dir.path().join("ancien débranché")).unwrap();
    let (completed, _) = relink(&b, &old, &usb);
    assert!(completed.source_missing);
    b.sync(&usb);
    lines.push("b écrit sur la clé".to_owned());
    b.edit(&notes, doc(&lines.iter().map(String::as_str).collect::<Vec<_>>()));
    for _ in 0..4 {
        b.sync(&usb);
        a.sync(&usb);
    }
    let c = newcomer(3, &usb);
    c.sync(&usb);
    c.sync(&usb);
    for device in [&a, &c] {
        let text = notes_text(device);
        assert!(text.contains("b écrit sur la clé"), "{text}");
        assert!(text.contains("b, ligne 70"), "{text}");
    }
}

/// Y2 (sixième relecture) : un appareil qui adopte un dossier où son propre journal ne se lit
/// pas d'un bout à l'autre (fichier abîmé, trou) y pose un instantané de son état au numéro
/// suivant. Rien n'est remplacé ; un lecteur arrêté devant le fichier abîmé lit l'instantané, et
/// ce que l'appareil écrit ensuite est lu de tous, appareils neufs compris.
#[test]
fn un_journal_abime_de_son_auteur_est_couvert_par_un_instantane() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let journal = Path::new("devices")
        .join(&a.id)
        .join("docs")
        .join(a.vault.file_name("doc", &notes));
    let first = journal.join("0000000000000001.enc");
    scramble(&new.join(&first));
    let damaged = std::fs::read(new.join(&first)).unwrap();

    let (completed, _) = relink(&a, &old, &new);
    assert_eq!(completed.damaged, 1, "{completed:?}");
    assert_eq!(std::fs::read(new.join(&first)).unwrap(), damaged, "remplacé");
    a.edit(&notes, doc(&["premier paragraphe", "a écrit après le changement"]));
    for _ in 0..3 {
        a.sync(&new);
    }
    relink(&b, &old, &new);
    for _ in 0..3 {
        b.sync(&new);
        a.sync(&new);
    }
    let c = newcomer(3, &new);
    c.sync(&new);
    c.sync(&new);
    for device in [&b, &c] {
        let text = notes_text(device);
        assert!(text.contains("a écrit après le changement"), "{text}");
    }
}

/// Y3 (sixième relecture) : pour retirer l'ancien dossier, une version de page ou une version
/// nommée du nouveau dossier qui ne s'ouvre pas ne couvre rien, quelle que soit sa date.
#[test]
fn une_version_abimee_du_nouveau_dossier_ne_couvre_rien() {
    use inkoi_core::versions::VersionOrigin;
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let named = a
        .store
        .lock()
        .unwrap()
        .create_version(&notes, VersionOrigin::Manual, Some("Relu"))
        .unwrap();
    a.sync(&old);
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    b.edit(&budget, json!({ "v": 13 }));
    b.sync(&old);
    let uncovered = || uncovered_files(&old, &new, &a.vault).unwrap().sample;

    // La version de page du nouveau dossier, plus ancienne, s'abîme et prend une date plus
    // récente : elle ne couvre pas celle, lisible, de l'ancien dossier.
    let page = Path::new("devices")
        .join(&b.id)
        .join("pages")
        .join(format!("{}.enc", b.vault.file_name("page", &budget)));
    scramble(&new.join(&page));
    set_date(&new.join(&page), &old.join(&page), 60_000);
    let page_slash = page.to_string_lossy().replace('\\', "/");
    assert!(uncovered().contains(&page_slash), "{:?}", uncovered());
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));

    // Même chose pour une version nommée.
    let version = Path::new("devices")
        .join(&a.id)
        .join("versions")
        .join(a.vault.file_name("page", &notes))
        .join(format!("{}.enc", a.vault.file_name("version", &named.id)));
    assert!(new.join(&version).is_file(), "{version:?}");
    scramble(&new.join(&version));
    set_date(&new.join(&version), &old.join(&version), 60_000);
    let version_slash = version.to_string_lossy().replace('\\', "/");
    assert!(uncovered().contains(&version_slash), "{:?}", uncovered());
    assert!(old.join(&page).exists() && old.join(&version).exists());
}

/// Un retrait de l'ancien dossier interrompu (support débranché, erreur) reprend à la relance :
/// l'en-tête n'est pas supprimé d'abord, il est mis de côté sous un nom caché, et ce dossier
/// n'est plus un coffre pour personne pendant le retrait. Arrêté par une erreur, le retrait rend
/// l'en-tête ; seul un arrêt brutal le laisse de côté, et le retrait suivant reprend.
#[test]
fn un_retrait_interrompu_reprend() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let stop = |step: CopyStep| match step {
        CopyStep::File(3) => Err(SyncError::Cancelled),
        _ => Ok(()),
    };
    let hooks = CopyHooks {
        step: &stop,
        ..CopyHooks::default()
    };
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &hooks),
        Err(SyncError::Cancelled)
    ));
    assert!(old.exists() && is_vault(&old), "l’en-tête n’a pas été rendu");
    assert!(!inkoi_sync::relocate::removal_started(&old));
    let crash = |step: CopyStep| match step {
        CopyStep::File(1) => panic!("arrêt brutal"),
        _ => Ok(()),
    };
    let hooks = CopyHooks {
        step: &crash,
        ..CopyHooks::default()
    };
    assert!(catch_unwind(AssertUnwindSafe(|| remove_vault(&old, &new, &a.vault, &hooks))).is_err());
    assert!(old.exists() && !is_vault(&old));
    assert!(inkoi_sync::relocate::removal_started(&old));
    let removed = remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert!(removed.files > 0, "{removed:?}");
    assert!(!old.exists());
}

/* Limites laissées par la PR 554 : journal réparé à chaque passage, compacté après réparation,
recopie arrêtée au premier fichier laissé de côté, en-tête rendu. */

/// Le journal d'un appareil pour un document, relatif au coffre.
fn journal_of(device: &Device, doc_id: &str) -> PathBuf {
    Path::new("devices")
        .join(&device.id)
        .join("docs")
        .join(device.vault.file_name("doc", doc_id))
}

/// Chaque paragraphe, lu une seule fois par chaque appareil (aucun texte en double à la fusion).
fn each_once(devices: &[&Device], lines: &[String]) {
    for device in devices {
        let text = notes_text(device);
        for line in lines {
            let quoted = serde_json::to_string(line).unwrap();
            assert_eq!(text.matches(&quoted).count(), 1, "{line} chez {} : {text}", device.id);
        }
    }
}

/// Les paragraphes d'un document, dans l'ordre où la page les montre.
fn paragraphs(device: &Device, id: &str) -> Vec<String> {
    let content = device.store.lock().unwrap().get_page(id).unwrap().content;
    content["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|block| block["content"][0]["text"].as_str().unwrap_or_default().to_owned())
        .collect()
}

fn joined(lines: &[String]) -> serde_json::Value {
    doc(&lines.iter().map(String::as_str).collect::<Vec<_>>())
}

/// L1 : un journal réparé par un instantané se compacte de nouveau. Le fichier refusé que
/// l'instantané couvre ne compte plus comme un défaut du journal : l'adoption ne republie pas ce
/// que l'instantané contient, le compactage reprend (nombre de fichiers borné), et le fichier
/// abîmé reste à sa place : le compactage ne supprime que ce qu'il a lu.
#[test]
fn un_journal_repare_se_compacte_de_nouveau() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let journal = new.join(journal_of(&a, &notes));
    let first = journal.join("0000000000000001.enc");
    scramble(&first);
    let damaged = std::fs::read(&first).unwrap();

    let (_, adopted) = relink(&a, &old, &new);
    assert_eq!(names(&journal), ["0000000000000001.enc", "s0000000000000002.enc"]);
    assert_eq!(adopted.docs, 0, "l'instantané porte déjà la part de a : {adopted:?}");
    assert_eq!(a.sync(&new).docs_sent, 0, "rien à republier");

    let mut lines = vec!["premier paragraphe".to_owned()];
    let mut snapshots = std::collections::BTreeSet::new();
    let mut most = 0;
    for n in 1..=150 {
        lines.push(format!("a, ligne {n}"));
        a.edit(&notes, joined(&lines));
        assert_eq!(a.sync(&new).docs_sent, 1);
        let files = names(&journal);
        most = most.max(files.len());
        snapshots.extend(files.iter().filter(|f| f.starts_with('s')).cloned());
        // Le fichier abîmé reste tel quel, compactage ou non : le compactage ne supprime que ce
        // qu'il a lu. Le journal se lit depuis un instantané.
        assert_eq!(std::fs::read(&first).unwrap(), damaged, "remplacé ou effacé");
        assert!(Journal::new(&new, &a.vault, &a.id).reads_through(&notes), "{files:?}");
    }
    assert!(
        snapshots.len() >= 3,
        "pas de compactage après la réparation : {snapshots:?}"
    );
    assert!(most <= 70, "journal sans fin : {most} fichiers");
    assert_eq!(std::fs::read(&first).unwrap(), damaged, "le fichier abîmé est effacé");

    // Trois appareils, dont un neuf : chaque paragraphe une seule fois.
    relink(&b, &old, &new);
    for _ in 0..3 {
        b.sync(&new);
        a.sync(&new);
    }
    let c = newcomer(3, &new);
    c.sync(&new);
    c.sync(&new);
    each_once(&[&a, &b, &c], &lines);
}

/// L2 : sans changer de dossier, un passage ordinaire répare le journal de son auteur quand il
/// ne se lit plus d'un bout à l'autre, par un instantané au numéro suivant, sans rien remplacer.
/// Avant, b (qui avait déjà lu le fichier abîmé) recevait la suite, un appareil neuf jamais.
#[test]
fn un_passage_ordinaire_repare_le_journal_de_son_auteur() {
    let (_dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let journal = root.join(journal_of(&a, &notes));
    let first = journal.join("0000000000000001.enc");
    scramble(&first);
    let damaged = std::fs::read(&first).unwrap();

    let lines = vec![
        "premier paragraphe".to_owned(),
        "écrit après le fichier abîmé".to_owned(),
    ];
    a.edit(&notes, joined(&lines));
    assert_eq!(a.sync(&root).docs_sent, 1);
    assert_eq!(std::fs::read(&first).unwrap(), damaged, "remplacé");
    assert!(
        Journal::new(&root, &a.vault, &a.id).reads_through(&notes),
        "{:?}",
        names(&journal)
    );
    // Un second passage ne pose rien de plus.
    let files = names(&journal);
    a.sync(&root);
    assert_eq!(names(&journal), files);

    for _ in 0..2 {
        b.sync(&root);
        a.sync(&root);
    }
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    each_once(&[&a, &b, &c], &lines);
}

/// L2 bis : « Déplacer » recopie un journal abîmé tel quel ; le premier passage dans le nouveau
/// dossier le répare, sans que l'appareil ait rien écrit.
#[test]
fn deplacer_un_journal_abime_le_repare_au_premier_passage() {
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let first = journal_of(&a, &notes).join("0000000000000001.enc");
    // Abîmé sur place sans que sa taille ni sa date changent (altération du support) : la liste
    // des fichiers du journal est la même, seul le changement de dossier le fait relire.
    let date = old.join(&first).metadata().unwrap().modified().unwrap();
    scramble(&old.join(&first));
    std::fs::File::options()
        .write(true)
        .open(old.join(&first))
        .unwrap()
        .set_modified(date)
        .unwrap();
    let damaged = std::fs::read(old.join(&first)).unwrap();
    let new = dir.path().join("Disque").join("Inkoi");
    copy(&old, &new, &a.vault).unwrap();
    assert_eq!(std::fs::read(new.join(&first)).unwrap(), damaged);
    assert!(!Journal::new(&new, &a.vault, &a.id).reads_through(&notes));

    // Déplacer : même état, rien à réaligner ; le passage suivant ne publie rien.
    let report = a.sync(&new);
    assert_eq!(report.docs_sent, 0, "{report:?}");
    assert!(Journal::new(&new, &a.vault, &a.id).reads_through(&notes));
    assert_eq!(std::fs::read(new.join(&first)).unwrap(), damaged, "remplacé");

    relink(&b, &old, &new);
    b.sync(&new);
    let c = newcomer(3, &new);
    c.sync(&new);
    c.sync(&new);
    each_once(&[&a, &b, &c], &["premier paragraphe".to_owned()]);
}

/// L3 : la recopie d'un journal absent du nouveau dossier s'arrête au premier fichier laissé de
/// côté (droits retirés, fichier « à la demande » hors ligne) : ce que le nouveau dossier a de ce
/// journal se lit depuis le début, ou il n'en a rien. Le reste voyage par l'état de l'appareil.
#[cfg(unix)]
#[test]
fn une_recopie_s_arrete_au_premier_fichier_laisse_de_cote() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, old, a, b) = setup();
    let notes = a.id_of("Notes");
    let usb = dir.path().join("USB");
    copy(&old, &usb, &a.vault).unwrap();
    let journal = journal_of(&b, &notes);
    // Après la copie, b écrit 70 fois : un instantané suivi de quelques mises à jour.
    let mut lines = vec!["premier paragraphe".to_owned()];
    for n in 1..=70 {
        lines.push(format!("b, ligne {n}"));
        b.edit(&notes, joined(&lines));
        assert_eq!(b.sync(&old).docs_sent, 1);
    }
    let files = names(&old.join(&journal));
    let snapshot = old
        .join(&journal)
        .join(files.iter().find(|f| f.starts_with('s')).unwrap());
    assert!(files.len() > 1, "{files:?}");
    assert!(!usb.join(&journal).exists());

    // L'instantané devient illisible une fois le parcours fait, avant la première écriture.
    let hidden = dir.path().join("instantané mis de côté");
    let lock = |step: CopyStep| {
        if step == CopyStep::File(0) {
            std::fs::set_permissions(&snapshot, std::fs::Permissions::from_mode(0o000)).unwrap();
            // Sous root, les droits ne disent rien : un dossier à sa place ne se lit pas non plus.
            if std::fs::read(&snapshot).is_ok() {
                std::fs::set_permissions(&snapshot, std::fs::Permissions::from_mode(0o600)).unwrap();
                std::fs::rename(&snapshot, &hidden).unwrap();
                std::fs::create_dir(&snapshot).unwrap();
            }
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &lock,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&old, &usb, &a.vault, &hooks).unwrap();
    assert!(completed.unreadable >= 1, "{completed:?}");
    let copied = if usb.join(&journal).exists() {
        names(&usb.join(&journal))
    } else {
        Vec::new()
    };
    assert!(
        Journal::new(&usb, &b.vault, &b.id).reads_through(&notes),
        "début illisible recopié : {copied:?}"
    );

    // Rendu lisible ; b change de dossier : tout arrive, une seule fois.
    if hidden.exists() {
        std::fs::remove_dir(&snapshot).unwrap();
        std::fs::rename(&hidden, &snapshot).unwrap();
    }
    std::fs::set_permissions(&snapshot, std::fs::Permissions::from_mode(0o600)).unwrap();
    relink(&a, &old, &usb);
    relink(&b, &old, &usb);
    for _ in 0..3 {
        b.sync(&usb);
        a.sync(&usb);
    }
    let c = newcomer(3, &usb);
    c.sync(&usb);
    c.sync(&usb);
    each_once(&[&a, &b, &c], &lines);
}

/// L4 : un retrait arrêté par un fichier réécrit entre-temps (un autre appareil écrit encore)
/// rend l'en-tête sous son nom : le dossier reste un coffre pour cet appareil. Un retrait
/// relancé reprend.
#[test]
fn un_retrait_arrete_rend_l_en_tete() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    // b écrit dans l'ancien dossier pendant le retrait, après le contrôle d'ensemble : son
    // passage a commencé avant que l'en-tête ne soit mis de côté.
    let marker = old.join(".inkoi-retrait.json");
    let header = old.join(inkoi_sync::HEADER_FILE);
    let write = |step: CopyStep| {
        if step == CopyStep::File(0) {
            std::fs::rename(&marker, &header).unwrap();
            b.edit(&budget, json!({ "v": 14 }));
            b.sync(&old);
            std::fs::rename(&header, &marker).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &write,
        ..CopyHooks::default()
    };
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &hooks),
        Err(SyncError::FolderAhead(_))
    ));
    assert!(is_vault(&old), "l’en-tête n’a pas été rendu");
    assert!(!inkoi_sync::relocate::removal_started(&old));
    assert_eq!(read_header(&old).unwrap().unwrap().vault, a.vault.id());
    // b continue dans l'ancien dossier.
    b.edit(&budget, json!({ "v": 15 }));
    b.sync(&old);

    // b rejoint le nouveau dossier : le retrait relancé aboutit.
    relink(&b, &old, &new);
    b.sync(&new);
    remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!old.exists());
    a.sync(&new);
    assert!(a.pages().iter().any(|(_, _, content)| *content == json!({ "v": 15 })));
}

/// L4 bis : un retrait qui échoue en cours de route (support retiré, annulation) rend l'en-tête ;
/// seul un arrêt brutal le laisse de côté, et le retrait suivant reprend. « Le garder » après un
/// retrait commencé rend l'en-tête aussi (`restore_header`).
#[test]
fn un_retrait_commence_puis_garde_rend_l_en_tete() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let crash = |step: CopyStep| match step {
        CopyStep::File(2) => panic!("arrêt brutal"),
        _ => Ok(()),
    };
    let hooks = CopyHooks {
        step: &crash,
        ..CopyHooks::default()
    };
    let crashed = catch_unwind(AssertUnwindSafe(|| remove_vault(&old, &new, &a.vault, &hooks)));
    assert!(crashed.is_err());
    assert!(!is_vault(&old) && inkoi_sync::relocate::removal_started(&old));
    assert!(inkoi_sync::relocate::restore_header(&old).unwrap());
    assert!(is_vault(&old) && !inkoi_sync::relocate::removal_started(&old));
    assert_eq!(read_header(&old).unwrap().unwrap().vault, a.vault.id());
    assert!(!inkoi_sync::relocate::restore_header(&old).unwrap(), "rien à rendre");
    // Un en-tête déjà là n'est jamais remplacé : celui mis de côté est seulement retiré.
    let header = old.join(inkoi_sync::HEADER_FILE);
    let (original, date) = (
        std::fs::read(&header).unwrap(),
        header.metadata().unwrap().modified().unwrap(),
    );
    let kept = format!("{}\n", std::fs::read_to_string(&header).unwrap());
    std::fs::write(&header, &kept).unwrap();
    std::fs::copy(&header, old.join(".inkoi-retrait.json")).unwrap();
    std::fs::write(&header, format!("{kept} ")).unwrap();
    assert!(!inkoi_sync::relocate::restore_header(&old).unwrap());
    assert_eq!(std::fs::read_to_string(&header).unwrap(), format!("{kept} "));
    assert!(!inkoi_sync::relocate::removal_started(&old));
    std::fs::write(&header, original).unwrap();
    std::fs::File::options()
        .write(true)
        .open(&header)
        .unwrap()
        .set_modified(date)
        .unwrap();
    remove_vault(&old, &new, &a.vault, &CopyHooks::default()).unwrap();
    assert!(!old.exists());
}

/// Mineur : pour retirer l'ancien dossier, une version nommée du nouveau dossier ne couvre la
/// sienne que si elle s'ouvre **et** qu'elle est bien celle de son chemin (même version, même
/// page). Une autre version rangée sous ce nom (fichier déplacé, renommé), plus récente, ne
/// couvre rien.
#[test]
fn une_version_nommee_d_un_autre_nom_ne_couvre_rien() {
    use inkoi_core::versions::VersionOrigin;
    let (dir, old, a, _) = setup();
    let notes = a.id_of("Notes");
    let named: Vec<_> = ["Relu", "Envoyé"]
        .into_iter()
        .map(|label| {
            a.edit(&notes, doc(&["premier paragraphe", label]));
            a.store
                .lock()
                .unwrap()
                .create_version(&notes, VersionOrigin::Manual, Some(label))
                .unwrap()
        })
        .collect();
    a.sync(&old);
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let path = |id: &str| {
        Path::new("devices")
            .join(&a.id)
            .join("versions")
            .join(a.vault.file_name("page", &notes))
            .join(format!("{}.enc", a.vault.file_name("version", id)))
    };
    let (first, second) = (path(&named[0].id), path(&named[1].id));
    assert_ne!(first, second);
    assert!(new.join(&first).is_file() && new.join(&second).is_file());
    assert!(uncovered_files(&old, &new, &a.vault).unwrap().sample.is_empty());
    // Dans le nouveau dossier, la seconde version prend la place de la première, plus récente.
    std::fs::copy(new.join(&second), new.join(&first)).unwrap();
    set_date(&new.join(&first), &old.join(&first), 60_000);
    let sample = uncovered_files(&old, &new, &a.vault).unwrap().sample;
    assert_eq!(sample, [first.to_string_lossy().replace('\\', "/")]);
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &CopyHooks::default()),
        Err(SyncError::FolderAhead(_))
    ));
    assert!(old.join(&first).exists() && is_vault(&old));
}

/// L4 ter : une écriture faite pendant le premier contrôle (un appareil écrit encore dans
/// l'ancien dossier) est vue par le contrôle d'ensemble, une fois l'en-tête de côté, avant le
/// premier retrait : rien n'est retiré, et l'en-tête est rendu.
#[test]
fn une_ecriture_pendant_le_controle_arrete_le_retrait_avant_tout_retrait() {
    let (dir, old, a, b) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let budget = b.id_of("Budget");
    let marker = old.join(".inkoi-retrait.json");
    let header = old.join(inkoi_sync::HEADER_FILE);
    let before = Mutex::new(BTreeMap::new());
    let write = |step: CopyStep| {
        if step == CopyStep::Started {
            std::fs::rename(&marker, &header).unwrap();
            b.edit(&budget, json!({ "v": 16 }));
            b.sync(&old);
            *before.lock().unwrap() = tree(&old);
            std::fs::rename(&header, &marker).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &write,
        ..CopyHooks::default()
    };
    assert!(matches!(
        remove_vault(&old, &new, &a.vault, &hooks),
        Err(SyncError::FolderAhead(_))
    ));
    assert_eq!(tree(&old), *before.lock().unwrap(), "fichiers retirés");
    assert!(is_vault(&old) && !inkoi_sync::relocate::removal_started(&old));
}

/// Relecture de la 575 (2) : la base de l'appareil est restaurée d'une sauvegarde (son
/// identifiant revient avec elle) ; son journal dans le coffre porte plus que son état local, et
/// un fichier du début s'abîme. L'instantané de réparation contient tout ce qui se lit encore du
/// journal, au-delà du fichier abîmé aussi, et la base de l'appareil le rattrape : le compactage
/// qui suit ne fait rien quitter du coffre.
#[test]
fn une_base_restauree_ne_perd_pas_ce_que_son_journal_porte() {
    let (dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let journal = root.join(journal_of(&a, &notes));
    let mut lines = vec!["premier paragraphe".to_owned()];
    let mut saved = None;
    for n in 0..3 {
        lines.push(format!("avant la restauration {n}"));
        a.edit(&notes, joined(&lines));
        assert_eq!(a.sync(&root).docs_sent, 1);
        b.sync(&root);
        if n == 0 {
            saved = Some(a.store.lock().unwrap().backup(dir.path(), "restauree").unwrap());
        }
    }
    // La base d'après le premier passage revient ; les deux dernières lignes ne sont plus que
    // dans le journal (et chez b, qui ne republie pas ce que a avait écrit).
    *a.store.lock().unwrap() = SqliteStore::open(saved.unwrap()).unwrap();
    assert!(!notes_text(&a).contains("avant la restauration 2"));
    let files = names(&journal);
    assert_eq!(files.len(), 4, "{files:?}");
    scramble(&journal.join(&files[1]));

    // L'appareil continue d'écrire, à partir de ce que montre sa page (le passage qui répare le
    // journal y fait revenir ce qui manquait).
    let mut local = Vec::new();
    for n in 0..65 {
        local.push(format!("après la restauration {n}"));
        let mut shown = paragraphs(&a, &notes);
        shown.push(local[n].clone());
        a.edit(&notes, joined(&shown));
        a.sync(&root);
        if n == 0 {
            assert!(notes_text(&a).contains("avant la restauration 2"), "base pas rattrapée");
        }
    }
    assert!(names(&journal).len() < 40, "compactage bloqué : {:?}", names(&journal));
    b.sync(&root);
    a.sync(&root);
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    let mut all = lines.clone();
    all.extend(local);
    each_once(&[&c, &b, &a], &all);
}

/// Avance l'heure de la revue complète des journaux de l'appareil : elle a lieu au passage
/// suivant (sinon au plus une fois par heure).
fn review_due(device: &Device) {
    let store = device.store.lock().unwrap();
    let mut checks = store.get_setting("sync.journalChecks").unwrap().unwrap();
    checks["reviewedAt"] = json!(0);
    store.set_setting("sync.journalChecks", &checks).unwrap();
}

/// Relecture de la 575 (3) : la réparation qui échoue (dossier du journal en lecture seule)
/// n'arrête pas le passage. Elle est comptée, ce que les autres appareils ont écrit est reçu, et
/// elle est retentée au passage suivant.
#[cfg(unix)]
#[test]
fn une_reparation_impossible_n_arrete_pas_le_passage() {
    use std::os::unix::fs::PermissionsExt;
    let (_dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let journal = root.join(journal_of(&a, &notes));
    scramble(&journal.join("0000000000000001.enc"));
    std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o555)).unwrap();
    if std::fs::write(journal.join("essai"), b"").is_ok() {
        // Sous root, les droits n'empêchent rien : essai sans objet.
        std::fs::remove_file(journal.join("essai")).unwrap();
        std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o755)).unwrap();
        eprintln!("essai sans objet sous root");
        return;
    }
    b.edit(&b.id_of("Budget"), json!({ "v": 13 }));
    b.sync(&root);
    review_due(&a);
    let report = a.sync(&root);
    assert_eq!(report.journals_unhealed, 1, "{report:?}");
    assert_eq!(report.received, 1, "{report:?}");
    // Toujours en lecture seule : le passage suivant retente, et ne s'arrête pas davantage.
    assert_eq!(a.sync(&root).journals_unhealed, 1);
    assert!(!Journal::new(&root, &a.vault, &a.id).reads_through(&notes));

    std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o755)).unwrap();
    let report = a.sync(&root);
    assert_eq!(report.journals_unhealed, 0, "{report:?}");
    assert!(Journal::new(&root, &a.vault, &a.id).reads_through(&notes));
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    each_once(&[&a, &b, &c], &["premier paragraphe".to_owned()]);
}

/// Relecture de la 575 (4) : un passage ordinaire ne relit que les journaux où l'appareil vient
/// d'écrire. Un fichier abîmé ailleurs est réparé à la revue complète (au premier passage dans un
/// dossier, puis au plus une fois par heure), et le réglage des revues n'est pas réécrit à chaque
/// passage qui publie.
#[test]
fn un_journal_abime_ailleurs_se_repare_a_la_revue() {
    let (_dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let plan = a.create_doc("Plan", "étape");
    a.sync(&root);
    let journal = root.join(journal_of(&a, &notes));
    scramble(&journal.join("0000000000000001.enc"));
    let checks = || a.store.lock().unwrap().get_setting("sync.journalChecks").unwrap();
    let before = checks();

    // L'appareil écrit dans un autre document : Notes n'est pas relu, le réglage ne change pas.
    a.edit(&plan, doc(&["étape", "suite"]));
    assert_eq!(a.sync(&root).docs_sent, 1);
    assert!(!Journal::new(&root, &a.vault, &a.id).reads_through(&notes));
    assert_eq!(checks(), before);

    // La revue suivante le répare.
    review_due(&a);
    a.sync(&root);
    assert!(Journal::new(&root, &a.vault, &a.id).reads_through(&notes));
    for _ in 0..2 {
        b.sync(&root);
        a.sync(&root);
    }
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    each_once(&[&a, &b, &c], &["premier paragraphe".to_owned()]);
}

/// Relecture de la 575 (1) : le dernier fichier du journal d'un autre appareil s'abîme, et rien
/// ne le couvre. Un lecteur le compte parmi ce qui n'a pas pu être lu, à chaque lecture, sans
/// retenir ce qui se lit avant lui. Une fois que l'auteur a réparé son journal (revue suivante),
/// ce fichier est couvert par l'instantané de réparation : il ne compte plus, et ce qu'il portait
/// se lit.
#[test]
fn un_fichier_abime_en_fin_de_journal_est_compte_puis_lu_une_fois_repare() {
    let (_dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    b.edit(&notes, doc(&["premier paragraphe", "écrit par b"]));
    b.sync(&root);
    a.sync(&root);
    b.edit(&notes, doc(&["premier paragraphe", "écrit par b", "jamais lu"]));
    b.sync(&root);
    let journal = root.join(journal_of(&b, &notes));
    scramble(&journal.join(names(&journal).last().unwrap()));

    for _ in 0..2 {
        let report = a.sync(&root);
        assert_eq!(report.unreadable, 1, "{report:?}");
    }
    assert!(!notes_text(&a).contains("jamais lu"));
    // b passe sans rien écrire dans Notes : son journal n'est relu qu'à la revue complète.
    b.sync(&root);
    assert_eq!(a.sync(&root).unreadable, 1);
    review_due(&b);
    b.sync(&root);
    let report = a.sync(&root);
    assert_eq!(report.unreadable, 0, "{report:?}");
    let lines = ["premier paragraphe", "écrit par b", "jamais lu"].map(str::to_owned);
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    each_once(&[&a, &b, &c], &lines);
}

/// Relecture de la 575, troisième tour (2) : base restaurée, et un fichier du journal que la base
/// n'a pas est illisible à l'instant de la réparation et des compactages (droits retirés, fichier
/// « à la demande » pas encore téléchargé). Le compactage ne supprime jamais un fichier qu'il n'a
/// pas lu : celui-ci reste à sa place. Une fois lisible de nouveau, un appareil neuf le lit (un
/// lecteur lit aussi les fichiers laissés sous l'instantané), et son auteur le rattrape.
///
/// Ce que l'essai ne prouve pas : un lecteur **déjà passé** (curseur au-delà) ne relit pas ce
/// fichier. Ce qu'il porte ne l'atteint que par une réparation de l'auteur : quand il réécrit ce
/// document, ou à la revue si la liste des fichiers a changé, ce que des droits rendus ou un
/// fichier « à la demande » enfin téléchargé ne font pas forcément (même taille, même date).
#[cfg(unix)]
#[test]
fn un_fichier_illisible_a_l_instant_n_est_jamais_efface() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let journal = root.join(journal_of(&a, &notes));
    let mut lines = vec!["premier paragraphe".to_owned()];
    let mut saved = None;
    for n in 0..3 {
        lines.push(format!("avant la restauration {n}"));
        a.edit(&notes, joined(&lines));
        assert_eq!(a.sync(&root).docs_sent, 1);
        b.sync(&root);
        if n == 0 {
            saved = Some(a.store.lock().unwrap().backup(dir.path(), "restauree").unwrap());
        }
    }
    *a.store.lock().unwrap() = SqliteStore::open(saved.unwrap()).unwrap();
    let files = names(&journal);
    assert_eq!(files.len(), 4, "{files:?}");
    // « avant la restauration 1 » n'est que dans le troisième fichier (et chez b).
    let away = journal.join(&files[2]);
    std::fs::set_permissions(&away, std::fs::Permissions::from_mode(0o000)).unwrap();
    if std::fs::read(&away).is_ok() {
        std::fs::set_permissions(&away, std::fs::Permissions::from_mode(0o644)).unwrap();
        eprintln!("essai sans objet sous root");
        return;
    }

    let mut local = Vec::new();
    for n in 0..65 {
        local.push(format!("après la restauration {n}"));
        let mut shown = paragraphs(&a, &notes);
        shown.push(local[n].clone());
        a.edit(&notes, joined(&shown));
        a.sync(&root);
    }
    assert!(names(&journal).len() < 40, "compactage bloqué : {:?}", names(&journal));
    assert!(
        away.exists(),
        "fichier illisible à l'instant effacé : {:?}",
        names(&journal)
    );
    assert!(!notes_text(&a).contains("avant la restauration 1"));
    // Le fichier laissé en place ne bloque rien : le journal se lit, l'état de l'auteur aussi.
    let own = Journal::new(&root, &a.vault, &a.id);
    assert!(own.reads_through(&notes));
    assert!(own.own_state(&notes).unwrap().is_some());

    // Lisible de nouveau : un appareil neuf a tout, son auteur le rattrape à sa prochaine écriture.
    std::fs::set_permissions(&away, std::fs::Permissions::from_mode(0o644)).unwrap();
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    let mut all = lines.clone();
    all.extend(local.iter().cloned());
    each_once(&[&c], &all);
    local.push("après les droits rendus".to_owned());
    let mut shown = paragraphs(&a, &notes);
    shown.push(local[65].clone());
    a.edit(&notes, joined(&shown));
    a.sync(&root);
    assert!(
        notes_text(&a).contains("avant la restauration 1"),
        "auteur pas rattrapé"
    );
    for _ in 0..2 {
        b.sync(&root);
        c.sync(&root);
        a.sync(&root);
    }
    all.push(local[65].clone());
    each_once(&[&c, &b, &a], &all);
    // Relier de nouveau ce dossier : l'adoption trouve la part de a dans son journal, rien à
    // republier ; le journal reste borné.
    let adoption = adopt::plan(&a.store, &root, &a.vault, &a.id).unwrap();
    let adopted = a
        .store
        .lock()
        .unwrap()
        .transaction(|store| adoption.apply(store))
        .unwrap();
    assert_eq!(adopted.docs, 0, "{adopted:?}");
    assert!(names(&journal).len() < 40, "{:?}", names(&journal));
}

/// Relecture de la 575, troisième tour (3) : la base rattrape son propre journal, puis
/// l'instantané de réparation ne s'écrit pas (dossier en lecture seule). La page changée est
/// rendue quand même, au passage comme en changeant de dossier : le passage suivant ne la verrait
/// plus changer, et l'interface ne la rechargerait jamais.
#[cfg(unix)]
#[test]
fn une_page_rattrapee_est_rendue_meme_si_la_reparation_echoue() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, root, a, _b) = setup();
    let notes = a.id_of("Notes");
    let journal = root.join(journal_of(&a, &notes));
    a.edit(&notes, doc(&["premier paragraphe", "un"]));
    a.sync(&root);
    let saved = a.store.lock().unwrap().backup(dir.path(), "restauree").unwrap();
    // Deux exemplaires de la sauvegarde : ouvrir une base l'écrit.
    let second = dir.path().join("seconde.db");
    std::fs::copy(&saved, &second).unwrap();
    a.edit(&notes, doc(&["premier paragraphe", "un", "deux"]));
    a.sync(&root);
    *a.store.lock().unwrap() = SqliteStore::open(saved).unwrap();
    scramble(&journal.join("0000000000000001.enc"));
    std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o555)).unwrap();
    if std::fs::write(journal.join("essai"), b"").is_ok() {
        std::fs::remove_file(journal.join("essai")).unwrap();
        std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o755)).unwrap();
        eprintln!("essai sans objet sous root");
        return;
    }

    // En changeant de dossier (ici, le même) : l'échec remonte, la page est annoncée avant.
    let announced = Mutex::new(Vec::new());
    let healed = adopt::heal_own_journals(&a.store, &root, &a.vault, &a.id, &|changed| {
        announced.lock().unwrap().extend_from_slice(changed)
    });
    assert!(healed.is_err(), "{healed:?}");
    assert_eq!(announced.into_inner().unwrap(), std::slice::from_ref(&notes));
    assert!(notes_text(&a).contains("deux"));

    // Au passage : la même base restaurée de nouveau, la même chose.
    *a.store.lock().unwrap() = SqliteStore::open(second).unwrap();
    review_due(&a);
    let report = a.sync(&root);
    assert_eq!(report.journals_unhealed, 1, "{report:?}");
    assert!(report.changed.contains(&notes), "{report:?}");
    assert!(notes_text(&a).contains("deux"));
    std::fs::set_permissions(&journal, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// Récrit un fichier du journal avec un numéro de format que cette version ne connaît pas
/// (`IKJ1`, puis le format sur deux octets), comme l'écrirait une version plus récente.
fn as_newer_format(path: &Path, vault: &inkoi_sync::Vault) {
    use std::io::{Read, Write};
    let label = if path.file_name().unwrap().to_string_lossy().starts_with('s') {
        "doc-snapshot"
    } else {
        "doc-update"
    };
    let compressed = vault.open(label, &std::fs::read(path).unwrap()).unwrap();
    let mut plain = Vec::new();
    flate2::read::DeflateDecoder::new(compressed.as_slice())
        .read_to_end(&mut plain)
        .unwrap();
    assert_eq!(&plain[..4], b"IKJ1");
    plain[4..6].copy_from_slice(&(inkoi_sync::JOURNAL_FORMAT + 1).to_be_bytes());
    let mut encoder = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
    encoder.write_all(&plain).unwrap();
    std::fs::write(path, vault.seal(label, &encoder.finish().unwrap()).unwrap()).unwrap();
}

/// Relecture de la 575, troisième tour (1), dans un passage : le journal de l'appareil porte un
/// fichier abîmé, puis un fichier d'un format plus récent au-delà. Le passage ne le répare pas, ne le compacte
/// pas, et le compte avec les autres fichiers d'un format plus récent (`newer`).
#[test]
fn un_format_plus_recent_dans_le_journal_de_l_appareil_est_compte() {
    let (_dir, root, a, _b) = setup();
    let notes = a.id_of("Notes");
    a.edit(&notes, doc(&["un"]));
    a.sync(&root);
    a.edit(&notes, doc(&["un", "deux"]));
    a.sync(&root);
    let journal = root.join(journal_of(&a, &notes));
    let files: Vec<String> = names(&journal).into_iter().filter(|n| !n.starts_with('s')).collect();
    // Un fichier abîmé avant lui : sans ce défaut, le journal se lit (une version plus récente le
    // lit jusqu'au bout) et il n'y a rien à réparer.
    scramble(&journal.join(&files[files.len() - 2]));
    let last = journal.join(files.last().unwrap());
    as_newer_format(&last, &a.vault);
    let kept = std::fs::read(&last).unwrap();
    let before = names(&journal);

    a.edit(&notes, doc(&["un", "deux", "trois"]));
    let report = a.sync(&root);
    assert_eq!(report.newer, 1, "{report:?}");
    assert_eq!(report.journals_unhealed, 0, "{report:?}");
    assert_eq!(
        std::fs::read(&last).unwrap(),
        kept,
        "fichier d'un format plus récent remplacé"
    );
    let after = names(&journal);
    assert_eq!(after.len(), before.len() + 1, "instantané posé : {after:?}");
}

/// Relecture de la 575, quatrième tour (3), dans un passage : un fichier d'un format plus récent
/// se retrouve sous l'instantané de réparation (récrit après coup, comme le ferait une version
/// plus récente revenue sur cet appareil). Il est compté à chaque passage qui écrit ce document,
/// et par l'autre appareil une fois ; il ne bloque pas le compactage, qui ne le supprime pas ; la
/// revue ne relit pas ce journal tant que sa liste ne change pas.
#[test]
fn un_format_plus_recent_sous_l_instantane_est_dit_sans_bloquer_le_journal() {
    let (_dir, root, a, b) = setup();
    let notes = a.id_of("Notes");
    let mut lines = vec!["un".to_owned()];
    let write = |lines: &mut Vec<String>, line: String| {
        lines.push(line);
        let refs: Vec<&str> = lines.iter().map(String::as_str).collect();
        a.edit(&notes, doc(&refs));
        a.sync(&root)
    };
    write(&mut lines, "deux".into());
    write(&mut lines, "trois".into());
    let journal = root.join(journal_of(&a, &notes));
    let updates: Vec<String> = names(&journal).into_iter().filter(|n| !n.starts_with('s')).collect();
    scramble(&journal.join(&updates[updates.len() - 2]));
    let report = write(&mut lines, "quatre".into());
    assert_eq!(report.newer, 0, "{report:?}");
    assert!(names(&journal).iter().any(|n| n.starts_with('s')), "réparé");
    // Le dernier fichier d'avant la réparation passe au format plus récent : il est sous
    // l'instantané, que cette version lit d'un bout à l'autre.
    let newer = journal.join(updates.last().unwrap());
    as_newer_format(&newer, &a.vault);
    let kept = std::fs::read(&newer).unwrap();

    let report = write(&mut lines, "cinq".into());
    assert_eq!((report.newer, report.journals_unhealed), (1, 0), "{report:?}");
    assert_eq!(b.sync(&root).newer, 1);
    assert_eq!(b.sync(&root).newer, 0, "compté une fois chez l'autre appareil");
    // La revue d'après relit ce journal (le passage qui publie ne retient pas son empreinte),
    // puis plus tant que sa liste ne change pas.
    review_due(&a);
    assert_eq!(a.sync(&root).newer, 1);
    review_due(&a);
    assert_eq!(a.sync(&root).newer, 0, "journal relu à la revue sans changement");

    for n in 0..70 {
        let report = write(&mut lines, format!("suite {n}"));
        assert_eq!(report.newer, 1, "{report:?}");
    }
    let files = names(&journal);
    assert!(files.len() < 40, "journal non borné : {} fichiers", files.len());
    assert_eq!(
        std::fs::read(&newer).unwrap(),
        kept,
        "fichier d'un format plus récent touché"
    );
    b.sync(&root);
    let c = newcomer(3, &root);
    c.sync(&root);
    c.sync(&root);
    each_once(&[&a, &b, &c], &lines);
}
