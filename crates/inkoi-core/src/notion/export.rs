//! Export Notion « Markdown & CSV » → pages d'Inkoi.
//!
//! Forme d'un export :
//!
//! ```text
//! Projets 1a2b….md            page (titre + identifiant Notion dans le nom)
//! Projets 1a2b…/              ses sous-pages et ses fichiers
//!   Réunion 3c4d….md
//!   schema.png
//!   Tâches 5e6f….csv          base (Tâches 5e6f…_all.csv : toutes les lignes)
//!   Tâches 5e6f…/             une page par ligne : propriétés puis contenu
//!     Écrire le plan 7a8b….md
//! Export-…-Part-2.zip         gros export découpé : ZIP imbriqués, même arborescence
//! ```
//!
//! La lecture et la conversion ([`plan`]) se font sans la base : l'application ne la verrouille
//! que pour l'écriture finale ([`Plan::commit`]).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::Value;
use zip::ZipArchive;

use super::blocks::{self as b, Assets, FileBlock, PageRef};
use super::markdown::{self, file_name};
use super::{database, split_title, IssueCode, NotionError, NotionReport, Result};
use crate::import::images::{cited_images, clean_image, ImportedImages};
use crate::import::{self, ImportFolder, ImportedPage};
use crate::{PageKind, SqliteStore};

/// Fichiers lus en mémoire jusqu'à cette taille : textes (`.md`, `.csv`) à convertir, images à
/// préparer. Au-delà, un fichier reste une pièce jointe recopiée telle quelle.
const MAX_TEXT: u64 = 32 * 1024 * 1024;
/// Profondeur des ZIP imbriqués (export découpé en parties, parfois rangées dans un dossier).
const MAX_NESTING: usize = 2;

pub(crate) trait ReadSeek: Read + Seek {}
impl<T: Read + Seek> ReadSeek for T {}

#[derive(Debug, Clone, Copy)]
pub(crate) struct Entry {
    archive: usize,
    index: usize,
    pub(crate) size: u64,
    /// Somme de contrôle annoncée par l'archive : dit, avec la taille, si un fichier a changé.
    pub(crate) crc32: u32,
}

/// Fichiers de l'export, ZIP imbriqués mis à plat (une partie est copiée dans un fichier
/// temporaire, effacé à la fin).
pub(crate) struct Source {
    archives: Vec<ZipArchive<Box<dyn ReadSeek>>>,
    pub(crate) files: BTreeMap<String, Entry>,
    temporary: Vec<PathBuf>,
}

