//! Import par l'API : lecture des pages et des bases choisies (et de leurs sous-pages), puis
//! conversion par `notylus_core::notion::api`.
//!
//! 1. **Lecture** : chaque page avec ses blocs (`/v1/blocks/{id}/children`, paginé, récursif),
//!    chaque base avec ses lignes (`/v1/data_sources/{id}/query`). Les fichiers hébergés par
//!    Notion sont téléchargés aussitôt la page lue : leur adresse expire au bout d'une heure.
//! 2. **Conversion**, une fois tout lu : les liens entre pages visent alors toutes les pages
//!    importées, même celles découvertes après.
//!
//! Rien n'est écrit dans la base ici : l'appelant écrit le résultat en une transaction. En cas
//! d'erreur ou d'annulation, les fichiers déjà téléchargés sont effacés.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use base64::Engine;
use chrono::{DateTime, Utc};
use notylus_core::import::{self, ImportedPage};
use notylus_core::notion::api::{self, notion_id_of};
use notylus_core::notion::blocks::{doc, Assets, FileBlock, PageRef};
use notylus_core::notion::export::mime;
use notylus_core::notion::markdown::file_name;
use notylus_core::notion::{page_id, IssueCode, NotionReport};
use notylus_core::PageKind;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::client::{is_notion_file, NotionApi};
use crate::{ConnectorError, Result};

/// Images incorporées aux pages jusqu'à cette taille ; au-delà, pièces jointes (comme le ZIP).
const MAX_INLINE_IMAGE: u64 = 2 * 1024 * 1024;

/// Page ou base choisie dans l'arbre.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Root {
    /// Identifiant Notion.
    pub id: String,
    /// `page`, `data_source` ou `database`.
    pub object: String,
}

#[derive(Debug, Clone, Default)]
pub struct ImportRequest {
    pub roots: Vec<Root>,
    /// Pages déjà dans Notylus (identifiants de pages).
    pub existing: HashSet<String>,
    /// Pages déjà importées que l'utilisateur a accepté de mettre à jour.
    pub update: HashSet<String>,
}

/// Avancement, envoyé à l'interface après chaque page lue.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    /// Pages et bases connues qui restent à lire (la liste grandit avec les sous-pages).
    pub pending: usize,
    pub title: String,
}

/// Résultat à écrire : pages nouvelles, pages à mettre à jour, rapport.
#[derive(Debug, Default)]
pub struct Fetched {
    pub pages: Vec<ImportedPage>,
    pub updates: Vec<ImportedPage>,
    pub report: NotionReport,
    /// Pièces jointes téléchargées (à effacer si l'écriture échoue).
    pub files: Vec<PathBuf>,
}

enum Item {
    Page {
        id: String,
        parent: Option<String>,
        page: Option<Value>,
        row: bool,
    },
    Database {
        id: String,
        parent: Option<String>,
    },
}

enum Kind {
    Document { blocks: Vec<Value> },
    Database { schema: Value, rows: Vec<Value> },
}

struct Raw {
    id: String,
    parent: Option<String>,
    title: String,
    icon: Option<String>,
    cover: Option<Value>,
    kind: Kind,
    row: bool,
    /// Déjà dans Notylus et pas à mettre à jour : lue pour trouver ses sous-pages seulement.
    skip: bool,
    created: Option<DateTime<Utc>>,
    updated: Option<DateTime<Utc>>,
}

fn date(value: &Value) -> Option<DateTime<Utc>> {
    value
        .as_str()
        .and_then(|d| DateTime::parse_from_rfc3339(d).ok())
        .map(|d| d.with_timezone(&Utc))
}

fn notion_page_id(id: &str) -> Result<String> {
    page_id(id).ok_or_else(|| ConnectorError::InvalidInput(format!("identifiant Notion invalide : {id}")))
}

