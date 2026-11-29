//! Import d'un export Craft (#300) : ZIP Markdown d'un dossier ou d'un document.
//!
//! Craft exporte un dossier (application Mac) ou un document en Markdown. La disposition exacte
//! n'est pas documentée : le lecteur s'en tient à ce qui est sûr.
//!
//! - **Dossiers** → dossiers d'Inkoi ;
//! - **documents** (`.md`) → documents, titrés par leur premier titre de niveau 1 (sinon le nom
//!   du fichier) ;
//! - **sous-pages** : un dossier `X/` (ou `X.assets/`) voisin de `X.md` range les pages et les
//!   fichiers de `X` ; ses sous-pages suivent l'ordre des liens de `X`, puis l'ordre alphabétique ;
//! - liens relatifs vers un autre document de l'export → mentions ou liens de page ; images et
//!   fichiers → incorporés ou en pièces jointes ; liens `craftdocs://` (vers un document hors de
//!   l'export) → texte gardé, au rapport ;
//! - extensions de Craft : surlignage `==texte==`, encadrés `<callout>`.
//!
//! Conversion du Markdown, lecture du ZIP et écriture : celles de l'import Notion
//! ([`crate::notion`]). Mêmes règles : rien n'est écrasé, identifiants stables (un second import
//! ne duplique rien), rapport de ce qui n'a pas été converti tel quel.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek};

use base64::Engine;
use serde_json::Value;

use crate::import::{self, ImportedPage};
use crate::notion::blocks::{self as b, Assets, FileBlock, PageRef};
use crate::notion::export::{
    extension, mime, normalize, parent_dir, read_text, take_title, Plan, Source, MAX_INLINE_IMAGE,
};
use crate::notion::markdown::{self, file_name};
use crate::notion::{IssueCode, NotionError, NotionReport, Result};
use crate::{obsidian, PageKind, FIRST_SCHEMA};

pub mod connect;

/// Origine d'un import Markdown : le même lecteur, quelques règles propres à chacune.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Flavor {
    /// Export Craft (ZIP, TextBundle, `.md`).
    Craft,
    /// Fichiers Markdown ou texte (`.md`, `.txt`), seuls, en ZIP ou en dossier.
    Markdown,
    /// Coffre Obsidian : liens `[[…]]`, en-tête YAML, dossiers cachés ([`crate::obsidian`]).
    Obsidian,
}

impl Flavor {
    fn namespace(self) -> &'static str {
        match self {
            Flavor::Craft => "craft",
            Flavor::Markdown => "markdown",
            Flavor::Obsidian => "obsidian",
        }
    }

    /// Icône du dossier qui reçoit l'import.
    fn icon(self) -> &'static str {
        match self {
            Flavor::Craft => "✏️",
            Flavor::Markdown => "📝",
            Flavor::Obsidian => "🔮",
        }
    }

    /// La source se réimporte (`crate::import::reimport`) : ses pièces jointes reçoivent un
    /// identifiant stable et l'empreinte de chaque page écrite est notée. Craft seulement : les
    /// imports Markdown et Obsidian gardent leur comportement.
    fn reimportable(self) -> bool {
        self == Flavor::Craft
    }

    /// Identifiant de la pièce jointe d'un fichier de la source : stable pour une source qui se
    /// réimporte (même chemin, même taille, même somme de contrôle : même fichier), tiré au
    /// hasard sinon.
    fn attachment_id(self, path: &str, entry: &crate::notion::export::Entry) -> String {
        if self.reimportable() {
            let key = format!("{}:{path}:{}:{}", self.namespace(), entry.size, entry.crc32);
            import::stable_attachment_id(&key, path)
        } else {
            import::new_attachment_id(path)
        }
    }

    /// Fichier qui devient un document (le texte brut seulement pour l'import Markdown).
    fn is_document(self, path: &str) -> bool {
        is_markdown(path) || (self == Flavor::Markdown && extension(path) == "txt")
    }
}

/// Identifiant de page stable d'un chemin de l'export : le même export, les mêmes pages.
fn page_id(flavor: Flavor, path: &str) -> String {
    let key = format!("{}:{path}", flavor.namespace());
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, key.as_bytes()).to_string()
}

fn stem(path: &str) -> &str {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.strip_suffix(".md")
        .or_else(|| name.strip_suffix(".markdown"))
        .or_else(|| name.strip_suffix(".txt"))
        .unwrap_or(name)
}

