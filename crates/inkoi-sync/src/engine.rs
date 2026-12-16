//! Moteur de synchronisation par dossier partagé.
//!
//! Disposition du coffre :
//!
//! ```text
//! notylus-sync.json                   en-tête en clair (paramètres de la clé, sans secret)
//! devices/<appareil>/device.enc         nom de l'appareil, dernière synchronisation
//! devices/<appareil>/pages/<nom>.enc    dernière version de chaque page écrite par cet appareil
//! devices/<appareil>/spaces.enc          espaces de cet appareil et suppressions (E1.5)
//! devices/<appareil>/decor-library.enc   bibliothèque des décors de cet appareil (#665)
//! attachments/<nom>.enc                 pièces jointes (écrites une fois, jamais modifiées)
//! ```
//!
//! Chaque appareil n'écrit que dans son dossier : le client de synchronisation (OneDrive,
//! Google Drive, NAS…) ne voit jamais deux appareils modifier le même fichier, donc ne crée
//! pas de « copie en conflit ». Les versions portent un vecteur de versions ; deux versions
//! parallèles d'une même page se résolvent de façon déterministe (la plus récente gagne, l'autre
//! devient une page « (version en conflit) »), si bien que tous les appareils convergent.
//!
//! Déroulé, pour ne bloquer la base que brièvement (le dossier peut être lent) :
//! 1. lecture des fichiers distants nouveaux ou modifiés, sans verrou ;
//! 2. état local (verrou) : pages modifiées depuis la dernière synchronisation ;
//! 3. plan (fonction pure) ;
//! 4. écriture des fichiers de cet appareil, sans verrou ;
//! 5. application dans la base (verrou, transaction) des pages qui n'ont pas changé entre-temps.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use chrono::{DateTime, Utc};
use inkoi_core::content::schema_merges;
pub use inkoi_core::is_attachment_id;
use inkoi_core::{ydoc, Database, JournalEnvelope, Page, PageMeta, SpaceState, SqliteStore, SyncRow};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::crypto::{Vault, VaultHeader, VAULT_FORMAT};
use crate::error::{Result, SyncError};
use crate::journal::{CompactPolicy, Cursors, Healing, Journal};
use crate::record::{
    content_hash, content_hash_at, content_hash_in, open_attachment, open_json, published_space, record_format,
    seal_attachment, seal_json, DeviceInfo, PageRecord, RECORD_FORMAT,
};
use crate::vv::{compare, merge, Causality, VersionVector};

/// En-tête du coffre. Le nom d'avant le renommage est gardé (#75, ARCHITECTURE.md « Renommage ») :
/// les appareils encore sur une ancienne version ne cherchent que lui.
pub const HEADER_FILE: &str = "notylus-sync.json";
/// Nom écrit par les versions publiées entre le renommage et sa correction : encore lu.
pub const RENAMED_HEADER_FILE: &str = "inkoi-sync.json";
pub(crate) const DEVICES_DIR: &str = "devices";
pub(crate) const PAGES_DIR: &str = "pages";
pub(crate) const ATTACHMENTS_DIR: &str = "attachments";
pub(crate) const DEVICE_FILE: &str = "device.enc";
/// Compteur de versions de cet appareil (réglage local, jamais synchronisé).
pub const COUNTER_KEY: &str = "sync.counter";
/// En deçà de cet âge, un fichier distant est relu à chaque passage.
const RECENT: std::time::Duration = std::time::Duration::from_secs(120);
/// Suffixe du titre des copies créées lors d'un conflit.
/// Enveloppes de la clé du journal intime de chaque appareil (#111).
pub const JOURNAL_KEYS_FILE: &str = "journal-keys.enc";
/// Espaces (E1.5, ADR 0017 §4) : chaque appareil publie les siens, suppressions comprises.
pub const SPACES_FILE: &str = "spaces.enc";
pub const CONFLICT_SUFFIX: &str = " (version en conflit)";

