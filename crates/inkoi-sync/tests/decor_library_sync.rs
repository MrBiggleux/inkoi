//! Bibliothèque des décors entre appareils (#665) : la liste « Mes images » voyage dans
//! `devices/<appareil>/decor-library.enc`, se fusionne sans perte et sans double, et ses images
//! restent citées sur chaque appareil qui la reçoit.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, Duration, Utc};
use inkoi_core::citations::{AttachmentStatus, ASIDE_DAYS, ORPHAN_AFTER_DAYS};
use inkoi_core::decor_library::{LibraryChange, LibraryImage, LIBRARY_KEY, MARK_KEY, STANDINS_KEY, STATE_KEY};
use inkoi_core::{NewPage, PageKind, PagePatch, SqliteStore};
use inkoi_sync::relocate::{copy_vault, remove_vault, CopyHooks};
use inkoi_sync::{create_vault, foreign_files, read_header, sync, SyncOptions, SyncReport, Vault, DECOR_LIBRARY_FILE};
use serde_json::json;
use tempfile::TempDir;

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(name: &str, root: &Path, key: &[u8; 32]) -> Self {
        let header = read_header(root).unwrap().unwrap();
        Self {
            id: format!("{:0>32}", name.bytes().map(|b| format!("{b:02x}")).collect::<String>()),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault: Vault::from_key(&header, key).unwrap(),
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

    /// Importe `count` stickers fabriqués (mêmes empreintes d'un appareil à l'autre, pièces jointes
    /// propres à celui-ci), comme `importJob.ts` : fichiers écrits, puis bibliothèque.
    fn import(&self, collection: &str, from: u32, count: u32) -> Vec<String> {
        let images: Vec<LibraryImage> = (from..from + count)
            .map(|n| {
                let id = format!("{}.png", uuid::Uuid::new_v4());
                std::fs::write(self.attachments.path().join(&id), format!("png {n}")).unwrap();
                sticker(&id, n, collection)
            })
            .collect();
        let ids = images.iter().map(|i| i.id.clone()).collect();
        self.change(LibraryChange::Add { images });
        ids
    }

    fn change(&self, change: LibraryChange) -> Vec<LibraryImage> {
        self.store
            .lock()
            .unwrap()
            .decor_library_change(&change, Utc::now())
            .unwrap()
            .images
    }

    fn library(&self) -> Vec<LibraryImage> {
        let value = self.store.lock().unwrap().get_setting(LIBRARY_KEY).unwrap();
        serde_json::from_value(value.unwrap_or(json!([]))).unwrap()
    }

    fn ids(&self) -> Vec<String> {
        self.library().into_iter().map(|i| i.id).collect()
    }

    fn has(&self, id: &str) -> bool {
        self.attachments.path().join(id).is_file()
    }

    /// Statut de chaque pièce jointe ici, à une date où plus rien n'est récent.
    fn status(&self, id: &str) -> AttachmentStatus {
        let store = self.store.lock().unwrap();
        let inventory = store
            .attachment_inventory_at(self.attachments.path(), settled())
            .unwrap();
        inventory
            .files
            .into_iter()
            .find(|f| f.id == id)
            .expect("fichier ici")
            .status
    }

    /// Une décoration posée : une page qui cite `id`.
    fn place(&self, id: &str) {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Page décorée".into(),
                icon: None,
                kind: PageKind::Spreadsheet,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({ "decorations": [{ "ref": id }] })),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    fn published(&self, root: &Path) -> PathBuf {
        root.join("devices").join(&self.id).join(DECOR_LIBRARY_FILE)
    }
}

fn sticker(id: &str, n: u32, collection: &str) -> LibraryImage {
    LibraryImage {
        id: id.to_owned(),
        name: format!("Sticker {n}"),
        kind: "png".into(),
        collection: Some(collection.to_owned()),
        tags: vec!["Fleurs".into()],
        hash: Some(format!("{n:016x}")),
        origin: Some("files".into()),
    }
}

fn settled() -> DateTime<Utc> {
    Utc::now() + Duration::days(ORPHAN_AFTER_DAYS + 1)
}

fn setup() -> (TempDir, Device, Device) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let a = Device::new("mac", folder.path(), &key);
    let b = Device::new("pc", folder.path(), &key);
    (folder, a, b)
}

