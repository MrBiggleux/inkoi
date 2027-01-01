//! Garde-fou des pages de carnet à taille propre (ADR 0022, lot 1) : `size` est validé à
//! l'écriture, le carnet passe au schéma 3 par chaque chemin d'écriture et n'en redescend pas, ses
//! pages restent rangées une à une, et une version d'Inkoi qui ne connaît que le schéma 2 le lit
//! sans jamais le réécrire.
//!
//! Rien n'écrit encore `size` dans l'interface : les carnets de ces essais sont fabriqués.

use std::io::Cursor;

use serde_json::{json, Value};

use crate::content::{self, SIZED_PAGE_SCHEMA};
use crate::db_rows::RowsBackup;
use crate::model::{NewPage, Page, PageKind, PagePatch, SyncRow};
use crate::notebook_pages::{check_page_size, NOTEBOOK_SCHEMA};
use crate::versions::VersionOrigin;
use crate::ydoc::{self, ATTACHMENT_IMAGE_UPDATE_FORMAT, FIRST_UPDATE_FORMAT, SIZED_PAGE_UPDATE_FORMAT};
use crate::ynotebook::page_doc_id;
use crate::{CoreError, SqliteStore};

fn stroke(id: &str, y: i64) -> Value {
    json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 12, "y": y, "p": 0.5 }] })
}

fn page(id: &str, strokes: Vec<Value>) -> Value {
    json!({ "id": id, "paper": "lined", "strokes": strokes })
}

/// A4 en paysage, en points : 707,1 unités de haut.
fn landscape() -> Value {
    json!({ "width": 841.89, "height": 595.28 })
}

/// Une page qui porte sa taille.
fn sized(id: &str, size: Value, strokes: Vec<Value>) -> Value {
    json!({ "id": id, "paper": "lined", "size": size, "strokes": strokes })
}

fn notebook(pages: Vec<Value>) -> Value {
    json!({ "paper": "dotted", "pages": pages })
}

/// Le carnet de la plupart des essais : une page ordinaire, une page en paysage.
fn mixed() -> Value {
    notebook(vec![
        page("p1", vec![stroke("a", 40)]),
        sized("p2", landscape(), vec![stroke("b", 600), stroke("c", 650)]),
    ])
}

fn create(store: &SqliteStore, content: Value) -> String {
    let page = store
        .create_page(NewPage {
            parent_id: None,
            title: "Carnet".into(),
            icon: None,
            kind: PageKind::Notebook,
        })
        .unwrap();
    write(store, &page.id, content);
    page.id
}

fn try_write(store: &SqliteStore, id: &str, content: Value) -> crate::Result<Page> {
    store.update_page(
        id,
        PagePatch {
            content: Some(content),
            ..Default::default()
        },
    )
}

fn write(store: &SqliteStore, id: &str, content: Value) -> Page {
    try_write(store, id, content).unwrap()
}

/// Schéma et JSON de la page tels qu'ils sont en base, sans passer par la lecture d'une page.
fn stored(store: &SqliteStore, id: &str) -> (u16, String) {
    store
        .conn
        .query_row("SELECT content_schema, content FROM pages WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap()
}

fn schema(store: &SqliteStore, id: &str) -> u16 {
    stored(store, id).0
}

/// Lignes de `notebook_pages` : identifiant, page sans ses tracés, tracés.
fn rows(store: &SqliteStore, id: &str) -> Vec<(String, Value, Value)> {
    let mut stmt = store
        .conn
        .prepare("SELECT id, meta, strokes FROM notebook_pages WHERE notebook_id = ?1 ORDER BY position")
        .unwrap();
    let rows = stmt
        .query_map([id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        })
        .unwrap()
        .map(|row| {
            let (id, meta, strokes) = row.unwrap();
            (
                id,
                serde_json::from_str(&meta).unwrap(),
                serde_json::from_str(&strokes).unwrap(),
            )
        })
        .collect();
    rows
}

/// Carnet reçu d'un autre appareil.
fn received(id: &str, schema: u16, content: Value) -> Page {
    let now = chrono::Utc::now();
    Page {
        id: id.into(),
        parent_id: None,
        title: "Carnet de terrain".into(),
        icon: None,
        cover: None,
        kind: PageKind::Notebook,
        content,
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now,
    }
}

fn refused(result: crate::Result<Page>, id: &str, word: &str) {
    match result {
        Err(CoreError::InvalidContent { page, reason }) => {
            assert_eq!(page, id);
            assert!(reason.contains(word), "{reason}");
        }
        other => panic!("attendu : contenu refusé ({word}), reçu {other:?}"),
    }
}

/// ADR 0022 §1 : une page fait 1 000 unités de large et de 354 à 2 828 de haut. La hauteur est
/// `1000 × height / width`, arrondie au dixième.
#[test]
fn a_size_is_accepted_at_the_bounds_and_refused_beyond() {
    let size = |width: f64, height: f64| json!({ "width": width, "height": height });
    // Aux bornes, et de part et d'autre.
    assert!(check_page_size(&size(1000.0, 354.0)).is_ok());
    assert!(check_page_size(&size(1000.0, 2828.0)).is_ok());
    assert!(check_page_size(&size(1000.0, 353.9)).is_err());
    assert!(check_page_size(&size(1000.0, 2828.1)).is_err());
    // L'arrondi au dixième décide : 353,96 fait 354,0 ; 353,94 fait 353,9.
    assert!(check_page_size(&size(1000.0, 353.96)).is_ok());
    assert!(check_page_size(&size(1000.0, 353.94)).is_err());
    assert!(check_page_size(&size(1000.0, 2828.04)).is_ok());
    assert!(check_page_size(&size(1000.0, 2828.06)).is_err());
    // La taille est en points : seul le rapport compte.
    assert!(check_page_size(&size(595.28, 841.89)).is_ok());
    assert!(check_page_size(&landscape()).is_ok());
    assert!(check_page_size(&size(2.0, 0.708)).is_ok());
    assert!(check_page_size(&size(2.0, 0.7)).is_err());
    // Mal formée.
    for bad in [
        json!("A3"),
        json!(1414),
        json!([595.28, 841.89]),
        json!({}),
        json!({ "width": 595.28 }),
        json!({ "height": 841.89 }),
        json!({ "width": "595.28", "height": 841.89 }),
        json!({ "width": 0, "height": 841.89 }),
        json!({ "width": 595.28, "height": 0 }),
        json!({ "width": -595.28, "height": -841.89 }),
        json!({ "width": null, "height": 841.89 }),
    ] {
        assert!(check_page_size(&bad).is_err(), "{bad}");
    }
}

/// Une taille hors bornes ou mal formée est refusée par une erreur structurée, à l'écriture
/// demandée. Rien n'est corrigé, et rien n'est écrit : ni la taille, ni le reste du carnet.
#[test]
fn a_bad_size_is_refused_at_writing_and_nothing_is_written() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, notebook(vec![page("p1", vec![stroke("a", 40)])]));
    let before = (stored(&store, &id), rows(&store, &id));
    let with = |size: Value| {
        notebook(vec![
            page("p1", vec![stroke("a", 40), stroke("z", 90)]),
            sized("p2", size, vec![stroke("b", 600)]),
        ])
    };
    refused(
        try_write(&store, &id, with(json!({ "width": 1000, "height": 353.9 }))),
        &id,
        "hors bornes",
    );
    refused(
        try_write(&store, &id, with(json!({ "width": 1000, "height": 2828.1 }))),
        &id,
        "hors bornes",
    );
    refused(try_write(&store, &id, with(json!("A3"))), &id, "p2");
    refused(
        try_write(&store, &id, with(json!({ "width": 595.28 }))),
        &id,
        "size.height",
    );
    assert_eq!((stored(&store, &id), rows(&store, &id)), before);
    assert_eq!(schema(&store, &id), NOTEBOOK_SCHEMA);

    // Aux bornes : écrite telle quelle, à l'octet près.
    for size in [
        json!({ "width": 1000, "height": 354 }),
        json!({ "width": 1000, "height": 2828 }),
        json!({ "width": 595.28, "height": 841.89 }),
    ] {
        write(&store, &id, with(size.clone()));
        assert_eq!(store.get_page(&id).unwrap().content["pages"][1]["size"], size);
    }
    // `size` nul : pas de taille, la page reste un A4 en portrait.
    assert!(try_write(&store, &id, with(Value::Null)).is_ok());
}

