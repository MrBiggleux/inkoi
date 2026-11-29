//! Scénarios de bout en bout : plusieurs appareils (bases en mémoire) et un dossier partagé.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, Page, PageKind, PageMeta, PageMetaPatch, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, SyncReport, Vault, CONFLICT_SUFFIX};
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
            id: format!("{:0>32}", hex(name)),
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

    fn create(&self, title: &str, parent: Option<&str>, content: serde_json::Value) -> Page {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
                title: title.into(),
                icon: None,
                // Contenu quelconque (`{"v": …}`) : un tableur l'accepte tel quel, un document
                // exigerait un nœud racine `doc` (#94).
                kind: PageKind::Spreadsheet,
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
            .unwrap()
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

    fn page(&self, id: &str) -> Option<Page> {
        self.store.lock().unwrap().get_page(id).ok()
    }

    /// Pages triées par identifiant : titre, parent et contenu.
    fn pages(&self) -> Vec<(String, String, Option<String>, serde_json::Value)> {
        let store = self.store.lock().unwrap();
        let mut pages: Vec<_> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .map(|s| {
                let page = store.get_page(&s.id).unwrap();
                (page.id, page.title, page.parent_id, page.content)
            })
            .collect();
        pages.sort_by(|a, b| a.0.cmp(&b.0));
        pages
    }
}

fn hex(name: &str) -> String {
    name.bytes().map(|b| format!("{b:02x}")).collect()
}

/// Les dates de modification départagent les conflits : deux modifications ne partagent pas la même.
fn tick() {
    std::thread::sleep(std::time::Duration::from_millis(5));
}

fn setup(names: &[&str]) -> (TempDir, Vec<Device>) {
    let folder = TempDir::new().unwrap();
    let vault = create_vault(folder.path(), "cheval correct agrafe", true).unwrap();
    let key = vault.master_key();
    let devices = names.iter().map(|n| Device::new(n, folder.path(), &key)).collect();
    (folder, devices)
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap().flatten() {
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// Le client de synchronisation finit par recopier le dossier de l'appareil.
fn publish(device: &Device, from: &Path, to: &Path) {
    let dir = Path::new("devices").join(&device.id);
    copy_dir(&from.join(&dir), &to.join(&dir));
}

fn all_files(dir: &Path) -> Vec<std::path::PathBuf> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap().flatten() {
        if entry.file_type().unwrap().is_dir() {
            files.extend(all_files(&entry.path()));
        } else {
            files.push(entry.path());
        }
    }
    files
}

#[test]
fn pages_travel_between_devices() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let page = a.create("Courses", None, json!({"type": "doc", "text": "pain"}));

    assert_eq!(a.sync(folder.path()).sent, 1);
    let report = b.sync(folder.path());
    assert_eq!(report.received, 1);
    assert_eq!(report.changed, vec![page.id.clone()]);
    assert_eq!(
        b.page(&page.id).unwrap().content,
        json!({"type": "doc", "text": "pain"})
    );

    b.edit(&page.id, json!({"type": "doc", "text": "pain, lait"}));
    assert_eq!(b.sync(folder.path()).sent, 1);
    assert_eq!(a.sync(folder.path()).received, 1);
    assert_eq!(a.pages(), b.pages());

    // Rien de neuf : rien n'est renvoyé, rien n'est relu.
    assert_eq!(a.sync(folder.path()).sent, 0);
    assert_eq!(b.sync(folder.path()).sent, 0);
    // Un réenregistrement sans changement ne crée pas de version.
    a.edit(&page.id, json!({"type": "doc", "text": "pain, lait"}));
    assert_eq!(a.sync(folder.path()).sent, 0);
    let report = b.sync(folder.path());
    assert_eq!(report.devices.len(), 2);
}

#[test]
fn folder_only_holds_encrypted_files() {
    let (folder, devices) = setup(&["pc"]);
    devices[0].create("Budget secret", None, json!({"text": "salaire confidentiel"}));
    devices[0].sync(folder.path());
    for file in all_files(folder.path()) {
        let data = std::fs::read(&file).unwrap();
        for secret in [&b"Budget"[..], b"secret", b"salaire", b"confidentiel"] {
            assert!(
                !data.windows(secret.len()).any(|w| w == secret),
                "{} contient du texte en clair",
                file.display()
            );
        }
    }
}

