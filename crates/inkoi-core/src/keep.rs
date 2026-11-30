//! Import des notes Google Keep, depuis un export Google Takeout (ZIP ou dossier décompressé).
//!
//! Takeout range chaque note dans `Takeout/Keep/` : un `.json` (le contenu, seul lu ici), un
//! `.html` (le même, pour un navigateur) et les fichiers joints à côté. Champs lus :
//!
//! - `title`, `textContent` (texte brut) ou `textContentHtml` (mis en forme, lu par le lecteur
//!   HTML de l'import OneNote), `listContent` (liste à cocher : `text`, `isChecked`) ;
//! - `attachments` (`filePath`, `mimetype`) : images incorporées (réduites si besoin), le reste
//!   (notes vocales `.3gp`…) en pièces jointes. Takeout écrit parfois une autre extension que celle
//!   du fichier (`.jpeg` pour `.jpg`) : le fichier est alors cherché par son nom ;
//! - `annotations` (liens ajoutés par Keep) : aperçus de lien ;
//! - `labels` → étiquettes ; `isPinned` → page épinglée ; `isArchived` → sous-dossier des
//!   archives ; `isTrashed` → ignorée ; `createdTimestampUsec`, `userEditedTimestampUsec` → dates.
//!
//! Mêmes règles que les autres imports ([`crate::notion::export::Plan`]) : rien n'est écrasé,
//! identifiants stables (le chemin du `.json`), aucun doublon au second import.

use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Seek};

