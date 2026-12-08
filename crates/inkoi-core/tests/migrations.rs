//! Migration d'une base réelle de la v0.1 (`fixtures/v0.1.db`, écrite par le cœur du commit
//! `77c91f0` avec `fixtures/generer_v0_1.rs`) : chaque champ relu par la version actuelle est
//! comparé à la ligne brute de la v0.1. Issue 79.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use inkoi_core::store::SCHEMA_VERSION;
use inkoi_core::{PageKind, SqliteStore, PERSONAL_SPACE};
use rusqlite::Connection;
use serde_json::{json, Value};

const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/v0.1.db");
/// `user_version` des bases écrites par la v0.1.
const V0_1_SCHEMA: i64 = 3;

/// Copie de la base de référence dans un dossier jetable, comme le dossier de données.
fn copy_fixture() -> (tempfile::TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(FIXTURE, &path).unwrap();
    (dir, path)
}

struct RawPage {
    id: String,
    parent_id: Option<String>,
    title: String,
    icon: Option<String>,
    kind: String,
    content: String,
    position: f64,
    created_at: String,
    updated_at: String,
    cover: Option<String>,
}

/// Lignes telles que la v0.1 les a écrites, lues sans passer par le cœur.
fn raw_pages(path: &Path) -> Vec<RawPage> {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover
             FROM pages ORDER BY id",
        )
        .unwrap();
    stmt.query_map([], |r| {
        Ok(RawPage {
            id: r.get(0)?,
            parent_id: r.get(1)?,
            title: r.get(2)?,
            icon: r.get(3)?,
            kind: r.get(4)?,
            content: r.get(5)?,
            position: r.get(6)?,
            created_at: r.get(7)?,
            updated_at: r.get(8)?,
            cover: r.get(9)?,
        })
    })
    .unwrap()
    .map(|r| r.unwrap())
    .collect()
}

fn raw_settings(path: &Path) -> Vec<(String, String)> {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn.prepare("SELECT key, value FROM settings ORDER BY key").unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
}

#[test]
fn fixture_is_a_v0_1_database() {
    // Sur une copie : ouverte en écriture, la base du dépôt recevrait son journal, et sous Windows
    // les essais voisins qui la copient au même moment pourraient se la voir refuser.
    let (_dir, path) = copy_fixture();
    let conn = Connection::open(&path).unwrap();
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
    assert_eq!(version, V0_1_SCHEMA);
    let kinds: Vec<String> = conn
        .prepare("SELECT DISTINCT kind FROM pages ORDER BY kind")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    // Tous les types de page de la v0.1.
    assert_eq!(kinds, ["database", "document", "folder", "notebook", "spreadsheet"]);
}

/// Contenu attendu après migration : celui de la v0.1, sauf les notes en texte des lignes des
/// bases, devenues leur contenu riche (#163), un paragraphe par ligne de texte, et les tracés d'un
/// carnet, devenus sa première page (#2).
fn expected_content(kind: &str, raw: &str) -> Value {
    let mut content: Value = serde_json::from_str(raw).unwrap();
    if kind == "notebook" {
        inkoi_core::notebook_pages::upgrade_v1(&mut content);
        return content;
    }
    for row in content
        .get_mut("rows")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        let Some(object) = row.as_object_mut() else { continue };
        if let Some(Value::String(notes)) = object.remove("notes") {
            if !notes.is_empty() {
                let paragraphs: Vec<Value> = notes
                    .split('\n')
                    .map(|line| match line {
                        "" => json!({ "type": "paragraph" }),
                        _ => json!({ "type": "paragraph", "content": [{ "type": "text", "text": line }] }),
                    })
                    .collect();
                object.insert("content".into(), json!({ "type": "doc", "content": paragraphs }));
            }
        }
    }
    content
}

#[test]
fn v0_1_row_notes_become_row_content_identically() {
    let (_dir, path) = copy_fixture();
    let store = SqliteStore::open(&path).unwrap();
    let base = store
        .all_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.kind == PageKind::Database && p.title == "Tâches")
        .unwrap();
    // La note de la v0.1, mot pour mot, dans le contenu de la ligne.
    let content = store.row_content(&base.id, "ligne-1").unwrap().unwrap();
    assert_eq!(
        content,
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Validé" }] }] })
    );
    let rows = base.content["rows"].as_array().unwrap();
    assert!(rows.iter().all(|r| r.get("notes").is_none()));
    // Toujours trouvée par la recherche, et plus de conversion à faire.
    assert!(store.search("valide", 10).unwrap().iter().any(|h| h.page_id == base.id));
    drop(store);
    let reopened = SqliteStore::open(&path).unwrap();
    assert_eq!(reopened.row_content(&base.id, "ligne-1").unwrap(), Some(content));
}

