//! Pièces jointes et leurs citations (M2.2, Réglages › Données › Pièces jointes).
//!
//! Lecture seule : rien n'est supprimé ici. C'est pourtant de ce calcul que dépend le nettoyage
//! ([`cleanup`], lot M2.3, amendement de l'ADR 0020) : une pièce jointe citée ne doit jamais
//! sortir « orpheline ».
//!
//! **Calculé à la demande**, par la vue, sur un lecteur du pool : aucun index tenu à l'écriture,
//! donc aucun parcours à l'ouverture d'une page ni au lancement, et aucun chemin d'écriture
//! (éditeur, import, synchronisation, version restaurée, corbeille…) qui puisse oublier de le tenir
//! à jour. Une entrée scellée du journal n'est jamais indexée (ADR 0012) : ses citations ne
//! pourraient pas l'être non plus. Mesures et raisons : `docs/PERFORMANCE.md`.
//!
//! **Repérage dans ce qui est enregistré.** Les identifiants des fichiers du dossier (`uuid.ext`)
//! sont cherchés tels quels dans chaque colonne qui peut en citer, quelle que soit la forme du
//! nœud ou de la valeur qui les porte : image, bloc fichier (fichiers, PDF, vidéo, son),
//! transcription, cellule « Fichiers et médias », icône et couverture d'une ligne, décor, image
//! et fond PDF d'un carnet, élément d'un portfolio, couverture d'un livre, bibliothèque des
//! décors… Une forme de citation nouvelle est vue sans que ce module change. Un identifiant écrit
//! dans le texte d'une page compte aussi, ce qui ne peut que garder une pièce jointe de trop,
//! jamais en oublier une. L'état Yjs d'une page présente est lu en plus de son JSON, qui peut
//! être en retard sur lui (`lighten.rs`, `realign_content`) ; Yjs ne garde pas ce qui a été
//! effacé (ramasse-miettes actif, des deux côtés).
//!
//! **Sources** ([`SCANNED`], tenues par un essai qui refuse toute table ou colonne inconnue) :
//! les pages (contenu, icône, couverture, métadonnées, état Yjs), les lignes des bases (données
//! et contenu riche), les pages des carnets, les réglages (décors) et les espaces sont des
//! citations ; les versions des pages, la corbeille et les contenus mis en quarantaine sont
//! comptés à part : une pièce jointe qu'ils sont seuls à citer est « gardée », pas orpheline.
//!
//! **Journal verrouillé.** Une entrée scellée n'est lue que si sa clé est ouverte dans ce
//! processus, en mémoire, sans rien écrire. Verrouillée, elle n'est ni lue ni citée : elle est
//! comptée dans [`AttachmentInventory::unread`], et une pièce jointe que rien d'autre ne cite est
//! dite « inconnue », jamais orpheline.
//!
//! **Hors de la base**, donc hors de ce calcul : le brouillon de la note rapide (dans le
//! navigateur de l'application), qui peut citer un enregistrement pas encore inséré dans une page.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use aho_corasick::AhoCorasick;
use chrono::{DateTime, Utc};
use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::Value;

use crate::error::{CoreError, Result};
use crate::model::{is_attachment_id, PageKind};
use crate::store::SqliteStore;

pub mod cleanup;

pub use cleanup::{Aside, ASIDE_DAYS};

/// Où une pièce jointe est citée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum CitationPlace {
    /// Une page : son contenu (document, carnet, portfolio…), son icône, sa couverture, ses
    /// métadonnées (décor, couverture d'un livre).
    Page,
    /// Une ligne d'une base : ses cellules (« Fichiers et médias »), son icône, sa couverture, son
    /// contenu riche.
    Row,
    /// Un réglage de l'application (décors d'un thème).
    Settings,
    /// Un espace (son icône).
    Space,
    /// Une version d'une page (ADR 0018) : comptée à part.
    Version,
    /// Une page à la corbeille : comptée à part.
    Trash,
    /// Un contenu illisible mis de côté (quarantaine) : compté à part.
    Quarantine,
    /// L'état Yjs d'une page qui n'est ni présente ni à la corbeille : reçu d'un autre appareil
    /// avant sa page (`apply_remote_doc`), ou resté d'une page supprimée. Compté à part.
    Detached,
    /// Le brouillon de la note rapide : un enregistrement pas encore inséré dans une page
    /// (réglage [`QUICK_NOTE_DRAFT_KEY`], tenu par l'interface).
    Draft,
}

impl CitationPlace {
    /// Citation d'une page, d'une ligne, d'un réglage ou d'un espace tels qu'ils sont, par
    /// opposition à ce qui n'est gardé que pour revenir en arrière.
    pub fn is_live(self) -> bool {
        matches!(
            self,
            Self::Page | Self::Row | Self::Settings | Self::Space | Self::Draft
        )
    }
}

/// Réglage où l'interface range les pièces jointes du brouillon de la note rapide (ses
/// enregistrements) : le brouillon lui-même vit dans le stockage local de la fenêtre, hors de la
/// base, et le fichier est écrit avant que la note le soit.
pub const QUICK_NOTE_DRAFT_KEY: &str = "quickNote.draftFiles";

/// Délai avant qu'un fichier que rien d'enregistré ne cite soit dit orphelin : une modification
/// pas encore enregistrée, la pile d'annulation après la suppression d'un bloc ou d'une ligne, le
/// presse-papiers peuvent encore le citer pendant des heures. Avant, il est « récent ».
pub const ORPHAN_AFTER_DAYS: i64 = 7;

