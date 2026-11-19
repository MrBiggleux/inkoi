//! Générateur du coffre de synchronisation au format 1 (`coffre-v1/`), gardé pour mémoire : il a été
//! exécuté avec le code d'avant les documents en Yjs (commit `0d985d8`, #269) et n'est pas compilé
//! ici. Il sert au test de migration vers le format 2 (#102, `tests/migration_v2.rs`).
//!
//! ```text
//! git worktree add /tmp/v1 0d985d8
//! cp crates/inkoi-sync/tests/fixtures/generer_coffre_v1.rs /tmp/v1/crates/inkoi-sync/examples/
//! cd /tmp/v1 && cargo run -p inkoi-sync --example generer_coffre_v1 -- <dossier de sortie>
//! ```
//!
//! Deux appareils, A et B, synchronisés par le coffre : documents (titres, marques, mentions,
//! tâches datées, décorations), carnet, base, tableur, dossier, métadonnées, pièce jointe, un
//! conflit (copie « (version en conflit) ») et une suppression. Sortie : `coffre/`, `a.db`, `b.db`,
//! `attachments-a/`, `attachments-b/`.

use std::path::Path;
use std::sync::Mutex;

use inkoi_core::{NewPage, PageKind, PageMetaPatch, PagePatch, SqliteStore};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, Vault};
use serde_json::{json, Value};

const PASSPHRASE: &str = "coffre de test v1";
const A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1";
const B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2";

struct Device<'a> {
    id: &'static str,
    store: Mutex<SqliteStore>,
    vault: Vault,
    root: &'a Path,
    attachments: std::path::PathBuf,
}

impl Device<'_> {
    fn sync(&self) {
        let report = sync(
            &self.store,
            &SyncOptions {
                root: self.root,
                vault: &self.vault,
                device: self.id,
                device_name: if self.id == A { "Bureau" } else { "Portable" },
                attachments: Some(&self.attachments),
            },
        )
        .expect("synchronisation");
        println!("{} : {report:?}", self.id);
    }

    fn create(&self, title: &str, parent: Option<&str>, kind: PageKind, content: Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
                title: title.into(),
                icon: Some("📄".into()),
                kind,
            })
            .unwrap();
        if !content.is_null() {
            store
                .update_page(
                    &page.id,
                    PagePatch {
                        content: Some(content),
                        ..Default::default()
                    },
                )
                .unwrap();
        }
        tick();
        page.id
    }

    fn edit(&self, id: &str, content: Value) {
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
        tick();
    }
}

fn tick() {
    std::thread::sleep(std::time::Duration::from_millis(20));
}

fn text(t: &str) -> Value {
    json!({ "type": "text", "text": t })
}

fn doc(blocks: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": blocks })
}

fn p(content: Vec<Value>) -> Value {
    json!({ "type": "paragraph", "attrs": { "background": null }, "content": content })
}

