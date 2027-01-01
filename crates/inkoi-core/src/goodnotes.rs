//! Import d'une sauvegarde GoodNotes (#559, épique G1 #557) : dossiers, carnets et fonds de page.
//!
//! Le lecteur du format est la crate `inkoi-goodnotes` (sans base ni Tauri) ; ce module écrit ce
//! qu'il lit : un dossier Inkoi par dossier de la sauvegarde, un carnet par fichier `.goodnotes`,
//! une page de carnet par page, à la taille de son fond (ADR 0022), chaque PDF de fond gardé une
//! seule fois en pièce jointe (ADR 0020). Tracés, zones de texte et images ne sont pas repris à ce
//! stade (#560, #561) : le bilan les compte, carnet par carnet.
//!
//! **En flux.** La sauvegarde n'est jamais lue en entier : son répertoire ZIP seul, puis un carnet
//! à la fois, copié dans un fichier temporaire du dossier de travail (le lecteur demande
//! `Read + Seek`, et un carnet est un ZIP rangé dans le ZIP), effacé après lui quoi qu'il arrive.
//! Un PDF de fond passe du carnet au dossier des pièces jointes par morceaux, empreinte calculée en
//! chemin.
//!
//! **Hors de l'écrivain.** Copie du carnet, lecture de ses pages et copie de ses fonds se font sans
//! tenir l'écrivain de la base : l'application reste utilisable pendant l'import. L'écrivain n'est
//! pris que pour écrire un carnet, en une transaction : un carnet arrive entier, ou pas du tout.
//!
//! **Identité stable** (docs/formats/goodnotes.md § 3) : l'identifiant d'un carnet GoodNotes
//! (évènement 30) et celui de chaque page (évènement 54) donnent ceux du carnet et des pages
//! d'Inkoi ([`notebook_page_id`], [`page_id`]), jamais le nom du fichier, que l'utilisateur peut
//! changer. Réimporter la même sauvegarde, ou une plus récente, retrouve les mêmes carnets.
//!
//! **Ce que l'import retient** ([`Record`], réglage `imports.goodnotes.<carnet>`, local à
//! l'appareil comme `page_imports`) : l'identifiant GoodNotes du carnet, son titre à l'import et,
//! pour chaque page écrite, l'empreinte de ce qui a été écrit ([`signature`]). Il sert au
//! réimport (page modifiée dans Inkoi, page supprimée exprès) ; les lots #560 et #561 retrouvent
//! une page d'après son identifiant GoodNotes par [`page_id`], sans rien recréer.
//!
//! **Pièces jointes.** Un fond s'appelle `<uuid v5 de son empreinte BLAKE3>.pdf` : le même
//! fichier, qu'il serve à 400 pages, à deux carnets ou à deux imports, n'est gardé qu'une fois. Un
//! fichier écrit pour un carnet qui n'arrive pas (erreur, annulation), ou qu'aucune page écrite
//! ne cite, est retiré ; un fichier qui était déjà là n'est jamais retiré.

mod icons;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, TimeZone, Utc};
use inkoi_goodnotes as gn;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use uuid::Uuid;

pub use icons::{folder_icon, DEFAULT_FOLDER_ICON};

use crate::import::reimport::Reimport;
use crate::notebook_pages::NOTEBOOK_SCHEMA;
use crate::versions::VersionOrigin;
use crate::{CoreError, Database, NewPage, Page, PageKind, PagePatch, SqliteStore};

/// Préfixe du réglage qui retient ce que l'import a écrit dans un carnet ([`Record`]).
pub const RECORD_PREFIX: &str = "imports.goodnotes.";
/// Taille d'un carnet copié de la sauvegarde, au plus (le plus gros connu fait 111 Mo) : une
/// archive piégée ne remplit pas le disque.
pub const MAX_NOTEBOOK_FILE: u64 = 2 << 30;
/// Taille d'un PDF de fond, au plus (le plus gros connu fait 120 Mo).
pub const MAX_BACKGROUND_FILE: u64 = 1 << 30;
/// Longueur d'un nom de dossier ou d'un titre de carnet, au plus, en caractères.
pub const MAX_NAME_CHARS: usize = 120;
/// Remarques du bilan, au plus ; au-delà, elles sont comptées.
pub const MAX_ISSUES: usize = 300;
/// Préfixe des fichiers temporaires de l'import : ceux qu'un import interrompu (application
/// quittée) aurait laissés sont retirés au lancement suivant.
const TEMP_PREFIX: &str = "goodnotes-";
/// Rapport entre les unités d'une page GoodNotes et le point PDF (docs/formats/goodnotes.md § 2).
const UNITS_PER_POINT: f64 = 11.0 / 6.0;

/* ── Erreurs, réglages, avancement, bilan ────────────────────────────────── */

/// Erreur qui arrête l'import avant tout carnet. Un carnet illisible ne l'arrête pas : il devient
/// une ligne du bilan.
#[derive(Debug, thiserror::Error)]
pub enum GoodnotesError {
    /// Pas une archive ZIP, ou aucun carnet `.goodnotes` dedans.
    #[error("pas une sauvegarde GoodNotes")]
    NotABackup,
    /// Un import tourne déjà sur ce dossier de travail : le second est refusé, rien n'est lu.
    #[error("un import GoodNotes est déjà en cours")]
    Busy,
    #[error(transparent)]
    Reader(#[from] gn::Error),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Core(#[from] CoreError),
}

/// Réglages de l'import.
#[derive(Debug, Clone, Copy)]
pub struct ImportOptions<'a> {
    /// Titre du dossier qui reçoit l'import (« Importé de GoodNotes — date », dans la langue de
    /// l'interface).
    pub folder_title: &'a str,
    pub folder_icon: &'a str,
    /// Nom d'un dossier ou d'un carnet sans nom (« Sans titre »).
    pub untitled: &'a str,
    /// Espace du dossier d'accueil ; `None` : l'espace par défaut.
    pub space: Option<&'a str>,
    /// Ce que l'import fait des carnets déjà importés ; `None` : rien.
    pub reimport: Option<Reimport>,
    pub limits: gn::Limits,
}

/// Dossiers de l'import : pièces jointes, et dossier de travail des fichiers temporaires (dans le
/// profil : rien n'est écrit ailleurs).
#[derive(Debug, Clone, Copy)]
pub struct ImportDirs<'a> {
    pub attachments: &'a Path,
    pub work: &'a Path,
}

/// Avancement : carnet en cours (à partir de 1), pages lues de ce carnet.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub notebook: usize,
    pub notebooks: usize,
    pub title: String,
    pub pages_done: usize,
    pub pages: usize,
}

/// Ce que la sauvegarde contient et que ce lot ne reprend pas encore.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotTaken {
    /// Tracés (#560).
    pub strokes: usize,
    /// Zones de texte (#561).
    pub texts: usize,
    /// Images (#561).
    pub images: usize,
    /// Éléments d'un type inconnu, ou illisibles.
    pub unknown: usize,
    /// Pages dont les éléments n'ont pas pu être lus (le fond est repris).
    pub unreadable_pages: usize,
}

impl NotTaken {
    fn add(&mut self, other: NotTaken) {
        self.strokes += other.strokes;
        self.texts += other.texts;
        self.images += other.images;
        self.unknown += other.unknown;
        self.unreadable_pages += other.unreadable_pages;
    }

    pub fn is_empty(&self) -> bool {
        *self == NotTaken::default()
    }
}