/// Une taille reçue d'un autre appareil n'est jamais refusée (archive, corbeille, journal : rien
/// n'y est corrigé non plus). Elle n'empêche pas ensuite d'enregistrer le carnet, dont l'interface
/// renvoie les champs de chaque page ; la changer pour une autre taille refusée reste interdit.
#[test]
fn a_refused_size_already_stored_does_not_lock_the_notebook() {
    let store = SqliteStore::open_in_memory().unwrap();
    let wide = json!({ "width": 1000, "height": 120 });
    let content = |size: Value, extra: Vec<Value>| {
        notebook(vec![
            page("p1", [vec![stroke("a", 40)], extra].concat()),
            sized("p2", size, vec![stroke("b", 60)]),
        ])
    };
    store
        .import_page(&received("carnet", NOTEBOOK_SCHEMA, content(wide.clone(), vec![])))
        .unwrap();
    assert_eq!(schema(&store, "carnet"), SIZED_PAGE_SCHEMA);
    assert_eq!(store.get_page("carnet").unwrap().content["pages"][1]["size"], wide);

    // Un tracé sur l'autre page, la page large renvoyée telle quelle : accepté.
    write(&store, "carnet", content(wide.clone(), vec![stroke("z", 90)]));
    assert_eq!(
        store.get_page("carnet").unwrap().content,
        content(wide.clone(), vec![stroke("z", 90)])
    );
    // Une autre taille refusée, ou la même sur une autre page : refusé.
    refused(
        try_write(
            &store,
            "carnet",
            content(json!({ "width": 1000, "height": 121 }), vec![]),
        ),
        "carnet",
        "hors bornes",
    );
    let moved = notebook(vec![
        sized("p1", wide.clone(), vec![]),
        sized("p2", wide.clone(), vec![]),
    ]);
    refused(try_write(&store, "carnet", moved), "carnet", "p1");
    // La ramener dans les bornes : accepté.
    write(&store, "carnet", content(landscape(), vec![]));
    refused(try_write(&store, "carnet", content(wide, vec![])), "carnet", "p2");
}

/// Le schéma 3 est posé par le cœur dès qu'une page porte `size`, quel que soit le chemin
/// d'écriture, et il ne redescend par aucun.
#[test]
fn every_writing_path_sets_schema_3_and_none_lowers_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Un carnet neuf, et un carnet sans taille propre, restent au schéma 2.
    let id = create(&store, notebook(vec![page("p1", vec![stroke("a", 40)])]));
    assert_eq!(schema(&store, &id), NOTEBOOK_SCHEMA);

    // Enregistrement : la page écrite rend le schéma, la base le garde.
    assert_eq!(write(&store, &id, mixed()).schema, SIZED_PAGE_SCHEMA);
    assert_eq!(schema(&store, &id), SIZED_PAGE_SCHEMA);
    // Taille retirée, carnet vidé : il ne redescend pas.
    write(&store, &id, notebook(vec![page("p1", vec![])]));
    assert_eq!(schema(&store, &id), SIZED_PAGE_SCHEMA);
    write(&store, &id, notebook(vec![]));
    assert_eq!(schema(&store, &id), SIZED_PAGE_SCHEMA);

    // Enregistrement d'une autre page : la page à taille propre arrive sans ses tracés.
    let other = create(
        &store,
        notebook(vec![page("p1", vec![]), page("p2", vec![stroke("b", 600)])]),
    );
    let light = notebook(vec![
        page("p1", vec![stroke("a", 40)]),
        json!({ "id": "p2", "paper": "lined", "size": landscape(), "strokeCount": 1 }),
    ]);
    assert_eq!(write(&store, &other, light).schema, SIZED_PAGE_SCHEMA);
    assert_eq!(
        store.get_page(&other).unwrap().content["pages"][1],
        sized("p2", landscape(), vec![stroke("b", 600)])
    );

    // Page reçue ou importée au schéma 2 avec une page à taille propre (archive, appareil dont
    // le schéma n'avait pas suivi) : son contenu décide.
    store.import_page(&received("recu", NOTEBOOK_SCHEMA, mixed())).unwrap();
    assert_eq!(schema(&store, "recu"), SIZED_PAGE_SCHEMA);
    // Une version concurrente sans taille propre, écrite au schéma 2, gagne à l'horloge : le
    // schéma en base ne redescend pas.
    let plain = notebook(vec![page("p1", vec![stroke("a", 40)])]);
    assert_eq!(
        store
            .import_page_stored(&received("recu", NOTEBOOK_SCHEMA, plain))
            .unwrap(),
        SIZED_PAGE_SCHEMA
    );
    assert_eq!(schema(&store, "recu"), SIZED_PAGE_SCHEMA);
    // Carnet d'une page (schéma 1) : converti au schéma 2, comme avant.
    let single = json!({ "paper": "dotted", "strokes": [stroke("a", 40)] });
    store.import_page(&received("ancien", 1, single)).unwrap();
    assert_eq!(schema(&store, "ancien"), NOTEBOOK_SCHEMA);
    // Schéma d'une version plus récente : gardé tel quel, entier, en lecture seule.
    store.import_page(&received("futur", 4, mixed())).unwrap();
    assert_eq!(schema(&store, "futur"), 4);
    assert!(matches!(
        try_write(&store, "futur", mixed()),
        Err(CoreError::ReadOnlyContent(_))
    ));
    // Une version au schéma 2 qui gagne sur ce carnet d'un schéma inconnu le remplace, comme
    // avant : le plancher ne joue qu'entre deux schémas rangés.
    let plain = notebook(vec![page("p1", vec![])]);
    assert_eq!(
        store
            .import_page_stored(&received("futur", NOTEBOOK_SCHEMA, plain))
            .unwrap(),
        NOTEBOOK_SCHEMA
    );
}