#[test]
fn concurrent_edits_keep_both_versions() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let page = a.create("Plan", None, json!({"v": 0}));
    a.sync(folder.path());
    b.sync(folder.path());

    a.edit(&page.id, json!({"v": "pc"}));
    b.edit(&page.id, json!({"v": "portable"})); // plus récente : elle l'emporte
    a.sync(folder.path());
    let report = b.sync(folder.path());
    assert_eq!(report.conflicts.len(), 1);
    let copy_id = report.conflicts[0]
        .copy_id
        .clone()
        .expect("copie de la version perdante");
    let copy = b.page(&copy_id).unwrap();
    assert_eq!(copy.title, format!("Plan{CONFLICT_SUFFIX}"));
    assert_eq!(copy.content, json!({"v": "pc"}));
    assert_eq!(b.page(&page.id).unwrap().content, json!({"v": "portable"}));

    let report = a.sync(folder.path());
    assert!(report.conflicts.is_empty());
    assert_eq!(a.page(&page.id).unwrap().content, json!({"v": "portable"}));
    assert_eq!(a.pages(), b.pages());
    // Plus rien ne bouge ensuite.
    assert_eq!(a.sync(folder.path()).sent + b.sync(folder.path()).sent, 0);
}

#[test]
fn title_only_conflict_needs_no_copy() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let page = a.create("Plan", None, json!({"v": 0}));
    a.sync(folder.path());
    b.sync(folder.path());
    tick();
    let rename = |device: &Device, title: &str| {
        tick();
        device
            .store
            .lock()
            .unwrap()
            .update_page(
                &page.id,
                PagePatch {
                    title: Some(title.into()),
                    ..Default::default()
                },
            )
            .unwrap();
    };
    rename(a, "Plan A");
    rename(b, "Plan B");
    a.sync(folder.path());
    let report = b.sync(folder.path());
    assert_eq!(report.conflicts.len(), 1);
    assert_eq!(report.conflicts[0].copy_id, None);
    a.sync(folder.path());
    assert_eq!(a.pages(), b.pages());
    assert_eq!(a.pages().len(), 1);
}

#[test]
fn devices_resolving_the_same_conflict_converge() {
    let (folder, devices) = setup(&["pc", "portable", "tablette"]);
    let [a, b, c] = &devices[..] else { unreachable!() };
    let page = a.create("Notes", None, json!({"v": 0}));
    for device in &devices {
        device.sync(folder.path());
    }

    // A et B modifient en parallèle et publient sans se voir (client de synchro en retard).
    a.edit(&page.id, json!({"v": "pc"}));
    b.edit(&page.id, json!({"v": "portable"}));
    let before = TempDir::new().unwrap();
    copy_dir(folder.path(), before.path());
    a.sync(folder.path());
    b.sync(before.path());
    publish(b, before.path(), folder.path());

    // Chacun résout le conflit de son côté, encore sans voir l'autre.
    let late = TempDir::new().unwrap();
    copy_dir(folder.path(), late.path());
    assert_eq!(a.sync(folder.path()).conflicts.len(), 1);
    assert_eq!(b.sync(late.path()).conflicts.len(), 1);
    publish(b, late.path(), folder.path());

    // Même gagnante, même copie (même identifiant) : aucun nouveau conflit, aucune copie en double.
    for _ in 0..2 {
        for device in &devices {
            assert!(device.sync(folder.path()).conflicts.is_empty());
        }
    }
    assert_eq!(a.pages(), b.pages());
    assert_eq!(b.pages(), c.pages());
    assert_eq!(c.pages().len(), 2);
    assert_eq!(c.page(&page.id).unwrap().content, json!({"v": "portable"}));
    // Pas de ping-pong : plus aucun envoi.
    assert_eq!(devices.iter().map(|d| d.sync(folder.path()).sent).sum::<usize>(), 0);
}

