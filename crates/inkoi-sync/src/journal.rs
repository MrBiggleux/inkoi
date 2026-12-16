//! Journal des mises à jour Yjs chiffrées, par appareil et par document (coffre v2, ADR 0005, #100).
//!
//! Disposition, à côté des versions de pages du format 1 (que ce module ne touche pas) :
//!
//! ```text
//! devices/<appareil>/docs/<nom>/<seq>.enc     une mise à jour Yjs (encodage v1 de lib0)
//! devices/<appareil>/docs/<nom>/s<seq>.enc    instantané : toutes les mises à jour 1..=seq fusionnées
//! ```
//!
//! - `<nom>` est le HMAC de l'identifiant du document (`Vault::file_name("doc", id)`) ; `<seq>` est
//!   le numéro de la mise à jour chez cet appareil, en 16 chiffres hexadécimaux (l'ordre des noms
//!   est celui des numéros). Le contenu est opaque : ce module ne fait que valider, fusionner et
//!   compter des mises à jour, il ne sait pas ce qu'elles décrivent.
//! - Comme pour les pages, **un appareil n'écrit que dans son dossier** : jamais deux écrivains sur
//!   un même fichier. Chaque fichier est écrit une fois (fichier temporaire puis renommage), jamais
//!   réécrit, et ne disparaît qu'au compactage, une fois couvert par un instantané.
//! - Un fichier est scellé comme les autres (XChaCha20-Poly1305, nature authentifiée). Son en-tête
//!   chiffré répète l'appareil, le document, le numéro et la nature : un fichier déplacé ou renommé
//!   est refusé.
//! - **Lecture** : pour chaque appareil et document, un curseur retient le dernier numéro appliqué.
//!   On lit les mises à jour suivantes dans l'ordre et l'on s'arrête au premier trou (fichier pas
//!   encore copié par le client de synchronisation) ou au premier fichier illisible (copie en
//!   cours) : le curseur n'avance que sur une suite complète, le reste est relu au passage suivant.
//!   Si les mises à jour attendues ont été compactées, on repart de l'instantané qui les couvre
//!   (appliquer deux fois une mise à jour Yjs ne change rien).
//! - **Compactage** : au-delà de [`CompactPolicy`], l'appareil fusionne son dernier instantané et
//!   ses mises à jour suivantes en un nouvel instantané, l'écrit, puis seulement supprime ce qu'il
//!   couvre. Un arrêt entre les deux ne perd rien : les fichiers restants sont supprimés au
//!   compactage suivant.
//!
//! Ce module ne dépend pas de la base : l'appelant garde les curseurs ([`Cursors`], sérialisables)
//! et applique les mises à jour reçues à son `Y.Doc` (B3.2, #101). Les appels d'un même appareil
//! sont sérialisés par l'appelant (comme un passage de synchronisation).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use yrs::updates::decoder::Decode;
use yrs::Update;

use crate::crypto::Vault;
use crate::engine::{is_device_id, write_atomic, DEVICES_DIR};
use crate::error::{Result, SyncError};

/// Dossier des journaux, dans le dossier de chaque appareil.
pub const DOCS_DIR: &str = "docs";
/// Dernier format des fichiers du journal que cette version sait lire. Un fichier d'un format plus
/// récent n'est ni lu ni supprimé : la lecture s'arrête devant lui (`JournalRead::newer`).
///
/// - **1** : depuis #100.
/// - **2** : mises à jour d'un document à blocs au schéma 2, qui cite une image en pièce jointe
///   (ADR 0020 §7, `inkoi_core::ydoc::update_format`). La trame est la même ; seul le numéro
///   change, pour qu'une version d'avant s'arrête devant le fichier. Elle ne reçoit donc pas le
///   nœud image, qu'elle réécrirait sans son attribut `attachment`.
/// - **3** : mises à jour d'un carnet au schéma 3, dont une page porte sa taille (ADR 0022 §4) :
///   l'état du carnet et celui de chacune de ses pages. Même trame, là encore. Une version d'avant
///   ne reçoit ni la page à taille propre, ni l'ordre qui la cite : elle garde sa copie du carnet
///   et ce qu'elle y écrit reste fusionnable.
/// - **4** : tous les états d'un tableau blanc (ADR 0023 §4), celui de son enveloppe et celui de
///   chacune de ses régions (`<tableau>@<rx>,<ry>`), quel que soit son schéma. Même trame. Une
///   version d'avant ne tient donc aucun état d'un tableau : elle garde la copie de la page
///   qu'elle a reçue, sous un type qu'elle ne connaît pas.
///
/// Chaque fichier porte le format que demande son document : un document au schéma 1, un carnet
/// au schéma 2 restent écrits au format 1, lisible par toutes les versions.
pub const JOURNAL_FORMAT: u16 = 4;
/// Premier format du journal, lu par toutes les versions depuis #100.
pub const FIRST_JOURNAL_FORMAT: u16 = 1;
/// Début du texte clair de chaque fichier, avant le format.
const FRAME_MAGIC: &[u8; 4] = b"IKJ1";
const UPDATE_LABEL: &str = "doc-update";
const SNAPSHOT_LABEL: &str = "doc-snapshot";

/// Nature d'un fichier du journal.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Update,
    Snapshot,
}

impl Kind {
    fn label(self) -> &'static str {
        match self {
            Kind::Update => UPDATE_LABEL,
            Kind::Snapshot => SNAPSHOT_LABEL,
        }
    }

    fn byte(self) -> u8 {
        match self {
            Kind::Update => 0,
            Kind::Snapshot => 1,
        }
    }
}

/// Quand compacter le journal d'un document (ADR 0005 : « à partir de N mises à jour ou de X Ko »).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CompactPolicy {
    /// Nombre de mises à jour après le dernier instantané.
    pub max_updates: usize,
    /// Taille totale de ces fichiers, en octets.
    pub max_bytes: u64,
}

impl Default for CompactPolicy {
    fn default() -> Self {
        Self {
            max_updates: 64,
            max_bytes: 256 * 1024,
        }
    }
}

/// Derniers numéros appliqués, par appareil et document (`<appareil>/<nom>`). À garder par
/// l'appelant entre deux lectures ; un curseur absent vaut 0 (rien lu).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Cursors(pub BTreeMap<String, u64>);

impl Cursors {
    fn key(device: &str, name: &str) -> String {
        format!("{device}/{name}")
    }

    /// Dernier numéro appliqué pour cet appareil et ce nom de dossier.
    pub fn get(&self, device: &str, name: &str) -> u64 {
        self.0.get(&Self::key(device, name)).copied().unwrap_or(0)
    }

    fn set(&mut self, device: &str, name: &str, seq: u64) {
        self.0.insert(Self::key(device, name), seq);
    }
}

/// Mises à jour reçues pour un document, fusionnées en une seule (encodage v1).
#[derive(Debug, Clone, PartialEq)]
pub struct DocUpdate {
    pub doc_id: String,
    /// Appareils dont des mises à jour ont été lues, dans l'ordre des noms.
    pub devices: Vec<String>,
    pub update: Vec<u8>,
}

/// Résultat d'une lecture du coffre.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct JournalRead {
    /// Documents ayant reçu quelque chose, dans l'ordre des identifiants.
    pub docs: Vec<DocUpdate>,
    /// Fichiers illisibles (copie en cours, modifiés, déplacés) : relus au passage suivant. Les
    /// fichiers non téléchargés n'y sont pas.
    pub unreadable: usize,
    /// Fichiers que le client de synchronisation n'a pas encore téléchargés ici (#659) : refusés
    /// comme les illisibles (la lecture s'arrête devant eux, le curseur ne les dépasse pas) et
    /// relus au passage suivant, mais comptés à part.
    pub not_downloaded: usize,
    /// Journaux arrêtés devant un fichier d'un format plus récent (mise à jour d'Inkoi attendue).
    pub newer: usize,
    /// Journaux arrêtés devant un trou (mise à jour pas encore arrivée).
    pub missing: usize,
    /// Fichiers déchiffrés.
    pub files_read: usize,
}

/// Ce qu'a fait [`Journal::heal`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Healing {
    /// Le journal se lit d'un bout à l'autre : rien à faire.
    ReadsThrough,
    /// Un instantané a été posé sous ce numéro.
    Sealed(u64),
    /// Il ne se lit pas, mais il n'y avait pas d'état à poser (document en attente de son
    /// journal, page disparue).
    Left,
    /// Il ne se lit pas, et un fichier d'un format plus récent se trouve au-delà de l'arrêt : un
    /// instantané le ferait dépasser sans le lire. Rien n'est posé (une version plus récente
    /// répare ce journal).
    Newer,
    /// Il se lit d'un bout à l'autre, mais un fichier d'un format plus récent est laissé sous
    /// un instantané : cette version ne le lit pas (une version plus récente, si). Rien n'est
    /// posé ; à compter avec les autres fichiers d'un format plus récent.
    ReadsPastNewer,
}

/// Ce qu'a fait un compactage.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Compaction {
    /// Numéro couvert par le nouvel instantané.
    pub seq: u64,
    /// Fichiers fusionnés (ancien instantané compris).
    pub merged: usize,
    /// Fichiers supprimés.
    pub removed: usize,
    /// Taille du nouvel instantané chiffré.
    pub bytes: u64,
}

/// En-tête d'un fichier, en clair une fois déchiffré.
struct Frame {
    format: u16,
    kind: u8,
    seq: u64,
    device: String,
    doc_id: String,
    payload: Vec<u8>,
}

impl Frame {
    fn encode(format: u16, kind: Kind, seq: u64, device: &str, doc_id: &str, payload: &[u8]) -> Result<Vec<u8>> {
        let device_len = u8::try_from(device.len()).map_err(|_| SyncError::Corrupt("appareil".into()))?;
        let doc_len = u16::try_from(doc_id.len()).map_err(|_| SyncError::Corrupt("document".into()))?;
        let mut out = Vec::with_capacity(32 + device.len() + doc_id.len() + payload.len());
        out.extend_from_slice(FRAME_MAGIC);
        out.extend_from_slice(&format.to_be_bytes());
        out.push(kind.byte());
        out.extend_from_slice(&seq.to_be_bytes());
        out.push(device_len);
        out.extend_from_slice(device.as_bytes());
        out.extend_from_slice(&doc_len.to_be_bytes());
        out.extend_from_slice(doc_id.as_bytes());
        out.extend_from_slice(payload);
        Ok(out)
    }

    /// Lit l'en-tête ; un format plus récent que `known` est rendu tel quel (sans lire la suite)
    /// pour être signalé.
    fn decode(plain: Vec<u8>, known: u16) -> Result<Self> {
        let invalid = || SyncError::Corrupt("journal".into());
        let rest = plain.strip_prefix(FRAME_MAGIC).ok_or_else(invalid)?;
        let format = u16::from_be_bytes(rest.get(..2).ok_or_else(invalid)?.try_into().map_err(|_| invalid())?);
        if format > known {
            return Ok(Frame {
                format,
                kind: 0,
                seq: 0,
                device: String::new(),
                doc_id: String::new(),
                payload: Vec::new(),
            });
        }
        let mut at = 2;
        let mut take = |n: usize| -> Result<&[u8]> {
            let slice = rest.get(at..at + n).ok_or_else(invalid)?;
            at += n;
            Ok(slice)
        };
        let kind = take(1)?[0];
        let seq = u64::from_be_bytes(take(8)?.try_into().map_err(|_| invalid())?);
        let device_len = take(1)?[0] as usize;
        let device = String::from_utf8(take(device_len)?.to_vec()).map_err(|_| invalid())?;
        let doc_len = u16::from_be_bytes(take(2)?.try_into().map_err(|_| invalid())?) as usize;
        let doc_id = String::from_utf8(take(doc_len)?.to_vec()).map_err(|_| invalid())?;
        let payload = rest[at..].to_vec();
        Ok(Frame {
            format,
            kind,
            seq,
            device,
            doc_id,
            payload,
        })
    }
}