/// Ce que l'import a fait d'un carnet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LineStatus {
    /// Carnet créé.
    Created,
    /// Déjà importé, laissé tel quel (import sans mise à jour).
    AlreadyThere,
    /// Déjà importé et à la corbeille : laissé là.
    InTrash,
    /// Importé puis supprimé pour de bon dans Inkoi : pas recréé (sauf « remplacer »).
    DeletedInInkoi,
    /// Déjà importé, mis à jour (version d'avant gardée).
    Updated,
    /// Déjà importé et déjà à jour.
    Unchanged,
    /// Déjà importé, rien n'est écrit : ses pages modifiées dans Inkoi sont gardées.
    Kept,
    /// Illisible, ou pas écrit (erreur) : le reste de l'import continue.
    Failed,
}

/// Ligne du bilan : un carnet.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookLine {
    pub title: String,
    /// Chemin dans la sauvegarde.
    pub path: String,
    pub status: LineStatus,
    /// Pages du carnet dans la sauvegarde.
    pub pages: usize,
    /// Pages écrites : créées, ou ajoutées à un carnet déjà importé.
    pub pages_added: usize,
    /// Réimport : pages mises à jour, gardées (modifiées dans Inkoi), supprimées exprès dans Inkoi
    /// (pas remises), absentes de la sauvegarde (gardées), et pages de la sauvegarde pas ajoutées
    /// faute de savoir si elles avaient été supprimées (carnet importé sur un autre appareil).
    pub pages_updated: usize,
    pub pages_kept: usize,
    pub pages_deleted: usize,
    pub pages_missing: usize,
    pub pages_unknown: usize,
    /// Pages sans fond : PDF absent de l'archive, illisible ou trop lourd.
    pub backgrounds_missing: usize,
    pub not_taken: NotTaken,
    /// Code de l'erreur d'un carnet `failed` (`goodnotes.truncated`, `goodnotes.diskFull`…).
    pub error: Option<String>,
    /// Identifiant du carnet dans Inkoi, s'il y est.
    pub page_id: Option<String>,
}

impl NotebookLine {
    fn new(title: &str, path: &str, status: LineStatus) -> Self {
        NotebookLine {
            title: title.to_owned(),
            path: path.to_owned(),
            status,
            pages: 0,
            pages_added: 0,
            pages_updated: 0,
            pages_kept: 0,
            pages_deleted: 0,
            pages_missing: 0,
            pages_unknown: 0,
            backgrounds_missing: 0,
            not_taken: NotTaken::default(),
            error: None,
            page_id: None,
        }
    }
}

/// Remarque du bilan qui n'est pas propre à un carnet reconnu.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IssueCode {
    /// Chemin avec `..`, `.` ou des segments vides : ramené à un chemin simple.
    SuspiciousPath,
    /// Dossier de la sauvegarde sans aucun carnet : pas créé.
    EmptyFolder,
    /// `.goodnotesmeta` illisible ou d'une autre version : dossiers repris sans leur icône.
    MetaUnreadable,
    /// Deux carnets de même identifiant GoodNotes (carnet dupliqué) : le second reçoit un
    /// identifiant tiré de son chemin.
    DuplicateNotebook,
    /// Symbole ou couleur de dossier inconnus : icône par défaut (`detail` : les noms).
    FolderIconUnknown,
    /// Pages sans fond (`detail` : leur nombre).
    BackgroundMissing,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub page: String,
    pub code: IssueCode,
    pub detail: String,
}

/// Bilan d'un import GoodNotes. Les premiers champs sont ceux des autres imports (même fenêtre
/// de bilan, `NotionReport`) ; carnets, dossiers et pages viennent ensuite.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoodnotesReport {
    /// Pages d'Inkoi créées : carnets et dossiers, celui de l'import compris.
    pub pages: usize,
    pub databases: usize,
    pub rows: usize,
    /// Pièces jointes nouvelles (fonds PDF).
    pub attachments: usize,
    /// Fonds déjà présents, réutilisés sans copie.
    pub attachments_reused: usize,
    /// Carnets déjà importés, laissés tels quels (corbeille et suppressions comprises).
    pub skipped: usize,
    /// Réimport : carnets mis à jour, gardés (pages modifiées dans Inkoi), déjà à jour.
    pub updated: usize,
    pub updated_ids: Vec<String>,
    pub kept: usize,
    pub unchanged: usize,
    /// Dossier « Importé de GoodNotes — date », s'il a été créé.
    pub folder_id: Option<String>,
    pub issues: Vec<Issue>,
    pub issues_omitted: usize,
    /// Carnets créés.
    pub notebooks: usize,
    /// Dossiers de la sauvegarde créés (sans celui de l'import).
    pub folders: usize,
    /// Pages de carnet écrites (créées ou ajoutées).
    pub notebook_pages: usize,
    /// Total de ce qui n'est pas repris.
    pub not_taken: NotTaken,
    pub lines: Vec<NotebookLine>,
    /// Interrompu à la demande : ce qui est arrivé est complet, `remaining` liste le reste.
    pub cancelled: bool,
    /// Arrêté par une erreur qui empêche la suite (disque plein) : son code.
    pub stopped: Option<String>,
    /// Chemins des carnets que l'import n'a pas traités.
    pub remaining: Vec<String>,
}

impl GoodnotesReport {
    fn issue(&mut self, page: &str, code: IssueCode, detail: impl Into<String>) {
        if self.issues.len() < MAX_ISSUES {
            self.issues.push(Issue {
                page: page.to_owned(),
                code,
                detail: detail.into(),
            });
        } else {
            self.issues_omitted += 1;
        }
    }
}

/// Aperçu d'une sauvegarde, lu dans son répertoire ZIP seul (avant de lancer l'import).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub notebooks: usize,
    pub folders: usize,
    /// Taille des carnets, en octets.
    pub bytes: u64,
}

/* ── Identifiants ────────────────────────────────────────────────────────── */

fn stable_uuid(key: &str) -> String {
    Uuid::new_v5(&Uuid::NAMESPACE_URL, format!("inkoi-goodnotes:{key}").as_bytes()).to_string()
}

/// Identifiant dans Inkoi du carnet GoodNotes `notebook` (évènement 30) : le même à chaque
/// import, sur tout appareil.
pub fn notebook_page_id(notebook: &str) -> String {
    stable_uuid(&format!("notebook:{}", notebook.to_ascii_uppercase()))
}

/// Identifiant dans Inkoi de la page `page` (évènement 54) du carnet GoodNotes `notebook` : ce
/// que les lots #560 et #561 cherchent pour compléter une page déjà importée.
pub fn page_id(notebook: &str, page: &str) -> String {
    stable_uuid(&format!(
        "page:{}:{}",
        notebook.to_ascii_uppercase(),
        page.to_ascii_uppercase()
    ))
}

/// Identifiant d'une pièce jointe d'après l'empreinte de son contenu.
fn attachment_id(hash: &blake3::Hash) -> String {
    format!("{}.pdf", stable_uuid(&format!("pdf:{}", hash.to_hex())))
}

/* ── Noms et chemins ─────────────────────────────────────────────────────── */

/// Caractères de contrôle et d'inversion du sens d'écriture : retirés d'un nom (un nom ne doit
/// pas pouvoir se déguiser dans la barre latérale).
fn is_forbidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}')
}

/// Nom de dossier ou titre de carnet : caractères interdits retirés, espaces resserrés, au plus
/// [`MAX_NAME_CHARS`] caractères (puis « … ») ; vide, `fallback`.
pub fn clean_name(raw: &str, fallback: &str) -> String {
    let kept: String = raw.chars().map(|c| if is_forbidden(c) { ' ' } else { c }).collect();
    let name = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return fallback.to_owned();
    }
    if name.chars().count() <= MAX_NAME_CHARS {
        return name;
    }
    let mut cut: String = name.chars().take(MAX_NAME_CHARS - 1).collect();
    cut.truncate(cut.trim_end().len());
    cut.push('…');
    cut
}