#[test]
fn v0_1_database_is_migrated_field_by_field() {
    let (dir, path) = copy_fixture();
    let before = raw_pages(&path);
    let settings_before = raw_settings(&path);

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);

    // Pages : chaque colonne de la v0.1, relue par le cœur actuel.
    let mut pages = store.all_pages().unwrap();
    pages.sort_by(|a, b| a.id.cmp(&b.id));
    assert_eq!(pages.len(), before.len());
    for (page, raw) in pages.iter().zip(&before) {
        assert_eq!(page.id, raw.id);
        assert_eq!(page.parent_id, raw.parent_id, "{}", raw.id);
        assert_eq!(page.title, raw.title, "{}", raw.id);
        assert_eq!(page.icon, raw.icon, "{}", raw.id);
        assert_eq!(page.kind.as_str(), raw.kind, "{}", raw.id);
        // Migration n°6 (#94) : tout contenu de la v0.1 est au schéma 1, type connu ; les carnets
        // passent au schéma 2 (plusieurs pages, #2).
        let schema = if raw.kind == "notebook" { 2 } else { 1 };
        assert_eq!(page.schema, schema, "{}", raw.id);
        assert!(page.kind.is_known(), "{}", raw.id);
        assert_eq!(page.position, raw.position, "{}", raw.id);
        assert_eq!(
            page.created_at,
            raw.created_at.parse::<DateTime<Utc>>().unwrap(),
            "{}",
            raw.id
        );
        assert_eq!(
            page.updated_at,
            raw.updated_at.parse::<DateTime<Utc>>().unwrap(),
            "{}",
            raw.id
        );
        assert_eq!(page.content, expected_content(&raw.kind, &raw.content), "{}", raw.id);
        assert_eq!(
            page.cover,
            raw.cover.as_deref().map(|c| serde_json::from_str::<Value>(c).unwrap()),
            "{}",
            raw.id
        );
    }

    // Quelques valeurs vérifiées à la main : texte, nombres, null, pièce jointe, encre.
    let get = |id: &str| store.get_page(id).unwrap();
    let document = get("document");
    assert_eq!(
        (document.kind, document.title.as_str()),
        (PageKind::Document, "Compte rendu")
    );
    assert_eq!(
        document.cover,
        Some(json!({ "type": "gradient", "value": "aurore", "y": 40 }))
    );
    assert_eq!(
        document.content["content"][1]["content"][2]["text"],
        " : accents é è à ç, émoji 🚀, guillemets « »."
    );
    assert_eq!(
        document.content["content"][4]["attrs"],
        json!({ "id": "piece-jointe-1.pdf", "name": "Contrat.pdf", "mime": "application/pdf", "size": 48213 })
    );
    let carnet = get("carnet");
    assert_eq!(carnet.kind, PageKind::Notebook);
    assert_eq!(
        carnet.content["pages"][0]["strokes"][0]["points"][1],
        json!({ "x": 30.5, "y": 42.25, "p": 0.8 })
    );
    let base = get("base");
    assert_eq!(base.content["rows"][0]["cells"]["montant"], json!(1250.5));
    assert_eq!(base.content["rows"][1]["cells"]["echeance"], Value::Null);
    assert_eq!(base.content["activeViewId"], "vue-kanban");
    // Migration n° 8 (#97) : les lignes sont dans `db_rows`, le contenu ne garde que `rows: []`.
    {
        let conn = Connection::open(&path).unwrap();
        let moved: i64 = conn
            .query_row("SELECT COUNT(*) FROM db_rows WHERE page_id = 'base'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(moved as usize, base.content["rows"].as_array().unwrap().len());
        let kept: String = conn
            .query_row("SELECT content ->> '$.rows' FROM pages WHERE id = 'base'", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(kept, "[]");
    }
    let tableur = get("tableur");
    assert_eq!(tableur.content["cells"]["B4"]["v"], "=SOMME(B2:B3)");
    let vierge = get("vierge");
    assert_eq!((vierge.title.as_str(), &vierge.content), ("", &Value::Null));
    assert_eq!(vierge.position, 2.5);
    assert_eq!(get("sous-page").parent_id.as_deref(), Some("document"));
    // Arborescence : les quatre enfants du dossier, dans l’ordre.
    let children: Vec<_> = store
        .list_pages()
        .unwrap()
        .into_iter()
        .filter(|p| p.parent_id.as_deref() == Some("dossier"))
        .map(|p| p.id)
        .collect();
    assert_eq!(children, ["document", "carnet", "base", "tableur"]);
    // Espaces (E1.3, ADR 0017) : un seul, « Personnel », qui reçoit toutes les pages.
    let spaces = store.list_spaces().unwrap();
    assert_eq!(spaces.len(), 1);
    assert_eq!(
        (spaces[0].id.as_str(), spaces[0].pages as usize),
        (PERSONAL_SPACE, before.len())
    );
    assert!(store.list_pages().unwrap().iter().all(|p| p.space_id == PERSONAL_SPACE));

    // Réglages : tous relus à l'identique.
    for (key, value) in &settings_before {
        assert_eq!(
            store.get_setting(key).unwrap(),
            Some(serde_json::from_str::<Value>(value).unwrap()),
            "{key}"
        );
    }
    assert_eq!(store.get_setting("ui.theme").unwrap(), Some(json!("dark")));

    // État de synchronisation : page suivie, page supprimée, fichiers distants.
    let mut rows = store.sync_rows().unwrap();
    rows.sort_by(|a, b| a.page_id.cmp(&b.page_id));
    assert_eq!(rows.len(), 2);
    assert_eq!(
        (
            rows[0].page_id.as_str(),
            rows[0].vv.as_str(),
            rows[0].hash.as_str(),
            rows[0].deleted
        ),
        ("document", r#"{"appareil-1":3,"appareil-2":1}"#, "b3f1c0de", false)
    );
    assert_eq!(rows[0].updated_at, "2026-10-20T18:00:00+00:00");
    assert_eq!((rows[1].page_id.as_str(), rows[1].deleted), ("page-supprimee", true));
    let stamps = store.sync_file_stamps().unwrap();
    assert_eq!(stamps.len(), 2);
    assert_eq!(stamps["pages/document.enc"], "2026-10-20T18:05:00Z|4096");

    // Une base migrée a été sauvegardée d'abord, telle quelle ; une base déjà à jour, non.
    let backups = dir.path().join("backups");
    if SCHEMA_VERSION > V0_1_SCHEMA {
        let saved: Vec<_> = std::fs::read_dir(&backups)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        assert_eq!(saved.len(), 1);
        let copy = Connection::open(&saved[0]).unwrap();
        let version: i64 = copy.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, V0_1_SCHEMA);
        assert_eq!(raw_pages(&saved[0]).len(), before.len());
    } else {
        assert!(!backups.exists());
    }

    // Rouverte : rien ne change, aucune nouvelle sauvegarde.
    drop(store);
    let count = |d: &Path| std::fs::read_dir(d).map(|r| r.count()).unwrap_or(0);
    let saved = count(&backups);
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.all_pages().unwrap().len(), before.len());
    assert_eq!(count(&backups), saved);
}

