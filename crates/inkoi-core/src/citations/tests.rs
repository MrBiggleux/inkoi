//! Une pièce jointe citée ne sort jamais orpheline : un essai par sorte de citation, puis le
//! journal verrouillé, les noms, le schéma.

use serde_json::{json, Value};
use tempfile::TempDir;

use super::*;
use crate::model::{NewPage, PageMetaPatch, PagePatch};
use crate::versions::VersionOrigin;

const PASSPHRASE: &str = "une phrase longue et secrète";

/// Une base en mémoire et un dossier de pièces jointes.
struct Bench {
    store: SqliteStore,
    dir: TempDir,
}

impl Bench {
    fn new() -> Self {
        Self {
            store: SqliteStore::open_in_memory().unwrap(),
            dir: tempfile::tempdir().unwrap(),
        }
    }

    /// Un fichier dans le dossier ; rend son identifiant.
    fn file(&self, id: &str) -> String {
        std::fs::write(self.dir.path().join(id), id.as_bytes()).unwrap();
        id.to_owned()
    }

    fn page(&self, kind: PageKind, title: &str, content: Value) -> String {
        let id = self
            .store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        self.write(&id, content);
        id
    }

    fn write(&self, id: &str, content: Value) {
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        self.store.update_page(id, patch).unwrap();
    }

    /// L'inventaire comme il sera passé le délai : les fichiers de l'essai, tout juste écrits,
    /// seraient sinon « récents » (essai à part, `a_recent_file_is_not_orphan`).
    fn inventory(&self) -> AttachmentInventory {
        let later = Utc::now() + chrono::Duration::days(ORPHAN_AFTER_DAYS + 1);
        self.store.attachment_inventory_at(self.dir.path(), later).unwrap()
    }

    fn of(&self, id: &str) -> AttachmentUse {
        self.inventory()
            .files
            .into_iter()
            .find(|file| file.id == id)
            .expect("fichier listé")
    }

    /// Statut et lieux des citations de `id`.
    fn places(&self, id: &str) -> (AttachmentStatus, Vec<CitationPlace>) {
        let found = self.of(id);
        (found.status, found.citations.iter().map(|c| c.place).collect())
    }
}

fn doc(blocks: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": blocks })
}

fn paragraph(text: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
}

fn image(id: &str, alt: &str) -> Value {
    json!({ "type": "image", "attrs": { "attachment": id, "src": null, "alt": alt, "caption": "", "ratio": 1.5 } })
}

fn file_block(id: &str, name: &str, mime: &str) -> Value {
    json!({ "type": "attachment", "attrs": { "id": id, "name": name, "mime": mime, "size": 12 } })
}

/// Identifiant au format des vrais (`uuid.ext`).
fn uuid(ext: &str) -> String {
    format!("{}.{ext}", uuid::Uuid::new_v4())
}

const CITED: AttachmentStatus = AttachmentStatus::Cited;

// ------------------------------------------------------------------------------------------
// Une sorte de citation par essai

#[test]
fn a_document_image_is_cited() {
    let b = Bench::new();
    let photo = b.file(&uuid("jpg"));
    let page = b.page(
        PageKind::Document,
        "Voyage",
        doc(vec![paragraph("Plage"), image(&photo, "Coucher de soleil")]),
    );
    let found = b.of(&photo);
    assert_eq!((found.status, found.cited, found.kept), (CITED, 1, 0));
    assert_eq!(found.name.as_deref(), Some("Coucher de soleil"));
    let citation = &found.citations[0];
    assert_eq!(citation.place, CitationPlace::Page);
    assert_eq!(citation.page_id.as_deref(), Some(page.as_str()));
    assert_eq!(citation.title, "Voyage");
    assert_eq!(citation.page_kind, Some(PageKind::Document));
}

#[test]
fn file_video_and_sound_blocks_are_cited() {
    let b = Bench::new();
    let pdf = b.file(&uuid("pdf"));
    let video = b.file(&uuid("mp4"));
    let sound = b.file(&uuid("m4a"));
    let in_box = b.file(&uuid("zip"));
    let content = doc(vec![
        file_block(&pdf, "Devis.pdf", "application/pdf"),
        file_block(&video, "Vacances.mp4", "video/mp4"),
        file_block(&sound, "Mémo vocal.m4a", "audio/mp4"),
        json!({ "type": "fileBox", "attrs": { "title": "Archives" }, "content": [file_block(&in_box, "Tout.zip", "application/zip")] }),
    ]);
    b.page(PageKind::Document, "Dossier", content);
    for (id, name) in [
        (&pdf, "Devis.pdf"),
        (&video, "Vacances.mp4"),
        (&sound, "Mémo vocal.m4a"),
        (&in_box, "Tout.zip"),
    ] {
        let found = b.of(id);
        assert_eq!(found.status, CITED, "{name}");
        assert_eq!(found.name.as_deref(), Some(name));
    }
}

#[test]
fn a_transcript_and_a_document_decoration_are_cited() {
    let b = Bench::new();
    let sound = b.file(&uuid("webm"));
    let sticker = b.file(&uuid("png"));
    let content = json!({
        "type": "doc",
        "attrs": { "decorations": [{ "id": "d1", "type": "image", "ref": sticker, "x": 0.2, "y": 0.1, "size": 80 }] },
        "content": [{ "type": "transcript", "attrs": { "attachmentId": sound, "language": "fr", "segments": [] } }],
    });
    b.page(PageKind::Document, "Réunion", content);
    assert_eq!(b.places(&sound), (CITED, vec![CitationPlace::Page]));
    assert_eq!(b.places(&sticker), (CITED, vec![CitationPlace::Page]));
}

/// Le JSON d'un document peut être en retard sur son état Yjs (`realign_content`) : l'état est lu
/// aussi.
#[test]
fn an_image_only_in_the_yjs_state_is_cited() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Brouillon", doc(vec![paragraph("Texte")]));
    let state = crate::ydoc::seed(&doc(vec![paragraph("Texte"), image(&photo, "")]), 7);
    b.store
        .conn
        .execute(
            "INSERT OR REPLACE INTO doc_states (page_id, state, shared) VALUES (?1, ?2, x'')",
            rusqlite::params![page, state],
        )
        .unwrap();
    assert_eq!(b.places(&photo), (CITED, vec![CitationPlace::Page]));
    // Une mise à jour en attente de regroupement aussi.
    let other = b.file(&uuid("png"));
    let update = crate::ydoc::seed(&doc(vec![image(&other, "")]), 8);
    b.store
        .conn
        .execute(
            "INSERT INTO doc_pending (page_id, data) VALUES (?1, ?2)",
            rusqlite::params![page, update],
        )
        .unwrap();
    assert_eq!(b.places(&other), (CITED, vec![CitationPlace::Page]));
}

/// Base : chaque endroit d'une ligne qui peut citer un fichier, et la ligne nommée.
fn database(b: &Bench, rows: Vec<Value>) -> String {
    b.page(
        PageKind::Database,
        "Projets",
        json!({
            "properties": [
                { "id": "t", "name": "Nom", "type": "title" },
                { "id": "f", "name": "Fichiers", "type": "files" }
            ],
            "rows": rows, "views": [], "activeViewId": "v"
        }),
    )
}

#[test]
fn a_files_cell_is_cited_by_its_row() {
    let b = Bench::new();
    let quote = b.file(&uuid("pdf"));
    let base = database(
        &b,
        vec![
            json!({ "id": "r1", "cells": { "t": "Cuisine", "f": [{ "ref": quote, "name": "Devis cuisine.pdf", "mime": "application/pdf" }] } }),
            json!({ "id": "r2", "cells": { "t": "Salon" } }),
        ],
    );
    let found = b.of(&quote);
    assert_eq!((found.status, found.cited), (CITED, 1));
    assert_eq!(found.name.as_deref(), Some("Devis cuisine.pdf"));
    let citation = &found.citations[0];
    assert_eq!(citation.place, CitationPlace::Row);
    assert_eq!(citation.page_id.as_deref(), Some(base.as_str()));
    assert_eq!(citation.row_id.as_deref(), Some("r1"));
    assert_eq!(citation.title, "Cuisine");
    assert_eq!(citation.page_kind, Some(PageKind::Database));
}

#[test]
fn a_row_cover_and_a_row_icon_are_cited() {
    let b = Bench::new();
    let cover = b.file(&uuid("jpg"));
    let icon = b.file(&uuid("png"));
    database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "Tarte" }, "cover": cover, "icon": icon })],
    );
    assert_eq!(b.places(&cover), (CITED, vec![CitationPlace::Row]));
    assert_eq!(b.places(&icon), (CITED, vec![CitationPlace::Row]));
}

#[test]
fn the_rich_content_of_a_row_is_cited() {
    let b = Bench::new();
    let photo = b.file(&uuid("webp"));
    let base = database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "Fiche" }, "content": doc(vec![image(&photo, "Plan")]) })],
    );
    // Le contenu riche est rangé à part de la ligne (`db_rows.content`).
    let rich: Option<String> = b
        .store
        .conn
        .query_row("SELECT content FROM db_rows WHERE page_id = ?1", [&base], |r| r.get(0))
        .unwrap();
    assert!(rich.is_some_and(|text| text.contains(&photo)));
    let found = b.of(&photo);
    assert_eq!(found.citations[0].place, CitationPlace::Row);
    assert_eq!(found.citations[0].row_id.as_deref(), Some("r1"));
}

