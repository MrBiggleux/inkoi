//! Journal verrouillable (#111, ADR 0012) : clé, entrées scellées, verrou, fichiers sans texte
//! en clair.

use std::path::Path;

use inkoi_core::versions::VersionOrigin;
use inkoi_core::{CoreError, Database, NewPage, PageKind, PageMetaPatch, PagePatch, SqliteStore};
use serde_json::{json, Value};
use tempfile::TempDir;

const PHRASE: &str = "cheval correct agrafe";
/// Textes qui ne doivent jamais apparaître dans les fichiers de la base, journal verrouillé.
const SECRETS: &[&str] = &[
    "Kyoto",
    "Camille",
    "Mardi secret",
    "soleil voile",
    "intime",
    "Confidence",
    // La photo de l'entrée (`PHOTO`), telle qu'elle serait lue dans la base.
    "UGhvdG9EZUNhbWlsbGVBS3lvdG8",
];

fn doc(text: &str) -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
}

/// Photo d'une entrée, gardée dans son contenu (ADR 0020 §2, décision prise après le lot M1.3) :
/// elle est scellée avec lui, alors qu'une pièce jointe resterait en clair sur le disque.
const PHOTO: &str = "data:image/jpeg;base64,UGhvdG9EZUNhbWlsbGVBS3lvdG8=";

/// Contenu d'une entrée : un paragraphe, une photo et une tâche datée (qui ne doit jamais être
/// extraite).
fn diary(text: &str) -> Value {
    json!({ "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "text", "text": text }] },
        { "type": "image", "attrs": { "src": PHOTO, "alt": "Plage" } },
        { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": false },
          "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Appeler Camille @2026-11-30" }] }] }] }
    ]})
}