#[test]
fn deletions_propagate_but_an_edit_wins() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let gone = a.create("Brouillon", None, json!({}));
    let kept = a.create("Idées", None, json!({"v": 0}));
    a.sync(folder.path());
    b.sync(folder.path());

    a.store.lock().unwrap().delete_page(&gone.id).unwrap();
    a.store.lock().unwrap().delete_page(&kept.id).unwrap();
    b.edit(&kept.id, json!({"v": "complétée"}));
    a.sync(folder.path());
    let report = b.sync(folder.path());
    assert_eq!(report.deleted, 1);
    assert!(b.page(&gone.id).is_none());
    a.sync(folder.path());
    assert_eq!(a.page(&kept.id).unwrap().content, json!({"v": "complétée"}));
    assert_eq!(a.pages(), b.pages());
}

#[test]
fn deleted_folder_keeps_children_edited_elsewhere() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let parent = a.create("Projet", None, json!({}));
    let child = a.create("Tâches", Some(&parent.id), json!({"v": 0}));
    a.sync(folder.path());
    b.sync(folder.path());
    assert_eq!(b.page(&child.id).unwrap().parent_id, Some(parent.id.clone()));

    a.store.lock().unwrap().delete_page(&parent.id).unwrap(); // sous-page comprise
    b.edit(&child.id, json!({"v": "modifiée"}));
    a.sync(folder.path());
    b.sync(folder.path());
    a.sync(folder.path());
    b.sync(folder.path());
    for device in [a, b] {
        assert!(device.page(&parent.id).is_none());
        let kept = device.page(&child.id).unwrap();
        assert_eq!(kept.parent_id, None);
        assert_eq!(kept.content, json!({"v": "modifiée"}));
    }
}

#[test]
fn attachments_are_shared_once() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    std::fs::write(a.attachments.path().join("1b2c.pdf"), b"%PDF-1.7 facture").unwrap();
    assert_eq!(a.sync(folder.path()).attachments_sent, 1);
    assert_eq!(b.sync(folder.path()).attachments_received, 1);
    assert_eq!(
        std::fs::read(b.attachments.path().join("1b2c.pdf")).unwrap(),
        b"%PDF-1.7 facture"
    );
    assert_eq!(a.sync(folder.path()).attachments_sent, 0);
    assert_eq!(b.sync(folder.path()).attachments_sent, 0);
    // Ni le nom ni l'extension n'apparaissent dans le dossier.
    assert!(all_files(folder.path())
        .iter()
        .all(|f| !f.to_string_lossy().contains("1b2c")));
}

#[test]
fn incomplete_files_are_read_later() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let page = a.create("Voyage", None, json!({"v": 1}));
    a.sync(folder.path());
    // Le client de synchronisation n'a encore reçu qu'une partie du fichier.
    let file = all_files(&folder.path().join("devices").join(&a.id).join("pages")).remove(0);
    let full = std::fs::read(&file).unwrap();
    std::fs::write(&file, &full[..full.len() / 2]).unwrap();
    let report = b.sync(folder.path());
    assert_eq!(report.unreadable, 1);
    assert!(b.page(&page.id).is_none());

    std::fs::write(&file, &full).unwrap();
    assert_eq!(b.sync(folder.path()).received, 1);
    assert!(b.page(&page.id).is_some());
}

fn set_meta(device: &Device, id: &str, patch: PageMetaPatch) {
    device.store.lock().unwrap().update_page_meta(id, patch).unwrap();
}

fn meta_of(device: &Device, id: &str) -> PageMeta {
    device.store.lock().unwrap().page_meta(id).unwrap()
}