/// Ce qui cite une pièce jointe. Plusieurs mentions au même endroit (deux blocs d'une page, la
/// couverture et le contenu) ne font qu'une citation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Citation {
    pub place: CitationPlace,
    /// La page, celle de la ligne ou de la version, ou la page racine de la branche mise à la
    /// corbeille ; aucune pour un réglage, l'espace pour un espace.
    pub page_id: Option<String>,
    /// La ligne de la base `page_id`.
    pub row_id: Option<String>,
    /// Titre de la page (ou de la ligne, de l'entrée de corbeille), clé du réglage, nom de
    /// l'espace.
    pub title: String,
    pub page_kind: Option<PageKind>,
    /// Entrée scellée du journal, lue parce que sa clé est ouverte.
    pub journal: bool,
}

/// Ce que l'on peut dire d'une pièce jointe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum AttachmentStatus {
    /// Citée par une page, une ligne, un réglage ou un espace.
    Cited,
    /// Citée seulement par une version, la corbeille, un contenu en quarantaine ou l'état Yjs
    /// d'une page absente.
    Kept,
    /// Citée par rien de ce qui a pu être lu, alors qu'une source ne l'a pas été (entrée scellée
    /// du journal verrouillé, contenu abîmé) : peut-être citée par elle.
    Unknown,
    /// Citée par rien d'enregistré, mais écrite il y a moins de [`ORPHAN_AFTER_DAYS`] jours (ou
    /// sans date) : ce qui la cite n'est peut-être pas encore enregistré.
    Recent,
    /// Citée par rien d'enregistré, tout ayant été lu, et plus ancienne que le délai.
    Orphan,
}

/// Une source qui n'a pas pu être lue parce qu'elle est abîmée : elle est comptée comme non lue,
/// et nommée, plutôt que de faire échouer tout l'inventaire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Unreadable {
    /// `Page` (contenu scellé indéchiffrable), `Version` (morceau ou version illisible), `Trash`.
    pub place: CitationPlace,
    pub page_id: String,
    pub title: String,
    /// L'erreur, telle que le cœur la décrit.
    pub reason: String,
}

/// Un fichier du dossier des pièces jointes et ce qui le cite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AttachmentUse {
    pub id: String,
    /// Nom donné par ce qui le cite (bloc fichier, cellule, texte de remplacement d'une image) ;
    /// le fichier n'en a pas d'autre que son identifiant.
    pub name: Option<String>,
    #[cfg_attr(test, ts(type = "number"))]
    pub size: u64,
    /// Date de dernière modification du fichier.
    pub modified: Option<DateTime<Utc>>,
    pub status: AttachmentStatus,
    /// Citations par une page, une ligne, un réglage ou un espace.
    pub cited: u32,
    /// Citations par une version, la corbeille, la quarantaine ou un état Yjs détaché.
    pub kept: u32,
    /// Toutes les citations, celles qui comptent d'abord.
    pub citations: Vec<Citation>,
    /// Mise de côté (M2.3) : retirée à l'échéance si elle est encore orpheline.
    pub aside: Option<Aside>,
}

/// Toutes les pièces jointes, à un instant donné.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AttachmentInventory {
    /// Les fichiers du dossier, les plus récents d'abord.
    pub files: Vec<AttachmentUse>,
    /// Sources scellées du journal qui n'ont pas pu être lues (clé fermée) : entrées, versions
    /// d'entrées, branches à la corbeille qui en contiennent (une fois par branche).
    pub unread: u32,
    /// Sources abîmées, non lues : elles rendent « inconnu » ce que rien d'autre ne cite.
    pub unreadable: Vec<Unreadable>,
    /// Fichiers du dossier qui ne sont pas des pièces jointes (nom qui n'est pas `uuid.ext`,
    /// la forme qu'écrivent Inkoi et ses importeurs) : ni listés ni comptés ailleurs.
    pub foreign: u32,
    /// [`ORPHAN_AFTER_DAYS`], pour que la vue le dise.
    pub orphan_after_days: u32,
    /// [`ASIDE_DAYS`] : délai entre la mise de côté et le retrait.
    pub aside_days: u32,
}

/// Tables lues, avec leurs colonnes, et ce qui en est lu. Un essai compare cette liste et
/// [`IGNORED`] au schéma : une table ou une colonne ajoutée par une migration doit y être rangée.
pub const SCANNED: &[(&str, &[&str])] = &[
    // Lues : icon, cover, content (titre et place dans l'arbre ne citent rien).
    (
        "pages",
        &[
            "id",
            "parent_id",
            "title",
            "icon",
            "kind",
            "content",
            "position",
            "created_at",
            "updated_at",
            "cover",
            "content_schema",
            "space_id",
        ],
    ),
    // Lues : tags, appearance, description.
    ("page_meta", &["page_id", "pinned", "tags", "appearance", "description"]),
    // Lues : data, content.
    ("db_rows", &["page_id", "position", "data", "content"]),
    // Lues : meta, strokes.
    (
        "notebook_pages",
        &["notebook_id", "id", "position", "stroke_count", "meta", "strokes"],
    ),
    // Lue : items (les images d'un tableau blanc, ADR 0023).
    (
        "whiteboard_regions",
        &[
            "board_id",
            "rx",
            "ry",
            "item_count",
            "min_x",
            "min_y",
            "max_x",
            "max_y",
            "z_min",
            "z_max",
            "items",
        ],
    ),
    // Lue : value.
    ("settings", &["key", "value"]),
    // Lue : icon.
    (
        "spaces",
        &["id", "name", "icon", "color", "position", "created_at", "updated_at"],
    ),
    // Lues : icon, meta (couverture), et les morceaux de `version_chunks`.
    (
        "page_versions",
        &[
            "id",
            "page_id",
            "created_at",
            "origin",
            "label",
            "pinned",
            "kind",
            "schema",
            "title",
            "icon",
            "meta",
            "manifest",
            "bytes",
            "hash",
            "sealed",
        ],
    ),
    // Lue : data (décompressée).
    ("version_chunks", &["page_id", "hash", "data"]),
    // Lus : state (`shared` ne dit que ce que le coffre en a déjà), pour les pages présentes.
    ("doc_states", &["page_id", "state", "shared", "dirty", "awaiting"]),
    // Lue : data, pour les pages présentes.
    ("doc_pending", &["id", "page_id", "data"]),
    // Lues : icon, payload (la branche entière, lignes et pages de carnet comprises).
    (
        "trash",
        &[
            "page_id",
            "parent_id",
            "title",
            "icon",
            "kind",
            "pages",
            "deleted_at",
            "payload",
            "space_id",
        ],
    ),
    // Lue : content.
    (
        "pages_quarantine",
        &["id", "page_id", "content", "error", "quarantined_at"],
    ),
];