fn page(store: &SqliteStore, title: &str, content: Value) -> String {
    let id = store
        .create_page(NewPage {
            parent_id: None,
            title: title.into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    store
        .update_page(
            &id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
        .unwrap();
    id
}

/// Entrée du journal : document daté, avec humeur, météo, étiquette et description.
fn entry(store: &SqliteStore, date: &str) -> String {
    let id = page(store, "Mardi secret", diary("Rendez-vous avec Camille, voyage à Kyoto"));
    store
        .update_page_meta(
            &id,
            PageMetaPatch {
                tags: Some(vec!["intime".into()]),
                appearance: Some(Some(
                    json!({ "journal": { "date": date, "mood": 4, "weather": "soleil voile" } }),
                )),
                description: Some(Some(inkoi_core::PageDescription {
                    text: "Confidence du jour".into(),
                    hidden: false,
                })),
                ..Default::default()
            },
        )
        .unwrap();
    id
}

/// Tout le contenu des fichiers de la base (base, journal WAL, mémoire partagée).
fn files(dir: &Path) -> String {
    let mut all = Vec::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_file() {
            all.extend(std::fs::read(&path).unwrap());
        }
    }
    String::from_utf8_lossy(&all).into_owned()
}

fn assert_no_secret(dir: &Path) {
    let text = files(dir);
    for secret in SECRETS {
        assert!(!text.contains(secret), "« {secret} » lisible dans la base");
    }
}

#[test]
fn a_locked_journal_leaves_no_readable_text_in_the_database_files() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    let (id, other) = {
        let store = SqliteStore::open(&path).unwrap();
        let other = page(&store, "Courses", doc("pommes et poires"));
        let id = entry(&store, "2026-11-22");
        // Avant le verrouillage : tout est en clair (et cherchable). Une version est prise en clair.
        assert!(!store.search("Kyoto", 10).unwrap().is_empty());
        let before = store.create_version(&id, VersionOrigin::Manual, Some("avant")).unwrap();
        assert!(!before.sealed);

        let words = store.journal_enable(PHRASE, "fr").unwrap();
        assert_eq!(words.split(' ').count(), 24);
        let status = store.journal_status().unwrap();
        assert!(status.enabled && status.unlocked);
        assert_eq!(status.sealed, 1);

        // Ouvert : lu, listé et décrit comme avant ; jamais cherché, ni tâche, ni rétrolien.
        let read = store.get_page(&id).unwrap();
        assert_eq!(read.title, "Mardi secret");
        assert_eq!(read.content, diary("Rendez-vous avec Camille, voyage à Kyoto"));
        let listed = store.list_pages().unwrap();
        assert_eq!(listed.iter().find(|p| p.id == id).unwrap().title, "Mardi secret");
        let meta = store.page_meta(&id).unwrap();
        assert_eq!(meta.tags, ["intime"]);
        assert_eq!(meta.appearance.as_ref().unwrap()["journal"]["mood"], 4);
        assert_eq!(meta.description.as_ref().unwrap().text, "Confidence du jour");
        assert!(store.search("Kyoto", 10).unwrap().is_empty());
        assert!(store.search("Mardi", 10).unwrap().is_empty());
        assert_eq!(store.search("pommes", 10).unwrap().len(), 1);

        // Modifiée ouverte : rescellée, jamais écrite en clair.
        let mut content = read.content.clone();
        content["content"][0]["content"][0]["text"] = json!("Confidence nouvelle : Kyoto en avril");
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(store.get_page(&id).unwrap().content, content);

        // Versions : celle d'avant le scellement est scellée à son tour, une nouvelle l'est d'emblée ;
        // ouvertes, elles se relisent en clair.
        let after = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), 2);
        assert!(versions.iter().all(|v| v.sealed && v.title.is_empty()));
        let old = store.get_version(&before.id).unwrap();
        assert_eq!(old.page.title, "Mardi secret");
        assert_eq!(old.page.content, diary("Rendez-vous avec Camille, voyage à Kyoto"));
        assert_eq!(old.summary.label.as_deref(), Some("avant"));
        assert!(store
            .get_version(&after.id)
            .unwrap()
            .page
            .content
            .to_string()
            .contains("Kyoto en avril"));

        store.journal_lock().unwrap();
        assert!(matches!(store.get_page(&id), Err(CoreError::JournalLocked(_))));
        // Verrouillé : la liste des versions se lit (dates), leur contenu non.
        assert_eq!(store.list_versions(&id).unwrap().len(), 2);
        assert!(matches!(
            store.get_version(&before.id),
            Err(CoreError::JournalLocked(_))
        ));
        let listed = store.list_pages().unwrap();
        assert_eq!(listed.iter().find(|p| p.id == id).unwrap().title, "");
        let meta = store.page_meta(&id).unwrap();
        assert_eq!(
            meta.appearance,
            Some(json!({ "journal": { "date": "2026-11-22", "locked": true } }))
        );
        assert!(meta.tags.is_empty() && meta.description.is_none());
        assert_eq!(store.get_page(&other).unwrap().title, "Courses");
        (id, other)
    };
    assert_no_secret(dir.path());

    // Une autre ouverture de la base : verrouillée, la phrase ou la clé de secours l'ouvrent.
    let store = SqliteStore::open(&path).unwrap();
    let status = store.journal_status().unwrap();
    assert!(status.enabled && !status.unlocked);
    assert!(matches!(
        store.journal_unlock("mauvaise"),
        Err(CoreError::JournalWrongPassphrase)
    ));
    store.journal_unlock(PHRASE).unwrap();
    assert!(store
        .get_page(&id)
        .unwrap()
        .content
        .to_string()
        .contains("Kyoto en avril"));

    // Nouvelle phrase : l'ancienne ne marche plus.
    store.journal_change_passphrase("nouvelle phrase du soir").unwrap();
    store.journal_lock().unwrap();
    assert!(store.journal_unlock(PHRASE).is_err());
    store.journal_unlock("nouvelle phrase du soir").unwrap();

    // Retirer le verrouillage rend tout en clair, cherchable de nouveau.
    store.journal_disable().unwrap();
    assert!(!store.journal_status().unwrap().enabled);
    assert_eq!(store.get_page(&id).unwrap().title, "Mardi secret");
    assert_eq!(store.page_meta(&id).unwrap().tags, ["intime"]);
    assert_eq!(store.search("Kyoto", 10).unwrap().len(), 1);
    assert_eq!(store.get_page(&other).unwrap().title, "Courses");
    // Ses versions aussi, métadonnées comprises : rien n'est perdu avec la clé.
    let versions = store.list_versions(&id).unwrap();
    assert_eq!(versions.len(), 2);
    assert!(versions.iter().all(|v| !v.sealed && v.title == "Mardi secret"));
    let old = store.get_version(&versions[1].id).unwrap();
    assert_eq!(old.page.content, diary("Rendez-vous avec Camille, voyage à Kyoto"));
    assert_eq!(old.meta.unwrap().tags, ["intime"]);
}

#[test]
fn the_recovery_key_opens_the_journal() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = entry(&store, "2026-11-22");
    let words = store.journal_enable(PHRASE, "en").unwrap();
    store.journal_lock().unwrap();
    assert!(matches!(
        store.journal_unlock_with_recovery("abandon abandon"),
        Err(CoreError::JournalWrongRecovery)
    ));
    store.journal_unlock_with_recovery(&words.to_uppercase()).unwrap();
    assert_eq!(store.get_page(&id).unwrap().title, "Mardi secret");
    assert!(matches!(
        store.journal_enable(PHRASE, "fr"),
        Err(CoreError::JournalAlreadyEnabled)
    ));
}