/// Parent Notion d'une page ou d'une base, en identifiant de page Notylus.
fn parent_of(object: &Value) -> Option<String> {
    let parent = &object["parent"];
    let id = match parent["type"].as_str()? {
        "page_id" => parent["page_id"].as_str(),
        "database_id" => parent["database_id"].as_str(),
        "data_source_id" => parent["database_id"].as_str().or(parent["data_source_id"].as_str()),
        _ => None,
    }?;
    page_id(id)
}

struct Fetcher<'a> {
    api: &'a dyn NotionApi,
    request: &'a ImportRequest,
    dir: &'a Path,
    progress: &'a (dyn Fn(Progress) + Send + Sync),
    raws: Vec<Raw>,
    seen: HashSet<String>,
    queue: VecDeque<Item>,
    /// Fichiers téléchargés : adresse → bloc.
    files: HashMap<String, FileBlock>,
    written: Vec<PathBuf>,
    report: NotionReport,
}

/// Lit et convertit les pages demandées et leurs descendantes.
pub async fn fetch(
    api: &dyn NotionApi,
    request: &ImportRequest,
    attachments_dir: &Path,
    progress: &(dyn Fn(Progress) + Send + Sync),
) -> Result<Fetched> {
    let mut fetcher = Fetcher {
        api,
        request,
        dir: attachments_dir,
        progress,
        raws: Vec::new(),
        seen: HashSet::new(),
        queue: VecDeque::new(),
        files: HashMap::new(),
        written: Vec::new(),
        report: NotionReport::default(),
    };
    match fetcher.run().await {
        Ok(()) => Ok(fetcher.convert()),
        Err(e) => {
            // Interrompu proprement : aucun fichier orphelin.
            for path in &fetcher.written {
                let _ = std::fs::remove_file(path);
            }
            Err(e)
        }
    }
}

