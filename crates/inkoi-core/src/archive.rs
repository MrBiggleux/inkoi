//! Archive « toutes mes données » : export complet et import (ADR 0002).
//!
//! Un fichier ZIP lisible sans Inkoi :
//!
//! - `manifest.json` : format, version, date, nombre de pages et de pièces jointes ;
//! - `pages.json` : toutes les pages avec leur contenu (même forme que l'interface, camelCase) ;
//! - `settings.json` : réglages de l'interface (thème, modèles personnels…), **jamais de secret** ;
//! - `attachments.json` et `attachments/<id>` : les pièces jointes, telles quelles ;
//! - `spaces.json` et `page_spaces.json` (E1.3, ADR 0017) : les espaces et l'espace de chaque page ;
//! - `states.json` et `states/<n>.yjs` (#656, ADR 0023 § 4) : les états Yjs des tableaux blancs,
//!   voir « États Yjs des tableaux blancs » plus bas.
//!
//! À l'import, chaque espace de l'archive est recréé s'il manque (même identifiant) et ses pages
//! arrivent dans son propre dossier « Données importées ». Une archive d'avant les espaces
//! s'importe dans l'espace demandé (l'espace courant de l'interface).
//!
//! La même archive sort de l'application, du moteur de démonstration et de l'ancienne version web
//! (récupération d'IndexedDB, `src/lib/archive.ts`) ; l'application l'importe sans rien écraser :
//! les pages arrivent dans un dossier « Données importées », une page déjà présente (même
//! identifiant) est laissée telle quelle, un réglage déjà choisi n'est pas remplacé.
//!
//! # États Yjs des tableaux blancs (#656)
//!
//! Un tableau blanc est tenu en Yjs dès sa création et n'est jamais amorcé (ADR 0023 § 4,
//! amendement du 9 décembre 2026) : arrivé sans ses états, il attend, en lecture seule. L'archive
//! les emporte donc, et l'import les repose avec la page.
//!
//! - **Export** : pour chaque tableau de `pages.json`, l'état de son enveloppe et celui de chaque
//!   région, **s'il est tenu ici** (un état qui attend son journal est vide : il n'est pas
//!   exporté), fusionné avec ses mises à jour en attente. Un fichier par état, `states/<n>.yjs`
//!   (mise à jour Yjs, encodage v1, tout l'état), écrit l'un après l'autre : un seul état est en
//!   mémoire à la fois. `states.json` les liste : `[{ "id": "<tableau>" ou "<tableau>@<rx>,<ry>",
//!   "file": "states/1.yjs", "size": <octets> }]`. Rien pour les autres types de page.
//! - **Version** : [`STATES_VERSION`] (2) dès que l'archive porte un état, [`FIRST_VERSION`] (1)
//!   sinon, sans `states.json`. Une archive sans tableau tenu reste donc lisible par toutes les
//!   versions publiées ; devant une archive qui en porte un, une version d'avant refuse tout
//!   l'import (« créée par une version plus récente ») au lieu d'importer un tableau sans ses
//!   états, qu'elle laisserait en lecture seule pour toujours ou, pire, amorcerait (0.2.0-beta.13).
//! - **Import** : dans la transaction des pages. Les états d'un tableau à écrire sont lus un à
//!   un, vérifiés (fichier présent, taille dite, mise à jour lisible, racines d'un état de
//!   tableau), reposés, puis la page est écrite **d'après eux** : l'état fait foi, `pages.json`
//!   n'apporte que ce qu'aucun état reposé ne tient, et cette partie-là attend son journal
//!   ([`SqliteStore::import_whiteboard_archived`]). Un état qui existe déjà ici pour ce tableau
//!   (page supprimée après un passage de synchronisation, ou à la corbeille) est fusionné avec
//!   celui de l'archive : ce sont deux moments du même document Yjs.
//! - **Rien n'est reposé en silence** : un état écarté est nommé dans le bilan
//!   ([`ImportReport::states_rejected`]), l'import continue, et le tableau garde ce qui a pu être
//!   reposé. Sans aucun état reposé, il s'importe comme d'une archive sans états : il rejoint ceux
//!   qui seraient restés ici, sinon il attend.
//! - **Page déjà présente** : laissée telle quelle, états compris ; ceux de l'archive ne sont
//!   pas lus.
//!
//! # États Yjs restés ici (#647)
//!
//! Une page absente d'ici peut y avoir laissé son état Yjs : à la corbeille, ou supprimée après un
//! passage de synchronisation. Cet état a pu avancer depuis l'archive. Quel que soit son type
//! (document, carnet, diagramme, tableau blanc), la page importée **rejoint son état**, comme au
//! retour de la corbeille ; le contenu de l'archive, s'il en diffère, est gardé en version de la
//! page, et le bilan le dit ([`ImportReport::pages_realigned`],
//! [`ImportReport::whiteboards_realigned`]). Aligner l'état sur l'archive retirerait chez tous les
//! appareils ce qui a été ajouté depuis.

use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, Write};
use std::path::Path;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zip::write::SimpleFileOptions;

use crate::import::{self, ImportFolder, ImportedPage};
use crate::ydoc::route_state;
use crate::{is_attachment_id, ywhiteboard, CoreError, Database, Page, PageKind, SqliteStore};

