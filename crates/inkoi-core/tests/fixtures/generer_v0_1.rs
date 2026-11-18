//! Générateur de `v0.1.db`, la base de référence des tests de migration (issue 79).
//!
//! Ce fichier n'est compilé par aucune cible du dépôt actuel : il s'exécute avec le cœur de la
//! v0.1 (commit `77c91f0`), pour que la base soit bien celle qu'écrit cette version :
//!
//! ```bash
//! git worktree add /tmp/notylus-v0.1 77c91f0
//! mkdir -p /tmp/notylus-v0.1/crates/notylus-core/examples
//! cp crates/inkoi-core/tests/fixtures/generer_v0_1.rs \
//!    /tmp/notylus-v0.1/crates/notylus-core/examples/generer_v0_1.rs
//! (cd /tmp/notylus-v0.1 && cargo run -p notylus-core --example generer_v0_1 -- "$OLDPWD/crates/inkoi-core/tests/fixtures/v0.1.db")
//! ```
//!
//! Les identifiants et les dates sont fixes : ce sont eux que `tests/migrations.rs` compare.
//! Les contenus suivent les types TypeScript de la v0.1 (ProseMirror, `NotebookContent`,
//! `DatabaseContent`, `SheetContent`), opaques pour le cœur.

use chrono::{DateTime, TimeZone, Utc};
use notylus_core::model::{Page, PageKind, SyncRow};
use notylus_core::SqliteStore;
use serde_json::json;

fn date(day: u32, hour: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 10, day, hour, 0, 0).unwrap()
}

fn page(id: &str, parent: Option<&str>, title: &str, icon: Option<&str>, kind: PageKind, position: f64) -> Page {
    Page {
        id: id.into(),
        parent_id: parent.map(Into::into),
        title: title.into(),
        icon: icon.map(Into::into),
        cover: None,
        kind,
        content: serde_json::Value::Null,
        schema: 1,
        position,
        created_at: date(1, 9),
        updated_at: date(20, 18),
    }
}