impl Drop for Source {
    fn drop(&mut self) {
        for path in &self.temporary {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Chemin sans `.`, `..` ni séparateur Windows.
pub(crate) fn normalize(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for segment in path.split(['/', '\\']) {
        match segment {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    parts.join("/")
}

pub(crate) fn parent_dir(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

pub(crate) fn extension(path: &str) -> String {
    path.rsplit_once('.')
        .filter(|(stem, _)| !stem.ends_with('/'))
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default()
}

/// Chemin d'un fichier de TextBundle ramené à la disposition d'un export Markdown ; `None` pour
/// ce qui ne s'importe pas (`info.json`).
pub(crate) fn textbundle_path(path: &str) -> Option<String> {
    let lower = path.to_ascii_lowercase();
    let Some(at) = lower.find(".textbundle/") else {
        return Some(path.to_owned());
    };
    let (bundle, inside) = (&path[..at], &path[at + ".textbundle/".len()..]);
    let inside_lower = inside.to_ascii_lowercase();
    if matches!(inside_lower.as_str(), "text.md" | "text.markdown" | "text.txt") {
        Some(format!("{bundle}.md"))
    } else if let Some(rest) = inside_lower.strip_prefix("assets/").map(|_| &inside["assets/".len()..]) {
        Some(format!("{bundle}.assets/{rest}"))
    } else if inside_lower == "info.json" {
        None
    } else {
        Some(format!("{bundle}.assets/{inside}"))
    }
}

fn is_text_page(path: &str) -> bool {
    matches!(extension(path).as_str(), "md" | "csv")
}

impl Source {
    pub(crate) fn open(reader: Box<dyn ReadSeek>) -> Result<Self> {
        let source = Self::open_any(reader)?;
        if !source.files.keys().any(|p| is_text_page(p)) {
            return Err(NotionError::NotAnExport);
        }
        Ok(source)
    }

    /// Archive lue sans exiger de page Markdown ou CSV (export Google Keep : du JSON).
    pub(crate) fn open_any(reader: Box<dyn ReadSeek>) -> Result<Self> {
        let zip = ZipArchive::new(reader).map_err(|_| NotionError::NotAnExport)?;
        let mut source = Source {
            archives: Vec::new(),
            files: BTreeMap::new(),
            temporary: Vec::new(),
        };
        source.add(zip, "", 0)?;
        Ok(source)
    }

    fn add(&mut self, mut zip: ZipArchive<Box<dyn ReadSeek>>, prefix: &str, depth: usize) -> Result<()> {
        let archive = self.archives.len();
        let mut nested = Vec::new();
        for index in 0..zip.len() {
            let file = zip.by_index_raw(index)?;
            if !file.is_file() {
                continue;
            }
            // Nom en UTF-8 même sans l'indicateur qui le dit (Info-ZIP, certains exports Notion) ;
            // sinon, le décodage du ZIP (CP437).
            let raw = std::str::from_utf8(file.name_raw()).map_or_else(|_| file.name().to_owned(), str::to_owned);
            let name = normalize(&format!("{prefix}/{raw}"));
            // TextBundle (Craft, Bear, Ulysses…) : `X.textbundle/text.md` devient le document
            // `X.md` et ses `assets/` le dossier `X.assets/` ; `info.json` n'a rien à importer.
            let Some(name) = textbundle_path(&name) else {
                continue;
            };
            let base = name.rsplit('/').next().unwrap_or_default();
            if name.starts_with("__MACOSX/") || base == ".DS_Store" || base.is_empty() {
                continue;
            }
            let entry = Entry {
                archive,
                index,
                size: file.size(),
                crc32: file.crc32(),
            };
            if matches!(extension(&name).as_str(), "zip" | "textpack") && depth < MAX_NESTING {
                nested.push((name, entry));
            } else {
                self.files.entry(name).or_insert(entry);
            }
        }
        self.archives.push(zip);
        for (name, entry) in nested {
            // Partie d'un export découpé : copiée à part, puis lue comme le reste. Un ZIP sans
            // page dedans est un simple fichier joint par l'utilisateur.
            let path = std::env::temp_dir().join(format!("notylus-notion-{}.zip", uuid::Uuid::new_v4().simple()));
            {
                let mut part = self.archives[entry.archive].by_index(entry.index)?;
                let mut out = File::create(&path)?;
                // Une partie imbriquée suit la limite d'une pièce jointe.
                let limit = import::MAX_IMPORTED_FILE;
                if std::io::copy(&mut (&mut part).take(limit + 1), &mut out)? > limit {
                    return Err(std::io::Error::new(std::io::ErrorKind::InvalidData, "partie trop volumineuse").into());
                }
            }
            self.temporary.push(path.clone());
            let inner = File::open(&path)
                .ok()
                .and_then(|f| ZipArchive::new(Box::new(std::io::BufReader::new(f)) as Box<dyn ReadSeek>).ok());
            match inner {
                Some(inner) if inner.file_names().any(is_text_page) => {
                    self.add(inner, parent_dir(&name), depth + 1)?;
                }
                _ => {
                    self.files.entry(name).or_insert(entry);
                }
            }
        }
        Ok(())
    }

    pub(crate) fn read(&mut self, path: &str) -> std::io::Result<Vec<u8>> {
        let entry = self.files[path];
        let mut file = self.archives[entry.archive]
            .by_index(entry.index)
            .map_err(std::io::Error::other)?;
        // Taille réelle bornée : celle annoncée par l'archive n'est pas crue.
        import::read_limited(&mut file, MAX_TEXT)
    }

    fn copy_to(&mut self, path: &str, dir: &Path, id: &str) -> std::io::Result<bool> {
        let entry = self.files[path];
        let mut file = self.archives[entry.archive]
            .by_index(entry.index)
            .map_err(std::io::Error::other)?;
        import::copy_attachment(dir, id, &mut file)
    }
}

/// Type MIME d'après l'extension (pièces jointes importées).
pub fn mime(path: &str) -> &'static str {
    match extension(path).as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "ogg" => "audio/ogg",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "txt" => "text/plain",
        "csv" => "text/csv",
        "md" => "text/markdown",
        "json" => "application/json",
        "zip" => "application/zip",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/* ── Arborescence ────────────────────────────────────────────────────────── */

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum NodeKind {
    Document,
    Database,
    Folder,
}

#[derive(Debug)]
struct Node {
    kind: NodeKind,
    /// Fichier `.md` ou `.csv` (vide pour un dossier).
    path: String,
    id: String,
    title: String,
    icon: Option<String>,
    parent: Option<usize>,
    /// Page d'une ligne de base : son parent est la base.
    row: bool,
    /// Déjà dans la base (import précédent) : ni convertie, ni réécrite.
    existing: bool,
    content: Value,
    /// Pages citées par celle-ci, dans l'ordre : sert à ranger les sous-pages comme dans Notion.
    links: Vec<usize>,
    /// La page sera écrite (un dossier vide ou une ligne sans contenu ne l'est pas).
    keep: bool,
    /// Fichier d'une ligne retrouvé dans le CSV de sa base (lot R1.5) : la ligne prend son
    /// identifiant, son icône et son corps ; il n'est pas une page à part.
    in_row: bool,
    /// Titre tel qu'écrit, emoji de tête compris (`title` en est retiré, il devient l'icône) :
    /// relie d'abord le fichier d'une ligne à la ligne du CSV.
    full_title: String,
    /// Propriétés en tête du fichier d'une ligne (`Note: 2`), dans l'ordre : départagent deux
    /// lignes de même titre.
    properties: Vec<(String, String)>,
}

struct Tree {
    nodes: Vec<Node>,
    /// Fichier `.md` / `.csv` (et alias `X.csv` d'une base `X_all.csv`) → nœud.
    by_path: HashMap<String, usize>,
    by_dir: HashMap<String, usize>,
    by_notion_id: HashMap<String, usize>,
}

impl Tree {
    fn build(source: &Source, existing: &HashSet<String>) -> Tree {
        let mut tree = Tree {
            nodes: Vec::new(),
            by_path: HashMap::new(),
            by_dir: HashMap::new(),
            by_notion_id: HashMap::new(),
        };
        let paths: HashSet<&str> = source.files.keys().map(String::as_str).collect();
        let mut pages: Vec<(&str, NodeKind, String)> = Vec::new();
        for (path, entry) in &source.files {
            if entry.size > MAX_TEXT {
                continue;
            }
            match extension(path).as_str() {
                "md" => pages.push((path, NodeKind::Document, path[..path.len() - 3].to_owned())),
                "csv" => {
                    let stem = &path[..path.len() - 4];
                    if let Some(base) = stem.strip_suffix("_all") {
                        pages.push((path, NodeKind::Database, base.to_owned()));
                    } else if !paths.contains(format!("{stem}_all.csv").as_str()) {
                        pages.push((path, NodeKind::Database, stem.to_owned()));
                    }
                }
                _ => {}
            }
        }
        for (path, kind, own_dir) in pages {
            let (title, notion_id) = split_title(own_dir.rsplit('/').next().unwrap_or_default());
            let id = notion_id
                .clone()
                .filter(|id| !tree.by_notion_id.contains_key(&id.replace('-', "")))
                .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
            let index = tree.nodes.len();
            if let Some(notion) = &notion_id {
                tree.by_notion_id.entry(notion.replace('-', "")).or_insert(index);
            }
            tree.by_path.insert(path.to_owned(), index);
            if kind == NodeKind::Database {
                tree.by_path.insert(format!("{own_dir}.csv"), index);
            }
            tree.by_dir.entry(own_dir.clone()).or_insert(index);
            tree.nodes.push(Node {
                kind,
                path: path.to_owned(),
                existing: existing.contains(&id),
                id,
                title: if title.is_empty() { "Sans titre".into() } else { title },
                icon: None,
                parent: None,
                row: false,
                content: Value::Null,
                links: Vec::new(),
                keep: true,
                in_row: false,
                full_title: String::new(),
                properties: Vec::new(),
            });
        }
        for index in 0..tree.nodes.len() {
            let dir = parent_dir(&tree.nodes[index].path).to_owned();
            let parent = tree.owner(&dir, existing);
            if let Some(parent) = parent {
                // Fichier d'une ligne de base : la page de la ligne.
                tree.nodes[index].row =
                    tree.nodes[parent].kind == NodeKind::Database && tree.nodes[index].kind == NodeKind::Document;
            }
            tree.nodes[index].parent = parent;
        }
        tree
    }

    /// Page qui porte le dossier `dir` ; un dossier sans page devient une page « dossier ».
    fn owner(&mut self, dir: &str, existing: &HashSet<String>) -> Option<usize> {
        if dir.is_empty() {
            return None;
        }
        if let Some(index) = self.by_dir.get(dir) {
            return Some(*index);
        }
        let parent = self.owner(parent_dir(dir), existing);
        let (title, notion_id) = split_title(dir.rsplit('/').next().unwrap_or_default());
        let id = notion_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let index = self.nodes.len();
        self.by_dir.insert(dir.to_owned(), index);
        self.nodes.push(Node {
            kind: NodeKind::Folder,
            path: String::new(),
            existing: existing.contains(&id),
            id,
            title: if title.is_empty() { "Sans titre".into() } else { title },
            icon: None,
            parent,
            row: false,
            content: Value::Null,
            links: Vec::new(),
            keep: true,
            in_row: false,
            full_title: String::new(),
            properties: Vec::new(),
        });
        Some(index)
    }

    /// Page à citer pour un nœud, pendant la lecture. Une ligne de base est citée sous son propre
    /// identifiant : sa place (la ligne dans sa base, sa base, ou sa page) n'est connue qu'une fois
    /// toutes les pages lues, et ses liens sont alors reciblés (`row_target`, `retarget`).
    fn reference(&self, index: usize) -> PageRef {
        let node = &self.nodes[index];
        PageRef {
            id: node.id.clone(),
            title: node.title.clone(),
            database: node.kind == NodeKind::Database,
            row: None,
        }
    }

    /// Où mène un lien vers le fichier d'une ligne qui n'est pas une page : la ligne, dans sa base
    /// (lot R1.5) ; à défaut (ligne sans corps que le CSV ne nomme pas), la base.
    fn row_target(&self, index: usize) -> PageRef {
        let node = &self.nodes[index];
        if let Some(base) = node.parent.filter(|_| node.in_row) {
            return PageRef {
                id: self.nodes[base].id.clone(),
                title: node.title.clone(),
                database: false,
                row: Some(node.id.clone()),
            };
        }
        let mut index = index;
        while self.nodes[index].row && !self.nodes[index].keep {
            match self.nodes[index].parent {
                Some(parent) => index = parent,
                None => break,
            }
        }
        self.reference(index)
    }
}

/// Image d'une archive devenue pièce jointe (ADR 0020 §2) : elle n'entre plus dans le contenu de la
/// page, le nœud `image` la cite. Le fichier d'origine est recopié de l'archive à l'écriture ; une
/// image réduite (plus de 5 Mio) attend en mémoire (`import::images`).
///
/// `None` : l'image reste un fichier joint ordinaire, parce qu'elle est trop lourde pour être lue
/// ici. Le même fichier peut aussi être joint par un lien : c'est alors un autre fichier joint,
/// recopié tel quel sous son propre identifiant.
pub(crate) fn source_image(
    source: &mut Source,
    path: &str,
    images: &mut ImportedImages,
) -> std::io::Result<Option<FileBlock>> {
    if let Some((id, ratio)) = images.known(path) {
        return Ok(Some(FileBlock::AttachedImage { id, ratio }));
    }
    if source.files[path].size > MAX_TEXT {
        return Ok(None);
    }
    let data = source.read(path)?;
    let image = images.attach(&data, mime(path), &file_name(path), false);
    images.remember(path, &image);
    Ok(Some(FileBlock::AttachedImage {
        id: image.id,
        ratio: image.ratio,
    }))
}

/* ── Conversion ──────────────────────────────────────────────────────────── */

/// Ce que la conversion d'une page demande au reste de l'export.
struct PageAssets<'a> {
    source: &'a mut Source,
    tree: &'a Tree,
    dir: String,
    title: String,
    report: &'a mut NotionReport,
    /// Pièces jointes à copier : chemin dans l'export → identifiant.
    attachments: &'a mut BTreeMap<String, String>,
    images: &'a mut ImportedImages,
    referenced: &'a mut HashSet<String>,
    links: Vec<usize>,
}

/// Identifiant Notion à la fin d'une adresse notion.so (`…/Titre-1a2b…?v=…`).
fn notion_url_id(href: &str) -> Option<String> {
    let lower = href.to_ascii_lowercase();
    if !(lower.contains("notion.so/") || lower.contains("notion.site/")) {
        return None;
    }
    let path = lower.split(['?', '#']).next()?;
    let tail: String = path
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_hexdigit() || *c == '-')
        .collect();
    let hex: String = tail.chars().rev().filter(|c| *c != '-').collect();
    (hex.len() >= 32).then(|| hex[hex.len() - 32..].to_owned())
}

impl PageAssets<'_> {
    /// Chemin dans l'export d'un lien relatif (encodé ou non).
    fn resolve(&self, href: &str) -> Option<String> {
        let href = href.split(['#', '?']).next().unwrap_or(href);
        let decoded = percent_encoding::percent_decode_str(href).decode_utf8_lossy();
        let found = [decoded.as_ref(), href]
            .into_iter()
            .map(|h| normalize(&format!("{}/{h}", self.dir)))
            .find(|p| self.source.files.contains_key(p) || self.tree.by_path.contains_key(p));
        found
    }
}

impl Assets for PageAssets<'_> {
    fn page(&mut self, href: &str) -> Option<PageRef> {
        let index = match notion_url_id(href) {
            Some(id) => *self.tree.by_notion_id.get(&id)?,
            None if href.contains("://") => return None,
            None => *self.tree.by_path.get(&self.resolve(href)?)?,
        };
        self.links.push(index);
        Some(self.tree.reference(index))
    }

    fn image(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        // Image écrite dans le texte même (`![…](data:image/png;base64,…)`) : une pièce jointe
        // comme les autres.
        if let Some(image) = self.images.attach_embedded(href) {
            return Some(FileBlock::AttachedImage {
                id: image.id,
                ratio: image.ratio,
            });
        }
        let path = self.resolve(href).filter(|p| self.source.files.contains_key(p))?;
        if mime(&path).starts_with("image/") {
            match source_image(self.source, &path, self.images) {
                Ok(Some(image)) => {
                    self.referenced.insert(path);
                    return Some(image);
                }
                // Trop lourde pour être lue : elle reste un fichier joint.
                Ok(None) => self.issue(IssueCode::ImageAsAttachment, label.to_owned()),
                Err(e) => {
                    self.issue(IssueCode::MissingFile, format!("{label} ({e})"));
                    return None;
                }
            }
        }
        self.file(href, label)
    }

    fn file(&mut self, href: &str, _label: &str) -> Option<FileBlock> {
        let path = self.resolve(href).filter(|p| self.source.files.contains_key(p))?;
        self.referenced.insert(path.clone());
        let size = self.source.files[&path].size;
        let mime = mime(&path);
        let id = self
            .attachments
            .entry(path.clone())
            .or_insert_with(|| import::new_attachment_id(&path))
            .clone();
        Some(FileBlock::Attachment {
            id,
            name: file_name(&path),
            mime: mime.to_owned(),
            size,
        })
    }

    fn issue(&mut self, code: IssueCode, detail: String) {
        self.report.issue(&self.title, code, detail);
    }
}

pub(crate) fn read_text(
    source: &mut Source,
    path: &str,
    title: &str,
    report: &mut NotionReport,
) -> std::io::Result<String> {
    let data = source.read(path)?;
    Ok(match String::from_utf8(data) {
        Ok(text) => text,
        Err(e) => {
            report.issue(title, IssueCode::UnreadableText, file_name(path));
            String::from_utf8_lossy(e.as_bytes()).into_owned()
        }
    })
}

/// Retire les lignes de propriétés (`Statut: Fait`) qu'une page de ligne porte sous son titre :
/// elles sont déjà dans la base.
fn strip_properties(text: &str, headers: &[String]) -> String {
    let mut lines = text.lines().peekable();
    let mut out = String::with_capacity(text.len());
    // Titre et lignes vides qui le suivent.
    while let Some(line) = lines.peek() {
        if line.trim().is_empty() || (out.is_empty() && line.starts_with("# ")) {
            out.push_str(line);
            out.push('\n');
            lines.next();
        } else {
            break;
        }
    }
    while let Some(line) = lines.peek() {
        let is_property = line
            .split_once(": ")
            .is_some_and(|(key, _)| headers.iter().any(|h| h == key.trim()));
        if is_property {
            lines.next();
        } else {
            break;
        }
    }
    for line in lines {
        out.push_str(line);
        out.push('\n');
    }
    out
}

/// Retire le titre `# …` en tête (déjà le titre de la page) ; renvoie son texte.
pub(crate) fn take_title(blocks: &mut Vec<Value>) -> Option<String> {
    let first = blocks.first()?;
    if first["type"] == "heading" && first["attrs"]["level"] == 1 {
        let title = b::plain_text(first).trim().to_owned();
        blocks.remove(0);
        return (!title.is_empty()).then_some(title);
    }
    None
}

/// Lecture et conversion de l'export, sans toucher à la base ; à écrire avec [`Plan::commit`].
pub struct Plan {
    source: Source,
    pages: Vec<ImportedPage>,
    attachments: BTreeMap<String, String>,
    /// Images dont les octets attendent en mémoire (réduites, ou sans fichier dans la source).
    images: ImportedImages,
    report: NotionReport,
    /// Icône du dossier qui reçoit les pages racines.
    folder_icon: &'static str,
    /// Métadonnées à poser sur les pages écrites : étiquettes, épingle (Evernote, Keep).
    meta: Vec<(String, crate::model::PageMetaPatch)>,
    /// L'empreinte de chaque page écrite est notée (`crate::import::reimport`) : la source donne
    /// des identifiants stables et peut être réimportée (Craft).
    tracked: bool,
    /// Page de chaque remarque du rapport (rang dans `report.issues`, identifiant de la page) :
    /// un réimport ne garde que celles des pages qu'il écrit.
    issue_pages: Vec<(usize, String)>,
}

impl Plan {
    /// Plan d'un autre import d'archive (Craft) : mêmes règles d'écriture.
    pub(crate) fn new(
        source: Source,
        pages: Vec<ImportedPage>,
        attachments: BTreeMap<String, String>,
        report: NotionReport,
        folder_icon: &'static str,
    ) -> Self {
        Self {
            source,
            pages,
            attachments,
            images: ImportedImages::default(),
            report,
            folder_icon,
            meta: Vec::new(),
            tracked: false,
            issue_pages: Vec::new(),
        }
    }

    /// Images de l'import gardées en mémoire jusqu'à l'écriture : seules celles que les pages
    /// citent sont retenues.
    ///
    /// C'est aussi ici, pour tous les imports de fichiers, qu'une image gardée avec ses métadonnées
    /// entre au rapport, sous la page qui la cite (ADR 0020 §2).
    pub(crate) fn with_images(mut self, mut images: ImportedImages) -> Self {
        let mut used = HashSet::new();
        for page in &self.pages {
            let mut cited = cited_images(&page.content);
            cited.sort();
            cited.dedup();
            for id in cited {
                if let Some(name) = images.metadata_kept(&id) {
                    let rank = self.report.issues.len();
                    self.report.issue(&page.title, IssueCode::MetadataKept, name.to_owned());
                    if self.report.issues.len() > rank {
                        self.issue_pages.push((rank, page.id.clone()));
                    }
                }
                used.insert(id);
            }
        }
        images.retain(|id| used.contains(id));
        self.images = images;
        self
    }

    /// Source aux identifiants stables, que l'on peut réimporter : l'empreinte des pages écrites
    /// est notée. `issue_pages` : page de chaque remarque du rapport (rang, identifiant).
    pub(crate) fn tracked(mut self, issue_pages: Vec<(usize, String)>) -> Self {
        self.tracked = true;
        // Celles que le plan a ajoutées lui-même (images) sont déjà rangées.
        self.issue_pages.extend(issue_pages);
        self
    }

    /// Métadonnées des pages (étiquettes, épingle), posées après leur écriture.
    pub(crate) fn with_meta(mut self, meta: Vec<(String, crate::model::PageMetaPatch)>) -> Self {
        self.meta = meta;
        self
    }
}

/// Lit et convertit un export. `existing` : identifiants des pages déjà présentes, qui ne sont
/// ni converties ni réécrites (second import du même export), et `<base>/<ligne>` des lignes qui
/// ont déjà un contenu (`SqliteStore::rows_with_content`) : le fichier d'une telle ligne n'en
/// refait pas une page.
pub fn plan<R: Read + Seek + 'static>(reader: R, existing: &HashSet<String>) -> Result<Plan> {
    let mut source = Source::open(Box::new(reader))?;
    let mut tree = Tree::build(&source, existing);
    let mut report = NotionReport::default();
    let mut attachments = BTreeMap::new();
    let mut images = ImportedImages::default();
    let mut referenced = HashSet::new();
    let now = Utc::now().to_rfc3339();

    // 1. Bases d'abord : les pages de leurs lignes en dépendent (propriétés à retirer, lignes à
    // relier à leur fichier).
    let mut headers: HashMap<usize, Vec<String>> = HashMap::new();
    let mut tables: HashMap<usize, Vec<Vec<String>>> = HashMap::new();
    for index in 0..tree.nodes.len() {
        if tree.nodes[index].kind != NodeKind::Database {
            continue;
        }
        let path = tree.nodes[index].path.clone();
        let title = tree.nodes[index].title.clone();
        let text = read_text(&mut source, &path, &title, &mut report)?;
        match database::read_csv(&text) {
            Ok(table) => {
                if !tree.nodes[index].existing {
                    report.rows += table.rows.len();
                    tree.nodes[index].content = database::database(&table, &now);
                }
                headers.insert(index, table.headers);
                tables.insert(index, table.rows);
            }
            Err(e) => {
                // CSV illisible : gardé tel quel, dans un document.
                report.issue(&title, IssueCode::InvalidCsv, e.to_string());
                tree.nodes[index].kind = NodeKind::Document;
                tree.nodes[index].content = b::doc(vec![b::code_block(Some("csv"), &text)]);
            }
        }
    }

    // Fichiers des lignes d'une base déjà importée : la base n'est pas réécrite. Une ligne qui y
    // porte déjà son contenu (même identifiant) ne le reprend pas : un second import du même
    // export ne duplique rien (lot R1.5). Une ligne ajoutée, ou remplie, depuis le premier import
    // garde le sien dans une page sous la base, comme avant le lot, et le rapport le dit. Le
    // document qu'un import d'avant avait fait d'une ligne reste, lui, où il est.
    let mut as_pages = Vec::new();
    for index in 0..tree.nodes.len() {
        let node = &tree.nodes[index];
        let Some(base) = node.parent.filter(|p| tree.nodes[*p].existing) else {
            continue;
        };
        if !node.row || node.existing {
            continue;
        }
        if existing.contains(&format!("{}/{}", tree.nodes[base].id, node.id)) {
            tree.nodes[index].keep = false;
        } else {
            as_pages.push(index);
        }
    }

    // 2. Documents (et pages des lignes).
    for index in 0..tree.nodes.len() {
        let node = &tree.nodes[index];
        if node.kind != NodeKind::Document || node.existing || !node.keep || !node.content.is_null() {
            continue;
        }
        let (path, title, row, parent) = (node.path.clone(), node.title.clone(), node.row, node.parent);
        let mut text = read_text(&mut source, &path, &title, &mut report)?;
        let mut properties = Vec::new();
        if row {
            if let Some(headers) = parent.and_then(|p| headers.get(&p)) {
                properties = row_properties(&text, headers);
                text = strip_properties(&text, headers);
            }
        }
        let mut assets = PageAssets {
            source: &mut source,
            tree: &tree,
            dir: parent_dir(&path).to_owned(),
            title: title.clone(),
            report: &mut report,
            attachments: &mut attachments,
            images: &mut images,
            referenced: &mut referenced,
            links: Vec::new(),
        };
        let mut blocks = markdown::convert(&text, &mut assets);
        let links = std::mem::take(&mut assets.links);
        let heading = take_title(&mut blocks);
        let node = &mut tree.nodes[index];
        node.links = links;
        node.properties = properties;
        if let Some(heading) = heading {
            node.title = heading;
        }
        node.full_title = node.title.clone();
        if let Some((icon, rest)) = b::leading_emoji(&node.title.clone()) {
            if !rest.is_empty() {
                node.icon = Some(icon);
                node.title = rest.to_owned();
            }
        }
        // Ligne de base sans contenu : déjà dans la base, pas besoin d'une page.
        if row && blocks.is_empty() {
            node.keep = false;
        }
        node.content = b::doc(blocks);
    }

    // 2 bis. Lignes des bases (lot R1.5, ADR 0021 §6) : le fichier d'une ligne lui donne son
    // identifiant Notion, son icône et son corps, comme l'import par l'API, et n'est plus une page
    // à part. Le CSV ne porte pas l'identifiant : ligne et fichier se retrouvent par le titre,
    // dans l'ordre pour deux lignes de même titre. Un fichier qu'aucune ligne ne nomme reste une
    // page, comme avant ; le document d'un import précédent reste où il est (ni déplacé, ni
    // supprimé), et ses liens y mènent toujours.
    for index in as_pages {
        let node = &tree.nodes[index];
        if node.keep {
            report.issue(&node.title, IssueCode::RowAsPage, node.title.clone());
        }
    }
    let bodies = attach_rows(&mut tree, &tables, &mut report);

    // 3. Fichiers cités par aucune page : joints à la page qui porte leur dossier.
    let orphans: Vec<String> = source
        .files
        .keys()
        .filter(|p| !referenced.contains(*p) && !tree.by_path.contains_key(*p))
        .cloned()
        .collect();
    let mut loose: Vec<Value> = Vec::new();
    'files: for path in orphans {
        // Remonte jusqu'au premier document qui sera écrit ; un fichier d'une page déjà
        // importée l'a été avec elle.
        let mut owner = tree.by_dir.get(parent_dir(&path)).copied();
        while let Some(index) = owner {
            let node = &tree.nodes[index];
            if node.existing {
                continue 'files;
            }
            if node.kind == NodeKind::Document && (node.keep || node.in_row) {
                break;
            }
            owner = node.parent;
        }
        let entry = source.files[&path];
        let name = file_name(&path);
        let id = import::new_attachment_id(&path);
        let block = b::attachment(&id, &name, mime(&path), entry.size);
        let code = if is_text_page(&path) {
            IssueCode::TooLarge
        } else {
            IssueCode::OrphanFile
        };
        attachments.insert(path, id);
        match owner {
            Some(index) => {
                let title = tree.nodes[index].title.clone();
                report.issue(&title, code, name);
                if let Some(content) = tree.nodes[index].content["content"].as_array_mut() {
                    content.push(block);
                }
            }
            None => {
                report.issue("Fichiers sans page", code, name);
                loose.push(block);
            }
        }
    }

