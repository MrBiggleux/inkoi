//! Générateur de `avant-r1.3.db`, la base de référence du test de migration des liens (lot R1.3,
//! ADR 0021 §5).
//!
//! Ce fichier n'est compilé par aucune cible du dépôt actuel : il s'exécute avec le cœur d'avant
//! le lot (commit `7dfb292`, schéma 22), pour que la base et sa table `links` soient bien celles
//! qu'écrit cette version :
//!
//! ```bash
//! git worktree add /tmp/inkoi-avant-r1.3 7dfb292
//! mkdir -p /tmp/inkoi-avant-r1.3/crates/inkoi-core/examples
//! cp crates/inkoi-core/tests/fixtures/generer_avant_r1_3.rs \
//!    /tmp/inkoi-avant-r1.3/crates/inkoi-core/examples/generer_avant_r1_3.rs
//! (cd /tmp/inkoi-avant-r1.3 && cargo run -p inkoi-core --example generer_avant_r1_3 -- "$OLDPWD/crates/inkoi-core/tests/fixtures/avant-r1.3.db")
//! ```
//!
//! Identifiants et dates fixes : ce sont eux que `tests/migrations.rs` compare. Données fictives.
//!
//! Ce que la base contient, du point de vue des liens :
//! - un document qui cite deux pages de toutes les façons connues (mention, bloc « page »,
//!   citation de bloc, mention dans une note de bas de page) et une issue GitHub ;
//! - une base « Lectures », reliée à la base « Auteurs » par une propriété Relation, dont deux
//!   lignes citent des pages dans leur contenu ; elle est écrite d'un bloc, comme par un import ;
//! - une base « Courses », reliée elle aussi à « Auteurs », dont le contenu d'une ligne est écrit
//!   ensuite par `set_row_content`, comme le fait l'interface ;
//! - un projet qui rattache une page.

use chrono::{DateTime, TimeZone, Utc};
use inkoi_core::model::{Page, PageKind};
use inkoi_core::SqliteStore;
use serde_json::{json, Value};

fn date(day: u32, hour: u32) -> DateTime<Utc> {
    Utc.with_ymd_and_hms(2026, 11, day, hour, 0, 0).unwrap()
}

fn page(id: &str, title: &str, kind: PageKind, position: f64, content: Value) -> Page {
    Page {
        id: id.into(),
        parent_id: None,
        title: title.into(),
        icon: None,
        cover: None,
        kind,
        content,
        schema: 1,
        position,
        created_at: date(1, 9),
        updated_at: date(20, 18),
    }
}

fn mention(id: &str, title: &str) -> Value {
    json!({ "type": "pageMention", "attrs": { "pageId": id, "title": title } })
}

fn text(value: &str) -> Value {
    json!({ "type": "text", "text": value })
}

fn paragraph(nodes: Vec<Value>) -> Value {
    json!({ "type": "paragraph", "content": nodes })
}

fn row(id: &str, title: &str, content: Option<Value>) -> Value {
    let mut row = json!({
        "id": id,
        "cells": { "titre": title },
        "createdAt": "2026-11-01T09:00:00.000Z",
        "updatedAt": "2026-11-20T18:00:00.000Z"
    });
    if let Some(content) = content {
        row["content"] = content;
    }
    row
}

fn base(rows: Vec<Value>) -> Value {
    json!({
        "properties": [
            { "id": "titre", "name": "Nom", "type": "title" },
            { "id": "auteur", "name": "Auteur", "type": "relation", "relation": { "databaseId": "auteurs" } }
        ],
        "rows": rows,
        "views": [{ "id": "vue", "name": "Tableau", "type": "table" }],
        "activeViewId": "vue"
    })
}

fn main() {
    let path = std::env::args().nth(1).expect("chemin de la base à écrire");
    let _ = std::fs::remove_file(&path);
    let store = SqliteStore::open(&path).unwrap();

    // Les pages citées.
    let carnet = json!({ "type": "doc", "content": [
        { "type": "paragraph", "attrs": { "blockId": "bloc-1" }, "content": [text("Un passage à citer.")] }
    ] });
    store
        .import_page(&page("carnet", "Carnet", PageKind::Document, 1.0, carnet))
        .unwrap();
    store
        .import_page(&page(
            "annexe",
            "Annexe",
            PageKind::Document,
            2.0,
            json!({ "type": "doc", "content": [paragraph(vec![text("Sources.")])] }),
        ))
        .unwrap();

    // Un document qui cite de toutes les façons connues.
    let journal = json!({ "type": "doc", "content": [
        paragraph(vec![text("Voir "), mention("carnet", "Carnet"), text(" et sa note"),
            json!({ "type": "footnote", "attrs": { "content": [text("Source : "), mention("annexe", "Annexe")] } })]),
        { "type": "pageLink", "attrs": { "pageId": "annexe", "title": "Annexe", "display": "link" } },
        { "type": "blockRef", "attrs": { "pageId": "carnet", "blockId": "bloc-1", "mode": "quote" } },
        { "type": "githubIssue", "attrs": { "reference": "Exemple/Depot#12" } }
    ] });
    store
        .import_page(&page("journal", "Journal de bord", PageKind::Document, 3.0, journal))
        .unwrap();

    // Bases : « Auteurs », puis deux bases qui lui sont reliées et dont des lignes citent des pages.
    let auteurs = json!({
        "properties": [{ "id": "titre", "name": "Nom", "type": "title" }],
        "rows": [row("a1", "Colette", None)],
        "views": [{ "id": "vue", "name": "Tableau", "type": "table" }],
        "activeViewId": "vue"
    });
    store
        .import_page(&page("auteurs", "Auteurs", PageKind::Database, 4.0, auteurs))
        .unwrap();
    let lectures = base(vec![
        row(
            "r1",
            "Sido",
            Some(json!({ "type": "doc", "content": [paragraph(vec![text("Noté dans "), mention("carnet", "Carnet")])] })),
        ),
        row(
            "r2",
            "La Vagabonde",
            Some(json!({ "type": "doc", "content": [
                paragraph(vec![mention("carnet", "Carnet")]),
                { "type": "pageLink", "attrs": { "pageId": "annexe", "title": "Annexe", "display": "link" } },
                { "type": "githubIssue", "attrs": { "reference": "exemple/depot#7" } }
            ] })),
        ),
        row("r3", "Chéri", None),
    ]);
    store
        .import_page(&page("lectures", "Lectures", PageKind::Database, 5.0, lectures))
        .unwrap();
    store
        .import_page(&page(
            "courses",
            "Courses",
            PageKind::Database,
            6.0,
            base(vec![row("c1", "Marché", None), row("c2", "Épicerie", None)]),
        ))
        .unwrap();
    // Comme l'interface : le contenu d'une fiche écrit seul, après coup.
    store
        .set_row_content(
            "courses",
            "c1",
            Some(json!({ "type": "doc", "content": [paragraph(vec![text("Liste dans "), mention("annexe", "Annexe")])] })),
        )
        .unwrap();

    // Un projet qui rattache une page.
    store
        .import_page(&page(
            "projet",
            "Projet",
            PageKind::Project,
            7.0,
            json!({ "links": [{ "pageId": "carnet" }] }),
        ))
        .unwrap();
}