#[test]
fn a_notebook_image_and_pdf_background_are_cited() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let pdf = b.file(&uuid("pdf"));
    let sticker = b.file(&uuid("svg"));
    let content = json!({ "pages": [
        { "id": "a", "strokes": [], "images": [{ "id": "i1", "ref": photo, "x": 10, "y": 10, "width": 200, "ratio": 1 }] },
        { "id": "b", "strokes": [], "pdf": { "ref": pdf, "page": 2, "width": 600, "height": 800 } },
        { "id": "c", "strokes": [], "decorations": [{ "type": "image", "ref": sticker }] }
    ]});
    let notebook = b.page(PageKind::Notebook, "Croquis", content);
    for id in [&photo, &pdf, &sticker] {
        let found = b.of(id);
        assert_eq!(found.status, CITED);
        assert_eq!(
            found.citations.len(),
            1,
            "une citation par carnet, pas par page du carnet"
        );
        assert_eq!(found.citations[0].page_id.as_deref(), Some(notebook.as_str()));
        assert_eq!(found.citations[0].page_kind, Some(PageKind::Notebook));
    }
}

/// Page de carnet dupliquée (#666) : la copie cite le même PDF que sa page d'origine, sans le
/// recopier. Retirer l'une des deux pages ne rend pas le fichier inutilisé tant que l'autre le
/// cite ; les deux retirées, il n'est plus cité par le carnet (il reste « gardé » par ses versions).
#[test]
fn a_pdf_cited_by_a_page_and_by_its_copy_stays_cited_until_both_are_gone() {
    let b = Bench::new();
    let pdf = b.file(&uuid("pdf"));
    let background = json!({ "ref": pdf, "page": 4, "width": 841.89, "height": 595.28 });
    let page = |id: &str| json!({ "id": id, "strokes": [], "pdf": background });
    let blank = json!({ "id": "notes", "strokes": [] });
    let notebook = b.page(
        PageKind::Notebook,
        "Planificateur",
        json!({ "pages": [page("semaine"), page("copie"), blank] }),
    );
    let found = b.of(&pdf);
    assert_eq!(found.status, CITED);
    assert_eq!(found.citations.len(), 1, "une citation par carnet");
    // La page d'origine retirée : la copie le cite encore. Et inversement.
    for kept in ["copie", "semaine"] {
        b.write(&notebook, json!({ "pages": [page(kept), blank] }));
        let (status, places) = b.places(&pdf);
        assert_eq!(status, CITED, "cité par « {kept} »");
        assert!(places.contains(&CitationPlace::Page), "{places:?}");
    }
    // Les deux retirées : plus aucune page ne le cite.
    b.write(&notebook, json!({ "pages": [blank] }));
    let (status, places) = b.places(&pdf);
    assert_ne!(status, CITED);
    assert!(!places.contains(&CitationPlace::Page), "{places:?}");
}

/// Tableau blanc (ADR 0023) : ses images sont dans les lignes de ses régions, plus dans
/// `pages.content`. Une image y est citée par la page, puis gardée par une version (un morceau
/// par région) et par la corbeille.
#[test]
fn a_whiteboard_image_is_cited_then_kept_by_a_version_and_by_the_trash() {
    let b = Bench::new();
    let photo = b.file(&uuid("jpg"));
    let far = b.file(&uuid("png"));
    let image = |id: &str, file: &str, x: i64| {
        json!({ "id": id, "type": "image", "z": id, "ref": file, "x": x, "y": 120, "width": 400,
                "ratio": 0.75, "rotate": 0 })
    };
    let content = json!({ "schema": 1, "items": [image("i1", &photo, 640), image("i2", &far, 90_000)] });
    let board = b.page(PageKind::Whiteboard, "Atelier", content);
    // Rien dans `pages.content` : les deux images sont dans deux régions.
    let stored: String = b
        .store
        .conn
        .query_row("SELECT content FROM pages WHERE id = ?1", [&board], |row| row.get(0))
        .unwrap();
    assert!(!stored.contains(&photo) && !stored.contains(&far));
    for id in [&photo, &far] {
        let found = b.of(id);
        assert_eq!((found.status, found.cited), (CITED, 1), "une citation par tableau");
        assert_eq!(found.citations[0].page_id.as_deref(), Some(board.as_str()));
        assert_eq!(found.citations[0].page_kind, Some(PageKind::Whiteboard));
        assert_eq!(found.citations[0].title, "Atelier");
    }
    // Une version, puis l'image de loin est retirée : la version la garde.
    b.store.create_version(&board, VersionOrigin::Manual, None).unwrap();
    b.store
        .whiteboard_write(
            &board,
            crate::whiteboard::WhiteboardWrite {
                removed: vec!["i2".into()],
                ..Default::default()
            },
        )
        .unwrap();
    // Le tableau est tenu en Yjs dès sa création (#653) : comme pour un document, l'état de son
    // enveloppe cite encore l'image retirée, jusqu'à ce que ses mises à jour y soient fusionnées.
    assert_eq!(
        b.places(&far),
        (CITED, vec![CitationPlace::Page, CitationPlace::Version])
    );
    let merged = b.store.read_doc_state(&board).unwrap().unwrap().state;
    b.store.write_doc_state(&board, &merged).unwrap();
    assert_eq!(b.places(&far), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
    assert_eq!(b.of(&photo).status, CITED);
    // À la corbeille : les régions partent avec le tableau, l'image reste gardée.
    b.store.trash_page(&board).unwrap();
    let found = b.of(&photo);
    assert_eq!(found.status, AttachmentStatus::Kept);
    assert!(found.citations.iter().any(|c| c.place == CitationPlace::Trash));
    assert_eq!(b.of(&far).status, AttachmentStatus::Kept);
}

/// Modèle personnel tiré d'un tableau blanc (ADR 0023 § 8, lot W1.8). « Enregistrer comme modèle »
/// range le tableau entier dans le réglage `templates.user`, ses images par leur référence. Ce
/// réglage cite : l'image survit au tableau d'origine, supprimé pour de bon, tant que le modèle est
/// là, et un tableau créé depuis le modèle la retrouve.
#[test]
fn a_whiteboard_image_kept_by_a_user_template_outlives_its_board() {
    let b = Bench::new();
    let photo = b.file(&uuid("jpg"));
    let content = json!({ "schema": 1, "items": [
        { "id": "i1", "type": "image", "z": "a0", "ref": photo, "x": 640, "y": 120, "width": 400,
          "ratio": 0.75, "rotate": 0 }] });
    let board = b.page(PageKind::Whiteboard, "Atelier", content.clone());
    let template = json!([{ "id": "m1", "name": "Atelier", "description": "", "icon": null,
        "kind": "whiteboard", "content": content, "createdAt": "2026-12-28T10:00:00.000Z" }]);
    b.store.set_setting("templates.user", &template).unwrap();
    assert_eq!(
        b.places(&photo),
        (CITED, vec![CitationPlace::Page, CitationPlace::Settings])
    );
    // Le tableau d'origine part, corbeille vidée : seul le modèle cite encore l'image.
    b.store.trash_page(&board).unwrap();
    b.store.trash_empty().unwrap();
    let found = b.of(&photo);
    assert_eq!(found.status, CITED, "gardée par le modèle");
    assert_eq!(found.citations.len(), 1, "{:?}", found.citations);
    assert_eq!(found.citations[0].place, CitationPlace::Settings);
    assert_eq!(found.citations[0].title, "templates.user");
    // Un tableau créé depuis le modèle : la même image, citée par sa page.
    let again = b.page(PageKind::Whiteboard, "Atelier (2)", content);
    let found = b.of(&photo);
    assert!(found
        .citations
        .iter()
        .any(|c| c.place == CitationPlace::Page && c.page_id.as_deref() == Some(again.as_str())));
    // Le modèle retiré et ce tableau supprimé : plus rien ne la cite.
    b.store.set_setting("templates.user", &json!([])).unwrap();
    b.store.trash_page(&again).unwrap();
    b.store.trash_empty().unwrap();
    assert_eq!(b.of(&photo).status, AttachmentStatus::Orphan);
}

/// Tableau tenu en Yjs : l'état d'une région (`<tableau>@<rx>,<ry>`) cite pour son tableau,
/// pas comme l'état d'une page absente.
#[test]
fn the_state_of_a_region_cites_for_its_board() {
    let b = Bench::new();
    let (photo, stamp) = (b.file(&uuid("jpg")), b.file(&uuid("png")));
    // L'image est un objet : elle vit dans l'état de l'enveloppe. L'état d'une région ne porte
    // que des tracés, qui ne citent rien aujourd'hui ; un champ inconnu d'un tracé est gardé, et
    // ce qu'il cite compte pour le tableau, pas pour une page « <tableau>@0,0 » qui n'existe pas.
    let content = json!({ "schema": 1, "items": [
        { "id": "i1", "type": "image", "z": "a0", "ref": photo, "x": 640, "y": 120, "width": 400,
          "ratio": 0.75, "rotate": 0 },
        { "id": "s1", "type": "stroke", "z": "a1", "tool": "pen", "color": "currentColor", "size": 4,
          "points": [{ "x": 10, "y": 10, "p": 0.5 }, { "x": 20, "y": 20, "p": 0.6 }], "tampon": stamp }] });
    // Tenu en Yjs dès sa création : son enveloppe et la région de son tracé ont leur état.
    let board = b.page(PageKind::Whiteboard, "Atelier", content);
    assert_eq!(b.store.doc_awaiting(&format!("{board}@0,0")).unwrap(), Some(false));
    for file in [&photo, &stamp] {
        assert_eq!(b.places(file), (CITED, vec![CitationPlace::Page]));
        let found = b.of(file);
        assert_eq!(found.citations.len(), 1, "{:?}", found.citations);
        assert_eq!(found.citations[0].page_id.as_deref(), Some(board.as_str()));
    }
}

#[test]
fn a_portfolio_item_and_its_thumbnail_are_cited() {
    let b = Bench::new();
    let video = b.file(&uuid("mov"));
    let thumbnail = b.file(&uuid("jpg"));
    let content = json!({ "items": [{
        "id": "it1",
        "attachment": { "id": video, "name": "Bande-annonce.mov", "mime": "video/quicktime", "size": 12 },
        "thumbnail": thumbnail
    }]});
    b.page(PageKind::Portfolio, "Réalisations", content);
    let found = b.of(&video);
    assert_eq!(
        (found.status, found.name.as_deref()),
        (CITED, Some("Bande-annonce.mov"))
    );
    assert_eq!(b.places(&thumbnail), (CITED, vec![CitationPlace::Page]));
}

#[test]
fn a_book_cover_in_the_page_meta_is_cited() {
    let b = Bench::new();
    let cover = b.file(&uuid("jpg"));
    let page = b.page(PageKind::Book, "Mon livre", json!({}));
    let patch = PageMetaPatch {
        appearance: Some(Some(
            json!({ "cover": { "style": "image", "image": cover, "base": "plum" } }),
        )),
        ..PageMetaPatch::default()
    };
    b.store.update_page_meta(&page, patch).unwrap();
    assert_eq!(b.places(&cover), (CITED, vec![CitationPlace::Page]));
}

/// Une icône ou une couverture de page qui serait un identifiant (aucune ne l'est aujourd'hui :
/// `data:` ou `https:`) compterait aussi.
#[test]
fn a_page_icon_or_cover_naming_a_file_is_cited() {
    let b = Bench::new();
    let icon = b.file(&uuid("png"));
    let cover = b.file(&uuid("jpg"));
    let page = b.page(PageKind::Document, "Accueil", doc(vec![]));
    let patch = PagePatch {
        icon: Some(Some(icon.clone())),
        cover: Some(Some(json!({ "type": "image", "value": cover }))),
        ..PagePatch::default()
    };
    b.store.update_page(&page, patch).unwrap();
    assert_eq!(b.places(&icon), (CITED, vec![CitationPlace::Page]));
    assert_eq!(b.places(&cover), (CITED, vec![CitationPlace::Page]));
}

/// Bibliothèque rangée en collections (#663) : chaque image porte sa collection, ses étiquettes
/// et son empreinte. Elle reste citée par le réglage, avec son nom, jamais proposée au nettoyage.
/// Retirée de la bibliothèque (collection retirée), elle reste citée par la page où elle est posée.
#[test]
fn a_library_of_collections_stays_cited_and_a_placed_sticker_survives_its_collection() {
    let b = Bench::new();
    let stickers: Vec<String> = (0..300).map(|_| b.file(&uuid("png"))).collect();
    let alone = b.file(&uuid("svg"));
    let entry = |index: usize, id: &String| {
        json!({
            "id": id,
            "name": format!("Forme Bleu {index}"),
            "kind": "png",
            "collection": "Stickers",
            "tags": ["Stickers", "Bleu", "Formes"],
            "hash": format!("{index:016x}"),
            "origin": "files",
        })
    };
    let mut library: Vec<Value> = stickers.iter().enumerate().map(|(i, id)| entry(i, id)).collect();
    // Une entrée d'avant les collections, à côté des nouvelles.
    library.push(json!({ "id": alone, "name": "Fougère", "kind": "svg" }));
    b.store.set_setting("decor.library", &Value::Array(library)).unwrap();
    // Un sticker posé sur un document, un autre sur une page de carnet.
    let doc = b.page(
        PageKind::Document,
        "Journal de bord",
        json!({
            "type": "doc",
            "attrs": { "decorations": [{ "id": "d1", "type": "image", "ref": stickers[0], "x": 500, "y": 80, "size": 220 }] },
            "content": [{ "type": "paragraph" }],
        }),
    );

    let inventory = b.inventory();
    assert_eq!(inventory.files.len(), 301);
    assert!(
        inventory.files.iter().all(|file| file.status == CITED),
        "aucune orpheline"
    );
    let found = b.of(&stickers[7]);
    assert_eq!(found.name.as_deref(), Some("Forme Bleu 7"));
    assert_eq!(
        (found.citations[0].place, found.citations[0].title.as_str()),
        (CitationPlace::Settings, "decor.library")
    );
    assert_eq!(
        b.places(&stickers[0]).1,
        vec![CitationPlace::Page, CitationPlace::Settings]
    );

    // La collection est retirée : seule l'image d'avant reste dans la bibliothèque.
    b.store
        .set_setting(
            "decor.library",
            &json!([{ "id": alone, "name": "Fougère", "kind": "svg" }]),
        )
        .unwrap();
    // Le sticker posé reste cité par sa page : la décoration reste affichée.
    let placed = b.of(&stickers[0]);
    assert_eq!(placed.status, CITED);
    assert_eq!(placed.citations[0].page_id.as_deref(), Some(doc.as_str()));
    // Ceux qui ne sont posés nulle part ne sont plus cités : le nettoyage pourra les proposer.
    assert_eq!(b.of(&stickers[7]).status, AttachmentStatus::Orphan);
    assert_eq!(b.of(&alone).status, CITED);
}

#[test]
fn the_decoration_library_and_a_space_icon_are_cited() {
    let b = Bench::new();
    let decor = b.file(&uuid("svg"));
    let icon = b.file(&uuid("png"));
    b.store
        .set_setting(
            "decor.library",
            &json!([{ "id": decor, "name": "Fougère", "kind": "svg" }]),
        )
        .unwrap();
    let space = b
        .store
        .create_space(crate::spaces::NewSpace {
            name: "Atelier".into(),
            icon: Some(icon.clone()),
            color: None,
        })
        .unwrap();
    let found = b.of(&decor);
    assert_eq!((found.status, found.name.as_deref()), (CITED, Some("Fougère")));
    assert_eq!(found.citations[0].place, CitationPlace::Settings);
    assert_eq!(found.citations[0].title, "decor.library");
    let found = b.of(&icon);
    assert_eq!(found.citations[0].place, CitationPlace::Space);
    assert_eq!(found.citations[0].page_id.as_deref(), Some(space.id.as_str()));
    assert_eq!(found.citations[0].title, "Atelier");
}

#[test]
fn a_file_cited_only_by_a_version_is_kept_not_orphan() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(
        PageKind::Document,
        "Notes",
        doc(vec![paragraph("Avant"), image(&photo, "Schéma")]),
    );
    b.store
        .create_version(&page, VersionOrigin::Manual, Some("avec le schéma"))
        .unwrap();
    b.write(&page, doc(vec![paragraph("Après, sans le schéma")]));
    let found = b.of(&photo);
    assert_eq!((found.status, found.cited, found.kept), (AttachmentStatus::Kept, 0, 1));
    assert_eq!(found.citations[0].place, CitationPlace::Version);
    assert_eq!(found.citations[0].page_id.as_deref(), Some(page.as_str()));
    assert_eq!(found.citations[0].title, "Notes");
    // Le nom vient de la version, que rien d'autre ne cite.
    assert_eq!(found.name.as_deref(), Some("Schéma"));
}

