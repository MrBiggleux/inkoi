//! Schéma 2 d'une page qui cite une image en pièce jointe (ADR 0020 §7, lot M1.6) : il est posé
//! par chaque chemin d'écriture, et une version d'Inkoi qui ne connaît que le schéma 1 lit la
//! page sans jamais la réécrire.

use rusqlite::params;
use serde_json::{json, Value};

use crate::content::{self, ATTACHMENT_IMAGE_SCHEMA};
use crate::db_rows::RowsBackup;
use crate::import::{write_pages, ImportFolder, ImportedPage};
use crate::model::{NewPage, Page, PageKind, PageMetaPatch, PagePatch};
use crate::versions::VersionOrigin;
use crate::ydoc::{self, ATTACHMENT_IMAGE_UPDATE_FORMAT, FIRST_UPDATE_FORMAT};
use crate::{CoreError, SqliteStore};

const FILE: &str = "0f8fad5b-d9cb-469f-a165-70867728950e.png";

fn text(value: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": value }] })
}

/// Le nœud que les lots M1.3 à M1.5 écriront : une image qui cite une pièce jointe.
fn image() -> Value {
    json!({ "type": "image", "attrs": { "attachment": FILE, "caption": "Vue du port" } })
}

fn doc(blocks: &[Value]) -> Value {
    json!({ "type": "doc", "content": blocks })
}

/// L'image au fond d'une colonne, d'un encadré et d'une liste.
fn nested() -> Value {
    doc(&[
        text("Avant"),
        json!({ "type": "columns", "content": [
            { "type": "column", "content": [{ "type": "callout", "content": [
                { "type": "bulletList", "content": [{ "type": "listItem", "content": [image()] }] }
            ] }] },
            { "type": "column", "content": [text("À côté")] },
        ] }),
    ])
}

fn base(rows: Value) -> Value {
    json!({
        "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
        "rows": rows,
        "views": [{ "id": "v", "type": "table", "name": "Tout" }],
    })
}

fn create(store: &SqliteStore, kind: PageKind, content: Value) -> String {
    let page = store
        .create_page(NewPage {
            parent_id: None,
            title: "Page".into(),
            icon: None,
            kind,
        })
        .unwrap();
    write(store, &page.id, content);
    page.id
}

fn write(store: &SqliteStore, id: &str, content: Value) -> Page {
    store
        .update_page(
            id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
        .unwrap()
}

/// Schéma et contenu tels qu'ils sont en base, sans passer par la lecture d'une page.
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

/// Ce que fait l'éditeur : la mise à jour Yjs qui mène à `content`, enregistrée avec lui.
fn type_in_editor(store: &SqliteStore, id: &str, content: &Value) -> crate::Result<Page> {
    let state = store.doc_state(id)?.state;
    let before = store.get_page(id)?.content;
    let (update, _) = ydoc::replace_update(&[&state], content, Some(&before), 7)?.expect("une modification");
    store.save_doc(id, &update, content.clone())
}

#[test]
fn a_document_rises_with_its_first_attachment_image_and_never_goes_back() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, PageKind::Document, doc(&[text("Bonjour")]));
    assert_eq!(schema(&store, &id), 1);
    // Une image par son adresse, une pièce jointe ordinaire : rien de nouveau pour une version d'avant.
    let known = doc(&[
        json!({ "type": "image", "attrs": { "src": "https://exemple.fr/a.png" } }),
        json!({ "type": "attachment", "attrs": { "id": FILE, "name": "plan.pdf" } }),
    ]);
    assert_eq!(write(&store, &id, known).schema, 1);

    let page = write(&store, &id, nested());
    assert_eq!(
        (page.schema, schema(&store, &id)),
        (ATTACHMENT_IMAGE_SCHEMA, ATTACHMENT_IMAGE_SCHEMA)
    );
    assert_eq!(store.get_page(&id).unwrap().schema, ATTACHMENT_IMAGE_SCHEMA);

    // Dernière image retirée : le schéma reste, une version de la page la cite encore.
    assert_eq!(
        write(&store, &id, doc(&[text("Sans image")])).schema,
        ATTACHMENT_IMAGE_SCHEMA
    );
    assert_eq!(write(&store, &id, Value::Null).schema, ATTACHMENT_IMAGE_SCHEMA);
    // Renommer ne touche pas au schéma.
    store
        .update_page_fields(
            &id,
            PagePatch {
                title: Some("Renommée".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(schema(&store, &id), ATTACHMENT_IMAGE_SCHEMA);
}

#[test]
fn the_editor_sets_it_by_json_and_yjs_and_the_journal_format_follows() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, PageKind::Document, doc(&[text("Un")]));
    type_in_editor(&store, &id, &doc(&[text("Un"), text("Deux")])).unwrap();
    assert_eq!(schema(&store, &id), 1);
    let first = store.doc_pushes().unwrap().remove(0);
    assert_eq!(first.format, FIRST_UPDATE_FORMAT);
    store.doc_published(&first).unwrap();

    let page = type_in_editor(&store, &id, &doc(&[text("Un"), image(), text("Deux")])).unwrap();
    assert_eq!(
        (page.schema, schema(&store, &id)),
        (ATTACHMENT_IMAGE_SCHEMA, ATTACHMENT_IMAGE_SCHEMA)
    );
    // La mise à jour qui porte l'image part au format 2, celles d'après aussi.
    let push = store.doc_pushes().unwrap().remove(0);
    assert_eq!(push.format, ATTACHMENT_IMAGE_UPDATE_FORMAT);
    let published = ydoc::apply(&first.update, &[&push.update]).unwrap();
    assert!(!ydoc::to_json(&first.update).unwrap().to_string().contains(FILE));
    assert!(ydoc::to_json(&published).unwrap().to_string().contains(FILE));
    store.doc_published(&push).unwrap();
    type_in_editor(&store, &id, &doc(&[text("Un"), text("Deux")])).unwrap();
    assert_eq!(store.doc_pushes().unwrap()[0].format, ATTACHMENT_IMAGE_UPDATE_FORMAT);

    // Un carnet (schéma 2 lui aussi) et un diagramme gardent le format 1.
    assert_eq!(ydoc::update_format(&PageKind::Notebook, 2), FIRST_UPDATE_FORMAT);
    assert_eq!(ydoc::update_format(&PageKind::Diagram, 1), FIRST_UPDATE_FORMAT);
    assert_eq!(ydoc::update_format(&PageKind::Document, 1), FIRST_UPDATE_FORMAT);
    assert_eq!(
        ydoc::update_format(&PageKind::Document, 2),
        ATTACHMENT_IMAGE_UPDATE_FORMAT
    );
}