fn main() {
    let out = std::path::PathBuf::from(std::env::args().nth(1).expect("dossier de sortie"));
    std::fs::create_dir_all(&out).unwrap();
    let root = out.join("coffre");
    let vault = create_vault(&root, PASSPHRASE, true).unwrap();
    let key = vault.master_key();
    let header = read_header(&root).unwrap().unwrap();
    let device = |id: &'static str, db: &str, files: &str| {
        let attachments = out.join(files);
        std::fs::create_dir_all(&attachments).unwrap();
        Device {
            id,
            store: Mutex::new(SqliteStore::open(out.join(db)).unwrap()),
            vault: Vault::from_key(&header, &key).unwrap(),
            root: &root,
            attachments,
        }
    };
    let a = device(A, "a.db", "attachments-a");
    let b = device(B, "b.db", "attachments-b");

    // A : une arborescence variée.
    let folder = a.create("Projets", None, PageKind::Folder, Value::Null);
    let notes = a.create(
        "Réunion du 12 novembre",
        Some(&folder),
        PageKind::Document,
        json!({
            "type": "doc",
            "attrs": { "decorations": [{ "id": "deco-1", "motif": "feuille", "x": 0.25, "y": 0.4, "scale": 1 }] },
            "content": [
                { "type": "heading", "attrs": { "background": null, "level": 2 }, "content": [text("Ordre du jour")] },
                p(vec![
                    text("Budget "),
                    json!({ "type": "text", "text": "validé", "marks": [{ "type": "bold" }] }),
                    text(", voir "),
                    json!({ "type": "text", "text": "le site", "marks": [{ "type": "link", "attrs": { "href": "https://exemple.fr", "target": null, "rel": "noopener noreferrer", "class": null, "title": null } }] }),
                ]),
                { "type": "taskList", "attrs": { "background": null }, "content": [
                    { "type": "taskItem", "attrs": { "checked": false }, "content": [p(vec![
                        text("Envoyer le compte rendu "),
                        json!({ "type": "dateMention", "attrs": { "id": "d1", "date": "2026-11-20", "time": "09:00", "reminder": "15", "done": false } })
                    ])] },
                    { "type": "taskItem", "attrs": { "checked": true }, "content": [p(vec![text("Réserver la salle")])] }
                ]}
            ]
        }),
    );
    let ideas = a.create(
        "Idées",
        None,
        PageKind::Document,
        doc(vec![p(vec![text("Première idée")]), p(vec![text("Deuxième idée")])]),
    );
    a.create(
        "Croquis",
        Some(&folder),
        PageKind::Notebook,
        json!({ "paper": "dotted", "paperColor": "cream", "strokes": [{ "id": "s1", "tool": "pen", "color": "ink", "size": 2, "points": [[0, 0, 0.5], [10, 12, 0.6]] }] }),
    );
    a.create(
        "Lecture",
        None,
        PageKind::Database,
        json!({
            "properties": [{ "id": "title", "name": "Titre", "type": "title" }, { "id": "lu", "name": "Lu", "type": "checkbox" }],
            "rows": [{ "id": "r1", "cells": { "title": "Dune", "lu": true } }, { "id": "r2", "cells": { "title": "Fondation", "lu": false } }],
            "views": [{ "id": "v1", "type": "table", "name": "Tableau" }]
        }),
    );
    a.create(
        "Budget",
        None,
        PageKind::Spreadsheet,
        json!({ "version": 2, "cells": { "A1": "Loyer", "B1": "800" } }),
    );
    let attachment = "0123456789abcdef0123456789abcdef.png";
    std::fs::write(a.attachments.join(attachment), b"\x89PNG fictif").unwrap();
    let with_image = a.create(
        "Schéma",
        None,
        PageKind::Document,
        doc(vec![json!({ "type": "image", "attrs": { "src": format!("notylus-attachment://{attachment}"), "alt": "Schéma", "title": null, "width": null, "height": null, "caption": null, "ratio": null } })]),
    );
    a.store
        .lock()
        .unwrap()
        .update_page_meta(
            &notes,
            PageMetaPatch {
                pinned: Some(true),
                tags: Some(vec!["réunion".into(), "2026".into()]),
                ..Default::default()
            },
        )
        .unwrap();
    a.sync();
    b.sync();

    // B : une page de plus, une suppression.
    let todo = b.create(
        "À faire",
        None,
        PageKind::Document,
        doc(vec![p(vec![text("Appeler le plombier")])]),
    );
    b.store.lock().unwrap().trash_page(&with_image).unwrap();
    tick();
    b.sync();
    a.sync();

    // Conflit : « Idées » modifiée sur les deux appareils entre deux passages.
    a.edit(&ideas, doc(vec![p(vec![text("Première idée")]), p(vec![text("Deuxième idée, précisée au bureau")])]));
    b.edit(&ideas, doc(vec![p(vec![text("Première idée")]), p(vec![text("Deuxième idée"), text(" (portable)")]), p(vec![text("Troisième idée")])]));
    a.sync();
    b.sync();
    a.sync();
    b.edit(&todo, doc(vec![p(vec![text("Appeler le plombier")]), p(vec![text("Acheter du pain")])]));
    b.sync();
    a.sync();
    for device in [&a, &b] {
        let store = device.store.lock().unwrap();
        let mut titles: Vec<String> = store.list_pages().unwrap().into_iter().map(|p| p.title).collect();
        titles.sort();
        println!("{} : {titles:?}", device.id);
        store.purge_deleted_data().unwrap();
    }
    println!("Coffre au format {} dans {}", read_header(&root).unwrap().unwrap().format, out.display());
}