/// Compresse puis scelle un texte clair (les instantanés de texte se compressent bien).
fn seal(vault: &Vault, kind: Kind, plain: &[u8]) -> Result<Vec<u8>> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(plain)?;
    vault.seal(kind.label(), &encoder.finish()?)
}

fn open(vault: &Vault, kind: Kind, data: &[u8]) -> Result<Vec<u8>> {
    let compressed = vault.open(kind.label(), data)?;
    let mut plain = Vec::new();
    DeflateDecoder::new(compressed.as_slice()).read_to_end(&mut plain)?;
    Ok(plain)
}

/// Une mise à jour Yjs (encodage v1) se décode-t-elle ?
fn check_update(update: &[u8]) -> Result<()> {
    Update::decode_v1(update)
        .map(|_| ())
        .map_err(|_| SyncError::Corrupt("mise à jour Yjs".into()))
}

pub(crate) fn merge(updates: &[Vec<u8>]) -> Result<Vec<u8>> {
    if let [only] = updates {
        return Ok(only.clone());
    }
    yrs::merge_updates_v1(updates).map_err(|_| SyncError::Corrupt("mise à jour Yjs".into()))
}

fn file_name(kind: Kind, seq: u64) -> String {
    match kind {
        Kind::Update => format!("{seq:016x}.enc"),
        Kind::Snapshot => format!("s{seq:016x}.enc"),
    }
}

/// Nature et numéro d'après un nom de fichier ; `None` pour tout autre fichier (temporaires…).
pub(crate) fn parse_name(name: &str) -> Option<(Kind, u64)> {
    let stem = name.strip_suffix(".enc")?;
    let (kind, digits) = match stem.strip_prefix('s') {
        Some(digits) => (Kind::Snapshot, digits),
        None => (Kind::Update, stem),
    };
    if digits.len() != 16 || !digits.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return None;
    }
    let seq = u64::from_str_radix(digits, 16).ok()?;
    (seq > 0).then_some((kind, seq))
}

/// Ce que dit un fichier du journal lu pour comparer deux dossiers (M2.5).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum FileReading {
    /// Il se lit à sa place : la mise à jour Yjs qu'il porte.
    Update(Vec<u8>),
    /// Lu en entier et **refusé** : scellement, compression ou trame invalides, mise à jour Yjs
    /// qui ne se décode pas, ou fichier qui n'est pas à sa place (appareil, document, nature,
    /// numéro). Aucun lecteur n'a pu le lire, donc aucun curseur ne l'a dépassé.
    Refused,
    /// **Pas lu** : erreur d'entrée-sortie (fichier « à la demande » hors ligne, droits, verrou),
    /// ou format plus récent que cette version. Il peut être sain, et lu par d'autres appareils.
    Unknown,
    /// **Pas lu** non plus : le client de synchronisation ne l'a pas téléchargé ici (#662,
    /// `crate::placeholder`), reconnu sur les octets déjà lus. Son contenu est ailleurs, intact :
    /// ni refusé, ni abîmé. À part de [`FileReading::Unknown`] pour le compter et le dire.
    NotDownloaded,
}

/// Lit le fichier `file` du journal de `device` pour le document rangé sous `name`. Sert à
/// comparer deux dossiers par leur contenu (M2.5) : un numéro ne dit rien d'un dossier à
/// l'autre, il vient du dossier où le fichier a été écrit.
pub(crate) fn read_file(vault: &Vault, device: &str, name: &str, file: &str, path: &Path) -> FileReading {
    let Some((kind, seq)) = parse_name(file) else {
        return FileReading::Unknown;
    };
    let data = match std::fs::read(path) {
        Ok(data) => data,
        Err(_) if crate::placeholder::dataless(path) => return FileReading::NotDownloaded,
        Err(_) => return FileReading::Unknown,
    };
    let Ok(plain) = open(vault, kind, &data) else {
        // Des zéros ne se déchiffrent pas : non téléchargé, pas refusé (les octets sont déjà lus).
        return match crate::placeholder::zeros(&data) {
            true => FileReading::NotDownloaded,
            false => FileReading::Refused,
        };
    };
    let Ok(frame) = Frame::decode(plain, JOURNAL_FORMAT) else {
        return FileReading::Refused;
    };
    if frame.format > JOURNAL_FORMAT {
        return FileReading::Unknown;
    }
    let in_place = frame.kind == kind.byte()
        && frame.seq == seq
        && frame.device == device
        && vault.file_name("doc", &frame.doc_id) == name
        && check_update(&frame.payload).is_ok();
    match in_place {
        true => FileReading::Update(frame.payload),
        false => FileReading::Refused,
    }
}

/// Ce qu'un lecteur lit, depuis le début, du journal de `device` pour le document rangé sous
/// `name` dans `root` (M2.5) : il s'arrête où tout lecteur s'arrête, au premier trou, au premier
/// fichier refusé qu'aucun instantané ne couvre, au premier fichier d'un format plus récent.
/// Ce qui se trouve au-delà n'est lu par personne : ni présent, ni à recopier.
#[derive(Debug, Default)]
pub(crate) struct Readable {
    /// Noms des fichiers lus.
    pub files: HashSet<String>,
    /// Les mêmes, dans l'ordre où un lecteur les lit (un instantané avant les mises à jour qui
    /// le suivent) : recopiés dans cet ordre, une interruption laisse toujours un début lisible.
    pub order: Vec<String>,
    /// Leurs mises à jour Yjs, dans l'ordre de lecture.
    pub updates: Vec<Vec<u8>>,
    /// La lecture s'est arrêtée devant un fichier non téléchargé (#662) : ce qui manque à ce
    /// journal n'est peut-être qu'en attente.
    pub not_downloaded: bool,
}

pub(crate) fn readable(root: &Path, vault: &Vault, device: &str, name: &str) -> Readable {
    let journal = Journal::new(root, vault, device);
    let log = journal.read_log(device, name, &journal.device_dir(device).join(name), 0);
    let order: Vec<String> = log.read.iter().map(|&(kind, seq)| file_name(kind, seq)).collect();
    Readable {
        files: order.iter().cloned().collect(),
        order,
        updates: log.updates,
        not_downloaded: log.not_downloaded > 0,
    }
}

/// Ce que les journaux de `root` contiennent du document rangé sous `name`, tous appareils
/// confondus, **tel qu'un lecteur le lit** ([`readable`]) : ce qui suit un trou n'y est pas.
/// `None` : rien ne s'en lit. Le second élément dit si l'un de ces journaux s'arrête devant un
/// fichier non téléchargé ([`Readable::not_downloaded`]).
pub(crate) fn folder_state(root: &Path, vault: &Vault, name: &str) -> (Option<Vec<u8>>, bool) {
    let mut updates = Vec::new();
    let mut not_downloaded = false;
    let Ok(devices) = std::fs::read_dir(root.join(DEVICES_DIR)) else {
        return (None, false);
    };
    for device in devices.flatten() {
        let device_name = device.file_name();
        let Some(device_id) = device_name.to_str().filter(|d| is_device_id(d)) else {
            continue;
        };
        let read = readable(root, vault, device_id, name);
        not_downloaded |= read.not_downloaded;
        updates.extend(read.updates);
    }
    let state = match updates.is_empty() {
        true => None,
        false => merge(&updates).ok(),
    };
    (state, not_downloaded)
}

/// Contenu du dossier d'un document chez un appareil.
#[derive(Default)]
struct Listing {
    updates: BTreeMap<u64, (PathBuf, u64)>,
    snapshots: BTreeMap<u64, (PathBuf, u64)>,
}

impl Listing {
    fn read(dir: &Path) -> Self {
        let mut listing = Listing::default();
        let Ok(files) = std::fs::read_dir(dir) else {
            return listing;
        };
        for file in files.flatten() {
            let Some((kind, seq)) = file.file_name().to_str().and_then(parse_name) else {
                continue;
            };
            let size = file.metadata().map(|m| m.len()).unwrap_or(0);
            let entry = (file.path(), size);
            match kind {
                Kind::Update => listing.updates.insert(seq, entry),
                Kind::Snapshot => listing.snapshots.insert(seq, entry),
            };
        }
        listing
    }

    fn last(&self) -> u64 {
        let last = |m: &BTreeMap<u64, _>| m.keys().next_back().copied().unwrap_or(0);
        last(&self.updates).max(last(&self.snapshots))
    }
}

/// Pourquoi un fichier n'a pas été retenu.
enum Refusal {
    /// Illisible : abîmé, déplacé, copie en cours… Avec vrai : le fichier n'est pas téléchargé sur
    /// cet appareil (#659, `crate::placeholder`). Les deux se traitent de même ; seul le compte
    /// diffère.
    Unreadable(bool),
    Newer,
}

/// Suite lue dans le dossier d'un document.
#[derive(Default)]
struct LogRead {
    doc_id: Option<String>,
    updates: Vec<Vec<u8>>,
    /// Dernier numéro couvert par ce qui a été lu.
    seq: u64,
    /// Fichiers lus (instantané éventuel compris).
    read: Vec<(Kind, u64)>,
    /// Format le plus récent parmi les fichiers lus (0 : rien de lu).
    format: u16,
    /// Fichiers refusés au-delà de ce qui a été lu, non téléchargés compris : toute décision (lire
    /// d'un bout à l'autre, compacter, réparer) se prend sur ce total.
    unreadable: usize,
    /// Parmi eux, ceux qui ne sont pas téléchargés sur cet appareil (#659) : un compte, jamais une
    /// décision.
    not_downloaded: usize,
    newer: bool,
    missing: bool,
    files_read: usize,
    /// Indice, dans `updates`, des fichiers laissés en place sous ce qui a été lu (lus après la
    /// suite, [`Journal::walk_log`]) ; `updates.len()` : aucun.
    behind_from: usize,
    /// Un fichier laissé en place est d'un format plus récent : il n'est pas lu, ni ne bloque.
    newer_behind: bool,
}

/// Le journal d'un coffre, vu par un appareil.
pub struct Journal<'a> {
    root: &'a Path,
    vault: &'a Vault,
    device: &'a str,
    /// Dernier format lu : [`JOURNAL_FORMAT`], sauf pour jouer une version d'avant.
    known: u16,
}

impl<'a> Journal<'a> {
    /// `device` : identifiant de cet appareil (32 caractères hexadécimaux), seul dossier écrit.
    pub fn new(root: &'a Path, vault: &'a Vault, device: &'a str) -> Self {
        Self {
            root,
            vault,
            device,
            known: JOURNAL_FORMAT,
        }
    }