/// Segments d'un chemin de la sauvegarde, sans `.`, `..` ni segment vide ; vrai si le chemin en
/// avait (chemin piégé, ou mal écrit). Le chemin ne sert qu'à nommer des dossiers : rien n'est
/// jamais écrit sur le disque d'après lui.
fn path_segments(path: &str) -> (Vec<String>, bool) {
    let mut suspicious = false;
    let mut out = Vec::new();
    for segment in path.split('/') {
        match segment {
            "" | "." | ".." => suspicious = true,
            s => out.push(s.to_owned()),
        }
    }
    (out, suspicious)
}

/* ── Sauvegarde : ce qu'elle contient ────────────────────────────────────── */

struct NotebookEntry {
    index: usize,
    path: String,
    /// Dossier dans la sauvegarde (segments bruts).
    folder: Vec<String>,
    /// Nom du fichier sans `.goodnotes`, titre de repli.
    stem: String,
    size: u64,
}

struct BackupPlan {
    notebooks: Vec<NotebookEntry>,
    /// Symbole et couleur par chemin de dossier (segments joints par `/`).
    folder_meta: HashMap<String, (Option<String>, Option<String>)>,
    /// Dossiers nommés par `.goodnotesmeta`.
    meta_folders: Vec<String>,
}

fn open_zip(path: &Path, limits: &gn::Limits) -> Result<zip::ZipArchive<BufReader<File>>, GoodnotesError> {
    let file = File::open(path)?;
    let zip = zip::ZipArchive::new(BufReader::new(file)).map_err(|_| GoodnotesError::NotABackup)?;
    if zip.len() > limits.max_entries {
        return Err(gn::Error::TooLarge {
            context: "entrées de la sauvegarde",
            size: zip.len() as u64,
            limit: limits.max_entries as u64,
        }
        .into());
    }
    Ok(zip)
}

fn read_plan(
    zip: &mut zip::ZipArchive<BufReader<File>>,
    report: Option<&mut GoodnotesReport>,
) -> Result<BackupPlan, GoodnotesError> {
    let mut sink = GoodnotesReport::default();
    let report = report.unwrap_or(&mut sink);
    let entries = gn::backup_entries(zip)?;
    // Deux entrées de même chemin : le lecteur ZIP n'en garde qu'une, la dernière
    // (docs/formats/goodnotes.md § 10) ; elles n'arrivent jamais jusqu'ici.
    let mut notebooks = Vec::new();
    let mut meta_index = None;
    for entry in &entries {
        match entry.kind {
            gn::BackupEntryKind::Notebook => {
                let (mut segments, suspicious) = path_segments(&entry.path);
                if suspicious {
                    report.issue("", IssueCode::SuspiciousPath, entry.path.clone());
                }
                let name = segments.pop().unwrap_or_default();
                let stem = name.strip_suffix(".goodnotes").unwrap_or(&name).to_owned();
                notebooks.push(NotebookEntry {
                    index: entry.index,
                    path: entry.path.clone(),
                    folder: segments,
                    stem,
                    size: entry.size,
                });
            }
            gn::BackupEntryKind::Meta if meta_index.is_none() && entry.folder.is_none() => {
                meta_index = Some(entry.index);
            }
            _ => {}
        }
    }
    // Ordre des chemins : les carnets d'un même dossier arrivent ensemble, dans l'ordre des noms.
    notebooks.sort_by(|a, b| a.path.cmp(&b.path));
    let mut folder_meta = HashMap::new();
    let mut meta_folders = Vec::new();
    if let Some(index) = meta_index {
        let meta = (|| -> gn::Result<gn::BackupMeta> {
            let file = zip.by_index(index)?;
            let mut data = Vec::new();
            file.take((16 << 20) + 1).read_to_end(&mut data)?;
            gn::parse_meta(&data)
        })();
        match meta {
            Ok(meta) => {
                for item in meta.items {
                    let (segments, _) = path_segments(&item.path);
                    if segments.is_empty() {
                        continue;
                    }
                    let key = segments.join("/");
                    meta_folders.push(key.clone());
                    folder_meta.insert(key, (item.symbol, item.color));
                }
            }
            Err(e) => report.issue("", IssueCode::MetaUnreadable, e.code()),
        }
    }
    Ok(BackupPlan {
        notebooks,
        folder_meta,
        meta_folders,
    })
}

/// Chemins de tous les dossiers d'une liste de chemins, préfixes compris.
fn with_prefixes<'a>(paths: impl IntoIterator<Item = &'a [String]>) -> HashSet<String> {
    let mut out = HashSet::new();
    for segments in paths {
        for n in 1..=segments.len() {
            out.insert(segments[..n].join("/"));
        }
    }
    out
}

/// Aperçu d'une sauvegarde : nombre de carnets et de dossiers, taille des carnets. Ne lit que le
/// répertoire de l'archive et `.goodnotesmeta`.
pub fn survey_backup(path: &Path) -> Result<BackupSummary, GoodnotesError> {
    let limits = gn::Limits::default();
    let mut zip = open_zip(path, &limits)?;
    let plan = read_plan(&mut zip, None)?;
    if plan.notebooks.is_empty() {
        return Err(GoodnotesError::NotABackup);
    }
    let mut folders = with_prefixes(plan.notebooks.iter().map(|n| n.folder.as_slice()));
    folders.extend(plan.meta_folders.iter().cloned());
    Ok(BackupSummary {
        notebooks: plan.notebooks.len(),
        folders: folders.len(),
        bytes: plan.notebooks.iter().map(|n| n.size).sum(),
    })
}

/* ── Fichiers temporaires et pièces jointes ──────────────────────────────── */

/// Fichier temporaire du dossier de travail, effacé à la fin de sa portée, même en cas d'erreur
/// ou d'annulation.
struct TempFile {
    path: PathBuf,
}

impl TempFile {
    fn create(dir: &Path) -> std::io::Result<(Self, File)> {
        std::fs::create_dir_all(dir)?;
        let path = dir.join(format!("{TEMP_PREFIX}{}.tmp", Uuid::new_v4().simple()));
        let file = File::create(&path)?;
        Ok((TempFile { path }, file))
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Dossiers de travail des imports en cours. Deux imports sur le même dossier se retireraient
/// l'un à l'autre leurs fichiers en cours (carnet copié, fonds retenus) : le second est refusé.
static RUNNING: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Dossier de travail tenu par un import (ou par le nettoyage du lancement), rendu en fin de
/// portée, même en cas d'erreur.
struct Running(PathBuf);

impl Running {
    fn claim(work: &Path) -> Option<Self> {
        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        if running.iter().any(|p| p == work) {
            return None;
        }
        running.push(work.to_owned());
        Some(Running(work.to_owned()))
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let mut running = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
        running.retain(|p| p != &self.0);
    }
}

/// Au lancement de l'application : retire ce qu'un import coupé par sa fermeture a laissé
/// ([`clean_leftovers`], [`recover_pending`]). La lecture de deux dossiers ; la base n'est lue
/// que s'il reste une liste de fichiers en cours. Ne fait rien si un import tourne déjà : il
/// nettoie lui-même en commençant. Rend le nombre de fichiers retirés.
pub fn recover_interrupted(db: &Database, dirs: ImportDirs<'_>) -> crate::Result<usize> {
    let Some(_running) = Running::claim(dirs.work) else {
        return Ok(0);
    };
    let removed = clean_leftovers(dirs);
    Ok(removed + recover_pending(db, dirs)?)
}

/// Retire ce qu'un import interrompu (application quittée, panne) a laissé : carnets copiés du
/// dossier de travail, fonds à moitié copiés du dossier des pièces jointes. Rend leur nombre.
/// À n'appeler que dossier de travail tenu ([`Running`]).
fn clean_leftovers(dirs: ImportDirs<'_>) -> usize {
    let mut removed = 0;
    for (dir, prefix, suffix) in [
        (dirs.work, TEMP_PREFIX.to_owned(), ".tmp"),
        (dirs.attachments, format!(".{TEMP_PREFIX}"), ".partiel"),
    ] {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with(&prefix) && name.ends_with(suffix) && std::fs::remove_file(entry.path()).is_ok() {
                removed += 1;
            }
        }
    }
    removed
}

/// Copie par morceaux, au plus `limit` octets, interrompue si `cancelled` : rend le nombre
/// d'octets copiés, ou une erreur `Interrupted`.
fn copy_bounded(
    reader: &mut dyn Read,
    out: &mut dyn Write,
    limit: u64,
    mut on_chunk: impl FnMut(&[u8]),
    cancelled: &dyn Fn() -> bool,
) -> std::io::Result<u64> {
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            return Ok(total);
        }
        total += n as u64;
        if total > limit {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "fichier trop volumineux",
            ));
        }
        on_chunk(&buf[..n]);
        out.write_all(&buf[..n])?;
        if cancelled() {
            return Err(std::io::Error::new(std::io::ErrorKind::Interrupted, "import annulé"));
        }
    }
}

