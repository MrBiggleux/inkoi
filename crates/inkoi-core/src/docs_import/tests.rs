//! Documents Google Docs fictifs : un `.docx` seul et un ZIP Takeout de Drive avec un dossier.

use std::collections::HashSet;
use std::io::{Cursor, Write};

use serde_json::Value;

use super::*;
use crate::docx::tests::{docx, p};
use crate::SqliteStore;

fn heading(text: &str) -> String {
    format!("<w:p><w:pPr><w:pStyle w:val=\"Titre1\"/></w:pPr><w:r><w:t>{text}</w:t></w:r></w:p>")
}

fn compte_rendu() -> Vec<u8> {
    let core = r#"<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Compte rendu</dc:title></cp:coreProperties>"#;
    docx(
        &format!(
            "{}{}{}",
            p("Compte rendu"),
            heading("Décisions"),
            p("On garde le plan.")
        ),
        &[("docProps/core.xml", core)],
    )
}

fn takeout() -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, data) in [
        ("Takeout/Drive/Projets/Plan.docx", docx(&p("Étapes"), &[])),
        ("Takeout/Drive/Projets/~$Plan.docx", b"verrou".to_vec()),
        ("Takeout/Drive/photo.jpg", b"image".to_vec()),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(&data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn types(content: &Value) -> Vec<String> {
    content["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["type"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn importe_des_documents_et_un_zip_takeout() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = vec![
        ("Compte rendu.docx".to_owned(), compte_rendu()),
        ("takeout-001.zip".to_owned(), takeout()),
    ];
    let report = plan(&files, &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Google Docs")
        .unwrap();
    // Deux documents et le dossier « Projets ».
    assert_eq!(report.pages, 3, "{report:#?}");
    let pages = store.list_pages().unwrap();
    let cr = pages.iter().find(|p| p.title == "Compte rendu").unwrap();
    let content = store.get_page(&cr.id).unwrap().content;
    // Le titre répété en tête est retiré, le style de titre devient un titre.
    assert_eq!(types(&content), ["heading", "paragraph"], "{content}");
    assert_eq!(content["content"][0]["attrs"]["level"], 1);

    let projets = pages.iter().find(|p| p.title == "Projets").unwrap();
    let plan_page = pages.iter().find(|p| p.title == "Plan").unwrap();
    assert_eq!(plan_page.parent_id.as_deref(), Some(projets.id.as_str()));

    // Second import : rien de nouveau.
    let existing: HashSet<String> = store.list_pages().unwrap().into_iter().map(|p| p.id).collect();
    let again = plan(&files, &existing)
        .unwrap()
        .commit(&store, dir.path(), "Importé de Google Docs")
        .unwrap();
    assert_eq!(again.pages, 0, "{again:#?}");
    assert_eq!(again.skipped, 2, "{again:#?}");
}

#[test]
fn refuse_sans_document() {
    let files = vec![("notes.txt".to_owned(), b"texte".to_vec())];
    assert!(matches!(plan(&files, &HashSet::new()), Err(NotionError::NotAnExport)));
}

#[test]
fn image_d_un_document_en_piece_jointe() {
    use crate::import::images::check;

    let svg = "<svg xmlns='http://www.w3.org/2000/svg' width='40' height='20'><rect width='40' height='20'/></svg>";
    let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.svg"/></Relationships>"#;
    let drawing = r#"<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Image 1" descr="Schéma du port"/><a:graphic><a:graphicData><a:blip r:embed="rId7"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#;
    let document = |title: &str| {
        docx(
            &format!("{}{}{}", p(title), drawing, p("Après l'image.")),
            &[("word/_rels/document.xml.rels", rels), ("word/media/image1.svg", svg)],
        )
    };
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = vec![
        ("Plan du port.docx".to_owned(), document("Un")),
        ("Autre plan.docx".to_owned(), document("Deux")),
    ];
    let report = plan(&files, &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Google Docs")
        .unwrap();
    assert_eq!(report.pages, 2, "{report:#?}");
    let pages = store.list_pages().unwrap();
    let mut ids = Vec::new();
    for title in ["Plan du port", "Autre plan"] {
        let page = pages.iter().find(|p| p.title == title).unwrap();
        let content = store.get_page(&page.id).unwrap().content;
        let image = content["content"]
            .as_array()
            .unwrap()
            .iter()
            .find(|block| block["type"] == "image")
            .unwrap_or_else(|| panic!("{content}"));
        // Citée par son nœud, sans `data:` dans le contenu, et la page au schéma 2 (ADR 0020).
        let id = check::attached(image);
        assert!(id.ends_with(".svg"), "{id}");
        assert_eq!(image["attrs"]["alt"], "Schéma du port");
        assert!(!content.to_string().contains("data:"), "{content}");
        assert_eq!(std::fs::read_to_string(dir.path().join(id)).unwrap(), svg);
        check::schema_2(&store, &page.id);
        ids.push(id.to_owned());
    }
    // La même image dans deux documents : une seule pièce jointe.
    assert_eq!(ids[0], ids[1]);
    assert_eq!(report.attachments, 1, "{report:#?}");
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
}

/// Photo d'un document Word, avec sa position GPS : jointe sans ses métadonnées (ADR 0020 §2).
#[test]
fn photo_d_un_document_sans_ses_metadonnees() {
    use crate::import::images::check;

    let rels = r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.jpeg"/></Relationships>"#;
    let drawing = r#"<w:p><w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:docPr id="1" name="Image 1" descr="Plage"/><a:graphic><a:graphicData><a:blip r:embed="rId7"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"#;
    let document = crate::docx::tests::docx_with(
        &format!("{}{}", p("Vacances"), drawing),
        &[("word/_rels/document.xml.rels", rels)],
        &[("word/media/image1.jpeg", check::GPS_JPEG)],
    );
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(&[("Vacances.docx".to_owned(), document)], &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Word")
        .unwrap();
    assert!(report.issues.is_empty(), "{report:#?}");
    let pages = store.list_pages().unwrap();
    let page = pages.iter().find(|p| p.title == "Vacances").unwrap();
    let content = store.get_page(&page.id).unwrap().content;
    let image = content["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|block| block["type"] == "image")
        .unwrap_or_else(|| panic!("{content}"));
    check::cleaned(dir.path(), check::attached(image), check::CLEAN_JPEG);
    assert_eq!(image["attrs"]["ratio"], 1.5);
}