#[test]
fn a_version_of_a_row_or_of_a_notebook_page_keeps_its_files() {
    let b = Bench::new();
    let quote = b.file(&uuid("pdf"));
    let photo = b.file(&uuid("png"));
    let base = database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "A", "f": [{ "ref": quote, "name": "q.pdf" }] } })],
    );
    let notebook = b.page(
        PageKind::Notebook,
        "Carnet",
        json!({ "pages": [{ "id": "a", "strokes": [], "images": [{ "id": "i", "ref": photo }] }] }),
    );
    for id in [&base, &notebook] {
        b.store.create_version(id, VersionOrigin::Manual, None).unwrap();
    }
    database_rows(&b, &base, vec![json!({ "id": "r1", "cells": { "t": "A" } })]);
    b.write(&notebook, json!({ "pages": [{ "id": "a", "strokes": [] }] }));
    assert_eq!(b.places(&quote), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
    assert_eq!(b.places(&photo), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
}

fn database_rows(b: &Bench, base: &str, rows: Vec<Value>) {
    let mut content = b.store.get_page(base).unwrap().content;
    content["rows"] = Value::Array(rows);
    b.write(base, content);
}

#[test]
fn a_file_cited_only_by_the_trash_is_kept_not_orphan() {
    let b = Bench::new();
    let photo = b.file(&uuid("jpg"));
    let quote = b.file(&uuid("pdf"));
    let parent = b.page(PageKind::Document, "Projet", doc(vec![paragraph("Sommaire")]));
    let child = b
        .store
        .create_page(NewPage {
            parent_id: Some(parent.clone()),
            title: "Plans".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    b.write(&child, doc(vec![image(&photo, "Plan")]));
    let base = database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "Lot", "f": [{ "ref": quote, "name": "lot.pdf" }] } })],
    );
    b.store.trash_page(&parent).unwrap();
    b.store.trash_page(&base).unwrap();
    let found = b.of(&photo);
    assert_eq!((found.status, found.kept), (AttachmentStatus::Kept, 1));
    assert_eq!(found.citations[0].place, CitationPlace::Trash);
    // La branche entière : la sous-page dit sa page racine.
    assert_eq!(found.citations[0].page_id.as_deref(), Some(parent.as_str()));
    assert_eq!(found.citations[0].title, "Projet");
    assert_eq!(
        found.name.as_deref(),
        Some("Plan"),
        "nom lu dans le JSON de la corbeille"
    );
    // Les lignes d'une base partent avec elle dans la corbeille.
    assert_eq!(b.places(&quote), (AttachmentStatus::Kept, vec![CitationPlace::Trash]));
}

#[test]
fn a_quarantined_content_keeps_its_files() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    b.store
        .conn
        .execute(
            "INSERT INTO pages_quarantine (page_id, content, error, quarantined_at) VALUES ('p', ?1, 'illisible', '')",
            [format!("{{\"type\":\"doc\",\"content\":[{{\"attachment\":\"{photo}\"")],
        )
        .unwrap();
    assert_eq!(
        b.places(&photo),
        (AttachmentStatus::Kept, vec![CitationPlace::Quarantine])
    );
}