#[test]
fn an_update_received_from_another_device_sets_it() {
    let (a, b) = (
        SqliteStore::open_in_memory().unwrap(),
        SqliteStore::open_in_memory().unwrap(),
    );
    let id = create(&a, PageKind::Document, doc(&[text("Un")]));
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    // Même amorce des deux côtés, puis A ajoute l'image dans l'éditeur.
    assert_eq!(a.doc_state(&id).unwrap().state, b.doc_state(&id).unwrap().state);
    let before = a.doc_state(&id).unwrap().state;
    type_in_editor(&a, &id, &doc(&[text("Un"), image()])).unwrap();
    let update = ydoc::diff(&a.doc_state(&id).unwrap().state, &before).unwrap();

    assert!(b.apply_remote_doc(&id, &update).unwrap());
    let received = b.get_page(&id).unwrap();
    assert_eq!(received.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(received.content["content"][1]["attrs"]["attachment"], FILE);
}

#[test]
fn a_row_content_raises_its_database() {
    let store = SqliteStore::open_in_memory().unwrap();
    let rows = json!([{ "id": "r1", "cells": { "title": "Un" } }, { "id": "r2", "cells": { "title": "Deux" } }]);
    let id = create(&store, PageKind::Database, base(rows.clone()));
    store.set_row_content(&id, "r1", Some(doc(&[text("Fiche")]))).unwrap();
    assert_eq!(schema(&store, &id), 1);

    // Fiche d'une ligne : écriture ciblée, les autres lignes ne sont pas relues.
    store.set_row_content(&id, "r2", Some(doc(&[image()]))).unwrap();
    assert_eq!(schema(&store, &id), ATTACHMENT_IMAGE_SCHEMA);
    let page = store.get_page(&id).unwrap();
    assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(
        page.content["rows"][1]["content"]["content"][0]["attrs"]["attachment"],
        FILE
    );
    // Image retirée de la fiche : la base reste au schéma 2.
    store.set_row_content(&id, "r2", None).unwrap();
    assert_eq!(schema(&store, &id), ATTACHMENT_IMAGE_SCHEMA);

    // La base écrite d'un bloc, avec le contenu de ses lignes (version restaurée, import).
    let other = create(&store, PageKind::Database, base(rows));
    let mut content = store.get_page(&other).unwrap().content;
    content["rows"][0]["content"] = nested();
    assert_eq!(write(&store, &other, content).schema, ATTACHMENT_IMAGE_SCHEMA);
    // Une cellule modifiée par l'interface (lignes sans leur contenu riche) ne change rien.
    let third = create(
        &store,
        PageKind::Database,
        base(json!([{ "id": "r1", "cells": { "title": "Un" } }])),
    );
    assert_eq!(
        write(&store, &third, base(json!([{ "id": "r1", "cells": { "title": "1" } }]))).schema,
        1
    );
}

#[test]
fn a_received_or_imported_page_gets_the_schema_its_content_asks_for() {
    let store = SqliteStore::open_in_memory().unwrap();
    let now = chrono::Utc::now();
    let page = |id: &str, kind: PageKind, schema: u16, content: Value| Page {
        id: id.into(),
        parent_id: None,
        title: id.into(),
        icon: None,
        cover: None,
        kind,
        content,
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now,
    };
    // Écrite par une version d'avant (schéma 1), mais son contenu cite une image.
    store
        .import_page(&page("doc", PageKind::Document, 1, nested()))
        .unwrap();
    assert_eq!(schema(&store, "doc"), ATTACHMENT_IMAGE_SCHEMA);
    let rows = json!([{ "id": "r1", "cells": {}, "content": doc(&[image()]) }]);
    store
        .import_page(&page("base", PageKind::Database, 1, base(rows)))
        .unwrap();
    assert_eq!(schema(&store, "base"), ATTACHMENT_IMAGE_SCHEMA);
    // Reçue au schéma 2 sans image (elle a été retirée ailleurs) : le schéma reçu est gardé,
    // l'empreinte de synchronisation est la même des deux côtés.
    store
        .import_page(&page("retiree", PageKind::Document, 2, doc(&[text("x")])))
        .unwrap();
    assert_eq!(schema(&store, "retiree"), ATTACHMENT_IMAGE_SCHEMA);
    // Rien à poser : schéma 1, et un schéma plus récent que cette version reste le sien.
    store
        .import_page(&page("simple", PageKind::Document, 1, doc(&[text("x")])))
        .unwrap();
    store
        .import_page(&page("futur", PageKind::Document, 5, nested()))
        .unwrap();
    assert_eq!((schema(&store, "simple"), schema(&store, "futur")), (1, 5));

    // Importeurs et archive : mêmes règles, par `write_pages`.
    let imported = ImportedPage {
        id: "importee".into(),
        parent_id: None,
        title: "Importée".into(),
        icon: None,
        cover: None,
        kind: PageKind::Document,
        content: nested(),
        schema: content::FIRST_SCHEMA,
        position: 1.0,
        created_at: None,
        updated_at: None,
    };
    let folder = ImportFolder {
        title: "Import",
        icon: "📥",
        space: None,
    };
    store.transaction(|s| write_pages(s, vec![imported], folder)).unwrap();
    assert_eq!(schema(&store, "importee"), ATTACHMENT_IMAGE_SCHEMA);
}

/// Laisse la page comme l'aurait écrite une version qui ne posait pas le schéma.
fn lower(store: &SqliteStore, id: &str) {
    store
        .conn
        .execute("UPDATE pages SET content_schema = 1 WHERE id = ?1", [id])
        .unwrap();
    store
        .conn
        .execute("UPDATE page_versions SET schema = 1 WHERE page_id = ?1", [id])
        .unwrap();
}

#[test]
fn a_restored_version_and_a_page_back_from_the_trash_get_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, PageKind::Document, nested());
    let version = store
        .create_version(&id, VersionOrigin::Manual, Some("Avec image"))
        .unwrap();
    write(&store, &id, doc(&[text("Sans image")]));
    lower(&store, &id);

    // Version restaurée : une modification ordinaire, le contenu écrit décide.
    assert_eq!(
        store.restore_version(&version.id).unwrap().schema,
        ATTACHMENT_IMAGE_SCHEMA
    );
    // Restaurée comme copie : la copie part du schéma 1 et monte avec son contenu.
    lower(&store, &id);
    let copy = store.restore_version_as_copy(&version.id, None).unwrap();
    assert_eq!(
        (copy.schema, schema(&store, &copy.id)),
        (ATTACHMENT_IMAGE_SCHEMA, ATTACHMENT_IMAGE_SCHEMA)
    );

    // Corbeille : la page revient avec le schéma que son contenu demande, sa base aussi.
    let rows = json!([{ "id": "r1", "cells": {}, "content": doc(&[image()]) }]);
    let child = store
        .create_page(NewPage {
            parent_id: Some(id.clone()),
            title: "Base".into(),
            icon: None,
            kind: PageKind::Database,
        })
        .unwrap()
        .id;
    write(&store, &child, base(rows));
    lower(&store, &id);
    lower(&store, &child);
    let content = stored(&store, &id).1;
    store.trash_page(&id).unwrap();
    store.trash_restore(&id, None).unwrap();
    assert_eq!(stored(&store, &id), (ATTACHMENT_IMAGE_SCHEMA, content));
    assert_eq!(schema(&store, &child), ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(
        store.get_page(&child).unwrap().content["rows"][0]["content"]["content"][0]["attrs"]["attachment"],
        FILE
    );
}