/// Date et taille d'un fichier : réécrit, elles changent.
fn stamp(path: &Path) -> (std::time::SystemTime, u64) {
    let meta = std::fs::metadata(path).unwrap();
    (meta.modified().unwrap(), meta.len())
}

/// Recule la date d'un fichier : il n'est plus « récent » (relu à chaque passage).
fn age(path: &Path) {
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(600);
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(old)
        .unwrap();
}

#[test]
fn a_collection_imported_on_one_device_is_placed_from_the_other_and_removed_from_both() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 20);
    a.place(&ids[3]);
    a.sync(root);
    let report = b.sync(root);
    assert!(report.decor_library_changed);
    assert_eq!(report.attachments_received, 20);
    // Même liste, mêmes pièces jointes, citées ici : rien n'est proposé au nettoyage.
    assert_eq!(b.ids(), ids);
    assert_eq!(b.library(), a.library());
    assert!(ids
        .iter()
        .all(|id| b.has(id) && b.status(id) == AttachmentStatus::Cited));
    // B pose une image de la collection reçue.
    b.place(&ids[7]);

    // Retirée sur B : elle disparaît de A, les décorations déjà posées restent.
    b.change(LibraryChange::RemoveCollection {
        name: "Stickers".into(),
    });
    b.sync(root);
    let report = a.sync(root);
    assert!(report.decor_library_changed);
    assert!(a.library().is_empty());
    a.sync(root);
    b.sync(root);
    assert!(b.library().is_empty(), "elle ne revient pas de A");
    for device in [&a, &b] {
        assert!(device.has(&ids[3]) && device.has(&ids[7]));
        assert_eq!(device.status(&ids[3]), AttachmentStatus::Cited);
    }
    // B a posé la 7 après l'avoir reçue : sa page arrive sur A, qui la garde citée.
    assert_eq!(a.status(&ids[7]), AttachmentStatus::Cited);
    assert_eq!(
        a.status(&ids[0]),
        AttachmentStatus::Orphan,
        "comme avant : retirée, plus citée"
    );
}

#[test]
fn simultaneous_additions_offline_on_both_sides_are_all_kept() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let first = a.import("Fleurs", 0, 3);
    a.sync(root);
    b.sync(root);
    // Hors ligne : chacun ajoute, B retire une image commune, A renomme la collection.
    let on_a = a.import("Oiseaux", 100, 4);
    let on_b = b.import("Fleurs", 200, 5);
    b.change(LibraryChange::Remove {
        ids: vec![first[0].clone()],
    });
    a.change(LibraryChange::RenameCollection {
        from: "Fleurs".into(),
        to: "Printemps".into(),
    });
    b.sync(root);
    a.sync(root);
    b.sync(root);
    assert_eq!(a.library(), b.library());
    let ids = a.ids();
    assert_eq!(ids.len(), 2 + 4 + 5);
    assert!(on_a.iter().chain(&on_b).all(|id| ids.contains(id)));
    assert!(!ids.contains(&first[0]));
    // Le renommage porte sur ce que A connaissait ; ce que B a ajouté depuis garde son nom.
    let named = |id: &String| {
        a.library()
            .into_iter()
            .find(|i| &i.id == id)
            .unwrap()
            .collection
            .unwrap()
    };
    assert_eq!(named(&first[1]), "Printemps");
    assert_eq!(named(&on_b[0]), "Fleurs");
}