use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::import::images::{import_image_mime, ImportedImages};
use crate::import::{self, ImportedPage};
use crate::model::PageMetaPatch;
use crate::notion::blocks::{self as b, Assets, FileBlock, PageRef};
use crate::notion::export::{extension, mime, parent_dir, Plan, Source};
use crate::notion::markdown::file_name;
use crate::notion::{IssueCode, NotionError, NotionReport, Result};
use crate::{PageKind, FIRST_SCHEMA};

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Note {
    title: String,
    text_content: Option<String>,
    text_content_html: Option<String>,
    list_content: Option<Vec<ListItem>>,
    attachments: Vec<Attachment>,
    annotations: Vec<Annotation>,
    labels: Vec<Label>,
    is_pinned: bool,
    is_archived: bool,
    is_trashed: bool,
    created_timestamp_usec: Option<i64>,
    user_edited_timestamp_usec: Option<i64>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ListItem {
    text: String,
    is_checked: bool,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Attachment {
    file_path: String,
    mimetype: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Annotation {
    url: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct Label {
    name: String,
}

/// Note Keep reconnue : un objet JSON qui porte au moins un champ propre à Keep.
fn parse(text: &str) -> Option<Note> {
    let value: Value = serde_json::from_str(text).ok()?;
    let object = value.as_object()?;
    let keep = ["textContent", "listContent", "isTrashed", "userEditedTimestampUsec"]
        .iter()
        .any(|k| object.contains_key(*k));
    keep.then(|| serde_json::from_value(value).ok()).flatten()
}

fn date(usec: Option<i64>) -> Option<DateTime<Utc>> {
    usec.filter(|u| *u > 0).and_then(DateTime::from_timestamp_micros)
}

/// Texte brut : un paragraphe par ligne, une seule ligne vide gardée entre deux.
fn text_blocks(text: &str) -> Vec<Value> {
    let mut blocks = Vec::new();
    let mut blank = false;
    for line in text.lines().map(str::trim_end) {
        if line.is_empty() {
            if !blank && !blocks.is_empty() {
                blocks.push(b::paragraph(Vec::new()));
            }
            blank = true;
            continue;
        }
        blank = false;
        blocks.push(b::paragraph(vec![b::text(line, &[])]));
    }
    if blank {
        blocks.pop();
    }
    blocks
}

/// Le texte mis en forme ne cite aucun fichier : rien à résoudre.
struct NoAssets<'a> {
    report: &'a mut NotionReport,
    title: &'a str,
}

impl Assets for NoAssets<'_> {
    fn page(&mut self, _href: &str) -> Option<PageRef> {
        None
    }
    fn file(&mut self, _href: &str, _label: &str) -> Option<FileBlock> {
        None
    }
    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(self.title, code, detail);
    }
}

/// Fichier joint d'une note : `filePath` à côté du `.json`, sinon le même nom avec une autre
/// extension (écart connu de Takeout).
fn resolve(source: &Source, dir: &str, file: &str) -> Option<String> {
    let join = |name: &str| {
        if dir.is_empty() {
            name.to_owned()
        } else {
            format!("{dir}/{name}")
        }
    };
    let exact = join(file);
    if source.files.contains_key(&exact) {
        return Some(exact);
    }
    let stem = file.rsplit_once('.').map_or(file, |(s, _)| s);
    let prefix = join(stem);
    source
        .files
        .keys()
        .find(|p| {
            p.strip_prefix(&prefix)
                .is_some_and(|rest| rest.starts_with('.') && !rest[1..].contains(['/', '.']) && extension(p) != "json")
        })
        .cloned()
}

/// Lit et convertit un export Takeout de Keep, sans toucher à la base ; à écrire avec
/// [`Plan::commit`]. `archive_title` : titre du sous-dossier des notes archivées (dans la langue
/// de l'interface). `existing` : pages déjà présentes, ni converties ni réécrites.
pub fn plan<R: Read + Seek + 'static>(reader: R, existing: &HashSet<String>, archive_title: &str) -> Result<Plan> {
    let mut source = Source::open_any(Box::new(reader))?;
    let json_paths: Vec<String> = source
        .files
        .keys()
        .filter(|p| extension(p) == "json")
        .cloned()
        .collect();
    let mut notes = Vec::new();
    for path in json_paths {
        // Un `.json` de Keep fait quelques Ko : les gros fichiers (autres produits) sont passés.
        if source.files[&path].size > 16 * 1024 * 1024 {
            continue;
        }
        let Ok(data) = source.read(&path) else { continue };
        if let Some(note) = parse(&String::from_utf8_lossy(&data)) {
            notes.push((path, note));
        }
    }
    if notes.is_empty() {
        return Err(NotionError::NotAnExport);
    }
    // Comme dans Keep : épinglées d'abord, puis la plus récemment modifiée.
    notes.sort_by_key(|(path, note)| {
        (
            !note.is_pinned,
            std::cmp::Reverse(note.user_edited_timestamp_usec.unwrap_or(0)),
            path.clone(),
        )
    });

    let id_of =
        |key: &str| uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, format!("keep:{key}").as_bytes()).to_string();
    let archive_id = id_of("archive/");
    let mut report = NotionReport::default();
    let mut attachments: BTreeMap<String, String> = BTreeMap::new();
    let mut images = ImportedImages::default();
    let mut pages = Vec::new();
    let mut meta = Vec::new();
    let mut archive_needed = false;
    for (position, (path, note)) in notes.iter().enumerate() {
        if note.is_trashed {
            continue;
        }
        let id = id_of(&path.to_lowercase());
        if existing.contains(&id) {
            report.skipped += 1;
            continue;
        }
        let title = note.title.trim().to_owned();
        let mut blocks = Vec::new();
        match (&note.text_content_html, &note.text_content) {
            (Some(html), _) if !html.trim().is_empty() => {
                let mut assets = NoAssets {
                    report: &mut report,
                    title: &title,
                };
                let page = format!("<html><body>{html}</body></html>");
                blocks.extend(crate::onenote::html::convert(&page, &mut assets).blocks);
            }
            (_, Some(text)) => blocks.extend(text_blocks(text)),
            _ => {}
        }
        if let Some(items) = note.list_content.as_ref().filter(|l| !l.is_empty()) {
            let items = items
                .iter()
                .map(|item| {
                    let inline: Vec<Value> = if item.text.is_empty() {
                        Vec::new()
                    } else {
                        vec![b::text(&item.text, &[])]
                    };
                    b::task_item(item.is_checked, vec![b::paragraph(inline)])
                })
                .collect();
            blocks.push(b::task_list(items));
        }
        let dir = parent_dir(path).to_owned();
        for attachment in &note.attachments {
            let name = file_name(&attachment.file_path);
            let Some(file) = resolve(&source, &dir, &attachment.file_path) else {
                report.issue(&title, IssueCode::MissingFile, name);
                continue;
            };
            let kind = if attachment.mimetype.is_empty() {
                mime(&file).to_owned()
            } else {
                attachment.mimetype.clone()
            };
            let size = source.files[&file].size;
            // Image : une pièce jointe citée par son nœud image (ADR 0020 §2). Illisible ici (trop
            // lourde, archive abîmée), elle reste un fichier joint, et c'est dit.
            if kind.starts_with("image/") {
                let image = match (images.known(&file), source.read(&file)) {
                    (Some(image), _) => Some(image),
                    // Un type que tous les appareils affichent, reconnu dans le fichier ou
                    // annoncé ; HEIC et TIFF restent des fichiers joints.
                    (None, Ok(data)) => import_image_mime(&data, &kind).map(|kind| {
                        let image = images.attach(&data, &kind, &name, false);
                        images.remember(&file, &image);
                        (image.id, image.ratio)
                    }),
                    (None, Err(_)) => {
                        report.issue(&title, IssueCode::ImageAsAttachment, name.clone());
                        None
                    }
                };
                if let Some((id, ratio)) = image {
                    blocks.push(b::attached_image(&id, "", None, ratio));
                    continue;
                }
            }
            let id = attachments
                .entry(file.clone())
                .or_insert_with(|| import::new_attachment_id(&name))
                .clone();
            blocks.push(b::attachment(&id, &name, &kind, size));
        }
        for annotation in &note.annotations {
            let url = annotation.url.trim();
            if url.starts_with("https://") || url.starts_with("http://") {
                blocks.push(json!({ "type": "linkPreview", "attrs": { "url": url, "status": "loading" } }));
            }
        }
        let tags: Vec<String> = note
            .labels
            .iter()
            .map(|l| l.name.trim().to_owned())
            .filter(|n| !n.is_empty())
            .collect();
        if !tags.is_empty() || note.is_pinned {
            meta.push((
                id.clone(),
                PageMetaPatch {
                    pinned: note.is_pinned.then_some(true),
                    tags: (!tags.is_empty()).then_some(tags),
                    ..Default::default()
                },
            ));
        }
        archive_needed |= note.is_archived;
        let created = date(note.created_timestamp_usec);
        pages.push(ImportedPage {
            id,
            parent_id: note.is_archived.then(|| archive_id.clone()),
            title,
            icon: None,
            cover: None,
            kind: PageKind::Document,
            content: b::doc(blocks),
            schema: FIRST_SCHEMA,
            position: (position + 1) as f64,
            created_at: created,
            updated_at: date(note.user_edited_timestamp_usec).or(created),
        });
    }
    // Sous-dossier des notes archivées, écrit avant elles (seulement s'il en reçoit une nouvelle).
    if archive_needed && !existing.contains(&archive_id) {
        pages.insert(
            0,
            ImportedPage {
                id: archive_id,
                parent_id: None,
                title: archive_title.to_owned(),
                icon: Some("🗄️".into()),
                cover: None,
                kind: PageKind::Folder,
                content: Value::Null,
                schema: FIRST_SCHEMA,
                position: (notes.len() + 1) as f64,
                created_at: None,
                updated_at: None,
            },
        );
    }
    Ok(Plan::new(source, pages, attachments, report, "💡")
        .with_images(images)
        .with_meta(meta))
}

#[cfg(test)]
mod tests;