/// Copie un PDF de fond dans le dossier des pièces jointes, nommé d'après son empreinte. Rend son
/// identifiant, et vrai s'il vient d'être écrit (faux : le même fichier était déjà là ; il n'est
/// alors ni remplacé ni retenu, et sa date est remise à maintenant, si possible, pour qu'un retrait
/// en attente ne l'emporte pas, comme `import::copy_attachment`). Jamais de fichier tronqué : écrit à côté, renommé à la fin.
///
/// `note(id)` est appelé juste avant qu'un fichier nouveau prenne son nom : l'import le retient
/// (liste des fichiers en cours, [`Written`]) pour qu'une application quittée avant l'écriture du
/// carnet ne laisse pas de pièce jointe orpheline.
fn store_pdf(
    dir: &Path,
    reader: &mut dyn Read,
    cancelled: &dyn Fn() -> bool,
    note: &mut dyn FnMut(&str) -> std::io::Result<()>,
) -> std::io::Result<(String, bool)> {
    std::fs::create_dir_all(dir)?;
    let partial = dir.join(format!(".{TEMP_PREFIX}{}.partiel", Uuid::new_v4().simple()));
    let result = (|| {
        let mut out = File::create(&partial)?;
        let mut hasher = blake3::Hasher::new();
        copy_bounded(
            reader,
            &mut out,
            MAX_BACKGROUND_FILE,
            |chunk| {
                hasher.update(chunk);
            },
            cancelled,
        )?;
        out.sync_all()?;
        drop(out);
        let id = attachment_id(&hasher.finalize());
        let target = dir.join(&id);
        if target.exists() {
            // Déjà là : jamais noté ni remplacé, même si sa date n'a pas pu être remise (fichier
            // en lecture seule) ; un carnet annulé ou en échec ne retire que ce qu'il a écrit.
            let _ = std::fs::OpenOptions::new()
                .write(true)
                .open(&target)
                .and_then(|file| file.set_modified(std::time::SystemTime::now()));
            std::fs::remove_file(&partial)?;
            return Ok((id, false));
        }
        note(&id)?;
        std::fs::rename(&partial, &target)?;
        Ok((id, true))
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result
}

/// Nom de la liste des fichiers écrits pour le carnet en cours, dans le dossier de travail.
const PENDING: &str = "goodnotes-en-cours.liste";

/// Fichiers écrits par l'import d'un carnet : retirés s'il n'arrive pas, ou si aucune page écrite
/// ne les cite. Leur liste est aussi écrite sur le disque avant chaque fichier
/// (`goodnotes-en-cours.liste`), et vidée une fois le carnet écrit ou abandonné : une application
/// quittée entre les deux laisse la liste, que l'import suivant relit ([`recover_pending`]).
struct Written {
    files: HashMap<String, PathBuf>,
    list: PathBuf,
}

impl Written {
    fn new(work: &Path) -> Self {
        Written {
            files: HashMap::new(),
            list: work.join(PENDING),
        }
    }

    /// Retient `id` avant que son fichier soit écrit : dans la liste du disque, synchronisée.
    fn note(&mut self, id: &str, dir: &Path) -> std::io::Result<()> {
        if let Some(parent) = self.list.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut list = std::fs::OpenOptions::new().create(true).append(true).open(&self.list)?;
        writeln!(list, "{id}")?;
        list.sync_all()?;
        self.files.insert(id.to_owned(), dir.join(id));
        Ok(())
    }

    fn remove_except(&mut self, cited: &HashSet<String>) {
        for (id, path) in self.files.drain() {
            if !cited.contains(&id) {
                let _ = std::fs::remove_file(path);
            }
        }
        let _ = std::fs::remove_file(&self.list);
    }
}

/// Fichiers qu'un import interrompu (application quittée, panne) a écrits pour un carnet qui n'est
/// peut-être jamais arrivé : retirés s'ils ne sont cités par aucune page de carnet, ni à la
/// corbeille ; gardés sinon (le carnet est arrivé juste avant l'arrêt). Rend le nombre de
/// fichiers retirés. Ne lit la base que s'il reste une liste : après un import terminé, rien.
/// À n'appeler que dossier de travail tenu ([`Running`]).
fn recover_pending(db: &Database, dirs: ImportDirs<'_>) -> crate::Result<usize> {
    let list = dirs.work.join(PENDING);
    let Ok(text) = std::fs::read_to_string(&list) else {
        return Ok(0);
    };
    let mut removed = 0;
    for id in text.lines().map(str::trim).filter(|id| crate::is_attachment_id(id)) {
        let cited = db.read(|s| {
            Ok(s.conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM notebook_pages WHERE instr(meta, ?1) > 0)
                     OR EXISTS(SELECT 1 FROM trash WHERE instr(payload, ?1) > 0)",
                [id],
                |r| r.get::<_, bool>(0),
            )?)
        })?;
        if !cited && std::fs::remove_file(dirs.attachments.join(id)).is_ok() {
            removed += 1;
        }
    }
    let _ = std::fs::remove_file(&list);
    Ok(removed)
}

/* ── Pages ───────────────────────────────────────────────────────────────── */

fn round2(n: f64) -> f64 {
    (n * 100.0).round() / 100.0
}

/// Taille d'une page GoodNotes en points, `None` si elle n'est pas lisible.
fn points(page: &gn::Page) -> Option<(f64, f64)> {
    let (w, h) = (f64::from(page.width), f64::from(page.height));
    (w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0)
        .then(|| (round2(w / UNITS_PER_POINT), round2(h / UNITS_PER_POINT)))
}

/// Page de carnet telle que l'import l'écrit (sans `strokes`) : papier blanc uni, fond PDF, et la
/// taille du fond par la règle de l'interface (`size_for_pdf`, ADR 0022 § 1). Une page sans fond
/// lisible prend la même règle d'après la taille que GoodNotes lui donne ; sans taille lisible,
/// c'est un A4 en portrait.
fn page_meta(id: &str, page: &gn::Page, background: Option<(&str, u64)>) -> Map<String, Value> {
    let mut meta = Map::new();
    meta.insert("id".into(), Value::String(id.to_owned()));
    meta.insert("paper".into(), json!("blank"));
    meta.insert("paperColor".into(), json!("white"));
    let size = points(page);
    if let (Some((reference, pdf_page)), Some((width, height))) = (background, size) {
        meta.insert(
            "pdf".into(),
            json!({ "ref": reference, "page": pdf_page.max(1), "width": width, "height": height }),
        );
    }
    if let Some((w, h)) = size.and_then(|(w, h)| crate::notebook_pages::size_for_pdf(w, h)) {
        meta.insert("size".into(), json!({ "width": w, "height": h }));
    }
    meta
}