#[test]
fn a_new_entry_is_sealed_at_once_and_refused_while_locked() {
    let store = SqliteStore::open_in_memory().unwrap();
    store.journal_enable(PHRASE, "fr").unwrap();
    let id = entry(&store, "2026-11-23");
    assert_eq!(store.journal_status().unwrap().sealed, 1);
    assert!(store.search("Kyoto", 10).unwrap().is_empty());
    // L'éditeur lit et enregistre l'entrée sans garder d'état Yjs.
    assert!(!store.doc_state(&id).unwrap().state.is_empty());
    assert!(store.doc_state_ids().unwrap().is_empty());

    store.journal_lock().unwrap();
    let other = page(&store, "Demain", doc("brouillon"));
    let marked = store.update_page_meta(
        &other,
        PageMetaPatch {
            appearance: Some(Some(json!({ "journal": { "date": "2026-11-24" } }))),
            ..Default::default()
        },
    );
    assert!(matches!(marked, Err(CoreError::JournalLocked(_))));
    // Fermée, une entrée se déplace et s'épingle, mais ne se renomme pas.
    let folder = page(&store, "Dossier", doc("x"));
    store
        .update_page_fields(
            &id,
            PagePatch {
                parent_id: Some(Some(folder.clone())),
                ..Default::default()
            },
        )
        .unwrap();
    store
        .update_page_meta(
            &id,
            PageMetaPatch {
                pinned: Some(true),
                ..Default::default()
            },
        )
        .unwrap();
    let renamed = store.update_page_fields(
        &id,
        PagePatch {
            title: Some("Autre".into()),
            ..Default::default()
        },
    );
    assert!(matches!(renamed, Err(CoreError::JournalLocked(_))));
    store.journal_unlock(PHRASE).unwrap();
    let read = store.get_page(&id).unwrap();
    assert_eq!(read.parent_id.as_deref(), Some(folder.as_str()));
    assert_eq!(read.title, "Mardi secret");
    let meta = store.page_meta(&id).unwrap();
    assert!(meta.pinned);
    assert_eq!(meta.tags, ["intime"]);
}

#[test]
fn trash_and_archive_keep_entries_sealed() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = entry(&store, "2026-11-22");
    store.journal_enable(PHRASE, "fr").unwrap();
    store.journal_lock().unwrap();

    // Corbeille, verrouillé : l'entrée part et revient scellée.
    let trashed = store.trash_page(&id).unwrap();
    assert_eq!(trashed.title, "");
    store.trash_restore(&id, None).unwrap();

    // Archive complète (`all_pages`), verrouillé ou non : l'entrée y est scellée, jamais en clair.
    for unlocked in [false, true] {
        if unlocked {
            store.journal_unlock(PHRASE).unwrap();
        }
        let raw = serde_json::to_string(&store.all_pages().unwrap()).unwrap();
        assert!(raw.contains("$sealed"));
        for secret in SECRETS {
            assert!(!raw.contains(secret), "« {secret} » dans l'archive");
        }
    }
    store.journal_lock().unwrap();

    store.journal_unlock(PHRASE).unwrap();
    assert_eq!(store.get_page(&id).unwrap().title, "Mardi secret");
    assert_eq!(store.page_meta(&id).unwrap().tags, ["intime"]);
}

#[test]
fn readers_of_the_pool_share_the_unlocked_key() {
    let dir = TempDir::new().unwrap();
    let db = Database::open(dir.path().join("notylus.db"), 2).unwrap();
    let id = db.write(|s| Ok(entry(s, "2026-11-22"))).unwrap();
    db.write(|s| s.journal_enable(PHRASE, "fr").map(|_| ())).unwrap();
    assert_eq!(db.read(|s| s.get_page(&id)).unwrap().title, "Mardi secret");
    db.write(|s| s.journal_lock()).unwrap();
    assert!(matches!(db.read(|s| s.get_page(&id)), Err(CoreError::JournalLocked(_))));
    db.write(|s| s.journal_unlock(PHRASE)).unwrap();
    assert_eq!(db.read(|s| s.list_pages()).unwrap()[0].title, "Mardi secret");
}

#[test]
fn an_entry_written_after_the_lock_leaves_no_trace_even_in_the_search_index() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    {
        let store = SqliteStore::open(&path).unwrap();
        page(&store, "Courses", doc("pommes"));
        store.journal_enable(PHRASE, "fr").unwrap();
        // Comme l'interface : la page est créée, puis marquée comme entrée du jour.
        let id = entry(&store, "2026-11-25");
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(diary("Confidence : Kyoto au printemps")),
                    ..Default::default()
                },
            )
            .unwrap();
        store.journal_lock().unwrap();
    }
    // Mots de l'index (en minuscules) compris.
    let text = files(dir.path()).to_lowercase();
    for secret in SECRETS {
        assert!(
            !text.contains(&secret.to_lowercase()),
            "« {secret} » lisible dans la base"
        );
    }
}

#[test]
fn renaming_a_tag_reaches_open_entries_only() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = entry(&store, "2026-11-22");
    store.journal_enable(PHRASE, "fr").unwrap();
    // Journal ouvert : l'étiquette scellée est renommée avec les autres.
    assert_eq!(store.rename_tag("Intime", Some("privé")).unwrap().len(), 1);
    assert_eq!(store.page_meta(&id).unwrap().tags, ["privé"]);
    // Fermé : l'entrée n'est pas touchée, et rien ne fuit en clair.
    store.journal_lock().unwrap();
    assert!(store.rename_tag("privé", None).unwrap().is_empty());
    store.journal_unlock(PHRASE).unwrap();
    assert_eq!(store.page_meta(&id).unwrap().tags, ["privé"]);
}