fn is_markdown(path: &str) -> bool {
    matches!(extension(path).as_str(), "md" | "markdown")
}

#[derive(Debug)]
struct Node {
    /// Fichier `.md` (vide pour un dossier).
    path: String,
    id: String,
    title: String,
    folder: bool,
    parent: Option<usize>,
    existing: bool,
    content: Value,
    /// Pages citées, dans l'ordre : range les sous-pages comme dans le document.
    links: Vec<usize>,
}

struct Tree {
    flavor: Flavor,
    nodes: Vec<Node>,
    by_path: HashMap<String, usize>,
}

impl Tree {
    /// Nœud qui reçoit le contenu du dossier `dir` : le document `dir.md` (ou `X.md` pour
    /// `X.assets`), sinon un dossier, créé à la demande avec ses parents.
    fn owner(&mut self, dir: &str, documents: &HashSet<String>, existing: &HashSet<String>) -> Option<usize> {
        if dir.is_empty() {
            return None;
        }
        let base = dir.strip_suffix(".assets").unwrap_or(dir);
        for candidate in [format!("{base}.md"), format!("{base}.markdown")] {
            if documents.contains(&candidate) {
                return self.by_path.get(&candidate).copied();
            }
        }
        let key = format!("{dir}/");
        if let Some(index) = self.by_path.get(&key) {
            return Some(*index);
        }
        let parent = self.owner(parent_dir(dir), documents, existing);
        let id = page_id(self.flavor, &key);
        let index = self.nodes.len();
        self.nodes.push(Node {
            path: String::new(),
            existing: existing.contains(&id),
            id,
            title: dir.rsplit('/').next().unwrap_or(dir).to_owned(),
            folder: true,
            parent,
            content: Value::Null,
            links: Vec::new(),
        });
        self.by_path.insert(key, index);
        Some(index)
    }

    fn build(source: &Source, existing: &HashSet<String>, flavor: Flavor) -> Tree {
        let documents: HashSet<String> = source.files.keys().filter(|p| flavor.is_document(p)).cloned().collect();
        let mut tree = Tree {
            flavor,
            nodes: Vec::new(),
            by_path: HashMap::new(),
        };
        // Documents d'abord (un dossier `X/` voisin de `X.md` leur revient), triés par chemin.
        let mut sorted: Vec<&String> = documents.iter().collect();
        sorted.sort();
        for path in &sorted {
            let id = page_id(flavor, path);
            tree.by_path.insert((*path).clone(), tree.nodes.len());
            tree.nodes.push(Node {
                path: (*path).clone(),
                existing: existing.contains(&id),
                id,
                title: stem(path).to_owned(),
                folder: false,
                parent: None,
                content: Value::Null,
                links: Vec::new(),
            });
        }
        for path in sorted {
            let index = tree.by_path[path];
            let parent = tree.owner(parent_dir(path), &documents, existing);
            tree.nodes[index].parent = parent.filter(|p| *p != index);
        }
        tree
    }

    fn reference(&self, index: usize) -> PageRef {
        PageRef {
            id: self.nodes[index].id.clone(),
            title: self.nodes[index].title.clone(),
            database: false,
        }
    }
}

/// Images et fichiers d'une page, liens vers les autres pages de l'export.
struct PageAssets<'a> {
    source: &'a mut Source,
    tree: &'a Tree,
    dir: String,
    /// Nom du document sans `.md` (son dossier de fichiers est `stem.assets/`).
    stem: String,
    title: String,
    /// Identifiant de la page : ses remarques lui sont rattachées (`issue_pages`).
    id: String,
    issue_pages: &'a mut Vec<(usize, String)>,
    attachments: &'a mut BTreeMap<String, String>,
    report: &'a mut NotionReport,
    /// Fichiers cités (incorporés ou joints).
    referenced: &'a mut HashSet<String>,
    links: Vec<usize>,
}

impl PageAssets<'_> {
    fn resolve(&self, href: &str) -> Option<String> {
        let href = href.split(['#', '?']).next().unwrap_or(href);
        let decoded = percent_encoding::percent_decode_str(href).decode_utf8_lossy();
        // Fichier d'un TextBundle (`assets/…`) : rangé dans `X.assets/` (`textbundle_path`).
        let bundled = |h: &str| {
            h.strip_prefix("assets/")
                .map(|rest| format!("{}.assets/{rest}", self.stem))
        };
        let found = [decoded.as_ref(), href]
            .into_iter()
            .flat_map(|h| [Some(h.to_owned()), bundled(h)])
            .flatten()
            .map(|h| normalize(&format!("{}/{h}", self.dir)))
            .find(|p| self.source.files.contains_key(p));
        found
    }
}