/// En-tête du coffre, ou `None` si le dossier n'en contient pas.
pub fn read_header(root: &Path) -> Result<Option<VaultHeader>> {
    for name in [HEADER_FILE, RENAMED_HEADER_FILE] {
        match std::fs::read(root.join(name)) {
            Ok(data) => {
                return serde_json::from_slice(&data)
                    .map(Some)
                    .map_err(|_| SyncError::NotAVault);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(None)
}

/// Passe le coffre au format courant (#102) : chaque en-tête présent est réécrit avec le format 2
/// et un texte de contrôle que les versions d'avant ne savent pas vérifier. Renvoie vrai si le
/// coffre était à un format plus ancien.
pub fn upgrade_vault(root: &Path, vault: &Vault) -> Result<bool> {
    let mut upgraded = false;
    for name in [HEADER_FILE, RENAMED_HEADER_FILE] {
        let path = root.join(name);
        let data = match std::fs::read(&path) {
            Ok(data) => data,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        let header: VaultHeader = serde_json::from_slice(&data).map_err(|_| SyncError::NotAVault)?;
        if header.format >= VAULT_FORMAT {
            continue;
        }
        let header = vault.upgraded_header(&header)?;
        write_atomic(&path, &serde_json::to_vec_pretty(&header)?)?;
        upgraded = true;
    }
    Ok(upgraded)
}

/// Le dossier contient-il un en-tête de coffre (sous l'un ou l'autre nom) ?
pub fn is_vault(root: &Path) -> bool {
    [HEADER_FILE, RENAMED_HEADER_FILE]
        .iter()
        .any(|name| root.join(name).is_file())
}

/// Crée le coffre dans `root` (créé au besoin) ; refuse d'écraser un coffre existant.
pub fn create_vault(root: &Path, passphrase: &str, light: bool) -> Result<Vault> {
    if read_header(root)?.is_some() {
        return Err(SyncError::VaultExists);
    }
    let (vault, header) = if light {
        Vault::create_light(passphrase)?
    } else {
        Vault::create(passphrase)?
    };
    std::fs::create_dir_all(root)?;
    write_atomic(&root.join(HEADER_FILE), &serde_json::to_vec_pretty(&header)?)?;
    Ok(vault)
}

/// Le coffre contient-il déjà des pages (autre appareil déjà relié) ?
pub fn has_pages(root: &Path) -> bool {
    std::fs::read_dir(root.join(DEVICES_DIR))
        .map(|devices| {
            devices.flatten().any(|d| {
                std::fs::read_dir(d.path().join(PAGES_DIR))
                    .map(|mut files| files.next().is_some())
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

/// Où et sous quelle identité synchroniser.
pub struct SyncOptions<'a> {
    /// Dossier du coffre.
    pub root: &'a Path,
    pub vault: &'a Vault,
    /// Identifiant de cet appareil (32 caractères hexadécimaux).
    pub device: &'a str,
    pub device_name: &'a str,
    /// Dossier local des pièces jointes (absent : elles ne sont pas synchronisées).
    pub attachments: Option<&'a Path>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub page_id: String,
    pub title: String,
    /// Page créée avec la version perdante (absente si elle n'apportait rien de plus).
    pub copy_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    /// Versions de pages envoyées.
    pub sent: usize,
    /// Pages créées ou modifiées par un autre appareil.
    pub received: usize,
    /// Pages supprimées par un autre appareil.
    pub deleted: usize,
    pub conflicts: Vec<Conflict>,
    /// Pages modifiées localement par la synchronisation (à recharger dans l'interface).
    pub changed: Vec<String>,
    pub attachments_sent: usize,
    pub attachments_received: usize,
    /// Pièces jointes mises de côté par un retrait reçu d'un autre appareil (M2.3).
    pub attachments_set_aside: usize,
    /// Copies du coffre de pièces jointes retirées ici qui n'ont pas pu être effacées : nouvel
    /// essai au passage suivant.
    pub attachments_unremoved: usize,
    /// Fichiers illisibles pour l'instant (copie en cours par le client de synchronisation,
    /// fichier abîmé…), relus au passage suivant. Les fichiers non téléchargés n'y sont pas.
    pub unreadable: usize,
    /// Fichiers du coffre que le client de synchronisation n'a pas encore téléchargés ici (#659) :
    /// taille non nulle et rien que des zéros, ou sans données selon le système. Refusés comme les
    /// fichiers illisibles et relus au passage suivant ; rien n'est perdu (`crate::placeholder`).
    /// Ce sont les fichiers que le passage a essayé de lire, pas tous ceux du coffre : un journal
    /// s'arrête devant son premier fichier refusé, et ceux qui le suivent ne sont pas comptés.
    pub not_downloaded: usize,
    /// Pages laissées pour le prochain passage (modifiées pendant la synchronisation).
    pub postponed: usize,
    /// Versions écrites par une version plus récente d'Inkoi, laissées de côté (#94).
    pub newer: usize,
    /// Documents en Yjs (#101) : modifications publiées dans le journal.
    pub docs_sent: usize,
    /// Documents en Yjs : documents qui ont reçu des modifications d'un autre appareil.
    pub docs_received: usize,
    /// Coffre passé du format 1 au format 2 pendant ce passage (#102) : nombre de documents
    /// devenus une mise à jour initiale (`None` : pas de migration).
    pub migrated: Option<usize>,
    /// Espaces créés, renommés ou supprimés par un autre appareil (E1.5) : à relire.
    pub spaces_changed: bool,
    /// Bibliothèque des décors changée par celle d'un autre appareil (#665) : à relire.
    pub decor_library_changed: bool,
    /// Versions nommées publiées par cet appareil (V1.6) : écrites ou réécrites.
    pub versions_sent: usize,
    /// Versions nommées reçues d'un autre appareil (ou renommées là-bas).
    pub versions_received: usize,
    /// Documents dont le journal de cet appareil ne se lit pas d'un bout à l'autre et n'a pas pu
    /// être réparé ici (dossier en lecture seule…) : nouvel essai au passage suivant.
    pub journals_unhealed: usize,
    /// Pages touchées par #635 réparées pendant ce passage (#638) : une seule fois.
    pub docs_repaired: usize,
    /// Pages touchées par #635 laissées telles quelles (#638) : dites une seule fois.
    pub docs_left_aside: usize,
    pub devices: Vec<DeviceInfo>,
    /// Autres appareils présents dans le coffre dont la fiche (`device.enc`) ne se lit pas encore
    /// (non téléchargée, copie en cours, abîmée) : leurs identifiants, triés (#659). Leur nom est
    /// dans la fiche.
    pub unread_devices: Vec<String>,
}

/// Version distante lue, avec l'empreinte de son fichier (pour ne pas le relire).
struct Remote {
    record: PageRecord,
    hash: String,
    path: String,
    stamp: String,
}

/// État local d'une page au moment de la synchronisation.
struct Local {
    vv: VersionVector,
    /// Empreinte de la dernière version échangée (`None` : page jamais synchronisée).
    synced: Option<String>,
    page: Option<Page>,
    /// Ligne de `page_meta` lue (`None` : valeurs par défaut).
    meta: Option<PageMeta>,
    hash: String,
    /// `updated_at` lu, pour détecter une modification pendant la synchronisation.
    updated_at: Option<String>,
    dirty: bool,
    /// Réenregistrée sans changement : seule la date de l'état est à rafraîchir.
    touched: bool,
    /// Document (#101) ou carnet (#109) tenu en Yjs ici : son contenu se fusionne par le journal.
    yjs: bool,
    /// Espace de la page si elle est à la racine (E1.5).
    space: Option<String>,
}

/// Une candidate au titre de version courante d'une page.
struct Candidate<'a> {
    vv: VersionVector,
    page: Option<&'a Page>,
    /// `None` : version sans métadonnées (écrite avant #86) ou page supprimée.
    meta: Option<&'a PageMeta>,
    hash: String,
    /// Version d'un document tenu en Yjs (#101).
    yjs: bool,
    /// Espace publié avec la version (E1.5) ; `None` : version d'avant, ou sous-page.
    space: Option<&'a str>,
}

impl Candidate<'_> {
    /// Ordre total, identique sur tous les appareils : une page existante l'emporte sur une
    /// suppression, puis une version tenue en Yjs (son contenu fusionne, il ne se perd pas), puis
    /// la modification la plus récente, puis l'empreinte.
    fn key(&self) -> (bool, bool, Option<DateTime<Utc>>, &str) {
        (
            self.page.is_some(),
            self.yjs,
            self.page.map(|p| p.updated_at),
            &self.hash,
        )
    }
}

/// Deux corps de page qui ne justifient pas de copie : deux documents tenus en Yjs (ils
/// fusionnent), ou le même contenu (attributs nuls et ordre des marques mis à part quand l'un
/// des deux vient de Yjs, #101). Le schéma d'un document, d'une base ou d'un carnet rangé n'en
/// fait pas partie (ADR 0020 §7, ADR 0022 §4) : il se fusionne au plus grand, et deux versions au
/// même contenu ne donnent pas une copie identique. Celui des autres types compte, comme avant.
fn same_body(a: &Page, a_yjs: bool, b: &Page, b_yjs: bool) -> bool {
    match (a_yjs, b_yjs) {
        (true, true) => a.kind == b.kind,
        (false, false) => {
            let merge = schema_merges(&a.kind, a.schema) && schema_merges(&b.kind, b.schema);
            a.kind == b.kind && a.content == b.content && (merge || a.schema == b.schema)
        }
        _ => a.kind == b.kind && ydoc::normalize(&a.content) == ydoc::normalize(&b.content),
    }
}

#[derive(Default)]
struct PagePlan {
    /// `Some(Some(page))` : écrire la page ; `Some(None)` : la supprimer.
    apply: Option<Option<Page>>,
    /// Métadonnées à écrire avec la page appliquée (absentes : celles d'ici sont gardées).
    meta: Option<PageMeta>,
    row: Option<SyncRow>,
    copies: Vec<(Page, SyncRow)>,
    stamps: Vec<(String, String)>,
    conflict: Option<Conflict>,
    received: bool,
    /// La version appliquée vient d'un document tenu en Yjs : son contenu arrive par le journal.
    yjs: bool,
    /// Espace de la version appliquée (E1.5), pour une page racine.
    space: Option<String>,
}

#[derive(Default)]
struct Plan {
    pages: HashMap<String, PagePlan>,
    writes: Vec<PageRecord>,
    counter: u64,
}

impl SyncReport {
    /// Ajoute un second passage au compte rendu (migration du coffre).
    fn absorb(&mut self, next: SyncReport) {
        self.sent += next.sent;
        self.received += next.received;
        self.deleted += next.deleted;
        self.conflicts.extend(next.conflicts);
        self.changed.extend(next.changed);
        self.changed.sort();
        self.changed.dedup();
        self.attachments_sent += next.attachments_sent;
        self.attachments_received += next.attachments_received;
        self.attachments_set_aside += next.attachments_set_aside;
        self.attachments_unremoved = next.attachments_unremoved;
        self.journals_unhealed = next.journals_unhealed;
        self.unreadable = next.unreadable;
        self.not_downloaded = next.not_downloaded;
        self.postponed = next.postponed;
        self.newer = next.newer;
        self.docs_sent += next.docs_sent;
        self.docs_received += next.docs_received;
        self.docs_repaired += next.docs_repaired;
        self.docs_left_aside += next.docs_left_aside;
        self.spaces_changed |= next.spaces_changed;
        self.decor_library_changed |= next.decor_library_changed;
        self.devices = next.devices;
        self.unread_devices = next.unread_devices;
    }

    /// Compte un fichier du coffre refusé à sa lecture : non téléchargé (#659) ou illisible.
    /// `read` est la lecture déjà faite ; rien n'est relu (`crate::placeholder`).
    pub(crate) fn refused(&mut self, path: &Path, read: &std::io::Result<Vec<u8>>) {
        if crate::placeholder::not_downloaded(path, read) {
            self.not_downloaded += 1;
        } else {
            self.unreadable += 1;
        }
    }
}

/// La lecture dit-elle que le fichier n'existe pas ? Il n'y a alors rien à compter : l'appareil
/// n'a pas déposé ce fichier, ou l'entrée de `devices/` n'est pas un dossier d'appareil (un
/// fichier posé là : « ce n'est pas un dossier »).
pub(crate) fn absent(read: &std::io::Result<Vec<u8>>) -> bool {
    use std::io::ErrorKind::{NotADirectory, NotFound};
    matches!(read, Err(e) if matches!(e.kind(), NotFound | NotADirectory))
}

/// Synchronise la base avec le coffre, dans les deux sens.
///
/// Coffre au format 1 (#102) : après un passage ordinaire (les pages sont alors à jour), chaque
/// document reçoit son état Yjs (mise à jour initiale, la même sur deux appareils au même
/// contenu), l'en-tête passe au format 2, puis un second passage publie ces documents. Un arrêt
/// en cours de route est repris au passage suivant.
pub fn sync(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<SyncReport> {
    sync_inner(store, None, options)
}

/// [`sync`] sur la base de l'application : l'état local est lu par un lecteur du pool, et
/// l'écrivain n'est pris que pour écrire. Lire un gros carnet ou une grosse base ne bloque donc
/// plus les enregistrements de l'interface pendant le passage.
pub fn sync_db(db: &Database, options: &SyncOptions) -> Result<SyncReport> {
    sync_inner(db.writer(), Some(db), options)
}

fn sync_inner(store: &Mutex<SqliteStore>, db: Option<&Database>, options: &SyncOptions) -> Result<SyncReport> {
    let header = read_header(options.root)?.ok_or(SyncError::NotAVault)?;
    if header.format > VAULT_FORMAT {
        return Err(SyncError::UnsupportedVault);
    }
    let mut report = pass(store, db, options)?;
    if header.format < VAULT_FORMAT {
        // Un document à la fois : la base n'est jamais bloquée longtemps pour l'interface.
        let lock = || store.lock().map_err(|_| SyncError::Poisoned);
        let ids = lock()?.unseeded_documents()?;
        let mut seeded = 0;
        for id in ids {
            seeded += usize::from(lock()?.seed_document(&id)?);
        }
        upgrade_vault(options.root, options.vault)?;
        report.absorb(pass(store, db, options)?);
        report.migrated = Some(seeded);
    }
    // Carnets (#109) : ceux qui sont à jour partout reçoivent leurs états Yjs (la même amorce sur
    // chaque appareil), puis un second passage les publie. Un carnet modifié ici depuis le
    // dernier passage attend le suivant : son contenu n'est pas encore celui des autres.
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let notebooks = lock()?.unseeded_synced_notebooks()?;
    let mut seeded = 0;
    for id in notebooks {
        seeded += usize::from(lock()?.seed_notebook_states(&id)?);
    }
    // Diagrammes (#124) : même principe, un état par diagramme.
    // (Liste lue d'abord : le verrou n'est pas tenu pendant la boucle.)
    // Un tableau blanc n'est jamais amorcé ici (ADR 0023 §4, amendement du 9 décembre 2026) : il
    // est tenu en Yjs dès sa création, et celui qui n'a pas d'état attend le journal d'un autre.
    let diagrams = lock()?.unseeded_synced_diagrams()?;
    for id in diagrams {
        seeded += usize::from(lock()?.seed_diagram_state(&id)?);
    }
    if seeded > 0 {
        report.absorb(pass(store, db, options)?);
    }
    Ok(report)
}

fn pass(store: &Mutex<SqliteStore>, db: Option<&Database>, options: &SyncOptions) -> Result<SyncReport> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let mut report = SyncReport::default();

    // 0. Journal des documents tenus en Yjs (#101), clé du journal intime (#111).
    // Premier geste d'un passage, à laisser en tête : il enregistre les curseurs avant que cet
    // appareil n'écrive le moindre fichier dans le coffre. Le cœur s'en sert pour savoir qu'un
    // échange a commencé, et ne plus retirer l'état Yjs d'une page supprimée pour de bon
    // (`SqliteStore::drop_unsynced_orphan_states`).
    pull_docs(store, options, &mut report)?;
    // Pages touchées par #635 (#638) : réparées une fois, après ce que les autres appareils ont
    // publié (leur propre réparation comprise), avant les versions et la publication des
    // documents, qui emportent la réparation dans ce même passage.
    repair_doc_gaps(store, options, &mut report)?;
    sync_journal_keys(store, options, &mut report)?;
    // Espaces avant les pages (E1.5) : l'espace d'une page reçue existe quand elle s'applique.
    report.spaces_changed = sync_spaces(store, options, &mut report)?;
    // Bibliothèque des décors (#665) : avant le réglage des pièces jointes retirées, qui lit ce
    // qui les cite ici, bibliothèque reçue comprise.
    report.decor_library_changed = crate::decor::sync_decor_library(store, options, &mut report)?;

    // Pages en attente depuis un changement de dossier (#662) : celles dont les versions non
    // téléchargées sont arrivées sont réglées avant la lecture des versions distantes.
    crate::adopt::settle_pending(store, options)?;

    // 1. Fichiers distants nouveaux depuis le dernier passage.
    let stamps = lock()?.sync_file_stamps()?;
    let remotes = scan_remote(options, &stamps, &mut report)?;

    // 2. État local.
    let local_state = |store: &SqliteStore| -> Result<_> {
        let counter = store.get_setting(COUNTER_KEY)?.and_then(|v| v.as_u64()).unwrap_or(0);
        let (locals, known) = snapshot(store, &remotes)?;
        Ok((locals, known, counter))
    };
    // Sur un lecteur quand il y en a un ; refait sur l'écrivain en cas d'échec (un contenu
    // illisible se met en quarantaine, ce qu'un lecteur ne peut pas écrire).
    let (locals, known, counter) = match db {
        Some(db) => db.read_or_retry(local_state, |_| true)?,
        None => local_state(&*lock()?)?,
    };

    // 3. Plan.
    let plan = plan(&locals, remotes, &known, options.device, counter);

    // 4. Compteur réservé avant d'écrire : une version publiée ne réutilise jamais un numéro.
    if plan.counter != counter {
        lock()?.set_setting(COUNTER_KEY, &serde_json::json!(plan.counter))?;
    }
    let own = options.root.join(DEVICES_DIR).join(options.device);
    for record in &plan.writes {
        let path = own
            .join(PAGES_DIR)
            .join(format!("{}.enc", options.vault.file_name("page", &record.id)));
        write_atomic(&path, &seal_json(options.vault, "page", record)?)?;
    }
    report.sent = plan.writes.len();
    let written = push_docs(store, options, &mut report)?;
    heal_journals(store, options, &written, &mut report)?;
    // Retraits de pièces jointes (M2.3) : publiés avant l'union, qui laisse les fichiers listés.
    let listed = match options.attachments {
        Some(_) => {
            crate::removals::publish(store, options)?;
            crate::removals::listed(store, options, &mut report)?
        }
        None => HashSet::new(),
    };
    sync_attachments(options, &listed, &mut report)?;
    crate::decor::settle_arrivals(store, options)?;

    // 5. Application.
    lock()?.transaction(|store| apply(store, &locals, &plan, &mut report))?;

    // 6. Versions nommées (V1.6) : après les pages, dont elles ont besoin pour être rangées.
    crate::versions::sync_versions(store, options, &mut report)?;

    // 7. Fichiers listés par un retrait, et copie du coffre des retraits d'ici : réglés sur ce qui
    // les cite ici, pages reçues comprises.
    crate::removals::settle(store, db, options, &listed, &mut report)?;

    write_device_info(options, &mut report)?;
    Ok(report)
}

fn scan_remote(
    options: &SyncOptions,
    stamps: &HashMap<String, String>,
    report: &mut SyncReport,
) -> Result<HashMap<String, Vec<Remote>>> {
    let mut remotes: HashMap<String, Vec<Remote>> = HashMap::new();
    let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) else {
        return Ok(remotes);
    };
    for device in devices.flatten() {
        let Some(device_id) = device
            .file_name()
            .to_str()
            .filter(|n| is_device_id(n))
            .map(str::to_owned)
        else {
            continue;
        };
        // Fiche de l'appareil. Absente : rien à dire (comme avant). Présente mais illisible (non
        // téléchargée, copie en cours, abîmée) : comptée, et l'appareil est montré comme présent
        // mais pas encore lu (#659). La sienne propre est réécrite en fin de passage.
        let path = device.path().join(DEVICE_FILE);
        let read = std::fs::read(&path);
        let info = read
            .as_ref()
            .ok()
            .and_then(|data| open_json::<DeviceInfo>(options.vault, "device", data).ok());
        match info {
            Some(info) if info.id == device_id => report.devices.push(info),
            _ if matches!(&read, Err(e) if e.kind() == std::io::ErrorKind::NotFound) => {}
            _ => {
                // Une erreur de lecture que le système ne rattache pas à un fichier non téléchargé
                // n'était pas comptée : elle ne l'est toujours pas.
                if read.is_ok() || crate::placeholder::not_downloaded(&path, &read) {
                    report.refused(&path, &read);
                }
                if device_id != options.device {
                    report.unread_devices.push(device_id.clone());
                }
            }
        }
        if device_id == options.device {
            continue;
        }
        let Ok(files) = std::fs::read_dir(device.path().join(PAGES_DIR)) else {
            continue;
        };
        for file in files.flatten() {
            let file_name = file.file_name();
            let Some(stem) = file_name
                .to_str()
                .and_then(|n| n.strip_suffix(".enc"))
                .filter(|n| !n.starts_with('.'))
            else {
                continue;
            };
            let path = format!("{DEVICES_DIR}/{device_id}/{PAGES_DIR}/{stem}.enc");
            let meta = file.metadata().ok();
            let stamp = meta.as_ref().map(stamp_of).unwrap_or_default();
            // Les dates des partages réseau sont parfois à la seconde près : un fichier récent
            // est relu même si sa date et sa taille n'ont pas bougé.
            let recent = meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.elapsed().ok())
                .is_none_or(|age| age < RECENT);
            if !recent && stamps.get(&path) == Some(&stamp) {
                continue;
            }
            let read = std::fs::read(file.path());
            let raw = read
                .as_ref()
                .ok()
                .and_then(|data| open_json::<serde_json::Value>(options.vault, "page", data).ok());
            // Version d'un format plus récent (#94) : laissée telle quelle jusqu'à la mise à jour.
            if raw.as_ref().is_some_and(|v| record_format(v) > RECORD_FORMAT) {
                report.newer += 1;
                continue;
            }
            let record = raw.and_then(|v| serde_json::from_value::<PageRecord>(v).ok());
            match record {
                // Le nom et l'auteur doivent correspondre à l'emplacement du fichier.
                Some(record) if record.device == device_id && options.vault.file_name("page", &record.id) == stem => {
                    let hash = content_hash_in(
                        record.page.as_ref(),
                        record.meta.as_ref(),
                        record.yjs,
                        record.space.as_deref(),
                    );
                    remotes.entry(record.id.clone()).or_default().push(Remote {
                        record,
                        hash,
                        path,
                        stamp,
                    });
                }
                // Son empreinte n'est pas retenue : relu au passage suivant.
                _ => report.refused(&file.path(), &read),
            }
        }
    }
    report.unread_devices.sort();
    Ok(remotes)
}

/// Pages locales à examiner : modifiées depuis la dernière synchronisation, ou concernées par
/// une version distante. Renvoie aussi tous les identifiants connus (copies de conflit déjà créées).
fn snapshot(
    store: &SqliteStore,
    remotes: &HashMap<String, Vec<Remote>>,
) -> Result<(HashMap<String, Local>, HashSet<String>)> {
    let summaries = store.list_pages()?;
    let yjs_ids = store.doc_state_ids()?;
    let rows: HashMap<String, SyncRow> = store.sync_rows()?.into_iter().map(|r| (r.page_id.clone(), r)).collect();
    let mut metas: HashMap<String, PageMeta> = store
        .all_page_meta_stored()?
        .into_iter()
        .map(|m| (m.page_id.clone(), m))
        .collect();
    let mut known: HashSet<String> = rows.keys().cloned().collect();
    let mut locals = HashMap::new();
    let vv_of = |row: Option<&SyncRow>| -> VersionVector {
        row.and_then(|r| serde_json::from_str(&r.vv).ok()).unwrap_or_default()
    };

    for summary in &summaries {
        known.insert(summary.id.clone());
        let stamp = summary.updated_at.to_rfc3339();
        let row = rows.get(&summary.id);
        let unchanged = row.is_some_and(|r| !r.deleted && r.updated_at == stamp);
        if unchanged && !remotes.contains_key(&summary.id) {
            continue;
        }
        // Entrée du journal (#111) : envoyée scellée, verrouillée ou non.
        let page = match store.get_page_stored(&summary.id) {
            Ok(page) => page,
            // Contenu illisible, déjà en quarantaine : jamais envoyé. Une version reçue d'un autre
            // appareil peut le remplacer (la page est traitée comme inconnue ici).
            Err(inkoi_core::CoreError::CorruptContent(_)) => continue,
            Err(e) => return Err(e.into()),
        };
        let meta = metas.remove(&summary.id);
        // Un tableau blanc est toujours publié comme tenu en Yjs (ADR 0023 §4, amendement du
        // 9 décembre 2026) : il l'est dès sa création, et celui qui n'a pas d'état ici (archive,
        // base d'avant) attend celui d'un autre appareil. Une version de tableau sans `yjs` ne
        // vient donc jamais d'un appareil à jour.
        let yjs = yjs_ids.contains(&summary.id) || page.kind == inkoi_core::PageKind::Whiteboard;
        let space = published_space(Some(&page), &summary.space_id);
        let hash = content_hash_in(Some(&page), meta.as_ref(), yjs, space.as_deref());
        let dirty = row.is_none_or(|r| r.deleted || r.hash != hash);
        locals.insert(
            summary.id.clone(),
            Local {
                vv: vv_of(row),
                synced: row.map(|r| r.hash.clone()),
                page: Some(page),
                meta,
                hash,
                updated_at: Some(stamp),
                dirty,
                touched: !dirty && !unchanged,
                yjs,
                space,
            },
        );
    }
    let present: HashSet<&str> = summaries.iter().map(|s| s.id.as_str()).collect();
    for row in rows.values().filter(|r| !present.contains(r.page_id.as_str())) {
        // Supprimée ici depuis la dernière synchronisation, ou déjà connue comme supprimée.
        if !row.deleted || remotes.contains_key(&row.page_id) {
            locals.insert(
                row.page_id.clone(),
                Local {
                    vv: vv_of(Some(row)),
                    synced: Some(row.hash.clone()),
                    page: None,
                    meta: None,
                    hash: content_hash(None, None),
                    updated_at: None,
                    dirty: !row.deleted,
                    touched: false,
                    yjs: false,
                    space: None,
                },
            );
        }
    }
    let unknown: Vec<&String> = remotes.keys().filter(|id| !locals.contains_key(*id)).collect();
    for id in unknown {
        locals.insert(
            id.clone(),
            Local {
                vv: VersionVector::new(),
                synced: None,
                page: None,
                meta: None,
                hash: content_hash(None, None),
                updated_at: None,
                dirty: false,
                touched: false,
                yjs: false,
                space: None,
            },
        );
    }
    Ok((locals, known))
}

fn plan(
    locals: &HashMap<String, Local>,
    mut remotes: HashMap<String, Vec<Remote>>,
    known: &HashSet<String>,
    me: &str,
    counter: u64,
) -> Plan {
    let mut plan = Plan {
        counter,
        ..Plan::default()
    };
    let mut ids: Vec<&String> = locals.keys().collect();
    ids.sort();
    for id in ids {
        let local = &locals[id];
        let remotes = remotes.remove(id).unwrap_or_default();
        let page_plan = resolve(id, local, &remotes, known, me, &mut plan);
        plan.pages.insert(id.clone(), page_plan);
    }
    plan
}

fn row(id: &str, vv: &VersionVector, page: Option<&Page>, hash: &str) -> SyncRow {
    SyncRow {
        page_id: id.to_owned(),
        vv: serde_json::to_string(vv).unwrap_or_default(),
        hash: hash.to_owned(),
        updated_at: page.map(|p| p.updated_at.to_rfc3339()).unwrap_or_default(),
        deleted: page.is_none(),
    }
}

/// Métadonnées publiées avec la version locale d'une page (aucune pour une suppression).
fn local_meta(id: &str, local: &Local) -> Option<PageMeta> {
    local.page.as_ref()?;
    Some(local.meta.clone().unwrap_or_else(|| PageMeta {
        page_id: id.to_owned(),
        pinned: false,
        tags: Vec::new(),
        appearance: None,
        description: None,
    }))
}

fn resolve(
    id: &str,
    local: &Local,
    remotes: &[Remote],
    known: &HashSet<String>,
    me: &str,
    plan: &mut Plan,
) -> PagePlan {
    let mut out = PagePlan {
        stamps: remotes.iter().map(|r| (r.path.clone(), r.stamp.clone())).collect(),
        ..PagePlan::default()
    };
    // Versions distantes qui apportent du nouveau.
    let fresh: Vec<&Remote> = remotes
        .iter()
        .filter(|r| {
            matches!(
                compare(&r.record.vv, &local.vv),
                Causality::After | Causality::Concurrent
            )
        })
        .collect();

    let published = local_meta(id, local);
    if fresh.is_empty() {
        if local.dirty {
            plan.counter += 1;
            let mut vv = local.vv.clone();
            vv.insert(me.to_owned(), plan.counter);
            plan.writes.push(PageRecord {
                format: RECORD_FORMAT,
                id: id.to_owned(),
                device: me.to_owned(),
                vv: vv.clone(),
                page: local.page.clone(),
                meta: published.clone(),
                yjs: local.yjs,
                space: local.space.clone(),
            });
            out.row = Some(row(id, &vv, local.page.as_ref(), &local.hash));
        } else if local.touched {
            out.row = Some(row(id, &local.vv, local.page.as_ref(), &local.hash));
        }
        return out;
    }

    // Candidates : la version locale (modifiée ou dernière connue) et les versions distantes.
    let mut candidates = Vec::new();
    if local.dirty {
        let mut vv = local.vv.clone();
        vv.insert(me.to_owned(), plan.counter + 1);
        candidates.push(Candidate {
            vv,
            page: local.page.as_ref(),
            meta: published.as_ref(),
            hash: local.hash.clone(),
            yjs: local.yjs,
            space: local.space.as_deref(),
        });
    } else if let Some(hash) = &local.synced {
        candidates.push(Candidate {
            vv: local.vv.clone(),
            page: local.page.as_ref(),
            meta: published.as_ref(),
            hash: hash.clone(),
            yjs: local.yjs,
            space: local.space.as_deref(),
        });
    }
    candidates.extend(fresh.iter().map(|r| Candidate {
        vv: r.record.vv.clone(),
        page: r.record.page.as_ref(),
        meta: r.record.meta.as_ref(),
        hash: r.hash.clone(),
        yjs: r.record.yjs,
        space: r.record.space.as_deref(),
    }));
    // Têtes : versions qu'aucune autre ne prolonge.
    let mut heads: Vec<&Candidate> = Vec::new();
    for candidate in &candidates {
        let dominated = candidates
            .iter()
            .any(|o| compare(&candidate.vv, &o.vv) == Causality::Before);
        if !dominated && !heads.iter().any(|h| h.vv == candidate.vv) {
            heads.push(candidate);
        }
    }
    let winner = *heads
        .iter()
        .max_by(|a, b| a.key().cmp(&b.key()))
        .expect("au moins une version");
    // La version locale non publiée ne compte pas dans le vecteur fusionné.
    let mut merged = local.vv.clone();
    for head in fresh.iter().map(|r| &r.record.vv) {
        merged = merge(&merged, head);
    }

    // Document tenu en Yjs ici (#101) : son contenu ne vient jamais d'une version, il fusionne
    // par le journal. Une version plus ancienne qui l'emporterait (appareil pas encore à jour)
    // ne donne que ses métadonnées ; son contenu, s'il diffère, devient une copie.
    //
    // Schéma d'un document ou d'une base (ADR 0020 §7) : il ne redescend pas, et se fusionne au
    // plus grand de ceux des têtes du même type. Deux appareils qui résolvent les mêmes têtes
    // gardent ainsi la même page. Pour un document tenu en Yjs, celui d'ici compte aussi : il suit
    // le contenu d'ici, et celui de la version reçue peut le devancer (image ajoutée ailleurs,
    // journal pas encore arrivé) ou rester en arrière (appareil sur une version d'avant, qui garde
    // le sien). Une entrée scellée du journal garde son schéma, scellé avec son contenu, et les
    // autres types le leur.
    //
    // Carnet (ADR 0022 §4) : même règle entre les schémas rangés que cette version connaît (2,
    // et 3 dès qu'une page porte sa taille). Un schéma inconnu d'ici ne se fusionne pas : le
    // carnet peut y changer de forme.
    let merges = |p: &Page| schema_merges(&p.kind, p.schema) && !inkoi_core::journal::is_sealed(&p.content);
    let merged_schema = |own: u16, kind: &inkoi_core::PageKind| {
        heads
            .iter()
            .filter_map(|h| h.page)
            .filter(|p| p.kind == *kind && merges(p))
            .fold(own, |top, p| top.max(p.schema))
    };
    let keep_local = local.yjs && local.page.is_some();
    let kept: Option<Page> = match (winner.page, local.page.as_ref()) {
        (Some(w), Some(l)) if keep_local => Some(Page {
            content: l.content.clone(),
            kind: l.kind.clone(),
            // Le contenu gardé est celui d'ici : pour un type dont le schéma ne se fusionne pas
            // (diagramme, carnet d'un schéma inconnu), son schéma aussi, quel que soit celui de
            // la version retenue.
            schema: if schema_merges(&l.kind, l.schema) {
                merged_schema(l.schema, &l.kind)
            } else {
                l.schema
            },
            ..w.clone()
        }),
        (Some(w), _) if merges(w) => Some(Page {
            schema: merged_schema(w.schema, &w.kind),
            ..w.clone()
        }),
        (page, _) => page.cloned(),
    };
    // Tableau blanc reçu : toujours tenu en Yjs ailleurs (ADR 0023 §4, amendement du 9 décembre
    // 2026). Il l'est dès sa création : « tenu » se lit au type de la page, sans lire les autres
    // versions. Une version sans `yjs` est la copie figée d'un appareil resté sur une version
    // d'avant ; l'appareil qui rejoint, même s'il ne lit qu'elle, attend les journaux au lieu
    // d'amorcer ses propres états depuis cette copie, rivaux de ceux qui voyagent déjà.
    let is_board = |p: Option<&Page>| p.is_some_and(|p| p.kind == inkoi_core::PageKind::Whiteboard);
    let held = !keep_local && is_board(winner.page);
    // La page gardée n'est pas la version retenue telle quelle : contenu d'ici, contenu attendu
    // d'un journal, ou schéma fusionné.
    let kept_differs =
        keep_local || (held && !winner.yjs) || kept.as_ref().map(|p| p.schema) != winner.page.map(|p| p.schema);
    let yjs = winner.yjs || keep_local || held;
    let body = kept.as_ref();
    let differs = |h: &Candidate| match (body, h.page) {
        (Some(b), Some(p)) => !same_body(b, yjs, p, h.yjs),
        _ => false,
    };
    // Page gardée ici qui diffère de la version retenue (contenu d'une version non Yjs, type ou
    // schéma d'un appareil resté en arrière) : empreinte de la fusion, celle de la page qui sera
    // en base. Avec l'empreinte reçue, la page paraîtrait modifiée au passage suivant et les deux
    // appareils se la renverraient sans fin.
    let hash = if kept_differs {
        content_hash_in(kept.as_ref(), winner.meta, yjs, winner.space)
    } else {
        winner.hash.clone()
    };
    // Tableau tenu en Yjs : une version sans `yjs` n'apporte que ses métadonnées, jamais son
    // contenu. Si ce sont déjà celles d'ici (la copie figée qu'un appareil d'avant republie à
    // chaque réception), rien n'est à dire à personne : y répondre par une version de fusion la
    // lui ferait republier, sans fin.
    let board_yjs = yjs && is_board(body);
    let echo = board_yjs && hash == local.hash;

    let conflict = heads.iter().any(|h| h.hash != winner.hash) || (keep_local && !winner.yjs && !echo);
    if conflict {
        // Version de fusion publiée : elle prolonge toutes les têtes, le conflit est clos partout.
        plan.counter += 1;
        merged.insert(me.to_owned(), plan.counter);
        plan.writes.push(PageRecord {
            format: RECORD_FORMAT,
            id: id.to_owned(),
            device: me.to_owned(),
            vv: merged.clone(),
            page: kept.clone(),
            meta: winner.meta.cloned(),
            yjs,
            space: winner.space.map(str::to_owned),
        });
        let mut copy_id = None;
        let mut copied = HashSet::new();
        for loser in heads.iter().filter(|h| differs(h)) {
            let Some(page) = loser.page else { continue };
            // Copie figée d'un tableau tenu en Yjs : son contenu n'est pas une version rivale.
            if board_yjs && !loser.yjs {
                continue;
            }
            if !copied.insert(loser.hash.clone()) {
                continue;
            }
            let copy = conflict_copy(page, &loser.hash);
            copy_id = Some(copy.id.clone());
            if known.contains(&copy.id) {
                continue;
            }
            plan.counter += 1;
            let vv: VersionVector = [(me.to_owned(), plan.counter)].into();
            let hash = content_hash(Some(&copy), None);
            plan.writes.push(PageRecord {
                format: RECORD_FORMAT,
                id: copy.id.clone(),
                device: me.to_owned(),
                vv: vv.clone(),
                page: Some(copy.clone()),
                meta: None,
                yjs: false,
                space: None,
            });
            let copy_row = row(&copy.id, &vv, Some(&copy), &hash);
            out.copies.push((copy, copy_row));
        }
        // Signalé seulement si les versions diffèrent par autre chose que leur schéma.
        let at_merged_schema = |c: &Candidate| match (c.page, kept.as_ref()) {
            (Some(p), Some(k)) if p.kind == k.kind && merges(p) => {
                content_hash_at(c.page, c.meta, c.yjs, c.space, k.schema)
            }
            _ => c.hash.clone(),
        };
        if copy_id.is_some() || heads.iter().any(|h| at_merged_schema(h) != at_merged_schema(winner)) {
            let title = kept
                .as_ref()
                .or(heads.iter().find_map(|h| h.page))
                .map(|p| p.title.clone())
                .unwrap_or_default();
            out.conflict = Some(Conflict {
                page_id: id.to_owned(),
                title,
                copy_id,
            });
        }
    }

    if hash != local.hash {
        out.apply = Some(kept.clone());
        out.meta = kept.as_ref().and(winner.meta).cloned();
        out.received = true;
        out.yjs = yjs;
        out.space = winner.space.map(str::to_owned);
    }
    out.row = Some(row(id, &merged, kept.as_ref(), &hash));
    out
}

/// Copie de la version perdante d'un conflit. Son identifiant est dérivé de la page et de la
/// version : deux appareils qui résolvent le même conflit créent la même copie, pas deux.
fn conflict_copy(page: &Page, hash: &str) -> Page {
    let digest = Sha256::digest(format!("conflit:{}:{hash}", page.id).as_bytes());
    let bytes: [u8; 16] = digest[..16].try_into().expect("16 octets");
    // Entrée scellée du journal (#111) : son titre est dans le scellé ; seule la marque est en
    // clair, ajoutée après le vrai titre à l'affichage.
    let title = if inkoi_core::journal::is_sealed(&page.content) {
        String::new()
    } else if page.title.is_empty() {
        "Sans titre".to_owned()
    } else {
        page.title.clone()
    };
    Page {
        id: uuid::Builder::from_random_bytes(bytes).into_uuid().to_string(),
        title: format!("{title}{CONFLICT_SUFFIX}"),
        position: page.position + 0.001,
        created_at: page.updated_at,
        ..page.clone()
    }
}

fn apply(
    store: &SqliteStore,
    locals: &HashMap<String, Local>,
    plan: &Plan,
    report: &mut SyncReport,
) -> inkoi_core::Result<()> {
    let current: HashMap<String, String> = store
        .list_pages()?
        .into_iter()
        .map(|s| (s.id, s.updated_at.to_rfc3339()))
        .collect();
    let current_meta: HashMap<String, PageMeta> = store
        .all_page_meta_stored()?
        .into_iter()
        .map(|m| (m.page_id.clone(), m))
        .collect();
    let mut upserts: HashMap<&str, &Page> = HashMap::new();
    // Versions de documents tenus en Yjs ailleurs (#101).
    let mut yjs_pages: HashSet<&str> = HashSet::new();
    let mut metas: Vec<&PageMeta> = Vec::new();
    let mut deletions = Vec::new();
    // Espaces des pages racines reçues (E1.5), appliqués une fois les pages en place.
    let mut spaces: Vec<(&str, &str)> = Vec::new();
    for (id, page_plan) in &plan.pages {
        // Modifiée pendant la synchronisation : on n'écrase rien, le prochain passage s'en charge.
        let meta_unchanged = current_meta.get(id) == locals[id].meta.as_ref();
        let unchanged = current.get(id) == locals[id].updated_at.as_ref() && meta_unchanged;
        if page_plan.apply.is_some() && !unchanged {
            report.postponed += 1;
            continue;
        }
        if let Some(meta) = &page_plan.meta {
            metas.push(meta);
        }
        match &page_plan.apply {
            Some(Some(page)) => {
                upserts.insert(id, page);
                if let Some(space) = &page_plan.space {
                    spaces.push((id, space));
                }
                if page_plan.yjs {
                    yjs_pages.insert(id);
                }
                report.received += usize::from(page_plan.received);
            }
            Some(None) if current.contains_key(id) => {
                deletions.push(id.as_str());
                report.deleted += 1;
            }
            _ => {}
        }
        for (copy, _) in &page_plan.copies {
            upserts.insert(&copy.id, copy);
        }
        if let Some(conflict) = &page_plan.conflict {
            report.conflicts.push(conflict.clone());
        }
        for row in page_plan.row.iter().chain(page_plan.copies.iter().map(|(_, r)| r)) {
            if row.page_id == *id && !meta_unchanged {
                // Métadonnées changées pendant le passage : la page sera réexaminée au suivant.
                store.put_sync_row(&SyncRow {
                    updated_at: String::new(),
                    ..row.clone()
                })?;
            } else {
                store.put_sync_row(row)?;
            }
        }
        for (path, stamp) in &page_plan.stamps {
            store.put_sync_file_stamp(path, stamp)?;
        }
    }
    // Les parents avant leurs sous-pages.
    let mut pending = upserts;
    while !pending.is_empty() {
        let mut ready: Vec<&str> = pending
            .iter()
            .filter(|(_, page)| page.parent_id.as_deref().is_none_or(|p| !pending.contains_key(p)))
            .map(|(id, _)| *id)
            .collect();
        if ready.is_empty() {
            ready = pending.keys().copied().collect();
        }
        ready.sort();
        for id in ready {
            if let Some(page) = pending.remove(id) {
                let schema = import_with_doc_state(store, page, yjs_pages.contains(id))?;
                // Le cœur a gardé un schéma plus haut que celui de la version appliquée (il ne
                // redescend pas, ADR 0020 §7) : la page en base n'est pas cette version. Elle est
                // réexaminée au passage suivant, qui publie ce qu'elle est vraiment.
                if schema != page.schema && schema_merges(&page.kind, page.schema) {
                    if let Some(row) = plan.pages.get(id).and_then(|p| p.row.as_ref()) {
                        store.put_sync_row(&SyncRow {
                            updated_at: String::new(),
                            ..row.clone()
                        })?;
                    }
                }
                report.changed.push(id.to_owned());
            }
        }
    }
    for (id, space) in spaces {
        // Espace inconnu ici (pas encore reçu) : la page reste où elle est jusqu'au suivant.
        if store.assign_root_space(id, space)? {
            report.changed.push(id.to_owned());
        }
    }
    for meta in metas {
        // Page reçue puis supprimée ici dans la même transaction : rien à écrire.
        if store.page_exists(&meta.page_id)? {
            store.replace_page_meta(meta)?;
        }
    }
    for id in deletions {
        // Les sous-pages encore présentes (créées ou modifiées ailleurs) remontent d'un niveau.
        report.changed.extend(store.remove_page_keep_children(id)?);
        report.changed.push(id.to_owned());
    }
    report.changed.sort();
    report.changed.dedup();
    Ok(())
}

/// Écrit une page reçue. Le contenu d'un document qui a un état Yjs ici vient de cet état (#101) :
/// celui de la page s'il existe, sinon celui que l'état donne. Un document tenu en Yjs ailleurs,
/// sans état ici, attend son journal (lecture seule jusque-là : l'amorcer dupliquerait son texte).
///
/// Renvoie le schéma que le cœur a écrit (ADR 0020 §7) : au moins celui de la page, plus si la
/// page en base en avait un plus grand ou si son contenu le demande.
fn import_with_doc_state(store: &SqliteStore, page: &Page, yjs: bool) -> inkoi_core::Result<u16> {
    // Entrée scellée du journal (#111) : écrite telle quelle, sans état Yjs.
    if inkoi_core::journal::is_sealed(&page.content) {
        return store.import_page_stored(page);
    }
    // Tableau blanc (ADR 0023 §4) : un état par partie, reçus dans n'importe quel ordre. Chaque
    // partie rangée est celle de son état s'il est ici, sinon celle de cette page, qui l'attend.
    if page.kind == inkoi_core::PageKind::Whiteboard {
        return store.import_whiteboard_received(page);
    }
    match store.doc_awaiting(&page.id)? {
        Some(false) => {
            let content = match store.get_page(&page.id) {
                Ok(current) => Some(current.content),
                Err(_) => store.doc_content(&page.id)?,
            };
            match content {
                Some(content) => store.import_page_stored(&Page {
                    content,
                    ..page.clone()
                }),
                None => store.import_page_stored(page),
            }
        }
        Some(true) => store.import_page_stored(page),
        None => {
            let schema = store.import_page_stored(page)?;
            if yjs
                && matches!(
                    page.kind,
                    inkoi_core::PageKind::Document | inkoi_core::PageKind::Notebook | inkoi_core::PageKind::Diagram
                )
            {
                store.await_doc_state(&page.id)?;
            }
            Ok(schema)
        }
    }
}

/// Journal des documents (#101), avant les versions : les contenus reçus sont en place quand
/// les versions sont comparées.
/// Renvoie le nombre de journaux arrêtés devant un trou (fichier pas encore arrivé).
fn pull_docs(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<usize> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let mut cursors: Cursors = lock()?
        .get_setting(ydoc::CURSORS_KEY)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let journal = Journal::new(options.root, options.vault, options.device);
    let read = journal.read_remote(&mut cursors)?;
    report.unreadable += read.unreadable;
    report.not_downloaded += read.not_downloaded;
    report.newer += read.newer;
    let store = lock()?;
    store.transaction(|store| {
        for doc in &read.docs {
            // Page que l'état touche : le carnet pour l'une de ses pages (#109), le tableau pour
            // l'une de ses régions (ADR 0023 §4), par l'aiguillage commun. Une page qui attendait
            // ce journal (#646) est annoncée même si son contenu ne change pas : son éditeur
            // repasse en écriture.
            let page = ydoc::route_state(&doc.doc_id).owner;
            let waited = store.doc_awaiting(&doc.doc_id)? != Some(false);
            if store.apply_remote_doc(&doc.doc_id, &doc.update)? || waited {
                report.changed.push(page.to_owned());
            }
            report.docs_received += 1;
        }
        store.set_setting(ydoc::CURSORS_KEY, &serde_json::to_value(&cursors)?)
    })?;
    Ok(read.missing)
}

/// Pages touchées par #635 (#638, `inkoi_core::ygaps`) : le cœur les repère une fois, et les
/// comble là où chaque client touché est de cet appareil. Le coffre dit lesquels ne le sont pas :
/// ceux dont le journal d'un autre appareil porte des structures ([`Journal::others_clients`]).
/// Une page dont ces journaux ne se lisent pas jusqu'au bout attend le passage suivant.
///
/// Rien à faire (le cas de chaque passage une fois la réparation faite) : une requête sur une
/// table vide. Un échec de la réparation n'arrête pas le passage : elle est retentée au suivant.
fn repair_doc_gaps(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let pending = lock()?.doc_gaps_pending()?;
    report.docs_left_aside += pending.left_aside;
    if pending.pages.is_empty() {
        return Ok(());
    }
    let journal = Journal::new(options.root, options.vault, options.device);
    let others: HashMap<String, HashSet<u64>> = pending
        .pages
        .into_iter()
        .filter_map(|id| Some((id.clone(), journal.others_clients(&id)?)))
        .collect();
    match lock()?.repair_doc_gaps(&others) {
        Ok(done) => {
            report.docs_repaired += done.repaired.len();
            report.docs_left_aside += done.left_aside;
            report.changed.extend(done.repaired);
        }
        Err(error) => {
            eprintln!("réparation des pages touchées par #635 en échec, retentée au passage suivant : {error}")
        }
    }
    Ok(())
}

/// Lit dans le journal du coffre ce que cet appareil n'en a pas encore reçu, et l'applique à ses
/// documents, sans rien publier ni rien écrire dans le dossier : le premier geste d'un passage,
/// seul. Avant de quitter un dossier pour un autre (M2.5), l'appareil emporte ainsi dans son état
/// ce que les autres y ont écrit et qu'il n'avait pas lu ; il le republiera dans le nouveau
/// dossier si celui-ci ne l'a pas.
pub fn absorb_journals(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<Absorbed> {
    let mut report = SyncReport::default();
    let missing = pull_docs(store, options, &mut report)?;
    Ok(Absorbed {
        changed: report.changed,
        // Un fichier non téléchargé y compte comme avant #659 : ce qu'il porte n'a pas été lu.
        unreadable: report.unreadable + report.not_downloaded,
        not_downloaded: report.not_downloaded,
        stops: JournalStops {
            journal_gaps: missing as u64,
            journal_newer: report.newer as u64,
        },
    })
}

/// Ce qu'a lu [`absorb_journals`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Absorbed {
    /// Pages dont le contenu a changé ici.
    pub changed: Vec<String>,
    /// Fichiers du journal qui ne se lisent pas (abîmés, ou non téléchargés) : ce qu'ils portaient
    /// n'a pas été lu.
    pub unreadable: usize,
    /// Parmi eux, ceux qui ne sont pas téléchargés sur cet appareil (#662) : pour le dire à part.
    pub not_downloaded: usize,
    /// Journaux arrêtés avant leur fin.
    pub stops: JournalStops,
}

/// Journaux arrêtés avant leur fin par [`absorb_journals`] : ce qui les suit n'a pas été lu, et
/// le dossier qui l'a encore n'est pas couvert. Rapporté tel quel à l'interface.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalStops {
    /// Arrêtés devant un trou : un fichier manque (perdu, ou pas encore arrivé).
    pub journal_gaps: u64,
    /// Arrêtés devant un fichier écrit par une version plus récente d'Inkoi.
    pub journal_newer: u64,
}

/// Publie les modifications locales des documents dans le journal de cet appareil.
/// Rend les documents dont le journal vient de recevoir un fichier.
fn push_docs(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<Vec<String>> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let pushes = lock()?.doc_pushes()?;
    let journal = Journal::new(options.root, options.vault, options.device);
    let mut written = Vec::with_capacity(pushes.len());
    for push in pushes {
        // Document au schéma 2 (ADR 0020 §7) : format 2, devant lequel une version d'avant s'arrête.
        journal.append(&push.page_id, &push.update, push.format)?;
        lock()?.doc_published(&push)?;
        journal.compact(&push.page_id, CompactPolicy::default(), push.format)?;
        report.docs_sent += 1;
        written.push(push.page_id);
    }
    Ok(written)
}

/// Réglage local (jamais synchronisé) : le dossier du coffre où les journaux de cet appareil ont
/// été passés en revue la dernière fois, quand, et pour chaque document l'empreinte de la liste
/// des fichiers de son journal quand il se lisait d'un bout à l'autre ([`heal_journals`]). Écrit
/// au plus une fois par revue complète.
const JOURNAL_CHECKS_KEY: &str = "sync.journalChecks";

/// Réglage local : documents dont la réparation du journal a échoué (dossier en lecture seule,
/// erreur de la base), retentée à chaque passage. Écrit seulement quand la liste change.
const JOURNAL_PENDING_KEY: &str = "sync.journalPending";

/// Intervalle entre deux revues complètes des journaux de cet appareil dans un même dossier.
const JOURNAL_REVIEW_EVERY_SECS: i64 = 60 * 60;

#[derive(Default, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JournalChecks {
    /// Dossier du coffre : dans un autre (déplacé, copié), tout est revu au premier passage.
    root: String,
    /// Date de la dernière revue complète (secondes depuis 1970).
    #[serde(default)]
    reviewed_at: i64,
    docs: HashMap<String, String>,
}

#[derive(Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct JournalPending {
    root: String,
    docs: Vec<String>,
}

/// Répare le journal de cet appareil pour un document quand il ne se lit plus d'un bout à
/// l'autre (fichier abîmé ou perdu par l'outil de synchronisation, journal recopié tel quel par
/// « Déplacer », base restaurée d'une sauvegarde) : un instantané de l'état local réuni à ce qui se
/// lit encore du journal, au numéro suivant, comme en changeant de dossier
/// ([`crate::adopt::heal_own_journals`]). Rien n'est remplacé.
///
/// Ce qui est relu, pour ne parcourir aucun journal à un passage ordinaire (docs/PERFORMANCE.md) :
/// - à chaque passage, les journaux où l'appareil vient d'écrire (`written`) et ceux dont la
///   réparation a échoué au passage d'avant ;
/// - au premier passage dans un dossier, puis au plus une fois par heure, tous ceux dont la liste
///   des fichiers (noms, tailles, dates) a changé depuis la revue d'avant : un fichier abîmé ou
///   perdu ailleurs que là où l'appareil écrit est réparé à la revue suivante.
///
/// Un échec (dossier en lecture seule, erreur de la base) n'arrête pas le passage : il est compté
/// (`journals_unhealed`) et la réparation est retentée au passage suivant.
fn heal_journals(
    store: &Mutex<SqliteStore>,
    options: &SyncOptions,
    written: &[String],
    report: &mut SyncReport,
) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let root = options.root.to_string_lossy().into_owned();
    let now = Utc::now().timestamp();
    let (checks, pending) = {
        let store = lock()?;
        let checks = store
            .get_setting(JOURNAL_CHECKS_KEY)?
            .and_then(|v| serde_json::from_value::<JournalChecks>(v).ok())
            .filter(|checks| checks.root == root);
        let pending = store
            .get_setting(JOURNAL_PENDING_KEY)?
            .and_then(|v| serde_json::from_value::<JournalPending>(v).ok())
            .filter(|pending| pending.root == root)
            .unwrap_or_default();
        (checks, pending)
    };
    // Revue complète : premier passage ici, intervalle écoulé, ou horloge revenue en arrière.
    let review = checks
        .as_ref()
        .is_none_or(|c| now - c.reviewed_at >= JOURNAL_REVIEW_EVERY_SECS || now < c.reviewed_at);
    let journal = Journal::new(options.root, options.vault, options.device);
    let mut failed: Vec<String> = Vec::new();
    // Répare un document ; `Ok(false)` s'il reste à revoir (échec retenu dans `failed`, rien à
    // poser pour l'instant, ou fichier d'un format plus récent compté dans `newer`). Les pages
    // changées sont rendues même en cas d'échec ; un verrou empoisonné arrête le passage.
    let heal = |id: &str, failed: &mut Vec<String>, report: &mut SyncReport| -> Result<bool> {
        let (healing, changed) = crate::adopt::heal_doc(store, &journal, id);
        if changed {
            report.changed.push(id.to_owned());
        }
        match healing {
            Ok(Healing::ReadsThrough | Healing::Sealed(_)) => Ok(true),
            Ok(Healing::Left) => Ok(false),
            Ok(Healing::Newer) => {
                report.newer += 1;
                Ok(false)
            }
            // Se lit : retenu comme tel (la revue ne le relit que si sa liste change), mais dit.
            Ok(Healing::ReadsPastNewer) => {
                report.newer += 1;
                Ok(true)
            }
            Err(SyncError::Poisoned) => Err(SyncError::Poisoned),
            Err(_) => {
                failed.push(id.to_owned());
                Ok(false)
            }
        }
    };
    // Résultat de chaque document déjà revu à ce passage : la revue ne le relit pas.
    let mut seen: HashMap<&str, bool> = HashMap::new();
    for id in written.iter().chain(&pending.docs) {
        if !seen.contains_key(id.as_str()) {
            let read = heal(id, &mut failed, report)?;
            seen.insert(id, read);
        }
    }
    if review {
        let saved = checks.map(|c| c.docs).unwrap_or_default();
        let ids = lock()?.doc_state_ids()?;
        let mut docs = HashMap::with_capacity(ids.len());
        for id in ids {
            let Some(print) = journal.listing_print(&id) else {
                // Rien d'écrit pour ce document : un journal vide se lit.
                continue;
            };
            if saved.get(&id) == Some(&print) {
                docs.insert(id, print);
                continue;
            }
            // Déjà revu à ce passage : son empreinte n'est retenue que s'il se lit.
            let read = match seen.get(id.as_str()) {
                Some(&read) => read,
                None => heal(&id, &mut failed, report)?,
            };
            // Après un instantané de réparation, l'empreinte est celle de la liste d'après.
            if let Some(print) = journal.listing_print(&id).filter(|_| read) {
                docs.insert(id, print);
            }
        }
        let checks = JournalChecks {
            root: root.clone(),
            reviewed_at: now,
            docs,
        };
        lock()?.set_setting(JOURNAL_CHECKS_KEY, &serde_json::to_value(&checks)?)?;
    }
    failed.sort();
    failed.dedup();
    report.journals_unhealed = failed.len();
    let pending_now = JournalPending { root, docs: failed };
    if pending_now.docs != pending.docs {
        lock()?.set_setting(JOURNAL_PENDING_KEY, &serde_json::to_value(&pending_now)?)?;
    }
    Ok(())
}

