//! Import par l'API : lecture des pages et des bases choisies (et de leurs sous-pages), puis
//! conversion par `inkoi_core::notion::api`.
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
use inkoi_core::import::{self, ImportedPage};
use inkoi_core::notion::api::{self, notion_id_of};
use inkoi_core::notion::blocks::{doc, Assets, FileBlock, PageRef};
use inkoi_core::notion::export::mime;
use inkoi_core::notion::markdown::file_name;
use inkoi_core::notion::{page_id, IssueCode, NotionReport};
use inkoi_core::PageKind;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::client::{is_notion_file, NotionApi};
use crate::{invalid_input, Error, ErrorCode, Result};

/// Image de couverture d'une page incorporée jusqu'à cette taille (la couverture n'est pas dans le
/// contenu : l'ADR 0020 ne la concerne pas).
const MAX_INLINE_IMAGE: u64 = 2 * 1024 * 1024;
/// Image d'une page préparée en mémoire jusqu'à cette taille ; au-delà, elle reste un fichier joint.
const MAX_IMAGE: u64 = 32 * 1024 * 1024;
/// Icône image (hébergée par Notion) incorporée jusqu'à cette taille.
const MAX_INLINE_ICON: u64 = 256 * 1024;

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
    /// Pages déjà dans Inkoi (identifiants de pages).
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
    Document {
        blocks: Vec<Value>,
    },
    Database {
        schema: Value,
        rows: Vec<Value>,
        views: Vec<Value>,
    },
}

/// Fichier hébergé par Notion, téléchargé en pièce jointe.
struct Downloaded {
    id: String,
    path: PathBuf,
    size: u64,
    mime: &'static str,
}

struct Raw {
    id: String,
    parent: Option<String>,
    /// Parent d'après Notion (page ou base), pour une page choisie avec son parent.
    notion_parent: Option<String>,
    title: String,
    icon: Option<String>,
    /// Icône telle que Notion la donne (emoji ou adresse), avant téléchargement : une page relue
    /// comme ligne de sa base reprend son icône en pièce jointe.
    icon_source: Option<String>,
    cover: Option<Value>,
    kind: Kind,
    row: bool,
    /// Déjà dans Inkoi et pas à mettre à jour : lue pour trouver ses sous-pages seulement.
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

/// Deux identifiants Notion identiques, avec ou sans tirets.
fn same_id(a: &str, b: &str) -> bool {
    a.replace('-', "").eq_ignore_ascii_case(&b.replace('-', ""))
}

fn notion_page_id(id: &str) -> Result<String> {
    page_id(id).ok_or_else(|| invalid_input(format!("identifiant Notion invalide : {id}")))
}

/// Parent Notion d'une page ou d'une base, en identifiant de page Inkoi.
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
    /// Éléments en file (identifiant de page Inkoi), lignes à part : une page cochée et
    /// atteinte aussi par sa page ou sa base n'est mise en file qu'une fois (#327).
    queued: HashSet<String>,
    queued_rows: HashSet<String>,
    /// Fichiers téléchargés : adresse → bloc.
    files: HashMap<String, FileBlock>,
    /// Images enregistrées avec leurs métadonnées (identifiants) : dites à la conversion.
    unclean: HashSet<String>,
    /// Fichiers des propriétés Fichiers téléchargés : adresse → `{ ref, name, mime }`.
    property_files: HashMap<String, Value>,
    /// Images d'icônes et de couvertures téléchargées : adresse → image `data:` ou pièce jointe.
    images: HashMap<String, String>,
    /// Place de chaque sous-page ou base dans les blocs de sa page : page → (parent, rang).
    ranks: HashMap<String, (String, usize)>,
    /// Rang suivant des sous-pages de chaque page.
    counters: HashMap<String, usize>,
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
        queued: HashSet::new(),
        queued_rows: HashSet::new(),
        files: HashMap::new(),
        unclean: HashSet::new(),
        property_files: HashMap::new(),
        images: HashMap::new(),
        ranks: HashMap::new(),
        counters: HashMap::new(),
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
    /// Met un élément en file, sauf s'il y est déjà ou a déjà été lu. Une ligne de base passe
    /// toujours une fois : cochée seule, elle a pu être lue comme une page ordinaire avant sa base.
    fn enqueue(&mut self, item: Item) {
        let (id, row) = match &item {
            Item::Page { id, row, .. } => (id, *row),
            Item::Database { id, .. } => (id, false),
        };
        let Some(key) = page_id(id) else {
            // Identifiant invalide : refusé à la lecture, avec son message.
            self.queue.push_back(item);
            return;
        };
        let fresh = if row {
            self.queued_rows.insert(key.clone())
        } else {
            !self.seen.contains(&key) && self.queued.insert(key.clone())
        };
        if fresh {
            self.queue.push_back(item);
        }
    }