/// Tables qui ne citent aucune pièce jointe, et pourquoi.
pub const IGNORED: &[(&str, &str)] = &[
    ("links", "liens entre pages, tirés du contenu"),
    ("row_links", "liens entre lignes, tirés du contenu"),
    ("search_text", "texte cherché, tiré du contenu"),
    ("row_titles", "titres des lignes, tirés des lignes"),
    ("tasks", "tâches, tirées du contenu"),
    ("reminders_fired", "rappels déjà donnés"),
    ("writing_days", "compteur de mots"),
    ("doc_clients", "clients Yjs de cet appareil"),
    ("doc_gaps", "pages touchées par #635, repérées (#638)"),
    (
        "whiteboard_items",
        "région de chaque objet d'un tableau blanc, tirée de `whiteboard_regions`",
    ),
    ("sync_pages", "état de la synchronisation des pages"),
    (
        "sync_files",
        "état de la synchronisation des fichiers : ce n'est pas une citation",
    ),
    ("journal_keys", "enveloppes de la clé du journal"),
    ("page_imports", "empreintes des pages importées"),
    ("connector_cache", "valeurs lues chez un connecteur"),
    ("connector_outbox", "écritures en attente chez un connecteur"),
    (
        "attachments_aside",
        "pièces jointes mises de côté (M2.3) : identifiants, pas des citations",
    ),
    (
        "attachments_removed",
        "pièces jointes retirées par cet appareil (M2.3) : elles ne sont plus là",
    ),
    (
        "attachments_removals_seen",
        "retraits reçus d'un autre appareil, déjà appliqués (M2.3)",
    ),
];

/// Les identifiants des fichiers du dossier, cherchés partout où ils paraissent dans un texte ou
/// un état Yjs (Aho-Corasick : un seul passage pour tous les identifiants, quel que soit leur
/// nombre). Aucune frontière de mot n'est demandée : dans un état Yjs, l'identifiant suit sa
/// longueur, un octet qui peut être une lettre.
struct Finder {
    ids: Vec<String>,
    matcher: Option<AhoCorasick>,
}

impl Finder {
    fn new(ids: Vec<String>) -> Result<Self> {
        let matcher = if ids.is_empty() {
            None
        } else {
            let built = AhoCorasick::new(&ids).map_err(|e| CoreError::AttachmentFolder(std::io::Error::other(e)))?;
            Some(built)
        };
        Ok(Self { ids, matcher })
    }

    /// Identifiants présents dans ces textes, chacun une fois, dans l'ordre où ils paraissent.
    fn find(&self, texts: &[&[u8]]) -> Vec<usize> {
        let mut found = Vec::new();
        let Some(matcher) = &self.matcher else {
            return found;
        };
        let mut seen = HashSet::new();
        for text in texts {
            for hit in matcher.find_overlapping_iter(*text) {
                let index = hit.pattern().as_usize();
                if seen.insert(index) {
                    found.push(index);
                }
            }
        }
        found
    }

    fn any(&self, texts: &[&[u8]]) -> bool {
        self.matcher
            .as_ref()
            .is_some_and(|matcher| texts.iter().any(|text| matcher.is_match(*text)))
    }
}

/// Ce qui cite, avant d'avoir son titre.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Source {
    place: CitationPlace,
    page_id: Option<String>,
    row_id: Option<String>,
}

impl Source {
    fn new(place: CitationPlace, page_id: Option<String>, row_id: Option<String>) -> Self {
        Self { place, page_id, row_id }
    }
}

/// Titre et genre de ce qui cite.
#[derive(Debug, Clone, Default)]
struct Detail {
    title: String,
    page_kind: Option<PageKind>,
    journal: bool,
}

/// Une page présente : ce qu'une citation de sa ligne, de sa version ou de son état Yjs en dit.
#[derive(Debug, Clone)]
struct PageInfo {
    title: String,
    kind: PageKind,
    journal: bool,
}

impl PageInfo {
    fn detail(&self) -> Detail {
        Detail {
            title: self.title.clone(),
            page_kind: Some(self.kind.clone()),
            journal: self.journal,
        }
    }
}

#[derive(Default)]
struct Found {
    /// Index du fichier → sources qui le citent, sans doublon, dans l'ordre de leur découverte.
    by_file: HashMap<usize, Vec<(Source, Detail)>>,
    seen: HashSet<(usize, Source)>,
    /// Noms trouvés, par index du fichier.
    names: HashMap<usize, String>,
    unread: u32,
    unreadable: Vec<Unreadable>,
}

impl Found {
    /// Une source abîmée : nommée, comptée comme non lue, une fois.
    fn unreadable(&mut self, place: CitationPlace, page_id: &str, title: &str, error: &CoreError) {
        if !self.unreadable.iter().any(|u| u.place == place && u.page_id == page_id) {
            self.unreadable.push(Unreadable {
                place,
                page_id: page_id.to_owned(),
                title: title.to_owned(),
                reason: error.to_string(),
            });
        }
    }