/// Union des dossiers de pièces jointes, sauf les fichiers listés par un retrait (`listed`,
/// réglés par `removals::settle`).
fn sync_attachments(options: &SyncOptions, listed: &HashSet<String>, report: &mut SyncReport) -> Result<()> {
    let Some(local_dir) = options.attachments else {
        return Ok(());
    };
    let remote_dir = options.root.join(ATTACHMENTS_DIR);
    let remote: HashSet<String> = std::fs::read_dir(&remote_dir)
        .map(|files| {
            files
                .flatten()
                .filter_map(|f| {
                    f.file_name()
                        .to_str()
                        .and_then(|n| n.strip_suffix(".enc"))
                        .map(str::to_owned)
                })
                .filter(|n| !n.starts_with('.'))
                .collect()
        })
        .unwrap_or_default();
    let local: Vec<String> = std::fs::read_dir(local_dir)
        .map(|files| {
            files
                .flatten()
                .filter_map(|f| f.file_name().to_str().map(str::to_owned))
                .filter(|n| is_attachment_id(n) && !listed.contains(n))
                .collect()
        })
        .unwrap_or_default();
    let listed_names: HashSet<String> = listed
        .iter()
        .map(|id| options.vault.file_name("attachment", id))
        .collect();

    let mut local_names = HashSet::new();
    for id in &local {
        let name = options.vault.file_name("attachment", id);
        if !remote.contains(&name) {
            // Retiré entre la lecture du dossier et celle du fichier (M2.3) : rien à envoyer.
            let data = match std::fs::read(local_dir.join(id)) {
                Ok(data) => data,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                Err(error) => return Err(error.into()),
            };
            write_atomic(
                &remote_dir.join(format!("{name}.enc")),
                &seal_attachment(options.vault, id, &data)?,
            )?;
            report.attachments_sent += 1;
        }
        local_names.insert(name);
    }
    for name in remote
        .difference(&local_names)
        .filter(|name| !listed_names.contains(*name))
    {
        let path = remote_dir.join(format!("{name}.enc"));
        let read = std::fs::read(&path);
        let received = read
            .as_ref()
            .ok()
            .and_then(|data| open_attachment(options.vault, data).ok());
        match received {
            Some((id, data)) if is_attachment_id(&id) && options.vault.file_name("attachment", &id) == *name => {
                write_atomic(&local_dir.join(&id), &data)?;
                report.attachments_received += 1;
            }
            // Rien n'est écrit ici : retentée au passage suivant (non téléchargée, copie en cours).
            _ => report.refused(&path, &read),
        }
    }
    Ok(())
}