/// JSON canonique : clés triées (`serde_json` les range), nombres entiers écrits sans décimale
/// (l'interface peut réécrire `600.0` en `600`).
fn canonical(value: &Value) -> Value {
    match value {
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 9.0e15 => json!(f as i64),
            Some(f) => json!(f),
            None => value.clone(),
        },
        Value::Array(items) => Value::Array(items.iter().map(canonical).collect()),
        Value::Object(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), canonical(v))).collect()),
        other => other.clone(),
    }
}

/// Empreinte d'une page de carnet : ce qu'elle porte (papier, fond, taille, objets, nombre de
/// tracés), sans son identifiant ni ce que l'éditeur ajoute de lui-même (listes vides, `null`).
/// Deux pages de même empreinte montrent la même chose ; une page annotée n'a plus l'empreinte
/// de l'import.
pub fn signature(meta: &Map<String, Value>, strokes: usize) -> String {
    let mut kept = meta.clone();
    for key in ["id", "strokes", "strokeCount"] {
        kept.remove(key);
    }
    kept.retain(|_, v| !(v.is_null() || v.as_array().is_some_and(Vec::is_empty)));
    let mut hasher = blake3::Hasher::new();
    hasher.update(canonical(&Value::Object(kept)).to_string().as_bytes());
    hasher.update(&(strokes as u64).to_le_bytes());
    hasher.finalize().to_hex()[..32].to_owned()
}

/// Ce que l'import retient d'un carnet qu'il a écrit (réglage `imports.goodnotes.<carnet>`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    /// Identifiant GoodNotes du carnet.
    pub notebook: String,
    /// Titre écrit par l'import : un titre changé dans Inkoi n'est jamais remplacé.
    pub title: String,
    /// Pages écrites : identifiant dans Inkoi et empreinte de ce qui a été écrit.
    pub pages: BTreeMap<String, String>,
    pub imported_at: String,
}

impl SqliteStore {
    /// Ce que l'import GoodNotes retient du carnet `notebook_id`, s'il l'a écrit.
    pub fn goodnotes_record(&self, notebook_id: &str) -> crate::Result<Option<Record>> {
        Ok(self
            .get_setting(&format!("{RECORD_PREFIX}{notebook_id}"))?
            .and_then(|v| serde_json::from_value(v).ok()))
    }

    fn set_goodnotes_record(&self, notebook_id: &str, record: &Record) -> crate::Result<()> {
        self.set_setting(&format!("{RECORD_PREFIX}{notebook_id}"), &serde_json::to_value(record)?)
    }

    /// Pages à la corbeille parmi `ids` (racines et sous-pages d'une branche), en un passage.
    fn trashed_among(&self, ids: &[String]) -> crate::Result<HashSet<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT json_extract(p.value, '$.id')
             FROM trash, json_each(CASE WHEN json_valid(trash.payload) THEN trash.payload ELSE '{}' END, '$.pages') p",
        )?;
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let mut out = HashSet::new();
        for id in stmt.query_map([], |r| r.get::<_, Option<String>>(0))? {
            if let Some(id) = id? {
                if wanted.contains(id.as_str()) {
                    out.insert(id);
                }
            }
        }
        Ok(out)
    }
}

/* ── Réimport d'un carnet déjà là ────────────────────────────────────────── */

/// Page de la sauvegarde prête à écrire.
struct Incoming {
    id: String,
    meta: Map<String, Value>,
    sig: String,
    /// Pièce jointe citée.
    background: Option<String>,
}

#[derive(Default)]
struct Merged {
    pages: Vec<Value>,
    changed: bool,
    added: usize,
    updated: usize,
    unchanged: usize,
    kept: usize,
    deleted: usize,
    missing: usize,
    unknown: usize,
    record: BTreeMap<String, String>,
    /// Fonds des pages mises à jour ou ajoutées.
    cited: HashSet<String>,
    /// Fonds de toutes les pages du carnet tel qu'il est écrit ou laissé : un fond recopié parce
    /// qu'il manquait reste, même pour une page inchangée ou gardée.
    keep: HashSet<String>,
}

/// Pièce jointe de fond citée par une page de carnet (`pdf.ref`).
fn background_of(page: &Map<String, Value>) -> Option<String> {
    page.get("pdf")?.get("ref")?.as_str().map(str::to_owned)
}

/// Champs d'une page que l'import écrit : les seuls qu'un réimport remplace. Tout le reste
/// (tracés, images, zones de texte, décorations) reste à la page.
const IMPORTED_FIELDS: &[&str] = &["paper", "paperColor", "pdf", "size"];

fn apply_import(current: &Map<String, Value>, incoming: &Map<String, Value>) -> Map<String, Value> {
    let mut out = current.clone();
    for key in IMPORTED_FIELDS {
        match incoming.get(*key) {
            Some(v) => {
                out.insert((*key).to_owned(), v.clone());
            }
            None => {
                out.remove(*key);
            }
        }
    }
    out
}

/// Fusion d'un carnet déjà importé avec la sauvegarde (réimport demandé) :
///
/// - page inchangée : rien ;
/// - page intacte depuis l'import (empreinte retenue) : fond, taille et papier mis à jour ;
///   modifiée dans Inkoi : gardée telle quelle, ou mise à jour avec « remplacer » (ses tracés et
///   objets restent) ;
/// - page de la sauvegarde absente d'Inkoi : ajoutée si elle est nouvelle ; supprimée exprès
///   (retenue à l'import), elle ne revient qu'avec « remplacer » ; sans rien de retenu (carnet
///   importé sur un autre appareil), elle n'est ajoutée qu'avec « remplacer » ;
/// - page d'Inkoi absente de la sauvegarde : gardée.
///
/// Une page ajoutée se place après la page de la sauvegarde qui la précède, sinon avant celle
/// qui la suit, sinon à la fin.
fn merge(
    current: &[(Map<String, Value>, usize)],
    incoming: &[Incoming],
    record: Option<&Record>,
    mode: Reimport,
) -> Merged {
    let mut out = Merged::default();
    let mut pages: Vec<Map<String, Value>> = current.iter().map(|(m, _)| m.clone()).collect();
    let counts: HashMap<String, usize> = current
        .iter()
        .filter_map(|(m, n)| Some((m.get("id")?.as_str()?.to_owned(), *n)))
        .collect();
    let id_of = |m: &Map<String, Value>| m.get("id").and_then(Value::as_str).map(str::to_owned);
    let position = |pages: &[Map<String, Value>], id: &str| pages.iter().position(|m| id_of(m).as_deref() == Some(id));
    if let Some(record) = record {
        out.record = record.pages.clone();
    }
    let replace = mode == Reimport::Replace;
    for (k, inc) in incoming.iter().enumerate() {
        if let Some(i) = position(&pages, &inc.id) {
            let count = counts.get(&inc.id).copied().unwrap_or(0);
            let current_sig = signature(&pages[i], count);
            if current_sig == inc.sig {
                out.unchanged += 1;
                out.record.insert(inc.id.clone(), inc.sig.clone());
                continue;
            }
            let untouched = record.and_then(|r| r.pages.get(&inc.id)) == Some(&current_sig);
            if untouched || replace {
                pages[i] = apply_import(&pages[i], &inc.meta);
                out.record.insert(inc.id.clone(), signature(&pages[i], count));
                out.cited.extend(inc.background.clone());
                out.updated += 1;
                out.changed = true;
            } else {
                out.kept += 1;
            }
            continue;
        }
        let imported_before = record.is_some_and(|r| r.pages.contains_key(&inc.id));
        if !replace && imported_before {
            out.deleted += 1;
            continue;
        }
        if !replace && record.is_none() {
            out.unknown += 1;
            continue;
        }
        let before = incoming[..k].iter().rev().find_map(|p| position(&pages, &p.id));
        let at = match before {
            Some(i) => i + 1,
            None => incoming[k + 1..]
                .iter()
                .find_map(|p| position(&pages, &p.id))
                .unwrap_or(pages.len()),
        };
        let mut meta = inc.meta.clone();
        meta.insert("strokes".into(), json!([]));
        pages.insert(at, meta);
        out.record.insert(inc.id.clone(), inc.sig.clone());
        out.cited.extend(inc.background.clone());
        out.added += 1;
        out.changed = true;
    }
    if let Some(record) = record {
        let incoming_ids: HashSet<&str> = incoming.iter().map(|p| p.id.as_str()).collect();
        out.missing = pages
            .iter()
            .filter_map(id_of)
            .filter(|id| record.pages.contains_key(id) && !incoming_ids.contains(id.as_str()))
            .count();
    }
    out.keep = pages.iter().filter_map(background_of).collect();
    out.pages = pages.into_iter().map(Value::Object).collect();
    out
}

