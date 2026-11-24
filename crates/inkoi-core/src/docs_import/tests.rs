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