/// Enveloppes de la clé du journal intime (#111) : chaque appareil publie les siennes dans
/// `journal-keys.enc` et reprend celles des autres (union ; pour une même clé, la plus récente).
/// Elles ne s'ouvrent qu'avec la phrase ou la clé de secours : le coffre ne suffit pas.
fn sync_journal_keys(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let mut received = Vec::new();
    if let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) {
        for device in devices.flatten() {
            let path = device.path().join(JOURNAL_KEYS_FILE);
            let read = std::fs::read(&path);
            if absent(&read) {
                continue;
            }
            // Illisible pour l'instant (copie en cours, abîmé, non téléchargé) : compté comme les
            // autres fichiers du coffre (#662), et relu au prochain passage.
            match read
                .as_ref()
                .ok()
                .and_then(|data| open_json::<Vec<JournalEnvelope>>(options.vault, "journal-keys", data).ok())
            {
                Some(list) => received.extend(list),
                None => report.refused(&path, &read),
            }
        }
    }
    let local = {
        let store = lock()?;
        store.journal_merge_envelopes(&received)?;
        store.journal_envelopes()?
    };
    if local.is_empty() {
        return Ok(());
    }
    let own = options
        .root
        .join(DEVICES_DIR)
        .join(options.device)
        .join(JOURNAL_KEYS_FILE);
    let published = std::fs::read(&own)
        .ok()
        .and_then(|data| open_json::<Vec<JournalEnvelope>>(options.vault, "journal-keys", &data).ok());
    if published.as_ref() != Some(&local) {
        write_atomic(&own, &seal_json(options.vault, "journal-keys", &local)?)?;
    }
    Ok(())
}