    // 4. Pages à écrire, rangées comme dans Notion (ordre des liens du parent, puis titre).
    for index in 0..tree.nodes.len() {
        // Une ligne sans page : ses éventuelles sous-pages remontent à la base.
        if let Some(parent) = tree.nodes[index].parent {
            if tree.nodes[parent].row && !tree.nodes[parent].keep {
                tree.nodes[index].parent = tree.nodes[parent].parent;
            }
        }
    }
    // Liens vers le fichier d'une ligne qui n'est pas une page : vers la ligne, ou sa base.
    let dropped: HashMap<String, PageRef> = (0..tree.nodes.len())
        .filter(|i| tree.nodes[*i].row && !tree.nodes[*i].keep)
        .map(|i| (tree.nodes[i].id.clone(), tree.row_target(i)))
        .collect();
    if !dropped.is_empty() {
        for node in &mut tree.nodes {
            retarget(&mut node.content, &dropped);
        }
    }
    // Corps des lignes, liens reciblés et fichiers joints compris : dans leur ligne.
    for (index, base, position) in bodies {
        let body = std::mem::take(&mut tree.nodes[index].content);
        // Un document vide (`b::doc` d'aucun bloc rend un paragraphe vide) : la ligne n'a pas de
        // contenu, comme dans Notion.
        let empty = body["content"].as_array().is_none_or(|blocks| {
            blocks
                .iter()
                .all(|block| block["type"] == "paragraph" && block.get("content").is_none())
        });
        if !empty {
            tree.nodes[base].content["rows"][position]["content"] = body;
        }
    }
    let mut has_new_child = vec![false; tree.nodes.len()];
    for index in 0..tree.nodes.len() {
        let node = &tree.nodes[index];
        if node.kind != NodeKind::Folder && node.keep && !node.existing {
            let mut parent = node.parent;
            while let Some(p) = parent {
                if has_new_child[p] {
                    break;
                }
                has_new_child[p] = true;
                parent = tree.nodes[p].parent;
            }
        }
    }
    let mut order: HashMap<usize, usize> = HashMap::new();
    for node in &tree.nodes {
        for (rank, link) in node.links.iter().enumerate() {
            order.entry(*link).or_insert(rank);
        }
    }
    let mut written: Vec<usize> = (0..tree.nodes.len())
        .filter(|i| {
            let node = &tree.nodes[*i];
            node.keep && !node.existing && (node.kind != NodeKind::Folder || has_new_child[*i])
        })
        .collect();
    report.skipped = tree
        .nodes
        .iter()
        .filter(|n| n.existing && n.kind != NodeKind::Folder)
        .count();
    written.sort_by(|a, b| {
        let (na, nb) = (&tree.nodes[*a], &tree.nodes[*b]);
        (
            na.parent,
            order.get(a).copied().unwrap_or(usize::MAX),
            na.title.to_lowercase(),
        )
            .cmp(&(
                nb.parent,
                order.get(b).copied().unwrap_or(usize::MAX),
                nb.title.to_lowercase(),
            ))
    });
    let mut positions: HashMap<Option<usize>, f64> = HashMap::new();
    let mut pages: Vec<ImportedPage> = written
        .into_iter()
        .map(|index| {
            let node = &tree.nodes[index];
            let position = positions.entry(node.parent).or_insert(0.0);
            *position += 1.0;
            report.databases += usize::from(node.kind == NodeKind::Database);
            ImportedPage {
                id: node.id.clone(),
                parent_id: node.parent.map(|p| tree.nodes[p].id.clone()),
                title: node.title.clone(),
                icon: node.icon.clone(),
                cover: None,
                kind: match node.kind {
                    NodeKind::Document => PageKind::Document,
                    NodeKind::Database => PageKind::Database,
                    NodeKind::Folder => PageKind::Folder,
                },
                content: node.content.clone(),
                schema: crate::content::FIRST_SCHEMA,
                position: *position,
                created_at: None,
                updated_at: None,
            }
        })
        .collect();
    if !loose.is_empty() {
        pages.push(ImportedPage {
            id: uuid::Uuid::new_v4().to_string(),
            parent_id: None,
            title: "Fichiers sans page".into(),
            icon: Some("📎".into()),
            cover: None,
            kind: PageKind::Document,
            content: b::doc(loose),
            schema: crate::content::FIRST_SCHEMA,
            position: positions.get(&None).copied().unwrap_or(0.0) + 1.0,
            created_at: None,
            updated_at: None,
        });
    }
    // Pièces jointes des pages écrites seulement.
    let used: HashSet<String> = pages.iter().flat_map(|p| attachment_ids(&p.content)).collect();
    attachments.retain(|_, id| used.contains(id));
    Ok(Plan::new(source, pages, attachments, report, "📥").with_images(images))
}