/// L'apparence d'un profil traverse toutes les migrations : un thème retouché, des thèmes
/// personnels dont l'actif, et les réglages lus avec eux (`src/store/theme.ts`) sont relus tels
/// qu'ils ont été écrits, au premier lancement après la mise à jour comme aux suivants. Aucune
/// migration, reprise ni sauvegarde ne réécrit un réglage `ui.*`.
#[test]
fn appearance_settings_survive_every_migration_untouched() {
    let (_dir, path) = copy_fixture();
    let theme = json!({
        "id": "perso-1",
        "name": "Le mien",
        "palette": "lanterne-sombre",
        "dark": true,
        "codeColors": "github",
        "colors": { "accent": "#ff0066" },
        "typography": { "contentFont": "literata", "baseSize": 18 },
        "shape": { "radius": 2, "borderWidth": 2, "shadow": "none", "halos": false },
        "density": "compact",
        "motion": { "enabled": true, "duration": 0.5 },
        "layout": { "sidebarSide": "right", "sidebarWidth": 320, "contentWidth": "wide", "uiScale": 1.25 },
        "customCss": ".page { letter-spacing: 0.01em; }"
    });
    let appearance = [
        ("ui.theme", theme.clone()),
        (
            "ui.themes",
            json!([theme, { "id": "perso-2", "name": "Soir", "palette": "ardoise" }]),
        ),
        ("ui.followSystem", json!(false)),
        ("ui.systemContrast", json!(false)),
        ("ui.followPage", json!(false)),
        ("ui.formatBar", json!(true)),
        ("ui.onboarding", json!({ "seenVersion": "0.1.0", "releaseNotes": true })),
    ];
    // Écrits tels que l'interface les enregistre, dans la base encore au schéma de la v0.1.
    {
        let conn = Connection::open(&path).unwrap();
        for (key, value) in &appearance {
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
                rusqlite::params![key, value.to_string()],
            )
            .unwrap();
        }
        assert_eq!(
            conn.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            V0_1_SCHEMA
        );
    }
    // Premier lancement après la mise à jour (toutes les migrations), puis un lancement ordinaire.
    for launch in ["mise à jour", "lancement suivant"] {
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
        for (key, value) in &appearance {
            assert_eq!(
                store.get_setting(key).unwrap().as_ref(),
                Some(value),
                "{key} ({launch})"
            );
        }
    }
    // Octet pour octet : rien n'a été relu puis réécrit sous une autre forme.
    let raw = raw_settings(&path);
    for (key, value) in &appearance {
        let stored = raw.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str());
        assert_eq!(stored, Some(value.to_string().as_str()), "{key}");
    }
}