pub const FORMAT: &str = "notylus-archive";
/// Dernière version de l'archive que cette version d'Inkoi sait lire.
pub const VERSION: u32 = STATES_VERSION;
/// Version d'une archive sans état Yjs : celle de toutes les versions publiées avant #656, que
/// toutes savent lire.
pub const FIRST_VERSION: u32 = 1;
/// Version d'une archive qui porte au moins un état Yjs (`states.json`, #656).
pub const STATES_VERSION: u32 = 2;
/// Index des états Yjs de l'archive.
const STATES_INDEX: &str = "states.json";
/// État Yjs lu d'une archive, au plus (gardé en mémoire, un à la fois). L'enveloppe du tableau
/// de référence pèse moins d'un mégaoctet.
const MAX_IMPORTED_STATE: u64 = 256 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum ArchiveError {
    #[error("ce fichier n'est pas une archive Inkoi")]
    NotAnArchive,
    #[error("archive créée par une version plus récente (format {0})")]
    Unsupported(u32),
    #[error("lecture ou écriture : {0}")]
    Io(#[from] std::io::Error),
    #[error("archive illisible : {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("contenu illisible : {0}")]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Core(#[from] CoreError),
}

pub type Result<T> = std::result::Result<T, ArchiveError>;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: String,
    pub version: u32,
    pub exported_at: String,
    /// Application et version qui ont produit l'archive (`Inkoi 0.2.0`, `Inkoi web`…).
    #[serde(default)]
    pub generator: String,
    pub pages: usize,
    pub attachments: usize,
    /// États Yjs emportés (#656). Absent d'une archive qui n'en porte pas, donc de toute archive
    /// à la version 1.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub states: usize,
}

fn is_zero(count: &usize) -> bool {
    *count == 0
}

/// Entrée de `states.json` : un état Yjs de l'archive.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveState {
    /// Identifiant de l'état : `<tableau>` (l'enveloppe) ou `<tableau>@<rx>,<ry>` (une région).
    id: String,
    /// Son fichier dans l'archive.
    file: String,
    /// Sa taille en octets, avant compression.
    #[serde(default)]
    size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveAttachment {
    pub id: String,
    /// Nom d'origine (version web) ; l'application ne garde que l'identifiant.
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub size: u64,
}

/// Page telle qu'elle est écrite dans `pages.json`. À la lecture, tout est tolérant : une page
/// d'une ancienne version (type inconnu, date absente) est importée plutôt que refusée.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchivePage {
    id: String,
    #[serde(default)]
    parent_id: Option<String>,
    #[serde(default)]
    title: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    cover: Option<Value>,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    content: Value,
    /// Absent des archives d'avant #94 : schéma 1.
    #[serde(default = "crate::content::first_schema")]
    schema: u16,
    #[serde(default)]
    position: f64,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
}

/// Espace tel qu'il est écrit dans `spaces.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArchiveSpace {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    position: f64,
}

/// Bilan d'un import, affiché à l'utilisateur.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub pages: usize,
    /// Pages déjà présentes (même identifiant), laissées telles quelles.
    pub skipped: usize,
    pub attachments: usize,
    pub settings: usize,
    /// Dossier « Données importées » qui reçoit les pages racines de l'archive.
    pub folder_id: Option<String>,
    /// Tableaux blancs importés avec l'état de leur enveloppe (#656) : tenus en Yjs, ils
    /// s'écrivent.
    pub whiteboards_held: usize,
    /// Tableaux blancs importés sans l'état de leur enveloppe (archive sans états, état écarté) :
    /// ils attendent leurs journaux, en lecture seule, et se copient (« Faire une copie
    /// modifiable »).
    pub whiteboards_awaiting: usize,
    /// Tableaux blancs dont le contenu rangé n'est pas celui de `pages.json` : leurs états font
    /// foi (archive retouchée, ou état déjà ici plus récent que l'archive). Le contenu de
    /// l'archive est gardé en version de la page.
    pub whiteboards_realigned: usize,
    /// Documents, carnets et diagrammes revenus au niveau de leur état Yjs resté ici, qui ne disait
    /// pas ce que porte l'archive (#647). Le contenu de l'archive est gardé en version de la page.
    pub pages_realigned: usize,
    /// États Yjs de l'archive qui n'ont pas été reposés, chacun avec sa raison.
    pub states_rejected: Vec<RejectedState>,
}

/// État Yjs d'une archive laissé de côté à l'import : jamais reposé, jamais en silence.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RejectedState {
    /// Identifiant de l'état, ou `states.json` si c'est l'index qui ne se lit pas.
    pub state: String,
    /// Page dont il dit être l'état, lue dans son identifiant.
    pub page: Option<String>,
    pub reason: StateRejection,
}

/// Pourquoi un état Yjs d'une archive n'a pas été reposé.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum StateRejection {
    /// Fichier absent, tronqué ou abîmé, taille qui n'est pas celle de l'index, mise à jour Yjs
    /// qui ne se décode pas.
    Unreadable,
    /// Lisible, mais ce n'est pas l'état de cette partie d'un tableau : d'autres racines Yjs
    /// (état d'un document, d'un carnet…), ou une partie que cette version ne connaît pas.
    Mismatched,
    /// Sa page n'est pas dans l'archive, ou n'y est pas un tableau blanc.
    NoWhiteboard,
    /// Son tableau est d'un schéma que cette version ne sait pas écrire : gardé tel quel, sans
    /// état, comme avant.
    NewerSchema,
}