#[test]
fn page_meta_travels_with_the_page() {
    let (folder, devices) = setup(&["a", "b"]);
    let (a, b) = (&devices[0], &devices[1]);
    let page = a.create("Voyages", None, json!({"type": "doc"}));
    a.sync(folder.path());
    b.sync(folder.path());
    assert!(!meta_of(b, &page.id).pinned);

    // Épinglée et apparence choisie sur A, sans toucher au contenu : la date de la page ne bouge pas.
    set_meta(
        a,
        &page.id,
        PageMetaPatch {
            pinned: Some(true),
            tags: Some(vec!["Japon".into()]),
            appearance: Some(Some(json!({ "folder": { "color": "teal", "view": "list" } }))),
            description: Some(Some(inkoi_core::PageDescription {
                text: "Itinéraire et **réservations**".into(),
                hidden: false,
            })),
        },
    );
    assert_eq!(a.sync(folder.path()).sent, 1);
    let report = b.sync(folder.path());
    assert_eq!(report.received, 1);
    assert_eq!(meta_of(b, &page.id), meta_of(a, &page.id));

    // Rien de changé : rien de renvoyé.
    assert_eq!(a.sync(folder.path()).sent, 0);
    assert_eq!(b.sync(folder.path()).sent, 0);

    // Retour aux valeurs par défaut sur B : A suit.
    set_meta(
        b,
        &page.id,
        PageMetaPatch {
            pinned: Some(false),
            tags: Some(vec![]),
            appearance: Some(None),
            description: Some(None),
        },
    );
    assert_eq!(b.sync(folder.path()).sent, 1);
    a.sync(folder.path());
    let meta = meta_of(a, &page.id);
    assert!(!meta.pinned && meta.tags.is_empty() && meta.appearance.is_none());
    assert!(a.store.lock().unwrap().all_page_meta().unwrap().is_empty());
}

#[test]
fn meta_only_conflict_converges_without_copy() {
    let (folder, devices) = setup(&["a", "b"]);
    let (a, b) = (&devices[0], &devices[1]);
    let page = a.create("Recettes", None, json!({"type": "doc"}));
    a.sync(folder.path());
    b.sync(folder.path());
    set_meta(
        a,
        &page.id,
        PageMetaPatch {
            pinned: Some(true),
            ..Default::default()
        },
    );
    set_meta(
        b,
        &page.id,
        PageMetaPatch {
            tags: Some(vec!["Cuisine".into()]),
            ..Default::default()
        },
    );
    a.sync(folder.path());
    let report = b.sync(folder.path());
    assert!(report.conflicts.iter().all(|c| c.copy_id.is_none()));
    a.sync(folder.path());
    b.sync(folder.path());
    assert_eq!(meta_of(a, &page.id), meta_of(b, &page.id));
    assert_eq!(a.pages().len(), 1);
    assert_eq!(b.pages().len(), 1);
}

