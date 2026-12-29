//! Import de documents Google Docs ou Word (`.docx`) en documents Inkoi.
//!
//! Google Docs s'exporte en `.docx` (Fichier › Télécharger › Microsoft Word, ou Google Takeout
//! pour tout Drive). Chaque fichier passe par le lecteur Word du manuscrit ([`crate::docx`] :
//! paragraphes, gras, italique, liens, listes, tableaux, images, notes de bas de page) ; ici, un
//! document par fichier plutôt qu'un livre :
//!
//! - titre : celui des propriétés du document, sinon le nom du fichier ; un premier paragraphe
//!   identique (le style « Titre » de Google Docs) est retiré ;
//! - styles de titre (« Heading 1 », « Titre 2 »…) → titres 1 à 3 ;
//! - images sorties du contenu en pièces jointes, selon la règle commune des imports
//!   ([`crate::import::images`]) ;
//! - ZIP (Takeout de Drive) : ses `.docx`, les dossiers gardés (`Takeout/Drive/` retiré).
//!
//! Mêmes règles que les autres imports ([`crate::notion::export::Plan`]) : rien n'est écrasé,
//! identifiants stables (le chemin du fichier), aucun doublon au second import.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Cursor, Read};

use serde_json::{Map, Value};

use crate::docx::{self, Docx};
use crate::import::images::{data_url, ImportedImages};
use crate::import::ImportedPage;
use crate::notion::export::{Plan, Source};
use crate::notion::{IssueCode, NotionError, NotionReport, Result};
use crate::{PageKind, FIRST_SCHEMA};

/// Un `.docx` dans un ZIP : au-delà, il est passé (un document de texte tient bien en dessous).
const MAX_DOCX: u64 = 256 * 1024 * 1024;

fn stable_id(key: &str) -> String {
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, format!("docs:{key}").as_bytes()).to_string()
}

fn stem(path: &str) -> String {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').map_or(name, |(s, _)| s).to_owned()
}

/// Les `.docx` des fichiers choisis : un `.docx` tel quel, un ZIP par ses `.docx` (chemins sans
/// le préfixe `Takeout/Drive/`).
fn documents(files: &[(String, Vec<u8>)]) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    for (name, data) in files {
        let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
        let lower = name.to_lowercase();
        if lower.ends_with(".docx") {
            out.push((name.to_owned(), data.clone()));
        } else if lower.ends_with(".zip") {
            let Ok(mut zip) = zip::ZipArchive::new(Cursor::new(data.as_slice())) else {
                continue;
            };
            for index in 0..zip.len() {
                let Ok(mut file) = zip.by_index(index) else { continue };
                let Ok(path) = file.name().map(|name| name.replace('\\', "/")) else {
                    continue;
                };
                let base = path.rsplit('/').next().unwrap_or_default();
                if !file.is_file()
                    || !path.to_lowercase().ends_with(".docx")
                    || base.starts_with("~$")
                    || path.starts_with("__MACOSX/")
                    || file.size() > MAX_DOCX
                {
                    continue;
                }
                let mut bytes = Vec::new();
                if file.read_to_end(&mut bytes).is_ok() {
                    let path = path.strip_prefix("Takeout/Drive/").unwrap_or(&path).to_owned();
                    out.push((path, bytes));
                }
            }
        }
    }
    out
}

/// Images du contenu devenues des pièces jointes (ADR 0020 §2). Le lecteur de `.docx` les rend
/// incorporées (`data:`) : chacune est préparée, gardée en mémoire jusqu'à l'écriture, et son nœud
/// la cite. Une `data:` qui ne se décode pas reste où elle est : rien n'est perdu.
fn attach_images(node: &mut Value, images: &mut ImportedImages) {
    if node["type"] == "image" {
        let src = node["attrs"]["src"].as_str().unwrap_or_default();
        let decoded = data_url(src);
        if let (Some((mime, bytes)), Some(attrs)) = (decoded, node["attrs"].as_object_mut()) {
            let image = images.attach(&bytes, &mime, "image", true);
            attrs.remove("src");
            attrs.insert("attachment".into(), image.id.into());
            attrs.insert("ratio".into(), image.ratio.into());
        }
    }
    if let Some(children) = node.get_mut("content").and_then(Value::as_array_mut) {
        for child in children {
            attach_images(child, images);
        }
    }
}