#[test]
fn a_sealed_journal_entry_is_sealed_with_the_schema_of_its_plain_content() {
    let store = SqliteStore::open_in_memory().unwrap();
    store.journal_enable("phrase secrète du journal", "fr").unwrap();
    let id = create(&store, PageKind::Document, doc(&[text("Cher journal")]));
    store
        .update_page_meta(
            &id,
            PageMetaPatch {
                appearance: Some(Some(json!({ "journal": { "date": "2026-11-29" } }))),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(store.journal_is_sealed_id(&id).unwrap());
    assert_eq!(schema(&store, &id), 1);

    // Le contenu en clair décide ; l'entrée est rescellée avec son nouveau schéma et se relit.
    assert_eq!(
        write(&store, &id, doc(&[text("Photo"), image()])).schema,
        ATTACHMENT_IMAGE_SCHEMA
    );
    let (stored_schema, raw) = stored(&store, &id);
    assert_eq!(stored_schema, ATTACHMENT_IMAGE_SCHEMA);
    assert!(!raw.contains(FILE), "le contenu reste scellé");
    assert_eq!(
        store.get_page(&id).unwrap().content["content"][1]["attrs"]["attachment"],
        FILE
    );
    // Fermé puis rouvert : la clé et le schéma scellé s'accordent toujours.
    store.journal_lock().unwrap();
    assert!(matches!(store.get_page(&id), Err(CoreError::JournalLocked(_))));
    store.journal_unlock("phrase secrète du journal").unwrap();
    assert_eq!(store.get_page(&id).unwrap().schema, ATTACHMENT_IMAGE_SCHEMA);

    // Une version qui ne connaît que le schéma 1 ne réécrit pas l'entrée, même ouverte.
    content::as_version_knowing(1, || {
        let patch = PagePatch {
            content: Some(doc(&[text("Écrasée")])),
            ..Default::default()
        };
        assert!(matches!(
            store.update_page(&id, patch),
            Err(CoreError::ReadOnlyContent(_))
        ));
    });
    assert_eq!(stored(&store, &id).1, raw);
}

/// Critère du lot : « une version d'avant ne réécrit pas la page ». Le schéma connu est le
/// paramètre : 1, comme une version d'Inkoi d'avant les images en pièces jointes. La page se lit,
/// chaque chemin d'écriture est refusé (JSON, Yjs, ligne de base, version restaurée), et
/// l'attribut `attachment` reste dans le JSON, dans l'état Yjs et dans la fiche.
#[test]
fn a_version_that_only_knows_schema_1_reads_the_page_and_never_rewrites_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Écrit par la version à jour.
    let document = create(&store, PageKind::Document, doc(&[text("Un")]));
    type_in_editor(&store, &document, &doc(&[text("Un"), image(), text("Deux")])).unwrap();
    let version = store.create_version(&document, VersionOrigin::Manual, None).unwrap();
    // Un document au schéma 2 jamais ouvert dans l'éditeur : pas d'état Yjs.
    let unopened = create(&store, PageKind::Document, nested());
    let database = create(
        &store,
        PageKind::Database,
        base(json!([{ "id": "r1", "cells": { "title": "Un" } }])),
    );
    store.set_row_content(&database, "r1", Some(doc(&[image()]))).unwrap();
    assert_eq!(
        (schema(&store, &document), schema(&store, &database)),
        (ATTACHMENT_IMAGE_SCHEMA, ATTACHMENT_IMAGE_SCHEMA)
    );
    let row_content = |store: &SqliteStore| -> Option<String> {
        store
            .conn
            .query_row("SELECT content FROM db_rows WHERE page_id = ?1", [&database], |r| {
                r.get(0)
            })
            .unwrap()
    };
    let before = (
        stored(&store, &document),
        stored(&store, &database),
        row_content(&store),
    );
    let state_before = store.read_doc_state(&document).unwrap().unwrap().state;
    // Une modification faite ailleurs, à recevoir par la version d'avant.
    let (remote, _) = ydoc::replace_update(
        &[&state_before],
        &doc(&[text("Un"), image(), text("Deux"), text("Trois")]),
        None,
        9,
    )
    .unwrap()
    .unwrap();

    content::as_version_knowing(1, || {
        let read_only = |what: &str, result: crate::Result<()>| {
            assert!(
                matches!(result, Err(CoreError::ReadOnlyContent(_))),
                "{what} : {result:?}"
            );
        };
        // Lecture : la page s'ouvre, l'image y est.
        let page = store.get_page(&document).unwrap();
        assert_eq!(page.content["content"][1]["attrs"]["attachment"], FILE);
        assert!(content::PageContent::read(&page.kind, page.schema, &page.content)
            .unwrap()
            .is_read_only());
        let rows = store.get_page(&database).unwrap();
        assert_eq!(
            rows.content["rows"][0]["content"]["content"][0]["attrs"]["attachment"],
            FILE
        );
        assert!(store.row_content(&database, "r1").unwrap().is_some());

        // JSON de l'éditeur ou de tout autre écrivain.
        let patch = |content: Value| PagePatch {
            content: Some(content),
            ..Default::default()
        };
        read_only(
            "JSON d'un document",
            store.update_page(&document, patch(doc(&[text("Écrasé")]))).map(|_| ()),
        );
        read_only(
            "JSON d'une base",
            store.update_page(&database, patch(base(json!([])))).map(|_| ()),
        );
        // Yjs : l'état gardé se lit tel quel, mais aucune saisie n'est enregistrée, et un
        // document qui n'a pas encore d'état n'en reçoit pas (l'amorcer serait une écriture).
        assert_eq!(store.doc_state(&document).unwrap().state, state_before);
        read_only("amorce de l'état Yjs", store.doc_state(&unopened).map(|_| ()));
        read_only(
            "saisie Yjs",
            store
                .save_doc(&document, &ydoc::empty_update(), doc(&[text("Écrasé")]))
                .map(|_| ()),
        );
        // Ligne de base : contenu de la fiche remplacé ou effacé.
        read_only(
            "fiche remplacée",
            store
                .set_row_content(&database, "r1", Some(doc(&[text("Écrasée")])))
                .map(|_| ()),
        );
        read_only(
            "fiche effacée",
            store.set_row_content(&database, "r1", None).map(|_| ()),
        );
        // Version restaurée, en place ou en copie.
        read_only("version restaurée", store.restore_version(&version.id).map(|_| ()));
        read_only(
            "version en copie",
            store.restore_version_as_copy(&version.id, None).map(|_| ()),
        );

        // Ce qui reste permis ne réécrit pas le contenu : renommer, recevoir une modification.
        store
            .update_page_fields(
                &document,
                PagePatch {
                    title: Some("Renommée".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(
            !store.apply_remote_doc(&document, &remote).unwrap(),
            "contenu laissé tel quel"
        );
        // Réécrite telle quelle par la synchronisation, puis corbeille aller-retour.
        store.import_page(&store.get_page(&database).unwrap()).unwrap();
        store.trash_page(&database).unwrap();
        store.trash_restore(&database, None).unwrap();
    });

    // Rien n'a été réécrit : schéma, JSON et fiche à l'octet près.
    assert_eq!(stored(&store, &document), before.0);
    assert_eq!(schema(&store, &database), ATTACHMENT_IMAGE_SCHEMA);
    let rows = store.get_page(&database).unwrap();
    assert_eq!(rows.content["rows"][0]["content"], doc(&[image()]));
    // L'état Yjs garde l'attribut, avec la modification reçue en plus.
    let state = store.read_doc_state(&document).unwrap().unwrap().state;
    let derived = ydoc::to_json(&state).unwrap();
    assert_eq!(derived["content"][1]["attrs"]["attachment"], FILE);
    assert_eq!(derived["content"].as_array().unwrap().len(), 4);
    assert!(store.read_doc_state(&unopened).unwrap().is_none());
    // De retour sur la version à jour, la page se modifie de nouveau.
    assert_eq!(write(&store, &document, derived).schema, ATTACHMENT_IMAGE_SCHEMA);
    let _ = before;
}

#[test]
fn a_page_without_attachment_image_stays_writable_by_an_older_version() {
    let store = SqliteStore::open_in_memory().unwrap();
    let document = create(&store, PageKind::Document, doc(&[text("Un")]));
    let database = create(
        &store,
        PageKind::Database,
        base(json!([{ "id": "r1", "cells": { "title": "Un" } }])),
    );
    content::as_version_knowing(1, || {
        write(&store, &document, doc(&[text("Un"), text("Deux")]));
        type_in_editor(&store, &document, &doc(&[text("Un"), text("Deux"), text("Trois")])).unwrap();
        store
            .set_row_content(&database, "r1", Some(doc(&[text("Fiche")])))
            .unwrap();
        write(
            &store,
            &database,
            base(json!([{ "id": "r1", "cells": { "title": "1" } }])),
        );
        // Une page neuve se crée et s'écrit.
        let fresh = create(&store, PageKind::Document, doc(&[text("Neuve")]));
        assert_eq!(schema(&store, &fresh), 1);
    });
    assert_eq!((schema(&store, &document), schema(&store, &database)), (1, 1));
    assert_eq!(
        store.get_page(&document).unwrap().content["content"]
            .as_array()
            .unwrap()
            .len(),
        3
    );
}

/// Page restée au schéma 1 alors que son contenu cite déjà une image (écrite avant ce lot) : rien
/// ne la réécrit à la mise à jour, mais l'ouvrir dans l'éditeur amorce son état Yjs, qui porte
/// l'image et sera publié. Le schéma monte à ce moment-là, et le journal part au format 2.
#[test]
fn seeding_the_yjs_state_of_a_page_that_already_cites_an_image_raises_it_before_publishing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, PageKind::Document, nested());
    lower(&store, &id);
    assert!(store.doc_pushes().unwrap().is_empty());

    let state = store.doc_state(&id).unwrap().state;
    assert!(ydoc::to_json(&state).unwrap().to_string().contains(FILE));
    assert_eq!(schema(&store, &id), ATTACHMENT_IMAGE_SCHEMA);
    let push = store.doc_pushes().unwrap().remove(0);
    assert_eq!(push.format, ATTACHMENT_IMAGE_UPDATE_FORMAT);

    // Sans image, amorcer l'état ne change rien : format 1.
    let plain = create(&store, PageKind::Document, doc(&[text("Texte")]));
    store.doc_state(&plain).unwrap();
    assert_eq!(schema(&store, &plain), 1);
    let pushes = store.doc_pushes().unwrap();
    assert_eq!(
        pushes.iter().find(|p| p.page_id == plain).unwrap().format,
        FIRST_UPDATE_FORMAT
    );
}

/// Critère du lot : aucune page existante ne change de schéma à la mise à jour. Rouvrir une base
/// ne réécrit rien, même une page au schéma 1 qui cite déjà une image (essais du lot M1.1) : elle
/// ne monte qu'à sa prochaine écriture.
#[test]
fn opening_an_existing_base_changes_no_schema_and_rewrites_nothing() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    let dump = |store: &SqliteStore| -> Vec<(String, String, u16, String, String)> {
        let mut stmt = store
            .conn
            .prepare("SELECT id, kind, content_schema, content, updated_at FROM pages ORDER BY id")
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    };
    let version =
        |store: &SqliteStore| -> i64 { store.conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap() };
    let (before, user_version, cited) = {
        let store = SqliteStore::open(&path).unwrap();
        for kind in PageKind::KNOWN {
            store
                .create_page(NewPage {
                    parent_id: None,
                    title: kind.as_str().into(),
                    icon: None,
                    kind,
                })
                .unwrap();
        }
        create(&store, PageKind::Document, doc(&[text("Texte")]));
        let rows = json!([{ "id": "r1", "cells": { "title": "Un" }, "content": doc(&[text("Fiche")]) }]);
        create(&store, PageKind::Database, base(rows));
        // Pages laissées au schéma 1 par une version d'avant, dont une cite déjà une image.
        let cited = create(&store, PageKind::Document, doc(&[text("x")]));
        store
            .conn
            .execute(
                "UPDATE pages SET content = ?2 WHERE id = ?1",
                params![cited, nested().to_string()],
            )
            .unwrap();
        (dump(&store), version(&store), cited)
    };
    assert!(before
        .iter()
        .all(|(_, kind, schema, ..)| *schema == if kind == "notebook" { 2 } else { 1 }));

    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(version(&store), user_version, "aucune migration");
    assert_eq!(dump(&store), before);
    // Lire ne change rien non plus ; la première écriture pose le schéma.
    for (id, ..) in &before {
        store.get_page(id).unwrap();
    }
    assert_eq!(dump(&store), before);
    assert_eq!(write(&store, &cited, nested()).schema, ATTACHMENT_IMAGE_SCHEMA);
}

/// Relecture de la PR, point 1 : le schéma écrit n'est jamais plus petit que celui déjà en base
/// pour la même page et le même type, par aucun chemin. Une version concurrente écrite au
/// schéma 1 peut gagner à l'horloge alors que la base garde une fiche qui cite l'image.
#[test]
fn importing_a_version_written_at_schema_1_never_lowers_the_page() {
    let store = SqliteStore::open_in_memory().unwrap();
    let rows = json!([{ "id": "r1", "cells": { "title": "Un" } }, { "id": "r2", "cells": { "title": "Deux" } }]);
    let database = create(&store, PageKind::Database, base(rows.clone()));
    let before = store.get_page(&database).unwrap();
    store.set_row_content(&database, "r2", Some(doc(&[image()]))).unwrap();
    assert_eq!(schema(&store, &database), ATTACHMENT_IMAGE_SCHEMA);

    // La version de l'autre appareil : schéma 1, ligne r2 sans `content` (il n'a pas la fiche).
    let incoming = Page {
        title: "Renommée ailleurs".into(),
        updated_at: chrono::Utc::now(),
        ..before
    };
    assert_eq!(incoming.schema, 1);
    assert_eq!(store.import_page_stored(&incoming).unwrap(), ATTACHMENT_IMAGE_SCHEMA);
    let page = store.get_page(&database).unwrap();
    assert_eq!(
        (page.schema, page.title.as_str()),
        (ATTACHMENT_IMAGE_SCHEMA, "Renommée ailleurs")
    );
    assert_eq!(
        page.content["rows"][1]["content"],
        doc(&[image()]),
        "la fiche est gardée"
    );

    // Document : contenu remplacé d'un bloc, schéma gardé.
    let document = create(&store, PageKind::Document, nested());
    let older = Page {
        content: doc(&[text("Sans image")]),
        schema: 1,
        ..store.get_page(&document).unwrap()
    };
    assert_eq!(store.import_page_stored(&older).unwrap(), ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(store.get_page(&document).unwrap().content, doc(&[text("Sans image")]));
    // Une page nouvelle, ou devenue d'un autre type, prend le schéma qu'elle porte.
    let fresh = Page {
        id: "nouvelle".into(),
        ..older.clone()
    };
    assert_eq!(store.import_page_stored(&fresh).unwrap(), 1);
    let converted = Page {
        kind: PageKind::Diagram,
        content: json!({}),
        ..older
    };
    assert_eq!(store.import_page_stored(&converted).unwrap(), 1);
}

/// Une entrée scellée du journal garde le schéma avec lequel elle a été scellée, même plus petit
/// que celui en base : le changer la rendrait illisible, et son contenu est remplacé d'un bloc.
#[test]
fn a_sealed_entry_received_at_a_lower_schema_keeps_it_and_stays_readable() {
    let store = SqliteStore::open_in_memory().unwrap();
    store.journal_enable("phrase secrète du journal", "fr").unwrap();
    let id = create(&store, PageKind::Document, doc(&[text("Cher journal")]));
    store
        .update_page_meta(
            &id,
            PageMetaPatch {
                appearance: Some(Some(json!({ "journal": { "date": "2026-11-29" } }))),
                ..Default::default()
            },
        )
        .unwrap();
    let sealed_at_1 = store.get_page_stored(&id).unwrap();
    assert_eq!(sealed_at_1.schema, 1);
    write(&store, &id, doc(&[text("Photo"), image()]));
    assert_eq!(schema(&store, &id), ATTACHMENT_IMAGE_SCHEMA);

    // La version d'avant l'image revient d'un autre appareil et gagne.
    assert_eq!(store.import_page_stored(&sealed_at_1).unwrap(), 1);
    assert_eq!(store.get_page(&id).unwrap().content, doc(&[text("Cher journal")]));
}

/// Relecture de la PR, point 2 : l'état Yjs d'une page absente (corbeille, coffre remplacé) n'est
/// pas publié. Son format se lit sur la page ; sans elle, il serait parti au format 1 avec ses
/// images. Il garde ses modifications à publier pour le retour de la page.
#[test]
fn the_yjs_state_of_an_absent_page_is_not_published() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = create(&store, PageKind::Document, doc(&[text("Un")]));
    type_in_editor(&store, &id, &doc(&[text("Un"), image()])).unwrap();
    let plain = create(&store, PageKind::Document, doc(&[text("Texte")]));
    type_in_editor(&store, &plain, &doc(&[text("Texte"), text("Suite")])).unwrap();
    let ids = |store: &SqliteStore| -> Vec<(String, u16)> {
        let mut pushes: Vec<_> = store
            .doc_pushes()
            .unwrap()
            .into_iter()
            .map(|p| (p.page_id, p.format))
            .collect();
        pushes.sort();
        pushes
    };
    let mut both = vec![
        (id.clone(), ATTACHMENT_IMAGE_UPDATE_FORMAT),
        (plain.clone(), FIRST_UPDATE_FORMAT),
    ];
    both.sort();
    assert_eq!(ids(&store), both);

    store.trash_page(&id).unwrap();
    assert_eq!(ids(&store), [(plain.clone(), FIRST_UPDATE_FORMAT)]);
    // Coffre remplacé : tout est à republier, sauf ce dont la page est à la corbeille.
    store.clear_sync_state().unwrap();
    assert_eq!(ids(&store), [(plain.clone(), FIRST_UPDATE_FORMAT)]);
    // L'état et son compteur sont toujours là : revenue, la page publie tout, au format 2.
    store.trash_restore(&id, None).unwrap();
    assert_eq!(ids(&store), both);
    let push = store
        .doc_pushes()
        .unwrap()
        .into_iter()
        .find(|p| p.page_id == id)
        .unwrap();
    assert!(ydoc::to_json(&push.update).unwrap().to_string().contains(FILE));
}

/// Relecture de la PR, point 4 : une base reçue au schéma 2 par une version qui ne connaissait que
/// le schéma 1 garde ses lignes dans son JSON. Une fois Inkoi à jour, elles sont rangées dans
/// `db_rows` à l'ouverture, sans changer ce qu'on lit de la base, ni sa date, ni son schéma.
#[test]
fn a_database_received_by_an_older_version_gets_its_rows_stored_once_updated() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    let now = chrono::Utc::now();
    let received = Page {
        id: "base".into(),
        parent_id: None,
        title: "Inventaire".into(),
        icon: None,
        cover: None,
        kind: PageKind::Database,
        content: base(json!([
            { "id": "r1", "cells": { "title": "Papier pointillé" } },
            { "id": "r2", "cells": { "title": "Fil de lin" }, "content": doc(&[text("Fournisseur du port"), image()]) },
        ])),
        schema: ATTACHMENT_IMAGE_SCHEMA,
        position: 1.0,
        created_at: now,
        updated_at: now,
    };
    let raw = |store: &SqliteStore| -> (String, String, u16) {
        store
            .conn
            .query_row(
                "SELECT content, updated_at, content_schema FROM pages WHERE id = 'base'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap()
    };
    // Sur la version d'avant : lecture seule, lignes laissées dans le JSON.
    let (read_before, stored_before) = {
        let store = SqliteStore::open(&path).unwrap();
        content::as_version_knowing(1, || store.import_page(&received)).unwrap();
        assert!(store.stored_rows("base").unwrap().is_empty());
        (store.get_page("base").unwrap(), raw(&store))
    };
    assert_eq!(read_before.content, received.content);
    assert!(stored_before.0.contains("Fil de lin"), "lignes dans le JSON de la page");

    assert!(
        backups(dir.path()).is_empty(),
        "rien à ranger jusque-là : aucune sauvegarde"
    );

    // Inkoi mis à jour, même base.
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(
        store.stored_rows("base").unwrap().len(),
        2,
        "lignes rangées dans db_rows"
    );
    // Une sauvegarde a précédé le rangement : c'est la base d'avant, lignes dans le JSON.
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].ends_with("-before-rows.db"), "{saved:?}");
    let copy = rusqlite::Connection::open(dir.path().join("backups").join(&saved[0])).unwrap();
    let (content, rows): (String, i64) = copy
        .query_row(
            "SELECT content, (SELECT count(*) FROM db_rows WHERE page_id = 'base') FROM pages WHERE id = 'base'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((content, rows), (stored_before.0.clone(), 0));
    let after = raw(&store);
    assert!(!after.0.contains("Fil de lin"));
    assert_eq!(
        (&after.1, after.2),
        (&stored_before.1, stored_before.2),
        "ni la date ni le schéma ne changent"
    );
    assert_eq!(store.get_page("base").unwrap(), read_before, "la page lue est la même");
    // Ce qui lit `db_rows` la voit : requêtes, recherche d'une ligne, fiche.
    let all = crate::database::RowQuery::default();
    assert_eq!(store.query_rows("base", &all).unwrap(), ["r1", "r2"]);
    let hit = store.search("lin", 5).unwrap().remove(0);
    assert_eq!(hit.row.map(|r| r.title), Some("Fil de lin".to_owned()));
    assert_eq!(
        store.row_content("base", "r2").unwrap(),
        Some(doc(&[text("Fournisseur du port"), image()]))
    );
    // Une seconde ouverture ne réécrit rien, et ne sauvegarde rien.
    drop(store);
    assert_eq!(raw(&SqliteStore::open(&path).unwrap()), after);
    assert_eq!(backups(dir.path()), saved);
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

/// Base reçue d'un autre appareil, avec deux lignes.
fn received_base(schema: u16) -> Page {
    let now = chrono::Utc::now();
    Page {
        id: "base".into(),
        parent_id: None,
        title: "Inventaire".into(),
        icon: None,
        cover: None,
        kind: PageKind::Database,
        content: base(json!([
            { "id": "r1", "cells": { "title": "Papier pointillé" } },
            { "id": "r2", "cells": { "title": "Fil de lin" }, "content": doc(&[text("Fournisseur du port"), image()]) },
        ])),
        schema,
        position: 1.0,
        created_at: now,
        updated_at: now,
    }
}

/// Base de l'utilisateur où une version d'avant a reçu une base au schéma 2 : lignes dans le JSON.
fn file_with_inline_rows(dir: &std::path::Path) -> std::path::PathBuf {
    let path = dir.join("notylus.db");
    let store = SqliteStore::open(&path).unwrap();
    content::as_version_knowing(1, || store.import_page(&received_base(ATTACHMENT_IMAGE_SCHEMA))).unwrap();
    assert!(store.stored_rows("base").unwrap().is_empty());
    path
}

/// Seconde relecture de la PR 495 : le rangement des lignes à l'ouverture est une écriture que
/// personne n'a demandée. Sans rien à ranger, aucune sauvegarde n'est faite, à aucun lancement.
#[test]
fn nothing_to_settle_makes_no_backup_at_any_launch() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    {
        let store = SqliteStore::open(&path).unwrap();
        let rows = json!([{ "id": "r1", "cells": { "title": "Papier" } }]);
        let id = create(&store, PageKind::Database, base(rows));
        assert_eq!(store.stored_rows(&id).unwrap().len(), 1);
        create(&store, PageKind::Document, doc(&[text("Un document"), image()]));
    }
    for _ in 0..3 {
        drop(SqliteStore::open(&path).unwrap());
        assert!(backups(dir.path()).is_empty());
    }
}