/// Relie chaque fichier de ligne à la ligne de même titre du CSV de sa base, si celle-ci est
/// importée : la ligne prend l'identifiant Notion du fichier et son icône. Le titre entier, emoji
/// compris, relie d'abord (« 🎬 Foo » et « Foo » dans la même base), puis le titre sans son emoji.
/// Entre lignes de même titre, celle dont les valeurs sont celles des propriétés en tête du
/// fichier ; si rien ne départage, la première, et le rapport le dit.
///
/// Rend, pour chaque fichier relié lu à cet import, sa ligne (nœud, base, rang) : son corps y
/// passera une fois ses liens reciblés.
fn attach_rows(
    tree: &mut Tree,
    tables: &HashMap<usize, Vec<Vec<String>>>,
    report: &mut NotionReport,
) -> Vec<(usize, usize, usize)> {
    /// Titre sans l'emoji qu'il porterait en tête (l'icône de la ligne).
    fn bare(title: &str) -> &str {
        b::leading_emoji(title)
            .map(|(_, rest)| rest.trim())
            .filter(|rest| !rest.is_empty())
            .unwrap_or(title)
    }
    let mut bodies = Vec::new();
    for base in 0..tree.nodes.len() {
        let node = &tree.nodes[base];
        if node.kind != NodeKind::Database || node.existing || !node.content["rows"].is_array() {
            continue;
        }
        let Some(table) = tables.get(&base) else { continue };
        let title_id = node.content["properties"]
            .as_array()
            .and_then(|p| p.iter().find(|p| p["type"] == "title"))
            .and_then(|p| p["id"].as_str())
            .map(str::to_owned);
        let Some(title_id) = title_id else { continue };
        let names: Vec<String> = node.content["properties"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| p["name"].as_str().unwrap_or_default().to_owned())
            .collect();
        let files: Vec<usize> = (0..tree.nodes.len())
            .filter(|i| tree.nodes[*i].row && tree.nodes[*i].parent == Some(base))
            .collect();
        let raw_title = |row: usize| table[row].first().map_or("", |t| t.trim());
        let mut taken = vec![false; table.len()];
        let mut placed: HashMap<usize, usize> = HashMap::new();
        let mut said: HashSet<String> = HashSet::new();
        for exact in [true, false] {
            for &index in &files {
                if placed.contains_key(&index) {
                    continue;
                }
                let file = &tree.nodes[index];
                let full = if file.full_title.is_empty() {
                    &file.title
                } else {
                    &file.full_title
                };
                let candidates: Vec<usize> = (0..table.len())
                    .filter(|&row| {
                        !taken[row]
                            && if exact {
                                raw_title(row) == full.trim()
                            } else {
                                bare(raw_title(row)) == file.title.trim()
                            }
                    })
                    .collect();
                if candidates.is_empty() {
                    continue;
                }
                // Valeurs des propriétés du fichier que la ligne du CSV porte aussi.
                let agreeing = |row: usize| {
                    file.properties
                        .iter()
                        .filter(|(key, value)| {
                            names
                                .iter()
                                .position(|name| name == key)
                                .and_then(|column| table[row].get(column))
                                .is_some_and(|cell| cell.trim() == value.trim())
                        })
                        .count()
                };
                let best = candidates.iter().map(|&row| agreeing(row)).max().unwrap_or(0);
                let tied: Vec<usize> = candidates.into_iter().filter(|&row| agreeing(row) == best).collect();
                if tied.len() > 1 && said.insert(file.title.clone()) {
                    report.issue(&file.title, IssueCode::RowAmbiguous, file.title.clone());
                }
                taken[tied[0]] = true;
                placed.insert(index, tied[0]);
            }
        }
        for index in files {
            let Some(&position) = placed.get(&index) else { continue };
            let (id, icon) = (tree.nodes[index].id.clone(), tree.nodes[index].icon.clone());
            let row = &mut tree.nodes[base].content["rows"][position];
            row["id"] = id.into();
            if let Some(icon) = icon {
                // L'emoji du titre devient l'icône de la ligne, comme pour une page.
                let cell = row["cells"][title_id.as_str()]
                    .as_str()
                    .unwrap_or_default()
                    .trim()
                    .to_owned();
                if let Some((emoji, rest)) = b::leading_emoji(&cell) {
                    if emoji == icon && !rest.trim().is_empty() {
                        row["cells"][title_id.as_str()] = rest.trim().into();
                    }
                }
                row["icon"] = icon.into();
            }
            let file = &mut tree.nodes[index];
            file.in_row = true;
            if !file.existing {
                file.keep = false;
                bodies.push((index, base, position));
            }
        }
    }
    bodies
}