/// Espaces (E1.5) : chaque appareil publie les siens, suppressions comprises, dans `spaces.enc`,
/// et reprend ceux des autres ; pour chaque espace, la modification la plus récente l'emporte
/// (`SqliteStore::merge_spaces`). Un espace qui contient des pages n'est jamais supprimé.
fn sync_spaces(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<bool> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let mut received = Vec::new();
    if let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) {
        for device in devices.flatten() {
            if device.file_name().to_str() == Some(options.device) {
                continue;
            }
            let path = device.path().join(SPACES_FILE);
            let read = std::fs::read(&path);
            if absent(&read) {
                continue;
            }
            // Illisible pour l'instant (copie en cours, abîmé, non téléchargé) : compté comme les
            // autres fichiers du coffre (#662), et relu au prochain passage.
            match read
                .as_ref()
                .ok()
                .and_then(|data| open_json::<Vec<SpaceState>>(options.vault, "spaces", data).ok())
            {
                Some(list) => received.extend(list),
                None => report.refused(&path, &read),
            }
        }
    }
    let (changed, local) = {
        let store = lock()?;
        let changed = store.merge_spaces(&received)?;
        (changed, store.space_states()?)
    };
    let own = options.root.join(DEVICES_DIR).join(options.device).join(SPACES_FILE);
    let published = std::fs::read(&own)
        .ok()
        .and_then(|data| open_json::<Vec<SpaceState>>(options.vault, "spaces", &data).ok());
    if published.as_ref() != Some(&local) {
        write_atomic(&own, &seal_json(options.vault, "spaces", &local)?)?;
    }
    Ok(changed)
}