/// Un carnet au schéma 3 est rangé page par page comme au schéma 2 : le JSON de la page ne garde
/// que `"pages": []`, chaque page a sa ligne, `size` est avec les champs de la page (jamais avec
/// les tracés), et l'interface le reçoit allégé.
#[test]
fn a_schema_3_notebook_is_stored_page_by_page() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, mixed());
    let (schema, raw) = stored(&store, &id);
    assert_eq!(schema, SIZED_PAGE_SCHEMA);
    assert_eq!(
        serde_json::from_str::<Value>(&raw).unwrap(),
        json!({ "paper": "dotted", "pages": [] })
    );
    let rows = rows(&store, &id);
    assert_eq!(rows.len(), 2);
    assert_eq!(
        rows[1],
        (
            "p2".to_owned(),
            json!({ "id": "p2", "paper": "lined", "size": landscape() }),
            json!([stroke("b", 600), stroke("c", 650)]),
        )
    );
    // Page complète, puis page allégée : `size` suit la page, les tracés restent à lire.
    assert_eq!(store.get_page(&id).unwrap().content, mixed());
    let light = store.get_page_light(&id).unwrap().content;
    assert_eq!(
        light["pages"][1],
        json!({ "id": "p2", "paper": "lined", "size": landscape(), "strokeCount": 2 })
    );
    assert_eq!(light["pages"][0]["strokes"], json!([stroke("a", 40)]));
    assert_eq!(
        store.notebook_pages(&id, &["p2".to_owned()]).unwrap()["p2"],
        json!([stroke("b", 600), stroke("c", 650)])
    );
    // Un tracé enregistré ne réécrit que sa page.
    let saved = notebook(vec![
        json!({ "id": "p1", "paper": "lined", "strokeCount": 1 }),
        sized(
            "p2",
            landscape(),
            vec![stroke("b", 600), stroke("c", 650), stroke("d", 700)],
        ),
    ]);
    write(&store, &id, saved);
    let after = store.get_page(&id).unwrap().content;
    assert_eq!(after["pages"][0], page("p1", vec![stroke("a", 40)]));
    assert_eq!(after["pages"][1]["strokes"].as_array().unwrap().len(), 3);
}

/// Format du journal : 3 pour tous les états d'un carnet au schéma 3, le carnet et chacune de ses
/// pages, y compris les modifications en attente d'avant le passage au schéma 3. Un carnet au
/// schéma 2 reste au format 1, lisible par toutes les versions.
#[test]
fn every_state_of_a_schema_3_notebook_is_published_at_format_3() {
    assert_eq!(
        ydoc::update_format(&PageKind::Notebook, NOTEBOOK_SCHEMA),
        FIRST_UPDATE_FORMAT
    );
    assert_eq!(
        ydoc::update_format(&PageKind::Notebook, SIZED_PAGE_SCHEMA),
        SIZED_PAGE_UPDATE_FORMAT
    );
    assert_eq!(SIZED_PAGE_UPDATE_FORMAT, 3);
    // Les autres types ne changent pas.
    assert_eq!(ydoc::update_format(&PageKind::Diagram, 3), FIRST_UPDATE_FORMAT);
    assert_eq!(
        ydoc::update_format(&PageKind::Document, 3),
        ATTACHMENT_IMAGE_UPDATE_FORMAT
    );
    assert_eq!(ydoc::update_format(&PageKind::Database, 3), FIRST_UPDATE_FORMAT);

    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(
        &store,
        notebook(vec![page("p1", vec![stroke("a", 40)]), page("p2", vec![])]),
    );
    assert!(store.seed_notebook_states(&id).unwrap());
    let formats = |store: &SqliteStore| -> Vec<(String, u16)> {
        let mut pushes: Vec<(String, u16)> = store
            .doc_pushes()
            .unwrap()
            .into_iter()
            .map(|p| (p.page_id, p.format))
            .collect();
        pushes.sort();
        pushes
    };
    let all = |format: u16| {
        vec![
            (id.clone(), format),
            (page_doc_id(&id, "p1"), format),
            (page_doc_id(&id, "p2"), format),
        ]
    };
    assert_eq!(formats(&store), all(FIRST_UPDATE_FORMAT));
    // Un tracé sur p1, pas encore publié ; puis p2 prend sa taille, sans que p1 soit touchée.
    write(
        &store,
        &id,
        notebook(vec![
            page("p1", vec![stroke("a", 40), stroke("z", 90)]),
            page("p2", vec![]),
        ]),
    );
    assert_eq!(formats(&store), all(FIRST_UPDATE_FORMAT));
    write(
        &store,
        &id,
        notebook(vec![
            json!({ "id": "p1", "paper": "lined", "strokeCount": 2 }),
            sized("p2", landscape(), vec![]),
        ]),
    );
    assert_eq!(formats(&store), all(SIZED_PAGE_UPDATE_FORMAT));
    // Instantané de la compaction : même format, pour chaque état.
    for (doc, _) in all(0) {
        assert_eq!(
            store.doc_snapshot_source(&doc).unwrap().unwrap().1,
            SIZED_PAGE_UPDATE_FORMAT,
            "{doc}"
        );
    }
    // Taille retirée : le schéma ne redescend pas, le format non plus.
    for push in store.doc_pushes().unwrap() {
        store.doc_published(&push).unwrap();
    }
    write(
        &store,
        &id,
        notebook(vec![page("p1", vec![stroke("a", 40)]), page("p2", vec![])]),
    );
    assert!(!formats(&store).is_empty());
    assert!(formats(&store)
        .iter()
        .all(|(_, format)| *format == SIZED_PAGE_UPDATE_FORMAT));
}

/// Une mise à jour reçue d'un autre appareil qui donne sa taille à une page fait monter le carnet
/// d'ici, et n'est jamais refusée, même pour une taille que cette version n'accepterait pas.
#[test]
fn an_update_received_from_another_device_sets_schema_3() {
    let base = notebook(vec![page("p1", vec![stroke("a", 40)]), page("p2", vec![])]);
    let a = SqliteStore::open_in_memory().unwrap();
    let c = SqliteStore::open_in_memory().unwrap();
    a.import_page(&received("carnet", NOTEBOOK_SCHEMA, base.clone()))
        .unwrap();
    c.import_page(&received("carnet", NOTEBOOK_SCHEMA, base)).unwrap();
    // Même contenu, même amorce : les deux appareils partent du même état.
    assert!(a.seed_notebook_states("carnet").unwrap() && c.seed_notebook_states("carnet").unwrap());
    for store in [&a, &c] {
        for push in store.doc_pushes().unwrap() {
            store.doc_published(&push).unwrap();
        }
    }
    let send = |from: &SqliteStore, to: &SqliteStore| {
        for push in from.doc_pushes().unwrap() {
            assert_eq!(push.format, SIZED_PAGE_UPDATE_FORMAT, "{}", push.page_id);
            to.apply_remote_doc(&push.page_id, &push.update).unwrap();
            from.doc_published(&push).unwrap();
        }
    };
    let with = |size: Value| {
        notebook(vec![
            page("p1", vec![stroke("a", 40)]),
            sized("p2", size, vec![stroke("b", 600)]),
        ])
    };
    write(&a, "carnet", with(landscape()));
    send(&a, &c);
    assert_eq!(schema(&c, "carnet"), SIZED_PAGE_SCHEMA);
    assert_eq!(c.get_page("carnet").unwrap().content, with(landscape()));

    // Une taille que cette version refuserait à l'écriture, arrivée par le journal (version
    // d'après aux bornes plus larges, ou appareil fautif) : reçue telle quelle, sans erreur, et le
    // carnet reste modifiable.
    let wide = json!({ "width": 1000, "height": 120 });
    // Écrite sur A comme si elle y était acceptée : ses états la portent.
    a.transaction(|s| {
        s.reconcile_notebook_states("carnet", &with(wide.clone()), None, true)?;
        s.refresh_notebook("carnet", None).map(|_| ())
    })
    .unwrap();
    assert_eq!(a.get_page("carnet").unwrap().content["pages"][1]["size"], wide);
    send(&a, &c);
    assert_eq!(c.get_page("carnet").unwrap().content, with(wide.clone()));
    let drawn = notebook(vec![
        page("p1", vec![stroke("a", 40), stroke("z", 90)]),
        sized("p2", wide, vec![stroke("b", 600)]),
    ]);
    assert_eq!(write(&c, "carnet", drawn.clone()).content, drawn);
}