#[test]
fn the_same_file_cited_by_several_pages_counts_each() {
    let b = Bench::new();
    let logo = b.file(&uuid("png"));
    let first = b.page(
        PageKind::Document,
        "Un",
        doc(vec![image(&logo, "Logo"), image(&logo, "Logo encore")]),
    );
    let second = b.page(PageKind::Document, "Deux", doc(vec![image(&logo, "")]));
    let base = database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "Marque" }, "icon": logo })],
    );
    b.store.create_version(&first, VersionOrigin::Manual, None).unwrap();
    let found = b.of(&logo);
    assert_eq!((found.status, found.cited, found.kept), (CITED, 3, 1));
    let pages: Vec<_> = found
        .citations
        .iter()
        .map(|c| (c.place, c.page_id.clone().unwrap()))
        .collect();
    assert_eq!(
        pages,
        vec![
            (CitationPlace::Page, first.clone()),
            (CitationPlace::Page, second),
            (CitationPlace::Row, base),
            (CitationPlace::Version, first),
        ],
        "deux blocs de la même page ne font qu'une citation ; les versions viennent après"
    );
}

#[test]
fn a_file_nothing_cites_is_orphan_and_foreign_files_are_not_listed() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    let kept = b.file(&uuid("png"));
    b.page(PageKind::Document, "Page", doc(vec![image(&kept, "")]));
    // Ni un fichier du système, ni un dossier, ni une copie au nom invalide, ni un nom d'une
    // autre forme qu'`uuid.ext` (sonde S3 de la relecture : `png` était « citée » dès qu'un texte
    // contenait le mot, `Thumbs.db` et `desktop.ini` « orphelins »).
    for name in [".DS_Store", "Thumbs.db", "desktop.ini", "png", "a b.png"] {
        std::fs::write(b.dir.path().join(name), b"x").unwrap();
    }
    std::fs::create_dir(b.dir.path().join("dossier")).unwrap();
    b.page(
        PageKind::Document,
        "Texte",
        doc(vec![paragraph("Un png, desktop.ini et Thumbs.db")]),
    );
    let inventory = b.inventory();
    let ids: HashSet<&str> = inventory.files.iter().map(|f| f.id.as_str()).collect();
    assert_eq!(ids, HashSet::from([lost.as_str(), kept.as_str()]));
    assert_eq!(inventory.foreign, 5, "dit, pas listé");
    let found = b.of(&lost);
    assert_eq!(
        (found.status, found.cited, found.kept),
        (AttachmentStatus::Orphan, 0, 0)
    );
    assert!(found.citations.is_empty() && found.name.is_none());
    assert_eq!(found.size, lost.len() as u64);
    assert!(found.modified.is_some());
    assert_eq!(inventory.unread, 0);
}

#[test]
fn a_missing_folder_is_an_empty_inventory() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let inventory = store.attachment_inventory(&dir.path().join("absent")).unwrap();
    assert!(inventory.files.is_empty());
}

// ------------------------------------------------------------------------------------------
// Journal verrouillable (ADR 0012)

/// Une entrée du journal qui cite un fichier (un enregistrement : ses images restent dans son
/// contenu, ADR 0020 § 2), scellée par l'activation du verrouillage.
fn journal_entry(b: &Bench, sound: &str) -> String {
    let entry = b.page(
        PageKind::Document,
        "Lundi",
        doc(vec![
            paragraph("Cher journal"),
            file_block(sound, "Confidence.m4a", "audio/mp4"),
        ]),
    );
    let patch = PageMetaPatch {
        appearance: Some(Some(json!({ "journal": { "date": "2026-11-30" } }))),
        ..PageMetaPatch::default()
    };
    b.store.update_page_meta(&entry, patch).unwrap();
    b.store.journal_enable(PASSPHRASE, "fr").unwrap();
    assert_eq!(b.store.journal_status().unwrap().sealed, 1);
    entry
}

#[test]
fn a_locked_journal_entry_is_neither_read_nor_cited() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let lost = b.file(&uuid("png"));
    let entry = journal_entry(&b, &sound);
    // Clé ouverte (juste après l'activation) : l'entrée est lue en mémoire, et nommée.
    let found = b.of(&sound);
    assert_eq!(found.status, CITED);
    assert_eq!(found.name.as_deref(), Some("Confidence.m4a"));
    let citation = &found.citations[0];
    assert!(citation.journal);
    assert_eq!(
        (citation.page_id.as_deref(), citation.title.as_str()),
        (Some(entry.as_str()), "Lundi")
    );
    assert_eq!(b.of(&lost).status, AttachmentStatus::Orphan);

    b.store.journal_lock().unwrap();
    let inventory = b.inventory();
    assert_eq!(inventory.unread, 1);
    for file in &inventory.files {
        // Ni son titre, ni le nom qu'elle donne au fichier ne sortent ; rien n'est orphelin.
        assert_eq!(file.status, AttachmentStatus::Unknown, "{}", file.id);
        assert!(file.citations.is_empty() && file.name.is_none());
    }

    b.store.journal_unlock(PASSPHRASE).unwrap();
    assert_eq!(b.of(&sound).status, CITED);
    assert_eq!(b.inventory().unread, 0);
}

#[test]
fn a_locked_journal_entry_in_a_version_or_in_the_trash_is_not_read() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let entry = journal_entry(&b, &sound);
    b.store.create_version(&entry, VersionOrigin::Manual, None).unwrap();
    b.store.trash_page(&entry).unwrap();
    // Ouvert : la version et la corbeille sont lues, la pièce jointe est gardée.
    let found = b.of(&sound);
    assert_eq!(found.status, AttachmentStatus::Kept);
    let places: Vec<_> = found.citations.iter().map(|c| (c.place, c.journal)).collect();
    assert_eq!(
        places,
        vec![(CitationPlace::Version, true), (CitationPlace::Trash, true)]
    );
    assert!(found.citations.iter().all(|c| c.title == "Lundi"));
    // Verrouillé : ni l'une ni l'autre.
    b.store.journal_lock().unwrap();
    let inventory = b.inventory();
    assert_eq!(inventory.unread, 2);
    let found = &inventory.files[0];
    assert_eq!(found.status, AttachmentStatus::Unknown);
    assert!(found.citations.is_empty() && found.name.is_none());
}

/// Une entrée du journal qui n'est pas scellée (verrouillage jamais activé) se lit comme une page.
#[test]
fn an_unsealed_journal_entry_is_a_page() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let entry = b.page(
        PageKind::Document,
        "Mardi",
        doc(vec![file_block(&sound, "Note.m4a", "audio/mp4")]),
    );
    let patch = PageMetaPatch {
        appearance: Some(Some(json!({ "journal": { "date": "2026-12-01" } }))),
        ..PageMetaPatch::default()
    };
    b.store.update_page_meta(&entry, patch).unwrap();
    let found = b.of(&sound);
    assert_eq!(found.status, CITED);
    assert!(!found.citations[0].journal);
}

// ------------------------------------------------------------------------------------------
// Recherche et schéma