/// #94 : une page d'un type inconnu (écrite par une version plus récente) circule intacte ; une
/// version d'un format plus récent n'est ni lue ni écrasée.
#[test]
fn future_pages_and_records_are_kept() {
    let (folder, devices) = setup(&["pc", "portable"]);
    let [a, b] = &devices[..] else { unreachable!() };
    let content = json!({ "milestones": [{ "id": "m1" }], "zeta": 1 });
    let now = chrono::Utc::now();
    let future = Page {
        id: "projet".into(),
        parent_id: None,
        title: "Projet".into(),
        icon: None,
        cover: None,
        kind: PageKind::Unknown("slides".into()),
        content: content.clone(),
        schema: 3,
        position: 1.0,
        created_at: now,
        updated_at: now,
    };
    a.store.lock().unwrap().import_page(&future).unwrap();
    assert_eq!(a.sync(folder.path()).sent, 1);
    assert_eq!(b.sync(folder.path()).received, 1);
    let received = b.page("projet").unwrap();
    assert_eq!(
        (received.kind.as_str(), received.schema, &received.content),
        ("slides", 3, &content)
    );

    // Renommée sur l'autre appareil : le contenu revient tel quel.
    tick();
    b.store
        .lock()
        .unwrap()
        .update_page(
            "projet",
            PagePatch {
                title: Some("Projet renommé".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(b.sync(folder.path()).sent, 1);
    assert_eq!(a.sync(folder.path()).received, 1);
    let back = a.page("projet").unwrap();
    assert_eq!((back.title.as_str(), back.kind.as_str()), ("Projet renommé", "slides"));
    assert_eq!(back.content, content);

    // Version d'un format plus récent, posée par un troisième appareil : laissée de côté.
    let device = format!("{:0>32}", hex("futur"));
    let dir = folder.path().join("devices").join(&device).join("pages");
    std::fs::create_dir_all(&dir).unwrap();
    let record = json!({ "format": 2, "id": "projet", "device": device, "vv": { device.clone(): 9 }, "nouveau": {} });
    let sealed = inkoi_sync::record::seal_json(&a.vault, "page", &record).unwrap();
    let file = dir.join(format!("{}.enc", a.vault.file_name("page", "projet")));
    std::fs::write(&file, &sealed).unwrap();
    let report = a.sync(folder.path());
    assert_eq!((report.newer, report.unreadable, report.received), (1, 0, 0));
    assert_eq!(a.page("projet").unwrap().title, "Projet renommé");
    assert_eq!(std::fs::read(&file).unwrap(), sealed);
}

#[test]
fn vault_header_keeps_its_historical_name() {
    use inkoi_sync::{is_vault, HEADER_FILE, RENAMED_HEADER_FILE};
    // Un coffre neuf garde le nom que cherchent les appareils encore sur une ancienne version.
    let folder = TempDir::new().unwrap();
    create_vault(folder.path(), "phrase", true).unwrap();
    assert_eq!(HEADER_FILE, "notylus-sync.json");
    assert!(folder.path().join(HEADER_FILE).is_file());
    assert!(!folder.path().join(RENAMED_HEADER_FILE).exists());

    // Un coffre créé sous le nom d'après le renommage est retrouvé, et jamais recréé.
    let renamed = TempDir::new().unwrap();
    create_vault(renamed.path(), "phrase", true).unwrap();
    std::fs::rename(
        renamed.path().join(HEADER_FILE),
        renamed.path().join(RENAMED_HEADER_FILE),
    )
    .unwrap();
    assert!(is_vault(renamed.path()));
    let header = read_header(renamed.path()).unwrap().unwrap();
    assert!(Vault::unlock(&header, "phrase").is_ok());
    assert!(create_vault(renamed.path(), "autre", true).is_err());
    assert!(!is_vault(TempDir::new().unwrap().path()));
}

#[test]
fn row_content_of_a_database_travels_with_it() {
    // Contenu riche d'une carte (#163) : rangé à part dans la base, mais dans la version publiée.
    let (folder, devices) = setup(&["a", "b"]);
    let (a, b) = (&devices[0], &devices[1]);
    let id = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(inkoi_core::NewPage {
                parent_id: None,
                title: "Projets".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({
                        "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
                        "rows": [{ "id": "r1", "cells": { "t": "Carte" }, "createdAt": "2026-11-19", "updatedAt": "2026-11-19" }],
                        "views": []
                    })),
                    ..Default::default()
                },
            )
            .unwrap();
        let doc = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Détail de la carte" }] }] });
        store.set_row_content(&page.id, "r1", Some(doc)).unwrap();
        page.id
    };
    a.sync(folder.path());
    b.sync(folder.path());
    let content = b.store.lock().unwrap().row_content(&id, "r1").unwrap().unwrap();
    assert_eq!(content["content"][0]["content"][0]["text"], json!("Détail de la carte"));
    // Le contenu changé là-bas revient ici.
    let edited = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Complété" }] }] });
    tick();
    b.store
        .lock()
        .unwrap()
        .set_row_content(&id, "r1", Some(edited.clone()))
        .unwrap();
    b.sync(folder.path());
    a.sync(folder.path());
    assert_eq!(a.store.lock().unwrap().row_content(&id, "r1").unwrap(), Some(edited));
}

#[test]
fn row_icon_and_cover_survive_an_edit_on_another_device() {
    // Icône et couverture d'une ligne (ADR 0021) : des champs du JSON de la ligne. L'autre
    // appareil les reçoit, modifie une cellule sans les connaître, et les renvoie intacts : son
    // cœur réécrit la ligne telle qu'il l'a lue (c'est aussi le cas d'une version d'avant le lot).
    let (folder, devices) = setup(&["a", "b"]);
    let (a, b) = (&devices[0], &devices[1]);
    let look = |row: &serde_json::Value| (row["icon"].clone(), row["cover"].clone(), row["coverLook"].clone());
    let rows = json!([
        {
            "id": "r1", "cells": { "t": "Potager" }, "icon": "🌱",
            "cover": "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg", "coverLook": { "y": 60, "height": "large" },
            "createdAt": "2026-11-29", "updatedAt": "2026-11-29"
        },
        {
            "id": "r2", "cells": { "t": "Lecture" }, "icon": "7c1d9a52-4e0b-4f6a-8d2e-5b3c1a9f0e44.png",
            "coverLook": { "type": "gradient", "value": "aurore" },
            "createdAt": "2026-11-29", "updatedAt": "2026-11-29"
        }
    ]);
    let id = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(inkoi_core::NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({
                        "properties": [{ "id": "t", "name": "Note", "type": "title" }],
                        "rows": rows,
                        "views": []
                    })),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    };
    a.sync(folder.path());
    b.sync(folder.path());
    let received = b.page(&id).unwrap().content;
    assert_eq!(received["rows"], rows);

    // Là-bas : une cellule changée, la base réécrite comme le fait l'interface.
    let mut edited = received;
    edited["rows"][0]["cells"]["t"] = json!("Potager d'été");
    b.edit(&id, edited);
    b.sync(folder.path());
    a.sync(folder.path());
    let back = a.page(&id).unwrap().content;
    assert_eq!(back["rows"][0]["cells"]["t"], json!("Potager d'été"));
    assert_eq!(look(&back["rows"][0]), look(&rows[0]));
    assert_eq!(look(&back["rows"][1]), look(&rows[1]));
}