fn date(value: Option<&str>) -> Option<DateTime<Utc>> {
    value
        .and_then(|d| DateTime::parse_from_rfc3339(d).ok())
        .map(|d| d.with_timezone(&Utc))
}

/// Écrit l'archive complète : pages, réglages choisis (`settings`, déjà filtrés : aucun
/// secret) et fichiers du dossier des pièces jointes.
/// Exporte la base dans `path` (#95) : sur un lecteur du pool, en une transaction de lecture, donc
/// cohérent et sans bloquer les enregistrements. Un contenu illisible fait refaire l'export par
/// l'écrivain, qui le met en quarantaine (`quarantine.json`).
pub fn export_to_file(
    db: &Database,
    settings: &[(String, Value)],
    attachments_dir: &Path,
    generator: &str,
    path: &Path,
) -> Result<Manifest> {
    db.read_or_retry(
        |store| {
            let file = std::fs::File::create(path)?;
            store.conn.execute_batch("BEGIN").map_err(CoreError::from)?;
            let result = export(
                store,
                settings,
                attachments_dir,
                generator,
                std::io::BufWriter::new(file),
            );
            let _ = store.conn.execute_batch("COMMIT");
            result
        },
        |e| matches!(e, ArchiveError::Core(CoreError::CorruptContent(_))),
    )
}

pub fn export<W: Write + Seek>(
    store: &SqliteStore,
    settings: &[(String, Value)],
    attachments_dir: &Path,
    generator: &str,
    writer: W,
) -> Result<Manifest> {
    let pages = store.all_pages()?;
    // États Yjs des tableaux blancs (#656) : seuls leurs identifiants sont lus ici, pour le
    // manifeste. Rien pour les autres types de page.
    let mut states: Vec<String> = Vec::new();
    for page in pages.iter().filter(|page| page.kind == PageKind::Whiteboard) {
        states.extend(store.whiteboard_held_states(&page.id)?);
    }
    let mut attachments = Vec::new();
    if attachments_dir.is_dir() {
        for entry in std::fs::read_dir(attachments_dir)? {
            let entry = entry?;
            let id = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type()?.is_file() && is_attachment_id(&id) {
                attachments.push(ArchiveAttachment {
                    name: id.clone(),
                    size: entry.metadata()?.len(),
                    id,
                });
            }
        }
    }
    attachments.sort_by(|a, b| a.id.cmp(&b.id));

    let manifest = Manifest {
        format: FORMAT.into(),
        // Sans état, l'archive est celle d'avant #656, que toute version publiée sait lire.
        version: if states.is_empty() {
            FIRST_VERSION
        } else {
            STATES_VERSION
        },
        exported_at: Utc::now().to_rfc3339(),
        generator: generator.into(),
        pages: pages.len(),
        attachments: attachments.len(),
        states: states.len(),
    };
    let mut zip = zip::ZipWriter::new(writer);
    let deflated = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    // Les médias sont déjà compressés : rangés tels quels, l'export reste rapide.
    let stored = SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);

    zip.start_file("manifest.json", deflated)?;
    zip.write_all(&serde_json::to_vec_pretty(&manifest)?)?;
    zip.start_file("pages.json", deflated)?;
    zip.write_all(&serde_json::to_vec(&pages)?)?;
    let settings: serde_json::Map<String, Value> = settings.iter().cloned().collect();
    zip.start_file("settings.json", deflated)?;
    zip.write_all(&serde_json::to_vec_pretty(&settings)?)?;
    zip.start_file("attachments.json", deflated)?;
    zip.write_all(&serde_json::to_vec_pretty(&attachments)?)?;
    // Espaces (E1.3) et espace de chaque page ; absents des archives plus anciennes.
    let spaces: Vec<ArchiveSpace> = store
        .list_spaces()?
        .into_iter()
        .map(|s| ArchiveSpace {
            id: s.id,
            name: s.name,
            icon: s.icon,
            color: s.color,
            position: s.position,
        })
        .collect();
    zip.start_file("spaces.json", deflated)?;
    zip.write_all(&serde_json::to_vec_pretty(&spaces)?)?;
    let page_spaces: std::collections::BTreeMap<String, String> =
        store.list_pages()?.into_iter().map(|p| (p.id, p.space_id)).collect();
    zip.start_file("page_spaces.json", deflated)?;
    zip.write_all(&serde_json::to_vec(&page_spaces)?)?;
    // Épinglées, étiquettes, apparence (issue 81) ; absent des archives plus anciennes.
    zip.start_file("page_meta.json", deflated)?;
    zip.write_all(&serde_json::to_vec(&store.all_page_meta()?)?)?;
    // Contenus illisibles (absents de `pages.json`) : gardés bruts, pour qu'aucune copie de
    // l'archive ne les perde. L'import ne les lit pas.
    let quarantined = store.quarantined()?;
    if !quarantined.is_empty() {
        let entries: Vec<Value> = quarantined
            .iter()
            .map(|q| {
                serde_json::json!({
                    "pageId": q.page_id,
                    "content": q.content,
                    "error": q.error,
                    "quarantinedAt": q.quarantined_at,
                })
            })
            .collect();
        zip.start_file("quarantine.json", deflated)?;
        zip.write_all(&serde_json::to_vec_pretty(&entries)?)?;
    }
    // États Yjs (#656) : lus et écrits un par un, jamais tous en mémoire. L'index vient après eux.
    if !states.is_empty() {
        let mut index = Vec::with_capacity(states.len());
        for (rank, id) in states.iter().enumerate() {
            // Fusionné avec ses mises à jour en attente. Un état disparu depuis la liste
            // (impossible dans la transaction de lecture de l'export) serait passé.
            let Some(state) = store.read_doc_state(id)? else {
                continue;
            };
            let file = format!("states/{}.yjs", rank + 1);
            zip.start_file(file.as_str(), deflated)?;
            zip.write_all(&state.state)?;
            index.push(ArchiveState {
                id: id.clone(),
                file,
                size: state.state.len() as u64,
            });
        }
        zip.start_file(STATES_INDEX, deflated)?;
        zip.write_all(&serde_json::to_vec_pretty(&index)?)?;
    }
    for attachment in &attachments {
        zip.start_file(format!("attachments/{}", attachment.id), stored)?;
        let mut file = std::fs::File::open(attachments_dir.join(&attachment.id))?;
        std::io::copy(&mut file, &mut zip)?;
    }
    zip.finish()?;
    Ok(manifest)
}