/// Propriétés (`Statut: Fait`) qu'une page de ligne porte sous son titre, dans l'ordre : celles
/// que `strip_properties` retire.
fn row_properties(text: &str, headers: &[String]) -> Vec<(String, String)> {
    let mut lines = text.lines().skip_while(|line| line.trim().is_empty()).peekable();
    if lines.peek().is_some_and(|line| line.starts_with("# ")) {
        lines.next();
    }
    lines
        .skip_while(|line| line.trim().is_empty())
        .map_while(|line| {
            let (key, value) = line.split_once(": ")?;
            headers
                .iter()
                .any(|h| h == key.trim())
                .then(|| (key.trim().to_owned(), value.trim().to_owned()))
        })
        .collect()
}

/// Remplace les liens vers des pages qui ne seront pas écrites.
fn retarget(node: &mut Value, dropped: &HashMap<String, PageRef>) {
    let target = node["attrs"]["pageId"].as_str().and_then(|id| dropped.get(id)).cloned();
    if let Some(page) = target {
        let replacement = match node["type"].as_str() {
            Some("pageMention") => Some(b::page_mention(&page)),
            Some("pageLink") => Some(b::page_link(&page)),
            _ => None,
        };
        if let Some(replacement) = replacement {
            *node = replacement;
        }
    }
    if let Some(children) = node.get_mut("content").and_then(Value::as_array_mut) {
        for child in children {
            retarget(child, dropped);
        }
    }
}