    /// Le même journal, lu comme par une version d'Inkoi qui ne connaît que les formats jusqu'à
    /// `format` (tests et essais : ce que voit un appareil resté sur une version d'avant).
    pub fn reading_up_to(mut self, format: u16) -> Self {
        self.known = format.min(JOURNAL_FORMAT);
        self
    }

    fn device_dir(&self, device: &str) -> PathBuf {
        self.root.join(DEVICES_DIR).join(device).join(DOCS_DIR)
    }

    fn own_dir(&self, doc_id: &str) -> PathBuf {
        self.device_dir(self.device).join(self.vault.file_name("doc", doc_id))
    }

    /// Ajoute une mise à jour Yjs (encodage v1) au journal de cet appareil ; renvoie son numéro.
    /// Une mise à jour qui ne se décode pas est refusée (elle empoisonnerait les autres appareils).
    ///
    /// `format` : celui que demande le document (`inkoi_core::ydoc::update_format`), 1 ou 2. Un
    /// format que cette version ne connaît pas est refusé : rien n'est écrit.
    pub fn append(&self, doc_id: &str, update: &[u8], format: u16) -> Result<u64> {
        if !(FIRST_JOURNAL_FORMAT..=JOURNAL_FORMAT).contains(&format) {
            return Err(SyncError::Corrupt(format!("format {format} du journal")));
        }
        check_update(update)?;
        let dir = self.own_dir(doc_id);
        let seq = Listing::read(&dir).last() + 1;
        let plain = Frame::encode(format, Kind::Update, seq, self.device, doc_id, update)?;
        write_atomic(
            &dir.join(file_name(Kind::Update, seq)),
            &seal(self.vault, Kind::Update, &plain)?,
        )?;
        Ok(seq)
    }

    /// Tout ce que cet appareil a écrit pour un document, fusionné (`None` : rien). Sert à
    /// reconstruire un document localement et aux vérifications.
    pub fn own_state(&self, doc_id: &str) -> Result<Option<Vec<u8>>> {
        let name = self.vault.file_name("doc", doc_id);
        let log = self.read_log(self.device, &name, &self.own_dir(doc_id), 0);
        if log.unreadable > 0 || log.newer || log.missing {
            return Err(SyncError::Corrupt("journal de cet appareil".into()));
        }
        if log.updates.is_empty() {
            return Ok(None);
        }
        merge(&log.updates).map(Some)
    }

    /// Clients Yjs dont le journal d'un **autre** appareil porte des structures pour ce document
    /// (#638) : ce qui est arrivé ici par le coffre. Un appareil qui n'y figure pas a écrit lui-même
    /// ce qu'il garde de ces clients. `None` : un de ces journaux ne se lit pas d'un bout à l'autre
    /// (fichier pas encore arrivé, refusé, ou d'un format plus récent), on ne peut rien en dire.
    ///
    /// Les journaux d'un ancien identifiant de cet appareil (reconnexion) comptent comme ceux d'un
    /// autre : dans le doute, un client est tenu pour étranger.
    pub fn others_clients(&self, doc_id: &str) -> Option<HashSet<u64>> {
        let mut clients = HashSet::new();
        let Ok(devices) = std::fs::read_dir(self.root.join(DEVICES_DIR)) else {
            return Some(clients);
        };
        let name = self.vault.file_name("doc", doc_id);
        for device in devices.flatten() {
            let Some(device) = device.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !is_device_id(&device) || device == self.device {
                continue;
            }
            let dir = self.device_dir(&device).join(&name);
            if !dir.exists() {
                continue;
            }
            let log = self.read_log(&device, &name, &dir, 0);
            if log.unreadable > 0 || log.newer || log.newer_behind || log.missing {
                return None;
            }
            for update in &log.updates {
                let decoded = Update::decode_v1(update).ok()?;
                clients.extend(decoded.insertions(true).iter().map(|(client, _)| client.get()));
            }
        }
        Some(clients)
    }

    /// Le journal de cet appareil pour ce document se lit-il d'un bout à l'autre, depuis le
    /// début : sans trou, sans fichier refusé qu'aucun instantané ne couvre, jusqu'à son dernier
    /// numéro ? Sinon, un lecteur s'arrête avant, et ce que l'appareil y écrit ensuite n'est lu de
    /// personne (M2.5). Un journal vide se lit. Un fichier d'un format plus récent n'est pas un
    /// défaut de ce journal (une version plus récente le lit) : il est tenu pour lu, et la suite
    /// est vérifiée comme la lirait cette version plus récente, jusqu'au bout.
    pub fn reads_through(&self, doc_id: &str) -> bool {
        self.check(doc_id).0
    }

    /// [`Journal::reads_through`], et vrai en second si un fichier d'un format plus récent est
    /// laissé sous un instantané (cette version ne le lit pas ; une version plus récente, si).
    fn check(&self, doc_id: &str) -> (bool, bool) {
        let dir = self.own_dir(doc_id);
        let last = Listing::read(&dir).last();
        if last == 0 {
            return (true, false);
        }
        let name = self.vault.file_name("doc", doc_id);
        let log = self.walk_log(self.device, &name, &dir, 0, true);
        if log.seq < last {
            return (false, log.newer_behind);
        }
        // Un fichier laissé sous un instantané qui se lit (de nouveau) : ce qu'il porte doit être
        // dans ce que la suite contient, sinon l'instantané a été fait d'un état en retard et une
        // réparation le reprend (`salvage`), pour l'auteur et pour les lecteurs déjà passés.
        let (main, behind) = log.updates.split_at(log.behind_from);
        if behind.is_empty() {
            return (true, log.newer_behind);
        }
        // Deux chargements du document en tout, quel que soit le nombre de fichiers laissés :
        // l'état de la suite, puis le même état avec tous ces fichiers appliqués d'un coup.
        let behind: Vec<&[u8]> = behind.iter().map(Vec::as_slice).collect();
        let included = merge(main)
            .and_then(|state| inkoi_core::ydoc::apply(&inkoi_core::ydoc::empty_update(), &[&state]).map_err(Into::into))
            .and_then(|known| {
                inkoi_core::ydoc::apply(&known, &behind)
                    .map(|merged| merged == known)
                    .map_err(Into::into)
            })
            .unwrap_or(false);
        (included, log.newer_behind)
    }

    /// Premier numéro où un lecteur du journal de cet appareil s'arrête, comme le lirait une
    /// version plus récente ([`Journal::reads_through`]) ; `None` : il se lit jusqu'au bout.
    fn stop(&self, doc_id: &str) -> Option<u64> {
        let dir = self.own_dir(doc_id);
        let last = Listing::read(&dir).last();
        let name = self.vault.file_name("doc", doc_id);
        let log = self.walk_log(self.device, &name, &dir, 0, true);
        (log.seq < last).then_some(log.seq + 1)
    }

    /// Format le plus récent des fichiers du journal de cet appareil pour ce document, lus ou non
    /// par un lecteur (au-delà d'un trou aussi) ; un fichier d'un format plus récent que cette
    /// version compte pour le plus récent qu'elle sait écrire. 0 : aucun fichier ne se déchiffre.
    /// Rend aussi vrai si un fichier d'un format plus récent porte un numéro d'au moins `from`.
    fn formats(&self, doc_id: &str, from: u64) -> (u16, bool) {
        let listing = Listing::read(&self.own_dir(doc_id));
        let files = listing
            .updates
            .iter()
            .map(|(&seq, entry)| (Kind::Update, seq, entry))
            .chain(
                listing
                    .snapshots
                    .iter()
                    .map(|(&seq, entry)| (Kind::Snapshot, seq, entry)),
            );
        let mut newest = 0;
        let mut newer_after = false;
        for (kind, seq, (path, _)) in files {
            let Some(format) = std::fs::read(path)
                .ok()
                .and_then(|data| open(self.vault, kind, &data).ok())
                .and_then(|plain| Frame::decode(plain, self.known).ok())
                .map(|frame| frame.format)
            else {
                continue;
            };
            newest = newest.max(format.min(JOURNAL_FORMAT));
            newer_after |= format > self.known && seq >= from;
        }
        (newest, newer_after)
    }

    /// Répare le journal de cet appareil pour ce document s'il ne se lit pas d'un bout à l'autre
    /// ([`Journal::reads_through`]) : un instantané de tout le document, rendu par `source`
    /// (état en encodage v1 et format que demande le document, `None` : rien à poser), est posé au
    /// numéro suivant. Il couvre tout ce qui le précède : un lecteur arrêté devant un trou ou un
    /// fichier refusé lit l'instantané le plus récent qui le couvre, puis la suite (M2.5). Rien
    /// n'est supprimé ni remplacé. L'instantané prend le plus récent du format du document et de
    /// ceux des fichiers du journal (lus ou non : l'état local contient aussi ce qui suit un trou),
    /// comme un compactage : une version d'avant ne lit pas par lui ce qu'elle ne doit pas lire.
    ///
    /// L'état local peut être en retard sur le journal (base restaurée d'une sauvegarde : le même
    /// identifiant d'appareil revient avec elle) : l'instantané réunit l'état local et tout ce qui
    /// se lit encore du journal, fichier par fichier, au-delà du fichier refusé ou du trou aussi
    /// ([`Journal::salvage`]). Sans cela, le compactage qui suit, qui lit le journal par
    /// l'instantané, ferait quitter le coffre à ce que seuls les fichiers dépassés portaient.
    /// `source` reçoit ce qui a été lu du journal (pour que la base le rattrape) ; il n'est appelé
    /// que s'il faut réparer. Renvoie le numéro de l'instantané posé.
    pub fn heal(
        &self,
        doc_id: &str,
        source: impl FnOnce(Option<&[u8]>) -> Result<Option<(Vec<u8>, u16)>>,
    ) -> Result<Healing> {
        match self.check(doc_id) {
            (true, false) => return Ok(Healing::ReadsThrough),
            (true, true) => return Ok(Healing::ReadsPastNewer),
            (false, _) => {}
        }
        // Premier numéro qu'un lecteur ne lit pas ; aucun : la suite se lit jusqu'au bout, mais un
        // fichier laissé sous un instantané porte ce que celui-ci n'a pas.
        let stop = self.stop(doc_id).unwrap_or(u64::MAX);
        let (newest, newer_after) = self.formats(doc_id, stop);
        // Un fichier d'un format plus récent au-delà de l'arrêt : l'instantané le ferait dépasser
        // sans que personne l'ait lu, et le compactage le supprimerait. Une version plus récente
        // répare ce journal ; avant l'arrêt, il est lu par qui le peut avant l'instantané.
        if newer_after {
            return Ok(Healing::Newer);
        }
        let salvaged = self.salvage(doc_id)?;
        let Some((state, format)) = source(salvaged.as_deref())? else {
            return Ok(Healing::Left);
        };
        let state = match salvaged {
            Some(salvaged) => merge(&[state, salvaged])?,
            None => state,
        };
        let format = format.max(newest);
        self.seal_snapshot(doc_id, &state, format).map(Healing::Sealed)
    }