#[test]
fn three_devices_agree_whatever_the_order_of_their_passes() {
    for order in [[0, 1, 2], [2, 1, 0], [1, 2, 0]] {
        let folder = TempDir::new().unwrap();
        let root = folder.path();
        let vault = create_vault(root, "cheval correct agrafe", true).unwrap();
        let key = vault.master_key();
        let devices = [
            Device::new("mac", root, &key),
            Device::new("pc", root, &key),
            Device::new("tablette", root, &key),
        ];
        // Le même zip sur deux appareils, autre chose sur le troisième, des retraits partout.
        let mac = devices[0].import("Zip", 0, 6);
        devices[1].import("Zip", 0, 6);
        devices[2].import("Autre", 50, 3);
        // Le retrait vient après l'import du deuxième appareil (dans la même milliseconde, les
        // deux seraient simultanés et départagés par leur rang).
        std::thread::sleep(std::time::Duration::from_millis(3));
        devices[0].change(LibraryChange::Remove {
            ids: vec![mac[2].clone()],
        });
        for &i in &order {
            devices[i].sync(root);
        }
        // Le dernier à passer connaît tout : il renomme la collection du troisième.
        devices[order[2]].change(LibraryChange::RenameCollection {
            from: "Autre".into(),
            to: "Divers".into(),
        });
        for _ in 0..2 {
            for &i in &order {
                devices[i].sync(root);
            }
        }
        let reference = devices[0].library();
        assert!(devices.iter().all(|d| d.library() == reference), "ordre {order:?}");
        // 6 empreintes du zip moins celle retirée (le retrait est daté après l'import de l'autre
        // appareil), plus 3 : aucun double.
        assert_eq!(reference.len(), 5 + 3, "ordre {order:?}");
        assert!(
            reference
                .iter()
                .filter(|i| i.collection.as_deref() == Some("Divers"))
                .count()
                == 3
        );
        // Chaque image de la liste est arrivée et citée partout.
        for device in &devices {
            assert!(reference
                .iter()
                .all(|i| device.has(&i.id) && device.status(&i.id) == AttachmentStatus::Cited));
        }
    }
}

#[test]
fn the_same_zip_on_two_devices_before_the_update_gives_one_image_each() {
    let (folder, a, b) = setup();
    let root = folder.path();
    // Deux bibliothèques d'avant cette version, remplies par le même zip : le réglage seul.
    let fill = |device: &Device| -> Vec<String> {
        let images: Vec<LibraryImage> = (0..30)
            .map(|n| {
                let id = format!("{}.png", uuid::Uuid::new_v4());
                std::fs::write(device.attachments.path().join(&id), format!("png {n}")).unwrap();
                sticker(&id, n, "Stickers")
            })
            .collect();
        let store = device.store.lock().unwrap();
        store
            .set_setting(LIBRARY_KEY, &serde_json::to_value(&images).unwrap())
            .unwrap();
        images.into_iter().map(|i| i.id).collect()
    };
    let on_a = fill(&a);
    let on_b = fill(&b);
    // Une décoration déjà posée sur B avec sa propre pièce jointe.
    b.place(&on_b[4]);
    a.sync(root);
    b.sync(root);
    a.sync(root);
    assert_eq!(a.library(), b.library());
    assert_eq!(a.library().len(), 30, "aucun double");
    // Le même identifiant retenu des deux côtés, pour chaque image.
    let kept = a.ids();
    assert!(kept.iter().enumerate().all(|(n, id)| *id == on_a[n] || *id == on_b[n]));
    // L'image écartée reste là où elle est posée : la décoration ne casse pas.
    if !kept.contains(&on_b[4]) {
        assert!(b.has(&on_b[4]));
        assert_eq!(b.status(&on_b[4]), AttachmentStatus::Cited);
    }
    // Celles qui ne sont posées nulle part deviennent orphelines là où elles sont : ce sont des
    // doubles, que le nettoyage peut retirer.
    let dropped: Vec<&String> = on_a
        .iter()
        .chain(&on_b)
        .filter(|id| !kept.contains(id) && **id != on_b[4])
        .collect();
    assert_eq!(dropped.len(), 30 - usize::from(!kept.contains(&on_b[4])));
    for id in dropped {
        let device = if a.has(id) { &a } else { &b };
        assert_eq!(device.status(id), AttachmentStatus::Orphan);
    }
    // Réimporter le même zip ne crée plus rien : les empreintes sont déjà là.
    let images: Vec<LibraryImage> = (0..30)
        .map(|n| sticker(&format!("{}.png", uuid::Uuid::new_v4()), n, "Stickers"))
        .collect();
    let store = b.store.lock().unwrap();
    let out = store
        .decor_library_change(&LibraryChange::Add { images }, Utc::now())
        .unwrap();
    assert_eq!(out.added, 0);
}