/// Pièces jointes citées par un contenu : blocs fichier, et images en pièce jointe (ADR 0020).
pub(crate) fn attachment_ids(content: &Value) -> Vec<String> {
    let mut ids = cited_images(content);
    let mut stack = vec![content];
    while let Some(node) = stack.pop() {
        if node["type"] == "attachment" {
            if let Some(id) = node["attrs"]["id"].as_str() {
                ids.push(id.to_owned());
            }
        }
        if let Some(children) = node["content"].as_array() {
            stack.extend(children);
        }
        stack.extend(node["rows"].as_array().into_iter().flatten().map(|row| &row["content"]));
    }
    ids
}

impl Plan {
    /// Une des pages à écrire cite-t-elle cette pièce jointe ? Un import par l'API l'a déjà
    /// enregistrée : ce qu'aucune page ne cite n'a pas à rester sur le disque.
    pub fn cites(&self, id: &str) -> bool {
        self.cited().contains(id)
    }

    /// Pièces jointes que citent les pages à écrire, images comprises : à calculer une fois quand
    /// on a plusieurs fichiers à trier.
    pub fn cited(&self) -> HashSet<String> {
        self.pages
            .iter()
            .flat_map(|page| attachment_ids(&page.content))
            .collect()
    }

    /// Adresses `https:` des images que citent encore les pages à écrire, dans l'ordre et sans
    /// doublon : ce que le convertisseur a réellement produit, sous-pages comprises. Un import par
    /// l'API convertit une première fois pour savoir quelles images télécharger, puis une seconde
    /// avec ce qu'il a enregistré : la liste ne peut ainsi ni oublier une image qu'une page
    /// citera, ni demander celles d'une page déjà là.
    pub fn remote_images(&self) -> Vec<String> {
        let mut urls: Vec<String> = Vec::new();
        for page in &self.pages {
            let mut stack = vec![&page.content];
            while let Some(node) = stack.pop() {
                let src = node["attrs"]["src"].as_str().filter(|_| node["type"] == "image");
                if let Some(src) = src.filter(|src| src.starts_with("https://")) {
                    if !urls.iter().any(|known| known == src) {
                        urls.push(src.to_owned());
                    }
                }
                stack.extend(node["content"].as_array().into_iter().flatten().rev());
            }
        }
        urls
    }