    /// Tout ce qui se lit du journal de cet appareil pour ce document, fichier par fichier, sans
    /// s'arrêter devant un trou ni un fichier refusé, réuni en une mise à jour. Seuls comptent les
    /// fichiers valables à leur emplacement (mêmes contrôles qu'à la lecture) et d'un format que
    /// cette version lit. `None` : rien ne se lit.
    fn salvage(&self, doc_id: &str) -> Result<Option<Vec<u8>>> {
        let name = self.vault.file_name("doc", doc_id);
        let listing = Listing::read(&self.own_dir(doc_id));
        let files = listing
            .updates
            .iter()
            .map(|(&seq, entry)| (Kind::Update, seq, entry))
            .chain(
                listing
                    .snapshots
                    .iter()
                    .map(|(&seq, entry)| (Kind::Snapshot, seq, entry)),
            );
        let mut updates = Vec::new();
        for (kind, seq, (path, _)) in files {
            let mut log = LogRead {
                doc_id: Some(doc_id.to_owned()),
                ..LogRead::default()
            };
            if self.read_file(self.device, &name, &mut log, kind, seq, path).is_ok() {
                updates.append(&mut log.updates);
            }
        }
        if updates.is_empty() {
            return Ok(None);
        }
        merge(&updates).map(Some)
    }

    /// Empreinte de la liste des fichiers du journal de cet appareil pour ce document : noms,
    /// tailles et dates, sans rien lire. Elle change dès qu'un fichier arrive, part ou est réécrit.
    /// `None` : aucun fichier.
    pub(crate) fn listing_print(&self, doc_id: &str) -> Option<String> {
        use sha2::{Digest, Sha256};
        let mut entries: Vec<(String, u64, u128)> = std::fs::read_dir(self.own_dir(doc_id))
            .ok()?
            .flatten()
            .filter_map(|file| {
                let name = file.file_name().to_str()?.to_owned();
                parse_name(&name)?;
                let meta = file.metadata().ok();
                let size = meta.as_ref().map_or(0, std::fs::Metadata::len);
                let date = meta
                    .and_then(|m| m.modified().ok())
                    .and_then(|d| d.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_nanos());
                Some((name, size, date))
            })
            .collect();
        if entries.is_empty() {
            return None;
        }
        entries.sort();
        let mut hasher = Sha256::new();
        for (name, size, date) in entries {
            hasher.update(format!("{name}:{size}:{date}\n").as_bytes());
        }
        Some(hex::encode(&hasher.finalize()[..12]))
    }

    /// Pose un instantané de `state` (tout le document, encodage v1) au numéro suivant du journal
    /// de cet appareil ([`Journal::heal`]). Renvoie son numéro.
    fn seal_snapshot(&self, doc_id: &str, state: &[u8], format: u16) -> Result<u64> {
        if !(FIRST_JOURNAL_FORMAT..=JOURNAL_FORMAT).contains(&format) {
            return Err(SyncError::Corrupt(format!("format {format} du journal")));
        }
        check_update(state)?;
        let dir = self.own_dir(doc_id);
        let seq = Listing::read(&dir).last() + 1;
        let plain = Frame::encode(format, Kind::Snapshot, seq, self.device, doc_id, state)?;
        write_atomic(
            &dir.join(file_name(Kind::Snapshot, seq)),
            &seal(self.vault, Kind::Snapshot, &plain)?,
        )?;
        Ok(seq)
    }

    /// Compacte le journal d'un document de cet appareil si la politique le demande. Rien n'est
    /// supprimé tant que le nouvel instantané n'est pas écrit, ni si un fichier n'a pas pu être lu.
    ///
    /// `format` : celui que demande le document aujourd'hui, comme pour [`Journal::append`].
    /// L'instantané prend le plus récent de ce format et de ceux des fichiers qu'il fusionne : un
    /// document passé au format 2 n'est plus jamais écrit au format 1, ni par une mise à jour, ni
    /// par un instantané.
    pub fn compact(&self, doc_id: &str, policy: CompactPolicy, format: u16) -> Result<Option<Compaction>> {
        if !(FIRST_JOURNAL_FORMAT..=JOURNAL_FORMAT).contains(&format) {
            return Err(SyncError::Corrupt(format!("format {format} du journal")));
        }
        let dir = self.own_dir(doc_id);
        let listing = Listing::read(&dir);
        let base = listing.snapshots.keys().next_back().copied().unwrap_or(0);
        let pending: Vec<u64> = listing.updates.range(base + 1..).map(|(s, _)| *s).collect();
        let bytes: u64 = listing.updates.range(base + 1..).map(|(_, (_, size))| size).sum();
        if pending.len() < policy.max_updates.max(1) && bytes < policy.max_bytes {
            return Ok(None);
        }
        self.compact_now(doc_id, &dir, &listing, format)
    }