#[test]
fn pages_of_a_notebook_travel_with_it() {
    // Carnet de plusieurs pages (#2) : pages rangées à part, mais toutes dans la version publiée.
    let (folder, devices) = setup(&["a", "b"]);
    let (a, b) = (&devices[0], &devices[1]);
    let stroke = |n: u32| json!({ "id": format!("s{n}"), "tool": "pen", "color": "#000", "size": 3, "points": [] });
    let content = json!({
        "paper": "lined",
        "pages": [
            { "id": "p1", "strokes": [stroke(1)] },
            { "id": "p2", "paper": "grid", "strokes": [stroke(2), stroke(3)] }
        ]
    });
    let id = {
        let store = a.store.lock().unwrap();
        let page = store
            .create_page(inkoi_core::NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    };
    a.sync(folder.path());
    b.sync(folder.path());
    let received = b.store.lock().unwrap().get_page(&id).unwrap();
    assert_eq!(received.schema, 2);
    assert_eq!(received.content, content);
    // Une page changée là-bas (seule, sans renvoyer les tracés des autres) revient ici entière.
    tick();
    b.store
        .lock()
        .unwrap()
        .update_page(
            &id,
            PagePatch {
                content: Some(json!({ "paper": "lined", "pages": [
                    { "id": "p1", "strokes": [stroke(1), stroke(4)] },
                    { "id": "p2", "paper": "grid", "strokeCount": 2 }
                ]})),
                ..Default::default()
            },
        )
        .unwrap();
    b.sync(folder.path());
    a.sync(folder.path());
    let back = a.store.lock().unwrap().get_page(&id).unwrap().content;
    assert_eq!(back["pages"][0]["strokes"], json!([stroke(1), stroke(4)]));
    assert_eq!(back["pages"][1]["strokes"], json!([stroke(2), stroke(3)]));
}

/// Passage par le pool (#95) : l'état local se lit sur un lecteur, l'écrivain reste libre.
#[test]
fn sync_through_the_pool_matches_the_writer() {
    let (folder, devices) = setup(&["portable"]);
    let [b] = &devices[..] else { unreachable!() };
    let data = TempDir::new().unwrap();
    let db = inkoi_core::Database::open(data.path().join("notylus.db"), 2).unwrap();
    let id = {
        let store = db.writer().lock().unwrap();
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Pool".into(),
                icon: None,
                kind: PageKind::Spreadsheet,
            })
            .unwrap()
            .id
    };
    let attachments = TempDir::new().unwrap();
    let options = SyncOptions {
        root: folder.path(),
        vault: &b.vault,
        device: &format!("{:0>32}", hex("pc")),
        device_name: "Pool",
        attachments: Some(attachments.path()),
    };
    assert_eq!(inkoi_sync::sync_db(&db, &options).unwrap().sent, 1);
    // Rien de neuf au second passage : l'état relu sur un lecteur voit l'écriture du premier.
    assert_eq!(inkoi_sync::sync_db(&db, &options).unwrap().sent, 0);
    assert_eq!(b.sync(folder.path()).received, 1);
    assert_eq!(b.page(&id).unwrap().title, "Pool");
}