/// Blocs d'un document lu : styles de titre en titres, titre du document retiré s'il ouvre le texte.
fn blocks(doc: Docx, title: &str, images: &mut ImportedImages) -> Vec<Value> {
    let mut out = Vec::new();
    for (index, block) in doc.blocks.into_iter().enumerate() {
        if index == 0 && block.text.trim() == title.trim() && !title.trim().is_empty() {
            continue;
        }
        let mut node = block.node;
        let level = block.hint.style_level.filter(|_| !block.hint.list);
        if let (Some(level), "paragraph") = (level, node["type"].as_str().unwrap_or_default()) {
            node["type"] = "heading".into();
            let mut attrs = node["attrs"].as_object().cloned().unwrap_or_else(Map::new);
            attrs.remove("variant");
            attrs.insert("level".into(), level.clamp(1, 3).into());
            node["attrs"] = Value::Object(attrs);
        }
        attach_images(&mut node, images);
        out.push(node);
    }
    out
}

/// Lit et convertit des `.docx` (ou des ZIP qui en contiennent), sans toucher à la base ; à
/// écrire avec [`Plan::commit`]. `existing` : pages déjà présentes, ni converties ni réécrites.
pub fn plan(files: &[(String, Vec<u8>)], existing: &HashSet<String>) -> Result<Plan> {
    let mut documents = documents(files);
    if documents.is_empty() {
        return Err(NotionError::NotAnExport);
    }
    documents.sort_by_key(|(path, _)| path.to_lowercase());
    let mut report = NotionReport::default();
    let mut pages = Vec::new();
    let mut images = ImportedImages::default();
    // Dossiers du ZIP, créés à la demande avec leurs parents.
    let mut folders: HashMap<String, String> = HashMap::new();
    let mut folder_of = |dir: &str, pages: &mut Vec<ImportedPage>| -> Option<String> {
        let mut parent: Option<String> = None;
        let mut path = String::new();
        for part in dir.split('/').filter(|p| !p.is_empty()) {
            path = if path.is_empty() {
                part.to_owned()
            } else {
                format!("{path}/{part}")
            };
            let id = folders
                .entry(path.clone())
                .or_insert_with(|| {
                    let id = stable_id(&format!("{path}/"));
                    if !existing.contains(&id) {
                        pages.push(ImportedPage {
                            id: id.clone(),
                            parent_id: parent.clone(),
                            title: part.to_owned(),
                            icon: None,
                            cover: None,
                            kind: PageKind::Folder,
                            content: Value::Null,
                            schema: FIRST_SCHEMA,
                            position: 0.0,
                            created_at: None,
                            updated_at: None,
                        });
                    }
                    id
                })
                .clone();
            parent = Some(id);
        }
        parent
    };
    let mut written = 0usize;
    for (position, (path, data)) in documents.iter().enumerate() {
        let id = stable_id(&path.to_lowercase());
        if existing.contains(&id) {
            report.skipped += 1;
            continue;
        }
        let name = stem(path);
        let doc = match docx::read(Cursor::new(data.as_slice())) {
            Ok(doc) => doc,
            Err(_) => {
                report.issue(&name, IssueCode::UnsupportedBlock, path.clone());
                continue;
            }
        };
        let title = doc
            .title
            .clone()
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| name.clone());
        let dir = path.rsplit_once('/').map_or("", |(d, _)| d);
        let parent = folder_of(dir, &mut pages);
        let content = blocks(doc, &title, &mut images);
        pages.push(ImportedPage {
            id,
            parent_id: parent,
            title,
            icon: None,
            cover: None,
            kind: PageKind::Document,
            content: serde_json::json!({ "type": "doc", "content": content }),
            schema: FIRST_SCHEMA,
            position: (position + 1) as f64,
            created_at: None,
            updated_at: None,
        });
        written += 1;
    }
    if written == 0 && report.skipped == 0 {
        return Err(NotionError::NotAnExport);
    }
    // Aucun fichier à recopier (les images sont gardées en mémoire) : une archive vide suffit à
    // `Plan::commit`.
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    zip.start_file("docs.md", zip::write::SimpleFileOptions::default())?;
    let source = Source::open(Box::new(zip.finish()?))?;
    Ok(Plan::new(source, pages, BTreeMap::new(), report, "📄").with_images(images))
}

#[cfg(test)]
mod tests;
