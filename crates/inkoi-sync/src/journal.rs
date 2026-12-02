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

use std::collections::{BTreeMap, HashSet};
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
///
/// Chaque fichier porte le format que demande son document : un document au schéma 1 reste
/// écrit au format 1, lisible par toutes les versions.
pub const JOURNAL_FORMAT: u16 = 2;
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
    /// Fichiers illisibles (copie en cours, modifiés, déplacés) : relus au passage suivant.
    pub unreadable: usize,
    /// Journaux arrêtés devant un fichier d'un format plus récent (mise à jour d'Inkoi attendue).
    pub newer: usize,
    /// Journaux arrêtés devant un trou (mise à jour pas encore arrivée).
    pub missing: usize,
    /// Fichiers déchiffrés.
    pub files_read: usize,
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
}

/// Lit le fichier `file` du journal de `device` pour le document rangé sous `name`. Sert à
/// comparer deux dossiers par leur contenu (M2.5) : un numéro ne dit rien d'un dossier à
/// l'autre, il vient du dossier où le fichier a été écrit.
pub(crate) fn read_file(vault: &Vault, device: &str, name: &str, file: &str, path: &Path) -> FileReading {
    let Some((kind, seq)) = parse_name(file) else {
        return FileReading::Unknown;
    };
    let Ok(data) = std::fs::read(path) else {
        return FileReading::Unknown;
    };
    let Ok(plain) = open(vault, kind, &data) else {
        return FileReading::Refused;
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
}

pub(crate) fn readable(root: &Path, vault: &Vault, device: &str, name: &str) -> Readable {
    let journal = Journal::new(root, vault, device);
    let log = journal.read_log(device, name, &journal.device_dir(device).join(name), 0);
    let order: Vec<String> = log.read.iter().map(|&(kind, seq)| file_name(kind, seq)).collect();
    Readable {
        files: order.iter().cloned().collect(),
        order,
        updates: log.updates,
    }
}

/// Ce que les journaux de `root` contiennent du document rangé sous `name`, tous appareils
/// confondus, **tel qu'un lecteur le lit** ([`readable`]) : ce qui suit un trou n'y est pas.
/// `None` : rien ne s'en lit.
pub(crate) fn folder_state(root: &Path, vault: &Vault, name: &str) -> Option<Vec<u8>> {
    let mut updates = Vec::new();
    for device in std::fs::read_dir(root.join(DEVICES_DIR)).ok()?.flatten() {
        let device_name = device.file_name();
        let Some(device_id) = device_name.to_str().filter(|d| is_device_id(d)) else {
            continue;
        };
        updates.extend(readable(root, vault, device_id, name).updates);
    }
    match updates.is_empty() {
        true => None,
        false => merge(&updates).ok(),
    }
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
    Unreadable,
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
    unreadable: usize,
    newer: bool,
    missing: bool,
    files_read: usize,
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

    /// Le journal de cet appareil pour ce document se lit-il d'un bout à l'autre, depuis le
    /// début : sans trou, sans fichier refusé qu'aucun instantané ne couvre, jusqu'à son dernier
    /// numéro ? Sinon, un lecteur s'arrête avant, et ce que l'appareil y écrit ensuite n'est lu de
    /// personne (M2.5). Un journal vide se lit ; un fichier d'un format plus récent n'est pas un
    /// défaut de ce journal (une version plus récente le lit).
    pub fn reads_through(&self, doc_id: &str) -> bool {
        let dir = self.own_dir(doc_id);
        let last = Listing::read(&dir).last();
        if last == 0 {
            return true;
        }
        let name = self.vault.file_name("doc", doc_id);
        let log = self.read_log(self.device, &name, &dir, 0);
        log.newer || log.seq >= last
    }

    /// Pose un instantané de `state` (tout le document, encodage v1) au numéro suivant du journal
    /// de cet appareil. Il couvre tout ce qui le précède : un lecteur arrêté devant un trou ou un
    /// fichier refusé lit l'instantané le plus récent qui le couvre, puis la suite (M2.5). Rien
    /// n'est supprimé ni remplacé. Renvoie son numéro.
    pub fn seal_snapshot(&self, doc_id: &str, state: &[u8], format: u16) -> Result<u64> {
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
        // Supprimés : tout ce que couvre le nouvel instantané (y compris les restes d'un
        // compactage interrompu), jamais un fichier plus récent.
        let mut removed = 0;
        let covered = listing
            .updates
            .range(..=log.seq)
            .chain(listing.snapshots.range(..log.seq));
        for (_, (path, _)) in covered {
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
                result.unreadable += log.unreadable;
                result.newer += usize::from(log.newer);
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
    fn read_log(&self, device: &str, name: &str, dir: &Path, cursor: u64) -> LogRead {
        let mut log = LogRead {
            seq: cursor,
            ..LogRead::default()
        };
        let listing = Listing::read(dir);
        let last = listing.last();
        if last <= cursor {
            return log;
        }
        // Fichiers refusés, comptés une fois même si l'on repasse devant.
        let mut refused: HashSet<(Kind, u64)> = HashSet::new();
        'walk: while log.seq < last {
            let next = log.seq + 1;
            let mut step_refused = false;
            if let Some((path, _)) = listing.updates.get(&next) {
                match self.read_file(device, name, &mut log, Kind::Update, next, path) {
                    Ok(()) => continue,
                    Err(Refusal::Newer) => {
                        log.newer = true;
                        break;
                    }
                    Err(Refusal::Unreadable) => {
                        refused.insert((Kind::Update, next));
                        step_refused = true;
                    }
                }
            }
            // Mise à jour absente ou illisible : l'instantané le plus récent qui la couvre.
            for (&seq, (path, _)) in listing.snapshots.range(next..).rev() {
                match self.read_file(device, name, &mut log, Kind::Snapshot, seq, path) {
                    Ok(()) => continue 'walk,
                    Err(Refusal::Newer) => {
                        log.newer = true;
                        break 'walk;
                    }
                    Err(Refusal::Unreadable) => {
                        refused.insert((Kind::Snapshot, seq));
                        step_refused = true;
                    }
                }
            }
            log.missing = !step_refused;
            break;
        }
        log.unreadable = refused.len();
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
        let data = std::fs::read(path).map_err(|_| Refusal::Unreadable)?;
        log.files_read += 1;
        let plain = open(self.vault, kind, &data).map_err(|_| Refusal::Unreadable)?;
        let frame = Frame::decode(plain, self.known).map_err(|_| Refusal::Unreadable)?;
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
            return Err(Refusal::Unreadable);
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
        std::fs::write(&path, bytes).unwrap();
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
}