#[test]
fn v0_1_database_stays_writable() {
    let (_dir, path) = copy_fixture();
    let store = SqliteStore::open(&path).unwrap();
    let page = store
        .create_page(inkoi_core::NewPage {
            parent_id: Some("dossier".into()),
            title: "Nouvelle".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap();
    // Placée après les quatre enfants de la v0.1.
    assert_eq!(page.position, 5.0);
    store.delete_page("dossier").unwrap();
    // Suppression en cascade : il ne reste que les pages de la racine.
    let left: Vec<_> = store.list_pages().unwrap().into_iter().map(|p| p.id).collect();
    assert_eq!(left, ["vierge"]);
}

/// Clients Yjs de l'appareil (#592) : la table arrive vide sur une base v0.1 migrée, et retient le
/// client de la première saisie faite dans un de ses documents.
#[test]
fn v0_1_database_remembers_the_yjs_clients_of_this_device() {
    use yrs::updates::decoder::Decode;
    use yrs::{GetString, ReadTxn, Text, Transact, XmlFragment};

    let (_dir, path) = copy_fixture();
    let clients = |path: &Path| -> Vec<i64> {
        let conn = Connection::open(path).unwrap();
        let mut stmt = conn.prepare("SELECT client FROM doc_clients ORDER BY client").unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    };
    let store = SqliteStore::open(&path).unwrap();
    assert!(clients(&path).is_empty());
    // Un éditeur ouvre le document de la v0.1 et y tape.
    let before = store.get_page("document").unwrap();
    let state = store.doc_state("document").unwrap().state;
    let doc = yrs::Doc::with_options(yrs::Options {
        client_id: yrs::ClientID::new(4242),
        offset_kind: yrs::OffsetKind::Utf16,
        ..yrs::Options::default()
    });
    doc.transact_mut()
        .apply_update(yrs::Update::decode_v1(&state).unwrap())
        .unwrap();
    let fragment = doc.get_or_insert_xml_fragment("default");
    let known = doc.transact().state_vector();
    let typed = {
        let mut txn = doc.transact_mut();
        let Some(yrs::XmlOut::Element(first)) = fragment.get(&txn, 0) else {
            panic!("le document de la v0.1 commence par un bloc");
        };
        let Some(yrs::XmlOut::Text(text)) = first.get(&txn, 0) else {
            panic!("son premier bloc porte du texte");
        };
        text.insert(&mut txn, 0, "Saisi : ");
        text.get_string(&txn)
    };
    assert!(typed.contains("Saisi : "));
    let update = doc.transact().encode_state_as_update_v1(&known);
    let merged = inkoi_core::ydoc::apply(&state, &[&update]).unwrap();
    let content = inkoi_core::ydoc::to_json(&merged).unwrap();
    let after = store.save_doc("document", &update, content).unwrap();
    assert_ne!(after.content, before.content);
    assert_eq!(clients(&path), [4242]);
}

/// Pages touchées par #635 (#638) : une base v0.1 migrée n'a rien à réparer. Ses documents, même
/// amorcés en Yjs, sont repérés sans trou ; rien n'est écrit, aucune sauvegarde n'est faite.
#[test]
fn v0_1_database_has_nothing_to_repair_and_nothing_is_written() {
    use std::collections::{HashMap, HashSet};

    let (dir, path) = copy_fixture();
    let store = SqliteStore::open(&path).unwrap();
    // Le document de la v0.1 ouvert une fois : il a désormais un état Yjs, que le repérage lit.
    store.doc_state("document").unwrap();
    let rows = |path: &Path| -> Vec<(String, String, Vec<u8>)> {
        let conn = Connection::open(path).unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT p.id, p.content || p.updated_at, coalesce(d.state, x'') FROM pages p
                 LEFT JOIN doc_states d ON d.page_id = p.id ORDER BY p.id",
            )
            .unwrap();
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    };
    let before = rows(&path);
    let pending = store.doc_gaps_pending().unwrap();
    assert!(pending.pages.is_empty());
    assert_eq!(pending.left_aside, 0);
    let everyone: HashMap<String, HashSet<u64>> = before.iter().map(|(id, ..)| (id.clone(), HashSet::new())).collect();
    let done = store.repair_doc_gaps(&everyone).unwrap();
    assert_eq!(done, inkoi_core::ygaps::GapRepair::default());
    assert_eq!(rows(&path), before);
    assert_eq!(store.doc_gap_outcome("document").unwrap(), None);
    let saved = std::fs::read_dir(dir.path().join("backups"))
        .map(|entries| {
            entries
                .flatten()
                .any(|e| e.file_name().to_string_lossy().contains("before-gaps"))
        })
        .unwrap_or(false);
    assert!(!saved);
}

/// Carnets tels qu'ils sont en base, lus sans passer par le cœur : schéma, JSON de la page, date,
/// puis chaque ligne de `notebook_pages` (identifiant, rang, nombre de tracés, page, tracés).
type RawNotebook = (String, u16, String, String, Vec<(String, i64, i64, String, String)>);

fn raw_notebooks(path: &Path) -> Vec<RawNotebook> {
    let conn = Connection::open(path).unwrap();
    let mut pages = conn
        .prepare("SELECT id, content_schema, content, updated_at FROM pages WHERE kind = 'notebook' ORDER BY id")
        .unwrap();
    let mut rows = conn
        .prepare(
            "SELECT id, position, stroke_count, meta, strokes FROM notebook_pages
             WHERE notebook_id = ?1 ORDER BY position",
        )
        .unwrap();
    let pages: Vec<(String, u16, String, String)> = pages
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    pages
        .into_iter()
        .map(|(id, schema, content, updated_at)| {
            let stored = rows
                .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            (id, schema, content, updated_at, stored)
        })
        .collect()
}

fn backup_names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir.join("backups"))
        .map(|entries| {
            entries
                .flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}

/// Pages de carnet à taille propre (ADR 0022 §3, lot 1) : pas de migration. Un carnet de la v0.1
/// est rangé comme avant ce lot, à l'octet près : schéma 2, une ligne de `notebook_pages` par page
/// avec la page et les tracés de la v0.1, aucune taille. Les ouvertures suivantes n'y écrivent
/// rien et ne font aucune sauvegarde ; un tracé de plus ne lui donne ni schéma 3 ni `size`.
#[test]
fn v0_1_notebooks_keep_their_schema_and_their_stored_pages_byte_for_byte() {
    let (dir, path) = copy_fixture();
    let before: Vec<RawPage> = raw_pages(&path).into_iter().filter(|p| p.kind == "notebook").collect();
    assert!(!before.is_empty(), "la base v0.1 a un carnet");
    drop(SqliteStore::open(&path).unwrap());

    let migrated = raw_notebooks(&path);
    assert_eq!(migrated.len(), before.len());
    for (raw, (id, schema, content, updated_at, rows)) in before.iter().zip(&migrated) {
        assert_eq!(*id, raw.id);
        assert_eq!(*schema, inkoi_core::notebook_pages::NOTEBOOK_SCHEMA, "{id}");
        assert_eq!(*updated_at, raw.updated_at, "{id}");
        // Ce que la conversion des carnets d'une page (#2) écrivait avant ce lot, octet pour
        // octet : la racine sans ses tracés, et une page « p1 » qui les porte tous.
        let v0_1: Value = serde_json::from_str(&raw.content).unwrap();
        let mut root = v0_1.as_object().unwrap().clone();
        let strokes = root.remove("strokes").unwrap_or_else(|| json!([]));
        let mut page = json!({ "id": "p1" });
        if let Some(decorations) = root.remove("decorations") {
            page["decorations"] = decorations;
        }
        root.insert("pages".into(), json!([]));
        assert_eq!(*content, Value::Object(root).to_string(), "{id}");
        let count = strokes.as_array().unwrap().len() as i64;
        assert_eq!(
            *rows,
            [("p1".to_owned(), 0, count, page.to_string(), strokes.to_string())],
            "{id}"
        );
        assert!(!rows[0].3.contains("size"), "aucune taille n'est posée : {}", rows[0].3);
    }

    // Les ouvertures suivantes : rien n'est réécrit, aucune sauvegarde de plus.
    let saved = backup_names(dir.path());
    assert!(
        saved.iter().all(|name| !name.contains("before-notebook-pages")),
        "{saved:?}"
    );
    for _ in 0..2 {
        drop(SqliteStore::open(&path).unwrap());
        assert_eq!(raw_notebooks(&path), migrated);
        assert_eq!(backup_names(dir.path()), saved);
    }

    // Un tracé de plus sur ce carnet sans taille propre : toujours au schéma 2, toujours sans `size`.
    let store = SqliteStore::open(&path).unwrap();
    let id = &migrated[0].0;
    let mut content = store.get_page(id).unwrap().content;
    let strokes = content["pages"][0]["strokes"].as_array_mut().unwrap();
    let mut added = strokes[0].clone();
    added["id"] = json!("trait-de-plus");
    strokes.push(added);
    let written = store
        .update_page(
            id,
            inkoi_core::PagePatch {
                content: Some(content.clone()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(written.schema, inkoi_core::notebook_pages::NOTEBOOK_SCHEMA);
    drop(store);
    let after = raw_notebooks(&path);
    let (_, schema, stored, _, rows) = &after[0];
    assert_eq!(*schema, inkoi_core::notebook_pages::NOTEBOOK_SCHEMA);
    assert_eq!(*stored, migrated[0].2, "le JSON de la page ne change pas");
    assert_eq!((rows.len(), rows[0].2), (1, migrated[0].4[0].2 + 1));
    assert_eq!(rows[0].3, migrated[0].4[0].3, "la page sans ses tracés ne change pas");
    assert!(!rows[0].4.contains("\"size\":{"));
}

/// Historique des versions (V1.1) : sur une base v0.1 migrée, chaque page se versionne et sa
/// version se relit identique à la page.
#[test]
fn v0_1_pages_can_be_versioned_after_migration() {
    let (_dir, path) = copy_fixture();
    let store = SqliteStore::open(&path).unwrap();
    for summary in store.list_pages().unwrap() {
        let page = store.get_page(&summary.id).unwrap();
        let version = store
            .create_version(&page.id, inkoi_core::versions::VersionOrigin::Manual, None)
            .unwrap();
        let read = store.get_version(&version.id).unwrap();
        assert_eq!(read.page.content, page.content, "{}", page.title);
        assert_eq!((read.page.title, read.page.kind), (page.title, page.kind));
    }
}

/// Suivi des pages importées (réimport) : sur une base v0.1 migrée, aucune page n'a d'empreinte.
/// Un réimport tient donc pour modifiée toute page réécrite depuis sa création, et ne la remplace
/// que sur demande, version gardée.
#[test]
fn v0_1_pages_are_never_overwritten_by_a_reimport_unasked() {
    use inkoi_core::import::reimport::{decide, Reimport};
    use inkoi_core::import::{ImportFolder, ImportedPage};

    let (_dir, path) = copy_fixture();
    let before = raw_pages(&path);
    let store = SqliteStore::open(&path).unwrap();
    let tracked: i64 = {
        let conn = Connection::open(&path).unwrap();
        conn.query_row("SELECT count(*) FROM page_imports", [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(tracked, 0);
    for page in &before {
        assert_eq!(store.import_fingerprint(&page.id).unwrap(), None, "{}", page.id);
    }
    // Un import qui retrouve la page « document » avec un autre contenu.
    let original = store.get_page("document").unwrap();
    assert_ne!(original.updated_at, original.created_at);
    let incoming = || ImportedPage {
        id: "document".into(),
        parent_id: None,
        title: "Document réimporté".into(),
        icon: None,
        cover: None,
        kind: PageKind::Document,
        content: json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Nouveau texte" }] },
        ] }),
        schema: inkoi_core::FIRST_SCHEMA,
        position: 1.0,
        created_at: None,
        updated_at: None,
    };
    const FOLDER: ImportFolder<'static> = ImportFolder {
        title: "Import",
        icon: "📥",
        space: None,
    };
    let run = |mode| {
        let decided = decide(&store, vec![incoming()], mode).unwrap();
        store.transaction(|s| decided.apply(s, FOLDER)).unwrap()
    };
    // Dans le doute, gardée : rien n'est écrit.
    let kept = run(Reimport::Update);
    assert_eq!(
        (kept.updated.len(), kept.kept.as_slice(), kept.written.pages),
        (0, [original.title.clone()].as_slice(), 0)
    );
    let untouched = store.get_page("document").unwrap();
    assert_eq!(
        (&untouched.content, untouched.updated_at),
        (&original.content, original.updated_at)
    );
    assert!(store.list_versions("document").unwrap().is_empty());
    // Remplacée sur demande : la version d'avant garde le contenu de la v0.1.
    let replaced = run(Reimport::Replace);
    assert_eq!(
        (replaced.updated.as_slice(), replaced.kept.len()),
        (["document".to_owned()].as_slice(), 0)
    );
    let page = store.get_page("document").unwrap();
    assert_eq!(page.title, "Document réimporté");
    assert_eq!(page.parent_id, original.parent_id);
    let versions = store.list_versions("document").unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(
        store.get_version(&versions[0].id).unwrap().page.content,
        original.content
    );
    // Suivie désormais : le même import ne change plus rien.
    assert!(store.import_fingerprint("document").unwrap().is_some());
    let again = run(Reimport::Update);
    assert_eq!((again.updated.len(), again.unchanged, again.kept.len()), (0, 1, 0));
}

// --- Liens d'avant le lot R1.3 (ADR 0021 §5) -----------------------------------------------
//
// `fixtures/avant-r1.3.db` : base réelle écrite par le cœur du commit `4ba44a7` (schéma 22) avec
// `fixtures/generer_avant_r1_3.rs`. Sa table `links` ne connaît que des pages : une base y cite ce
// que citent ses lignes, sans dire lesquelles.

const BEFORE_ROW_LINKS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/avant-r1.3.db");
/// `user_version` des bases écrites juste avant le lot R1.3.
const BEFORE_ROW_LINKS_SCHEMA: i64 = 22;

type LinkRow = (String, String, String);

/// Table `links` telle qu'elle est dans le fichier, lue sans passer par le cœur.
fn raw_links(path: &Path) -> Vec<LinkRow> {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn
        .prepare("SELECT source, target, kind FROM links ORDER BY source, target, kind")
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn raw_row_links(path: &Path) -> Vec<(String, String, String, String, String)> {
    let conn = Connection::open(path).unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT source, source_row, target, target_row, kind FROM row_links
             ORDER BY source, source_row, target, target_row, kind",
        )
        .unwrap();
    stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn link(source: &str, target: &str, kind: &str) -> LinkRow {
    (source.into(), target.into(), kind.into())
}

#[test]
fn links_written_before_rows_could_be_cited_are_kept_and_read() {
    use inkoi_core::links::Backlink;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(BEFORE_ROW_LINKS, &path).unwrap();
    let version: i64 = Connection::open(&path)
        .unwrap()
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap();
    assert_eq!(version, BEFORE_ROW_LINKS_SCHEMA);
    let before = raw_links(&path);
    // Ce que le cœur d'avant avait écrit. À noter : « Courses » est reliée à « Auteurs » comme
    // « Lectures », mais sa relation n'y est pas ; écrire le contenu d'une de ses lignes l'avait
    // effacée (`set_row_content` d'avant le lot).
    assert_eq!(
        before,
        [
            link("courses", "annexe", "pageMention"),
            link("journal", "annexe", "pageLink"),
            link("journal", "annexe", "pageMention"),
            link("journal", "carnet", "blockRef"),
            link("journal", "carnet", "pageMention"),
            link("journal", "github:exemple/depot#12", "issue"),
            link("lectures", "annexe", "pageLink"),
            link("lectures", "auteurs", "relation"),
            link("lectures", "carnet", "pageMention"),
            link("lectures", "github:exemple/depot#7", "roadmap-item"),
            link("projet", "carnet", "projectLink"),
        ]
    );

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);

    // Sauvegardée d'abord, telle quelle.
    let backups = dir.path().join("backups");
    let saved: Vec<_> = std::fs::read_dir(&backups)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    assert_eq!(saved.len(), 1);
    assert_eq!(raw_links(&saved[0]), before);

    // Aucun lien perdu ni changé. Un seul de plus : la relation de « Courses », retrouvée en
    // relisant la base pour nommer ses lignes.
    let after = raw_links(&path);
    for kept in &before {
        assert!(after.contains(kept), "lien perdu : {kept:?}");
    }
    let added: Vec<_> = after.iter().filter(|l| !before.contains(l)).cloned().collect();
    assert_eq!(added, [link("courses", "auteurs", "relation")]);

    // Les rétroliens d'une page se relisent comme avant, dans l'ordre de l'arborescence.
    assert_eq!(store.backlinks("carnet").unwrap(), ["journal", "lectures", "projet"]);
    assert_eq!(store.backlinks("annexe").unwrap(), ["journal", "lectures", "courses"]);
    assert_eq!(store.backlinks("auteurs").unwrap(), ["lectures", "courses"]);
    assert_eq!(store.backlinks("github:exemple/depot#7").unwrap(), ["lectures"]);

    // Et les lignes qui portent ces liens sont maintenant nommées.
    let row = |source: &str, row: &str, target: &str, kind: &str| {
        (
            source.to_owned(),
            row.to_owned(),
            target.to_owned(),
            String::new(),
            kind.to_owned(),
        )
    };
    assert_eq!(
        raw_row_links(&path),
        [
            row("courses", "c1", "annexe", "pageMention"),
            row("lectures", "r1", "carnet", "pageMention"),
            row("lectures", "r2", "annexe", "pageLink"),
            row("lectures", "r2", "carnet", "pageMention"),
            row("lectures", "r2", "github:exemple/depot#7", "roadmap-item"),
        ]
    );
    let from = |page: &str, row: Option<&str>| Backlink {
        page_id: page.into(),
        row_id: row.map(Into::into),
    };
    assert_eq!(
        store.backlinks_of("carnet", None).unwrap(),
        [
            from("journal", None),
            from("lectures", Some("r1")),
            from("lectures", Some("r2")),
            from("projet", None),
        ]
    );
    assert_eq!(
        store.backlinks_of("annexe", None).unwrap(),
        [
            from("journal", None),
            from("lectures", Some("r2")),
            from("courses", Some("c1"))
        ]
    );
    // Une relation reste au nom de la base.
    assert_eq!(
        store.backlinks_of("auteurs", None).unwrap(),
        [from("lectures", None), from("courses", None)]
    );
    // Aucune ligne n'était citée avant le lot.
    assert!(store.backlinks_of("lectures", Some("r1")).unwrap().is_empty());

    // Rouverte : rien ne change, aucune nouvelle sauvegarde, le rattrapage ne repasse pas.
    drop(store);
    let (links, rows) = (raw_links(&path), raw_row_links(&path));
    let store = SqliteStore::open(&path).unwrap();
    assert!(store.get_setting("core.rowLinks").unwrap().is_none());
    drop(store);
    assert_eq!((raw_links(&path), raw_row_links(&path)), (links, rows));
    assert_eq!(std::fs::read_dir(&backups).unwrap().count(), 1);
}

/// Après la migration, la base d'avant le lot s'écrit comme une autre : une ligne citée, une
/// fiche modifiée, sans que les liens des autres lignes bougent.
#[test]
fn a_database_from_before_row_links_stays_writable() {
    use inkoi_core::links::Backlink;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(BEFORE_ROW_LINKS, &path).unwrap();
    let store = SqliteStore::open(&path).unwrap();
    let cites_row = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
        { "type": "pageMention", "attrs": { "pageId": "lectures", "rowId": "r3", "title": "Chéri" } }
    ] }] });
    store.set_row_content("courses", "c2", Some(cites_row)).unwrap();
    assert_eq!(
        store.backlinks_of("lectures", Some("r3")).unwrap(),
        [Backlink {
            page_id: "courses".into(),
            row_id: Some("c2".into())
        }]
    );
    // La ligne voisine cite toujours l'annexe, et la relation retrouvée est toujours là.
    assert_eq!(store.backlinks("annexe").unwrap(), ["journal", "lectures", "courses"]);
    assert_eq!(store.backlinks("auteurs").unwrap(), ["lectures", "courses"]);
}