#[test]
fn a_dropped_copy_stays_cited_until_the_kept_image_arrives() {
    let (folder, a, b) = setup();
    let root = folder.path();
    // Le même zip, importé sur A puis sur B : la pièce jointe retenue est celle de B, la plus
    // récente.
    let on_a = a.import("Stickers", 0, 4);
    a.sync(root);
    std::thread::sleep(std::time::Duration::from_millis(3));
    let on_b = b.import("Stickers", 0, 4);
    b.place(&on_b[0]);
    b.sync(root);
    assert_eq!(b.ids(), on_b);
    // Les images de B ne sont pas encore téléchargées pour A.
    let held = TempDir::new().unwrap();
    let names: Vec<String> = on_b
        .iter()
        .map(|id| format!("{}.enc", b.vault.file_name("attachment", id)))
        .collect();
    // B les remet au coffre à chacun de ses passages : elles sont remises de côté après.
    let hold = || {
        for name in &names {
            let path = root.join("attachments").join(name);
            if path.is_file() {
                std::fs::rename(&path, held.path().join(name)).unwrap();
            }
        }
    };
    hold();
    a.sync(root);
    a.sync(root);
    assert_eq!(a.ids(), on_b, "le même identifiant retenu des deux côtés");
    assert!(on_b.iter().all(|id| !a.has(id)), "en attente");
    // Les copies d'ici, seules utilisables pour l'instant, restent citées : rien à nettoyer.
    for id in &on_a {
        assert!(a.has(id));
        assert_eq!(a.status(id), AttachmentStatus::Cited);
    }
    // Cette correspondance reste ici : le fichier publié de A retient les pièces jointes de B.
    b.sync(root);
    assert_eq!(b.ids(), on_b);
    let report = b.sync(root);
    hold();
    assert!(!report.decor_library_changed);
    // B retire une image encore en attente chez A : sa copie d'ici redevient orpheline, comme
    // une image retirée.
    b.change(LibraryChange::Remove {
        ids: vec![on_b[3].clone()],
    });
    b.sync(root);
    hold();
    a.sync(root);
    assert_eq!(a.ids(), on_b[..3]);
    assert_eq!(a.status(&on_a[3]), AttachmentStatus::Orphan);
    assert_eq!(a.status(&on_a[1]), AttachmentStatus::Cited);
    // Les images arrivent : les copies écartées redeviennent orphelines, comme avant.
    for name in &names {
        std::fs::rename(held.path().join(name), root.join("attachments").join(name)).unwrap();
    }
    a.sync(root);
    assert!(on_b[..3].iter().all(|id| a.has(id)));
    for id in &on_a {
        assert_eq!(a.status(id), AttachmentStatus::Orphan);
    }
    for id in &on_b[..3] {
        assert_eq!(a.status(id), AttachmentStatus::Cited);
    }
    // Et plus rien n'en reste ici.
    let store = a.store.lock().unwrap();
    assert_eq!(store.get_setting(STANDINS_KEY).unwrap(), None);
}