#[test]
fn ids_are_found_in_any_form() {
    let finder = Finder::new(vec!["abc.png".into(), "abc".into(), "f-1.pdf".into()]).unwrap();
    let found = |text: &str| -> Vec<&str> {
        let mut ids: Vec<&str> = finder
            .find(&[text.as_bytes()])
            .into_iter()
            .map(|i| finder.ids[i].as_str())
            .collect();
        ids.sort_unstable();
        ids
    };
    assert_eq!(found(r#"{"attachment":"abc.png"}"#), vec!["abc", "abc.png"]);
    // Échappé dans un JSON rangé dans un texte (corbeille), au bout d'une adresse.
    assert_eq!(found(r#"{"content":"{\"id\":\"f-1.pdf\"}"}"#), vec!["f-1.pdf"]);
    assert_eq!(found("asset://localhost/attachments/f-1.pdf?v=2"), vec!["f-1.pdf"]);
    // Collé à d'autres octets (état Yjs : longueur, puis l'identifiant).
    assert_eq!(found("w-f-1.pdfx"), vec!["f-1.pdf"]);
    assert!(found("ab.png").is_empty());
}

/// Toute table de la base, et toute colonne d'une table lue, est rangée : une migration qui en
/// ajoute une fait échouer cet essai jusqu'à ce qu'on dise si elle peut citer une pièce jointe.
#[test]
fn every_table_and_column_is_accounted_for() {
    let store = SqliteStore::open_in_memory().unwrap();
    let tables: Vec<(String, String)> = store
        .conn
        .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .unwrap()
        .query_map([], |r| {
            Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default()))
        })
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    // Index plein texte (`fts5`) et leurs tables internes : tirés du contenu, ils ne citent rien.
    let virtual_tables: Vec<&str> = tables
        .iter()
        .filter(|(_, sql)| sql.starts_with("CREATE VIRTUAL TABLE"))
        .map(|(name, _)| name.as_str())
        .collect();
    assert!(!virtual_tables.is_empty());
    for (table, _) in &tables {
        if virtual_tables
            .iter()
            .any(|v| table == v || table.starts_with(&format!("{v}_")))
        {
            continue;
        }
        let scanned = SCANNED.iter().find(|(name, _)| name == table);
        let ignored = IGNORED.iter().any(|(name, _)| name == table);
        assert!(
            scanned.is_some() != ignored,
            "table « {table} » : à ranger dans SCANNED ou IGNORED (citations.rs)"
        );
        if let Some((_, expected)) = scanned {
            let mut columns: Vec<String> = store
                .conn
                .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
                .unwrap()
                .query_map([], |r| r.get(0))
                .unwrap()
                .collect::<rusqlite::Result<_>>()
                .unwrap();
            columns.sort();
            let mut expected: Vec<String> = expected.iter().map(|c| (*c).to_owned()).collect();
            expected.sort();
            assert_eq!(
                columns, expected,
                "colonnes de « {table} » : dire lesquelles peuvent citer"
            );
        }
    }
    for name in SCANNED.iter().map(|(n, _)| n).chain(IGNORED.iter().map(|(n, _)| n)) {
        assert!(tables.iter().any(|(t, _)| t == name), "« {name} » n'existe plus");
    }
}

#[test]
fn only_uuid_names_are_attachments() {
    for good in [
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f",
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f.png",
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f.markdown",
    ] {
        assert!(is_saved_attachment_name(good), "{good}");
    }
    for bad in [
        "png",
        "Thumbs.db",
        "desktop.ini",
        "ancien-plan.svg",
        "3f2c8a1e5b7d4c9e8f001a2b3c4d5e6f.png",
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f.",
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f.toolongext",
        "3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f.tar.gz",
        "{3f2c8a1e-5b7d-4c9e-8f00-1a2b3c4d5e6f}",
    ] {
        assert!(!is_saved_attachment_name(bad), "{bad}");
    }
    // Les identifiants qu'écrit le cœur passent tous.
    for name in ["photo.JPG", "sans extension", "a.tar.gz"] {
        let id = crate::import::new_attachment_id(name);
        assert!(is_saved_attachment_name(&id), "{id}");
    }
    let stable = crate::import::stable_attachment_id("clé", "x.pdf");
    assert!(is_saved_attachment_name(&stable), "{stable}");
}

/// Ce que rien d'enregistré ne cite n'est orphelin qu'après le délai : avant, la page qui le cite
/// n'est peut-être pas encore enregistrée (annulation, presse-papiers).
#[test]
fn a_recent_file_is_not_orphan() {
    let b = Bench::new();
    let fresh = b.file(&uuid("png"));
    let now = b.store.attachment_inventory(b.dir.path()).unwrap();
    assert_eq!(now.files[0].status, AttachmentStatus::Recent);
    let almost = Utc::now() + chrono::Duration::days(ORPHAN_AFTER_DAYS) - chrono::Duration::hours(1);
    let before = b.store.attachment_inventory_at(b.dir.path(), almost).unwrap();
    assert_eq!(before.files[0].status, AttachmentStatus::Recent);
    assert_eq!(b.of(&fresh).status, AttachmentStatus::Orphan);
}

/// Sonde S1 : le journal Yjs d'une page reçu d'un autre appareil avant la page elle-même est gardé
/// « pour plus tard » ; il cite la photo, qui n'est pas orpheline.
#[test]
fn the_yjs_state_of_a_page_not_yet_received_keeps_its_files() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let update = crate::ydoc::seed(&doc(vec![image(&photo, "Photo")]), 42);
    b.store.apply_remote_doc("page-pas-encore-recue", &update).unwrap();
    let found = b.of(&photo);
    assert_eq!(found.status, AttachmentStatus::Kept);
    assert_eq!(found.citations[0].place, CitationPlace::Detached);
    assert_eq!(found.citations[0].page_id.as_deref(), Some("page-pas-encore-recue"));
}

/// Sonde S2 : une page à la corbeille ici, modifiée sur un autre appareil. La modification va dans
/// son état Yjs, pas dans le JSON de la corbeille ; la restauration la rend telle quelle.
#[test]
fn the_yjs_state_of_a_trashed_page_edited_elsewhere_keeps_its_files() {
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, ReadTxn, Transact, Update, Xml, XmlElementPrelim, XmlFragment};
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let parent = b.page(PageKind::Document, "Carnet de voyage", doc(vec![paragraph("Sommaire")]));
    let page = b
        .store
        .create_page(NewPage {
            parent_id: Some(parent.clone()),
            title: "Étape".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    b.write(&page, doc(vec![paragraph("Texte")]));
    let first = b.store.doc_state(&page).unwrap().state;
    b.store.trash_page(&parent).unwrap();
    let elsewhere = Doc::with_client_id(999);
    let fragment = elsewhere.get_or_insert_xml_fragment(crate::ydoc::FRAGMENT);
    elsewhere
        .transact_mut()
        .apply_update(Update::decode_v1(&first).unwrap())
        .unwrap();
    let before = elsewhere.transact().state_vector();
    {
        let mut txn = elsewhere.transact_mut();
        let element = fragment.push_back(&mut txn, XmlElementPrelim::empty("image"));
        element.insert_attribute(&mut txn, "attachment", photo.clone());
    }
    let update = elsewhere.transact().encode_state_as_update_v1(&before);
    b.store.apply_remote_doc(&page, &update).unwrap();

    let found = b.of(&photo);
    assert_eq!(found.status, AttachmentStatus::Kept, "à la corbeille : gardée");
    assert_eq!(found.citations[0].place, CitationPlace::Trash);
    assert_eq!(
        found.citations[0].page_id.as_deref(),
        Some(parent.as_str()),
        "la branche"
    );
    assert_eq!(found.citations[0].title, "Carnet de voyage");
    b.store.trash_restore(&parent, None).unwrap();
    assert_eq!(b.of(&photo).status, CITED, "restaurée : citée");
}

/// Le brouillon de la note rapide (dans le stockage local de sa fenêtre) cite ses enregistrements
/// par un réglage que l'interface tient à jour.
#[test]
fn a_recording_of_the_quick_note_draft_is_cited() {
    let b = Bench::new();
    let sound = b.file(&uuid("webm"));
    b.store.set_setting(QUICK_NOTE_DRAFT_KEY, &json!([sound])).unwrap();
    let found = b.of(&sound);
    assert_eq!((found.status, found.cited), (CITED, 1));
    assert_eq!(found.citations[0].place, CitationPlace::Draft);
    b.store.set_setting(QUICK_NOTE_DRAFT_KEY, &json!([])).unwrap();
    assert_eq!(b.of(&sound).status, AttachmentStatus::Orphan);
}

/// La couverture ou l'icône d'une page que seule une version garde (en-tête de la version, pas
/// ses morceaux).
#[test]
fn a_cover_or_an_icon_kept_only_by_a_version_is_kept() {
    let b = Bench::new();
    let icon = b.file(&uuid("png"));
    let cover = b.file(&uuid("jpg"));
    let page = b.page(PageKind::Document, "Accueil", doc(vec![paragraph("Texte")]));
    let patch = PagePatch {
        icon: Some(Some(icon.clone())),
        cover: Some(Some(json!({ "type": "image", "value": cover }))),
        ..PagePatch::default()
    };
    b.store.update_page(&page, patch).unwrap();
    b.store.create_version(&page, VersionOrigin::Manual, None).unwrap();
    let cleared = PagePatch {
        icon: Some(None),
        cover: Some(None),
        ..PagePatch::default()
    };
    b.store.update_page(&page, cleared).unwrap();
    assert_eq!(b.places(&icon), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
    assert_eq!(b.places(&cover), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
}

/// Une source abîmée ne fait pas échouer l'inventaire : elle est nommée, et ce que rien d'autre
/// ne cite devient « inconnu ».
#[test]
fn a_damaged_version_chunk_is_named_not_fatal() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let lost = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Notes", doc(vec![image(&photo, "")]));
    b.store.create_version(&page, VersionOrigin::Manual, None).unwrap();
    b.store
        .conn
        .execute("UPDATE version_chunks SET data = x'01ffff' WHERE page_id = ?1", [&page])
        .unwrap();
    let inventory = b.inventory();
    assert_eq!(inventory.unreadable.len(), 1);
    let damaged = &inventory.unreadable[0];
    assert_eq!(
        (damaged.place, damaged.page_id.as_str(), damaged.title.as_str()),
        (CitationPlace::Version, page.as_str(), "Notes")
    );
    assert!(!damaged.reason.is_empty());
    assert_eq!(b.of(&photo).status, CITED, "la page la cite toujours");
    assert_eq!(
        b.of(&lost).status,
        AttachmentStatus::Unknown,
        "la version abîmée la citait peut-être"
    );
}

#[test]
fn an_undecipherable_journal_entry_is_named_not_fatal() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let entry = journal_entry(&b, &sound);
    // Contenu scellé abîmé (une lettre changée dans le chiffré) : l'entrée ne s'ouvre plus.
    let raw: String = b
        .store
        .conn
        .query_row("SELECT content FROM pages WHERE id = ?1", [&entry], |r| r.get(0))
        .unwrap();
    let mut sealed: Value = serde_json::from_str(&raw).unwrap();
    let data = sealed["$sealed"]["data"].as_str().unwrap().to_owned();
    let flipped = if data.starts_with('A') { "B" } else { "A" };
    sealed["$sealed"]["data"] = Value::String(format!("{flipped}{}", &data[1..]));
    b.store
        .conn
        .execute(
            "UPDATE pages SET content = ?2 WHERE id = ?1",
            [&entry, &sealed.to_string()],
        )
        .unwrap();
    let inventory = b.inventory();
    assert_eq!(inventory.unreadable.len(), 1);
    assert_eq!(inventory.unreadable[0].place, CitationPlace::Page);
    assert_eq!(inventory.unreadable[0].page_id, entry);
    assert_eq!(b.of(&sound).status, AttachmentStatus::Unknown);
}

/// Le délai vaut 7 jours, et un fichier sans date n'est jamais dit orphelin (son âge n'est pas
/// connu).
#[test]
fn the_delay_is_seven_days_and_a_file_without_date_is_never_orphan() {
    assert_eq!(ORPHAN_AFTER_DAYS, 7);
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let at = |days: i64| {
        let now = Utc::now() + chrono::Duration::days(days);
        b.store.attachment_inventory_at(b.dir.path(), now).unwrap().files[0].status
    };
    assert_eq!(at(6), AttachmentStatus::Recent);
    assert_eq!(at(8), AttachmentStatus::Orphan);
    let _ = photo;
    let settled = Utc::now();
    let long_ago = Some(settled - chrono::Duration::days(400));
    assert_eq!(status_of(0, 0, false, long_ago, settled), AttachmentStatus::Orphan);
    assert_eq!(status_of(0, 0, false, None, settled), AttachmentStatus::Recent);
    assert_eq!(status_of(0, 0, true, None, settled), AttachmentStatus::Unknown);
    assert_eq!(status_of(0, 1, true, long_ago, settled), AttachmentStatus::Kept);
    assert_eq!(status_of(1, 1, false, long_ago, settled), AttachmentStatus::Cited);
}

/// Sonde P4 : un fichier ancien qui perd sa dernière citation, sans version pour le garder, est
/// orphelin aussitôt. Le cœur ne sait pas depuis quand rien ne le cite ; la vue ne le prétend
/// pas, et M2.3 devra dater la première fois qu'il a été vu sans citation (`ARCHITECTURE.md`).
#[test]
fn an_old_file_that_just_lost_its_citation_is_orphan_at_once() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "P", doc(vec![image(&photo, "")]));
    b.write(&page, doc(vec![paragraph("plus d'image")]));
    b.store.conn.execute("DELETE FROM page_versions", []).unwrap();
    b.store.conn.execute("DELETE FROM version_chunks", []).unwrap();
    assert_eq!(b.of(&photo).status, AttachmentStatus::Orphan);
}