/* ── Import ──────────────────────────────────────────────────────────────── */

/// Dossiers déjà créés par cet import (chemin → identifiant), connus seulement une fois leur
/// transaction validée.
#[derive(Default)]
struct Folders {
    root: Option<String>,
    by_path: HashMap<String, String>,
}

/// Ce qui arrête le traitement d'un carnet.
enum Stop {
    /// Carnet illisible ou pas écrit : ligne `failed`, l'import continue.
    Failed(String),
    /// Annulé : le carnet en cours ne s'écrit pas, le reste est listé.
    Cancelled,
    /// Disque plein : l'import s'arrête, le reste est listé.
    Full,
}

impl From<gn::Error> for Stop {
    fn from(e: gn::Error) -> Self {
        Stop::Failed(e.code().to_owned())
    }
}

impl From<std::io::Error> for Stop {
    fn from(e: std::io::Error) -> Self {
        match e.kind() {
            std::io::ErrorKind::Interrupted => Stop::Cancelled,
            std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded => Stop::Full,
            std::io::ErrorKind::InvalidData => Stop::Failed("goodnotes.zip".into()),
            _ => Stop::Failed("goodnotes.io".into()),
        }
    }
}

impl From<CoreError> for Stop {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::Database(rusqlite::Error::SqliteFailure(f, _)) if f.code == rusqlite::ErrorCode::DiskFull => {
                Stop::Full
            }
            _ => Stop::Failed("database".into()),
        }
    }
}

fn date(ms: Option<f64>) -> Option<DateTime<Utc>> {
    let ms = ms.filter(|m| m.is_finite() && *m > 0.0 && *m < 1.0e15)?;
    Utc.timestamp_millis_opt(ms as i64).single()
}

struct Context<'a> {
    db: &'a Database,
    dirs: ImportDirs<'a>,
    options: ImportOptions<'a>,
    plan: &'a BackupPlan,
    progress: &'a dyn Fn(&Progress),
    cancelled: &'a dyn Fn() -> bool,
    folders: Folders,
    /// Identifiants GoodNotes déjà vus dans cette sauvegarde (carnets dupliqués).
    seen: HashSet<String>,
    report: GoodnotesReport,
}

/// Importe la sauvegarde `backup` (ZIP choisi par l'utilisateur). Rend le bilan, même interrompu :
/// ce qui est arrivé y est, complet, et le reste y est listé. Seule une sauvegarde illisible
/// rend une erreur.
pub fn import_backup(
    db: &Database,
    backup: &Path,
    dirs: ImportDirs<'_>,
    options: ImportOptions<'_>,
    progress: &dyn Fn(&Progress),
    cancelled: &dyn Fn() -> bool,
) -> Result<GoodnotesReport, GoodnotesError> {
    let _running = Running::claim(dirs.work).ok_or(GoodnotesError::Busy)?;
    clean_leftovers(dirs);
    recover_pending(db, dirs)?;
    let mut zip = open_zip(backup, &options.limits)?;
    let mut report = GoodnotesReport::default();
    let plan = read_plan(&mut zip, Some(&mut report))?;
    if plan.notebooks.is_empty() {
        return Err(GoodnotesError::NotABackup);
    }
    let mut cx = Context {
        db,
        dirs,
        options,
        plan: &plan,
        progress,
        cancelled,
        folders: Folders::default(),
        seen: HashSet::new(),
        report,
    };
    let total = plan.notebooks.len();
    for (n, entry) in plan.notebooks.iter().enumerate() {
        if cancelled() {
            cx.report.cancelled = true;
        }
        if cx.report.cancelled || cx.report.stopped.is_some() {
            cx.report.remaining.push(entry.path.clone());
            continue;
        }
        let mut line = NotebookLine::new(
            &clean_name(&entry.stem, options.untitled),
            &entry.path,
            LineStatus::Failed,
        );
        (cx.progress)(&Progress {
            notebook: n + 1,
            notebooks: total,
            title: line.title.clone(),
            pages_done: 0,
            pages: 0,
        });
        match cx.notebook(&mut zip, entry, n, &mut line) {
            Ok(()) => {}
            Err(Stop::Failed(code)) => {
                // Dit par la ligne du carnet (`failed` et le code de l'erreur).
                line.status = LineStatus::Failed;
                line.error = Some(code);
            }
            Err(Stop::Cancelled) => {
                cx.report.cancelled = true;
                cx.report.remaining.push(entry.path.clone());
                continue;
            }
            Err(Stop::Full) => {
                line.status = LineStatus::Failed;
                line.error = Some("goodnotes.diskFull".into());
                cx.report.stopped = Some("goodnotes.diskFull".into());
            }
        }
        cx.report.not_taken.add(line.not_taken);
        cx.report.lines.push(line);
    }
    // Dossiers de la sauvegarde où aucun carnet n'est rangé : pas créés, nommés au bilan.
    let used = with_prefixes(plan.notebooks.iter().map(|n| n.folder.as_slice()));
    let mut empty: Vec<&String> = plan.meta_folders.iter().filter(|f| !used.contains(*f)).collect();
    empty.sort();
    empty.dedup();
    for folder in empty {
        cx.report.issue("", IssueCode::EmptyFolder, folder.clone());
    }
    Ok(cx.report)
}