#[test]
fn an_unreadable_or_not_downloaded_library_erases_nothing() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 5);
    a.sync(root);
    b.sync(root);
    a.import("Stickers", 5, 2);
    a.sync(root);
    let file = a.published(root);
    let good = std::fs::read(&file).unwrap();
    // Le fichier n'est pas téléchargé sur B : des zéros à sa taille, avec la date de l'original
    // (un client de synchronisation la reporte), vieille de plus de deux minutes.
    std::fs::write(&file, vec![0u8; good.len()]).unwrap();
    age(&file);
    let dated = std::fs::metadata(&file).unwrap().modified().unwrap();
    let report = b.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (1, 0));
    assert_eq!(b.ids(), ids, "rien d'effacé, rien d'ajouté");
    // Tant qu'il ne se lit pas, ce qu'il cite n'est pas connu : rien n'est dit orphelin.
    let free = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(b.attachments.path().join(&free), b"libre").unwrap();
    assert_eq!(b.status(&free), AttachmentStatus::Unknown);
    // Téléchargé ensuite, même taille et même date : la date seule ne dit pas qu'il a changé, il
    // est relu parce qu'il ne s'était pas lu.
    std::fs::write(&file, &good).unwrap();
    std::fs::File::options()
        .write(true)
        .open(&file)
        .unwrap()
        .set_modified(dated)
        .unwrap();
    let report = b.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 0));
    assert!(
        report.decor_library_changed,
        "relu malgré la même date et la même taille"
    );
    assert_eq!(b.ids().len(), 7);
    // Puis abîmé (copie en cours) : compté comme illisible.
    std::fs::write(&file, &good[..good.len() / 2]).unwrap();
    let report = b.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 1));
    // Arrivé : relu au passage suivant, même avec une date ancienne.
    std::fs::write(&file, &good).unwrap();
    age(&file);
    let report = b.sync(root);
    assert_eq!((report.not_downloaded, report.unreadable), (0, 0));
    assert!(!report.decor_library_changed, "déjà reçu");
    assert_eq!(b.ids().len(), 7);
    assert_eq!(b.status(&free), AttachmentStatus::Orphan);
    // Le fichier d'ici non téléchargé n'est pas remplacé à l'aveugle : la publication attend.
    let own = b.published(root);
    let before = std::fs::read(&own).unwrap();
    std::fs::write(&own, vec![0u8; before.len()]).unwrap();
    b.import("Stickers", 50, 1);
    let report = b.sync(root);
    assert_eq!(report.not_downloaded, 1);
    assert_eq!(std::fs::read(&own).unwrap(), vec![0u8; before.len()]);
    std::fs::write(&own, &before).unwrap();
    b.sync(root);
    assert_ne!(
        std::fs::read(&own).unwrap(),
        before,
        "publiée une fois le fichier arrivé"
    );
    a.sync(root);
    assert_eq!(a.ids().len(), 8);
}

/// Date d'un fichier remise à `at`.
fn set_date(path: &Path, at: std::time::SystemTime) {
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(at)
        .unwrap();
}

/// Renomme la collection `from` de A et publie, jusqu'à ce que son fichier dans `root` fasse
/// `size` octets (le fichier est compressé : la longueur du nom ne suffit pas). Rend le nom.
fn rename_to_size(a: &Device, root: &Path, from: &str, size: u64) -> String {
    let mut current = from.to_owned();
    for n in 0..400 {
        let letters: String = "feuillesbouquet".chars().cycle().take(1 + n % 50).collect();
        let name = format!("{letters}{}", n / 50);
        a.change(LibraryChange::RenameCollection {
            from: current.clone(),
            to: name.clone(),
        });
        current = name;
        a.sync(root);
        if stamp(&a.published(root)).1 == size {
            return current;
        }
    }
    panic!("aucun nom ne donne {size} octets");
}

/// Copie récursive d'un dossier (un coffre recopié à la main).
fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), &target).unwrap();
        }
    }
}

#[test]
fn a_library_of_a_newer_version_holds_everything_until_read() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 2);
    a.sync(root);
    b.sync(root);
    // A, mis à jour vers une version future, publie un registre d'un autre format : B ne sait pas
    // ce qu'il cite.
    let future = json!({ "format": 2, "entries": [], "images": ["ailleurs"] });
    std::fs::write(
        a.published(root),
        inkoi_sync::record::seal_json(&a.vault, "decor-library", &future).unwrap(),
    )
    .unwrap();
    let free = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(b.attachments.path().join(&free), b"libre").unwrap();
    let report = b.sync(root);
    assert_eq!(report.newer, 1);
    assert_eq!(b.ids(), ids, "rien d'effacé");
    assert_eq!(b.status(&free), AttachmentStatus::Unknown, "rien n'est dit orphelin");
    let report = b.sync(root);
    assert_eq!(report.newer, 1, "relu au passage suivant");
}