fn read_json<R: Read + Seek, T: serde::de::DeserializeOwned>(
    zip: &mut zip::ZipArchive<R>,
    name: &str,
) -> Result<Option<T>> {
    match zip.by_name(name) {
        Ok(mut file) => {
            let data = import::read_limited(&mut file, import::MAX_IMPORTED_TEXT)?;
            Ok(Some(serde_json::from_slice(&data)?))
        }
        Err(zip::result::ZipError::FileNotFound) => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// Lit le manifeste : refuse ce qui n'est pas une archive Inkoi, ou une version plus récente.
pub fn read_manifest<R: Read + Seek>(reader: R) -> Result<Manifest> {
    let mut zip = zip::ZipArchive::new(reader).map_err(|_| ArchiveError::NotAnArchive)?;
    manifest_of(&mut zip)
}

fn manifest_of<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> Result<Manifest> {
    let manifest: Manifest = read_json(zip, "manifest.json")?.ok_or(ArchiveError::NotAnArchive)?;
    if manifest.format != FORMAT {
        return Err(ArchiveError::NotAnArchive);
    }
    if manifest.version > VERSION {
        return Err(ArchiveError::Unsupported(manifest.version));
    }
    Ok(manifest)
}

/// Importe une archive sans rien écraser (voir l'en-tête du module). `setting_allowed` filtre
/// les réglages acceptés (liste de l'interface) ; `folder_title` nomme le dossier d'accueil ;
/// `space` reçoit les pages d'une archive d'avant les espaces (`None` : l'espace par défaut).
pub fn import<R: Read + Seek>(
    store: &SqliteStore,
    attachments_dir: &Path,
    setting_allowed: &dyn Fn(&str) -> bool,
    folder_title: &str,
    space: Option<&str>,
    reader: R,
) -> Result<ImportReport> {
    let mut zip = zip::ZipArchive::new(reader).map_err(|_| ArchiveError::NotAnArchive)?;
    manifest_of(&mut zip)?;
    let pages: Vec<ArchivePage> = read_json(&mut zip, "pages.json")?.unwrap_or_default();
    let settings: serde_json::Map<String, Value> = read_json(&mut zip, "settings.json")?.unwrap_or_default();
    let meta: Vec<crate::PageMeta> = read_json(&mut zip, "page_meta.json")?.unwrap_or_default();
    let spaces: Vec<ArchiveSpace> = read_json(&mut zip, "spaces.json")?.unwrap_or_default();
    let page_spaces: std::collections::HashMap<String, String> =
        read_json(&mut zip, "page_spaces.json")?.unwrap_or_default();
    let mut report = ImportReport::default();
    // États Yjs des tableaux blancs (#656), par tableau. Un index illisible n'annule pas
    // l'import : aucun état n'est reposé, et le bilan le dit.
    let index: Vec<ArchiveState> = match read_json(&mut zip, STATES_INDEX) {
        Ok(index) => index.unwrap_or_default(),
        Err(_) => {
            report.states_rejected.push(RejectedState {
                state: STATES_INDEX.into(),
                page: None,
                reason: StateRejection::Unreadable,
            });
            Vec::new()
        }
    };
    let mut states = states_by_board(index, &pages, &mut report);

    // 1. Pièces jointes d'abord : un fichier sans page ne gêne pas, une page sans son fichier si.
    for index in 0..zip.len() {
        let mut file = zip.by_index(index)?;
        let Some(id) = file.name()?.strip_prefix("attachments/").map(str::to_owned) else {
            continue;
        };
        // Aucun chemin ne sort du dossier ; un fichier déjà présent est gardé.
        if file.is_file() && import::copy_attachment(attachments_dir, &id, &mut file)? {
            report.attachments += 1;
        }
    }

    // 2. Pages et réglages, en une transaction : tout est importé, ou rien. Les pages sont
    // groupées par espace (une sous-page est toujours dans l'espace de son parent).
    let mut groups: Vec<(Option<String>, Vec<ImportedPage>)> = Vec::new();
    for page in pages {
        let page_space = page_spaces.get(&page.id).cloned();
        let page = ImportedPage {
            id: page.id,
            parent_id: page.parent_id,
            title: page.title,
            icon: page.icon,
            cover: page.cover,
            // Type absent (très ancienne archive) : document, comme avant #94. Un type nommé mais
            // inconnu reste tel quel (`PageKind::Unknown`), en lecture seule.
            kind: match page.kind.as_str() {
                "" => PageKind::Document,
                kind => PageKind::parse(kind),
            },
            content: page.content,
            schema: page.schema,
            position: page.position,
            created_at: date(page.created_at.as_deref()),
            updated_at: date(page.updated_at.as_deref()),
        };
        match groups.iter_mut().find(|(space, _)| *space == page_space) {
            Some((_, list)) => list.push(page),
            None => groups.push((page_space, vec![page])),
        }
    }
    store.transaction(|s| {
        // Espaces de l'archive absents d'ici : recréés avec leur identifiant ; un espace déjà
        // présent garde son nom et son apparence.
        for space in &spaces {
            s.import_space(&space.id, &space.name, space.icon.as_deref(), space.color.as_deref())?;
        }
        for (page_space, pages) in groups {
            let target = match page_space.as_deref() {
                Some(id) if s.space_exists(id)? => Some(id.to_owned()),
                _ => match space {
                    Some(id) if s.space_exists(id)? => Some(id.to_owned()),
                    _ => None,
                },
            };
            let written = import::write_pages_with(
                s,
                pages,
                ImportFolder {
                    title: folder_title,
                    icon: "📦",
                    space: target.as_deref(),
                },
                false,
                &mut |s, page| write_page(s, page, &mut zip, &mut states, &mut report),
            )?;
            report.pages += written.pages;
            report.skipped += written.skipped;
            if report.folder_id.is_none() {
                report.folder_id = written.folder_id;
            }
        }
        // Métadonnées des pages présentes qui n'en ont pas encore : rien n'est écrasé.
        for meta in &meta {
            if s.page_exists(&meta.page_id)? && s.page_meta(&meta.page_id)? == crate::meta::default_meta(&meta.page_id)
            {
                s.put_page_meta(&crate::PageMeta {
                    tags: crate::meta::normalize_tags(meta.tags.clone()),
                    ..meta.clone()
                })?;
            }
        }
        for (key, value) in &settings {
            if setting_allowed(key) && !value.is_null() && s.get_setting(key)?.is_none() {
                s.set_setting(key, value)?;
                report.settings += 1;
            }
        }
        Ok(())
    })?;
    Ok(report)
}

/// Range les entrées de `states.json` par tableau. Une entrée dont la page n'est pas un tableau
/// blanc de `pages.json` est écartée ici, et dite ; celles d'un tableau déjà présent dans la base
/// ne seront jamais lues ([`write_page`] ne reçoit que les pages à écrire).
fn states_by_board(
    index: Vec<ArchiveState>,
    pages: &[ArchivePage],
    report: &mut ImportReport,
) -> HashMap<String, Vec<ArchiveState>> {
    let boards: HashSet<&str> = pages
        .iter()
        .filter(|page| PageKind::parse(&page.kind) == PageKind::Whiteboard)
        .map(|page| page.id.as_str())
        .collect();
    let mut by_board: HashMap<String, Vec<ArchiveState>> = HashMap::new();
    for entry in index {
        let owner = route_state(&entry.id).owner.to_owned();
        if boards.contains(owner.as_str()) {
            by_board.entry(owner).or_default().push(entry);
        } else {
            report.states_rejected.push(RejectedState {
                state: entry.id,
                page: Some(owner),
                reason: StateRejection::NoWhiteboard,
            });
        }
    }
    by_board
}

/// L'état `entry` tel qu'il est dans l'archive, vérifié et prêt à être reposé.
fn read_state<R: Read + Seek>(
    zip: &mut zip::ZipArchive<R>,
    entry: &ArchiveState,
) -> std::result::Result<Vec<u8>, StateRejection> {
    // Fichier absent, somme de contrôle fausse, archive tronquée, taille qui n'est pas la sienne.
    let data = zip
        .by_name(&entry.file)
        .ok()
        .and_then(|mut file| import::read_limited(&mut file, MAX_IMPORTED_STATE).ok())
        .filter(|data| data.len() as u64 == entry.size)
        .ok_or(StateRejection::Unreadable)?;
    // Une mise à jour Yjs qui ne se décode pas, puis un état qui n'est pas celui de cette partie.
    ywhiteboard::archived_state(route_state(&entry.id).part, &data)
        .map_err(|_| StateRejection::Unreadable)?
        .ok_or(StateRejection::Mismatched)
}

/// Écrit une page de l'archive absente d'ici. Si elle a laissé ici un état Yjs, elle le rejoint
/// (#647). Un tableau blanc reçoit d'abord les états de l'archive (#656), puis sa page, rangée
/// d'après eux et d'après ceux d'ici ; sans aucun état, il s'écrit comme avant et attend ses
/// journaux.
fn write_page<R: Read + Seek>(
    store: &SqliteStore,
    page: &Page,
    zip: &mut zip::ZipArchive<R>,
    states: &mut HashMap<String, Vec<ArchiveState>>,
    report: &mut ImportReport,
) -> crate::Result<()> {
    if page.kind != PageKind::Whiteboard {
        if store.import_page_archived(page)? {
            report.pages_realigned += 1;
        }
        return Ok(());
    }
    let entries = states.remove(&page.id).unwrap_or_default();
    // Schéma que cette version ne sait pas écrire : la page est gardée telle quelle, et ses états
    // ne sont pas reposés (elle ne saurait pas ranger ce qu'ils portent).
    let writable = crate::content::is_writable(&page.kind, page.schema);
    for entry in entries {
        let read = match writable {
            true => read_state(zip, &entry),
            false => Err(StateRejection::NewerSchema),
        };
        match read {
            Ok(state) => {
                store.restore_archived_state(&entry.id, &state)?;
            }
            Err(reason) => report.states_rejected.push(RejectedState {
                state: entry.id,
                page: Some(page.id.clone()),
                reason,
            }),
        }
    }
    // L'état fait foi, qu'il vienne de l'archive ou qu'il soit resté ici : le dire quand le
    // tableau rangé n'est pas celui de `pages.json`.
    if !store.whiteboard_has_states(&page.id)? {
        store.import_page(page)?;
    } else if store.import_whiteboard_archived(page)? {
        report.whiteboards_realigned += 1;
    }
    match store.doc_awaiting(&page.id)? {
        Some(false) => report.whiteboards_held += 1,
        _ => report.whiteboards_awaiting += 1,
    }
    Ok(())
}

#[cfg(test)]
mod states_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::NewPage;
    use serde_json::json;
    use std::io::Cursor;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("notylus-archive-{name}-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn sample(store: &SqliteStore) -> (Page, Page) {
        let folder = store
            .create_page(NewPage {
                parent_id: None,
                title: "Projets".into(),
                icon: Some("🗂️".into()),
                kind: PageKind::Folder,
            })
            .unwrap();
        let note = store
            .create_page(NewPage {
                parent_id: Some(folder.id.clone()),
                title: "Réunion".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        let patch: crate::PagePatch = serde_json::from_value(json!({
            "content": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Ordre du jour" }] }] },
            "cover": { "type": "gradient", "value": "aurore" }
        }))
        .unwrap();
        let note = store.update_page(&note.id, patch).unwrap();
        (folder, note)
    }

    #[test]
    fn contenu_illisible_garde_dans_l_archive() {
        let source = SqliteStore::open_in_memory().unwrap();
        let (folder, note) = sample(&source);
        source.corrupt_content_for_tests(&note.id);
        let mut archive = Cursor::new(Vec::new());
        let manifest = export(&source, &[], &temp_dir("illisible"), "Inkoi test", &mut archive).unwrap();
        // La page illisible manque à `pages.json`, mais son contenu brut est dans `quarantine.json`.
        assert_eq!(manifest.pages, 1);
        let mut zip = zip::ZipArchive::new(Cursor::new(archive.into_inner())).unwrap();
        let pages: Vec<Page> = read_json(&mut zip, "pages.json").unwrap().unwrap();
        assert_eq!(
            pages.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            [folder.id.as_str()]
        );
        let quarantine: Vec<Value> = read_json(&mut zip, "quarantine.json").unwrap().unwrap();
        assert_eq!(quarantine.len(), 1);
        assert_eq!(quarantine[0]["pageId"], note.id);
        assert_eq!(quarantine[0]["content"], r#"{"type": "doc""#);
    }

    /// Export depuis le pool (#95) : sur un lecteur ; un contenu illisible fait refaire l'export
    /// par l'écrivain, et la quarantaine reste complète.
    #[test]
    fn export_depuis_le_pool() {
        let dir = temp_dir("pool");
        let db = Database::open(dir.join("notylus.db"), 2).unwrap();
        let (folder, note) = db.write(|s| Ok(sample(s))).unwrap();
        let path = dir.join("archive.zip");
        let manifest = export_to_file(&db, &[], &dir.join("attachments"), "Inkoi test", &path).unwrap();
        assert_eq!(manifest.pages, 2);

        db.write(|s| {
            s.corrupt_content_for_tests(&note.id);
            Ok(())
        })
        .unwrap();
        let manifest = export_to_file(&db, &[], &dir.join("attachments"), "Inkoi test", &path).unwrap();
        assert_eq!(manifest.pages, 1);
        let mut zip = zip::ZipArchive::new(std::fs::File::open(&path).unwrap()).unwrap();
        let pages: Vec<Page> = read_json(&mut zip, "pages.json").unwrap().unwrap();
        assert_eq!(pages[0].id, folder.id);
        let quarantine: Vec<Value> = read_json(&mut zip, "quarantine.json").unwrap().unwrap();
        assert_eq!(quarantine.len(), 1);
        assert_eq!(quarantine[0]["pageId"], note.id);
        // Sous Windows, un dossier ne se retire pas tant qu'un de ses fichiers est ouvert : l'archive
        // relue et la base sont fermées d'abord.
        drop(zip);
        drop(db);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn aller_retour_sans_perte() {
        let source = SqliteStore::open_in_memory().unwrap();
        let (folder, note) = sample(&source);
        source
            .set_setting("ui.theme", &json!({ "palette": "lanterne-sombre" }))
            .unwrap();
        let meta = source
            .update_page_meta(
                &note.id,
                crate::PageMetaPatch {
                    pinned: Some(true),
                    tags: Some(vec!["réunion".into()]),
                    appearance: Some(Some(json!({ "font": "serif" }))),
                    description: Some(Some(crate::PageDescription {
                        text: "Compte rendu **hebdomadaire**".into(),
                        hidden: false,
                    })),
                },
            )
            .unwrap();
        let files = temp_dir("source");
        std::fs::write(
            files.join("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.pdf"),
            b"%PDF-1.7 essai",
        )
        .unwrap();

        let mut archive = Cursor::new(Vec::new());
        let manifest = export(
            &source,
            &[("ui.theme".into(), json!({ "palette": "lanterne-sombre" }))],
            &files,
            "Inkoi test",
            &mut archive,
        )
        .unwrap();
        assert_eq!((manifest.pages, manifest.attachments), (2, 1));

        let target = SqliteStore::open_in_memory().unwrap();
        let target_files = temp_dir("cible");
        archive.set_position(0);
        let report = import(
            &target,
            &target_files,
            &|k| k.starts_with("ui."),
            "Données importées",
            None,
            archive,
        )
        .unwrap();
        assert_eq!(
            (report.pages, report.skipped, report.attachments, report.settings),
            (2, 0, 1, 1)
        );

        // Même contenu, mêmes identifiants et mêmes dates ; la racine rejoint le dossier d'import.
        let imported = target.get_page(&note.id).unwrap();
        assert_eq!(imported.content, note.content);
        assert_eq!(imported.cover, note.cover);
        assert_eq!(imported.created_at, note.created_at);
        assert_eq!(imported.parent_id.as_deref(), Some(folder.id.as_str()));
        assert_eq!(target.page_meta(&note.id).unwrap(), meta);
        assert_eq!(target.get_page(&folder.id).unwrap().parent_id, report.folder_id);
        assert_eq!(
            std::fs::read(target_files.join("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.pdf")).unwrap(),
            b"%PDF-1.7 essai"
        );
        assert_eq!(
            target.get_setting("ui.theme").unwrap(),
            Some(json!({ "palette": "lanterne-sombre" }))
        );

        // Deuxième import : rien n'est dupliqué ni écrasé.
        let mut again = Cursor::new(Vec::new());
        export(&source, &[], &files, "Inkoi test", &mut again).unwrap();
        again.set_position(0);
        let second = import(&target, &target_files, &|_| true, "Données importées", None, again).unwrap();
        assert_eq!((second.pages, second.skipped, second.attachments), (0, 2, 0));
        for dir in [files, target_files] {
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    /// Espaces (E1.3) : recréés avec leurs pages, chacun dans son dossier d'import ; une archive
    /// d'avant les espaces va dans l'espace demandé.
    /// Icône et couverture d'une ligne de base (ADR 0021) : des champs de la ligne, qui font
    /// l'aller-retour avec elle ; son image de couverture est une pièce jointe de l'archive.
    #[test]
    fn icone_et_couverture_d_une_ligne_dans_l_archive() {
        let source = SqliteStore::open_in_memory().unwrap();
        let base = source
            .create_page(NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap();
        let content = json!({
            "properties": [{ "id": "t", "name": "Note", "type": "title" }],
            "rows": [
                {
                    "id": "r1", "cells": { "t": "Potager" }, "icon": "🌱",
                    "cover": "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg", "coverLook": { "y": 60 },
                    "createdAt": "2026-11-29", "updatedAt": "2026-11-29"
                },
                {
                    "id": "r2", "cells": { "t": "Lecture" },
                    "coverLook": { "type": "gradient", "value": "aurore", "height": "small" },
                    "createdAt": "2026-11-29", "updatedAt": "2026-11-29"
                },
                { "id": "r3", "cells": { "t": "Sans rien" }, "createdAt": "2026-11-29", "updatedAt": "2026-11-29" }
            ],
            "views": []
        });
        source
            .update_page(
                &base.id,
                crate::PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        let files = temp_dir("lignes");
        std::fs::write(files.join("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg"), b"image").unwrap();
        let mut archive = Cursor::new(Vec::new());
        let manifest = export(&source, &[], &files, "Inkoi test", &mut archive).unwrap();
        assert_eq!((manifest.pages, manifest.attachments), (1, 1));

        let target = SqliteStore::open_in_memory().unwrap();
        let target_files = temp_dir("lignes-cible");
        archive.set_position(0);
        import(&target, &target_files, &|_| false, "Données importées", None, archive).unwrap();
        assert_eq!(target.get_page(&base.id).unwrap().content, content);
        assert!(target_files.join("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg").exists());
    }

    #[test]
    fn les_espaces_voyagent_dans_l_archive() {
        let source = SqliteStore::open_in_memory().unwrap();
        let (folder, note) = sample(&source);
        let work = source
            .create_space(crate::NewSpace {
                name: "Travail".into(),
                icon: Some("💼".into()),
                color: Some("blue".into()),
            })
            .unwrap();
        source.move_page_to_space(&folder.id, &work.id).unwrap();
        let home = source
            .create_page(NewPage {
                parent_id: None,
                title: "Maison".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        let mut archive = Cursor::new(Vec::new());
        export(&source, &[], &temp_dir("espaces"), "Inkoi test", &mut archive).unwrap();
        archive.set_position(0);

        let target = SqliteStore::open_in_memory().unwrap();
        let report = import(&target, &temp_dir("espaces-cible"), &|_| true, "Importé", None, archive).unwrap();
        assert_eq!(report.pages, 3);
        let spaces = target.list_spaces().unwrap();
        let copied = spaces.iter().find(|s| s.id == work.id).unwrap();
        assert_eq!(
            (copied.name.as_str(), copied.color.as_deref()),
            ("Travail", Some("blue"))
        );
        assert_eq!(target.page_space(&note.id).unwrap(), work.id);
        assert_eq!(target.page_space(&home.id).unwrap(), crate::PERSONAL_SPACE);
        // Deux dossiers d'import, un par espace.
        let folders = target
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.is_none() && p.title == "Importé")
            .count();
        assert_eq!(folders, 2);

        // Archive sans espaces (version web, ou d'avant E1.3) : dans l'espace demandé.
        let other = SqliteStore::open_in_memory().unwrap();
        let book = other
            .create_space(crate::NewSpace {
                name: "Livre".into(),
                ..crate::NewSpace::default()
            })
            .unwrap();
        let old = web_archive(
            json!([{ "id": "x", "parentId": null, "title": "Ancienne", "kind": "document", "content": null }]),
            &[],
        );
        import(&other, &temp_dir("ancienne"), &|_| true, "Importé", Some(&book.id), old).unwrap();
        assert_eq!(other.page_space("x").unwrap(), book.id);
    }

    /// Archive écrite à la main, comme la produit l'ancienne version web (types et dates en
    /// texte, pièce jointe sans extension, champs absents).
    fn web_archive(pages: Value, attachments: &[(&str, &[u8])]) -> Cursor<Vec<u8>> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default();
        zip.start_file("manifest.json", options).unwrap();
        let manifest = json!({ "format": FORMAT, "version": 1, "exportedAt": "2026-10-30T10:00:00Z", "generator": "Inkoi web", "pages": 1, "attachments": attachments.len() });
        zip.write_all(manifest.to_string().as_bytes()).unwrap();
        zip.start_file("pages.json", options).unwrap();
        zip.write_all(pages.to_string().as_bytes()).unwrap();
        for (name, data) in attachments {
            zip.start_file(format!("attachments/{name}"), options).unwrap();
            zip.write_all(data).unwrap();
        }
        let mut cursor = zip.finish().unwrap();
        cursor.set_position(0);
        cursor
    }

    #[test]
    fn archive_de_la_version_web() {
        let store = SqliteStore::open_in_memory().unwrap();
        let files = temp_dir("web");
        let archive = web_archive(
            json!([
                { "id": "b", "parentId": "a", "title": "Enfant", "kind": "document", "content": null, "position": 1 },
                { "id": "a", "parentId": null, "title": "Parent", "kind": "spreadsheet", "content": {}, "position": 1,
                  "createdAt": "2026-01-02T03:04:05.000Z", "updatedAt": "2026-01-02T03:04:05.000Z" }
            ]),
            &[("6f1c2b3a-1111-4222-8333-944455556666", b"image"), ("../evasion", b"x")],
        );
        let report = import(&store, &files, &|_| true, "Données importées", None, archive).unwrap();
        assert_eq!((report.pages, report.attachments), (2, 1));
        assert_eq!(store.get_page("b").unwrap().parent_id.as_deref(), Some("a"));
        assert_eq!(
            store.get_page("a").unwrap().created_at.to_rfc3339(),
            "2026-01-02T03:04:05+00:00"
        );
        assert!(files.join("6f1c2b3a-1111-4222-8333-944455556666").exists());
        assert!(!files.parent().unwrap().join("evasion").exists());
        std::fs::remove_dir_all(files).unwrap();
    }

    #[test]
    fn fichiers_refuses() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = temp_dir("refus");
        let not_zip = Cursor::new(b"pas une archive".to_vec());
        assert!(matches!(
            import(&store, &dir, &|_| true, "x", None, not_zip),
            Err(ArchiveError::NotAnArchive)
        ));

        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("manifest.json", SimpleFileOptions::default()).unwrap();
        zip.write_all(
            json!({ "format": FORMAT, "version": 99, "exportedAt": "", "pages": 0, "attachments": 0 })
                .to_string()
                .as_bytes(),
        )
        .unwrap();
        let mut future = zip.finish().unwrap();
        future.set_position(0);
        assert!(matches!(read_manifest(future), Err(ArchiveError::Unsupported(99))));
        assert!(store.list_pages().unwrap().is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