/// Nom et date de dernière synchronisation de cet appareil, réécrits au plus une fois par heure
/// quand rien ne change (chaque écriture est un envoi pour le client de synchronisation).
fn write_device_info(options: &SyncOptions, report: &mut SyncReport) -> Result<()> {
    let now = Utc::now();
    let previous = report.devices.iter().position(|d| d.id == options.device);
    let stale = previous.is_none_or(|i| {
        let info = &report.devices[i];
        info.name != options.device_name || now - info.last_sync > chrono::Duration::hours(1)
    });
    if stale || report.sent > 0 {
        let info = DeviceInfo {
            id: options.device.to_owned(),
            name: options.device_name.to_owned(),
            last_sync: now,
        };
        let path = options.root.join(DEVICES_DIR).join(options.device).join(DEVICE_FILE);
        write_atomic(&path, &seal_json(options.vault, "device", &info)?)?;
        match previous {
            Some(i) => report.devices[i] = info,
            None => report.devices.push(info),
        }
    }
    report.devices.sort_by_key(|d| std::cmp::Reverse(d.last_sync));
    Ok(())
}

/// Écrit dans un fichier temporaire puis le renomme : jamais de fichier à moitié écrit.
pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> Result<()> {
    let dir = path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&dir)?;
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("fichier");
    let temp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    std::fs::write(&temp, data)?;
    std::fs::rename(&temp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&temp);
    })?;
    Ok(())
}

pub(crate) fn stamp_of(meta: &std::fs::Metadata) -> String {
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    format!("{modified}:{}", meta.len())
}

pub fn is_device_id(name: &str) -> bool {
    name.len() == 32 && name.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un second passage (migration, amorce de carnets) relit les mêmes fichiers : le compte rendu
    /// garde ses comptes de fichiers à relire et ses appareils, pas ceux du premier (#659).
    #[test]
    fn un_second_passage_donne_les_fichiers_a_relire() {
        let mut report = SyncReport {
            unreadable: 2,
            not_downloaded: 5,
            unread_devices: vec!["a".repeat(32)],
            ..SyncReport::default()
        };
        report.absorb(SyncReport {
            unreadable: 1,
            not_downloaded: 3,
            ..SyncReport::default()
        });
        assert_eq!((report.unreadable, report.not_downloaded), (1, 3));
        assert!(report.unread_devices.is_empty());
    }
}