// --- Relecture de la PR 508 : ce que le rattrapage de la migration n° 23 laissait ------------

/// Ajoute au fichier, sans passer par le cœur, un document `id` reçu par synchronisation sur un
/// appareil d'avant le lot, avec son contenu et le lien que le cœur d'avant en a tiré (la base,
/// sans la ligne). Les autres colonnes sont celles du « Journal de bord ».
fn insert_received_document(path: &Path, id: &str, content: &Value, base: &str) {
    let conn = Connection::open(path).unwrap();
    let columns: Vec<String> = {
        let mut stmt = conn.prepare("PRAGMA table_info(pages)").unwrap();
        stmt.query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    let select: Vec<String> = columns
        .iter()
        .map(|c| match c.as_str() {
            "id" => "?1".to_owned(),
            "title" => "'Reçu'".to_owned(),
            "content" => "?2".to_owned(),
            other => other.to_owned(),
        })
        .collect();
    conn.execute(
        &format!(
            "INSERT INTO pages ({}) SELECT {} FROM pages WHERE id = 'journal'",
            columns.join(", "),
            select.join(", ")
        ),
        rusqlite::params![id, content.to_string()],
    )
    .unwrap();
    conn.execute(
        "INSERT INTO links (source, target, kind) VALUES (?1, ?2, 'pageMention')",
        [id, base],
    )
    .unwrap();
}

fn received_row_mention() -> Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
        { "type": "pageMention", "attrs": { "pageId": "lectures", "rowId": "r1", "title": "Sido" } }
    ] }] })
}