fn main() {
    let path = std::env::args().nth(1).expect("chemin de la base à écrire");
    let _ = std::fs::remove_file(&path);
    let store = SqliteStore::open(&path).unwrap();

    // Dossier racine, avec un enfant de chaque type.
    store
        .import_page(&page("dossier", None, "Travail", Some("🗂️"), PageKind::Folder, 1.0))
        .unwrap();

    let mut document = page(
        "document",
        Some("dossier"),
        "Compte rendu",
        Some("📝"),
        PageKind::Document,
        1.0,
    );
    document.cover = Some(json!({ "type": "gradient", "value": "aurore", "y": 40 }));
    document.content = json!({
        "type": "doc",
        "content": [
            { "type": "heading", "attrs": { "level": 1 }, "content": [{ "type": "text", "text": "Réunion du 20 octobre" }] },
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Décisions " },
                { "type": "text", "marks": [{ "type": "bold" }], "text": "importantes" },
                { "type": "text", "text": " : accents é è à ç, émoji 🚀, guillemets « »." }
            ]},
            { "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": true }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Envoyer le budget" }] }] },
                { "type": "taskItem", "attrs": { "checked": false }, "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Relancer l'équipe" }] }] }
            ]},
            { "type": "image", "attrs": { "src": "data:image/png;base64,iVBORw0KGgo=", "alt": "Schéma", "caption": "Le schéma", "width": 60 } },
            { "type": "attachment", "attrs": { "id": "piece-jointe-1.pdf", "name": "Contrat.pdf", "mime": "application/pdf", "size": 48213 } }
        ]
    });
    store.import_page(&document).unwrap();

    let mut carnet = page(
        "carnet",
        Some("dossier"),
        "Croquis",
        Some("✍️"),
        PageKind::Notebook,
        2.0,
    );
    carnet.cover = Some(json!({ "type": "color", "value": "teal" }));
    carnet.content = json!({
        "paper": "grid",
        "paperColor": "cream",
        "strokes": [
            { "id": "trait-1", "tool": "pen", "color": "black", "size": 2.5,
              "points": [{ "x": 10.0, "y": 20.0, "p": 0.4 }, { "x": 30.5, "y": 42.25, "p": 0.8 }, { "x": 55.0, "y": 60.0, "p": 0.5 }] },
            { "id": "trait-2", "tool": "highlighter", "color": "yellow", "size": 14.0,
              "points": [{ "x": 100.0, "y": 200.0, "p": 1.0 }, { "x": 300.0, "y": 200.0, "p": 1.0 }] }
        ]
    });
    store.import_page(&carnet).unwrap();

    let mut base = page("base", Some("dossier"), "Tâches", Some("✅"), PageKind::Database, 3.0);
    base.content = json!({
        "properties": [
            { "id": "titre", "name": "Nom", "type": "title" },
            { "id": "statut", "name": "Statut", "type": "select", "options": [
                { "id": "a-faire", "name": "À faire", "color": "gray" },
                { "id": "fait", "name": "Fait", "color": "green", "done": true }
            ]},
            { "id": "echeance", "name": "Échéance", "type": "date", "withTime": true, "reminder": "15" },
            { "id": "montant", "name": "Montant", "type": "number", "numberFormat": "currency" },
            { "id": "double", "name": "Double", "type": "formula", "formula": "prop(\"Montant\") * 2" }
        ],
        "rows": [
            { "id": "ligne-1", "cells": { "titre": "Budget", "statut": "fait", "echeance": "2026-10-22T09:30", "montant": 1250.5 },
              "notes": "Validé", "createdAt": "2026-10-01T09:00:00.000Z", "updatedAt": "2026-10-20T18:00:00.000Z" },
            { "id": "ligne-2", "cells": { "titre": "Équipe", "statut": "a-faire", "echeance": null, "montant": 0 },
              "createdAt": "2026-10-02T09:00:00.000Z", "updatedAt": "2026-10-02T09:00:00.000Z" }
        ],
        "views": [
            { "id": "vue-table", "name": "Tableau", "type": "table", "sorts": [{ "propertyId": "echeance", "direction": "asc" }],
              "aggregates": { "montant": "sum" } },
            { "id": "vue-kanban", "name": "Kanban", "type": "board", "groupBy": "statut" },
            { "id": "vue-calendrier", "name": "Calendrier", "type": "calendar", "dateProperty": "echeance",
              "filters": [{ "id": "filtre-1", "propertyId": "statut", "operator": "notEquals", "value": "fait" }] }
        ],
        "activeViewId": "vue-kanban"
    });
    store.import_page(&base).unwrap();

    let mut tableur = page("tableur", Some("dossier"), "Budget", None, PageKind::Spreadsheet, 4.0);
    tableur.content = json!({
        "cells": {
            "A1": { "v": "Poste", "bold": true },
            "B1": { "v": "Montant", "bold": true, "align": "right" },
            "A2": { "v": "Loyer" },
            "B2": { "v": "850", "format": "currency" },
            "A3": { "v": "Courses" },
            "B3": { "v": "320,40", "format": "currency" },
            "B4": { "v": "=SOMME(B2:B3)", "format": "currency", "italic": true }
        },
        "rows": 50,
        "cols": 12,
        "colWidths": { "0": 180 },
        "charts": [{ "id": "graphique-1", "type": "pie", "title": "Répartition", "range": "A1:B3" }]
    });
    store.import_page(&tableur).unwrap();

    // Page vierge à la racine (contenu `null`), sous-page de document, position décimale.
    let mut vierge = page("vierge", None, "", None, PageKind::Document, 2.5);
    vierge.cover = Some(json!({ "type": "image", "value": "https://exemple.org/couverture.jpg", "y": 25 }));
    store.import_page(&vierge).unwrap();
    store
        .import_page(&page(
            "sous-page",
            Some("document"),
            "Annexe",
            Some("📎"),
            PageKind::Document,
            1.0,
        ))
        .unwrap();

    // Réglages tels que la v0.1 les écrit.
    store.set_setting("ui.theme", &json!("dark")).unwrap();
    store.set_setting("ui.followSystem", &json!(false)).unwrap();
    store.set_setting("ui.lastPage", &json!("document")).unwrap();
    store
        .set_setting("reminders.fired", &json!(["base:ligne-1:echeance"]))
        .unwrap();
    store.set_setting("ai.provider", &json!({ "kind": "none" })).unwrap();
    store
        .set_setting(
            "templates.user",
            &json!([{ "id": "modele-1", "name": "Mon modèle", "kind": "document",
        "createdAt": "2026-10-10T10:00:00.000Z" }]),
        )
        .unwrap();
    store.set_setting("connectors.enabled", &json!(["notion"])).unwrap();
    store
        .set_setting(
            "sync.config",
            &json!({ "folder": "/Users/exemple/Nuage/Notylus", "deviceId": "appareil-1" }),
        )
        .unwrap();
    store
        .set_setting("sync.lastSync", &json!("2026-10-20T18:05:00Z"))
        .unwrap();

    // État de synchronisation : une page suivie, une supprimée, des fichiers distants lus.
    store
        .put_sync_row(&SyncRow {
            page_id: "document".into(),
            vv: r#"{"appareil-1":3,"appareil-2":1}"#.into(),
            hash: "b3f1c0de".into(),
            updated_at: "2026-10-20T18:00:00+00:00".into(),
            deleted: false,
        })
        .unwrap();
    store
        .put_sync_row(&SyncRow {
            page_id: "page-supprimee".into(),
            vv: r#"{"appareil-2":2}"#.into(),
            hash: "".into(),
            updated_at: "2026-10-19T08:00:00+00:00".into(),
            deleted: true,
        })
        .unwrap();
    store
        .put_sync_file_stamp("pages/document.enc", "2026-10-20T18:05:00Z|4096")
        .unwrap();
    store
        .put_sync_file_stamp("pages/carnet.enc", "2026-10-20T17:00:00Z|2048")
        .unwrap();

    println!("{path} : écrite par la v0.1");
}