#[test]
fn a_recent_file_rewritten_with_the_same_date_and_size_is_read_again() {
    let (folder, a, b) = setup();
    let root = folder.path();
    a.import("Stickers", 0, 3);
    a.sync(root);
    b.sync(root);
    let first = stamp(&a.published(root));
    // Renommée sous un nom de même longueur : même taille ; la date est celle d'avant (un partage
    // qui ne garde que la seconde, une copie qui la reporte), il y a moins de deux minutes.
    let name = rename_to_size(&a, root, "Stickers", first.1);
    set_date(&a.published(root), first.0);
    assert_eq!(stamp(&a.published(root)), first, "même date, même taille");
    let report = b.sync(root);
    assert!(report.decor_library_changed);
    assert!(b
        .library()
        .iter()
        .all(|i| i.collection.as_deref() == Some(name.as_str())));
}

#[test]
fn another_folder_of_the_vault_gets_the_library_even_when_its_file_looks_the_same() {
    let (folder, a, b) = setup();
    let root = folder.path().join("Premier");
    std::fs::create_dir_all(&root).unwrap();
    for entry in std::fs::read_dir(folder.path()).unwrap().flatten() {
        if entry.path() != root {
            std::fs::rename(entry.path(), root.join(entry.file_name())).unwrap();
        }
    }
    a.import("Stickers", 0, 3);
    a.sync(&root);
    // Un second dossier du même coffre, recopié à ce moment-là.
    let other = folder.path().join("Second");
    copy_dir(&root, &other);
    let name = rename_to_size(&a, &root, "Stickers", stamp(&a.published(&other)).1);
    // Le fichier du second dossier a, par hasard, la date et la taille de celui que A vient de
    // publier dans le premier : seul le dossier noté avec la publication dit qu'il est en retard.
    set_date(&a.published(&other), stamp(&a.published(&root)).0);
    assert_eq!(stamp(&a.published(&other)), stamp(&a.published(&root)));
    a.sync(&other);
    b.sync(&other);
    assert!(b
        .library()
        .iter()
        .all(|i| i.collection.as_deref() == Some(name.as_str())));
}

#[test]
fn an_image_not_yet_arrived_stays_in_the_library() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 3);
    a.sync(root);
    // La pièce jointe n'est pas encore copiée par l'outil de synchronisation.
    let name = format!("{}.enc", a.vault.file_name("attachment", &ids[1]));
    let held = folder.path().join(&name);
    std::fs::rename(root.join("attachments").join(&name), &held).unwrap();
    b.sync(root);
    assert_eq!(b.ids(), ids, "l'entrée est là, en attente de son image");
    assert!(!b.has(&ids[1]));
    b.sync(root);
    assert_eq!(b.ids(), ids, "jamais retirée");
    std::fs::rename(&held, root.join("attachments").join(&name)).unwrap();
    b.sync(root);
    assert!(b.has(&ids[1]));
    assert_eq!(b.ids(), ids);
}

#[test]
fn images_cleaned_on_the_other_device_before_the_update_come_back() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 3);
    a.sync(root);
    // A est encore sur une version sans ce lot : sa bibliothèque ne part pas.
    std::fs::remove_file(a.published(root)).unwrap();
    b.sync(root);
    assert!(b.library().is_empty() && b.has(&ids[0]));
    // Sur B, rien ne les cite : l'utilisateur les met de côté, puis elles sont retirées.
    {
        let store = b.store.lock().unwrap();
        let aside = store
            .attachments_set_aside_at(b.attachments.path(), &ids, settled())
            .unwrap();
        assert_eq!(aside.ids.len(), 3);
        let purged = store
            .attachments_purge_due_at(b.attachments.path(), settled() + Duration::days(ASIDE_DAYS))
            .unwrap();
        assert_eq!(purged.removed.len(), 3);
    }
    b.sync(root);
    assert!(!b.has(&ids[0]));
    // A se met à jour : sa bibliothèque les cite, il les garde et les remet au coffre.
    std::fs::remove_file(root.join("devices").join(&a.id).join("attachments-removed.enc")).ok();
    let report = a.sync(root);
    assert!(a.has(&ids[0]));
    assert!(report.attachments_sent >= 3);
    // B reçoit la bibliothèque : il retire ses retraits et retrouve les images.
    b.sync(root);
    b.sync(root);
    assert_eq!(b.ids(), ids);
    assert!(ids
        .iter()
        .all(|id| b.has(id) && b.status(id) == AttachmentStatus::Cited));
}