/// Carnets déjà synchronisés sans états Yjs : ceux du schéma 3 reçoivent leur amorce comme ceux
/// du schéma 2 ; un carnet d'un schéma inconnu attend la mise à jour d'Inkoi.
#[test]
fn a_synced_schema_3_notebook_gets_its_yjs_states() {
    let store = SqliteStore::open_in_memory().unwrap();
    let plain = create(&store, notebook(vec![page("p1", vec![])]));
    let with_size = create(&store, mixed());
    store.import_page(&received("futur", 4, mixed())).unwrap();
    for id in [plain.as_str(), with_size.as_str(), "futur"] {
        let updated_at: String = store
            .conn
            .query_row("SELECT updated_at FROM pages WHERE id = ?1", [id], |r| r.get(0))
            .unwrap();
        store
            .put_sync_row(&SyncRow {
                page_id: id.to_owned(),
                vv: "{}".into(),
                hash: "h".into(),
                updated_at,
                deleted: false,
            })
            .unwrap();
    }
    let mut ids = store.unseeded_synced_notebooks().unwrap();
    ids.sort();
    let mut expected = vec![plain, with_size.clone()];
    expected.sort();
    assert_eq!(ids, expected);
    assert!(store.seed_notebook_states(&with_size).unwrap());
    assert!(!store.seed_notebook_states("futur").unwrap());
}

/// Corbeille : la page revient avec sa taille, ses tracés et son schéma.
#[test]
fn the_trash_keeps_the_size_and_the_schema() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, mixed());
    let before = (stored(&store, &id), rows(&store, &id));
    store.trash_page(&id).unwrap();
    assert!(matches!(store.get_page(&id), Err(CoreError::PageNotFound(_))));
    store.trash_restore(&id, None).unwrap();
    assert_eq!((stored(&store, &id), rows(&store, &id)), before);
    assert_eq!(store.get_page(&id).unwrap().content, mixed());

    // Mise à la corbeille par une version qui ne posait pas le schéma (carnet resté au 2 avec
    // une page à taille propre) : elle revient avec celui que son contenu demande.
    store
        .conn
        .execute("UPDATE pages SET content_schema = 2 WHERE id = ?1", [&id])
        .unwrap();
    store.trash_page(&id).unwrap();
    store.trash_restore(&id, None).unwrap();
    assert_eq!(schema(&store, &id), SIZED_PAGE_SCHEMA);
    assert_eq!(store.get_page(&id).unwrap().content, mixed());
}

/// Archive : export puis import gardent `size`, à l'octet près, et le schéma 3.
#[test]
fn an_archive_keeps_the_size_and_the_schema() {
    let source = SqliteStore::open_in_memory().unwrap();
    let id = create(&source, mixed());
    let files = tempfile::TempDir::new().unwrap();
    let mut archive = Cursor::new(Vec::new());
    crate::archive::export(&source, &[], files.path(), "Inkoi test", &mut archive).unwrap();

    let target = SqliteStore::open_in_memory().unwrap();
    archive.set_position(0);
    let report = crate::archive::import(&target, files.path(), &|_| true, "Données importées", None, archive).unwrap();
    assert_eq!(report.pages, 1);
    let imported = target.get_page(&id).unwrap();
    assert_eq!((imported.schema, &imported.content), (SIZED_PAGE_SCHEMA, &mixed()));
    assert_eq!(rows(&target, &id), rows(&source, &id));
    assert!(stored(&target, &id).1.contains("\"pages\":[]"));
}

/// Versions : une version d'un carnet au schéma 3 garde chaque page avec sa taille et ses
/// tracés ; restaurée, en place ou comme copie, elle les rend et repose le schéma.
#[test]
fn a_version_keeps_the_size_and_restoring_it_sets_the_schema() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, mixed());
    let version = store
        .create_version(&id, VersionOrigin::Manual, Some("Avec paysage"))
        .unwrap();
    let kept = store.get_version(&version.id).unwrap().page;
    assert_eq!((kept.schema, &kept.content), (SIZED_PAGE_SCHEMA, &mixed()));

    let plain = notebook(vec![page("p1", vec![stroke("z", 90)])]);
    write(&store, &id, plain);
    let restored = store.restore_version(&version.id).unwrap();
    assert_eq!(restored.schema, SIZED_PAGE_SCHEMA);
    assert_eq!(store.get_page(&id).unwrap().content, mixed());

    // Copie : une page neuve part du schéma 2 et monte avec son contenu.
    let copy = store.restore_version_as_copy(&version.id, None).unwrap();
    assert_eq!(schema(&store, &copy.id), SIZED_PAGE_SCHEMA);
    assert_eq!(store.get_page(&copy.id).unwrap().content, mixed());

    // Version prise avant la première taille propre (schéma 2), restaurée sur le carnet passé
    // au schéma 3 : le schéma ne redescend pas.
    let other = create(&store, notebook(vec![page("p1", vec![stroke("a", 40)])]));
    let old = store.create_version(&other, VersionOrigin::Manual, None).unwrap();
    write(&store, &other, mixed());
    assert_eq!(store.restore_version(&old.id).unwrap().schema, SIZED_PAGE_SCHEMA);
    assert_eq!(
        store.get_page(&other).unwrap().content,
        notebook(vec![page("p1", vec![stroke("a", 40)])])
    );
}