    async fn run(&mut self) -> Result<()> {
        // Bases d'abord : leurs lignes cochées aussi arrivent alors en lignes, pas en pages.
        let mut roots: Vec<&Root> = self.request.roots.iter().collect();
        roots.sort_by_key(|r| r.object == "page");
        for root in roots {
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
                other => return Err(invalid_input(format!("type Notion inconnu : {other}"))),
            };
            self.enqueue(item);
        }
        let mut done = 0;
        let mut last_pending = 0;
        while let Some(item) = self.queue.pop_front() {
            let read = match item {
                Item::Page { id, parent, page, row } => self.page(&id, parent, page, row).await?,
                Item::Database { id, parent } => self.database(&id, parent).await?,
            };
            // Déjà lue par un autre chemin : ni comptée, ni annoncée.
            let Some(title) = read else { continue };
            done += 1;
            last_pending = self.queue.len();
            (self.progress)(Progress {
                done,
                pending: last_pending,
                title: title.unwrap_or_default(),
            });
        }
        // File vidée par des doublons ignorés : l'avancement retombe à zéro en attente.
        if last_pending > 0 {
            (self.progress)(Progress {
                done,
                pending: 0,
                title: String::new(),
            });
        }
        Ok(())
    }

    fn skip(&self, id: &str) -> bool {
        self.request.existing.contains(id) && !self.request.update.contains(id)
    }

    /// Racine de l'import : sous son parent Notion s'il est déjà dans Inkoi.
    fn root_parent(&self, object: &Value) -> Option<String> {
        parent_of(object).filter(|p| self.request.existing.contains(p))
    }

    async fn page(
        &mut self,
        id: &str,
        parent: Option<String>,
        page: Option<Value>,
        row: bool,
    ) -> Result<Option<Option<String>>> {
        let page_id = notion_page_id(id)?;
        if !self.seen.insert(page_id.clone()) {
            // Ligne déjà lue comme une page ordinaire (cochée seule, avant sa base) : elle
            // redevient une ligne de sa base, sans être relue.
            if row {
                if let Some(index) = self.raws.iter().position(|r| r.id == page_id && !r.row) {
                    let raw = &mut self.raws[index];
                    raw.row = true;
                    raw.parent = parent;
                    let (skip, source, title) = (raw.skip, raw.icon_source.clone(), raw.title.clone());
                    if let (false, Some(page)) = (skip, &page) {
                        self.download_property_files(page).await?;
                        // Icône d'une ligne : pièce jointe, et non l'image incorporée d'une page.
                        let icon = self.hosted_icon(source, true, &title).await?;
                        self.raws[index].icon = icon;
                    }
                }
            }
            return Ok(None);
        }
        let page = match page {
            Some(page) => page,
            None => self.api.get(&format!("/v1/pages/{id}")).await?,
        };
        if page["in_trash"] == true || page["archived"] == true {
            return Ok(Some(None));
        }
        let parent = parent.or_else(|| self.root_parent(&page));
        let title = Some(api::page_title(&page)).filter(|t| !t.trim().is_empty());
        let skip = self.skip(&page_id);
        let blocks = self.children(id, &page_id).await?;
        let icon_source = api::icon(&page["icon"]);
        let mut icon = icon_source.clone();
        let mut cover = api::cover(&page["cover"]);
        if !skip {
            self.download_files(&blocks).await?;
            icon = self
                .hosted_icon(icon, row, title.as_deref().unwrap_or("Sans titre"))
                .await?;
            // Couverture d'une ligne : pièce jointe (la carte la lit) ; d'une page : image `data:`.
            cover = self.hosted_cover(cover, row).await?;
            if row {
                self.download_property_files(&page).await?;
            }
        }
        self.raws.push(Raw {
            id: page_id,
            parent,
            notion_parent: parent_of(&page),
            title: title.clone().unwrap_or_else(|| "Sans titre".into()),
            icon,
            icon_source,
            cover,
            kind: Kind::Document { blocks },
            row,
            skip,
            created: date(&page["created_time"]),
            updated: date(&page["last_edited_time"]),
        });
        Ok(Some(title))
    }

    async fn database(&mut self, id: &str, parent: Option<String>) -> Result<Option<Option<String>>> {
        let page_id = notion_page_id(id)?;
        if !self.seen.insert(page_id.clone()) {
            return Ok(None);
        }
        let database = self.api.get(&format!("/v1/databases/{id}")).await?;
        if database["in_trash"] == true {
            return Ok(Some(None));
        }
        let parent = parent.or_else(|| self.root_parent(&database));
        let title = Some(api::plain(&database["title"])).filter(|t| !t.trim().is_empty());
        let skip = self.skip(&page_id);
        let mut icon = api::icon(&database["icon"]);
        let mut cover = api::cover(&database["cover"]);
        let icon_source = icon.clone();
        if !skip {
            icon = self
                .hosted_icon(icon, false, title.as_deref().unwrap_or("Sans titre"))
                .await?;
            cover = self.hosted_cover(cover, false).await?;
        }
        let views = if skip { Vec::new() } else { self.views(id).await? };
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
            // Vues de cette source (une base à plusieurs sources a des vues pour chacune).
            let source_views: Vec<Value> = views
                .iter()
                .filter(|v| sources.len() == 1 || v["data_source_id"].as_str().is_none_or(|s| same_id(s, source)))
                .cloned()
                .collect();
            for row in &rows {
                if let Some(row_id) = row["id"].as_str() {
                    self.enqueue(Item::Page {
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
                notion_parent: parent_of(&database),
                title: target_title,
                icon: icon.clone(),
                icon_source: icon_source.clone(),
                cover: cover.clone(),
                kind: Kind::Database {
                    schema: schema["properties"].clone(),
                    rows,
                    views: source_views,
                },
                row: false,
                created: date(&database["created_time"]),
                updated: date(&database["last_edited_time"]),
            });
        }
        Ok(Some(title))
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
            if matches!(block["type"].as_str(), Some("child_page" | "child_database")) {
                // Place dans la page, même pour une page déjà lue (choisie avec son parent).
                if let Some(child) = page_id(&block_id) {
                    let rank = self.counters.entry(parent.to_owned()).or_default();
                    self.ranks.entry(child).or_insert((parent.to_owned(), *rank));
                    *rank += 1;
                }
            }
            match block["type"].as_str() {
                Some("child_page") => self.enqueue(Item::Page {
                    id: block_id,
                    parent: Some(parent.to_owned()),
                    page: None,
                    row: false,
                }),
                Some("child_database") => self.enqueue(Item::Database {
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
        let wanted = hosted_files(blocks);
        for (url, name, image_block) in wanted {
            if self.files.contains_key(&url) || !is_notion_file(&url) {
                continue;
            }
            let Some(file) = self.download(&url, &name).await? else {
                continue;
            };
            // Bloc image : une pièce jointe citée par son nœud image (ADR 0020 §2), préparée selon
            // la règle commune. Trop lourde pour être lue, elle reste un fichier joint. Un bloc
            // Fichier reste un fichier joint, octet pour octet, même s'il contient une image.
            let image = if image_block && file.mime.starts_with("image/") && file.size <= MAX_IMAGE {
                self.as_image(&file, &name)?
            } else {
                None
            };
            let block = image.unwrap_or(FileBlock::Attachment {
                id: file.id,
                name: name.clone(),
                mime: file.mime.into(),
                size: file.size,
            });
            self.files.insert(url, block);
        }
        Ok(())
    }

    /// Télécharge un fichier hébergé par Notion en pièce jointe ; `None` s'il est illisible
    /// (signalé à la conversion), l'import continue.
    async fn download(&mut self, url: &str, name: &str) -> Result<Option<Downloaded>> {
        let id = import::new_attachment_id(name);
        if !inkoi_core::is_attachment_id(&id) {
            return Ok(None);
        }
        std::fs::create_dir_all(self.dir).map_err(|e| Error::failed(e.to_string()))?;
        let path = self.dir.join(&id);
        self.written.push(path.clone());
        match self.api.download(url, &path).await {
            Ok(size) => Ok(Some(Downloaded {
                id,
                path,
                size,
                mime: mime(name),
            })),
            Err(e) if e.is(ErrorCode::Cancelled) => Err(e),
            Err(_) => {
                let _ = std::fs::remove_file(&path);
                Ok(None)
            }
        }
    }

    /// Image téléchargée devenue la pièce jointe que son nœud citera : préparée (réduite au-delà
    /// de 5 Mio) et rangée sous l'identifiant de son contenu. Le fichier téléchargé est effacé :
    /// deux images identiques n'en font qu'une.
    fn as_image(&mut self, file: &Downloaded, name: &str) -> Result<Option<FileBlock>> {
        let data = std::fs::read(&file.path).map_err(|e| Error::failed(e.to_string()))?;
        let Ok((image, created)) = import::images::store_image(self.dir, &data, file.mime, name) else {
            return Ok(None);
        };
        let _ = std::fs::remove_file(&file.path);
        self.written.retain(|path| path != &file.path);
        self.written.extend(created);
        if image.metadata_kept {
            self.unclean.insert(image.id.clone());
        }
        Ok(Some(FileBlock::AttachedImage {
            id: image.id,
            ratio: image.ratio,
        }))
    }

    /// Image `data:` d'un fichier téléchargé, effacé ensuite.
    fn inline(&self, file: &Downloaded) -> Result<String> {
        let data = std::fs::read(&file.path).map_err(|e| Error::failed(e.to_string()))?;
        let _ = std::fs::remove_file(&file.path);
        Ok(format!(
            "data:{};base64,{}",
            file.mime,
            base64::engine::general_purpose::STANDARD.encode(data)
        ))
    }

    /// Nom de fichier d'une image d'après son adresse.
    fn image_name(url: &str) -> String {
        let name = file_name(url.split('?').next().unwrap_or(url));
        if mime(&name).starts_with("image/") {
            name
        } else {
            format!("{name}.png")
        }
    }

    /// Icône image hébergée par Notion (elle expire) : téléchargée. D'une page, incorporée ; d'une
    /// ligne de base, pièce jointe préparée comme une image de bloc (ADR 0021 §2 : une ligne
    /// n'écrit jamais d'image `data:`). Trop lourde ou illisible : abandonnée (l'icône du type de
    /// page la remplace, la ligne n'en a pas). Une icône de ligne gardée avec ses métadonnées, faute
    /// de savoir les retirer, figure au rapport sous `title` (ADR 0020 §2).
    async fn hosted_icon(&mut self, icon: Option<String>, row: bool, title: &str) -> Result<Option<String>> {
        let Some(url) = icon.clone().filter(|i| is_notion_file(i)) else {
            return Ok(icon);
        };
        let key = format!("{}{url}", if row { "row-icon:" } else { "" });
        if let Some(found) = self.images.get(&key) {
            return Ok(Some(found.clone()));
        }
        let name = Self::image_name(&url);
        let image = match self.download(&url, &name).await? {
            Some(file) if row && file.mime.starts_with("image/") && file.size <= MAX_IMAGE => {
                match self.as_image(&file, &name)? {
                    Some(FileBlock::AttachedImage { id, .. }) => {
                        if self.unclean.contains(&id) {
                            self.report.issue(title, IssueCode::MetadataKept, name.clone());
                        }
                        Some(id)
                    }
                    _ => None,
                }
            }
            Some(file) if !row && file.mime.starts_with("image/") && file.size <= MAX_INLINE_ICON => {
                Some(self.inline(&file)?)
            }
            _ => None,
        };
        if let Some(image) = &image {
            self.images.insert(key, image.clone());
        }
        Ok(image)
    }

    /// Couverture hébergée par Notion : image `data:` pour une page, pièce jointe pour une ligne
    /// de base (la carte la lit). Trop lourde ou illisible : abandonnée.
    async fn hosted_cover(&mut self, cover: Option<Value>, row: bool) -> Result<Option<Value>> {
        let Some(url) = cover
            .as_ref()
            .and_then(|c| c["value"].as_str())
            .filter(|u| is_notion_file(u))
        else {
            return Ok(cover);
        };
        let url = url.to_owned();
        let key = format!("{}{url}", if row { "row:" } else { "" });
        let image = match self.images.get(&key) {
            Some(found) => Some(found.clone()),
            None => {
                let name = Self::image_name(&url);
                let image = match self.download(&url, &name).await? {
                    Some(file) if row && file.mime.starts_with("image/") => Some(file.id),
                    Some(file) if file.mime.starts_with("image/") && file.size <= MAX_INLINE_IMAGE => {
                        Some(self.inline(&file)?)
                    }
                    _ => None,
                };
                if let Some(image) = &image {
                    self.images.insert(key, image.clone());
                }
                image
            }
        };
        Ok(image.map(|value| json!({ "type": "image", "value": value, "y": 50 })))
    }

    /// Fichiers hébergés par Notion des propriétés Fichiers d'une ligne : pièces jointes.
    async fn download_property_files(&mut self, row: &Value) -> Result<()> {
        let mut wanted = Vec::new();
        for property in row["properties"].as_object().into_iter().flat_map(|p| p.values()) {
            if property["type"] != "files" {
                continue;
            }
            for f in property["files"].as_array().into_iter().flatten() {
                if let Some(url) = f["file"]["url"].as_str() {
                    let name = f["name"]
                        .as_str()
                        .map(str::to_owned)
                        .unwrap_or_else(|| Self::image_name(url));
                    wanted.push((url.to_owned(), name));
                }
            }
        }
        for (url, name) in wanted {
            if self.property_files.contains_key(&url) || !is_notion_file(&url) {
                continue;
            }
            if let Some(file) = self.download(&url, &name).await? {
                self.property_files
                    .insert(url, json!({ "ref": file.id, "name": name, "mime": file.mime }));
            }
        }
        Ok(())
    }

    /// Vues d'une base (`/v1/views`, puis chacune pour sa configuration). Une API qui ne les donne
    /// pas (droits, version) laisse les vues par défaut.
    async fn views(&mut self, database: &str) -> Result<Vec<Value>> {
        let mut ids = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let path = match &cursor {
                Some(cursor) => format!("/v1/views?database_id={database}&page_size=100&start_cursor={cursor}"),
                None => format!("/v1/views?database_id={database}&page_size=100"),
            };
            let page = match self.api.get(&path).await {
                Ok(page) => page,
                Err(e) if e.is(ErrorCode::Cancelled) => return Err(e),
                Err(_) => return Ok(Vec::new()),
            };
            ids.extend(
                page["results"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|v| v["id"].as_str().map(str::to_owned)),
            );
            cursor = page["next_cursor"].as_str().map(str::to_owned);
            if page["has_more"] != true || cursor.is_none() {
                break;
            }
        }
        let mut views = Vec::new();
        for id in ids {
            match self.api.get(&format!("/v1/views/{id}")).await {
                Ok(view) => views.push(view),
                Err(e) if e.is(ErrorCode::Cancelled) => return Err(e),
                Err(_) => {}
            }
        }
        Ok(views)
    }

    /// Conversion de tout ce qui a été lu.
    fn convert(mut self) -> Fetched {
        let now = Utc::now().to_rfc3339();
        let raws = std::mem::take(&mut self.raws);
        // Lignes de base : leur contenu devient celui de la ligne (pas de page à part) ; un lien
        // vers une ligne mène à la ligne, dans sa base (ADR 0021 §5, lot R1.5).
        let row_base: HashMap<String, String> = raws
            .iter()
            .filter(|r| r.row)
            .filter_map(|r| Some((r.id.clone(), r.parent.clone()?)))
            .collect();
        let mut known: BTreeMap<String, PageRef> = BTreeMap::new();
        for raw in &raws {
            let reference = match row_base.get(&raw.id) {
                Some(base) => PageRef {
                    id: base.clone(),
                    title: raw.title.clone(),
                    database: false,
                    row: Some(raw.id.clone()),
                },
                None => PageRef {
                    id: raw.id.clone(),
                    title: raw.title.clone(),
                    database: matches!(raw.kind, Kind::Database { .. }),
                    row: None,
                },
            };
            known.insert(raw.id.clone(), reference);
        }

        // Arborescence : la page qui la contient d'après ses blocs, sinon le parent donné à la
        // lecture, sinon son parent Notion s'il est importé (pages choisies avec leur parent).
        let pages: HashSet<&str> = raws.iter().filter(|r| !r.row).map(|r| r.id.as_str()).collect();
        let existing = &self.request.existing;
        let known_page = |id: &str| pages.contains(id) || existing.contains(id);
        let parent_of = |raw: &Raw| -> Option<String> {
            let found = self
                .ranks
                .get(&raw.id)
                .map(|(p, _)| p.clone())
                .filter(|p| known_page(p) || row_base.contains_key(p))
                .or_else(|| raw.parent.clone())
                .or_else(|| {
                    raw.notion_parent
                        .clone()
                        .filter(|p| p != &raw.id && (known_page(p) || row_base.contains_key(p)))
                })?;
            // Sous-page d'une ligne de base : rangée sous la base.
            Some(row_base.get(&found).cloned().unwrap_or(found))
        };
        let parents: Vec<Option<String>> = raws
            .iter()
            .map(|r| if r.row { r.parent.clone() } else { parent_of(r) })
            .collect();

        // Ordre : celui des blocs du parent, puis celui de la lecture.
        let mut order: Vec<usize> = (0..raws.len()).filter(|&i| !raws[i].row).collect();
        order.sort_by_key(|&i| {
            let rank = self
                .ranks
                .get(&raws[i].id)
                .filter(|(p, _)| Some(p) == parents[i].as_ref())
                .map_or(usize::MAX, |(_, r)| *r);
            (rank, i)
        });
        let mut positions: HashMap<Option<String>, f64> = HashMap::new();
        let mut position_of: HashMap<usize, f64> = HashMap::new();
        for &i in &order {
            let position = positions.entry(parents[i].clone()).or_insert(0.0);
            *position += 1.0;
            position_of.insert(i, *position);
        }

        // Contenu, couverture et icône des lignes.
        let mut row_extras: HashMap<String, RowExtras> = HashMap::new();
        for raw in raws.iter().filter(|r| r.row && !r.skip) {
            let Kind::Document { blocks } = &raw.kind else { continue };
            let mut assets = FetchAssets {
                known: &known,
                existing: &self.request.existing,
                files: &self.files,
                unclean: &self.unclean,
                report: &mut self.report,
                title: &raw.title,
            };
            let content = (!blocks.is_empty()).then(|| doc(api::convert_blocks(blocks, &mut assets)));
            let cover = raw.cover.as_ref().and_then(|c| c["value"].as_str()).map(str::to_owned);
            // Emoji, pièce jointe ou image distante ; jamais une image `data:` (ADR 0020).
            let icon = raw.icon.clone().filter(|i| !i.starts_with("data:"));
            row_extras.insert(raw.id.clone(), RowExtras { content, cover, icon });
        }

        let mut fetched = Fetched::default();
        for (i, raw) in raws.into_iter().enumerate() {
            if raw.row {
                continue;
            }
            if raw.skip {
                self.report.skipped += 1;
                continue;
            }
            let mut assets = FetchAssets {
                known: &known,
                existing: &self.request.existing,
                files: &self.files,
                unclean: &self.unclean,
                report: &mut self.report,
                title: &raw.title,
            };
            let (kind, content) = match &raw.kind {
                Kind::Document { blocks } => (PageKind::Document, doc(api::convert_blocks(blocks, &mut assets))),
                Kind::Database { schema, rows, views } => {
                    assets.report.databases += 1;
                    assets.report.rows += rows.len();
                    let files = &self.property_files;
                    let file = |url: &str, _name: &str| files.get(url).cloned();
                    let extras = api::DatabaseExtras {
                        views,
                        file: Some(&file),
                    };
                    let (mut content, issues) = api::database_content_with(schema, rows, &extras, &now);
                    for issue in issues {
                        assets.report.issue(&raw.title, IssueCode::ViewPartial, issue);
                    }
                    for row in content["rows"].as_array_mut().into_iter().flatten() {
                        let Some(extras) = row["id"].as_str().and_then(|id| row_extras.get(id)) else {
                            continue;
                        };
                        if let Some(body) = &extras.content {
                            row["content"] = body.clone();
                        }
                        if let Some(cover) = &extras.cover {
                            row["cover"] = cover.clone().into();
                        }
                        if let Some(icon) = &extras.icon {
                            row["icon"] = icon.clone().into();
                        }
                    }
                    (PageKind::Database, content)
                }
            };
            let page = ImportedPage {
                id: raw.id.clone(),
                parent_id: parents[i].clone(),
                title: raw.title,
                icon: raw.icon,
                cover: raw.cover,
                kind,
                content,
                schema: inkoi_core::FIRST_SCHEMA,
                position: position_of.get(&i).copied().unwrap_or(1.0),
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

/// Contenu, couverture et icône d'une ligne lue comme une page.
struct RowExtras {
    content: Option<Value>,
    cover: Option<String>,
    icon: Option<String>,
}

/// Pièces jointes citées : blocs fichier et images des documents (ADR 0020), et dans une base,
/// contenu, couverture, icône et fichiers de chaque ligne.
fn attachment_ids(content: &Value) -> Vec<String> {
    let mut ids = import::images::cited_images(content);
    let mut stack = vec![content];
    for row in content["rows"].as_array().into_iter().flatten() {
        ids.extend(import::images::cited_images(&row["content"]));
        stack.push(&row["content"]);
        // Une icône emoji n'est pas un nom de fichier : elle ne retient rien.
        for image in [&row["cover"], &row["icon"]] {
            if let Some(id) = image.as_str() {
                ids.push(id.to_owned());
            }
        }
        for cell in row["cells"].as_object().into_iter().flat_map(|c| c.values()) {
            for file in cell.as_array().into_iter().flatten() {
                if let Some(reference) = file["ref"].as_str() {
                    ids.push(reference.to_owned());
                }
            }
        }
    }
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

/// Fichiers hébergés par Notion que citent ces blocs et leurs enfants : adresse, nom, et si le
/// bloc est un **bloc image**. Ce qui est un fichier dans Notion (bloc Fichier, PDF, vidéo, son)
/// reste un fichier joint dans Inkoi, même s'il contient une image.
pub(crate) fn hosted_files(blocks: &[Value]) -> Vec<(String, String, bool)> {
    let mut stack: Vec<&Value> = blocks.iter().collect();
    let mut wanted = Vec::new();
    while let Some(block) = stack.pop() {
        let kind = block["type"].as_str().unwrap_or_default();
        if matches!(kind, "image" | "file" | "pdf" | "video" | "audio") && block[kind]["type"] == "file" {
            if let Some(url) = block[kind]["file"]["url"].as_str() {
                let name = block[kind]["name"]
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or_else(|| file_name(url.split('?').next().unwrap_or(url)));
                wanted.push((url.to_owned(), name, kind == "image"));
            }
        }
        stack.extend(block["children"].as_array().into_iter().flatten());
    }
    wanted
}

struct FetchAssets<'a> {
    known: &'a BTreeMap<String, PageRef>,
    existing: &'a HashSet<String>,
    files: &'a HashMap<String, FileBlock>,
    /// Images enregistrées avec leurs métadonnées, faute de savoir les retirer (identifiants).
    unclean: &'a HashSet<String>,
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
            row: None,
        })
    }

    fn file(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        let file = self.files.get(href).cloned()?;
        if matches!(&file, FileBlock::AttachedImage { id, .. } if self.unclean.contains(id)) {
            self.issue(IssueCode::MetadataKept, label.to_owned());
        }
        Some(file)
    }

    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(self.title, code, detail);
    }
}