    /// Relève les fichiers que citent les textes d'une source ; pour ceux qui n'ont pas encore de
    /// nom, le cherche dans le JSON de ces textes.
    fn scan(&mut self, finder: &Finder, source: &Source, detail: impl FnOnce() -> Detail, texts: &[&[u8]]) {
        let files = finder.find(texts);
        if files.is_empty() {
            return;
        }
        let mut unnamed: HashMap<&str, usize> = files
            .iter()
            .filter(|index| !self.names.contains_key(*index))
            .map(|&index| (finder.ids[index].as_str(), index))
            .collect();
        for text in texts {
            if unnamed.is_empty() {
                break;
            }
            if let Ok(value) = serde_json::from_slice::<Value>(text) {
                collect_names(&value, &mut unnamed, &mut self.names);
            }
        }
        let detail = detail();
        for index in files {
            if self.seen.insert((index, source.clone())) {
                self.by_file
                    .entry(index)
                    .or_default()
                    .push((source.clone(), detail.clone()));
            }
        }
    }
}

/// Noms donnés aux fichiers de `wanted` par l'objet qui les cite : `name` (bloc fichier, cellule
/// « Fichiers et médias », élément d'un portfolio, décor), à défaut `alt` (image). Un texte qui
/// est lui-même du JSON (contenu d'une page à la corbeille) est lu à son tour.
fn collect_names(value: &Value, wanted: &mut HashMap<&str, usize>, names: &mut HashMap<usize, String>) {
    if wanted.is_empty() {
        return;
    }
    match value {
        Value::Object(map) => {
            for field in map.values() {
                let Value::String(text) = field else { continue };
                let Some(&index) = wanted.get(text.as_str()) else {
                    continue;
                };
                let name = ["name", "fileName", "alt"].iter().find_map(|key| {
                    map.get(*key)
                        .and_then(Value::as_str)
                        .map(str::trim)
                        .filter(|name| !name.is_empty() && name != text)
                });
                if let Some(name) = name {
                    names.insert(index, name.to_owned());
                    wanted.remove(text.as_str());
                }
            }
            for field in map.values() {
                collect_names(field, wanted, names);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_names(item, wanted, names);
            }
        }
        Value::String(text)
            if (text.starts_with('{') || text.starts_with('[')) && wanted.keys().any(|id| text.contains(id)) =>
        {
            if let Ok(inner) = serde_json::from_str::<Value>(text) {
                collect_names(&inner, wanted, names);
            }
        }
        _ => {}
    }
}

/// Statut d'un fichier : citée, gardée, puis, si rien ne le cite, inconnue (une source n'a pas
/// été lue), récente (écrit après `settled`, ou sans date : son âge n'est pas connu) ou orpheline.
fn status_of(
    cited: u32,
    kept: u32,
    unread: bool,
    modified: Option<DateTime<Utc>>,
    settled: DateTime<Utc>,
) -> AttachmentStatus {
    if cited > 0 {
        AttachmentStatus::Cited
    } else if kept > 0 {
        AttachmentStatus::Kept
    } else if unread {
        AttachmentStatus::Unknown
    } else if modified.is_none_or(|at| at > settled) {
        AttachmentStatus::Recent
    } else {
        AttachmentStatus::Orphan
    }
}

/// L'erreur dit que la source elle-même est abîmée (contenu, morceau de version, chiffré
/// illisible) : elle est nommée et comptée comme non lue. Toute autre erreur (base, disque) ne
/// dit rien de la source et fait échouer l'inventaire.
fn is_damage(error: &CoreError) -> bool {
    matches!(
        error,
        CoreError::VersionCorrupt(_) | CoreError::JournalCorrupt | CoreError::CorruptContent(_) | CoreError::Serde(_)
    )
}

/// Entrées scellées ouvertes d'une branche à la corbeille : titre de la première, texte de chacune.
type Opened = (String, Vec<String>);

/// Fichier du dossier des pièces jointes.
struct File {
    id: String,
    size: u64,
    modified: Option<DateTime<Utc>>,
}

/// Nom d'une pièce jointe tel que l'écrivent Inkoi et ses importeurs (`new_attachment_id`,
/// `stable_attachment_id`, `newAttachmentId` de l'interface) : un UUID, puis éventuellement un
/// point et une extension de 1 à 8 lettres ou chiffres ASCII. Rien d'autre n'est une pièce jointe :
/// ni `Thumbs.db`, ni `desktop.ini`, ni un fichier nommé `png`, qu'un mot du texte citerait.
pub fn is_saved_attachment_name(name: &str) -> bool {
    let (stem, extension) = name.split_once('.').unwrap_or((name, ""));
    stem.len() == 36
        && uuid::Uuid::try_parse(stem).is_ok_and(|id| id.hyphenated().to_string() == stem.to_ascii_lowercase())
        && (name.len() == 36
            || (1..=8).contains(&extension.len()) && extension.bytes().all(|b| b.is_ascii_alphanumeric()))
        && is_attachment_id(name)
}

/// Fichiers du dossier des pièces jointes, et le nombre de ceux qui n'en sont pas (fichier du
/// système, copie partielle, nom d'une autre forme). Un dossier ou un lien n'est pas compté.
fn list_files(dir: &Path) -> Result<(Vec<File>, u32)> {
    let mut files = Vec::new();
    let mut foreign = 0;
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        // Aucune pièce jointe encore : le dossier n'est créé qu'à la première.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok((files, 0)),
        Err(error) => return Err(CoreError::AttachmentFolder(error)),
    };
    for entry in entries {
        let entry = entry.map_err(CoreError::AttachmentFolder)?;
        let id = entry.file_name().to_string_lossy().into_owned();
        // `file_type` ne suit pas les liens.
        let Ok(kind) = entry.file_type() else { continue };
        if !kind.is_file() {
            continue;
        }
        if !is_saved_attachment_name(&id) {
            foreign += 1;
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        files.push(File {
            id,
            size: meta.len(),
            modified: meta.modified().ok().map(DateTime::<Utc>::from),
        });
    }
    Ok((files, foreign))
}

