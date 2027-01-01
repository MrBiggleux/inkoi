//! Import d'un export Evernote (`.enex`) : un fichier par carnet, choisi par l'utilisateur.
//!
//! L'ENEX est un XML : une `<note>` par note, avec son titre, ses dates, ses étiquettes, son
//! contenu (ENML, du XHTML dans `<en-note>`) et ses fichiers (`<resource>`, en base64). Le
//! contenu est converti par le lecteur HTML de l'import OneNote ([`crate::onenote::html`]), après
//! deux réécritures propres à Evernote :
//!
//! - `<en-media hash="…" type="…"/>` (image ou fichier désigné par l'empreinte MD5 de son
//!   contenu) → `<img>` ou `<object>`, résolus par [`NoteAssets`] ;
//! - `<en-todo checked="true"/>` en tête de ligne : une case à cocher (comprise par le lecteur) ;
//! - `<en-crypt>` (texte chiffré par Evernote) : un 🔒, au rapport.
//!
//! Mêmes règles que les autres imports ([`crate::notion::export::Plan`]) : rien n'est écrasé,
//! identifiants stables (un second import ne duplique rien), un dossier par carnet quand plusieurs
//! fichiers sont choisis, étiquettes reprises, rapport de ce qui n'a pas été converti tel quel.
//! Référence du format : <https://dev.evernote.com/doc/articles/enml.php>.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Cursor;

use base64::Engine;
use chrono::{DateTime, NaiveDateTime, Utc};
use md5::{Digest, Md5};
use quick_xml::events::Event;
use quick_xml::{Reader, XmlVersion};
use serde_json::Value;

use crate::import::images::{import_image_mime, ImportedImages, MAX_IMAGE_BYTES};
use crate::import::{self, ImportedPage};
use crate::notion::blocks::{self as b, Assets, FileBlock, PageRef};
use crate::notion::export::{Plan, Source};
use crate::notion::{IssueCode, NotionError, NotionReport, Result};
use crate::{PageKind, FIRST_SCHEMA};

/// Fichier d'une note.
#[derive(Debug, Default, Clone)]
struct Resource {
    data: Vec<u8>,
    mime: String,
    name: String,
}

/// Note lue dans l'ENEX.
#[derive(Debug, Default, Clone)]
struct Note {
    title: String,
    content: String,
    created: Option<DateTime<Utc>>,
    updated: Option<DateTime<Utc>>,
    tags: Vec<String>,
    resources: Vec<Resource>,
}

/// Date d'Evernote (`20231011T120000Z`).
fn date(text: &str) -> Option<DateTime<Utc>> {
    NaiveDateTime::parse_from_str(text.trim(), "%Y%m%dT%H%M%SZ")
        .ok()
        .map(|d| d.and_utc())
}

/// Entité XML prédéfinie (`&amp;`…) ou référence de caractère (`&#233;`).
fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => {
            let number = name.strip_prefix('#')?;
            let code = match number.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => number.parse().ok()?,
            };
            char::from_u32(code)
        }
    }
}