/// Sonde P5 : une page synchronisée, supprimée pour de bon, laisse son état Yjs en base
/// (`drop_unsynced_orphan_states` ne retire que ce qu'aucun coffre n'a vu) : sa pièce jointe reste
/// « gardée » par cet état détaché, sans fin. Question laissée à M2.3 (`ARCHITECTURE.md`).
#[test]
fn the_yjs_state_of_a_page_deleted_for_good_still_keeps_its_files() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Partie", doc(vec![paragraph("x")]));
    let update = crate::ydoc::seed(&doc(vec![paragraph("x"), image(&photo, "")]), 9);
    b.store.apply_remote_doc(&page, &update).unwrap();
    b.store
        .set_setting(crate::ydoc::CURSORS_KEY, &json!({ "d": 1 }))
        .unwrap();
    b.store.trash_page(&page).unwrap();
    b.store.trash_delete(&page).unwrap();
    assert_eq!(
        b.places(&photo),
        (AttachmentStatus::Kept, vec![CitationPlace::Detached])
    );
}

/// Contenu scellé d'une version ou d'une branche de corbeille rendu indéchiffrable : une lettre
/// changée dans le chiffré.
fn flip_sealed(raw: &str) -> String {
    let mut sealed: Value = serde_json::from_str(raw).unwrap();
    let data = sealed["$sealed"]["data"].as_str().unwrap().to_owned();
    let flipped = if data.starts_with('A') { "B" } else { "A" };
    sealed["$sealed"]["data"] = Value::String(format!("{flipped}{}", &data[1..]));
    sealed.to_string()
}

/// Une version scellée indéchiffrable, seule à citer un fichier : nommée, et le fichier
/// « inconnu », jamais orphelin.
#[test]
fn an_undecipherable_sealed_version_is_named_and_keeps_its_file_unknown() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let entry = journal_entry(&b, &sound);
    b.store.create_version(&entry, VersionOrigin::Manual, None).unwrap();
    // L'entrée ne cite plus le son : seule la version le garde.
    b.write(&entry, doc(vec![paragraph("Plus de son")]));
    assert_eq!(b.places(&sound), (AttachmentStatus::Kept, vec![CitationPlace::Version]));
    let chunks: Vec<(Vec<u8>, Vec<u8>)> = b
        .store
        .conn
        .prepare("SELECT hash, data FROM version_chunks WHERE page_id = ?1")
        .unwrap()
        .query_map([&entry], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<rusqlite::Result<_>>()
        .unwrap();
    let mut damaged = 0;
    for (hash, data) in chunks {
        let text = crate::versions::unpack(&data).unwrap();
        if crate::journal::is_sealed_raw(&text) {
            let mut raw = vec![0u8];
            raw.extend_from_slice(flip_sealed(&text).as_bytes());
            b.store
                .conn
                .execute(
                    "UPDATE version_chunks SET data = ?3 WHERE page_id = ?1 AND hash = ?2",
                    rusqlite::params![entry, hash, raw],
                )
                .unwrap();
            damaged += 1;
        }
    }
    assert!(damaged >= 1);
    let inventory = b.inventory();
    assert!(
        inventory
            .unreadable
            .iter()
            .any(|u| u.place == CitationPlace::Version && u.page_id == entry),
        "{:?}",
        inventory.unreadable
    );
    assert_eq!(b.of(&sound).status, AttachmentStatus::Unknown);
}

/// Une branche de corbeille dont l'entrée scellée est indéchiffrable, seule à citer un fichier.
#[test]
fn an_undecipherable_trashed_entry_is_named_and_keeps_its_file_unknown() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let entry = journal_entry(&b, &sound);
    b.store.trash_page(&entry).unwrap();
    // Pas de version : seule la corbeille cite le son.
    b.store.conn.execute("DELETE FROM page_versions", []).unwrap();
    b.store.conn.execute("DELETE FROM version_chunks", []).unwrap();
    assert_eq!(b.places(&sound), (AttachmentStatus::Kept, vec![CitationPlace::Trash]));
    let payload: String = b
        .store
        .conn
        .query_row("SELECT payload FROM trash WHERE page_id = ?1", [&entry], |r| r.get(0))
        .unwrap();
    let mut value: Value = serde_json::from_str(&payload).unwrap();
    let content = value["pages"][0]["content"].as_str().unwrap().to_owned();
    value["pages"][0]["content"] = Value::String(flip_sealed(&content));
    b.store
        .conn
        .execute(
            "UPDATE trash SET payload = ?2 WHERE page_id = ?1",
            [&entry, &value.to_string()],
        )
        .unwrap();
    let inventory = b.inventory();
    assert_eq!(inventory.unreadable.len(), 1, "{:?}", inventory.unreadable);
    assert_eq!(inventory.unreadable[0].place, CitationPlace::Trash);
    assert_eq!(b.of(&sound).status, AttachmentStatus::Unknown);
}

/// Seule une source abîmée est rangée comme telle ; une erreur de la base ou du disque ne dit rien
/// de la source et fait échouer l'inventaire (relecture, point 4).
#[test]
fn only_damage_is_an_unreadable_source() {
    assert!(is_damage(&CoreError::VersionCorrupt("morceau".into())));
    assert!(is_damage(&CoreError::JournalCorrupt));
    assert!(is_damage(&CoreError::CorruptContent("p".into())));
    assert!(is_damage(&CoreError::Serde(
        serde_json::from_str::<Value>("{").unwrap_err()
    )));
    assert!(!is_damage(&CoreError::Database(rusqlite::Error::QueryReturnedNoRows)));
    assert!(!is_damage(&CoreError::VersionNotFound("v".into())));
    assert!(!is_damage(&CoreError::JournalLocked("e".into())));
    assert!(!is_damage(&CoreError::AttachmentFolder(std::io::Error::other(
        "disque"
    ))));
}

// ------------------------------------------------------------------------------------------
// Nettoyage (M2.3) : rien de ce qui est cité, gardé, récent ou inconnu ne part

/// Date d'une mise de côté dans ces essais : passé le délai des fichiers récents.
fn settled() -> DateTime<Utc> {
    Utc::now() + chrono::Duration::days(ORPHAN_AFTER_DAYS + 1)
}

/// Date d'un retrait : passé le délai de la mise de côté faite à [`settled`].
fn due() -> DateTime<Utc> {
    settled() + chrono::Duration::days(ASIDE_DAYS)
}

impl Bench {
    fn set_aside(&self, ids: &[&String]) -> cleanup::AsideReport {
        let ids: Vec<String> = ids.iter().map(|id| (*id).clone()).collect();
        self.store
            .attachments_set_aside_at(self.dir.path(), &ids, settled())
            .unwrap()
    }

    fn purge(&self) -> cleanup::PurgeReport {
        self.store.attachments_purge_due_at(self.dir.path(), due()).unwrap()
    }

    fn exists(&self, id: &str) -> bool {
        self.dir.path().join(id).exists()
    }

    /// Note `id` mise de côté sans passer par l'inventaire, comme si elle avait été orpheline
    /// au moment du choix.
    fn force_aside(&self, id: &str) {
        self.store
            .conn
            .execute(
                "INSERT INTO attachments_aside (id, aside_at, received) VALUES (?1, ?2, 0)",
                params![id, settled().to_rfc3339()],
            )
            .unwrap();
    }

    /// Ni la mise de côté ni le retrait ne la touchent : refusée au choix, et, mise de côté de
    /// force, gardée à l'échéance.
    fn assert_never_removed(&self, id: &String) {
        let report = self.set_aside(&[id]);
        assert!(report.ids.is_empty(), "{id} mise de côté");
        assert_eq!(report.refused, vec![id.clone()]);
        self.force_aside(id);
        let purged = self.purge();
        assert!(!purged.removed.contains(id), "{id} retirée");
        assert!(self.exists(id), "{id} effacée du disque");
    }
}

use rusqlite::params;

