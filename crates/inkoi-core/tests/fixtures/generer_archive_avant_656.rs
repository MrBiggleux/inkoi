//! Générateur de `archive-avant-656.zip`, l'archive « toutes mes données » de référence d'avant
//! #656 (l'archive emporte les états Yjs des tableaux blancs).
//!
//! Ce fichier n'est compilé par aucune cible du dépôt actuel : il s'exécute avec le cœur d'avant
//! ce lot (commit `9011f20`, version 0.2.0-beta.15), pour que l'archive soit bien celle qu'écrit
//! une version publiée :
//!
//! ```bash
//! git worktree add /tmp/inkoi-avant-656 9011f20
//! (cd /tmp/inkoi-avant-656 && git submodule update --init)
//! cp crates/inkoi-core/tests/fixtures/generer_archive_avant_656.rs \
//!    /tmp/inkoi-avant-656/crates/inkoi-core/examples/generer_archive_avant_656.rs
//! (cd /tmp/inkoi-avant-656 && cargo run -p inkoi-core --example generer_archive_avant_656 -- \
//!    "$OLDPWD/crates/inkoi-core/tests/fixtures/archive-avant-656.zip")
//! ```
//!
//! Elle porte un dossier, un document, un carnet et un tableau blanc **créé sur l'appareil qui
//! exporte** (donc tenu en Yjs, avec une mise à jour encore en attente) : le code d'avant n'en
//! exporte que la page, sans aucun état. `archive.rs` (essai `an_archive_made_before_this_lot…`)
//! l'importe et vérifie que rien n'a changé pour elle. Ne jamais la régénérer avec une version
//! plus récente : elle représente les archives des versions publiées.

use inkoi_core::whiteboard::WhiteboardWrite;
use inkoi_core::{archive, NewPage, PageKind, PagePatch, SqliteStore};
use serde_json::{json, Value};

fn create(store: &SqliteStore, parent: Option<&str>, title: &str, kind: PageKind, content: Option<Value>) -> String {
    let id = store
        .create_page(NewPage {
            parent_id: parent.map(str::to_owned),
            title: title.into(),
            icon: None,
            kind,
        })
        .unwrap()
        .id;
    if let Some(content) = content {
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )
            .unwrap();
    }
    id
}

fn stroke(id: &str, x: f64, y: f64) -> Value {
    json!({ "id": id, "type": "stroke", "tool": "pen", "color": "currentColor", "size": 4,
            "points": [{ "x": x, "y": y, "p": 0.5 }, { "x": x + 10.0, "y": y + 10.0, "p": 0.6 }] })
}

fn main() {
    let path = std::env::args().nth(1).expect("chemin de l'archive à écrire");
    let store = SqliteStore::open_in_memory().unwrap();
    let folder = create(&store, None, "Atelier", PageKind::Folder, None);
    create(
        &store,
        Some(&folder),
        "Compte rendu",
        PageKind::Document,
        Some(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Ordre du jour" }] }
        ] })),
    );
    create(
        &store,
        Some(&folder),
        "Croquis",
        PageKind::Notebook,
        Some(json!({ "schema": 2, "pages": [{ "id": "p1", "paper": "grid", "strokes": [
            { "tool": "pen", "color": "currentColor", "size": 3, "points": [{ "x": 10, "y": 10, "p": 0.5 }] }
        ] }] })),
    );
    // Le tableau : un cadre, un connecteur, deux post-its dans deux régions, un tracé dans
    // chacune ; puis un tracé écrit comme le fera la vue (une mise à jour en attente).
    let board = create(
        &store,
        Some(&folder),
        "Tableau d'avant",
        PageKind::Whiteboard,
        Some(json!({ "schema": 1, "background": "dots", "items": [
            { "id": "c1", "type": "frame", "z": "a0", "x": -40, "y": -40, "width": 1600, "height": 900,
              "title": "Atelier du lundi", "hue": null },
            { "id": "k1", "type": "connector", "z": "a1",
              "from": { "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } },
              "to": { "item": "n2", "point": { "x": 5000, "y": -2900 } },
              "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": "mène à" },
            { "id": "n1", "type": "note", "z": "a2", "x": 0, "y": 0, "width": 200, "height": 200, "rotate": 0,
              "hue": "yellow", "text": "Idée lumineuse", "fontSize": 20, "bold": false },
            { "id": "n2", "type": "note", "z": "a3", "x": 5000, "y": -3000, "width": 200, "height": 200,
              "rotate": 0, "hue": "blue", "text": "Plus loin", "fontSize": 20, "bold": false },
            stroke_z("s1", 120.0, 80.0, "a4"),
            stroke_z("s2", 5100.0, -2900.0, "a5"),
        ] })),
    );
    store
        .whiteboard_write(
            &board,
            WhiteboardWrite {
                items: vec![stroke("s3", 150.0, 150.0)],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    let files = std::env::temp_dir().join("inkoi-archive-avant-656-sans-pieces-jointes");
    let file = std::fs::File::create(&path).unwrap();
    let manifest = archive::export(
        &store,
        &[("ui.theme".into(), json!({ "palette": "koi" }))],
        &files,
        "Inkoi 0.2.0-beta.15",
        std::io::BufWriter::new(file),
    )
    .unwrap();
    println!("{path} : {} pages, format {}", manifest.pages, manifest.version);
}

fn stroke_z(id: &str, x: f64, y: f64, z: &str) -> Value {
    let mut item = stroke(id, x, y);
    item["z"] = json!(z);
    item
}