impl Assets for PageAssets<'_> {
    fn page(&mut self, href: &str) -> Option<PageRef> {
        if href.contains("://") {
            return None;
        }
        let index = *self.tree.by_path.get(&self.resolve(href)?)?;
        self.links.push(index);
        Some(self.tree.reference(index))
    }

    fn file(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        let path = self.resolve(href).filter(|p| !self.tree.flavor.is_document(p))?;
        self.referenced.insert(path.clone());
        let size = self.source.files[&path].size;
        let kind = mime(&path);
        if kind.starts_with("image/") && size <= MAX_INLINE_IMAGE && !self.attachments.contains_key(&path) {
            match self.source.read(&path) {
                Ok(data) => {
                    let encoded = base64::engine::general_purpose::STANDARD.encode(data);
                    return Some(FileBlock::Image {
                        src: format!("data:{kind};base64,{encoded}"),
                    });
                }
                Err(e) => {
                    self.issue(IssueCode::MissingFile, format!("{label} ({e})"));
                    return None;
                }
            }
        }
        // Image trop lourde pour être incorporée telle quelle : réduite (comme Craft l'affiche),
        // sinon jointe.
        if kind.starts_with("image/") && !self.attachments.contains_key(&path) {
            if let Some((data, kind)) = self.source.read(&path).ok().and_then(|d| shrink_image(&d)) {
                let encoded = base64::engine::general_purpose::STANDARD.encode(data);
                return Some(FileBlock::Image {
                    src: format!("data:{kind};base64,{encoded}"),
                });
            }
        }
        if kind.starts_with("image/") {
            self.issue(IssueCode::ImageAsAttachment, label.to_owned());
        }
        let entry = self.source.files[&path];
        let flavor = self.tree.flavor;
        let id = self
            .attachments
            .entry(path.clone())
            .or_insert_with(|| flavor.attachment_id(&path, &entry))
            .clone();
        Some(FileBlock::Attachment {
            id,
            name: file_name(&path),
            mime: kind.to_owned(),
            size,
        })
    }

    fn issue(&mut self, code: IssueCode, detail: String) {
        issue_of(self.report, self.issue_pages, &self.id, &self.title, code, detail);
    }
}

/// Ajoute une remarque au rapport et note la page qu'elle concerne.
fn issue_of(
    report: &mut NotionReport,
    issue_pages: &mut Vec<(usize, String)>,
    id: &str,
    title: &str,
    code: IssueCode,
    detail: String,
) {
    let index = report.issues.len();
    report.issue(title, code, detail);
    if report.issues.len() > index {
        issue_pages.push((index, id.to_owned()));
    }
}

/// Largeurs essayées pour une image réduite à l'import, de la plus nette (écran Retina en pleine
/// largeur) à la plus légère, et qualité JPEG de chacune.
const SHRINK_STEPS: [(u32, u8); 3] = [(2000, 85), (1600, 75), (1200, 70)];

/// Image trop lourde ramenée sous [`MAX_INLINE_IMAGE`] : réduite pas à pas ([`SHRINK_STEPS`]),
/// en PNG si elle est transparente, en JPEG sinon. `None` si elle est illisible (HEIC, TIFF…) ou
/// reste trop lourde : elle sera jointe.
pub(crate) fn shrink_image(data: &[u8]) -> Option<(Vec<u8>, &'static str)> {
    let original = image::load_from_memory(data).ok()?;
    let alpha = original.color().has_alpha();
    SHRINK_STEPS.iter().find_map(|&(width, quality)| {
        let image = if original.width() > width {
            original.resize(width, u32::MAX, image::imageops::FilterType::Lanczos3)
        } else {
            original.clone()
        };
        let mut out = std::io::Cursor::new(Vec::new());
        let kind = if alpha {
            image.write_to(&mut out, image::ImageFormat::Png).ok()?;
            "image/png"
        } else {
            let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality);
            image.to_rgb8().write_with_encoder(encoder).ok()?;
            "image/jpeg"
        };
        let out = out.into_inner();
        (out.len() as u64 <= MAX_INLINE_IMAGE).then_some((out, kind))
    })
}

