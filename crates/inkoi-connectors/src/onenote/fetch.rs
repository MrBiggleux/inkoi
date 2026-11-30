//! Lecture des sections OneNote choisies et conversion en pages d'Inkoi.
//!
//! Arborescence : carnet → dossier ; groupe de sections et section → page parente, dont le
//! contenu liste ses enfants ; pages et sous-pages de OneNote (`level`) dans leur ordre
//! (`order`). Chaque page reçoit un identifiant stable tiré de celui de OneNote : un second
//! import ne la duplique pas (elle est laissée telle quelle) et retrouve son carnet.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use chrono::{DateTime, NaiveDateTime, Utc};
use inkoi_core::import::{self, ImportedPage};
use inkoi_core::notion::blocks::{self as b, Assets, FileBlock, PageRef};
use inkoi_core::notion::export::mime;
use inkoi_core::notion::{IssueCode, NotionReport};
use inkoi_core::onenote::{html, inkml};
use inkoi_core::{PageKind, FIRST_SCHEMA};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::client::{multipart, GraphApi};
use crate::{Error, ErrorCode, Result};

/// Image d'une page préparée en mémoire jusqu'à cette taille ; au-delà, elle reste un fichier joint.
const MAX_IMAGE: u64 = 32 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NodeKind {
    Notebook,
    SectionGroup,
    Section,
}

/// Carnet, groupe de sections ou section, tel que l'arbre de l'interface l'a reçu.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    pub title: String,
    #[serde(default)]
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ImportRequest {
    /// Arbre des carnets (pour retrouver les parents des sections choisies).
    pub nodes: Vec<Node>,
    /// Sections à importer.
    pub sections: Vec<String>,
    /// Pages déjà dans Inkoi (identifiants).
    pub existing: HashSet<String>,
}

/// Avancement, envoyé à l'interface après chaque page lue.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub pending: usize,
    pub title: String,
}

#[derive(Debug, Default)]
pub struct Fetched {
    pub pages: Vec<ImportedPage>,
    pub report: NotionReport,
    /// Pièces jointes téléchargées (à effacer si l'écriture échoue).
    pub files: Vec<PathBuf>,
}

/// Identifiant de page Inkoi tiré d'un identifiant OneNote (même entrée, même page).
pub fn page_id(onenote_id: &str) -> String {
    let hash = Sha256::digest(format!("onenote:{onenote_id}").as_bytes());
    let hex: String = hash.iter().take(16).map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

/// Dates de Graph (`2026-11-18T09:30:00Z`) et des en-têtes de page (sans fuseau).
fn date(value: &Value) -> Option<DateTime<Utc>> {
    value.as_str().and_then(parse_date)
}

fn parse_date(text: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(text)
        .map(|d| d.with_timezone(&Utc))
        .ok()
        .or_else(|| {
            NaiveDateTime::parse_from_str(text.trim_end_matches('Z'), "%Y-%m-%dT%H:%M:%S%.f")
                .ok()
                .map(|d| d.and_utc())
        })
}

/// Ressources téléchargées d'une page, servies à la conversion.
struct Files<'a> {
    files: &'a HashMap<String, FileBlock>,
    /// Images enregistrées avec leurs métadonnées, faute de savoir les retirer (identifiants).
    unclean: &'a HashSet<String>,
    report: &'a mut NotionReport,
    title: &'a str,
}

impl Assets for Files<'_> {
    fn page(&mut self, _: &str) -> Option<PageRef> {
        None
    }
    fn file(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        let file = self.files.get(href).cloned()?;
        if matches!(&file, FileBlock::AttachedImage { id, .. } if self.unclean.contains(id)) {
            let label = if label.is_empty() { "image" } else { label };
            self.issue(IssueCode::MetadataKept, label.to_owned());
        }
        Some(file)
    }
    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(self.title, code, detail);
    }
}

struct Fetcher<'a> {
    api: &'a dyn GraphApi,
    dir: &'a Path,
    progress: &'a (dyn Fn(Progress) + Send + Sync),
    pages: Vec<ImportedPage>,
    written: Vec<PathBuf>,
    /// Images enregistrées avec leurs métadonnées (identifiants) : dites à la conversion.
    unclean: HashSet<String>,
    report: NotionReport,
    done: usize,
    pending: usize,
}