#[test]
fn a_pass_without_change_rewrites_nothing() {
    let (folder, a, b) = setup();
    let root = folder.path();
    a.import("Stickers", 0, 200);
    b.import("Autres", 1000, 10);
    a.sync(root);
    b.sync(root);
    a.sync(root);
    for device in [&a, &b] {
        age(&device.published(root));
    }
    let before = (stamp(&a.published(root)), stamp(&b.published(root)));
    let library = (a.library(), b.library());
    for _ in 0..2 {
        let ra = a.sync(root);
        let rb = b.sync(root);
        assert!(!ra.decor_library_changed && !rb.decor_library_changed);
    }
    assert_eq!((stamp(&a.published(root)), stamp(&b.published(root))), before);
    assert_eq!((a.library(), b.library()), library);
    // Juste après une publication, le passage suivant ne relit pas non plus le fichier d'ici : des
    // zéros à sa place, à sa date et à sa taille, passeraient pour un fichier non téléchargé.
    a.import("Stickers", 500, 1);
    a.sync(root);
    let own = a.published(root);
    let (date, size) = stamp(&own);
    let good = std::fs::read(&own).unwrap();
    std::fs::write(&own, vec![0u8; size as usize]).unwrap();
    set_date(&own, date);
    let report = a.sync(root);
    assert_eq!(report.not_downloaded, 0, "le fichier d'ici n'est pas relu");
    std::fs::write(&own, &good).unwrap();
    set_date(&own, date);
}

#[test]
fn a_restored_base_takes_back_what_it_had_published() {
    let (folder, a, _b) = setup();
    let root = folder.path();
    let ids = a.import("Stickers", 0, 4);
    a.sync(root);
    // La base revient d'une sauvegarde d'avant l'import : ni vue, ni registre.
    {
        let store = a.store.lock().unwrap();
        for key in [LIBRARY_KEY, STATE_KEY, MARK_KEY] {
            store.set_setting(key, &serde_json::Value::Null).unwrap();
        }
    }
    a.import("Stickers", 10, 1);
    a.sync(root);
    let kept = a.ids();
    assert!(
        ids.iter().all(|id| kept.contains(id)),
        "rien de ce qui était publié ne se perd"
    );
    assert_eq!(kept.len(), 5);
}

#[test]
fn a_base_restored_from_a_real_backup_reads_its_own_newer_file() {
    let (folder, a, b) = setup();
    let root = folder.path();
    let first = a.import("Stickers", 0, 4);
    a.sync(root);
    a.sync(root);
    // Une vraie sauvegarde : vue, registre et repères cohérents entre eux.
    let backups = TempDir::new().unwrap();
    let saved = a.store.lock().unwrap().backup(backups.path(), "essai").unwrap();
    let last = a.import("Stickers", 10, 3);
    a.sync(root);
    let published = std::fs::read(a.published(root)).unwrap();
    // La base revient de la sauvegarde ; le fichier publié depuis, lui, est toujours là.
    *a.store.lock().unwrap() = SqliteStore::open(&saved).unwrap();
    let report = a.sync(root);
    assert!(report.decor_library_changed);
    let ids = a.ids();
    assert_eq!(ids.len(), 7, "dès le premier passage");
    assert!(first.iter().chain(&last).all(|id| ids.contains(id)));
    for id in first.iter().chain(&last) {
        assert_eq!(a.status(id), AttachmentStatus::Cited, "rien n'est proposé au nettoyage");
    }
    // Déjà publié tel quel : rien de plus n'est écrit, puis plus rien n'est relu.
    assert_eq!(std::fs::read(a.published(root)).unwrap(), published);
    for _ in 0..2 {
        let report = a.sync(root);
        assert!(!report.decor_library_changed);
        assert_eq!(a.ids().len(), 7);
    }
    // Publié illisible ou fait de zéros (non téléchargé ici) après une restauration : il compte
    // comme « pas encore lu », rien n'est dit orphelin.
    let saved = a.store.lock().unwrap().backup(backups.path(), "essai").unwrap();
    a.import("Stickers", 20, 1);
    a.sync(root);
    let good = std::fs::read(a.published(root)).unwrap();
    *a.store.lock().unwrap() = SqliteStore::open(&saved).unwrap();
    std::fs::write(a.published(root), vec![0u8; good.len()]).unwrap();
    let report = a.sync(root);
    assert_eq!(report.not_downloaded, 1);
    assert_eq!(a.ids().len(), 7);
    let free = format!("{}.png", uuid::Uuid::new_v4());
    std::fs::write(a.attachments.path().join(&free), b"libre").unwrap();
    assert_eq!(a.status(&free), AttachmentStatus::Unknown);
    assert_eq!(std::fs::read(a.published(root)).unwrap(), vec![0u8; good.len()]);
    // Arrivé : relu et réuni.
    std::fs::write(a.published(root), &good).unwrap();
    let report = a.sync(root);
    assert_eq!(report.not_downloaded, 0);
    assert_eq!(a.ids().len(), 8);
    assert_eq!(a.status(&free), AttachmentStatus::Orphan);
    // Le coffre revient d'une copie plus ancienne : le fichier d'ici, relu, ne dit pas tout le
    // registre. Il est republié, quoi que dise le repère, puis plus relu.
    std::fs::write(a.published(root), &published).unwrap();
    a.sync(root);
    assert_ne!(std::fs::read(a.published(root)).unwrap(), published);
    let rewritten = stamp(&a.published(root));
    a.sync(root);
    assert_eq!(stamp(&a.published(root)), rewritten);
    b.sync(root);
    assert_eq!(b.ids().len(), 8);
}