/// Une version d'Inkoi qui ne connaît que le schéma 2 lit le carnet au schéma 3 et ne le réécrit
/// par aucun chemin : ni enregistrement, ni restauration, ni amorce Yjs.
#[test]
fn a_version_that_only_knows_schema_2_reads_the_notebook_and_never_rewrites_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    content::as_version_knowing_notebooks(NOTEBOOK_SCHEMA, || {
        store
            .import_page(&received("carnet", SIZED_PAGE_SCHEMA, mixed()))
            .unwrap();
        let before = stored(&store, "carnet");
        assert_eq!(before.0, SIZED_PAGE_SCHEMA);
        // Lu en entier, tracés et taille compris.
        assert_eq!(store.get_page("carnet").unwrap().content, mixed());
        assert_eq!(store.get_page_light("carnet").unwrap().content, mixed());
        let read_only = |result: crate::Result<Page>| {
            assert!(matches!(result, Err(CoreError::ReadOnlyContent(_))), "{result:?}");
        };
        read_only(try_write(&store, "carnet", notebook(vec![page("p1", vec![])])));
        assert!(!store.seed_notebook_states("carnet").unwrap());
        assert!(store.doc_pushes().unwrap().is_empty());
        // Renommer reste possible : le contenu n'est pas touché.
        store
            .update_page_fields(
                "carnet",
                PagePatch {
                    title: Some("Renommé".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(stored(&store, "carnet"), before);
        // Corbeille et retour : rien ne bouge.
        store.trash_page("carnet").unwrap();
        store.trash_restore("carnet", None).unwrap();
        assert_eq!(stored(&store, "carnet"), before);
        // Un carnet qu'elle sait écrire reste modifiable, sans jamais monter.
        let own = create(&store, notebook(vec![page("p1", vec![])]));
        assert_eq!(write(&store, &own, mixed()).schema, NOTEBOOK_SCHEMA);
    });
}

/// Noms des sauvegardes faites à côté de la base, dans l'ordre.
fn backups(dir: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir.join("backups")) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect();
    names.sort();
    names
}

/// Le carnet que reçoit l'ancienne version : deux pages, dont une en paysage.
fn incoming() -> Value {
    notebook(vec![
        page("p1", vec![stroke("nouveau", 40)]),
        sized("p2", landscape(), vec![stroke("paysage", 600)]),
    ])
}

/// Base de l'utilisateur telle qu'une version d'avant la laisse : elle tenait le carnet rangé au
/// schéma 2 (une page, un tracé « ancien »), puis l'a reçu au schéma 3 et l'a gardé entier dans
/// le JSON de sa page, à côté de la ligne d'avant, que plus rien ne lit.
fn file_with_a_notebook_kept_whole(dir: &std::path::Path) -> std::path::PathBuf {
    file_keeping_whole(dir, incoming())
}

/// [`file_with_a_notebook_kept_whole`] pour le carnet `incoming`, reçu au schéma 3.
fn file_keeping_whole(dir: &std::path::Path, incoming: Value) -> std::path::PathBuf {
    let path = dir.join("notylus.db");
    content::as_version_knowing_notebooks(NOTEBOOK_SCHEMA, || {
        let store = SqliteStore::open(&path).unwrap();
        store
            .import_page(&received(
                "carnet",
                NOTEBOOK_SCHEMA,
                notebook(vec![page("p1", vec![stroke("ancien", 10)])]),
            ))
            .unwrap();
        store
            .import_page(&received("carnet", SIZED_PAGE_SCHEMA, incoming.clone()))
            .unwrap();
        assert_eq!(store.get_page("carnet").unwrap().content, incoming);
        let rows = rows(&store, "carnet");
        assert_eq!(rows.len(), 1, "la ligne d'avant est restée");
        assert_eq!(rows[0].2, json!([stroke("ancien", 10)]));
        assert!(stored(&store, "carnet").1.contains("\"size\""));
    });
    path
}

fn raw(store: &SqliteStore) -> (String, String, u16) {
    store
        .conn
        .query_row(
            "SELECT content, updated_at, content_schema FROM pages WHERE id = 'carnet'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .unwrap()
}

/// Un carnet et un tableau blanc gardés entiers dans la même base : la sauvegarde faite avant de
/// ranger les pages du carnet est aussi celle d'avant le rangement du tableau. Une seule copie de
/// la base par ouverture.
#[test]
fn one_backup_covers_the_notebooks_and_the_boards_stored_at_the_same_opening() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    content::as_version_knowing_notebooks(NOTEBOOK_SCHEMA, || {
        let store = SqliteStore::open(&path).unwrap();
        let board = Page {
            kind: PageKind::Unknown("whiteboard".into()),
            ..received(
                "tableau",
                1,
                json!({ "schema": 1, "items": [{ "id": "n1", "type": "note", "x": 0, "y": 0, "width": 200,
                                                  "height": 200, "text": "Idée", "z": "a0" }] }),
            )
        };
        store.import_page(&board).unwrap();
    });
    assert!(backups(dir.path()).is_empty(), "rien de rangé jusque-là");
    let regions = |store: &SqliteStore| -> i64 {
        store
            .conn
            .query_row(
                "SELECT count(*) FROM whiteboard_regions WHERE board_id = 'tableau'",
                [],
                |r| r.get(0),
            )
            .unwrap()
    };

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(rows(&store, "carnet").len(), 2, "pages du carnet rangées");
    assert_eq!(regions(&store), 1, "objets du tableau rangés");
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].ends_with("-before-notebook-pages.db"), "{saved:?}");
    // La copie est bien celle d'avant les deux rangements.
    let copy = rusqlite::Connection::open(dir.path().join("backups").join(&saved[0])).unwrap();
    let (pages, boards): (i64, i64) = copy
        .query_row(
            "SELECT (SELECT count(*) FROM notebook_pages WHERE notebook_id = 'carnet'),
                    (SELECT count(*) FROM whiteboard_regions)",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((pages, boards), (1, 0));
}

/// Écart relevé par l'essai sur le code d'avant : un carnet reçu au schéma 3 par une version qui
/// ne connaissait que le schéma 2 reste entier dans son JSON, et la table peut garder ses pages
/// d'avant. Une fois Inkoi à jour, ses pages sont rangées à l'ouverture, après une sauvegarde,
/// sans changer ce qu'on lit du carnet, ni sa date, ni son schéma.
#[test]
fn a_notebook_kept_whole_by_an_older_version_gets_its_pages_stored_once_updated() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    let stored_before = raw(&rusqlite_store(&path));
    assert!(backups(dir.path()).is_empty(), "rien à ranger jusque-là");

    // Inkoi mis à jour, même base.
    let store = SqliteStore::open(&path).unwrap();
    let rows_after = rows(&store, "carnet");
    assert_eq!(rows_after.len(), 2, "pages rangées dans notebook_pages");
    assert_eq!(rows_after[0].2, json!([stroke("nouveau", 40)]), "plus de tracé d'avant");
    assert_eq!(
        rows_after[1].1,
        json!({ "id": "p2", "paper": "lined", "size": landscape() })
    );
    // Une sauvegarde a précédé le rangement : c'est la base d'avant, carnet entier dans son JSON.
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].ends_with("-before-notebook-pages.db"), "{saved:?}");
    let copy = rusqlite::Connection::open(dir.path().join("backups").join(&saved[0])).unwrap();
    let (content, count): (String, i64) = copy
        .query_row(
            "SELECT content, (SELECT count(*) FROM notebook_pages WHERE notebook_id = 'carnet')
             FROM pages WHERE id = 'carnet'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((content, count), (stored_before.0.clone(), 1));
    let after = raw(&store);
    assert!(!after.0.contains("paysage"), "le JSON ne garde que la liste vide");
    assert_eq!(
        (&after.1, after.2),
        (&stored_before.1, stored_before.2),
        "ni la date ni le schéma ne changent"
    );
    assert_eq!(store.get_page("carnet").unwrap().content, incoming());
    // Ce qui lit la table voit le carnet reçu : page allégée, tracés à la demande.
    let light = store.get_page_light("carnet").unwrap().content;
    assert_eq!(
        light["pages"][1],
        json!({ "id": "p2", "paper": "lined", "size": landscape(), "strokeCount": 1 })
    );
    assert_eq!(
        store.notebook_pages("carnet", &["p2".to_owned()]).unwrap()["p2"],
        json!([stroke("paysage", 600)])
    );
    // Une seconde ouverture ne réécrit rien, et ne sauvegarde rien.
    drop(store);
    assert_eq!(raw(&SqliteStore::open(&path).unwrap()), after);
    assert_eq!(backups(dir.path()), saved);
}