impl SqliteStore {
    /// Les pièces jointes du dossier `dir`, avec ce qui cite chacune (M2.2). Toutes les sources
    /// sont lues dans une même transaction de lecture : une page enregistrée pendant le calcul
    /// n'y est pas, ni à moitié. Le dossier est lu juste avant. Ce que rien d'enregistré ne cite
    /// n'est dit orphelin qu'après [`ORPHAN_AFTER_DAYS`] jours (`docs/ARCHITECTURE.md` dit ce qui
    /// n'est pas lu).
    pub fn attachment_inventory(&self, dir: &Path) -> Result<AttachmentInventory> {
        self.attachment_inventory_at(dir, Utc::now())
    }

    /// [`SqliteStore::attachment_inventory`] à la date `now` (essais, mesures).
    pub fn attachment_inventory_at(&self, dir: &Path, now: DateTime<Utc>) -> Result<AttachmentInventory> {
        let (files, foreign) = list_files(dir)?;
        let finder = Finder::new(files.iter().map(|file| file.id.clone()).collect())?;
        let mut found = Found::default();
        let mut aside = HashMap::new();
        if !files.is_empty() {
            let tx = self.conn.unchecked_transaction()?;
            self.scan_all(&finder, &mut found)?;
            aside = self.attachments_aside_map()?;
            drop(tx);
        }
        let unread = found.unread > 0 || !found.unreadable.is_empty();
        let settled = now - chrono::Duration::days(ORPHAN_AFTER_DAYS);
        let mut inventory: Vec<AttachmentUse> = files
            .into_iter()
            .enumerate()
            .map(|(index, file)| {
                let mut citations: Vec<Citation> = found
                    .by_file
                    .remove(&index)
                    .unwrap_or_default()
                    .into_iter()
                    .map(|(source, detail)| Citation {
                        place: source.place,
                        page_id: source.page_id,
                        row_id: source.row_id,
                        title: detail.title,
                        page_kind: detail.page_kind,
                        journal: detail.journal,
                    })
                    .collect();
                // Celles qui comptent d'abord, chacune dans l'ordre de sa découverte.
                citations.sort_by_key(|citation| !citation.place.is_live());
                let cited = citations.iter().filter(|c| c.place.is_live()).count() as u32;
                let kept = citations.len() as u32 - cited;
                let status = status_of(cited, kept, unread, file.modified, settled);
                AttachmentUse {
                    name: found.names.remove(&index),
                    aside: aside.remove(&file.id),
                    id: file.id,
                    size: file.size,
                    modified: file.modified,
                    status,
                    cited,
                    kept,
                    citations,
                }
            })
            .collect();
        inventory.sort_by(|a, b| b.modified.cmp(&a.modified).then_with(|| a.id.cmp(&b.id)));
        Ok(AttachmentInventory {
            files: inventory,
            unread: found.unread,
            unreadable: found.unreadable,
            foreign,
            orphan_after_days: ORPHAN_AFTER_DAYS as u32,
            aside_days: ASIDE_DAYS as u32,
        })
    }

    fn scan_all(&self, finder: &Finder, found: &mut Found) -> Result<()> {
        let pages = self.scan_pages(finder, found)?;
        let detached = self.scan_yjs(finder, found, &pages)?;
        self.scan_rows(finder, found, &pages)?;
        self.scan_notebooks(finder, found, &pages)?;
        self.scan_whiteboards(finder, found, &pages)?;
        self.scan_settings(finder, found)?;
        self.scan_spaces(finder, found)?;
        let latest = self.scan_versions(finder, found, &pages)?;
        self.scan_trash(finder, found)?;
        self.scan_quarantine(finder, found, &pages)?;
        self.scan_detached(finder, found, detached, &latest)?;
        Ok(())
    }

    /// Pages et leurs métadonnées ; rend ce qu'il faut savoir d'elles pour les autres sources.
    fn scan_pages(&self, finder: &Finder, found: &mut Found) -> Result<HashMap<String, PageInfo>> {
        let mut pages = HashMap::new();
        let mut stmt = self.conn.prepare(
            "SELECT p.id, p.title, p.kind, p.icon, p.cover, p.content, p.content_schema,
                    m.tags, m.appearance, m.description
             FROM pages p LEFT JOIN page_meta m ON m.page_id = p.id",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let mut title: String = row.get(1)?;
            let kind = PageKind::parse(&row.get::<_, String>(2)?);
            let content: String = row.get(5)?;
            let schema: u16 = row.get(6)?;
            let mut texts: Vec<String> = Vec::new();
            let mut journal = false;
            if crate::journal::is_sealed_raw(&content) {
                match self.open_sealed(schema, &content) {
                    Ok(Some(plain)) => {
                        journal = true;
                        // Un titre en clair sur une entrée scellée n'est qu'une marque ajoutée
                        // après le vrai titre (copie en conflit).
                        title = format!("{}{title}", plain.title);
                        texts.push(serde_json::to_string(&plain)?);
                    }
                    Ok(None) => found.unread += 1,
                    Err(error) if is_damage(&error) => found.unreadable(CitationPlace::Page, &id, &title, &error),
                    Err(error) => return Err(error),
                }
            } else {
                texts.push(content);
            }
            for column in [3, 4, 7, 8, 9] {
                texts.extend(row.get::<_, Option<String>>(column)?);
            }
            let info = PageInfo { title, kind, journal };
            let source = Source::new(CitationPlace::Page, Some(id.clone()), None);
            let refs: Vec<&[u8]> = texts.iter().map(String::as_bytes).collect();
            found.scan(finder, &source, || info.detail(), &refs);
            pages.insert(id, info);
        }
        Ok(pages)
    }