#[test]
fn operations_during_passes_are_never_lost() {
    let (folder, a, b) = setup();
    let root = folder.path().to_path_buf();
    b.import("Autres", 1000, 20);
    b.sync(&root);
    // L'interface ajoute une image par tour pendant que les passages s'enchaînent.
    let added = std::thread::scope(|scope| {
        let writer = scope.spawn(|| {
            let mut ids = Vec::new();
            for n in 0..40 {
                ids.extend(a.import("Import", n, 1));
            }
            ids
        });
        for _ in 0..8 {
            a.sync(&root);
        }
        writer.join().unwrap()
    });
    a.sync(&root);
    b.sync(&root);
    for device in [&a, &b] {
        let ids = device.ids();
        assert_eq!(ids.len(), 60);
        assert!(added.iter().all(|id| ids.contains(id)));
    }
}

#[test]
fn the_library_file_is_known_and_moves_with_the_vault() {
    let (folder, a, b) = setup();
    let root = folder.path().join("Coffre");
    std::fs::create_dir_all(&root).unwrap();
    for entry in std::fs::read_dir(folder.path()).unwrap().flatten() {
        if entry.path() != root {
            std::fs::rename(entry.path(), root.join(entry.file_name())).unwrap();
        }
    }
    a.import("Stickers", 0, 3);
    a.sync(&root);
    b.sync(&root);
    // Ce n'est pas un fichier étranger pour cette version.
    assert_eq!(foreign_files(&root).total, 0);
    // Déplacé avec le reste ; l'ancien dossier ne part que si son double se lit.
    let moved = folder.path().join("Nouveau");
    copy_vault(&root, &moved, &a.vault, &CopyHooks::default()).unwrap();
    let copy = moved.join("devices").join(&a.id).join(DECOR_LIBRARY_FILE);
    assert_eq!(
        std::fs::read(&copy).unwrap(),
        std::fs::read(a.published(&root)).unwrap()
    );
    let good = std::fs::read(&copy).unwrap();
    std::fs::write(&copy, vec![0u8; good.len()]).unwrap();
    assert!(remove_vault(&root, &moved, &a.vault, &CopyHooks::default()).is_err());
    assert!(a.published(&root).is_file());
    std::fs::write(&copy, &good).unwrap();
    remove_vault(&root, &moved, &a.vault, &CopyHooks::default()).unwrap();
    // B relié au nouveau dossier : il lit la même bibliothèque, sans rien republier de plus.
    let report = b.sync(&moved);
    assert!(!report.decor_library_changed);
    assert_eq!(b.library(), a.library());
}