/// Notes d'un fichier ENEX, dans l'ordre. Un XML mal formé garde ce qui a été lu avant l'erreur.
fn read_notes(xml: &[u8]) -> Vec<Note> {
    let mut reader = Reader::from_reader(xml);
    let mut notes = Vec::new();
    let mut note: Option<Note> = None;
    let mut resource: Option<Resource> = None;
    let mut path: Vec<String> = Vec::new();
    let mut text = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().as_ref().to_owned();
                match name.as_str() {
                    "note" => note = Some(Note::default()),
                    "resource" if note.is_some() => resource = Some(Resource::default()),
                    _ => {}
                }
                path.push(name);
                text.clear();
            }
            Ok(Event::Text(t)) => text.push_str(&t.xml_content(XmlVersion::Implicit1_0)),
            Ok(Event::CData(t)) => text.push_str(&t.xml_content(XmlVersion::Implicit1_0)),
            Ok(Event::GeneralRef(r)) => {
                if let Some(c) = entity(&r) {
                    text.push(c);
                }
            }
            Ok(Event::End(_)) => {
                let name = path.pop().unwrap_or_default();
                let value = std::mem::take(&mut text);
                let parent = path.last().map(String::as_str).unwrap_or_default();
                if let Some(current) = resource.as_mut() {
                    match name.as_str() {
                        "data" => {
                            let compact: String = value.split_whitespace().collect();
                            current.data = base64::engine::general_purpose::STANDARD
                                .decode(compact)
                                .unwrap_or_default();
                        }
                        "mime" => current.mime = value.trim().to_owned(),
                        "file-name" => current.name = value.trim().to_owned(),
                        "resource" => {
                            if let (Some(note), Some(done)) = (note.as_mut(), resource.take()) {
                                note.resources.push(done);
                            }
                        }
                        _ => {}
                    }
                    continue;
                }
                let Some(current) = note.as_mut() else { continue };
                match (name.as_str(), parent) {
                    ("title", "note") => current.title = value.trim().to_owned(),
                    ("content", "note") => current.content = value,
                    ("created", "note") => current.created = date(&value),
                    ("updated", "note") => current.updated = date(&value),
                    ("tag", "note") => {
                        let tag = value.trim();
                        if !tag.is_empty() {
                            current.tags.push(tag.to_owned());
                        }
                    }
                    ("note", _) => notes.extend(note.take()),
                    _ => {}
                }
            }
            Ok(Event::Eof) | Err(_) => break,
            Ok(_) => {}
        }
    }
    notes
}

/// Valeur d'un attribut dans le texte d'une balise (`hash="…"`).
fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let mut rest = tag;
    while let Some(at) = rest.find(name) {
        let after = &rest[at + name.len()..];
        let before = rest[..at].chars().next_back();
        if before.is_some_and(char::is_whitespace) {
            if let Some(value) = after.trim_start().strip_prefix('=') {
                let value = value.trim_start();
                let quote = value.chars().next()?;
                if quote == '"' || quote == '\'' {
                    let inner = &value[1..];
                    return inner.find(quote).map(|end| &inner[..end]);
                }
            }
        }
        rest = after;
    }
    None
}

/// ENML → HTML lisible par le lecteur OneNote : `<en-note>` devient le corps, chaque
/// `<en-media>` une image ou un fichier (`enex:<rang>`, rang du fichier dans la note), chaque
/// `<en-crypt>` un 🔒. Renvoie aussi les rangs des fichiers cités et le nombre de textes chiffrés.
fn enml_to_html(enml: &str, hashes: &[String], mimes: &[String]) -> (String, HashSet<usize>, usize) {
    let mut out = String::with_capacity(enml.len() + 64);
    let mut used = HashSet::new();
    let mut encrypted = 0;
    let mut rest = enml;
    while let Some(start) = rest.find("<en-") {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..=end];
        if tag.starts_with("<en-media") {
            let hash = attribute(tag, "hash").unwrap_or_default().to_ascii_lowercase();
            // Rang du fichier : par son empreinte, sinon le premier fichier pas encore cité.
            let index = hashes
                .iter()
                .position(|h| *h == hash)
                .or_else(|| (0..hashes.len()).find(|i| !used.contains(i)));
            rest = &rest[end + 1..];
            if !tag.ends_with("/>") {
                if let Some(close) = rest.find("</en-media>") {
                    rest = &rest[close + "</en-media>".len()..];
                }
            }
            if let Some(index) = index {
                used.insert(index);
                let kind = attribute(tag, "type").unwrap_or(&mimes[index]);
                if kind.starts_with("image/") {
                    out.push_str(&format!("<img src=\"enex:{index}\" alt=\"\">"));
                } else {
                    out.push_str(&format!("<object data=\"enex:{index}\"></object>"));
                }
            }
            continue;
        }
        if tag.starts_with("<en-crypt") {
            encrypted += 1;
            rest = &rest[end + 1..];
            if let Some(close) = rest.find("</en-crypt>") {
                rest = &rest[close + "</en-crypt>".len()..];
            }
            out.push_str("<span>🔒</span>");
            continue;
        }
        if let Some(attrs) = tag.strip_prefix("<en-note") {
            out.push_str("<html><body><div");
            out.push_str(attrs);
            rest = &rest[end + 1..];
            continue;
        }
        out.push_str(tag);
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    let out = out.replace("</en-note>", "</div></body></html>");
    (out, used, encrypted)
}

