//! Export Evernote fictif : deux carnets, cases à cocher, image désignée par son empreinte,
//! fichier joint, texte chiffré, étiquettes et dates.

use std::collections::HashSet;

use base64::Engine;
use md5::{Digest, Md5};
use serde_json::Value;

use super::*;
use crate::SqliteStore;

/// Plus petit PNG valable (1 × 1).
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8,
    6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89,
];

fn enex(notes: &str) -> Vec<u8> {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE en-export SYSTEM \"http://xml.evernote.com/pub/evernote-export4.dtd\">\n<en-export export-date=\"20261120T100000Z\" application=\"Evernote\" version=\"10\">{notes}</en-export>"
    )
    .into_bytes()
}

fn courses() -> Vec<u8> {
    let png = base64::engine::general_purpose::STANDARD.encode(PNG);
    let hash = format!("{:x}", Md5::digest(PNG));
    enex(&format!(
        r#"<note><title>Courses &amp; recettes</title>
<content><![CDATA[<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE en-note SYSTEM "http://xml.evernote.com/pub/enml2.dtd"><en-note><div><b>Pour samedi</b></div><div><en-todo checked="true"/>Farine</div><div><en-todo/>Œufs</div><div><br/></div><div>Photo : <en-media hash="{hash}" type="image/png"/></div><ul><li>Gâteau</li><li>Tarte</li></ul><en-crypt hint="code">AbCdEf==</en-crypt></en-note>]]></content>
<created>20261015T083000Z</created><updated>20261101T090000Z</updated>
<tag>cuisine</tag><tag>maison</tag>
<resource><data encoding="base64">
{png}
</data><mime>image/png</mime><resource-attributes><file-name>gateau.png</file-name></resource-attributes></resource>
<resource><data encoding="base64">JVBERi0xLjQK</data><mime>application/pdf</mime><resource-attributes><file-name>facture.pdf</file-name></resource-attributes></resource>
</note>
<note><title>Idée</title><content><![CDATA[<en-note><h1>Un titre</h1><p>Texte <a href="https://exemple.fr">lien</a>.</p></en-note>]]></content><created>20261016T100000Z</created></note>"#
    ))
}

fn find<'a>(value: &'a Value, kind: &str) -> Vec<&'a Value> {
    let mut found = Vec::new();
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        if node["type"] == kind {
            found.push(node);
        }
        stack.extend(node["content"].as_array().into_iter().flatten());
    }
    found
}

#[test]
fn lit_les_notes_d_un_carnet() {
    let notes = read_notes(&courses());
    assert_eq!(notes.len(), 2);
    let first = &notes[0];
    assert_eq!(first.title, "Courses & recettes");
    assert_eq!(first.tags, ["cuisine", "maison"]);
    assert_eq!(first.resources.len(), 2);
    assert_eq!(first.resources[0].data, PNG);
    assert_eq!(first.created.unwrap().to_rfc3339(), "2026-10-15T08:30:00+00:00");
    assert!(first.content.contains("<en-todo"));
}

#[test]
fn importe_sans_perte_et_sans_doublon() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = vec![("Maison.enex".to_owned(), courses())];
    let report = plan(&files, &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Evernote")
        .unwrap();
    assert_eq!(report.pages, 2, "{report:#?}");
    assert_eq!(report.attachments, 1, "{report:#?}");
    let codes: Vec<_> = report.issues.iter().map(|i| i.code).collect();
    assert!(codes.contains(&IssueCode::UnsupportedBlock), "{report:#?}");

    let pages = store.list_pages().unwrap();
    let page = pages.iter().find(|p| p.title == "Courses & recettes").unwrap();
    let content = store.get_page(&page.id).unwrap().content;
    let tasks = find(&content, "taskItem");
    assert_eq!(tasks.len(), 2, "{content}");
    assert_eq!(tasks.iter().filter(|t| t["attrs"]["checked"] == true).count(), 1);
    let images = find(&content, "image");
    assert_eq!(images.len(), 1, "{content}");
    assert!(images[0]["attrs"]["src"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    assert_eq!(find(&content, "attachment").len(), 1, "{content}");
    assert_eq!(find(&content, "bulletList").len(), 1, "{content}");
    assert!(content.to_string().contains("🔒"));
    // Dates et étiquettes de la note.
    let full = store.get_page(&page.id).unwrap();
    assert_eq!(full.created_at.to_rfc3339(), "2026-10-15T08:30:00+00:00");
    assert_eq!(store.page_meta(&page.id).unwrap().tags, ["cuisine", "maison"]);

    // Second import : rien de nouveau.
    let existing: HashSet<String> = store.list_pages().unwrap().into_iter().map(|p| p.id).collect();
    let again = plan(&files, &existing)
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Evernote")
        .unwrap();
    assert_eq!(again.pages, 0, "{again:#?}");
    assert_eq!(again.skipped, 2, "{again:#?}");
}

#[test]
fn un_dossier_par_carnet() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let other = enex(
        "<note><title>Réunion</title><content><![CDATA[<en-note><div>Ordre du jour</div></en-note>]]></content></note>",
    );
    let files = vec![
        ("Maison.enex".to_owned(), courses()),
        ("Travail.enex".to_owned(), other),
    ];
    plan(&files, &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Evernote")
        .unwrap();
    let pages = store.list_pages().unwrap();
    let travail = pages.iter().find(|p| p.title == "Travail").unwrap();
    let reunion = pages.iter().find(|p| p.title == "Réunion").unwrap();
    assert_eq!(reunion.parent_id.as_deref(), Some(travail.id.as_str()));
}

#[test]
fn refuse_un_fichier_sans_note() {
    let files = vec![("vide.enex".to_owned(), b"<html>pas un export</html>".to_vec())];
    assert!(matches!(plan(&files, &HashSet::new()), Err(NotionError::NotAnExport)));
}