/// La base ouverte sans ce que fait l'ouverture d'Inkoi (ni migration, ni rangement).
/// Ce que fait l'ouverture de la base : cherche les carnets gardés entiers, puis les range.
fn settle(store: &SqliteStore, backup: RowsBackup<'_>) -> crate::Result<Option<std::path::PathBuf>> {
    let found = store.notebooks_to_settle()?;
    store.settle_inline_notebooks(&found.inline, backup)
}

fn rusqlite_store(path: &std::path::Path) -> SqliteStore {
    content::as_version_knowing_notebooks(NOTEBOOK_SCHEMA, || SqliteStore::open(path).unwrap())
}

/// Sans rien à ranger, aucune sauvegarde n'est faite, à aucun lancement : ni pour un carnet
/// ordinaire, ni pour un carnet au schéma 3 écrit ici, ni pour un carnet d'un schéma inconnu, qui
/// garde ses pages dans son JSON jusqu'à la mise à jour d'Inkoi.
#[test]
fn nothing_to_store_makes_no_backup_at_any_launch() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    let before = {
        let store = SqliteStore::open(&path).unwrap();
        create(&store, notebook(vec![page("p1", vec![stroke("a", 40)])]));
        create(&store, mixed());
        store.import_page(&received("carnet", 4, incoming())).unwrap();
        assert!(rows(&store, "carnet").is_empty());
        raw(&store)
    };
    for _ in 0..3 {
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(raw(&store), before);
        assert!(rows(&store, "carnet").is_empty());
        assert_eq!(
            settle(&store, RowsBackup::Into(&dir.path().join("backups"))).unwrap(),
            None
        );
        assert!(backups(dir.path()).is_empty());
    }
}

/// Les carnets à reprendre à l'ouverture sont cherchés en un seul parcours de la table. Un
/// carnet dont SQLite ne peut pas lire le JSON, ou dont `pages` n'a pas la forme attendue, ne
/// ferme pas la base et n'est pas réécrit ; les autres sont repris à côté de lui : celui du
/// schéma 1 est converti, celui gardé entier est rangé.
#[test]
fn a_notebook_that_cannot_be_read_blocks_neither_the_opening_nor_the_other_notebooks() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    let odd = [
        ("illisible", SIZED_PAGE_SCHEMA, "{ pas du JSON".to_owned()),
        ("liste", NOTEBOOK_SCHEMA, "[1, 2]".to_owned()),
        ("sans-pages", SIZED_PAGE_SCHEMA, r#"{"paper":"dotted"}"#.to_owned()),
        ("pages-texte", NOTEBOOK_SCHEMA, r#"{"pages":"p1"}"#.to_owned()),
        (
            "page-nombre",
            SIZED_PAGE_SCHEMA,
            json!({ "pages": [page("p1", vec![]), 7] }).to_string(),
        ),
    ];
    {
        let store = rusqlite_store(&path);
        for (id, schema, content) in &odd {
            store
                .import_page(&received(id, NOTEBOOK_SCHEMA, notebook(vec![])))
                .unwrap();
            store
                .conn
                .execute(
                    "UPDATE pages SET content = ?2, content_schema = ?3 WHERE id = ?1",
                    rusqlite::params![id, content, schema],
                )
                .unwrap();
        }
        store
            .import_page(&received("ancien", NOTEBOOK_SCHEMA, notebook(vec![])))
            .unwrap();
        store
            .conn
            .execute(
                "UPDATE pages SET content = ?1, content_schema = 1 WHERE id = 'ancien'",
                [json!({ "strokes": [stroke("v1", 5)] }).to_string()],
            )
            .unwrap();
    }
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        for (id, schema, content) in &odd {
            assert_eq!(stored(&store, id), (*schema, content.clone()), "{id}");
            assert!(rows(&store, id).is_empty(), "{id}");
        }
        assert_eq!(schema(&store, "ancien"), NOTEBOOK_SCHEMA);
        assert_eq!(rows(&store, "ancien")[0].2, json!([stroke("v1", 5)]));
        assert_eq!(rows(&store, "carnet").len(), 2);
        assert_eq!(backups(dir.path()).len(), 1);
    }
}

/// Sans sauvegarde réussie, rien n'est rangé à l'ouverture. Le carnet reste sûr : l'interface le
/// reçoit avec tous ses tracés (aucun n'est lu dans la table, qui a ceux d'avant), et le premier
/// enregistrement le range avant d'écrire.
#[test]
fn without_a_backup_the_notebook_kept_whole_stays_safe_and_is_stored_at_its_first_writing() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    // Le dossier des sauvegardes ne peut pas être créé : un fichier porte son nom.
    std::fs::write(dir.path().join("backups"), "pas un dossier").unwrap();
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(rows(&store, "carnet").len(), 1, "rien n'est rangé");
        assert!(matches!(
            settle(&store, RowsBackup::Into(&dir.path().join("backups"))),
            Err(CoreError::Backup(_))
        ));
        assert_eq!(store.get_page("carnet").unwrap().content, incoming());
    }
    let store = SqliteStore::open(&path).unwrap();
    // Page allégée : toutes les pages avec leurs tracés, et leur nombre.
    let light = store.get_page_light("carnet").unwrap().content;
    assert_eq!(light["pages"][0]["strokes"], json!([stroke("nouveau", 40)]));
    assert_eq!(light["pages"][1]["strokes"], json!([stroke("paysage", 600)]));
    assert_eq!(light["pages"][1]["strokeCount"], 1);
    // L'interface enregistre un tracé sur p2 ; p1 part sans ses tracés, comme une page non
    // modifiée. Elle garde les siens, pas ceux de la ligne d'avant.
    let saved = notebook(vec![
        json!({ "id": "p1", "paper": "lined", "strokeCount": 1 }),
        sized("p2", landscape(), vec![stroke("paysage", 600), stroke("ajout", 620)]),
    ]);
    write(&store, "carnet", saved);
    let after = store.get_page("carnet").unwrap().content;
    assert_eq!(after["pages"][0], page("p1", vec![stroke("nouveau", 40)]));
    assert_eq!(after["pages"][1]["strokes"].as_array().unwrap().len(), 2);
    assert_eq!(rows(&store, "carnet").len(), 2);
    assert!(stored(&store, "carnet").1.contains("\"pages\":[]"));
}

/// Le JSON du carnet gardé entier fait foi, jusqu'aux tracés : une page qui n'y a pas de champ
/// `strokes` n'a aucun tracé. Elle ne reprend pas ceux de la ligne du même identifiant restée
/// dans la table, ni au rangement de l'ouverture, ni à celui qui précède une écriture.
#[test]
fn a_page_without_strokes_in_a_notebook_kept_whole_takes_none_from_the_older_row() {
    let bare = || {
        notebook(vec![
            json!({ "id": "p1", "paper": "lined" }),
            sized("p2", landscape(), vec![stroke("paysage", 600)]),
        ])
    };
    // À l'ouverture.
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_keeping_whole(dir.path(), bare());
    let store = SqliteStore::open(&path).unwrap();
    let stored_rows = rows(&store, "carnet");
    assert_eq!(stored_rows.len(), 2);
    assert_eq!(stored_rows[0].2, json!([]), "aucun tracé de la ligne d'avant");
    let pages = store.get_page("carnet").unwrap().content["pages"].take();
    assert!(pages[0]["strokes"].as_array().is_none_or(|strokes| strokes.is_empty()));
    assert_eq!(pages[1]["strokes"], json!([stroke("paysage", 600)]));

    // Avant une écriture, le rangement de l'ouverture n'ayant pas pu se faire. L'interface
    // enregistre un tracé sur p2 ; p1 part sans tracés, comme une page non modifiée.
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_keeping_whole(dir.path(), bare());
    std::fs::write(dir.path().join("backups"), "pas un dossier").unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(rows(&store, "carnet").len(), 1, "rien n'est rangé");
    let saved = notebook(vec![
        json!({ "id": "p1", "paper": "lined", "strokeCount": 0 }),
        sized("p2", landscape(), vec![stroke("paysage", 600), stroke("ajout", 620)]),
    ]);
    write(&store, "carnet", saved);
    let stored_rows = rows(&store, "carnet");
    assert_eq!(stored_rows.len(), 2);
    assert_eq!(stored_rows[0].2, json!([]), "aucun tracé de la ligne d'avant");
    assert_eq!(stored_rows[1].2.as_array().unwrap().len(), 2);
}