    /// Nombre de pages à écrire.
    pub fn len(&self) -> usize {
        self.pages.len()
    }

    pub fn is_empty(&self) -> bool {
        self.pages.is_empty()
    }

    /// Écrit les fichiers des pièces jointes voulues : ceux de la source, recopiés, et les images
    /// gardées en mémoire. Rien n'est écrasé. `created` reçoit chaque fichier créé, au fur et à
    /// mesure : si l'import échoue ensuite, ce sont eux qu'il faut retirer.
    fn write_attachments(
        &mut self,
        dir: &Path,
        wanted: impl Fn(&str) -> bool,
        created: &mut Vec<PathBuf>,
    ) -> std::io::Result<()> {
        // Images gardées telles quelles : recopiées de la source sans leurs métadonnées (ADR 0020
        // §2), une à la fois, sans tenir en mémoire toutes celles d'un gros import.
        let copies: Vec<(String, String)> = self.images.copies().collect();
        for (path, id) in &copies {
            if !wanted(id) || dir.join(id).exists() {
                continue;
            }
            let data = self.source.read(path)?;
            if import::copy_attachment(dir, id, &mut std::io::Cursor::new(clean_image(&data)))? {
                created.push(dir.join(id));
            }
        }
        // Fichiers joints : recopiés en flux, octet pour octet.
        for (path, id) in &self.attachments {
            if !wanted(id) {
                continue;
            }
            let copied = self.source.copy_to(path, dir, id)?;
            if copied {
                created.push(dir.join(id));
            }
        }
        self.images.write(dir, wanted, created)
    }