/// Fichiers d'une note, rangés dans l'archive en mémoire sous `paths[rang]` : une image devient
/// une pièce jointe citée par son nœud image (ADR 0020 §2), le reste un bloc fichier.
struct NoteAssets<'a> {
    note: &'a Note,
    paths: &'a [String],
    attachments: &'a mut BTreeMap<String, String>,
    images: &'a mut ImportedImages,
    report: &'a mut NotionReport,
    title: String,
}

impl NoteAssets<'_> {
    fn resource(&mut self, index: usize) -> Option<FileBlock> {
        let resource = self.note.resources.get(index)?;
        let path = self.paths.get(index)?;
        // Image pour l'import : un type que tous les appareils affichent, reconnu dans le fichier
        // ou annoncé, et lisible en mémoire. HEIC, TIFF ou image de plus de 32 Mio : un fichier
        // joint, recopié en flux comme avant (ADR 0020 §2).
        // Seule une pièce jointe annoncée comme image peut l'être : un fichier texte qui commence
        // par « BM », un PNG annoncé `application/octet-stream` restent des fichiers joints.
        let announced = resource.mime.starts_with("image/");
        let kind = import_image_mime(&resource.data, &resource.mime).filter(|_| announced);
        if kind.is_none() && announced && resource.data.len() as u64 > MAX_IMAGE_BYTES {
            self.report
                .issue(&self.title, IssueCode::ImageAsAttachment, resource.name.clone());
        }
        if let Some(kind) = kind {
            if let Some((id, ratio)) = self.images.known(path) {
                return Some(FileBlock::AttachedImage { id, ratio });
            }
            // Gardée telle quelle : recopiée de l'archive en mémoire au moment de l'écriture.
            let image = self.images.attach(&resource.data, &kind, &resource.name, false);
            self.images.remember(path, &image);
            return Some(FileBlock::AttachedImage {
                id: image.id,
                ratio: image.ratio,
            });
        }
        let id = self
            .attachments
            .entry(path.clone())
            .or_insert_with(|| import::new_attachment_id(&resource.name))
            .clone();
        Some(FileBlock::Attachment {
            id,
            name: resource.name.clone(),
            mime: resource.mime.clone(),
            size: resource.data.len() as u64,
        })
    }
}

impl Assets for NoteAssets<'_> {
    fn page(&mut self, _href: &str) -> Option<PageRef> {
        None
    }

    fn file(&mut self, href: &str, _label: &str) -> Option<FileBlock> {
        let index = href.strip_prefix("enex:")?.parse().ok()?;
        self.resource(index)
    }

    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(&self.title, code, detail);
    }
}

/// Empreinte MD5 en hexadécimal : c'est par elle qu'Evernote désigne une ressource
/// (`<en-media hash="…">`).
fn md5_hex(data: &[u8]) -> String {
    Md5::digest(data).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn stable_id(key: &str) -> String {
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, format!("evernote:{key}").as_bytes()).to_string()
}