/// Aperçu réduit que Craft range à côté d'une image (`Image (2)_png_preview.png`) : jamais cité
/// par le document, il ne s'ajoute pas en pièce jointe.
fn is_preview(path: &str) -> bool {
    let name = file_name(path).to_lowercase();
    let stem = name.rsplit_once('.').map_or(name.as_str(), |(stem, _)| stem);
    stem.strip_suffix("_preview").is_some_and(|base| {
        ["_png", "_jpg", "_jpeg", "_gif", "_webp", "_heic", "_tiff"]
            .iter()
            .any(|ext| base.ends_with(ext))
    })
}

/// Surlignage `::texte::` de Craft : ouvert en début de mot (pas `std::vector`), refermé avant un
/// séparateur, sans espace contre les `::` et sur une seule ligne.
fn colon_highlights(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("::") {
        let before = rest[..start].chars().next_back();
        let after = &rest[start + 2..];
        let opens = !before.is_some_and(|c| c.is_alphanumeric() || c == ':')
            && after.chars().next().is_some_and(|c| !c.is_whitespace() && c != ':');
        let close = opens
            .then(|| {
                after.match_indices("::").map(|(i, _)| i).find(|&end| {
                    let inner = &after[..end];
                    let next = after[end + 2..].chars().next();
                    end > 0
                        && !inner.contains('\n')
                        && !inner.ends_with(char::is_whitespace)
                        && !next.is_some_and(|c| c.is_alphanumeric() || c == ':')
                })
            })
            .flatten();
        match close {
            Some(end) => {
                out.push_str(&rest[..start]);
                out.push_str("<mark>");
                out.push_str(&after[..end]);
                out.push_str("</mark>");
                rest = &after[end + 2..];
            }
            None => {
                out.push_str(&rest[..start + 2]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Surlignage de Craft (`==texte==`, `::texte::`) en `<mark>`, hors du code (blocs et code en ligne).
pub fn highlights(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut fence: Option<&str> = None;
    for line in text.split_inclusive('\n') {
        let trimmed = line.trim_start();
        if let Some(marker) = fence {
            if trimmed.starts_with(marker) {
                fence = None;
            }
            out.push_str(line);
            continue;
        }
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            fence = Some(&trimmed[..3]);
            out.push_str(line);
            continue;
        }
        // Morceaux hors du code en ligne (indices pairs), où `==…==` devient `<mark>…</mark>`.
        for (index, part) in line.split('`').enumerate() {
            if index > 0 {
                out.push('`');
            }
            if index % 2 == 1 {
                out.push_str(part);
                continue;
            }
            let part = colon_highlights(part);
            let mut rest = part.as_str();
            while let Some(start) = rest.find("==") {
                let after = &rest[start + 2..];
                match after.find("==").filter(|end| *end > 0 && !after[..*end].contains('\n')) {
                    Some(end) => {
                        out.push_str(&rest[..start]);
                        out.push_str("<mark>");
                        out.push_str(&after[..end]);
                        out.push_str("</mark>");
                        rest = &after[end + 2..];
                    }
                    None => break,
                }
            }
            out.push_str(rest);
        }
    }
    out
}

/// Lit et convertit un export Craft (ZIP), sans toucher à la base ; à écrire avec
/// [`Plan::commit`]. `existing` : pages déjà présentes, ni converties ni réécrites (second import).
pub fn plan<R: Read + Seek + 'static>(reader: R, existing: &HashSet<String>) -> Result<Plan> {
    plan_with(reader, existing, Flavor::Craft)
}

/// Texte brut (`.txt`) : un paragraphe par ligne, une seule ligne vide gardée entre deux.
fn text_blocks(text: &str) -> Vec<Value> {
    let mut blocks = Vec::new();
    let mut blank = false;
    for line in text.lines() {
        let line = line.trim_end();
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
    if blank
        && blocks
            .last()
            .is_some_and(|b| b["content"].as_array().is_none_or(Vec::is_empty))
    {
        blocks.pop();
    }
    blocks
}

/// Comme [`plan`], pour l'origine donnée : Craft, Markdown ou texte, coffre Obsidian.
pub fn plan_with<R: Read + Seek + 'static>(reader: R, existing: &HashSet<String>, flavor: Flavor) -> Result<Plan> {
    let mut source = Source::open(Box::new(reader))?;
    if flavor != Flavor::Craft {
        // Réglages d'Obsidian, corbeille, fichiers cachés du système : rien à importer.
        source.files.retain(|path, _| !obsidian::is_hidden(path));
    }
    if !source.files.keys().any(|p| flavor.is_document(p)) {
        return Err(NotionError::NotAnExport);
    }
    let vault = (flavor == Flavor::Obsidian).then(|| obsidian::VaultIndex::new(source.files.keys()));
    let mut tree = Tree::build(&source, existing, flavor);
    let mut report = NotionReport::default();
    let mut attachments = BTreeMap::new();
    let mut referenced = HashSet::new();
    let mut issue_pages: Vec<(usize, String)> = Vec::new();

    for index in 0..tree.nodes.len() {
        if tree.nodes[index].folder || tree.nodes[index].existing {
            continue;
        }
        let path = tree.nodes[index].path.clone();
        let title = tree.nodes[index].title.clone();
        let id = tree.nodes[index].id.clone();
        let issues = report.issues.len();
        let raw = read_text(&mut source, &path, &title, &mut report)?;
        if report.issues.len() > issues {
            issue_pages.push((issues, id.clone()));
        }
        let plain = extension(&path) == "txt";
        let text = match &vault {
            Some(vault) => highlights(&obsidian::prepare(&raw, &path, vault)),
            None if plain => String::new(),
            None => highlights(&raw),
        };
        let mut assets = PageAssets {
            source: &mut source,
            tree: &tree,
            dir: parent_dir(&path).to_owned(),
            stem: stem(&path).rsplit('/').next().unwrap_or_default().to_owned(),
            title: title.clone(),
            id,
            issue_pages: &mut issue_pages,
            attachments: &mut attachments,
            report: &mut report,
            referenced: &mut referenced,
            links: Vec::new(),
        };
        let mut blocks = if plain {
            text_blocks(&raw)
        } else {
            markdown::convert_craft(&text, &mut assets)
        };
        let links = assets.links;
        if flavor == Flavor::Obsidian {
            // Obsidian titre une note par son nom ; un premier titre identique fait doublon.
            let mut rest = blocks.clone();
            if take_title(&mut rest).is_some_and(|h| h.eq_ignore_ascii_case(&title)) {
                blocks = rest;
            }
        } else if !plain {
            if let Some(heading) = take_title(&mut blocks) {
                tree.nodes[index].title = heading;
            }
        }
        tree.nodes[index].content = b::doc(blocks);
        tree.nodes[index].links = links;
    }

    // Fichiers cités par aucune page (ni incorporés ni joints) : joints au document qui les range.
    let loose: Vec<String> = source
        .files
        .keys()
        .filter(|p| !flavor.is_document(p) && !referenced.contains(*p) && !is_preview(p))
        .cloned()
        .collect();
    for path in loose {
        let mut owner = owner_of(&tree, parent_dir(&path));
        while let Some(index) = owner.filter(|i| tree.nodes[*i].folder) {
            owner = tree.nodes[index].parent;
        }
        let Some(index) = owner else {
            // À la racine de l'export : rien ne le range, il reste dans l'archive.
            report.issue("", IssueCode::OrphanFile, file_name(&path));
            continue;
        };
        if tree.nodes[index].existing {
            continue;
        }
        let entry = source.files[&path];
        let size = entry.size;
        let id = flavor.attachment_id(&path, &entry);
        let block = b::attachment(&id, &file_name(&path), mime(&path), size);
        issue_of(
            &mut report,
            &mut issue_pages,
            &tree.nodes[index].id,
            &tree.nodes[index].title,
            IssueCode::OrphanFile,
            file_name(&path),
        );
        if let Some(content) = tree.nodes[index].content["content"].as_array_mut() {
            content.push(block);
        }
        attachments.insert(path, id);
    }

    // Rang de chaque page parmi ses sœurs : l'ordre des liens de son parent, puis le titre.
    let mut rank: HashMap<usize, usize> = HashMap::new();
    for (parent, node) in tree.nodes.iter().enumerate() {
        for (position, link) in node.links.iter().enumerate() {
            if tree.nodes[*link].parent == Some(parent) {
                rank.entry(*link).or_insert(position);
            }
        }
    }
    // Un dossier n'est écrit que s'il reçoit une page nouvelle.
    let mut needed = vec![false; tree.nodes.len()];
    for index in 0..tree.nodes.len() {
        if !tree.nodes[index].folder && !tree.nodes[index].existing {
            let mut parent = tree.nodes[index].parent;
            while let Some(p) = parent.filter(|p| !needed[*p]) {
                needed[p] = true;
                parent = tree.nodes[p].parent;
            }
        }
    }
    let mut order: Vec<usize> = (0..tree.nodes.len()).collect();
    order.sort_by_cached_key(|i| {
        let node = &tree.nodes[*i];
        (
            node.parent,
            rank.get(i).copied().unwrap_or(usize::MAX),
            node.title.to_lowercase(),
        )
    });
    let mut positions: HashMap<Option<usize>, f64> = HashMap::new();
    let mut pages = Vec::new();
    for index in order {
        let node = &tree.nodes[index];
        let position = positions.entry(node.parent).or_insert(0.0);
        *position += 1.0;
        if node.existing {
            report.skipped += usize::from(!node.folder);
            continue;
        }
        if node.folder && !needed[index] {
            continue;
        }
        pages.push(ImportedPage {
            id: node.id.clone(),
            parent_id: node.parent.map(|p| tree.nodes[p].id.clone()),
            title: node.title.clone(),
            icon: None,
            cover: None,
            kind: if node.folder {
                PageKind::Folder
            } else {
                PageKind::Document
            },
            content: if node.folder { Value::Null } else { node.content.clone() },
            schema: FIRST_SCHEMA,
            position: *position,
            created_at: None,
            updated_at: None,
        });
    }
    // Pièces jointes des pages écrites seulement.
    let used: HashSet<String> = pages.iter().flat_map(|p| attachment_ids(&p.content)).collect();
    attachments.retain(|_, id| used.contains(id));
    let plan = Plan::new(source, pages, attachments, report, flavor.icon());
    Ok(if flavor.reimportable() {
        plan.tracked(issue_pages)
    } else {
        plan
    })
}

/// Fichiers Markdown ou texte choisis un à un : réunis dans un ZIP en mémoire (à plat), puis
/// lus comme un export.
pub fn plan_files(files: &[(String, Vec<u8>)], existing: &HashSet<String>, flavor: Flavor) -> Result<Plan> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (name, data) in files {
        let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
        zip.start_file(name, zip::write::SimpleFileOptions::default())?;
        std::io::Write::write_all(&mut zip, data)?;
    }
    let buffer = zip.finish()?.into_inner();
    plan_with(std::io::Cursor::new(buffer), existing, flavor)
}

/// Un document Markdown seul (export d'un document, sans fichier) : enveloppé dans un ZIP en
/// mémoire pour suivre le même chemin.
pub fn plan_markdown(name: &str, text: &[u8], existing: &HashSet<String>) -> Result<Plan> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let name = name.rsplit(['/', '\\']).next().unwrap_or(name);
    zip.start_file(name, zip::write::SimpleFileOptions::default())?;
    std::io::Write::write_all(&mut zip, text)?;
    let buffer = zip.finish()?.into_inner();
    plan(std::io::Cursor::new(buffer), existing)
}

/// Documents lus par l'API Craft Connect (#326) : rangés comme un export ([`connect::files_of`]),
/// puis lus par le même chemin. Les identifiants Craft font les chemins, donc les pages.
pub fn plan_connect(documents: &[connect::ConnectDocument], existing: &HashSet<String>) -> Result<Plan> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    for (path, text) in connect::files_of(documents) {
        zip.start_file(path, zip::write::SimpleFileOptions::default())?;
        std::io::Write::write_all(&mut zip, text.as_bytes())?;
    }
    let buffer = zip.finish()?.into_inner();
    plan(std::io::Cursor::new(buffer), existing)
}

/// Identifiant de page d'un document Craft Connect une fois importé : le même qu'à l'import, pour
/// marquer dans la liste les documents déjà là. `None` : identifiant inutilisable (l'import en
/// tire un autre de sa place).
pub fn connect_page_id(document_id: &str) -> Option<String> {
    let id = connect::safe_id(document_id);
    (!id.is_empty()).then(|| page_id(Flavor::Craft, &format!("{id}.md")))
}

/// Nœud qui range le dossier `dir` (document ou dossier) ou le plus proche de ses parents.
fn owner_of(tree: &Tree, mut dir: &str) -> Option<usize> {
    while !dir.is_empty() {
        let base = dir.strip_suffix(".assets").unwrap_or(dir);
        let found = [format!("{base}.md"), format!("{base}.markdown"), format!("{dir}/")]
            .iter()
            .find_map(|key| tree.by_path.get(key).copied());
        if found.is_some() {
            return found;
        }
        dir = parent_dir(dir);
    }
    None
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

#[cfg(test)]
mod tests;