/// « Courses » telle qu'un appareil d'avant le lot l'a laissée : le contenu de ses lignes ne cite
/// plus rien, et sa relation vers « Auteurs » a été effacée de `links` par `set_row_content`.
fn erase_courses_relation(path: &Path) {
    let conn = Connection::open(path).unwrap();
    let text = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
        { "type": "text", "text": "du texte seulement" }
    ] }] });
    let changed = conn
        .execute(
            "UPDATE db_rows SET content = ?1 WHERE page_id = 'courses' AND content IS NOT NULL",
            [text.to_string()],
        )
        .unwrap();
    assert!(changed > 0);
    conn.execute("DELETE FROM links WHERE source = 'courses'", []).unwrap();
}

/// Point 3 : un document qui cite une ligne, reçu avant la mise à jour, figurait dans les
/// rétroliens de la base. Il est relu une fois, et passe dans ceux de la ligne.
#[test]
fn a_document_citing_a_row_received_before_the_update_is_reindexed() {
    use inkoi_core::links::Backlink;

    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(BEFORE_ROW_LINKS, &path).unwrap();
    insert_received_document(&path, "recu", &received_row_mention(), "lectures");

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(
        store.backlinks_of("lectures", Some("r1")).unwrap(),
        [Backlink {
            page_id: "recu".into(),
            row_id: None
        }]
    );
    assert!(!store.backlinks("lectures").unwrap().contains(&"recu".to_owned()));
    // Son contenu n'a pas été réécrit.
    assert_eq!(store.get_page("recu").unwrap().content, received_row_mention());
}