/// Lit et convertit les sections demandées.
pub async fn fetch(
    api: &dyn GraphApi,
    request: &ImportRequest,
    attachments_dir: &Path,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> Result<Fetched> {
    let mut fetcher = Fetcher {
        api,
        dir: attachments_dir,
        progress,
        pages: Vec::new(),
        written: Vec::new(),
        unclean: HashSet::new(),
        report: NotionReport::default(),
        done: 0,
        pending: 0,
    };
    match fetcher.run(request).await {
        Ok(()) => Ok(Fetched {
            pages: fetcher.pages,
            report: fetcher.report,
            files: fetcher.written,
        }),
        Err(e) => {
            // Interrompu ou en échec : aucun fichier orphelin.
            for path in &fetcher.written {
                let _ = std::fs::remove_file(path);
            }
            Err(e)
        }
    }
}

impl Fetcher<'_> {
    async fn run(&mut self, request: &ImportRequest) -> Result<()> {
        let nodes: HashMap<&str, &Node> = request.nodes.iter().map(|n| (n.id.as_str(), n)).collect();
        let sections: Vec<&Node> = request
            .sections
            .iter()
            .filter_map(|id| nodes.get(id.as_str()).copied())
            .filter(|n| n.kind == NodeKind::Section)
            .collect();
        // Carnets et groupes des sections choisies, parents d'abord, dans l'ordre de l'arbre.
        let mut containers: Vec<&Node> = Vec::new();
        for section in &sections {
            let mut chain = Vec::new();
            let mut parent = section.parent_id.as_deref();
            while let Some(node) = parent.and_then(|id| nodes.get(id)) {
                chain.push(*node);
                parent = node.parent_id.as_deref();
            }
            for node in chain.into_iter().rev() {
                if !containers.iter().any(|c| c.id == node.id) {
                    containers.push(node);
                }
            }
        }
        // Enfants de chaque conteneur (groupes et sections retenus), pour son contenu.
        let mut children: HashMap<&str, Vec<&Node>> = HashMap::new();
        for node in containers.iter().chain(sections.iter()) {
            if let Some(parent) = node.parent_id.as_deref().filter(|p| nodes.contains_key(p)) {
                children.entry(parent).or_default().push(node);
            }
        }
        for (index, node) in containers.iter().enumerate() {
            let kind = if node.kind == NodeKind::Notebook {
                PageKind::Folder
            } else {
                PageKind::Document
            };
            let links: Vec<Value> = children
                .get(node.id.as_str())
                .into_iter()
                .flatten()
                .map(|child| link(&page_id(&child.id), &child.title))
                .collect();
            self.push(ImportedPage {
                id: page_id(&node.id),
                parent_id: node.parent_id.as_deref().filter(|p| nodes.contains_key(p)).map(page_id),
                title: node.title.clone(),
                icon: Some(
                    if node.kind == NodeKind::Notebook {
                        "📓"
                    } else {
                        "🗂️"
                    }
                    .into(),
                ),
                cover: None,
                kind,
                content: if node.kind == NodeKind::Notebook {
                    Value::Null
                } else {
                    b::doc(links)
                },
                schema: FIRST_SCHEMA,
                position: index as f64,
                created_at: None,
                updated_at: None,
            });
        }
        for (index, section) in sections.iter().enumerate() {
            self.section(section, index, request, &nodes).await?;
        }
        Ok(())
    }

    fn push(&mut self, page: ImportedPage) {
        self.pages.push(page);
    }

    async fn section(
        &mut self,
        section: &Node,
        position: usize,
        request: &ImportRequest,
        nodes: &HashMap<&str, &Node>,
    ) -> Result<()> {
        let mut listed = self
            .api
            .list(&format!(
                "/me/onenote/sections/{}/pages?pagelevel=true&$top=100&$select=id,title,level,order,createdDateTime,lastModifiedDateTime",
                section.id
            ))
            .await?;
        listed.sort_by_key(|p| p["order"].as_i64().unwrap_or(i64::MAX));
        self.pending += listed.len();
        let section_id = page_id(&section.id);
        // Sous-pages : rattachées à la dernière page d'un niveau inférieur.
        let mut stack: Vec<(i64, String)> = Vec::new();
        let mut top_links = Vec::new();
        let mut counters: HashMap<String, usize> = HashMap::new();
        for listed_page in &listed {
            let Some(onenote_id) = listed_page["id"].as_str() else {
                continue;
            };
            let id = page_id(onenote_id);
            let level = listed_page["level"].as_i64().unwrap_or(0);
            while stack.last().is_some_and(|(l, _)| *l >= level) {
                stack.pop();
            }
            let parent = stack
                .last()
                .map(|(_, p)| p.clone())
                .unwrap_or_else(|| section_id.clone());
            stack.push((level, id.clone()));
            let rank = counters.entry(parent.clone()).or_default();
            let position_in_parent = *rank;
            *rank += 1;
            let title = listed_page["title"].as_str().unwrap_or_default().to_owned();
            if parent == section_id {
                top_links.push(link(&id, &title));
            }
            if request.existing.contains(&id) {
                // Déjà importée : laissée telle quelle (ses sous-pages nouvelles s'y rattachent).
                self.report.skipped += 1;
                self.step(&title);
                continue;
            }
            let page = self.page(onenote_id, &title, listed_page).await?;
            self.push(ImportedPage {
                id,
                parent_id: Some(parent),
                position: position_in_parent as f64,
                ..page
            });
            self.step(&title);
        }
        self.push(ImportedPage {
            id: section_id,
            parent_id: section
                .parent_id
                .as_deref()
                .filter(|p| nodes.contains_key(p))
                .map(page_id),
            title: section.title.clone(),
            icon: Some("📑".into()),
            cover: None,
            kind: PageKind::Document,
            content: b::doc(top_links),
            schema: FIRST_SCHEMA,
            position: position as f64,
            created_at: None,
            updated_at: None,
        });
        Ok(())
    }

    fn step(&mut self, title: &str) {
        self.done += 1;
        (self.progress)(Progress {
            done: self.done,
            pending: self.pending.saturating_sub(self.done),
            title: title.to_owned(),
        });
    }

    /// Une page : contenu (et encre), ressources téléchargées, conversion.
    async fn page(&mut self, onenote_id: &str, title: &str, listed: &Value) -> Result<ImportedPage> {
        let (kind, body) = self.api.content(onenote_id).await?;
        let parts = multipart(&kind, &body);
        let html_part = parts
            .iter()
            .find(|(k, _)| k.contains("html"))
            .map(|(_, c)| c.as_str())
            .unwrap_or(body.as_str());
        let ink: Vec<&str> = parts
            .iter()
            .filter(|(k, _)| k.contains("inkml"))
            .map(|(_, c)| c.as_str())
            .collect();
        let mut files: HashMap<String, FileBlock> = HashMap::new();
        for resource in html::resources(html_part) {
            if let Some(file) = self.download(&resource).await? {
                files.insert(resource.url, file);
            }
        }
        let mut assets = Files {
            files: &files,
            unclean: &self.unclean,
            report: &mut self.report,
            title,
        };
        let converted = html::convert(html_part, &mut assets);
        let created = date(&listed["createdDateTime"]).or_else(|| converted.created.as_deref().and_then(parse_date));
        let mut blocks = converted.blocks;
        blocks.extend(ink.iter().filter_map(|xml| inkml::drawing(xml)));
        let title = if title.trim().is_empty() {
            converted.title
        } else {
            title.to_owned()
        };
        Ok(ImportedPage {
            id: String::new(),
            parent_id: None,
            title,
            icon: None,
            cover: None,
            kind: PageKind::Document,
            content: b::doc(blocks),
            schema: FIRST_SCHEMA,
            position: 0.0,
            created_at: created,
            updated_at: date(&listed["lastModifiedDateTime"]),
        })
    }

    /// Télécharge une ressource : une image devient la pièce jointe que son nœud citera (ADR 0020
    /// §2), le reste un fichier joint. `None` si elle est illisible (signalée à la conversion) ;
    /// l'import continue.
    async fn download(&mut self, resource: &html::Resource) -> Result<Option<FileBlock>> {
        let mut name = resource.name.clone();
        if resource.image && !mime(&name).starts_with("image/") {
            name.push_str(".png");
        }
        let id = import::new_attachment_id(&name);
        if !inkoi_core::is_attachment_id(&id) {
            return Ok(None);
        }
        std::fs::create_dir_all(self.dir).map_err(|e| Error::failed(e.to_string()))?;
        let path = self.dir.join(&id);
        self.written.push(path.clone());
        let size = match self.api.download(&resource.url, &path).await {
            Ok(size) => size,
            Err(e) if e.is(ErrorCode::Cancelled) => return Err(e),
            Err(_) => {
                let _ = std::fs::remove_file(&path);
                return Ok(None);
            }
        };
        let kind = mime(&name);
        if resource.image && size <= MAX_IMAGE {
            // Préparée selon la règle commune (réduite au-delà de 5 Mio) et rangée sous
            // l'identifiant de son contenu ; le fichier téléchargé est effacé.
            let data = std::fs::read(&path).map_err(|e| Error::failed(e.to_string()))?;
            if let Ok((image, created)) = import::images::store_image(self.dir, &data, kind, &name) {
                let _ = std::fs::remove_file(&path);
                self.written.retain(|written| written != &path);
                if let Some(created) = created {
                    self.written.push(created);
                    self.report.attachments += 1;
                }
                if image.metadata_kept {
                    self.unclean.insert(image.id.clone());
                }
                return Ok(Some(FileBlock::AttachedImage {
                    id: image.id,
                    ratio: image.ratio,
                }));
            }
        }
        self.report.attachments += 1;
        Ok(Some(FileBlock::Attachment {
            id,
            name: resource.name.clone(),
            mime: kind.into(),
            size,
        }))
    }
}

/// Lien vers une page enfant, dans le contenu de sa page parente.
fn link(id: &str, title: &str) -> Value {
    json!({ "type": "pageLink", "attrs": { "pageId": id, "title": title } })
}
