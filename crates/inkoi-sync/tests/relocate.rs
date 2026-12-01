//! Déplacer ou copier le coffre (M2.5, #514) : copie contrôlée, changement de dossier sans
//! copier, ancien dossier. Plusieurs appareils (bases en mémoire) et des dossiers temporaires.

use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::relocate::{
    carry_own_files, copy_vault, inspect_destination, remove_vault, uncovered_files, verify_vault, CopyHooks,
    CopyProgress, CopyStep, Destination, STAGING_PREFIX,
};
use inkoi_sync::{create_vault, is_vault, read_header, sync, SyncError, SyncOptions, SyncReport, Vault};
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
        let content = json!({
            "type": "doc",
            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }],
        });
        let id = self.create(title, PageKind::Document, content);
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
    let carried = carry_own_files(&old, &new, &b.vault, &b.id).unwrap();
    assert_eq!((carried.files, carried.source_missing), (0, false));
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
    let carried = carry_own_files(&old, &new, &b.vault, &b.id).unwrap();
    assert!(carried.files >= 2, "{carried:?}");
    // Rien n'est écrit hors du dossier de l'appareil.
    let own = Path::new("devices").join(&b.id);
    let foreign = |root: &Path| -> BTreeMap<PathBuf, Vec<u8>> {
        tree(root)
            .into_iter()
            .filter(|(path, _)| !path.starts_with(&own))
            .collect()
    };
    let others = foreign(&new);
    assert_eq!(carry_own_files(&old, &new, &b.vault, &b.id).unwrap().files, 0);
    assert_eq!(foreign(&new), others);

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
        carry_own_files(&old, &other, &a.vault, &a.id),
        Err(SyncError::VaultDifferent)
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
    assert_eq!(uncovered_files(&old, &new).unwrap().total, 0);

    // Un autre appareil écrit encore dans l'ancien dossier : il n'est pas retiré.
    let id = b.id_of("Budget");
    b.edit(&id, json!({ "v": "encore dans l'ancien dossier" }));
    b.sync(&old);
    let before = tree(&old);
    let missing = uncovered_files(&old, &new).unwrap();
    assert!(missing.total >= 1);
    assert!(missing
        .sample
        .iter()
        .all(|path| path.starts_with(&format!("devices/{}/", b.id))));
    match remove_vault(&old, &new, &a.vault) {
        Err(SyncError::FolderAhead(found)) => assert_eq!(found, missing),
        other => panic!("{other:?}"),
    }
    assert_eq!(tree(&old), before, "rien ne doit être retiré");

    // Refus qui ne dépendent pas du contenu : même dossier, autre coffre d'un côté ou de l'autre.
    let other = dir.path().join("Autre");
    create_vault(&other, "une autre phrase", true).unwrap();
    assert!(matches!(remove_vault(&new, &new, &a.vault), Err(SyncError::SameFolder)));
    assert!(matches!(
        remove_vault(&old, &other, &a.vault),
        Err(SyncError::VaultDifferent)
    ));
    assert!(matches!(
        remove_vault(&other, &new, &a.vault),
        Err(SyncError::VaultDifferent)
    ));
    assert!(matches!(
        remove_vault(&dir.path().join("Absent"), &new, &a.vault),
        Err(SyncError::NotAVault)
    ));
    assert_eq!(tree(&old), before);
    assert!(is_vault(&other));

    // L'appareil relié au nouveau dossier, la synchronisation y continue : fichiers réécrits et
    // journal compacté dans le nouveau ne retiennent pas l'ancien.
    carry_own_files(&old, &new, &b.vault, &b.id).unwrap();
    b.sync(&new);
    a.sync(&new);
    tick();
    a.edit(&id, json!({ "v": "depuis le nouveau dossier" }));
    a.sync(&new);
    b.sync(&new);
    assert_eq!(uncovered_files(&old, &new).unwrap().total, 0);
    std::fs::create_dir_all(old.join(".stfolder")).unwrap();
    std::fs::write(old.join(".DS_Store"), b"x").unwrap();
    let removed = remove_vault(&old, &new, &a.vault).unwrap();
    assert_eq!(removed.files as usize, before.len());
    // Le dossier de service de l'outil de synchronisation reste, donc le dossier aussi.
    assert!(removed.folder_kept);
    assert_eq!(names(&old), [".DS_Store", ".stfolder"]);
    assert!(!is_vault(&old));
    assert_eq!(a.pages(), b.pages());
    assert_eq!(a.sync(&new).sent, 0);
}

/// Un dossier dont il ne reste rien est retiré lui aussi ; un fichier de journal compacté depuis
/// dans le nouveau dossier (couvert par un instantané) ne retient pas l'ancien.
#[test]
fn l_ancien_dossier_vide_disparait() {
    let (dir, old, a, _) = setup();
    let new = dir.path().join("Nouveau");
    copy(&old, &new, &a.vault).unwrap();
    let docs = Path::new("devices").join(&a.id).join("docs");
    let doc = docs.join(&names(&old.join(&docs))[0]);
    let update = doc.join("0000000000000001.enc");
    assert!(old.join(&update).is_file(), "{:?}", names(&old.join(&doc)));

    // Sans instantané, la mise à jour qui manque au nouveau dossier retient l'ancien.
    std::fs::remove_file(new.join(&update)).unwrap();
    assert_eq!(
        uncovered_files(&old, &new).unwrap().sample,
        [update.to_string_lossy().replace('\\', "/")]
    );
    std::fs::write(new.join(&doc).join("s0000000000000001.enc"), b"instantane").unwrap();
    assert_eq!(uncovered_files(&old, &new).unwrap().total, 0);

    std::fs::write(old.join(format!(".device.enc.{}.tmp", "0".repeat(32))), b"x").unwrap();
    let removed = remove_vault(&old, &new, &a.vault).unwrap();
    assert!(!removed.folder_kept);
    assert!(!old.exists());
}