/// Une taille refusée reçue d'ailleurs est tolérée aussi dans un carnet resté entier dans son
/// JSON (rangement de l'ouverture impossible) : il est rangé avant que les tailles ne soient
/// validées, et sa première écriture passe. Une autre taille refusée reste refusée, et ce refus
/// n'écrit rien, pas même le rangement.
#[test]
fn a_refused_size_in_a_notebook_kept_whole_does_not_refuse_its_first_writing() {
    let too_tall = json!({ "width": 100, "height": 400 });
    let with_size = |size: Value, strokes: Vec<Value>| {
        notebook(vec![
            page("p1", vec![stroke("nouveau", 40)]),
            sized("p2", size, strokes),
        ])
    };
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_keeping_whole(dir.path(), with_size(too_tall.clone(), vec![stroke("haut", 600)]));
    std::fs::write(dir.path().join("backups"), "pas un dossier").unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(rows(&store, "carnet").len(), 1, "rien n'est rangé");
    let before = raw(&store);

    // Une autre taille refusée : refus, et le carnet reste comme il était.
    let other = json!({ "width": 100, "height": 500 });
    let refused = try_write(&store, "carnet", with_size(other, vec![stroke("haut", 600)]));
    assert!(matches!(refused, Err(CoreError::InvalidContent { .. })), "{refused:?}");
    assert_eq!(raw(&store), before);
    let kept = rows(&store, "carnet");
    assert_eq!(kept.len(), 1, "le rangement est annulé avec l'écriture");
    assert_eq!(kept[0].2, json!([stroke("ancien", 10)]));

    // La taille qu'il porte déjà : l'écriture passe, et le carnet est rangé.
    let saved = with_size(too_tall.clone(), vec![stroke("haut", 600), stroke("ajout", 620)]);
    write(&store, "carnet", saved.clone());
    assert_eq!(store.get_page("carnet").unwrap().content, saved);
    let stored_rows = rows(&store, "carnet");
    assert_eq!(stored_rows.len(), 2);
    assert_eq!(stored_rows[1].1["size"], too_tall);
}

/// Une même ouverture qui range les lignes d'une base (ADR 0020 §7) puis un carnet gardé entier
/// ne sauvegarde la base qu'une fois : la copie faite avant le premier rangement est aussi celle
/// d'avant le second.
#[test]
fn one_backup_covers_the_rows_and_the_notebook_settled_at_the_same_opening() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    {
        // La même version d'avant a aussi reçu une base au schéma 2 : lignes dans son JSON.
        let store = rusqlite_store(&path);
        let base = Page {
            id: "base".into(),
            title: "Inventaire".into(),
            kind: PageKind::Database,
            content: json!({
                "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
                "rows": [{ "id": "r1", "cells": { "title": "Papier pointillé" } }],
                "views": [{ "id": "v", "type": "table", "name": "Tout" }],
            }),
            ..received("base", content::ATTACHMENT_IMAGE_SCHEMA, json!(null))
        };
        content::as_version_knowing(1, || store.import_page(&base)).unwrap();
        assert!(store.stored_rows("base").unwrap().is_empty());
    }
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.stored_rows("base").unwrap().len(), 1, "les lignes sont rangées");
    assert_eq!(rows(&store, "carnet").len(), 2, "les pages aussi");
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].contains("before-rows"), "{saved:?}");
    drop(store);
    drop(SqliteStore::open(&path).unwrap());
    assert_eq!(backups(dir.path()), saved);
}

/// Un rangement qui échoue ne ferme pas la base, ne range rien à moitié, et ne fait pas de
/// sauvegarde : répété à chaque lancement, il chasserait de la rotation celles d'avant migration.
#[test]
fn a_storing_that_fails_makes_no_backup_and_does_not_block_the_opening() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    let refuse = "CREATE TRIGGER refuse_p2 BEFORE INSERT ON notebook_pages WHEN NEW.id = 'p2'
                  BEGIN SELECT RAISE(ABORT, 'refusé'); END;";
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(refuse)
        .unwrap();
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        // La première page passait : elle n'est pas restée rangée seule, et la ligne d'avant
        // n'a pas été retirée.
        let rows = rows(&store, "carnet");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].2, json!([stroke("ancien", 10)]));
        assert_eq!(store.get_page("carnet").unwrap().content, incoming());
        assert!(settle(&store, RowsBackup::Into(&dir.path().join("backups"))).is_err());
        assert!(backups(dir.path()).is_empty());
    }
    // L'obstacle levé, le lancement suivant sauvegarde et range.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TRIGGER refuse_p2;")
        .unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(rows(&store, "carnet").len(), 2);
    assert_eq!(backups(dir.path()).len(), 1);
}

/// La base vient d'être sauvegardée à cette ouverture (migration, rangement des lignes d'une
/// base) : cette copie est celle d'avant le rangement, une seconde ne servirait à rien.
#[test]
fn a_backup_made_earlier_at_this_opening_covers_the_storing() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_notebook_kept_whole(dir.path());
    let store = rusqlite_store(&path);
    let folder = dir.path().join("backups");
    let settled = settle(&store, RowsBackup::before_settling(Some(&folder), true));
    assert_eq!(settled.unwrap(), None);
    assert_eq!(rows(&store, "carnet").len(), 2);
    assert!(backups(dir.path()).is_empty());
}

/// Un carnet mis à la corbeille par une version qui le gardait entier revient rangé.
#[test]
fn a_notebook_trashed_whole_by_an_older_version_comes_back_stored() {
    let store = SqliteStore::open_in_memory().unwrap();
    content::as_version_knowing_notebooks(NOTEBOOK_SCHEMA, || {
        store
            .import_page(&received("carnet", SIZED_PAGE_SCHEMA, incoming()))
            .unwrap();
        store.trash_page("carnet").unwrap();
    });
    store.trash_restore("carnet", None).unwrap();
    assert_eq!(rows(&store, "carnet").len(), 2);
    assert!(stored(&store, "carnet").1.contains("\"pages\":[]"));
    assert_eq!(store.get_page("carnet").unwrap().content, incoming());
    assert_eq!(schema(&store, "carnet"), SIZED_PAGE_SCHEMA);
}

// ── Lot 4 : ce que l'interface écrit ───────────────────────────────────────────────────────────

/// Suite de cas partagée avec l'interface (`src/features/ink/pageSize.write.test.ts`) : pour
/// chaque taille de page de PDF, la taille que l'interface pose sur la page (`sizeForPdf`).
const PDF_SIZE_CASES: &str = include_str!("../tests/fixtures/pdf_page_size_cases.json");