impl Context<'_> {
    fn notebook(
        &mut self,
        zip: &mut zip::ZipArchive<BufReader<File>>,
        entry: &NotebookEntry,
        n: usize,
        line: &mut NotebookLine,
    ) -> Result<(), Stop> {
        // 1. Le carnet, copié dans un fichier temporaire (effacé en sortie, quoi qu'il arrive).
        if entry.size > MAX_NOTEBOOK_FILE {
            return Err(gn::Error::TooLarge {
                context: "carnet",
                size: entry.size,
                limit: MAX_NOTEBOOK_FILE,
            }
            .into());
        }
        let (temp, mut file) = TempFile::create(self.dirs.work)?;
        {
            let mut source = zip.by_index(entry.index).map_err(gn::Error::from)?;
            let declared = source.size();
            let copied = copy_bounded(
                &mut source,
                &mut file,
                declared.min(MAX_NOTEBOOK_FILE),
                |_| {},
                self.cancelled,
            )?;
            if copied != declared {
                return Err(Stop::Failed("goodnotes.zip".into()));
            }
            file.flush()?;
        }
        drop(file);
        let mut reader = gn::NotebookReader::open_with(BufReader::new(File::open(&temp.path)?), self.options.limits)?;
        let notebook = reader.notebook()?;
        line.pages = notebook.pages.len();
        if let Some(title) = notebook.title.as_deref().filter(|t| !t.trim().is_empty()) {
            line.title = clean_name(title, self.options.untitled);
        }

        // 2. Son identité : tirée de l'identifiant GoodNotes, pas du nom du fichier.
        let gn_id = notebook.id.to_ascii_uppercase();
        let id = if self.seen.insert(gn_id.clone()) {
            notebook_page_id(&gn_id)
        } else {
            self.report
                .issue(&line.title, IssueCode::DuplicateNotebook, entry.path.clone());
            stable_uuid(&format!("notebook:{gn_id}:{}", entry.path))
        };
        let page_key = |page: &str| -> String {
            if id == notebook_page_id(&gn_id) {
                page_id(&gn_id, page)
            } else {
                stable_uuid(&format!("page:{id}:{}", page.to_ascii_uppercase()))
            }
        };

        // 3. Déjà là ? (lecture, sans l'écrivain). Décision revue sous l'écrivain au moment d'écrire.
        let (exists, trashed, record) = {
            let id = id.clone();
            self.db.read(move |s| {
                Ok((
                    s.page_exists(&id)?,
                    !s.trashed_among(std::slice::from_ref(&id))?.is_empty(),
                    s.goodnotes_record(&id)?,
                ))
            })?
        };
        line.page_id = (exists || trashed).then(|| id.clone());
        let mode = self.options.reimport;
        let skip = if trashed {
            Some(LineStatus::InTrash)
        } else if exists && mode.is_none() {
            Some(LineStatus::AlreadyThere)
        } else if !exists && record.is_some() && mode != Some(Reimport::Replace) {
            Some(LineStatus::DeletedInInkoi)
        } else {
            None
        };
        if let Some(status) = skip {
            line.status = status;
            self.report.skipped += 1;
            return Ok(());
        }

        // 4. Pages : fonds copiés (une fois par fichier), éléments comptés, avancement.
        let total = self.plan.notebooks.len();
        let mut written = Written::new(self.dirs.work);
        let result = (|| -> Result<Vec<Incoming>, Stop> {
            let attachments: HashMap<&str, &gn::Attachment> =
                notebook.attachments.iter().map(|a| (a.id.as_str(), a)).collect();
            // Fond par entrée de l'archive (deux identifiants peuvent nommer le même fichier).
            let mut stored: HashMap<String, Option<String>> = HashMap::new();
            let mut incoming = Vec::with_capacity(notebook.pages.len());
            for (done, page) in notebook.pages.iter().enumerate() {
                if (self.cancelled)() {
                    return Err(Stop::Cancelled);
                }
                if done % 16 == 0 {
                    (self.progress)(&Progress {
                        notebook: n + 1,
                        notebooks: total,
                        title: line.title.clone(),
                        pages_done: done,
                        pages: notebook.pages.len(),
                    });
                }
                let background = match page.background.as_ref() {
                    Some(bg) => match attachments.get(bg.attachment.as_str()) {
                        Some(att) if att.kind == gn::AttachmentKind::Pdf && att.size <= MAX_BACKGROUND_FILE => {
                            let cached = stored.get(&att.entry).cloned();
                            let stored_id = match cached {
                                Some(id) => id,
                                None => {
                                    let copied = match reader.attachment_reader(att) {
                                        Ok(mut source) => match store_pdf(
                                            self.dirs.attachments,
                                            &mut source,
                                            self.cancelled,
                                            &mut |id| written.note(id, self.dirs.attachments),
                                        ) {
                                            Ok((id, _)) => Some(id),
                                            Err(e) => match Stop::from(e) {
                                                Stop::Failed(_) => None,
                                                other => return Err(other),
                                            },
                                        },
                                        Err(_) => None,
                                    };
                                    stored.insert(att.entry.clone(), copied.clone());
                                    copied
                                }
                            };
                            stored_id.map(|id| (id, bg.pdf_page))
                        }
                        _ => None,
                    },
                    None => None,
                };
                if page.background_missing
                    || (page.background.is_some() && (background.is_none() || points(page).is_none()))
                {
                    line.backgrounds_missing += 1;
                }
                let pid = page_key(&page.id);
                let meta = page_meta(&pid, page, background.as_ref().map(|(r, p)| (r.as_str(), *p)));
                match reader.page_content(page) {
                    Ok(content) => {
                        line.not_taken.strokes += content.strokes.len();
                        line.not_taken.texts += content.texts.len();
                        line.not_taken.images += content.images.len();
                        line.not_taken.unknown += content.unknown.len() + content.errors.len();
                    }
                    Err(_) => line.not_taken.unreadable_pages += 1,
                }
                incoming.push(Incoming {
                    sig: signature(&meta, 0),
                    id: pid,
                    background: background_of(&meta),
                    meta,
                });
            }
            Ok(incoming)
        })();
        drop(reader);
        drop(temp);
        let incoming = match result {
            Ok(incoming) => incoming,
            Err(stop) => {
                written.remove_except(&HashSet::new());
                return Err(stop);
            }
        };
        if line.backgrounds_missing > 0 {
            self.report.issue(
                &line.title,
                IssueCode::BackgroundMissing,
                line.backgrounds_missing.to_string(),
            );
        }
        (self.progress)(&Progress {
            notebook: n + 1,
            notebooks: total,
            title: line.title.clone(),
            pages_done: notebook.pages.len(),
            pages: notebook.pages.len(),
        });
        if (self.cancelled)() {
            written.remove_except(&HashSet::new());
            return Err(Stop::Cancelled);
        }

        // 5. Écriture, en une transaction sur l'écrivain.
        let outcome = self.write(&id, &gn_id, entry, &notebook, &incoming, line);
        match outcome {
            Ok((keep, cited)) => {
                // Nouveaux : écrits par ce carnet et cités par ce qui reste de lui (un fond qui
                // manquait, recopié pour une page inchangée, compte) ; réutilisés : déjà là, cités
                // par une page écrite.
                self.report.attachments += written.files.keys().filter(|f| keep.contains(*f)).count();
                self.report.attachments_reused += cited.iter().filter(|f| !written.files.contains_key(*f)).count();
                written.remove_except(&keep);
                Ok(())
            }
            Err(stop) => {
                written.remove_except(&HashSet::new());
                Err(stop)
            }
        }
    }

    /// Écrit le carnet (création ou réimport) ; rend les pièces jointes citées par le carnet tel
    /// qu'il est écrit ou laissé, puis celles des pages écrites.
    fn write(
        &mut self,
        id: &str,
        gn_id: &str,
        entry: &NotebookEntry,
        notebook: &gn::Notebook,
        incoming: &[Incoming],
        line: &mut NotebookLine,
    ) -> Result<(HashSet<String>, HashSet<String>), Stop> {
        let options = self.options;
        let plan = self.plan;
        let known_root = self.folders.root.clone();
        let known_paths = self.folders.by_path.clone();
        let title = line.title.clone();
        let mode = options.reimport;
        let outcome = self.db.write(|store| {
            store.transaction(|s| {
                // Revu sous l'écrivain : la page a pu changer depuis la lecture.
                let exists = s.page_exists(id)?;
                let trashed = !s.trashed_among(&[id.to_owned()])?.is_empty();
                let record = s.goodnotes_record(id)?;
                if trashed {
                    return Ok(Outcome::Skipped(LineStatus::InTrash));
                }
                if !exists {
                    if record.is_some() && mode != Some(Reimport::Replace) {
                        return Ok(Outcome::Skipped(LineStatus::DeletedInInkoi));
                    }
                    let mut created = CreatedFolders::default();
                    let parent = ensure_folders(
                        s,
                        &options,
                        plan,
                        &entry.folder,
                        known_root.as_deref(),
                        &known_paths,
                        &mut created,
                    )?;
                    let position: f64 = s.conn.query_row(
                        "SELECT COALESCE(MAX(position), 0) + 1 FROM pages WHERE parent_id IS ?1",
                        [&parent],
                        |r| r.get(0),
                    )?;
                    let created_at = date(notebook.created_ms).unwrap_or_else(Utc::now);
                    let updated_at = date(notebook.modified_ms).unwrap_or(created_at).max(created_at);
                    let pages: Vec<Value> = incoming
                        .iter()
                        .map(|p| {
                            let mut meta = p.meta.clone();
                            meta.insert("strokes".into(), json!([]));
                            Value::Object(meta)
                        })
                        .collect();
                    s.import_page(&Page {
                        id: id.to_owned(),
                        parent_id: Some(parent),
                        title: title.clone(),
                        icon: None,
                        cover: None,
                        kind: PageKind::Notebook,
                        content: json!({ "paper": "blank", "paperColor": "white", "pages": pages }),
                        schema: NOTEBOOK_SCHEMA,
                        position,
                        created_at,
                        updated_at,
                    })?;
                    s.set_goodnotes_record(
                        id,
                        &Record {
                            notebook: gn_id.to_owned(),
                            title: title.clone(),
                            pages: incoming.iter().map(|p| (p.id.clone(), p.sig.clone())).collect(),
                            imported_at: Utc::now().to_rfc3339(),
                        },
                    )?;
                    let cited = incoming.iter().filter_map(|p| p.background.clone()).collect();
                    return Ok(Outcome::Created {
                        folders: created,
                        cited,
                    });
                }
                // Déjà là, réimport demandé.
                let Some(mode) = mode else {
                    return Ok(Outcome::Skipped(LineStatus::AlreadyThere));
                };
                if s.doc_awaiting(id)? == Some(true) {
                    return Ok(Outcome::Skipped(LineStatus::Kept));
                }
                let current = s.get_page_light(id)?;
                if current.kind != PageKind::Notebook {
                    return Ok(Outcome::Skipped(LineStatus::Kept));
                }
                let pages: Vec<(Map<String, Value>, usize)> = current
                    .content
                    .get("pages")
                    .and_then(Value::as_array)
                    .map(|pages| {
                        pages
                            .iter()
                            .filter_map(Value::as_object)
                            .map(|p| {
                                let count = p
                                    .get("strokeCount")
                                    .and_then(Value::as_u64)
                                    .map(|n| n as usize)
                                    .or_else(|| p.get("strokes").and_then(Value::as_array).map(Vec::len))
                                    .unwrap_or(0);
                                let mut meta = p.clone();
                                meta.remove("strokes");
                                meta.remove("strokeCount");
                                (meta, count)
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let merged = merge(&pages, incoming, record.as_ref(), mode);
                // Titre : mis à jour s'il n'a pas changé dans Inkoi depuis l'import.
                let rename = record
                    .as_ref()
                    .is_some_and(|r| r.title == current.title && current.title != title)
                    .then(|| title.clone());
                let changed = merged.changed || rename.is_some();
                if changed {
                    s.version_before(id, VersionOrigin::BeforeImport)?;
                    let mut content = current.content.as_object().cloned().unwrap_or_default();
                    content.insert("pages".into(), Value::Array(merged.pages.clone()));
                    s.update_page(
                        id,
                        PagePatch {
                            title: rename.clone(),
                            content: Some(Value::Object(content)),
                            ..Default::default()
                        },
                    )?;
                }
                let next = Record {
                    notebook: gn_id.to_owned(),
                    title: rename
                        .or_else(|| record.as_ref().map(|r| r.title.clone()))
                        .unwrap_or(current.title.clone()),
                    pages: merged.record.clone(),
                    imported_at: Utc::now().to_rfc3339(),
                };
                if record.as_ref() != Some(&next) || changed {
                    s.set_goodnotes_record(id, &next)?;
                }
                Ok(Outcome::Merged(Box::new(merged), changed))
            })
        });
        let outcome = outcome?;
        Ok(match outcome {
            Outcome::Skipped(status) => {
                line.status = status;
                self.report.skipped += 1;
                Default::default()
            }
            Outcome::Created { folders, cited } => {
                line.status = LineStatus::Created;
                line.pages_added = incoming.len();
                line.page_id = Some(id.to_owned());
                self.report.notebooks += 1;
                self.report.pages += 1 + folders.count;
                self.report.folders += folders.count - usize::from(folders.root.is_some());
                self.report.notebook_pages += incoming.len();
                if let Some(root) = folders.root {
                    self.report.folder_id = Some(root.clone());
                    self.folders.root = Some(root);
                }
                self.folders.by_path.extend(folders.by_path);
                for (path, names) in folders.unknown_icons {
                    self.report.issue(&path, IssueCode::FolderIconUnknown, names);
                }
                (cited.clone(), cited)
            }
            Outcome::Merged(merged, changed) => {
                line.page_id = Some(id.to_owned());
                line.pages_added = merged.added;
                line.pages_updated = merged.updated;
                line.pages_kept = merged.kept;
                line.pages_deleted = merged.deleted;
                line.pages_missing = merged.missing;
                line.pages_unknown = merged.unknown;
                self.report.notebook_pages += merged.added;
                line.status = if changed {
                    self.report.updated += 1;
                    self.report.updated_ids.push(id.to_owned());
                    LineStatus::Updated
                } else if merged.kept + merged.deleted + merged.unknown > 0 {
                    self.report.kept += 1;
                    LineStatus::Kept
                } else {
                    self.report.unchanged += 1;
                    LineStatus::Unchanged
                };
                let Merged { keep, cited, .. } = *merged;
                (keep, cited)
            }
        })
    }
}

enum Outcome {
    Skipped(LineStatus),
    Created {
        folders: CreatedFolders,
        cited: HashSet<String>,
    },
    Merged(Box<Merged>, bool),
}

#[derive(Default)]
struct CreatedFolders {
    root: Option<String>,
    by_path: HashMap<String, String>,
    count: usize,
    /// Dossiers dont le symbole ou la couleur n'ont pas été reconnus : chemin et noms.
    unknown_icons: Vec<(String, String)>,
}

/// Dossier qui reçoit un carnet rangé sous `folder` dans la sauvegarde : le dossier de l'import,
/// puis un dossier par segment, créés au besoin (un dossier créé par un carnet précédent de cet
/// import est réutilisé, s'il est toujours là).
fn ensure_folders(
    s: &SqliteStore,
    options: &ImportOptions<'_>,
    plan: &BackupPlan,
    folder: &[String],
    known_root: Option<&str>,
    known: &HashMap<String, String>,
    created: &mut CreatedFolders,
) -> crate::Result<String> {
    let root = match known_root {
        Some(root) if s.page_exists(root)? => root.to_owned(),
        _ => {
            let page = s.create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: options.folder_title.to_owned(),
                    icon: Some(options.folder_icon.to_owned()),
                    kind: PageKind::Folder,
                },
                options.space,
            )?;
            created.root = Some(page.id.clone());
            created.count += 1;
            page.id
        }
    };
    let mut parent = root;
    for n in 1..=folder.len() {
        let key = folder[..n].join("/");
        let existing = match created.by_path.get(&key).or_else(|| known.get(&key)) {
            Some(id) if s.page_exists(id)? => Some(id.clone()),
            _ => None,
        };
        parent = match existing {
            Some(id) => id,
            None => {
                let (symbol, color) = plan
                    .folder_meta
                    .get(&key)
                    .map(|(s, c)| (s.as_deref(), c.as_deref()))
                    .unwrap_or((None, None));
                let (icon, unknown) = folder_icon(symbol, color);
                if unknown {
                    let names = [symbol, color].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                    created.unknown_icons.push((key.clone(), names));
                }
                let page = s.create_page(NewPage {
                    parent_id: Some(parent),
                    title: clean_name(&folder[n - 1], options.untitled),
                    icon: Some(icon.to_owned()),
                    kind: PageKind::Folder,
                })?;
                created.by_path.insert(key, page.id.clone());
                created.count += 1;
                page.id
            }
        };
    }
    Ok(parent)
}