/// Une base d'un schéma que cette version ne connaît pas garde ses lignes dans son JSON : elle
/// n'est pas à ranger, et ne déclenche ni sauvegarde ni écriture, à aucun lancement.
#[test]
fn a_database_at_an_unknown_schema_is_left_alone_at_every_launch() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = dir.path().join("notylus.db");
    let unknown = ATTACHMENT_IMAGE_SCHEMA + 1;
    {
        let store = SqliteStore::open(&path).unwrap();
        store.import_page(&received_base(unknown)).unwrap();
        assert!(store.stored_rows("base").unwrap().is_empty());
    }
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        assert!(store.stored_rows("base").unwrap().is_empty());
        assert_eq!(store.get_page("base").unwrap().schema, unknown);
        assert_eq!(
            store
                .settle_inline_rows(RowsBackup::Into(&dir.path().join("backups")))
                .unwrap(),
            None
        );
        assert!(backups(dir.path()).is_empty());
    }
}

/// Sans sauvegarde réussie, rien n'est rangé ; la base s'ouvre quand même, ses lignes là où elles
/// étaient, et le rangement se fait au lancement où la sauvegarde redevient possible.
#[test]
fn without_a_backup_nothing_is_settled_and_the_base_still_opens() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_inline_rows(dir.path());
    // Le dossier des sauvegardes ne peut pas être créé : un fichier porte son nom.
    std::fs::write(dir.path().join("backups"), "pas un dossier").unwrap();
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        assert!(store.stored_rows("base").unwrap().is_empty(), "rien n'est rangé");
        let page = store.get_page("base").unwrap();
        assert_eq!(page.content, received_base(ATTACHMENT_IMAGE_SCHEMA).content);
        assert!(matches!(
            store.settle_inline_rows(RowsBackup::Into(&dir.path().join("backups"))),
            Err(CoreError::Backup(_))
        ));
        assert!(store.stored_rows("base").unwrap().is_empty());
    }
    std::fs::remove_file(dir.path().join("backups")).unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.stored_rows("base").unwrap().len(), 2);
    assert_eq!(backups(dir.path()).len(), 1);
}