    /// Contenu scellé d'une entrée du journal, ouvert en mémoire si sa clé l'est.
    fn open_sealed(&self, schema: u16, raw: &str) -> Result<Option<crate::journal::Plain>> {
        let value: Value = serde_json::from_str(raw)?;
        self.journal_open_plain(schema, &value)
    }

    /// États Yjs, tous : documents (`<page>`) et carnets (`<carnet>` et `<carnet>#<page du
    /// carnet>`). Celui d'une page présente cite pour elle. Les autres restent en base pour de
    /// bonnes raisons, et peuvent être la seule citation d'un fichier : journal reçu d'un autre
    /// appareil avant sa page (`apply_remote_doc`, gardé « pour plus tard ») ; page à la
    /// corbeille modifiée ailleurs, dont la modification va dans l'état et non dans le JSON de la
    /// corbeille, et que la restauration rend telle quelle. Ceux qui citent un fichier sont rendus
    /// pour [`SqliteStore::scan_detached`], qui les range une fois la corbeille connue.
    fn scan_yjs(
        &self,
        finder: &Finder,
        found: &mut Found,
        pages: &HashMap<String, PageInfo>,
    ) -> Result<Vec<(String, Vec<u8>)>> {
        let mut detached = Vec::new();
        for sql in [
            "SELECT page_id, state FROM doc_states",
            "SELECT page_id, data FROM doc_pending",
        ] {
            let mut stmt = self.conn.prepare(sql)?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                let key: String = row.get(0)?;
                let id = crate::ydoc::route_state(&key).owner.to_owned();
                let data: Vec<u8> = row.get(1)?;
                match pages.get(&id) {
                    Some(info) => {
                        let source = Source::new(CitationPlace::Page, Some(id.clone()), None);
                        found.scan(finder, &source, || info.detail(), &[&data]);
                    }
                    None if finder.any(&[&data]) => detached.push((id, data)),
                    None => {}
                }
            }
        }
        Ok(detached)
    }

    /// États Yjs sans page présente qui citent un fichier : celui d'une page à la corbeille cite
    /// pour la corbeille (sa branche) ; les autres sont « détachés ». Les deux gardent le fichier.
    fn scan_detached(
        &self,
        finder: &Finder,
        found: &mut Found,
        detached: Vec<(String, Vec<u8>)>,
        latest: &HashMap<String, Detail>,
    ) -> Result<()> {
        if detached.is_empty() {
            return Ok(());
        }
        // Page → branche de la corbeille qui la contient (racine, titre, genre).
        #[derive(serde::Deserialize)]
        struct Branch {
            pages: Vec<Id>,
        }
        #[derive(serde::Deserialize)]
        struct Id {
            id: String,
        }
        let mut trashed: HashMap<String, (String, Detail)> = HashMap::new();
        let mut stmt = self.conn.prepare("SELECT page_id, title, kind, payload FROM trash")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let root: String = row.get(0)?;
            let detail = Detail {
                title: row.get(1)?,
                page_kind: Some(PageKind::parse(&row.get::<_, String>(2)?)),
                journal: false,
            };
            let payload: String = row.get(3)?;
            let ids = serde_json::from_str::<Branch>(&payload)
                .map(|b| b.pages)
                .unwrap_or_default();
            trashed.insert(root.clone(), (root.clone(), detail.clone()));
            for page in ids {
                trashed.insert(page.id, (root.clone(), detail.clone()));
            }
        }
        for (page_id, data) in detached {
            let (source, detail) = match trashed.get(&page_id) {
                Some((root, detail)) => (
                    Source::new(CitationPlace::Trash, Some(root.clone()), None),
                    detail.clone(),
                ),
                None => (
                    Source::new(CitationPlace::Detached, Some(page_id.clone()), None),
                    latest.get(&page_id).cloned().unwrap_or_default(),
                ),
            };
            found.scan(finder, &source, || detail, &[&data]);
        }
        Ok(())
    }

    /// Lignes des bases rangées à part (#97) : données et contenu riche.
    fn scan_rows(&self, finder: &Finder, found: &mut Found, pages: &HashMap<String, PageInfo>) -> Result<()> {
        let mut stmt = self.conn.prepare("SELECT page_id, data, content FROM db_rows")?;
        let mut titles = self
            .conn
            .prepare("SELECT title FROM row_titles WHERE page_id = ?1 AND row_id = ?2")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let data: String = row.get(1)?;
            let content: Option<String> = row.get(2)?;
            let mut texts: Vec<&[u8]> = vec![data.as_bytes()];
            texts.extend(content.as_deref().map(str::as_bytes));
            // L'identifiant et le titre de la ligne ne sont lus que pour une ligne qui cite.
            if !finder.any(&texts) {
                continue;
            }
            let page_id: String = row.get(0)?;
            let row_id = serde_json::from_str::<Value>(&data)
                .ok()
                .and_then(|value| value["id"].as_str().map(str::to_owned));
            let title: String = match &row_id {
                Some(row_id) => titles
                    .query_row(rusqlite::params![page_id, row_id], |r| r.get(0))
                    .optional()?
                    .unwrap_or_default(),
                None => String::new(),
            };
            let kind = pages.get(&page_id).map(|base| base.kind.clone());
            let source = Source::new(CitationPlace::Row, Some(page_id), row_id);
            found.scan(
                finder,
                &source,
                || Detail {
                    title,
                    page_kind: kind,
                    journal: false,
                },
                &texts,
            );
        }
        Ok(())
    }

    /// Pages des carnets rangées à part (#2) : images, fond PDF, décors.
    fn scan_notebooks(&self, finder: &Finder, found: &mut Found, pages: &HashMap<String, PageInfo>) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT notebook_id, meta, strokes FROM notebook_pages")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let notebook: String = row.get(0)?;
            let meta: String = row.get(1)?;
            let strokes: String = row.get(2)?;
            let detail = pages.get(&notebook).map(PageInfo::detail).unwrap_or_default();
            let source = Source::new(CitationPlace::Page, Some(notebook), None);
            found.scan(finder, &source, || detail, &[meta.as_bytes(), strokes.as_bytes()]);
        }
        Ok(())
    }

    /// Régions des tableaux blancs (ADR 0023) : leurs images.
    fn scan_whiteboards(&self, finder: &Finder, found: &mut Found, pages: &HashMap<String, PageInfo>) -> Result<()> {
        let mut stmt = self.conn.prepare("SELECT board_id, items FROM whiteboard_regions")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let board: String = row.get(0)?;
            let items: String = row.get(1)?;
            let detail = pages.get(&board).map(PageInfo::detail).unwrap_or_default();
            let source = Source::new(CitationPlace::Page, Some(board), None);
            found.scan(finder, &source, || detail, &[items.as_bytes()]);
        }
        Ok(())
    }

    /// Réglages de l'application (bibliothèque des décors…). La clé tient lieu de titre.
    fn scan_settings(&self, finder: &Finder, found: &mut Found) -> Result<()> {
        let mut stmt = self.conn.prepare("SELECT key, value FROM settings")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let key: String = row.get(0)?;
            let value: String = row.get(1)?;
            // Bibliothèque des décors (#665) : seule sa vue (`decor.library`) cite. Le registre
            // garde aussi les images retirées et les doubles écartés, qui doivent pouvoir devenir
            // orphelins. Tant que la bibliothèque d'un autre appareil ne se lit pas (non
            // téléchargée, copie en cours), ce qu'elle cite n'est pas connu : rien n'est dit
            // orphelin, rien n'est retiré.
            if key == crate::decor_library::STATE_KEY {
                continue;
            }
            if key == crate::decor_library::MARK_KEY {
                let mark: crate::decor_library::LibraryMark = serde_json::from_str(&value).unwrap_or_default();
                if !mark.unread.is_empty() {
                    found.unreadable.push(Unreadable {
                        place: CitationPlace::Settings,
                        page_id: String::new(),
                        title: crate::decor_library::LIBRARY_KEY.to_owned(),
                        reason: format!(
                            "bibliothèque des décors de {} appareil(s) pas encore lue",
                            mark.unread.len()
                        ),
                    });
                }
                continue;
            }
            // Copie d'ici écartée comme double, alors que la pièce jointe retenue n'est pas encore
            // arrivée : seule image utilisable en attendant, citée par la bibliothèque. Une fois
            // la retenue présente dans le dossier, la copie redevient un double, orphelin.
            if key == crate::decor_library::STANDINS_KEY {
                let standins: crate::decor_library::Standins = serde_json::from_str(&value).unwrap_or_default();
                let present: HashSet<&str> = finder.ids.iter().map(String::as_str).collect();
                let waiting: Vec<&[u8]> = standins
                    .iter()
                    .filter(|(kept, _)| !present.contains(kept.as_str()))
                    .flat_map(|(_, copies)| copies.iter().map(|copy| copy.as_bytes()))
                    .collect();
                let source = Source::new(
                    CitationPlace::Settings,
                    None,
                    Some(crate::decor_library::LIBRARY_KEY.to_owned()),
                );
                let detail = || Detail {
                    title: crate::decor_library::LIBRARY_KEY.to_owned(),
                    ..Detail::default()
                };
                found.scan(finder, &source, detail, &waiting);
                continue;
            }
            // Le brouillon de la note rapide cite pour lui-même (`QUICK_NOTE_DRAFT_KEY`).
            let place = if key == QUICK_NOTE_DRAFT_KEY {
                CitationPlace::Draft
            } else {
                CitationPlace::Settings
            };
            let source = Source::new(place, None, Some(key.clone()));
            let detail = || Detail {
                title: key,
                ..Detail::default()
            };
            found.scan(finder, &source, detail, &[value.as_bytes()]);
        }
        Ok(())
    }

    fn scan_spaces(&self, finder: &Finder, found: &mut Found) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, icon FROM spaces WHERE icon IS NOT NULL")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let icon: String = row.get(2)?;
            let source = Source::new(CitationPlace::Space, Some(id), None);
            let detail = || Detail {
                title: name,
                ..Detail::default()
            };
            found.scan(finder, &source, detail, &[icon.as_bytes()]);
        }
        Ok(())
    }

    /// Versions des pages : en-têtes, puis chaque morceau une seule fois (un morceau sert à
    /// plusieurs versions de la même page). Une version d'une entrée scellée est rangée entière,
    /// scellée : ouverte si sa clé l'est, comptée comme non lue sinon.
    fn scan_versions(
        &self,
        finder: &Finder,
        found: &mut Found,
        pages: &HashMap<String, PageInfo>,
    ) -> Result<HashMap<String, Detail>> {
        // Titre d'une page qui n'est plus là : celui de sa dernière version.
        let mut latest: HashMap<String, Detail> = HashMap::new();
        let mut headers: Vec<(String, String, Option<String>)> = Vec::new();
        let mut sealed: Vec<(String, String)> = Vec::new();
        {
            let mut stmt = self.conn.prepare(
                "SELECT id, page_id, title, kind, icon, meta, sealed FROM page_versions ORDER BY created_at",
            )?;
            let mut rows = stmt.query([])?;
            while let Some(row) = rows.next()? {
                if row.get::<_, bool>(6)? {
                    sealed.push((row.get(0)?, row.get(1)?));
                    continue;
                }
                let page_id: String = row.get(1)?;
                let detail = Detail {
                    title: row.get(2)?,
                    page_kind: Some(PageKind::parse(&row.get::<_, String>(3)?)),
                    journal: false,
                };
                latest.insert(page_id.clone(), detail);
                headers.push((page_id, row.get(5)?, row.get(4)?));
            }
        }
        let detail_of = |page_id: &str| match pages.get(page_id) {
            Some(page) => page.detail(),
            None => latest.get(page_id).cloned().unwrap_or_default(),
        };
        for (page_id, meta, icon) in &headers {
            let mut texts: Vec<&[u8]> = vec![meta.as_bytes()];
            texts.extend(icon.as_deref().map(str::as_bytes));
            let source = Source::new(CitationPlace::Version, Some(page_id.clone()), None);
            found.scan(finder, &source, || detail_of(page_id), &texts);
        }
        let mut stmt = self.conn.prepare("SELECT page_id, data FROM version_chunks")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let page_id: String = row.get(0)?;
            let data: Vec<u8> = row.get(1)?;
            // Un morceau illisible : la version est nommée et comptée comme non lue.
            let text = match crate::versions::unpack(&data) {
                Ok(text) => text,
                Err(error) => {
                    found.unreadable(CitationPlace::Version, &page_id, &detail_of(&page_id).title, &error);
                    continue;
                }
            };
            // Le contenu scellé d'une version d'une entrée : lu plus bas, par la version.
            if crate::journal::is_sealed_raw(&text) {
                continue;
            }
            let source = Source::new(CitationPlace::Version, Some(page_id.clone()), None);
            found.scan(finder, &source, || detail_of(&page_id), &[text.as_bytes()]);
        }
        for (id, page_id) in sealed {
            match self.get_version(&id) {
                Ok(version) => {
                    let page = version.page;
                    let text = serde_json::to_string(&page)?;
                    let source = Source::new(CitationPlace::Version, Some(page.id.clone()), None);
                    let detail = || Detail {
                        title: page.title.clone(),
                        page_kind: Some(page.kind.clone()),
                        journal: true,
                    };
                    found.scan(finder, &source, detail, &[text.as_bytes()]);
                }
                Err(CoreError::JournalLocked(_)) => found.unread += 1,
                Err(error) if is_damage(&error) => found.unreadable(CitationPlace::Version, &page_id, "", &error),
                // Une erreur de la base ou du disque ne dit rien de la version : elle remonte.
                Err(error) => return Err(error),
            }
        }
        Ok(latest)
    }

    /// Corbeille : chaque branche d'un bloc, colonnes brutes comprises (lignes des bases et pages
    /// des carnets dedans). Une entrée scellée du journal y reste scellée : ouverte si sa clé
    /// l'est, comptée comme non lue sinon.
    fn scan_trash(&self, finder: &Finder, found: &mut Found) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, title, kind, icon, payload FROM trash")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let page_id: String = row.get(0)?;
            let mut title: String = row.get(1)?;
            let kind = PageKind::parse(&row.get::<_, String>(2)?);
            let icon: Option<String> = row.get(3)?;
            let payload: String = row.get(4)?;
            let mut texts = vec![payload];
            texts.extend(icon);
            let mut journal = false;
            if texts[0].contains(crate::journal::SEALED_FIELD) {
                let (opened, closed) = match self.open_trashed(&texts[0]) {
                    Ok(done) => done,
                    // Indéchiffrable : la branche est nommée et comptée comme non lue ; son texte
                    // en clair est lu quand même.
                    Err(error) if is_damage(&error) => {
                        found.unreadable(CitationPlace::Trash, &page_id, &title, &error);
                        (None, 0)
                    }
                    Err(error) => return Err(error),
                };
                if closed > 0 {
                    found.unread += 1;
                }
                if let Some((first_title, plains)) = opened {
                    journal = true;
                    if title.is_empty() {
                        title = first_title;
                    }
                    texts.extend(plains);
                }
            }
            let refs: Vec<&[u8]> = texts.iter().map(String::as_bytes).collect();
            let source = Source::new(CitationPlace::Trash, Some(page_id), None);
            let detail = || Detail {
                title,
                page_kind: Some(kind),
                journal,
            };
            found.scan(finder, &source, detail, &refs);
        }
        Ok(())
    }

    /// Entrées scellées d'une branche à la corbeille : le texte de celles dont la clé est ouverte
    /// (avec le titre de la première), et le nombre des autres.
    fn open_trashed(&self, payload: &str) -> Result<(Option<Opened>, usize)> {
        let value: Value = serde_json::from_str(payload)?;
        let mut opened: Option<Opened> = None;
        let mut closed = 0;
        for page in value["pages"].as_array().into_iter().flatten() {
            let Some(content) = page["content"].as_str() else {
                continue;
            };
            if !crate::journal::is_sealed_raw(content) {
                continue;
            }
            let schema = page["contentSchema"].as_u64().unwrap_or(1) as u16;
            match self.open_sealed(schema, content)? {
                Some(plain) => {
                    let text = serde_json::to_string(&plain)?;
                    match &mut opened {
                        Some((_, texts)) => texts.push(text),
                        None => opened = Some((plain.title, vec![text])),
                    }
                }
                None => closed += 1,
            }
        }
        Ok((opened, closed))
    }

    /// Contenus illisibles mis de côté, jamais effacés par l'application (#80).
    fn scan_quarantine(&self, finder: &Finder, found: &mut Found, pages: &HashMap<String, PageInfo>) -> Result<()> {
        let mut stmt = self.conn.prepare("SELECT page_id, content FROM pages_quarantine")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let page_id: String = row.get(0)?;
            let content: String = row.get(1)?;
            let detail = pages.get(&page_id).map(PageInfo::detail).unwrap_or_default();
            let source = Source::new(CitationPlace::Quarantine, Some(page_id), None);
            found.scan(finder, &source, || detail, &[content.as_bytes()]);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