/// Point 5 : la relation effacée par l'ancien `set_row_content` revient, même dans une base dont
/// aucune ligne ne cite rien.
#[test]
fn a_relation_erased_before_the_update_comes_back() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(BEFORE_ROW_LINKS, &path).unwrap();
    erase_courses_relation(&path);

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.backlinks("auteurs").unwrap(), ["lectures", "courses"]);
}

// --- Tâches du contenu des lignes (ADR 0021 §5, lot R1.4) -----------------------------------

/// Une fiche écrite avant le lot porte une case à cocher datée : le cœur d'avant n'en tirait pas
/// de tâche. Au premier lancement, la base est relue une fois : la tâche apparaît, avec sa ligne,
/// et les tâches qui existaient déjà ne changent pas.
#[test]
fn a_row_content_written_before_row_tasks_gets_its_task() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(BEFORE_ROW_LINKS, &path).unwrap();
    let raw_tasks = |path: &Path| -> Vec<(String, String, String, String)> {
        let conn = Connection::open(path).unwrap();
        let mut stmt = conn
            .prepare("SELECT page_id, row_id, property_id, date FROM tasks ORDER BY page_id, row_id, property_id")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap()
    };
    {
        let conn = Connection::open(&path).unwrap();
        let sheet = json!({ "type": "doc", "content": [{ "type": "taskList", "content": [{
            "type": "taskItem",
            "attrs": { "id": "case-1", "due": "2026-12-08", "checked": false },
            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Acheter des graines" }] }],
        }] }] });
        let changed = conn
            .execute(
                "UPDATE db_rows SET content = ?1 WHERE page_id = 'courses' AND json_extract(data, '$.id') = 'c1'",
                [sheet.to_string()],
            )
            .unwrap();
        assert_eq!(changed, 1);
    }
    let before = raw_tasks(&path);
    assert!(!before.iter().any(|t| t.1 == "case-1"));

    let store = SqliteStore::open(&path).unwrap();
    let after = raw_tasks(&path);
    for kept in &before {
        assert!(after.contains(kept), "tâche perdue : {kept:?}");
    }
    let task = store
        .list_tasks()
        .unwrap()
        .into_iter()
        .find(|t| t.row_id == "case-1")
        .expect("la tâche de la fiche");
    assert_eq!(
        (
            task.page_id.as_str(),
            task.source_row.as_deref(),
            task.title.as_str(),
            task.date.as_str()
        ),
        ("courses", Some("c1"), "Acheter des graines", "2026-12-08")
    );
    assert_eq!(after.len(), before.len() + 1);
}