/// Un rangement qui échoue ne ferme pas la base, ne range rien à moitié, et ne fait pas de
/// sauvegarde : répété à chaque lancement, il chasserait de la rotation celles d'avant migration.
#[test]
fn a_settling_that_fails_makes_no_backup_and_does_not_block_the_opening() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_inline_rows(dir.path());
    let refuse = "CREATE TRIGGER refuse_r2 BEFORE INSERT ON db_rows WHEN NEW.position = 1
                  BEGIN SELECT RAISE(ABORT, 'refusé'); END;";
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch(refuse)
        .unwrap();
    for _ in 0..2 {
        let store = SqliteStore::open(&path).unwrap();
        // La première ligne passait : elle n'est pas restée rangée seule.
        assert!(store.stored_rows("base").unwrap().is_empty());
        assert_eq!(
            store.get_page("base").unwrap().content,
            received_base(ATTACHMENT_IMAGE_SCHEMA).content
        );
        assert!(store
            .settle_inline_rows(RowsBackup::Into(&dir.path().join("backups")))
            .is_err());
        assert!(backups(dir.path()).is_empty());
    }
    // L'obstacle levé, le lancement suivant sauvegarde et range.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TRIGGER refuse_r2;")
        .unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.stored_rows("base").unwrap().len(), 2);
    assert_eq!(backups(dir.path()).len(), 1);
}

/// La base vient d'être sauvegardée à cette ouverture, avant une migration : cette copie est
/// celle d'avant le rangement, une seconde ne servirait à rien.
#[test]
fn a_backup_made_before_a_migration_covers_the_settling() {
    let dir = tempfile::TempDir::new().unwrap();
    let store = SqliteStore::open(dir.path().join("notylus.db")).unwrap();
    content::as_version_knowing(1, || store.import_page(&received_base(ATTACHMENT_IMAGE_SCHEMA))).unwrap();
    assert!(store.stored_rows("base").unwrap().is_empty());
    let folder = dir.path().join("backups");
    let settled = store.settle_inline_rows(RowsBackup::before_settling(Some(&folder), true));
    assert_eq!(settled.unwrap(), None);
    assert_eq!(store.stored_rows("base").unwrap().len(), 2);
    assert!(backups(dir.path()).is_empty());
    // Base sans fichier (tests, outils) : rien à sauvegarder non plus.
    assert!(matches!(
        RowsBackup::before_settling(None, false),
        RowsBackup::NotNeeded
    ));
    assert!(matches!(
        RowsBackup::before_settling(Some(&folder), false),
        RowsBackup::Into(_)
    ));
}