    fn compact_now(&self, doc_id: &str, dir: &Path, listing: &Listing, format: u16) -> Result<Option<Compaction>> {
        let name = self.vault.file_name("doc", doc_id);
        let log = self.read_log(self.device, &name, dir, 0);
        // Un fichier de cet appareil illisible ou manquant : ne rien fusionner ni supprimer.
        // Un fichier d'un format plus récent laissé sous un instantané ne l'empêche pas : un
        // instantané le couvre déjà sans le contenir, celui-ci aussi, et il n'est pas supprimé
        // (il n'a pas été lu). Une version plus récente le lit sous l'instantané.
        if log.unreadable > 0 || log.newer || log.missing || log.updates.is_empty() {
            return Ok(None);
        }
        let state = merge(&log.updates)?;
        // L'instantané prend le format le plus récent de ce qu'il fusionne et de ce que demande
        // le document : il contient tout ce qu'une version d'avant ne doit pas lire.
        let format = log.format.max(format);
        let plain = Frame::encode(format, Kind::Snapshot, log.seq, self.device, doc_id, &state)?;
        let sealed = seal(self.vault, Kind::Snapshot, &plain)?;
        write_atomic(&dir.join(file_name(Kind::Snapshot, log.seq)), &sealed)?;
        // Supprimés : ce que couvre le nouvel instantané (y compris les restes d'un compactage
        // interrompu), jamais un fichier plus récent, et seulement ce que cette lecture a lu. Un
        // fichier refusé ou illisible à l'instant reste à sa place : un instantané le couvre pour
        // les lecteurs, et s'il se lit plus tard, ce qu'il porte est lu (fichier laissé en place,
        // [`Journal::walk_log`]). Quelques fichiers abîmés peuvent ainsi rester pour toujours dans
        // un journal par ailleurs borné.
        let read: HashSet<(Kind, u64)> = log.read.iter().copied().collect();
        let mut removed = 0;
        let covered = listing
            .updates
            .range(..=log.seq)
            .map(|(&seq, entry)| (Kind::Update, seq, entry))
            .chain(
                listing
                    .snapshots
                    .range(..log.seq)
                    .map(|(&seq, entry)| (Kind::Snapshot, seq, entry)),
            )
            .filter(|(kind, seq, _)| read.contains(&(*kind, *seq)));
        for (_, _, (path, _)) in covered {
            match std::fs::remove_file(path) {
                Ok(()) => removed += 1,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
        Ok(Some(Compaction {
            seq: log.seq,
            merged: log.read.len(),
            removed,
            bytes: sealed.len() as u64,
        }))
    }

    /// Lit ce que les autres appareils ont écrit depuis `cursors`, et avance les curseurs sur ce
    /// qui a été lu en entier. Un dossier sans nouveau numéro n'est pas déchiffré.
    pub fn read_remote(&self, cursors: &mut Cursors) -> Result<JournalRead> {
        let mut result = JournalRead::default();
        let mut docs: BTreeMap<String, (Vec<String>, Vec<Vec<u8>>)> = BTreeMap::new();
        let Ok(devices) = std::fs::read_dir(self.root.join(DEVICES_DIR)) else {
            return Ok(result);
        };
        let mut devices: Vec<String> = devices
            .flatten()
            .filter_map(|d| d.file_name().to_str().map(str::to_owned))
            .filter(|d| is_device_id(d) && d != self.device)
            .collect();
        devices.sort();
        for device in devices {
            let Ok(names) = std::fs::read_dir(self.device_dir(&device)) else {
                continue;
            };
            let mut names: Vec<(String, PathBuf)> = names
                .flatten()
                .filter_map(|n| Some((n.file_name().to_str()?.to_owned(), n.path())))
                .filter(|(n, _)| n.len() == 32 && n.bytes().all(|b| b.is_ascii_hexdigit()))
                .collect();
            names.sort();
            for (name, dir) in names {
                let cursor = cursors.get(&device, &name);
                let log = self.read_log(&device, &name, &dir, cursor);
                result.unreadable += log.unreadable - log.not_downloaded;
                result.not_downloaded += log.not_downloaded;
                // Un fichier d'un format plus récent laissé sous un instantané compte aussi, une fois
                // (le curseur le dépasse avec la suite).
                result.newer += usize::from(log.newer || log.newer_behind);
                result.missing += usize::from(log.missing);
                result.files_read += log.files_read;
                if log.seq > cursor {
                    cursors.set(&device, &name, log.seq);
                }
                if let Some(doc_id) = log.doc_id.filter(|_| !log.updates.is_empty()) {
                    let entry = docs.entry(doc_id).or_default();
                    entry.0.push(device.clone());
                    entry.1.extend(log.updates);
                }
            }
        }
        for (doc_id, (devices, updates)) in docs {
            result.docs.push(DocUpdate {
                doc_id,
                devices,
                update: merge(&updates)?,
            });
        }
        Ok(result)
    }

    /// Lit la suite complète après `cursor` dans un dossier : mises à jour consécutives, en
    /// sautant par l'instantané le plus récent quand les suivantes ont été compactées.
    ///
    /// Un fichier refusé que l'instantané lu ensuite couvre ne compte pas parmi les fichiers
    /// illisibles : un lecteur l'a dépassé sans rien perdre (l'instantané contient tout ce qui le
    /// précède). Le journal se lit donc, se compacte, et son auteur en connaît la part.
    fn read_log(&self, device: &str, name: &str, dir: &Path, cursor: u64) -> LogRead {
        self.walk_log(device, name, dir, cursor, false)
    }

    /// [`Journal::read_log`] ; avec `past_newer`, un fichier d'un format plus récent est tenu pour
    /// lu (sans rien en garder) et la lecture continue, comme la ferait une version plus récente :
    /// sert à vérifier qu'un journal se lit jusqu'au bout ([`Journal::reads_through`]).
    fn walk_log(&self, device: &str, name: &str, dir: &Path, cursor: u64, past_newer: bool) -> LogRead {
        let mut log = LogRead {
            seq: cursor,
            ..LogRead::default()
        };
        let listing = Listing::read(dir);
        let last = listing.last();
        if last <= cursor {
            return log;
        }
        // Fichiers refusés, comptés une fois même si l'on repasse devant ; vrai : non téléchargé.
        let mut refused: HashMap<(Kind, u64), bool> = HashMap::new();
        'walk: while log.seq < last {
            let next = log.seq + 1;
            let mut step_refused = false;
            if let Some((path, _)) = listing.updates.get(&next) {
                match self.read_file(device, name, &mut log, Kind::Update, next, path) {
                    Ok(()) => continue,
                    Err(Refusal::Newer) if past_newer => {
                        log.newer = true;
                        log.seq = next;
                        continue;
                    }
                    Err(Refusal::Newer) => {
                        log.newer = true;
                        break;
                    }
                    Err(Refusal::Unreadable(absent)) => {
                        refused.insert((Kind::Update, next), absent);
                        step_refused = true;
                    }
                }
            }
            // Mise à jour absente ou illisible : l'instantané le plus récent qui la couvre.
            for (&seq, (path, _)) in listing.snapshots.range(next..).rev() {
                match self.read_file(device, name, &mut log, Kind::Snapshot, seq, path) {
                    Ok(()) => continue 'walk,
                    Err(Refusal::Newer) if past_newer => {
                        log.newer = true;
                        log.seq = seq;
                        continue 'walk;
                    }
                    Err(Refusal::Newer) => {
                        log.newer = true;
                        break 'walk;
                    }
                    Err(Refusal::Unreadable(absent)) => {
                        refused.insert((Kind::Snapshot, seq), absent);
                        step_refused = true;
                    }
                }
            }
            log.missing = !step_refused;
            break;
        }
        // Fichiers laissés en place sous ce qui a été lu, que la suite a dépassés par un
        // instantané : un fichier refusé que le compactage garde (illisible à l'instant, il peut se
        // lire plus tard), les restes d'un compactage interrompu. Ils sont lus aussi, sans avancer :
        // ce qu'ils portent s'ajoute à la suite (un instantané fait d'un état en retard ne le
        // contient pas forcément). Refusés, ils ne comptent pas (couverts, comme plus bas).
        log.behind_from = log.updates.len();
        let read: HashSet<(Kind, u64)> = log.read.iter().copied().collect();
        // (Rien de lu : aucun fichier sous ce qui a été lu.)
        let below = (cursor + 1).min(log.seq)..=log.seq;
        let below_any = log.seq > cursor;
        let left: Vec<(Kind, u64, PathBuf)> = listing
            .updates
            .range(below.clone())
            .map(|(&seq, (path, _))| (Kind::Update, seq, path.clone()))
            .chain(
                listing
                    .snapshots
                    .range(below)
                    .map(|(&seq, (path, _))| (Kind::Snapshot, seq, path.clone())),
            )
            .filter(|(kind, seq, _)| {
                below_any && !read.contains(&(*kind, *seq)) && !refused.contains_key(&(*kind, *seq))
            })
            .collect();
        for (kind, seq, path) in left {
            let mut behind = LogRead {
                doc_id: log.doc_id.clone(),
                ..LogRead::default()
            };
            let outcome = self.read_file(device, name, &mut behind, kind, seq, &path);
            log.files_read += behind.files_read;
            match outcome {
                Ok(()) => {
                    log.doc_id = behind.doc_id;
                    log.updates.append(&mut behind.updates);
                    log.read.push((kind, seq));
                    // Son format compte dans celui de ce qui a été lu : un compactage qui le
                    // reprend puis le supprime écrit son instantané au moins à ce format.
                    log.format = log.format.max(behind.format);
                }
                Err(Refusal::Newer) => log.newer_behind = true,
                Err(Refusal::Unreadable(absent)) => {
                    refused.insert((kind, seq), absent);
                }
            }
        }
        // Seuls comptent les fichiers refusés au-delà de ce qui a été lu : ceux d'avant sont
        // couverts par un instantané lu (on ne dépasse un fichier refusé que par lui).
        let beyond = || refused.iter().filter(|&(&(_, seq), _)| seq > log.seq);
        log.unreadable = beyond().count();
        log.not_downloaded = beyond().filter(|&(_, &absent)| absent).count();
        log
    }

    /// Déchiffre et vérifie un fichier ; l'ajoute à la suite s'il est valable.
    fn read_file(
        &self,
        device: &str,
        name: &str,
        log: &mut LogRead,
        kind: Kind,
        seq: u64,
        path: &Path,
    ) -> std::result::Result<(), Refusal> {
        // Un fichier non téléchargé (#659) ne se reconnaît qu'une fois refusé, sur ce qui a été
        // lu : un fichier sain n'est ni relu ni examiné de plus.
        let data = std::fs::read(path).map_err(|_| Refusal::Unreadable(crate::placeholder::dataless(path)))?;
        log.files_read += 1;
        let plain = open(self.vault, kind, &data).map_err(|_| Refusal::Unreadable(crate::placeholder::zeros(&data)))?;
        let frame = Frame::decode(plain, self.known).map_err(|_| Refusal::Unreadable(false))?;
        if frame.format > self.known {
            return Err(Refusal::Newer);
        }
        // Le fichier doit être celui de son emplacement : appareil, document, nature et numéro.
        let same_doc = log.doc_id.as_ref().is_none_or(|d| *d == frame.doc_id);
        if frame.kind != kind.byte()
            || frame.seq != seq
            || frame.device != device
            || !same_doc
            || self.vault.file_name("doc", &frame.doc_id) != name
            || check_update(&frame.payload).is_err()
        {
            return Err(Refusal::Unreadable(false));
        }
        log.doc_id = Some(frame.doc_id);
        log.updates.push(frame.payload);
        log.read.push((kind, seq));
        log.format = log.format.max(frame.format);
        log.seq = seq;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEVICE_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const DEVICE_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn update(text: &str) -> Vec<u8> {
        use yrs::{Doc, GetString, Text, Transact};
        let doc = Doc::with_client_id(7);
        let t = doc.get_or_insert_text("t");
        let mut txn = doc.transact_mut();
        t.insert(&mut txn, 0, text);
        let _ = t.get_string(&txn);
        txn.encode_update_v1()
    }

    #[test]
    fn names_round_trip_and_ignore_other_files() {
        assert_eq!(parse_name(&file_name(Kind::Update, 42)), Some((Kind::Update, 42)));
        assert_eq!(parse_name(&file_name(Kind::Snapshot, 7)), Some((Kind::Snapshot, 7)));
        assert_eq!(parse_name("0000000000000000.enc"), None);
        assert_eq!(parse_name(".000000000000002a.enc.1234.tmp"), None);
        assert_eq!(parse_name("000000000000002A.enc"), None);
        assert_eq!(parse_name("notes.txt"), None);
    }

    #[test]
    fn frames_round_trip() {
        let plain = Frame::encode(1, Kind::Snapshot, 9, DEVICE_A, "doc", b"abc").unwrap();
        let frame = Frame::decode(plain, JOURNAL_FORMAT).unwrap();
        assert_eq!(
            (
                frame.format,
                frame.kind,
                frame.seq,
                frame.device.as_str(),
                frame.doc_id.as_str()
            ),
            (1, 1, 9, DEVICE_A, "doc")
        );
        assert_eq!(frame.payload, b"abc");
        assert!(Frame::decode(b"IKJ1\x00".to_vec(), JOURNAL_FORMAT).is_err());
    }

    /// Lire une dernière fois le journal d'un dossier avant de le quitter (M2.5) dit ce qui n'a
    /// pas pu être lu jusqu'au bout : un journal arrêté devant un fichier d'un format plus récent,
    /// un autre devant un trou.
    #[test]
    fn absorber_dit_les_journaux_arretes() {
        use inkoi_core::{NewPage, PageKind, SqliteStore};
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let store = SqliteStore::open_in_memory().unwrap();
        let ids: Vec<String> = ["Un", "Deux"]
            .into_iter()
            .map(|title| {
                let page = store
                    .create_page(NewPage {
                        parent_id: None,
                        title: title.into(),
                        icon: None,
                        kind: PageKind::Document,
                    })
                    .unwrap();
                store.doc_state(&page.id).unwrap();
                page.id
            })
            .collect();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        // Premier document : n° 1, puis un n° 2 écrit par une version plus récente, puis n° 3.
        a.append(&ids[0], &update("un"), 1).unwrap();
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 2, DEVICE_A, &ids[0], b"?").unwrap();
        let newer = a.own_dir(&ids[0]).join(file_name(Kind::Update, 2));
        std::fs::write(&newer, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        a.append(&ids[0], &update("trois"), 1).unwrap();
        // Second document : n° 1, 2 et 3, le n° 2 perdu.
        for text in ["un", "deux", "trois"] {
            a.append(&ids[1], &update(text), 1).unwrap();
        }
        std::fs::remove_file(a.own_dir(&ids[1]).join(file_name(Kind::Update, 2))).unwrap();

        let store = std::sync::Mutex::new(store);
        let options = crate::SyncOptions {
            root: dir.path(),
            vault: &vault,
            device: DEVICE_B,
            device_name: "B",
            attachments: None,
        };
        let absorbed = crate::absorb_journals(&store, &options).unwrap();
        let stops = crate::JournalStops {
            journal_gaps: 1,
            journal_newer: 1,
        };
        assert_eq!((absorbed.stops, absorbed.unreadable), (stops, 0), "{absorbed:?}");
        let mut changed = absorbed.changed;
        changed.sort();
        let mut both = ids.clone();
        both.sort();
        assert_eq!(changed, both);
    }

    /// Un fichier refusé (lu en entier, invalide) se distingue d'un fichier qui n'a pas pu être
    /// lu ou d'un format plus récent : seul le premier peut être remplacé (M2.5).
    #[test]
    fn un_fichier_refuse_n_est_pas_un_fichier_non_lu() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update("un"), 1).unwrap();
        let name = vault.file_name("doc", "doc");
        let first = file_name(Kind::Update, 1);
        let path = a.own_dir("doc").join(&first);
        let read = |file: &str, path: &Path| read_file(&vault, DEVICE_A, &name, file, path);
        assert!(matches!(read(&first, &path), FileReading::Update(_)));
        // Pas à sa place : un autre numéro, un autre appareil.
        let second = file_name(Kind::Update, 2);
        assert_eq!(read(&second, &path), FileReading::Refused);
        assert_eq!(read_file(&vault, DEVICE_B, &name, &first, &path), FileReading::Refused);
        // Absent ou illisible : pas lu.
        assert_eq!(read(&first, &dir.path().join("absent")), FileReading::Unknown);
        // Écrit par une version plus récente : pas lu.
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 2, DEVICE_A, "doc", b"?").unwrap();
        let newer = a.own_dir("doc").join(&second);
        std::fs::write(&newer, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        assert_eq!(read(&second, &newer), FileReading::Unknown);
        // Abîmé : refusé.
        let mut bytes = std::fs::read(&path).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&path, &bytes).unwrap();
        assert_eq!(read(&first, &path), FileReading::Refused);
        // #662 : des zéros à sa taille, il n'est pas téléchargé : pas lu, jamais refusé. Vide, il
        // reste refusé (écriture interrompue).
        std::fs::write(&path, vec![0u8; bytes.len()]).unwrap();
        assert_eq!(read(&first, &path), FileReading::NotDownloaded);
        std::fs::write(&path, []).unwrap();
        assert_eq!(read(&first, &path), FileReading::Refused);
    }

    #[test]
    fn newer_files_stop_the_reading_and_are_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        assert_eq!(a.append("doc", &update("un"), 1).unwrap(), 1);
        // Mise à jour n° 2 écrite par une version plus récente d'Inkoi.
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 2, DEVICE_A, "doc", b"?").unwrap();
        let path = a.own_dir("doc").join(file_name(Kind::Update, 2));
        std::fs::write(&path, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        a.append("doc", &update("trois"), 1).unwrap();

        let b = Journal::new(dir.path(), &vault, DEVICE_B);
        let mut cursors = Cursors::default();
        let read = b.read_remote(&mut cursors).unwrap();
        assert_eq!(read.newer, 1);
        assert_eq!(read.docs.len(), 1);
        assert_eq!(cursors.get(DEVICE_A, &vault.file_name("doc", "doc")), 1);
        // Le compactage ne touche à rien tant qu'il ne sait pas lire ce fichier.
        let policy = CompactPolicy {
            max_updates: 1,
            max_bytes: 0,
        };
        assert_eq!(a.compact("doc", policy, 1).unwrap(), None);
        assert!(path.exists());
    }

    #[test]
    fn invalid_updates_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        assert!(a.append("doc", &[0xff, 0xff, 0xff], 1).is_err());
        assert_eq!(a.own_state("doc").unwrap(), None);
    }

    /// ADR 0020 §7 : les mises à jour d'un document au schéma 2 sont écrites au format 2. Une
    /// version qui ne connaît que le format 1 s'arrête devant elles, sans rien lire ni perdre, et
    /// reprend où elle s'était arrêtée une fois à jour.
    #[test]
    fn an_older_version_stops_before_format_2_and_resumes_once_updated() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        let name = vault.file_name("doc", "doc");
        a.append("doc", &update("avant l'image"), 1).unwrap();
        a.append("doc", &update("image en pièce jointe"), 2).unwrap();
        a.append("doc", &update("suite"), 2).unwrap();
        // Un format inconnu de cette version n'est jamais écrit.
        assert!(a.append("doc", &update("x"), JOURNAL_FORMAT + 1).is_err());
        assert!(a.append("doc", &update("x"), 0).is_err());

        let older = Journal::new(dir.path(), &vault, DEVICE_B).reading_up_to(1);
        let mut cursors = Cursors::default();
        let read = older.read_remote(&mut cursors).unwrap();
        assert_eq!((read.newer, read.unreadable, read.docs.len()), (1, 0, 1));
        assert_eq!(read.docs[0].update, update("avant l'image"));
        assert_eq!(cursors.get(DEVICE_A, &name), 1);
        // Passage suivant, toujours sur la version d'avant : rien de plus, rien de perdu.
        let again = older.read_remote(&mut cursors).unwrap();
        assert_eq!((again.newer, again.docs.len()), (1, 0));
        assert_eq!(cursors.get(DEVICE_A, &name), 1);

        // Mise à jour d'Inkoi sur cet appareil : la lecture reprend après le curseur.
        let updated = Journal::new(dir.path(), &vault, DEVICE_B);
        let read = updated.read_remote(&mut cursors).unwrap();
        assert_eq!((read.newer, read.docs.len()), (0, 1));
        assert_eq!(cursors.get(DEVICE_A, &name), 3);
    }

    /// Un fichier d'un format plus récent n'est pas un défaut du journal, mais il ne le rend pas
    /// lisible pour autant : un trou qui le suit en est un (une version plus récente s'y arrête).
    #[test]
    fn un_format_plus_recent_avant_un_trou_ne_rend_pas_le_journal_lisible() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update("un"), 1).unwrap();
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 2, DEVICE_A, "doc", b"?").unwrap();
        let newer = a.own_dir("doc").join(file_name(Kind::Update, 2));
        std::fs::write(&newer, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        assert!(a.reads_through("doc"), "un format plus récent seul se lit");
        a.append("doc", &update("trois"), 1).unwrap();
        a.append("doc", &update("quatre"), 1).unwrap();
        assert!(a.reads_through("doc"));
        std::fs::remove_file(a.own_dir("doc").join(file_name(Kind::Update, 3))).unwrap();
        assert!(!a.reads_through("doc"), "trou après le format plus récent");
        // Réparé : l'instantané couvre le trou, le fichier plus récent reste.
        let healed = a.heal("doc", |_| Ok(Some((update("tout"), 1)))).unwrap();
        assert_eq!(healed, Healing::Sealed(5));
        assert!(a.reads_through("doc") && newer.exists());
        // Il se lit ; le fichier plus récent, désormais sous l'instantané, est dit (quatrième
        // tour, 3) : rien n'est posé.
        assert_eq!(
            a.heal("doc", |_| panic!("rien à lire")).unwrap(),
            Healing::ReadsPastNewer
        );
    }

    /// L'instantané de réparation prend le format le plus récent du document et des fichiers
    /// lus, comme un compactage : une version d'avant ne lit pas par lui ce qu'elle ne doit pas lire.
    #[test]
    fn l_instantane_de_reparation_garde_le_format_du_journal() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update("avant l'image"), 1).unwrap();
        a.append("doc", &update("image"), 2).unwrap();
        a.append("doc", &update("suite"), 2).unwrap();
        // Le premier fichier perdu : un lecteur ne lit rien avant l'instantané de réparation.
        std::fs::remove_file(a.own_dir("doc").join(file_name(Kind::Update, 1))).unwrap();
        // Le document se dit au format 1 (format oublié ici) : l'instantané prend le format 2
        // des fichiers du journal, même de ceux qu'un lecteur ne lit pas.
        assert_eq!(
            a.heal("doc", |_| Ok(Some((update("tout"), 1)))).unwrap(),
            Healing::Sealed(4)
        );
        let older = Journal::new(dir.path(), &vault, DEVICE_B).reading_up_to(1);
        let mut cursors = Cursors::default();
        let read = older.read_remote(&mut cursors).unwrap();
        assert_eq!((read.newer, read.docs.len()), (1, 0));
        // Pas d'état à poser : rien n'est écrit.
        std::fs::remove_file(a.own_dir("doc").join(file_name(Kind::Snapshot, 4))).unwrap();
        assert_eq!(a.heal("doc", |_| Ok(None)).unwrap(), Healing::Left);
        assert!(!a.own_dir("doc").join(file_name(Kind::Snapshot, 4)).exists());
    }

    /// Mise à jour du texte `t` écrite par le client `client` (des clients distincts : leurs
    /// écritures se réunissent sans se confondre).
    fn update_by(client: u64, text: &str) -> Vec<u8> {
        use yrs::{Doc, Text, Transact};
        let doc = Doc::with_client_id(client);
        let t = doc.get_or_insert_text("t");
        let mut txn = doc.transact_mut();
        t.insert(&mut txn, 0, text);
        txn.encode_update_v1()
    }

    /// Le texte `t` d'une mise à jour.
    fn text_of(update: &[u8]) -> String {
        use yrs::updates::decoder::Decode;
        use yrs::{Doc, GetString, Transact, Update};
        let doc = Doc::new();
        let t = doc.get_or_insert_text("t");
        doc.transact_mut()
            .apply_update(Update::decode_v1(update).unwrap())
            .unwrap();
        let txn = doc.transact();
        t.get_string(&txn)
    }

    /// Relecture de la 575 (2) : l'état local est en retard sur le journal (base restaurée).
    /// L'instantané de réparation réunit l'état local et tout ce qui se lit encore du journal,
    /// au-delà du fichier refusé aussi ; `source` le reçoit, pour que la base le rattrape.
    #[test]
    fn l_instantane_de_reparation_reprend_ce_que_le_journal_porte() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update_by(1, "un "), 1).unwrap();
        a.append("doc", &update_by(2, "deux "), 1).unwrap();
        a.append("doc", &update_by(3, "trois "), 1).unwrap();
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        let mut bytes = std::fs::read(&second).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).unwrap();
        // La base ne connaît que le premier fichier.
        let mut received = None;
        let healed = a
            .heal("doc", |salvaged| {
                received = salvaged.map(text_of);
                Ok(Some((update_by(1, "un "), 1)))
            })
            .unwrap();
        assert_eq!(healed, Healing::Sealed(4));
        let received = received.unwrap();
        assert!(received.contains("trois") && !received.contains("deux"), "{received}");
        // Un lecteur neuf : il bute sur le deuxième fichier, saute à l'instantané et lit tout ce
        // qui se lit encore, même ce que la base de l'auteur n'avait pas.
        let b = Journal::new(dir.path(), &vault, DEVICE_B);
        let read = b.read_remote(&mut Cursors::default()).unwrap();
        assert_eq!(read.unreadable, 0);
        let text = text_of(&read.docs[0].update);
        assert!(text.contains("un") && text.contains("trois"), "{text}");
        assert_eq!(text.matches("trois").count(), 1, "{text}");
        // L'instantané seul le porte : une version d'avant, qui ne lit pas les fichiers laissés
        // sous lui, l'a aussi ; et une réparation suffit (sinon chaque passage en reposerait une).
        assert!(a.reads_through("doc"), "réparé mais toujours à réparer");
        let snapshot = std::fs::read(a.own_dir("doc").join(file_name(Kind::Snapshot, 4))).unwrap();
        let frame = Frame::decode(open(&vault, Kind::Snapshot, &snapshot).unwrap(), JOURNAL_FORMAT).unwrap();
        let alone = text_of(&frame.payload);
        assert!(
            alone.contains("trois"),
            "instantané sans ce que le journal porte : {alone}"
        );
    }

    /// Relecture de la 575, troisième tour (1) : un fichier d'un format plus récent se trouve
    /// au-delà de l'arrêt (écrit par une version plus récente sur ce même appareil, avant un retour
    /// à une base restaurée). Cette version ne sait pas ce qu'un instantané couvrirait : elle ne
    /// répare pas ce journal et ne le compacte pas, et le fichier reste.
    #[test]
    fn un_format_plus_recent_apres_l_arret_n_est_ni_couvert_ni_efface() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update_by(1, "un "), 1).unwrap();
        a.append("doc", &update_by(2, "deux "), 1).unwrap();
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        let mut bytes = std::fs::read(&second).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).unwrap();
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 3, DEVICE_A, "doc", b"?").unwrap();
        let newer = a.own_dir("doc").join(file_name(Kind::Update, 3));
        std::fs::write(&newer, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        a.append("doc", &update_by(4, "quatre "), 1).unwrap();
        assert!(!a.reads_through("doc"));
        assert_eq!(
            a.heal("doc", |_| Ok(Some((update_by(1, "un "), 1)))).unwrap(),
            Healing::Newer
        );
        let policy = CompactPolicy {
            max_updates: 4,
            max_bytes: u64::MAX,
        };
        // Volet compactage : il passe aussi sans le contrôle de `heal` (le fichier refusé au-delà
        // de l'arrêt bloque déjà le compactage) ; seul le volet `heal` prouve la règle.
        for n in 0..40 {
            a.append("doc", &update_by(10 + n, "suite "), 1).unwrap();
            a.compact("doc", policy, 1).unwrap();
        }
        assert!(newer.exists(), "fichier d'un format plus récent effacé");
        assert!(second.exists(), "fichier refusé effacé");
    }

    /// Relecture de la 575, quatrième tour (3) : un fichier d'un format plus récent laissé sous
    /// un instantané (posé par une version d'avant, ou recopié d'un autre dossier). Il ne bloque
    /// pas le compactage, qui ne le supprime pas (il ne l'a pas lu) : le journal reste borné bien
    /// au-delà du seuil. Il est dit : `heal` rend `ReadsPastNewer`, un lecteur le compte une fois.
    #[test]
    fn un_format_plus_recent_sous_un_instantane_est_compte_et_garde() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update_by(1, "un "), 1).unwrap();
        a.append("doc", &update_by(2, "deux "), 1).unwrap();
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        let mut bytes = std::fs::read(&second).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).unwrap();
        let plain = Frame::encode(JOURNAL_FORMAT + 1, Kind::Update, 3, DEVICE_A, "doc", b"?").unwrap();
        let newer = a.own_dir("doc").join(file_name(Kind::Update, 3));
        std::fs::write(&newer, seal(&vault, Kind::Update, &plain).unwrap()).unwrap();
        let kept = std::fs::read(&newer).unwrap();
        let plain = Frame::encode(JOURNAL_FORMAT, Kind::Snapshot, 3, DEVICE_A, "doc", &update_by(1, "un ")).unwrap();
        let snapshot = a.own_dir("doc").join(file_name(Kind::Snapshot, 3));
        std::fs::write(&snapshot, seal(&vault, Kind::Snapshot, &plain).unwrap()).unwrap();
        assert!(a.reads_through("doc"));
        assert_eq!(a.heal("doc", |_| unreachable!()).unwrap(), Healing::ReadsPastNewer);

        let b = Journal::new(dir.path(), &vault, DEVICE_B);
        let mut cursors = Cursors::default();
        assert_eq!(b.read_remote(&mut cursors).unwrap().newer, 1);
        let policy = CompactPolicy {
            max_updates: 4,
            max_bytes: u64::MAX,
        };
        let mut compacted = 0;
        for n in 0..100 {
            a.append("doc", &update_by(10 + n, "suite "), 1).unwrap();
            compacted += usize::from(a.compact("doc", policy, 1).unwrap().is_some());
            // Déjà compté : le curseur l'a dépassé.
            assert_eq!(b.read_remote(&mut cursors).unwrap().newer, 0);
        }
        assert!(compacted >= 20, "compactages : {compacted}");
        let files = std::fs::read_dir(a.own_dir("doc")).unwrap().count();
        assert!(files <= 8, "journal non borné : {files} fichiers");
        assert_eq!(
            std::fs::read(&newer).unwrap(),
            kept,
            "fichier d'un format plus récent touché"
        );
        assert!(second.exists(), "fichier refusé effacé");
        assert_eq!(a.heal("doc", |_| unreachable!()).unwrap(), Healing::ReadsPastNewer);
        let state = text_of(&a.own_state("doc").unwrap().unwrap());
        assert_eq!(state.matches("suite").count(), 100, "{state}");
        let fresh = text_of(
            &Journal::new(dir.path(), &vault, DEVICE_B)
                .read_remote(&mut Cursors::default())
                .unwrap()
                .docs[0]
                .update,
        );
        assert_eq!(fresh, state);
    }

    /// Relecture de la 575, quatrième tour (1) : base restaurée, document encore au format 1 ;
    /// le fichier 3, au format 2, est illisible à l'instant de la réparation (absent ici), qui
    /// pose donc son instantané au format 1. Redevenu lisible, il est lu sous cet instantané : le
    /// compactage qui le reprend (puis le supprime) écrit son instantané au format 2, sans quoi
    /// une version d'avant lirait ce qu'il porte.
    #[test]
    fn un_fichier_lu_sous_l_instantane_garde_son_format_au_compactage() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update_by(1, "un "), 1).unwrap();
        a.append("doc", &update_by(2, "deux "), 1).unwrap();
        a.append("doc", &update_by(3, "image "), 2).unwrap();
        a.append("doc", &update_by(4, "quatre "), 1).unwrap();
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        let mut bytes = std::fs::read(&second).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).unwrap();
        let third = a.own_dir("doc").join(file_name(Kind::Update, 3));
        let away = dir.path().join("ailleurs.enc");
        std::fs::rename(&third, &away).unwrap();
        assert_eq!(
            a.heal("doc", |_| Ok(Some((update_by(1, "un "), 1)))).unwrap(),
            Healing::Sealed(5)
        );
        let format_of = |seq: u64| {
            let data = std::fs::read(a.own_dir("doc").join(file_name(Kind::Snapshot, seq))).unwrap();
            let frame = Frame::decode(open(&vault, Kind::Snapshot, &data).unwrap(), JOURNAL_FORMAT).unwrap();
            (frame.format, text_of(&frame.payload))
        };
        assert_eq!(format_of(5).0, 1);
        std::fs::rename(&away, &third).unwrap();

        let policy = CompactPolicy {
            max_updates: 2,
            max_bytes: u64::MAX,
        };
        a.append("doc", &update_by(10, "suite "), 1).unwrap();
        assert_eq!(a.compact("doc", policy, 1).unwrap(), None);
        a.append("doc", &update_by(11, "suite "), 1).unwrap();
        let compaction = a.compact("doc", policy, 1).unwrap().expect("compactage");
        let (format, text) = format_of(compaction.seq);
        assert!(text.contains("image"), "{text}");
        assert_eq!(
            format, 2,
            "instantané au format 1 avec ce que porte un fichier au format 2"
        );
        assert!(!third.exists(), "lu et repris : supprimé");
        assert!(second.exists(), "fichier refusé effacé");
    }

    /// Relecture de la 575, quatrième tour (4) : un fichier laissé sous l'instantané dépend
    /// d'un fichier refusé (mise à jour Yjs en attente de ce qui la précède). Le test d'inclusion
    /// ne doit pas y voir du nouveau à chaque passage : une réparation, puis plus aucune.
    #[test]
    fn un_fichier_en_attente_d_une_dependance_ne_repare_qu_une_fois() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        let updates = chained(&["un ", "deux ", "trois ", "quatre "]);
        for update in &updates {
            a.append("doc", update, 1).unwrap();
        }
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        let mut bytes = std::fs::read(&second).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&second, &bytes).unwrap();
        let snapshots = || {
            std::fs::read_dir(a.own_dir("doc"))
                .unwrap()
                .flatten()
                .filter(|f| f.file_name().to_string_lossy().starts_with('s'))
                .count()
        };
        // La base restaurée ne connaît que le premier fichier.
        let source = || Ok(Some((updates[0].clone(), 1)));
        assert_eq!(a.heal("doc", |_| source()).unwrap(), Healing::Sealed(5));
        // Les fichiers 3 et 4 attendent le 2 : l'instantané les porte sans les montrer.
        let data = std::fs::read(a.own_dir("doc").join(file_name(Kind::Snapshot, 5))).unwrap();
        let frame = Frame::decode(open(&vault, Kind::Snapshot, &data).unwrap(), JOURNAL_FORMAT).unwrap();
        assert_eq!(text_of(&frame.payload), "un ");
        assert_ne!(
            frame.payload,
            merge(&[updates[0].clone()]).unwrap(),
            "en attente, mais présents"
        );
        for _ in 0..3 {
            assert!(a.reads_through("doc"));
            assert_eq!(a.heal("doc", |_| source()).unwrap(), Healing::ReadsThrough);
            a.append("doc", &update_by(20, "x"), 1).unwrap();
        }
        assert_eq!(snapshots(), 1);
    }

    /// Mises à jour successives d'un même client : chacune dépend de la précédente.
    fn chained(texts: &[&str]) -> Vec<Vec<u8>> {
        use yrs::{Doc, ReadTxn, Text, Transact};
        let doc = Doc::with_client_id(7);
        let t = doc.get_or_insert_text("t");
        texts
            .iter()
            .map(|text| {
                let before = doc.transact().state_vector();
                {
                    let mut txn = doc.transact_mut();
                    let len = t.len(&txn);
                    t.insert(&mut txn, len, text);
                }
                doc.transact().encode_diff_v1(&before)
            })
            .collect()
    }

    /// Un fichier refusé que l'instantané lu ensuite couvre n'est pas un défaut du journal : il
    /// se lit, se compacte, et son auteur en connaît la part (`own_state`).
    #[test]
    fn un_fichier_refuse_couvert_par_un_instantane_ne_compte_plus() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append("doc", &update("un"), 1).unwrap();
        let first = a.own_dir("doc").join(file_name(Kind::Update, 1));
        let mut bytes = std::fs::read(&first).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        std::fs::write(&first, &bytes).unwrap();
        assert!(a.own_state("doc").is_err());
        a.heal("doc", |_| Ok(Some((update("un"), 1)))).unwrap();
        assert_eq!(a.own_state("doc").unwrap(), Some(update("un")));
        let read = Journal::new(dir.path(), &vault, DEVICE_B)
            .read_remote(&mut Cursors::default())
            .unwrap();
        assert_eq!((read.unreadable, read.missing, read.docs.len()), (0, 0, 1));
        a.append("doc", &update("deux"), 1).unwrap();
        let policy = CompactPolicy {
            max_updates: 1,
            max_bytes: 0,
        };
        let compaction = a.compact("doc", policy, 1).unwrap().expect("compacté");
        assert_eq!(compaction.seq, 3);
        // Couvert par l'instantané, mais pas lu : le compactage le laisse à sa place.
        assert!(first.exists(), "fichier refusé effacé au compactage");
        assert_eq!(
            a.own_state("doc").unwrap(),
            Some(merge(&[update("un"), update("deux")]).unwrap())
        );
        // Un fichier refusé au-delà de ce qui se lit compte toujours : rien n'est compacté.
        a.append("doc", &update("quatre"), 1).unwrap();
        a.append("doc", &update("cinq"), 1).unwrap();
        let fourth = a.own_dir("doc").join(file_name(Kind::Update, 4));
        std::fs::write(&fourth, b"abime").unwrap();
        assert!(a.own_state("doc").is_err());
        assert_eq!(a.compact("doc", policy, 1).unwrap(), None);
        assert!(fourth.exists());
    }

    /// Un instantané prend le format le plus récent de ce qu'il fusionne : compacter ne rend pas
    /// lisible par une version d'avant ce qu'elle ne devait pas lire.
    #[test]
    fn a_snapshot_keeps_the_newest_format_it_merges() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        let policy = CompactPolicy {
            max_updates: 1,
            max_bytes: 0,
        };
        // Document au schéma 1 : son instantané reste au format 1.
        a.append("simple", &update("un"), 1).unwrap();
        a.append("simple", &update("deux"), 1).unwrap();
        assert!(a.compact("simple", policy, 1).unwrap().is_some());
        // Document passé au schéma 2 en cours de route.
        a.append("doc", &update("avant"), 1).unwrap();
        a.append("doc", &update("image"), 2).unwrap();
        // Le format du document au moment de compacter est oublié ici (1) : celui des fichiers
        // fusionnés suffit à garder l'instantané au format 2.
        assert!(a.compact("doc", policy, 1).unwrap().is_some());
        // Document passé au format 2 sans rien avoir écrit depuis à ce format (il a fusionné
        // l'image d'un autre appareil) : son instantané est au format 2, celui du document.
        a.append("fusion", &update("avant"), 1).unwrap();
        a.append("fusion", &update("encore avant"), 1).unwrap();
        assert!(a.compact("fusion", policy, 2).unwrap().is_some());
        assert!(a.compact("fusion", policy, JOURNAL_FORMAT + 1).is_err());

        let older = Journal::new(dir.path(), &vault, DEVICE_B).reading_up_to(1);
        let mut cursors = Cursors::default();
        let read = older.read_remote(&mut cursors).unwrap();
        let ids: Vec<&str> = read.docs.iter().map(|d| d.doc_id.as_str()).collect();
        assert_eq!((read.newer, ids), (2, vec!["simple"]));
        assert_eq!(cursors.get(DEVICE_A, &vault.file_name("doc", "doc")), 0);
        assert_eq!(cursors.get(DEVICE_A, &vault.file_name("doc", "fusion")), 0);

        let updated = Journal::new(dir.path(), &vault, DEVICE_B);
        let read = updated.read_remote(&mut cursors).unwrap();
        assert_eq!(
            read.docs.iter().map(|d| d.doc_id.as_str()).collect::<Vec<_>>(),
            ["doc", "fusion"]
        );
        assert_eq!(a.own_state("doc").unwrap(), Some(read.docs[0].update.clone()));
    }

    /// Remplace un fichier par des zéros de même taille : ce que laisse un client de
    /// synchronisation qui a réservé la place du fichier sans en télécharger le contenu (#659).
    fn blank(path: &Path) -> Vec<u8> {
        let bytes = std::fs::read(path).unwrap();
        std::fs::write(path, vec![0u8; bytes.len()]).unwrap();
        bytes
    }

    /// #659 : un fichier non téléchargé arrête la lecture comme un fichier illisible (le curseur
    /// s'arrête devant lui, ce qui le précède est lu), mais il est compté à part ; une fois son
    /// contenu arrivé, la suite se lit au passage suivant.
    #[test]
    fn un_fichier_non_telecharge_arrete_la_lecture_et_se_compte_a_part() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        for update in chained(&["un", " deux", " trois"]) {
            a.append("doc", &update, 1).unwrap();
        }
        let name = vault.file_name("doc", "doc");
        let last = a.own_dir("doc").join(file_name(Kind::Update, 3));
        let bytes = blank(&last);

        let b = Journal::new(dir.path(), &vault, DEVICE_B);
        let mut cursors = Cursors::default();
        let read = b.read_remote(&mut cursors).unwrap();
        assert_eq!(
            (read.not_downloaded, read.unreadable, read.missing, read.newer),
            (1, 0, 0, 0),
            "{read:?}"
        );
        assert_eq!(cursors.get(DEVICE_A, &name), 2);
        let before = read.docs[0].update.clone();
        assert_eq!(text_of(&before), "un deux");
        // Toujours pas là : relu, compté de nouveau, rien de plus n'est lu.
        let again = b.read_remote(&mut cursors).unwrap();
        assert_eq!((again.not_downloaded, again.docs.len()), (1, 0), "{again:?}");
        assert_eq!(cursors.get(DEVICE_A, &name), 2);

        std::fs::write(&last, &bytes).unwrap();
        let arrived = b.read_remote(&mut cursors).unwrap();
        assert_eq!((arrived.not_downloaded, arrived.unreadable), (0, 0), "{arrived:?}");
        assert_eq!(cursors.get(DEVICE_A, &name), 3);
        // La mise à jour reçue prolonge ce qui avait été lu.
        let after = merge(&[before, arrived.docs[0].update.clone()]).unwrap();
        assert_eq!(text_of(&after), "un deux trois");
        // Lu une fois : rien de plus au passage suivant.
        assert!(b.read_remote(&mut cursors).unwrap().docs.is_empty());
    }

    /// #659 : avant de quitter un dossier (M2.5), un fichier du journal non téléchargé compte
    /// parmi les fichiers qui n'ont pas pu être lus, comme avant : ce qu'il porte n'est pas lu.
    #[test]
    fn absorber_compte_un_fichier_non_telecharge_parmi_les_illisibles() {
        use inkoi_core::{NewPage, PageKind, SqliteStore};
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: "Un".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        a.append(&page.id, &update("un"), 1).unwrap();
        blank(&a.own_dir(&page.id).join(file_name(Kind::Update, 1)));
        let store = std::sync::Mutex::new(store);
        let options = crate::SyncOptions {
            root: dir.path(),
            vault: &vault,
            device: DEVICE_B,
            device_name: "B",
            attachments: None,
        };
        let absorbed = crate::absorb_journals(&store, &options).unwrap();
        assert_eq!(absorbed.unreadable, 1, "{absorbed:?}");
        // #662 : il est aussi dit à part, pour ne pas passer pour un fichier abîmé.
        assert_eq!(absorbed.not_downloaded, 1, "{absorbed:?}");
        assert!(absorbed.changed.is_empty());
    }

    /// #659 : un fichier abîmé, tronqué ou vide reste illisible ; seuls des zéros d'une taille non
    /// nulle font un fichier non téléchargé.
    #[test]
    fn un_fichier_abime_tronque_ou_vide_reste_illisible() {
        let (vault, _) = Vault::create_light("phrase").unwrap();
        type Damage = (&'static str, fn(&mut Vec<u8>));
        let damages: [Damage; 4] = [
            ("zéros", |b| b.iter_mut().for_each(|x| *x = 0)),
            ("abîmé", |b| {
                let last = b.len() - 1;
                b[last] ^= 0xff;
            }),
            ("tronqué", |b| b.truncate(b.len() / 2)),
            ("vide", |b| b.clear()),
        ];
        for (label, damage) in damages {
            let dir = tempfile::tempdir().unwrap();
            let a = Journal::new(dir.path(), &vault, DEVICE_A);
            a.append("doc", &update("un"), 1).unwrap();
            let path = a.own_dir("doc").join(file_name(Kind::Update, 1));
            let mut bytes = std::fs::read(&path).unwrap();
            damage(&mut bytes);
            std::fs::write(&path, &bytes).unwrap();
            let read = Journal::new(dir.path(), &vault, DEVICE_B)
                .read_remote(&mut Cursors::default())
                .unwrap();
            let expected = if label == "zéros" { (1, 0) } else { (0, 1) };
            assert_eq!((read.not_downloaded, read.unreadable), expected, "{label} : {read:?}");
            assert!(read.docs.is_empty(), "{label}");
        }
    }

    /// #659 : un fichier qui se déchiffre mais dont la trame ne se lit pas, ou qui n'est pas à sa
    /// place (copié sous un autre numéro), reste illisible : il a un contenu, ce n'est pas un
    /// fichier non téléchargé.
    #[test]
    fn un_fichier_dechiffre_mais_mal_forme_ou_deplace_reste_illisible() {
        let (vault, _) = Vault::create_light("phrase").unwrap();
        for label in ["trame", "déplacé"] {
            let dir = tempfile::tempdir().unwrap();
            let a = Journal::new(dir.path(), &vault, DEVICE_A);
            for update in chained(&["un", " deux"]) {
                a.append("doc", &update, 1).unwrap();
            }
            let bytes = if label == "trame" {
                seal(&vault, Kind::Update, b"pas une trame").unwrap()
            } else {
                std::fs::read(a.own_dir("doc").join(file_name(Kind::Update, 1))).unwrap()
            };
            std::fs::write(a.own_dir("doc").join(file_name(Kind::Update, 2)), &bytes).unwrap();
            let mut cursors = Cursors::default();
            let read = Journal::new(dir.path(), &vault, DEVICE_B)
                .read_remote(&mut cursors)
                .unwrap();
            assert_eq!((read.not_downloaded, read.unreadable), (0, 1), "{label} : {read:?}");
            assert_eq!(cursors.get(DEVICE_A, &vault.file_name("doc", "doc")), 1, "{label}");
        }
    }

    /// #659 : un fichier du journal dont la lecture échoue sans que le système le dise sans données
    /// (ici, un dossier à sa place : rien ne dépend des droits) reste illisible. Le dire « pas
    /// encore téléchargé » ferait annoncer à tort que rien n'est perdu.
    #[test]
    fn une_lecture_en_echec_sans_fichier_sans_donnees_reste_illisible() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        for update in chained(&["un", " deux"]) {
            a.append("doc", &update, 1).unwrap();
        }
        let second = a.own_dir("doc").join(file_name(Kind::Update, 2));
        std::fs::remove_file(&second).unwrap();
        std::fs::create_dir(&second).unwrap();
        assert!(std::fs::read(&second).is_err());
        let mut cursors = Cursors::default();
        let read = Journal::new(dir.path(), &vault, DEVICE_B)
            .read_remote(&mut cursors)
            .unwrap();
        assert_eq!((read.not_downloaded, read.unreadable), (0, 1), "{read:?}");
        assert_eq!(cursors.get(DEVICE_A, &vault.file_name("doc", "doc")), 1);
    }

    /// #659 : le journal d'un autre appareil dont un fichier n'est pas téléchargé ne se lit pas
    /// d'un bout à l'autre ; la réparation des pages touchées par #635 attend (`others_clients`).
    /// Un fichier de cet appareil qui ne l'est pas n'est ni fusionné ni supprimé au compactage.
    #[test]
    fn un_fichier_non_telecharge_n_est_pas_un_trou_definitif() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        for update in chained(&["un", " deux"]) {
            a.append("doc", &update, 1).unwrap();
        }
        let first = a.own_dir("doc").join(file_name(Kind::Update, 1));
        let bytes = blank(&first);
        let b = Journal::new(dir.path(), &vault, DEVICE_B);
        assert_eq!(b.others_clients("doc"), None);
        // Côté de son auteur : rien n'est compacté ni supprimé tant qu'il ne se lit pas.
        let policy = CompactPolicy {
            max_updates: 1,
            max_bytes: 1,
        };
        assert_eq!(a.compact("doc", policy, 1).unwrap(), None);
        assert!(a.own_state("doc").is_err());
        assert_eq!(std::fs::read_dir(a.own_dir("doc")).unwrap().count(), 2);

        std::fs::write(&first, &bytes).unwrap();
        assert_eq!(b.others_clients("doc"), Some([7].into()));
        assert!(a.compact("doc", policy, 1).unwrap().is_some());
    }

    /// #659 : un fichier non téléchargé qu'un instantané lu couvre ne compte pas : un lecteur l'a
    /// dépassé sans rien perdre, comme un fichier refusé.
    #[test]
    fn un_fichier_non_telecharge_couvert_par_un_instantane_ne_compte_pas() {
        let dir = tempfile::tempdir().unwrap();
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let a = Journal::new(dir.path(), &vault, DEVICE_A);
        for update in chained(&["un", " deux"]) {
            a.append("doc", &update, 1).unwrap();
        }
        let first = a.own_dir("doc").join(file_name(Kind::Update, 1));
        let bytes = std::fs::read(&first).unwrap();
        let policy = CompactPolicy {
            max_updates: 1,
            max_bytes: 1,
        };
        assert!(a.compact("doc", policy, 1).unwrap().is_some());
        // Reste d'un compactage, recopié sans son contenu.
        std::fs::write(&first, vec![0u8; bytes.len()]).unwrap();
        let read = Journal::new(dir.path(), &vault, DEVICE_B)
            .read_remote(&mut Cursors::default())
            .unwrap();
        assert_eq!((read.not_downloaded, read.unreadable), (0, 0), "{read:?}");
        assert_eq!(text_of(&read.docs[0].update), "un deux");
    }
}
