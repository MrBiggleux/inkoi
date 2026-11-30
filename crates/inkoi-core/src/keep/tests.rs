//! Export Takeout fictif : note texte mise en forme, liste à cocher, image dont l'extension
//! annoncée diffère du fichier, note vocale, lien, étiquettes, note épinglée, archivée, supprimée.

use std::collections::HashSet;
use std::io::{Cursor, Write};

use serde_json::Value;
use zip::write::SimpleFileOptions;

use super::*;
use crate::import::images::check;
use crate::SqliteStore;

fn takeout() -> Vec<u8> {
    let files: Vec<(&str, Vec<u8>)> = vec![
        (
            "Takeout/Keep/Idées.json",
            r#"{"color":"DEFAULT","isTrashed":false,"isPinned":true,"isArchived":false,
"textContent":"Premier jet\nSecond","textContentHtml":"<p dir=\"ltr\"><b>Premier</b> jet</p><p dir=\"ltr\">Second</p>",
"title":"Idées","userEditedTimestampUsec":1763980000000000,"createdTimestampUsec":1763900000000000,
"labels":[{"name":"Travail"}],
"annotations":[{"description":"","source":"WEBLINK","title":"Exemple","url":"https://exemple.fr"}],
"attachments":[{"filePath":"photo.jpeg","mimetype":"image/jpeg"},{"filePath":"voix.3gp","mimetype":"audio/3gpp"},{"filePath":"IMG_2.heic","mimetype":"image/heic"}]}"#
                .as_bytes()
                .to_vec(),
        ),
        ("Takeout/Keep/Idées.html", b"<html></html>".to_vec()),
        // Photo d'essai portant une position GPS (suite partagée du nettoyage).
        ("Takeout/Keep/photo.jpg", check::GPS_JPEG.to_vec()),
        ("Takeout/Keep/voix.3gp", b"audio".to_vec()),
        // HEIC : pas une image pour l'import, un fichier joint (tous les appareils ne l'affichent pas).
        ("Takeout/Keep/IMG_2.heic", b"\0\0\0\x18ftypheic".to_vec()),
        (
            "Takeout/Keep/Courses.json",
            r#"{"isTrashed":false,"isPinned":false,"isArchived":true,"title":"Courses",
"listContent":[{"text":"Lait","isChecked":true},{"text":"Pain","isChecked":false}],
"userEditedTimestampUsec":1763000000000000}"#
                .as_bytes()
                .to_vec(),
        ),
        (
            "Takeout/Keep/Vieille.json",
            br#"{"isTrashed":true,"title":"Vieille","textContent":"x"}"#.to_vec(),
        ),
        ("Takeout/archive_browser.html", b"<html></html>".to_vec()),
        ("Takeout/Agenda/infos.json", br#"{"name":"pas une note"}"#.to_vec()),
    ];
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(name, SimpleFileOptions::default()).unwrap();
        zip.write_all(&data).unwrap();
    }
    zip.finish().unwrap().into_inner()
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
fn importe_les_notes_de_keep() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(Cursor::new(takeout()), &HashSet::new(), "Archives")
        .unwrap()
        .commit(&store, dir.path(), "Importé de Google Keep")
        .unwrap();
    // Deux notes (la supprimée est ignorée) et le dossier des archives.
    assert_eq!(report.pages, 3, "{report:#?}");
    // La photo et le fichier de la note : deux pièces jointes.
    assert_eq!(report.attachments, 3, "{report:#?}");
    let pages = store.list_pages().unwrap();
    assert!(!pages.iter().any(|p| p.title == "Vieille"));

    let idees = pages.iter().find(|p| p.title == "Idées").unwrap();
    let content = store.get_page(&idees.id).unwrap().content;
    assert!(content.to_string().contains("\"bold\""), "{content}");
    assert_eq!(find(&content, "paragraph").len(), 2, "{content}");
    let images = find(&content, "image");
    assert_eq!(images.len(), 1, "{content}");
    // Image en pièce jointe (ADR 0020) : citée par son nœud, écrite dans le dossier, page au schéma 2.
    let image = check::attached(images[0]);
    assert!(image.ends_with(".jpg"), "{image}");
    // Recopiée sans ses métadonnées (ADR 0020 §2).
    check::cleaned(dir.path(), image, check::CLEAN_JPEG);
    assert!(!content.to_string().contains("data:"), "{content}");
    check::schema_2(&store, &idees.id);
    let mut files: Vec<_> = find(&content, "attachment")
        .iter()
        .map(|a| a["attrs"]["name"].as_str().unwrap().to_owned())
        .collect();
    files.sort();
    assert_eq!(files, ["IMG_2.heic", "voix.3gp"], "{content}");
    assert_eq!(find(&content, "linkPreview").len(), 1, "{content}");
    let meta = store.page_meta(&idees.id).unwrap();
    assert!(meta.pinned);
    assert_eq!(meta.tags, ["Travail"]);
    let full = store.get_page(&idees.id).unwrap();
    assert_eq!(full.created_at.timestamp(), 1_763_900_000);

    let courses = pages.iter().find(|p| p.title == "Courses").unwrap();
    let archives = pages.iter().find(|p| p.title == "Archives").unwrap();
    assert_eq!(courses.parent_id.as_deref(), Some(archives.id.as_str()));
    let content = store.get_page(&courses.id).unwrap().content;
    let tasks = find(&content, "taskItem");
    assert_eq!(tasks.len(), 2, "{content}");
    assert_eq!(tasks.iter().filter(|t| t["attrs"]["checked"] == true).count(), 1);

    // Second import : rien de nouveau.
    let existing: HashSet<String> = store.list_pages().unwrap().into_iter().map(|p| p.id).collect();
    let again = plan(Cursor::new(takeout()), &existing, "Archives")
        .unwrap()
        .commit(&store, dir.path(), "Importé de Google Keep")
        .unwrap();
    assert_eq!(again.pages, 0, "{again:#?}");
    assert_eq!(again.skipped, 2, "{again:#?}");
}

#[test]
fn refuse_une_archive_sans_note_keep() {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("Takeout/Agenda/infos.json", SimpleFileOptions::default())
        .unwrap();
    zip.write_all(br#"{"name":"x"}"#).unwrap();
    let data = zip.finish().unwrap().into_inner();
    assert!(matches!(
        plan(Cursor::new(data), &HashSet::new(), "Archives"),
        Err(NotionError::NotAnExport)
    ));
}

#[test]
fn texte_brut_ligne_a_ligne() {
    let blocks = text_blocks("Un\n\n\nDeux\n");
    let kinds: Vec<_> = blocks
        .iter()
        .map(|b| b["content"].as_array().map_or(0, Vec::len))
        .collect();
    assert_eq!(kinds, [1, 0, 1]);
}