    /// Copie les pièces jointes, puis écrit les pages en une transaction, sans rien écraser. Si
    /// l'import échoue en route, les fichiers qu'il vient de créer sont retirés : aucune page ne
    /// les cite.
    pub fn commit(mut self, store: &SqliteStore, attachments_dir: &Path, folder_title: &str) -> Result<NotionReport> {
        let mut report = std::mem::take(&mut self.report);
        let mut progress = Progress::default();
        let done = self.commit_inner(store, attachments_dir, folder_title, &mut report, &mut progress);
        // Pages écrites : leurs fichiers restent, quoi qu'il arrive ensuite (étiquettes, épingles).
        // Les retirer laisserait des pages sans leurs images, qu'un second import ne recopierait pas.
        if done.is_err() && !progress.written {
            remove_created(&progress.created);
        }
        done.map(|()| report)
    }

    fn commit_inner(
        &mut self,
        store: &SqliteStore,
        attachments_dir: &Path,
        folder_title: &str,
        report: &mut NotionReport,
        progress: &mut Progress,
    ) -> Result<()> {
        // Pièces jointes d'abord : un fichier sans page ne gêne pas, une page sans son fichier si.
        self.write_attachments(attachments_dir, |_| true, &mut progress.created)?;
        report.attachments += progress.created.len();
        let pages = std::mem::take(&mut self.pages);
        let tracked = self.tracked;
        let done = store.transaction(|s| {
            import::write_pages_inner(
                s,
                pages,
                ImportFolder {
                    title: folder_title,
                    icon: self.folder_icon,
                    space: None,
                },
                tracked,
            )
        })?;
        progress.written = true;
        report.pages = done.pages;
        report.skipped += done.skipped;
        report.folder_id = done.folder_id;
        for (page, patch) in std::mem::take(&mut self.meta) {
            apply_meta(store, &page, patch, report);
        }
        Ok(())
    }
}

/// Pose les métadonnées d'une page écrite (étiquettes, épingle). Un échec ici n'arrête rien : les
/// pages et leurs fichiers sont là, les métadonnées suivantes sont posées quand même, et le
/// rapport dit ce qui manque au lieu d'être perdu avec une erreur.
fn apply_meta(store: &SqliteStore, page: &str, patch: crate::model::PageMetaPatch, report: &mut NotionReport) {
    if let Err(error) = store.update_page_meta(page, patch) {
        let title = store
            .get_page(page)
            .map_or_else(|_| page.to_owned(), |found| found.title);
        report.issue(&title, IssueCode::MetaNotApplied, error.to_string());
    }
}

/// Où en est un import quand il s'arrête : les fichiers qu'il a créés, et si ses pages sont écrites.
#[derive(Default)]
struct Progress {
    created: Vec<PathBuf>,
    /// La transaction des pages a abouti : leurs fichiers ne sont plus à retirer.
    written: bool,
}

/// Retire les fichiers qu'un import vient de créer et qu'aucune page ne citera (import échoué).
/// Jamais un fichier qui était déjà là : seuls ceux que cet import a écrits lui sont passés.
fn remove_created(created: &[PathBuf]) {
    for path in created {
        let _ = std::fs::remove_file(path);
    }
}

impl Plan {
    /// Comme [`Plan::commit`], pour un plan qui a tout converti (lu sans pages « déjà présentes ») :
    /// les pages déjà dans la base sont comparées une à une et mises à jour selon `mode`
    /// ([`crate::import::reimport`]), les autres sont créées. Seules les pièces jointes des pages
    /// écrites sont copiées ; une page gardée ou inchangée n'apporte ni fichier ni remarque.
    pub fn commit_reimport(
        mut self,
        store: &SqliteStore,
        attachments_dir: &Path,
        folder_title: &str,
        mode: import::reimport::Reimport,
    ) -> Result<NotionReport> {
        let mut report = std::mem::take(&mut self.report);
        let mut progress = Progress::default();
        let done = self.reimport_inner(store, attachments_dir, folder_title, mode, &mut report, &mut progress);
        if done.is_err() && !progress.written {
            remove_created(&progress.created);
        }
        done.map(|()| report)
    }

    fn reimport_inner(
        &mut self,
        store: &SqliteStore,
        attachments_dir: &Path,
        folder_title: &str,
        mode: import::reimport::Reimport,
        report: &mut NotionReport,
        progress: &mut Progress,
    ) -> Result<()> {
        let decided = import::reimport::decide(store, std::mem::take(&mut self.pages), mode)?;
        let needed = decided.attachments();
        self.write_attachments(attachments_dir, |id| needed.contains(id), &mut progress.created)?;
        report.attachments += progress.created.len();
        let done = store.transaction(|s| {
            decided.apply(
                s,
                ImportFolder {
                    title: folder_title,
                    icon: self.folder_icon,
                    space: None,
                },
            )
        })?;
        progress.written = true;
        // Remarques de conversion : celles des pages écrites, et celles qui ne sont à aucune page.
        let owners: HashMap<usize, &String> = self.issue_pages.iter().map(|(i, id)| (*i, id)).collect();
        let mut index = 0;
        report.issues.retain(|_| {
            let keep = owners.get(&index).is_none_or(|id| done.touched.contains(*id));
            index += 1;
            keep
        });
        report.pages = done.written.pages;
        report.folder_id = done.written.folder_id;
        report.updated = done.updated.len();
        report.updated_ids = done.updated;
        report.unchanged = done.unchanged;
        report.kept = done.kept.len();
        for title in &done.kept {
            report.issue(title, IssueCode::KeptModified, String::new());
        }
        for (parent, title) in done.gone {
            report.issue(&parent, IssueCode::MissingInSource, title);
        }
        for (page, name) in done.dropped {
            report.issue(&page, IssueCode::AttachmentDropped, name);
        }
        for (page, patch) in std::mem::take(&mut self.meta) {
            if done.touched.contains(&page) {
                apply_meta(store, &page, patch, report);
            }
        }
        Ok(())
    }
}

/// Lit, convertit et importe un export en une fois (la base reste verrouillée pendant la
/// conversion : l'application passe plutôt par [`plan`] puis [`Plan::commit`]).
pub fn import_export<R: Read + Seek + 'static>(
    store: &SqliteStore,
    attachments_dir: &Path,
    folder_title: &str,
    reader: R,
) -> Result<NotionReport> {
    let mut existing: HashSet<String> = store.list_pages()?.into_iter().map(|p| p.id).collect();
    existing.extend(store.rows_with_content()?);
    plan(reader, &existing)?.commit(store, attachments_dir, folder_title)
}

#[cfg(test)]
mod tests;