#[test]
fn an_orphan_is_set_aside_then_removed_at_the_due_date() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    let report = b.set_aside(&[&lost]);
    assert_eq!(report.ids, vec![lost.clone()]);
    assert_eq!(report.bytes, lost.len() as u64);
    let aside_at = b.store.attachments_aside_map().unwrap()[&lost].at;
    assert_eq!(report.until, aside_at + chrono::Duration::days(30));
    assert!(report.refused.is_empty());
    // Le fichier ne bouge pas pendant le délai : la vue le dit mis de côté.
    let found = b.of(&lost);
    assert_eq!(found.status, AttachmentStatus::Orphan);
    let aside = found.aside.expect("mise de côté");
    assert_eq!((aside.until, aside.received), (report.until, false));
    assert_eq!(b.inventory().aside_days, 30);
    // Un jour avant l'échéance : rien ne part, aucun calcul.
    let early = b
        .store
        .attachments_purge_due_at(b.dir.path(), due() - chrono::Duration::days(1))
        .unwrap();
    assert_eq!(early, cleanup::PurgeReport::default());
    assert!(b.exists(&lost));
    // À l'échéance : retirée du disque, notée pour la synchronisation, plus mise de côté.
    let purged = b.purge();
    assert_eq!(purged.removed, vec![lost.clone()]);
    assert_eq!(purged.bytes, lost.len() as u64);
    assert!(!b.exists(&lost));
    assert!(b.store.attachments_aside_map().unwrap().is_empty());
    let published = b.store.attachments_removed_published(due()).unwrap();
    assert_eq!(published.len(), 1);
    assert_eq!(published[0].id, lost);
    assert_eq!(b.store.attachments_vault_pending().unwrap(), vec![lost.clone()]);
    b.store.attachments_vault_cleared(std::slice::from_ref(&lost)).unwrap();
    assert!(b.store.attachments_vault_pending().unwrap().is_empty());
    // Oublié du coffre au bout de 180 jours.
    let later = due() + chrono::Duration::days(cleanup::REMOVALS_KEPT_DAYS + 1);
    assert!(b.store.attachments_removed_published(later).unwrap().is_empty());
}

#[test]
fn restoring_cancels_the_removal() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    b.set_aside(&[&lost]);
    assert_eq!(b.store.attachments_restore(std::slice::from_ref(&lost)).unwrap(), 1);
    assert!(b.of(&lost).aside.is_none());
    assert_eq!(b.purge(), cleanup::PurgeReport::default());
    assert!(b.exists(&lost));
}

#[test]
fn a_file_cited_again_during_the_delay_stays() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    b.set_aside(&[&photo]);
    // Collée de nouveau dans une page pendant le délai.
    b.page(PageKind::Document, "Retour", doc(vec![image(&photo, "")]));
    let purged = b.purge();
    assert_eq!((purged.kept, purged.removed), (vec![photo.clone()], vec![]));
    assert!(b.exists(&photo));
    assert!(b.of(&photo).aside.is_none(), "elle quitte la liste");
}

/// La vue a montré une orpheline ; une page la cite avant la confirmation : le cœur la refuse.
#[test]
fn a_page_saved_between_the_view_and_the_confirmation_keeps_its_file() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    assert_eq!(b.of(&photo).status, AttachmentStatus::Orphan);
    b.page(PageKind::Document, "Entre-temps", doc(vec![image(&photo, "")]));
    let report = b.set_aside(&[&photo]);
    assert!(report.ids.is_empty());
    assert_eq!(report.refused, vec![photo.clone()]);
}

#[test]
fn a_file_cited_by_a_page_is_never_removed() {
    let b = Bench::new();
    let photo = b.file(&uuid("jpg"));
    b.page(PageKind::Document, "Voyage", doc(vec![image(&photo, "")]));
    b.assert_never_removed(&photo);
}

#[test]
fn a_file_cited_by_a_row_is_never_removed() {
    let b = Bench::new();
    let quote = b.file(&uuid("pdf"));
    database(
        &b,
        vec![json!({ "id": "r1", "cells": { "t": "A", "f": [{ "ref": quote, "name": "q.pdf" }] } })],
    );
    b.assert_never_removed(&quote);
}

#[test]
fn a_file_cited_by_a_setting_a_space_or_the_draft_is_never_removed() {
    let b = Bench::new();
    let decor = b.file(&uuid("svg"));
    let icon = b.file(&uuid("png"));
    let sound = b.file(&uuid("webm"));
    b.store
        .set_setting("decor.library", &json!([{ "id": decor, "name": "Fougère" }]))
        .unwrap();
    b.store
        .create_space(crate::spaces::NewSpace {
            name: "Atelier".into(),
            icon: Some(icon.clone()),
            color: None,
        })
        .unwrap();
    b.store.set_setting(QUICK_NOTE_DRAFT_KEY, &json!([sound])).unwrap();
    for id in [&decor, &icon, &sound] {
        b.assert_never_removed(id);
    }
}

#[test]
fn a_file_kept_by_a_version_is_never_removed() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Notes", doc(vec![image(&photo, "")]));
    b.store.create_version(&page, VersionOrigin::Manual, None).unwrap();
    b.write(&page, doc(vec![paragraph("Sans l'image")]));
    assert_eq!(b.of(&photo).status, AttachmentStatus::Kept);
    b.assert_never_removed(&photo);
}

#[test]
fn a_file_kept_by_the_trash_is_never_removed() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Plans", doc(vec![image(&photo, "")]));
    b.store.trash_page(&page).unwrap();
    assert_eq!(b.of(&photo).status, AttachmentStatus::Kept);
    b.assert_never_removed(&photo);
}

#[test]
fn a_file_kept_by_the_quarantine_or_a_detached_state_is_never_removed() {
    let b = Bench::new();
    let quarantined = b.file(&uuid("png"));
    let detached = b.file(&uuid("png"));
    b.store
        .conn
        .execute(
            "INSERT INTO pages_quarantine (page_id, content, error, quarantined_at) VALUES ('p', ?1, 'illisible', '')",
            [format!("{{\"attachment\":\"{quarantined}\"")],
        )
        .unwrap();
    let update = crate::ydoc::seed(&doc(vec![image(&detached, "")]), 42);
    b.store.apply_remote_doc("page-pas-encore-recue", &update).unwrap();
    for id in [&quarantined, &detached] {
        assert_eq!(b.of(id).status, AttachmentStatus::Kept);
        b.assert_never_removed(id);
    }
}

#[test]
fn a_recent_file_is_never_set_aside() {
    let b = Bench::new();
    let fresh = b.file(&uuid("png"));
    let report = b
        .store
        .attachments_set_aside_at(b.dir.path(), std::slice::from_ref(&fresh), Utc::now())
        .unwrap();
    assert_eq!((report.ids.len(), report.refused.clone()), (0, vec![fresh.clone()]));
    assert!(b.store.attachments_aside_map().unwrap().is_empty());
}

#[test]
fn nothing_leaves_while_the_journal_is_locked() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let lost = b.file(&uuid("png"));
    journal_entry(&b, &sound);
    // Journal ouvert : l'orpheline est mise de côté.
    assert_eq!(b.set_aside(&[&lost]).ids, vec![lost.clone()]);
    b.store.journal_lock().unwrap();
    // Verrouillé : rien n'est choisi, et l'échéance passée, rien ne part.
    let other = b.file(&uuid("png"));
    assert_eq!(b.set_aside(&[&other]).refused, vec![other.clone()]);
    let purged = b.purge();
    assert_eq!(purged.waiting, vec![lost.clone()]);
    assert!(b.exists(&lost));
    // Ouvert de nouveau : le retrait se fait.
    b.store.journal_unlock(PASSPHRASE).unwrap();
    assert_eq!(b.purge().removed, vec![lost.clone()]);
    assert!(!b.exists(&lost));
}

#[test]
fn nothing_leaves_while_a_source_is_damaged() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let lost = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Notes", doc(vec![image(&photo, "")]));
    b.store.create_version(&page, VersionOrigin::Manual, None).unwrap();
    b.store
        .conn
        .execute("UPDATE version_chunks SET data = x'01ffff' WHERE page_id = ?1", [&page])
        .unwrap();
    assert_eq!(b.set_aside(&[&lost]).refused, vec![lost.clone()]);
    b.force_aside(&lost);
    assert_eq!(b.purge().waiting, vec![lost.clone()]);
    assert!(b.exists(&lost));
}

#[test]
fn a_file_with_another_name_is_never_removed() {
    let b = Bench::new();
    let cover = b.file("couverture-page.jpg");
    let report = b.set_aside(&[&cover]);
    assert_eq!(report.refused, vec![cover.clone()]);
    b.force_aside(&cover);
    let purged = b.purge();
    assert_eq!((purged.kept, purged.removed), (vec![cover.clone()], vec![]));
    assert!(b.exists(&cover));
    assert!(b.store.attachments_removed_published(due()).unwrap().is_empty());
}

#[test]
fn a_file_already_gone_is_noted_removed() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    b.set_aside(&[&lost]);
    std::fs::remove_file(b.dir.path().join(&lost)).unwrap();
    let purged = b.purge();
    assert_eq!((purged.removed, purged.bytes), (vec![lost.clone()], 0));
}

#[test]
fn a_received_removal_is_applied_once() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let lost = b.file(&uuid("png"));
    let unsure = b.file(&uuid("png"));
    b.page(PageKind::Document, "Garde", doc(vec![image(&photo, "")]));
    let ids = vec![photo.clone(), lost.clone()];
    let holds = b.store.attachment_holds(&ids).unwrap();
    assert_eq!(holds.of(&photo), Some(true));
    assert_eq!(holds.of(&lost), Some(false));
    let put = b.store.attachments_apply_removals(&ids, &holds, settled()).unwrap();
    assert_eq!(put, vec![lost.clone()]);
    assert!(b.of(&lost).aside.as_ref().is_some_and(|a| a.received));
    assert!(b.of(&photo).aside.is_none());
    let seen = b.store.attachments_removals_seen().unwrap();
    assert!(seen.contains(&photo) && seen.contains(&lost));
    // Inconnue : rien n'est noté, elle sera revue.
    let unknown = cleanup::Holds {
        held: Default::default(),
        unread: true,
    };
    assert_eq!(unknown.of(&unsure), None);
    let put = b
        .store
        .attachments_apply_removals(std::slice::from_ref(&unsure), &unknown, settled())
        .unwrap();
    assert!(put.is_empty());
    assert!(!b.store.attachments_removals_seen().unwrap().contains(&unsure));
    assert!(b.of(&unsure).aside.is_none());
}

#[test]
fn holds_see_files_missing_from_the_disk() {
    let b = Bench::new();
    let elsewhere = uuid("png");
    b.page(PageKind::Document, "Cite", doc(vec![image(&elsewhere, "")]));
    let nobody = uuid("png");
    let holds = b.store.attachment_holds(&[elsewhere.clone(), nobody.clone()]).unwrap();
    assert_eq!((holds.of(&elsewhere), holds.of(&nobody)), (Some(true), Some(false)));
}