/// Lit et convertit des fichiers ENEX (nom, contenu), sans toucher à la base ; à écrire avec
/// [`Plan::commit`]. `existing` : pages déjà présentes, ni converties ni réécrites.
pub fn plan(files: &[(String, Vec<u8>)], existing: &HashSet<String>) -> Result<Plan> {
    let notebooks: Vec<(String, Vec<Note>)> = files
        .iter()
        .map(|(name, data)| {
            let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
            let stem = name.strip_suffix(".enex").unwrap_or(name).to_owned();
            (stem, read_notes(data))
        })
        .collect();
    if notebooks.iter().all(|(_, notes)| notes.is_empty()) {
        return Err(NotionError::NotAnExport);
    }

    // Fichiers rangés dans une archive en mémoire : la copie des pièces jointes est celle des
    // autres imports. Noms neutres (`.bin`) : un `.zip` joint à une note n'est jamais déballé ;
    // le nom visible vient de la note. Le repère `enex.md` fait de l'archive un export lisible.
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("enex.md", zip::write::SimpleFileOptions::default())?;
    let mut paths: HashMap<(usize, usize), Vec<String>> = HashMap::new();
    for (book, (_, notes)) in notebooks.iter().enumerate() {
        for (n, note) in notes.iter().enumerate() {
            let mut list = Vec::new();
            for (r, resource) in note.resources.iter().enumerate() {
                let path = format!("{book}/{n}/{r}.bin");
                zip.start_file(&path, zip::write::SimpleFileOptions::default())?;
                std::io::Write::write_all(&mut zip, &resource.data)?;
                list.push(path);
            }
            paths.insert((book, n), list);
        }
    }
    let source = Source::open(Box::new(zip.finish()?))?;

    let mut report = NotionReport::default();
    let mut attachments = BTreeMap::new();
    let mut images = ImportedImages::default();
    let mut pages = Vec::new();
    let mut tags = Vec::new();
    let several = notebooks.len() > 1;
    for (book, (stem, notes)) in notebooks.iter().enumerate() {
        // Un dossier par carnet quand plusieurs fichiers sont importés ensemble.
        let folder = several.then(|| stable_id(&format!("{stem}/")));
        if let Some(id) = folder.as_ref().filter(|id| !existing.contains(*id)) {
            pages.push(ImportedPage {
                id: id.clone(),
                parent_id: None,
                title: stem.clone(),
                icon: Some("🐘".into()),
                cover: None,
                kind: PageKind::Folder,
                content: Value::Null,
                schema: FIRST_SCHEMA,
                position: (book + 1) as f64,
                created_at: None,
                updated_at: None,
            });
        }
        let mut seen: HashMap<String, usize> = HashMap::new();
        for (n, note) in notes.iter().enumerate() {
            // Titre vide : l'interface affiche « Sans titre » dans sa langue.
            let title = note.title.clone();
            // Même carnet, même titre, même date : la même page au second import.
            let base = format!(
                "{stem}/{title}/{}",
                note.created.map(|d| d.to_rfc3339()).unwrap_or_default()
            );
            let count = seen.entry(base.clone()).or_insert(0);
            *count += 1;
            let id = stable_id(&format!("{base}/{count}"));
            if existing.contains(&id) {
                report.skipped += 1;
                continue;
            }
            let hashes: Vec<String> = note.resources.iter().map(|r| md5_hex(&r.data)).collect();
            let mimes: Vec<String> = note.resources.iter().map(|r| r.mime.clone()).collect();
            let (html, used, encrypted) = enml_to_html(&note.content, &hashes, &mimes);
            let note_paths = paths.get(&(book, n)).cloned().unwrap_or_default();
            let mut assets = NoteAssets {
                note,
                paths: &note_paths,
                attachments: &mut attachments,
                images: &mut images,
                report: &mut report,
                title: title.clone(),
            };
            let mut blocks = crate::onenote::html::convert(&html, &mut assets).blocks;
            // Fichiers joints à la note sans être cités dans son texte : à la fin.
            for index in (0..note.resources.len()).filter(|i| !used.contains(i)) {
                if let Some(file) = assets.resource(index) {
                    blocks.push(b::file_block(&file, &note.resources[index].name, None));
                }
            }
            for _ in 0..encrypted {
                report.issue(&title, IssueCode::UnsupportedBlock, "en-crypt".into());
            }
            if !note.tags.is_empty() {
                tags.push((
                    id.clone(),
                    crate::model::PageMetaPatch {
                        tags: Some(note.tags.clone()),
                        ..Default::default()
                    },
                ));
            }
            pages.push(ImportedPage {
                id,
                parent_id: folder.clone(),
                title,
                icon: None,
                cover: None,
                kind: PageKind::Document,
                content: b::doc(blocks),
                schema: FIRST_SCHEMA,
                position: (n + 1) as f64,
                created_at: note.created,
                updated_at: note.updated.or(note.created),
            });
        }
    }
    Ok(Plan::new(source, pages, attachments, report, "🐘")
        .with_images(images)
        .with_meta(tags))
}

#[cfg(test)]
mod tests;
