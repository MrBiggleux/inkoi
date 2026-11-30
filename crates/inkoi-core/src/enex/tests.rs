//! Export Evernote fictif : deux carnets, cases à cocher, image désignée par son empreinte,
//! fichier joint, texte chiffré, étiquettes et dates.

use std::collections::HashSet;

use base64::Engine;
use md5::{Digest, Md5};
use serde_json::Value;

use super::*;
use crate::import::images::check;
use crate::SqliteStore;

/// Capture d'essai portant une position GPS, un appareil, un auteur (suite partagée du nettoyage).
const PNG: &[u8] = check::GPS_PNG;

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
    // L'image et le fichier de la note : deux pièces jointes.
    assert_eq!(report.attachments, 2, "{report:#?}");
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
    // Image en pièce jointe (ADR 0020) : citée par son nœud, écrite dans le dossier, page au schéma 2.
    let image = check::attached(images[0]);
    assert!(image.ends_with(".png"), "{image}");
    // Recopiée sans ses métadonnées (ADR 0020 §2).
    check::cleaned(dir.path(), image, check::CLEAN_PNG);
    assert!(!content.to_string().contains("data:"), "{content}");
    check::schema_2(&store, &page.id);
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

/// Ce qui n'est pas une image pour l'import reste un fichier joint, comme avant le lot : une photo
/// HEIC, et une image trop lourde pour être lue en mémoire. Celle-ci faisait échouer tout l'import
/// (elle était relue en mémoire au moment d'être recopiée, au-delà de la limite de lecture).
#[test]
fn image_trop_lourde_ou_d_un_autre_format_reste_un_fichier_joint() {
    let engine = base64::engine::general_purpose::STANDARD;
    let mut gif = b"GIF89a".to_vec();
    gif.resize(33 * 1024 * 1024, 0);
    let resource = |data: &[u8], mime: &str, name: &str| {
        format!(
            r#"<resource><data encoding="base64">{}</data><mime>{mime}</mime><resource-attributes><file-name>{name}</file-name></resource-attributes></resource>"#,
            engine.encode(data)
        )
    };
    let media = |data: &[u8], mime: &str| format!(r#"<en-media hash="{:x}" type="{mime}"/>"#, Md5::digest(data));
    let heic = b"\0\0\0\x18ftypheic photo de telephone";
    let note = format!(
        r#"<note><title>Lourde</title><content><![CDATA[<en-note><div>Avant</div><div>{}</div><div>{}</div></en-note>]]></content>{}{}</note>"#,
        media(&gif, "image/gif"),
        media(heic, "image/heic"),
        resource(&gif, "image/gif", "animation.gif"),
        resource(heic, "image/heic", "IMG_0001.HEIC"),
    );
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let files = vec![("Carnet.enex".to_owned(), enex(&note))];
    let report = plan(&files, &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Evernote")
        .unwrap();
    let pages = store.list_pages().unwrap();
    let page = pages.iter().find(|p| p.title == "Lourde").unwrap();
    let content = store.get_page(&page.id).unwrap().content;
    assert!(find(&content, "image").is_empty(), "{content}");
    let attached = find(&content, "attachment");
    assert_eq!(attached.len(), 2, "{content}");
    let id_of = |name: &str| {
        let block = attached.iter().find(|a| a["attrs"]["name"] == name);
        block.unwrap_or_else(|| panic!("{name} absent"))["attrs"]["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    // Recopiés tels quels, octet pour octet.
    let lourde = std::fs::metadata(dir.path().join(id_of("animation.gif"))).unwrap();
    assert_eq!(lourde.len(), gif.len() as u64);
    assert_eq!(std::fs::read(dir.path().join(id_of("IMG_0001.HEIC"))).unwrap(), heic);
    // Seule l'image trop lourde est signalée ; un HEIC est un fichier comme un autre.
    let issues: Vec<_> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(issues, [(IssueCode::ImageAsAttachment, "animation.gif")]);
}

/// Une pièce jointe qui n'est pas annoncée comme une image reste un fichier joint, quoi que
/// disent ses premiers octets : un texte qui commence par « BM » n'est pas un BMP, un PNG annoncé
/// `application/octet-stream` garde son nom et s'ouvre comme un fichier.
#[test]
fn piece_jointe_non_annoncee_comme_image_reste_un_fichier() {
    let engine = base64::engine::general_purpose::STANDARD;
    let text = b"BM suivi du budget de mars";
    let note = format!(
        r#"<note><title>Suivi</title><content><![CDATA[<en-note><div>Avant</div><div><en-media hash="{:x}" type="text/plain"/></div><div><en-media hash="{:x}" type="application/octet-stream"/></div></en-note>]]></content><resource><data encoding="base64">{}</data><mime>text/plain</mime><resource-attributes><file-name>suivi.txt</file-name></resource-attributes></resource><resource><data encoding="base64">{}</data><mime>application/octet-stream</mime><resource-attributes><file-name>capture.png</file-name></resource-attributes></resource></note>"#,
        Md5::digest(text),
        Md5::digest(PNG),
        engine.encode(text),
        engine.encode(PNG),
    );
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    plan(&[("Carnet.enex".to_owned(), enex(&note))], &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé d'Evernote")
        .unwrap();
    let pages = store.list_pages().unwrap();
    let page = pages.iter().find(|p| p.title == "Suivi").unwrap();
    let content = store.get_page(&page.id).unwrap().content;
    assert!(find(&content, "image").is_empty(), "{content}");
    let mut names: Vec<_> = find(&content, "attachment")
        .iter()
        .map(|a| a["attrs"]["name"].as_str().unwrap().to_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["capture.png", "suivi.txt"]);
}