impl Fetcher<'_> {
    async fn run(&mut self) -> Result<()> {
        for root in &self.request.roots {
            let item = match root.object.as_str() {
                "page" => Item::Page {
                    id: root.id.clone(),
                    parent: None,
                    page: None,
                    row: false,
                },
                "database" => Item::Database {
                    id: root.id.clone(),
                    parent: None,
                },
                // Source de données : sa base porte la page (même identifiant que le bloc
                // `child_database` qui l'incorpore ailleurs).
                "data_source" => {
                    let source = self.api.get(&format!("/v1/data_sources/{}", root.id)).await?;
                    let database = source["parent"]["database_id"].as_str().unwrap_or(&root.id).to_owned();
                    Item::Database {
                        id: database,
                        parent: None,
                    }
                }
                other => return Err(ConnectorError::InvalidInput(format!("type Notion inconnu : {other}"))),
            };
            self.queue.push_back(item);
        }
        let mut done = 0;
        while let Some(item) = self.queue.pop_front() {
            let title = match item {
                Item::Page { id, parent, page, row } => self.page(&id, parent, page, row).await?,
                Item::Database { id, parent } => self.database(&id, parent).await?,
            };
            done += 1;
            (self.progress)(Progress {
                done,
                pending: self.queue.len(),
                title: title.unwrap_or_default(),
            });
        }
        Ok(())
    }

    fn skip(&self, id: &str) -> bool {
        self.request.existing.contains(id) && !self.request.update.contains(id)
    }

    /// Racine de l'import : sous son parent Notion s'il est déjà dans Notylus.
    fn root_parent(&self, object: &Value) -> Option<String> {
        parent_of(object).filter(|p| self.request.existing.contains(p))
    }

    async fn page(
        &mut self,
        id: &str,
        parent: Option<String>,
        page: Option<Value>,
        row: bool,
    ) -> Result<Option<String>> {
        let page_id = notion_page_id(id)?;
        if !self.seen.insert(page_id.clone()) {
            return Ok(None);
        }
        let page = match page {
            Some(page) => page,
            None => self.api.get(&format!("/v1/pages/{id}")).await?,
        };
        if page["in_trash"] == true || page["archived"] == true {
            return Ok(None);
        }
        let parent = parent.or_else(|| self.root_parent(&page));
        let title = Some(api::page_title(&page)).filter(|t| !t.trim().is_empty());
        let skip = self.skip(&page_id);
        let blocks = self.children(id, &page_id).await?;
        if !skip {
            self.download_files(&blocks).await?;
        }
        self.raws.push(Raw {
            id: page_id,
            parent,
            title: title.clone().unwrap_or_else(|| "Sans titre".into()),
            icon: api::icon(&page["icon"]),
            cover: api::cover(&page["cover"]),
            kind: Kind::Document { blocks },
            row,
            skip,
            created: date(&page["created_time"]),
            updated: date(&page["last_edited_time"]),
        });
        Ok(title)
    }

    async fn database(&mut self, id: &str, parent: Option<String>) -> Result<Option<String>> {
        let page_id = notion_page_id(id)?;
        if !self.seen.insert(page_id.clone()) {
            return Ok(None);
        }
        let database = self.api.get(&format!("/v1/databases/{id}")).await?;
        if database["in_trash"] == true {
            return Ok(None);
        }
        let parent = parent.or_else(|| self.root_parent(&database));
        let title = Some(api::plain(&database["title"])).filter(|t| !t.trim().is_empty());
        let icon = api::icon(&database["icon"]);
        let sources: Vec<(String, String)> = database["data_sources"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| {
                Some((
                    s["id"].as_str()?.to_owned(),
                    s["name"].as_str().unwrap_or_default().to_owned(),
                ))
            })
            .collect();
        // Une base à plusieurs sources : la première porte la base, les autres en sous-bases.
        for (index, (source, name)) in sources.iter().enumerate() {
            let (target, target_parent, target_title) = if index == 0 {
                (
                    page_id.clone(),
                    parent.clone(),
                    title.clone().unwrap_or_else(|| "Sans titre".into()),
                )
            } else {
                (notion_page_id(source)?, Some(page_id.clone()), name.clone())
            };
            let schema = self.api.get(&format!("/v1/data_sources/{source}")).await?;
            let rows = self.query(source).await?;
            for row in &rows {
                if let Some(row_id) = row["id"].as_str() {
                    self.queue.push_back(Item::Page {
                        id: row_id.to_owned(),
                        parent: Some(target.clone()),
                        page: Some(row.clone()),
                        row: true,
                    });
                }
            }
            self.raws.push(Raw {
                skip: self.skip(&target),
                id: target,
                parent: target_parent,
                title: target_title,
                icon: icon.clone(),
                cover: api::cover(&database["cover"]),
                kind: Kind::Database {
                    schema: schema["properties"].clone(),
                    rows,
                },
                row: false,
                created: date(&database["created_time"]),
                updated: date(&database["last_edited_time"]),
            });
        }
        Ok(title)
    }

    /// Lignes d'une source de données, toutes les pages de résultats.
    async fn query(&self, source: &str) -> Result<Vec<Value>> {
        let mut rows = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut body = json!({ "page_size": 100 });
            if let Some(cursor) = &cursor {
                body["start_cursor"] = cursor.clone().into();
            }
            let page = self.api.post(&format!("/v1/data_sources/{source}/query"), body).await?;
            rows.extend(
                page["results"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|r| r["object"] == "page")
                    .cloned(),
            );
            cursor = page["next_cursor"].as_str().map(str::to_owned);
            if page["has_more"] != true || cursor.is_none() {
                return Ok(rows);
            }
        }
    }

    /// Blocs d'une page ou d'un bloc, enfants compris ; les sous-pages et bases incorporées
    /// rejoignent la file (lues comme des pages, sous `parent`).
    async fn children(&mut self, id: &str, parent: &str) -> Result<Vec<Value>> {
        let mut blocks = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let path = match &cursor {
                Some(cursor) => format!("/v1/blocks/{id}/children?page_size=100&start_cursor={cursor}"),
                None => format!("/v1/blocks/{id}/children?page_size=100"),
            };
            let page = self.api.get(&path).await?;
            blocks.extend(page["results"].as_array().into_iter().flatten().cloned());
            cursor = page["next_cursor"].as_str().map(str::to_owned);
            if page["has_more"] != true || cursor.is_none() {
                break;
            }
        }
        for block in &mut blocks {
            let block_id = block["id"].as_str().unwrap_or_default().to_owned();
            match block["type"].as_str() {
                Some("child_page") => self.queue.push_back(Item::Page {
                    id: block_id,
                    parent: Some(parent.to_owned()),
                    page: None,
                    row: false,
                }),
                Some("child_database") => self.queue.push_back(Item::Database {
                    id: block_id,
                    parent: Some(parent.to_owned()),
                }),
                _ if block["has_children"] == true => {
                    // Copie d'un bloc synchronisé : le contenu est sous l'original.
                    let source = block["synced_block"]["synced_from"]["block_id"]
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or(block_id);
                    let children = Box::pin(self.children(&source, parent)).await?;
                    block["children"] = children.into();
                }
                _ => {}
            }
        }
        Ok(blocks)
    }

    /// Télécharge les fichiers hébergés par Notion d'une page, avant que leur adresse expire.
    async fn download_files(&mut self, blocks: &[Value]) -> Result<()> {
        let mut stack: Vec<&Value> = blocks.iter().collect();
        let mut wanted: Vec<(String, String)> = Vec::new();
        while let Some(block) = stack.pop() {
            let kind = block["type"].as_str().unwrap_or_default();
            if matches!(kind, "image" | "file" | "pdf" | "video" | "audio") && block[kind]["type"] == "file" {
                if let Some(url) = block[kind]["file"]["url"].as_str() {
                    let name = block[kind]["name"]
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| file_name(url.split('?').next().unwrap_or(url)));
                    wanted.push((url.to_owned(), name));
                }
            }
            stack.extend(block["children"].as_array().into_iter().flatten());
        }
        for (url, name) in wanted {
            if self.files.contains_key(&url) || !is_notion_file(&url) {
                continue;
            }
            let id = import::new_attachment_id(&name);
            if !notylus_core::is_attachment_id(&id) {
                continue;
            }
            std::fs::create_dir_all(self.dir).map_err(|e| ConnectorError::Failed(e.to_string()))?;
            let path = self.dir.join(&id);
            self.written.push(path.clone());
            let size = match self.api.download(&url, &path).await {
                Ok(size) => size,
                Err(ConnectorError::Cancelled) => return Err(ConnectorError::Cancelled),
                // Fichier illisible : signalé à la conversion (`missingFile`), l'import continue.
                Err(_) => {
                    let _ = std::fs::remove_file(&path);
                    continue;
                }
            };
            let mime = mime(&name);
            let block = if mime.starts_with("image/") && size <= MAX_INLINE_IMAGE {
                let data = std::fs::read(&path).map_err(|e| ConnectorError::Failed(e.to_string()))?;
                let _ = std::fs::remove_file(&path);
                FileBlock::Image {
                    src: format!(
                        "data:{mime};base64,{}",
                        base64::engine::general_purpose::STANDARD.encode(data)
                    ),
                }
            } else {
                FileBlock::Attachment {
                    id,
                    name: name.clone(),
                    mime: mime.into(),
                    size,
                }
            };
            self.files.insert(url, block);
        }
        Ok(())
    }

    /// Conversion de tout ce qui a été lu.
    fn convert(mut self) -> Fetched {
        let now = Utc::now().to_rfc3339();
        // Lignes sans contenu : pas de page, leurs liens mènent à leur base.
        let empty = |raw: &Raw| matches!(&raw.kind, Kind::Document { blocks } if blocks.is_empty());
        let mut known: BTreeMap<String, PageRef> = BTreeMap::new();
        let database_titles: HashMap<String, String> = self
            .raws
            .iter()
            .filter(|r| matches!(r.kind, Kind::Database { .. }))
            .map(|r| (r.id.clone(), r.title.clone()))
            .collect();
        for raw in &self.raws {
            let reference = if raw.row && empty(raw) {
                let base = raw.parent.clone().unwrap_or_default();
                PageRef {
                    title: database_titles.get(&base).cloned().unwrap_or_default(),
                    id: base,
                    database: true,
                }
            } else {
                PageRef {
                    id: raw.id.clone(),
                    title: raw.title.clone(),
                    database: matches!(raw.kind, Kind::Database { .. }),
                }
            };
            known.insert(raw.id.clone(), reference);
        }
        let mut fetched = Fetched::default();
        let mut positions: HashMap<Option<String>, f64> = HashMap::new();
        let raws = std::mem::take(&mut self.raws);
        for raw in raws {
            if raw.row && empty(&raw) {
                continue;
            }
            let position = positions.entry(raw.parent.clone()).or_insert(0.0);
            *position += 1.0;
            if raw.skip {
                self.report.skipped += 1;
                continue;
            }
            let mut assets = FetchAssets {
                known: &known,
                existing: &self.request.existing,
                files: &self.files,
                report: &mut self.report,
                title: &raw.title,
            };
            let (kind, content) = match &raw.kind {
                Kind::Document { blocks } => (PageKind::Document, doc(api::convert_blocks(blocks, &mut assets))),
                Kind::Database { schema, rows } => {
                    assets.report.databases += 1;
                    assets.report.rows += rows.len();
                    (PageKind::Database, api::database_content(schema, rows, &now))
                }
            };
            let page = ImportedPage {
                id: raw.id.clone(),
                parent_id: raw.parent.clone(),
                title: raw.title,
                icon: raw.icon,
                cover: raw.cover,
                kind,
                content,
                position: *position,
                created_at: raw.created,
                updated_at: raw.updated,
            };
            if self.request.existing.contains(&raw.id) {
                fetched.updates.push(page);
            } else {
                fetched.pages.push(page);
            }
        }
        // Pièces jointes réellement citées : les autres (page abandonnée) sont effacées.
        let used: HashSet<String> = fetched
            .pages
            .iter()
            .chain(&fetched.updates)
            .flat_map(|p| attachment_ids(&p.content))
            .collect();
        for path in self.written {
            let id = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if used.contains(&id) {
                fetched.files.push(path);
            } else {
                let _ = std::fs::remove_file(&path);
            }
        }
        fetched.report = NotionReport {
            attachments: fetched.files.len(),
            ..self.report
        };
        fetched
    }
}

fn attachment_ids(content: &Value) -> Vec<String> {
    let mut ids = Vec::new();
    let mut stack = vec![content];
    while let Some(node) = stack.pop() {
        if node["type"] == "attachment" {
            if let Some(id) = node["attrs"]["id"].as_str() {
                ids.push(id.to_owned());
            }
        }
        stack.extend(node["content"].as_array().into_iter().flatten());
    }
    ids
}

struct FetchAssets<'a> {
    known: &'a BTreeMap<String, PageRef>,
    existing: &'a HashSet<String>,
    files: &'a HashMap<String, FileBlock>,
    report: &'a mut NotionReport,
    title: &'a str,
}

impl Assets for FetchAssets<'_> {
    fn page(&mut self, href: &str) -> Option<PageRef> {
        let id = notion_id_of(href)?;
        if let Some(page) = self.known.get(&id) {
            return Some(page.clone());
        }
        // Page importée lors d'un import précédent : son identifiant est le même.
        self.existing.contains(&id).then(|| PageRef {
            id,
            title: String::new(),
            database: false,
        })
    }

    fn file(&mut self, href: &str, _label: &str) -> Option<FileBlock> {
        self.files.get(href).cloned()
    }

    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(self.title, code, detail);
    }
}