/// L'empreinte suit la liste en attente et les clés du journal ouvertes ; le reste (pages
/// envoyées ou reçues, délai) est décidé par la synchronisation.
#[test]
fn the_holds_stamp_follows_the_pending_list_and_the_journal() {
    let b = Bench::new();
    let pending = vec![uuid("png")];
    let before = b.store.attachment_holds_stamp(&pending).unwrap();
    assert_eq!(before, b.store.attachment_holds_stamp(&pending).unwrap());
    assert_ne!(before, b.store.attachment_holds_stamp(&[uuid("png")]).unwrap());
    let sound = b.file(&uuid("m4a"));
    journal_entry(&b, &sound);
    let open = b.store.attachment_holds_stamp(&pending).unwrap();
    assert_ne!(before, open, "clé du journal ouverte");
    b.store.journal_lock().unwrap();
    assert_eq!(before, b.store.attachment_holds_stamp(&pending).unwrap());
}

// ------------------------------------------------------------------------------------------
// Relecture de la PR 543 : sondes et mutations devenues des essais

impl Bench {
    /// Mise de côté notée à une date donnée (texte libre : une date illisible aussi).
    fn force_aside_at(&self, id: &str, at: &str) {
        self.store
            .conn
            .execute(
                "INSERT INTO attachments_aside (id, aside_at, received) VALUES (?1, ?2, 0)",
                params![id, at],
            )
            .unwrap();
    }

    /// Date du fichier reculée de `days` jours (le fichier de l'essai vient d'être écrit).
    fn age(&self, id: &str, days: u64) {
        let file = std::fs::OpenOptions::new()
            .write(true)
            .open(self.dir.path().join(id))
            .unwrap();
        let at = std::time::SystemTime::now() - std::time::Duration::from_secs(days * 86_400);
        file.set_modified(at).unwrap();
    }
}

/// Sonde 1 : un fichier absent du disque à l'échéance, qu'une page cite de nouveau, n'est pas noté
/// retiré (sa copie du coffre est peut-être la seule qui reste).
#[test]
fn a_missing_file_that_a_page_cites_again_is_not_noted_removed() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let other = b.file(&uuid("png"));
    b.page(PageKind::Document, "Autre", doc(vec![image(&other, "")]));
    b.set_aside(&[&photo]);
    b.page(PageKind::Document, "Cite encore", doc(vec![image(&photo, "")]));
    std::fs::remove_file(b.dir.path().join(&photo)).unwrap();
    let purged = b.purge();
    assert_eq!((purged.kept, purged.removed), (vec![photo.clone()], vec![]));
    assert!(b.store.attachments_vault_pending().unwrap().is_empty());
    assert!(
        b.store.attachments_aside_map().unwrap().is_empty(),
        "elle quitte la liste"
    );
}

/// Variante : dossier des pièces jointes introuvable. Rien n'est lu sur le disque : seul ce qui
/// cite chaque identifiant décide.
#[test]
fn a_missing_folder_decides_by_what_cites_each_file() {
    let b = Bench::new();
    let cited = b.file(&uuid("png"));
    let free = b.file(&uuid("png"));
    b.set_aside(&[&cited, &free]);
    b.page(PageKind::Document, "Cite", doc(vec![image(&cited, "")]));
    std::fs::remove_dir_all(b.dir.path()).unwrap();
    let purged = b.purge();
    assert_eq!(purged.kept, vec![cited.clone()]);
    assert_eq!(purged.removed, vec![free.clone()]);
    assert_eq!(b.store.attachments_vault_pending().unwrap(), vec![free]);
}

/// Absente du disque, et une source n'a pas été lue : elle attend.
#[test]
fn a_missing_file_waits_while_the_journal_is_locked() {
    let b = Bench::new();
    let sound = b.file(&uuid("m4a"));
    let lost = b.file(&uuid("png"));
    journal_entry(&b, &sound);
    b.set_aside(&[&lost]);
    std::fs::remove_file(b.dir.path().join(&lost)).unwrap();
    b.store.journal_lock().unwrap();
    let purged = b.purge();
    assert_eq!((purged.waiting, purged.removed), (vec![lost.clone()], vec![]));
}

/// Sonde 2 : un import qui retrouve une image mise de côté et échue (même contenu, même
/// identifiant) lui redonne une date récente ; le retrait, qui passe entre l'écriture des images
/// et celle des pages, ne l'efface pas. Horloge réelle : mise de côté et fichier vieillis.
#[test]
fn an_import_reusing_an_image_set_aside_keeps_it_until_its_page_is_written() {
    let b = Bench::new();
    let data = b"octets d'une image importee".to_vec();
    let id = crate::import::images::image_attachment_id(&data, "photo.png");
    assert!(crate::import::copy_attachment(b.dir.path(), &id, &mut &data[..]).unwrap());
    b.age(&id, 60);
    let long_ago = (Utc::now() - chrono::Duration::days(ASIDE_DAYS + 1)).to_rfc3339();
    b.force_aside_at(&id, &long_ago);
    // Sans import, elle partirait maintenant.
    let report_before = b.store.attachment_inventory(b.dir.path()).unwrap();
    assert_eq!(report_before.files[0].status, AttachmentStatus::Orphan);
    // L'import la retrouve : pas réécrite, mais datée de maintenant.
    assert!(!crate::import::copy_attachment(b.dir.path(), &id, &mut &data[..]).unwrap());
    let purged = b.store.attachments_purge_due(b.dir.path()).unwrap();
    assert_eq!((purged.waiting, purged.removed), (vec![id.clone()], vec![]));
    b.page(PageKind::Document, "Importée", doc(vec![image(&id, "")]));
    assert!(b.exists(&id));
    // Au retrait suivant, citée : elle quitte la liste.
    assert_eq!(b.store.attachments_purge_due(b.dir.path()).unwrap().kept, vec![id]);
}

/// La date reposée par `copy_attachment` est relue juste avant d'effacer : un import qui reprend
/// le fichier après le calcul de l'inventaire le garde aussi.
#[test]
fn a_file_reused_after_the_inventory_is_read_again_before_removal() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    b.age(&lost, 60);
    let long_ago = (Utc::now() - chrono::Duration::days(ASIDE_DAYS + 1)).to_rfc3339();
    b.force_aside_at(&lost, &long_ago);
    assert!(super::cleanup::tests_settled_file(
        &b.dir.path().join(&lost),
        Utc::now()
    ));
    b.age(&lost, 0);
    assert!(!super::cleanup::tests_settled_file(
        &b.dir.path().join(&lost),
        Utc::now() - chrono::Duration::days(ORPHAN_AFTER_DAYS)
    ));
}

/// Mutation M7 : une source abîmée rend inconnu ce que rien d'autre ne cite, pour les
/// identifiants absents du disque comme pour l'inventaire.
#[test]
fn holds_see_a_damaged_source() {
    let b = Bench::new();
    let photo = b.file(&uuid("png"));
    let page = b.page(PageKind::Document, "Notes", doc(vec![image(&photo, "")]));
    b.store.create_version(&page, VersionOrigin::Manual, None).unwrap();
    b.store
        .conn
        .execute("UPDATE version_chunks SET data = x'01ffff' WHERE page_id = ?1", [&page])
        .unwrap();
    let elsewhere = uuid("png");
    let holds = b.store.attachment_holds(std::slice::from_ref(&elsewhere)).unwrap();
    assert!(holds.unread);
    assert_eq!(holds.of(&elsewhere), None);
}

/// Mutation M10 : un fichier qui ne s'efface pas reste mis de côté, et n'est pas noté retiré.
#[cfg(unix)]
#[test]
fn a_file_that_cannot_be_deleted_waits() {
    use std::os::unix::fs::PermissionsExt;
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    b.set_aside(&[&lost]);
    std::fs::set_permissions(b.dir.path(), std::fs::Permissions::from_mode(0o555)).unwrap();
    let purged = b.purge();
    std::fs::set_permissions(b.dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!((purged.waiting, purged.removed), (vec![lost.clone()], vec![]));
    assert!(b.exists(&lost));
    assert!(b.store.attachments_vault_pending().unwrap().is_empty());
    assert!(b.of(&lost).aside.is_some());
}

/// Mutation M11 : une date de mise de côté illisible compte comme aujourd'hui, jamais comme
/// très ancienne.
#[test]
fn an_unreadable_aside_date_never_makes_a_file_due() {
    let b = Bench::new();
    let lost = b.file(&uuid("png"));
    b.force_aside_at(&lost, "pas une date");
    let when = due();
    let purged = b.store.attachments_purge_due_at(b.dir.path(), when).unwrap();
    assert_eq!(purged, cleanup::PurgeReport::default());
    assert!(b.exists(&lost));
    // Reposée à la date du retrait : le délai part de là.
    assert_eq!(b.store.attachments_aside_map().unwrap()[&lost].at, when);
    let later = b
        .store
        .attachments_purge_due_at(b.dir.path(), when + chrono::Duration::days(ASIDE_DAYS))
        .unwrap();
    assert_eq!(later.removed, vec![lost]);
}

#[test]
fn copy_attachment_refreshes_the_date_of_a_reused_file() {
    let b = Bench::new();
    let id = b.file(&uuid("png"));
    b.age(&id, 60);
    assert!(!crate::import::copy_attachment(b.dir.path(), &id, &mut &b"autre"[..]).unwrap());
    let modified: DateTime<Utc> = std::fs::metadata(b.dir.path().join(&id))
        .unwrap()
        .modified()
        .unwrap()
        .into();
    assert!(Utc::now() - modified < chrono::Duration::minutes(1));
    // Le contenu n'est pas réécrit.
    assert_eq!(std::fs::read(b.dir.path().join(&id)).unwrap(), id.as_bytes());
}