/// Ce que l'interface envoie après l'import d'un PDF, puis après l'ajout d'une page vierge :
/// donnée produite et tenue à jour par l'essai des opérations de l'interface
/// (`src/features/ink/notebookPages.sized.test.ts`), rejouée ici telle quelle.
const IMPORTED_PDF: &str = include_str!("../../../src/features/ink/test-fixtures/importedPdf.json");

/// ADR 0022 §1 : « c'est l'import, dans l'interface, qui choisit une taille à la borne avant
/// d'écrire ». Toute taille que l'interface pose d'après un PDF est acceptée, arrondis aux bornes
/// compris ; celle du PDF, écrite telle quelle, serait refusée quand il est plus étiré que les
/// bornes : le bornage de l'interface est donc nécessaire, et suffisant.
#[test]
fn every_size_the_interface_writes_for_a_pdf_is_accepted() {
    let suite: Value = serde_json::from_str(PDF_SIZE_CASES).unwrap();
    let cases = suite["cases"].as_array().unwrap();
    assert!(cases.len() >= 28);
    let (mut with_size, mut plain, mut bounded) = (Vec::new(), Vec::new(), 0);
    for (index, case) in cases.iter().enumerate() {
        let name = case["name"].as_str().unwrap();
        let pdf = json!({ "ref": "fabrique.pdf", "page": index + 1, "width": case["pdf"]["width"], "height": case["pdf"]["height"] });
        let as_is = json!({ "width": case["pdf"]["width"], "height": case["pdf"]["height"] });
        let refused_as_is = case["refusedAsIs"].as_bool().unwrap_or(false);
        assert_eq!(check_page_size(&as_is).is_err(), refused_as_is, "{name}");
        let id = format!("c{index}");
        if case["size"].is_null() {
            // Proportions d'un A4 en portrait : la page reste sans taille.
            assert!(!refused_as_is, "{name}");
            plain.push(json!({ "id": id, "paper": "blank", "strokes": [], "pdf": pdf }));
            continue;
        }
        if let Err(reason) = check_page_size(&case["size"]) {
            panic!("{name} : taille écrite par l'interface refusée ({reason})");
        }
        bounded += usize::from(refused_as_is);
        with_size.push(json!({ "id": id, "paper": "blank", "strokes": [], "pdf": pdf, "size": case["size"] }));
    }
    assert!(plain.len() >= 5 && with_size.len() >= 15 && bounded >= 5);

    // Par l'écriture, et non par la seule fonction : un carnet de toutes ces pages s'enregistre,
    // et chaque page garde la taille écrite.
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, notebook(with_size.clone()));
    assert_eq!(schema(&store, &id), SIZED_PAGE_SCHEMA);
    let rows = rows(&store, &id);
    assert_eq!(rows.len(), with_size.len());
    for (row, page) in rows.iter().zip(&with_size) {
        assert_eq!(row.1["size"], page["size"], "{}", row.0);
        assert_eq!(row.1["pdf"], page["pdf"], "{}", row.0);
    }
    // Un carnet des seules pages aux proportions d'un A4 reste au schéma 2.
    let id = create(&store, notebook(plain));
    assert_eq!(schema(&store, &id), NOTEBOOK_SCHEMA);
    // La taille du PDF écrite telle quelle, là où l'interface borne : tout le carnet est refusé.
    let naive = cases
        .iter()
        .find(|case| case["refusedAsIs"] == json!(true))
        .map(|case| json!({ "width": case["pdf"]["width"], "height": case["pdf"]["height"] }))
        .unwrap();
    refused(
        try_write(&store, &id, notebook(vec![sized("p1", naive, vec![])])),
        &id,
        "hors bornes",
    );
}

/// L'import d'un PDF puis une page vierge, tels que l'interface les envoie (lot 4) : un PDF en
/// paysage fait passer le carnet au schéma 3 dès l'import, un PDF en A4 portrait le laisse au 2
/// d'un bout à l'autre, et la page vierge est rangée avec la taille de sa voisine.
#[test]
fn what_the_interface_writes_after_importing_a_pdf_is_stored_as_written() {
    let fixture: Value = serde_json::from_str(IMPORTED_PDF).unwrap();
    for (name, expected) in [
        ("landscape", SIZED_PAGE_SCHEMA),
        ("a4", NOTEBOOK_SCHEMA),
        ("mixed", SIZED_PAGE_SCHEMA),
    ] {
        let scene = &fixture[name];
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, scene["imported"].clone());
        assert_eq!(schema(&store, &id), expected, "{name}, à l'import");
        write(&store, &id, scene["withBlank"].clone());
        assert_eq!(schema(&store, &id), expected, "{name}, avec la page vierge");

        let written = scene["withBlank"]["pages"].as_array().unwrap();
        let rows = rows(&store, &id);
        assert_eq!(rows.len(), written.len(), "{name}");
        let blank = scene["blank"].as_str().unwrap();
        for (index, (row, page)) in rows.iter().zip(written).enumerate() {
            assert_eq!(row.0, page["id"].as_str().unwrap(), "{name}");
            // `size` absent des deux côtés, ou le même : rien n'est ajouté ni corrigé.
            assert_eq!(row.1.get("size"), page.get("size"), "{name}, page {}", row.0);
            assert_eq!(row.1.get("pdf"), page.get("pdf"), "{name}, page {}", row.0);
            if row.0 == blank {
                // La page vierge : sans fond, à la taille de la page qu'elle suit.
                assert!(row.1.get("pdf").is_none(), "{name}");
                assert_eq!(row.1.get("size"), rows[index - 1].1.get("size"), "{name}");
            }
        }
        assert!(rows.iter().any(|row| row.0 == blank), "{name}");
        // Aucune page d'un PDF en A4 portrait ne porte de taille, vierge comprise.
        if expected == NOTEBOOK_SCHEMA {
            assert!(rows.iter().all(|row| row.1.get("size").is_none()), "{name}");
        }
    }
}

/// La règle de l'interface (`sizeForPdf`), reprise par le cœur pour les imports qu'il écrit
/// (GoodNotes, #559) : la même suite de cas, la même taille, au centième de point.
#[test]
fn the_core_poses_the_same_size_as_the_interface() {
    let suite: Value = serde_json::from_str(PDF_SIZE_CASES).unwrap();
    for case in suite["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let (w, h) = (case["pdf"]["width"].as_f64(), case["pdf"]["height"].as_f64());
        let got = match (w, h) {
            (Some(w), Some(h)) => crate::notebook_pages::size_for_pdf(w, h),
            _ => None,
        };
        match got {
            None => assert!(
                case["size"].is_null(),
                "{name} : aucune taille, l'interface en pose une"
            ),
            Some((gw, gh)) => {
                let (ew, eh) = (case["size"]["width"].as_f64(), case["size"]["height"].as_f64());
                assert_eq!((Some(gw), Some(gh)), (ew, eh), "{name}");
                assert!(check_page_size(&json!({ "width": gw, "height": gh })).is_ok(), "{name}");
            }
        }
    }
    assert_eq!(crate::notebook_pages::size_for_pdf(f64::NAN, 10.0), None);
    assert_eq!(crate::notebook_pages::size_for_pdf(0.0, 10.0), None);
}
