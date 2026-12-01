//! Déplacer ou copier le coffre, sans en créer un nouveau (M2.5, #514).
//!
//! Le coffre est un dossier : le déplacer, c'est le **copier** ailleurs, contrôler la copie, puis
//! relier l'appareil au nouveau dossier (ce dernier pas est un réglage local, tenu par
//! l'application). Aucun fichier du coffre ne change de forme : ni l'en-tête, ni les dossiers des
//! appareils. L'appareil garde son identifiant, sa clé et son état de synchronisation, qui ne
//! désigne les fichiers que par leur chemin dans le coffre.
//!
//! - [`inspect_destination`] : ce que contient le dossier visé (rien, ce coffre, un autre coffre,
//!   autre chose).
//! - [`copy_vault`] : copie contrôlée. Elle se fait dans un dossier d'attente caché, à côté de la
//!   destination, mis en place d'un seul geste une fois contrôlé : un arrêt en cours de route ne
//!   laisse jamais un coffre incomplet là où l'on en attend un.
//! - [`carry_own_files`] : « changer de dossier sans copier ». Ce que cet appareil a écrit dans
//!   son dossier courant et que la destination n'a pas y est recopié, dans son seul dossier
//!   d'appareil.
//! - [`uncovered_files`] et [`remove_vault`] : l'ancien dossier n'est retiré qu'à la demande, et
//!   seulement si le nouveau contient tout ce qu'il contient.
//!
//! Rien ici ne lit ni n'écrit la phrase secrète ; la clé ne sert qu'à relire le texte de contrôle
//! de l'en-tête, et rien de plus n'est écrit en clair.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::Serialize;

use crate::crypto::Vault;
use crate::engine::{is_device_id, read_header, DEVICES_DIR, HEADER_FILE, RENAMED_HEADER_FILE};
use crate::error::{Result, SyncError};
use crate::foreign::ignored;
use crate::journal::{parse_name, Kind, DOCS_DIR};

/// Préfixe du dossier d'attente d'une copie en cours, suivi de 32 chiffres hexadécimaux. Caché :
/// les lecteurs du coffre et l'inventaire des fichiers étrangers l'ignorent.
pub const STAGING_PREFIX: &str = ".inkoi-copie-";
/// Marge ajoutée à la taille du coffre pour la place libre à trouver, en plus d'un bloc par fichier.
const SPACE_MARGIN: u64 = 1024 * 1024;
/// Place perdue par fichier sur le support (dernier bloc incomplet).
const BLOCK: u64 = 4096;
/// Les dates de certains supports (FAT) sont arrondies à deux secondes.
const DATE_SLACK: Duration = Duration::from_secs(2);
/// Chemins gardés pour dire ce que le nouveau dossier n'a pas.
const SAMPLE: usize = 20;

/// Ce que contient un dossier de destination.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Destination {
    /// Absent ou vide (fichiers cachés et du système mis à part) : on peut y copier le coffre.
    Free,
    /// Il contient déjà ce coffre (même identifiant) : on peut s'y relier sans copier.
    SameVault,
    /// Il contient un autre coffre.
    OtherVault,
    /// Il contient autre chose, ou un en-tête illisible.
    Occupied,
}

/// Regarde la destination sans rien y écrire. L'identifiant du coffre suffit ici ; la clé le
/// confirme au moment d'agir ([`verify_vault`]).
pub fn inspect_destination(dest: &Path, vault_id: &str) -> Result<Destination> {
    match read_header(dest) {
        Ok(Some(header)) if header.vault == vault_id => return Ok(Destination::SameVault),
        Ok(Some(_)) => return Ok(Destination::OtherVault),
        Err(SyncError::NotAVault) => return Ok(Destination::Occupied),
        Err(e) => return Err(e),
        Ok(None) => {}
    }
    match std::fs::read_dir(dest) {
        Ok(entries) => {
            for entry in entries {
                if !ignored(&entry?.file_name().to_string_lossy()) {
                    return Ok(Destination::Occupied);
                }
            }
            Ok(Destination::Free)
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Destination::Free),
        // Un fichier à la place du dossier.
        Err(_) if dest.is_file() => Ok(Destination::Occupied),
        Err(e) => Err(e.into()),
    }
}

/// `dir` contient bien ce coffre : même identifiant, texte de contrôle relu avec la clé.
pub fn verify_vault(dir: &Path, vault: &Vault) -> Result<()> {
    let header = read_header(dir)?.ok_or(SyncError::NotAVault)?;
    if header.vault != vault.id() {
        return Err(SyncError::VaultDifferent);
    }
    Vault::from_key(&header, &vault.master_key()).map_err(|e| match e {
        SyncError::WrongPassphrase => SyncError::VaultDifferent,
        other => other,
    })?;
    Ok(())
}

/// Avancement d'une copie.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyProgress {
    pub files_done: u64,
    pub files_total: u64,
    pub bytes_done: u64,
    pub bytes_total: u64,
    /// Tout est copié : la copie est relue.
    pub verifying: bool,
}

/// Étapes d'une copie, annoncées à [`CopyHooks::step`] : les essais s'en servent pour simuler un
/// support retiré (erreur) ou un arrêt brutal (panique, sans le nettoyage).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CopyStep {
    /// Dossier d'attente créé, rien de copié.
    Started,
    /// Avant le fichier n° `n` (à partir de 0).
    File(u64),
    /// Tout est copié, en-tête compris ; rien n'est encore contrôlé.
    Copied,
    /// Copie contrôlée, pas encore mise en place.
    Verified,
    /// Copie en place : la destination est un coffre complet. Une erreur rendue ici ne défait
    /// plus rien.
    Placed,
}

/// Ce que l'appelant branche sur une copie. [`CopyHooks::default`] ne fait rien de plus que lire
/// la place libre du système.
pub struct CopyHooks<'a> {
    pub progress: &'a (dyn Fn(CopyProgress) + Sync),
    /// Annulation demandée : lue entre deux morceaux de fichier.
    pub cancelled: &'a (dyn Fn() -> bool + Sync),
    /// Octets libres du support qui porte ce dossier.
    pub free_space: &'a (dyn Fn(&Path) -> std::io::Result<u64> + Sync),
    pub step: &'a (dyn Fn(CopyStep) -> Result<()> + Sync),
}

impl Default for CopyHooks<'static> {
    fn default() -> Self {
        Self {
            progress: &|_| {},
            cancelled: &|| false,
            free_space: &|dir| fs4::available_space(dir),
            step: &|_| Ok(()),
        }
    }
}

/// Résultat d'une copie contrôlée.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyReport {
    pub files: u64,
    pub bytes: u64,
}

/// Fichiers d'un dossier, en chemins relatifs, avec leur taille. Fichiers cachés (temporaires
/// d'Inkoi, dossiers de service des outils de synchronisation) et fichiers du système mis à part ;
/// tout le reste est pris, même ce que cette version ne connaît pas : un fichier écrit par une
/// version plus récente d'Inkoi fait partie du coffre.
fn walk(root: &Path) -> Result<BTreeMap<PathBuf, u64>> {
    fn visit(dir: &Path, base: &Path, found: &mut BTreeMap<PathBuf, u64>) -> Result<()> {
        for entry in std::fs::read_dir(dir)? {
            let entry = entry?;
            let name = entry.file_name();
            if ignored(&name.to_string_lossy()) {
                continue;
            }
            let kind = entry.file_type()?;
            let relative = base.join(&name);
            if kind.is_dir() {
                visit(&entry.path(), &relative, found)?;
            } else if kind.is_file() {
                found.insert(relative, entry.metadata()?.len());
            }
            // Lien symbolique : jamais suivi, un coffre n'en contient pas.
        }
        Ok(())
    }
    let mut found = BTreeMap::new();
    visit(root, Path::new(""), &mut found)?;
    Ok(found)
}

fn is_header(relative: &Path) -> bool {
    relative == Path::new(HEADER_FILE) || relative == Path::new(RENAMED_HEADER_FILE)
}

/// Chemin sans `.` ni `..`, résolu sur le plus long ancêtre qui existe (la destination peut ne pas
/// exister encore).
fn resolved(path: &Path) -> PathBuf {
    let mut missing = Vec::new();
    let mut current = path.to_path_buf();
    loop {
        if let Ok(real) = current.canonicalize() {
            return missing.iter().rev().fold(real, |path, name| path.join(name));
        }
        match (current.parent(), current.file_name()) {
            (Some(parent), Some(name)) => {
                missing.push(name.to_owned());
                current = parent.to_path_buf();
            }
            _ => return path.to_path_buf(),
        }
    }
}

/// Deux dossiers distincts, dont aucun ne contient l'autre.
fn distinct(a: &Path, b: &Path) -> Result<()> {
    let (a, b) = (resolved(a), resolved(b));
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err(SyncError::SameFolder);
    }
    Ok(())
}

/// Les deux chemins désignent-ils le même dossier ?
pub fn same_folder(a: &Path, b: &Path) -> bool {
    resolved(a) == resolved(b)
}

fn is_staging(name: &str) -> bool {
    name.strip_prefix(STAGING_PREFIX)
        .is_some_and(|rest| rest.len() == 32 && rest.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Retire les dossiers d'attente laissés par une copie arrêtée net (application fermée, support
/// retiré). Seuls les dossiers à ce nom, créés par [`copy_vault`], sont visés.
fn clear_stale(parent: &Path) {
    let Ok(entries) = std::fs::read_dir(parent) else { return };
    for entry in entries.flatten() {
        if is_staging(&entry.file_name().to_string_lossy()) && entry.file_type().is_ok_and(|t| t.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Place à trouver pour `files` fichiers pesant `bytes` octets.
fn room_needed(files: u64, bytes: u64) -> u64 {
    bytes + files * BLOCK + SPACE_MARGIN
}

/// Copie `from` vers `to` par morceaux, en gardant sa date de modification : l'état de
/// synchronisation reconnaît un fichier déjà lu à sa date et à sa taille. Renvoie les octets écrits.
fn copy_file(from: &Path, to: &Path, buffer: &mut [u8], mut each: impl FnMut(u64) -> Result<()>) -> Result<u64> {
    let mut input = File::open(from)?;
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut output = File::create(to)?;
    let mut written = 0u64;
    loop {
        let read = input.read(buffer)?;
        if read == 0 {
            break;
        }
        output.write_all(&buffer[..read])?;
        written += read as u64;
        each(read as u64)?;
    }
    if let Ok(modified) = input.metadata().and_then(|m| m.modified()) {
        let _ = output.set_modified(modified);
    }
    // Sur le support avant de dire la copie faite ; un système de fichiers qui ne sait pas
    // vider ses tampons à la demande ne bloque pas.
    match output.sync_all() {
        Err(e)
            if !matches!(
                e.kind(),
                std::io::ErrorKind::Unsupported | std::io::ErrorKind::InvalidInput
            ) =>
        {
            Err(e.into())
        }
        _ => Ok(written),
    }
}

/// Copie contrôlée du coffre `source` vers `dest`, qui doit être libre ([`Destination::Free`]).
///
/// 1. `source` est relu avec la clé : c'est bien ce coffre ;
/// 2. la place libre de la destination est vérifiée avant d'écrire quoi que ce soit ;
/// 3. les fichiers sont copiés dans un dossier d'attente caché à côté de `dest`, les en-têtes en
///    dernier ;
/// 4. la copie est contrôlée : en-tête et texte de contrôle relus avec la clé, nombre et taille
///    des fichiers comparés à ce qui a été lu ;
/// 5. le dossier d'attente prend la place de `dest`.
///
/// Erreur ou annulation : le dossier d'attente est retiré, `source` n'a pas été touché. Un support
/// disparu ne se nettoie pas : la copie suivante au même endroit retire ce qu'il en reste.
pub fn copy_vault(source: &Path, dest: &Path, vault: &Vault, hooks: &CopyHooks) -> Result<CopyReport> {
    verify_vault(source, vault)?;
    distinct(source, dest)?;
    match inspect_destination(dest, vault.id())? {
        Destination::Free => {}
        Destination::SameVault | Destination::OtherVault => return Err(SyncError::VaultExists),
        Destination::Occupied => return Err(SyncError::DestinationNotEmpty),
    }
    let parent = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or(SyncError::DestinationNotEmpty)?;
    std::fs::create_dir_all(parent)?;
    clear_stale(parent);

    let manifest = walk(source)?;
    let total: u64 = manifest.values().sum();
    let needed = room_needed(manifest.len() as u64, total);
    // Place que le système ne sait pas dire (certains partages réseau) : la copie échoue alors
    // d'elle-même si elle manque, et le dossier d'attente est retiré.
    if let Ok(available) = (hooks.free_space)(parent) {
        if available < needed {
            return Err(SyncError::NoRoom { needed, available });
        }
    }

    let staging = parent.join(format!("{STAGING_PREFIX}{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir(&staging)?;
    let done = fill(source, &staging, dest, vault, manifest, total, hooks);
    if done.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    done
}

fn fill(
    source: &Path,
    staging: &Path,
    dest: &Path,
    vault: &Vault,
    manifest: BTreeMap<PathBuf, u64>,
    total: u64,
    hooks: &CopyHooks,
) -> Result<CopyReport> {
    (hooks.step)(CopyStep::Started)?;
    let mut progress = CopyProgress {
        files_total: manifest.len() as u64,
        bytes_total: total,
        ..CopyProgress::default()
    };
    (hooks.progress)(progress);
    // En-têtes en dernier : tant qu'ils manquent, ce dossier n'est un coffre pour personne.
    let (headers, others): (Vec<&PathBuf>, Vec<&PathBuf>) = manifest.keys().partition(|path| is_header(path));
    let mut copied = BTreeMap::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    for (index, relative) in others.into_iter().chain(headers).enumerate() {
        (hooks.step)(CopyStep::File(index as u64))?;
        let written = copy_file(&source.join(relative), &staging.join(relative), &mut buffer, |read| {
            progress.bytes_done += read;
            (hooks.progress)(progress);
            if (hooks.cancelled)() {
                return Err(SyncError::Cancelled);
            }
            Ok(())
        });
        match written {
            Ok(written) => {
                copied.insert(relative.clone(), written);
            }
            // Retiré entre-temps par un autre appareil (journal compacté, pièce jointe retirée) :
            // il ne fait plus partie du coffre. Un en-tête qui disparaît, si : la copie échoue.
            Err(SyncError::Io(e))
                if e.kind() == std::io::ErrorKind::NotFound
                    && !is_header(relative)
                    && !source.join(relative).exists()
                    && source.is_dir() =>
            {
                let _ = std::fs::remove_file(staging.join(relative));
            }
            Err(e) => return Err(e),
        }
        progress.files_done += 1;
        (hooks.progress)(progress);
    }
    (hooks.step)(CopyStep::Copied)?;

    progress.verifying = true;
    (hooks.progress)(progress);
    verify_vault(staging, vault)?;
    let found = walk(staging)?;
    if found != copied {
        return Err(SyncError::CopyMismatch(first_difference(&copied, &found)));
    }
    (hooks.step)(CopyStep::Verified)?;
    place(staging, dest)?;
    (hooks.step)(CopyStep::Placed)?;
    Ok(CopyReport {
        files: copied.len() as u64,
        bytes: copied.values().sum(),
    })
}

/// Premier écart entre ce qui a été copié et ce qui est relu, pour le message d'erreur.
fn first_difference(copied: &BTreeMap<PathBuf, u64>, found: &BTreeMap<PathBuf, u64>) -> String {
    let differs = copied
        .iter()
        .find(|(path, size)| found.get(*path) != Some(size))
        .map(|(path, _)| path)
        .or_else(|| found.keys().find(|path| !copied.contains_key(*path)));
    match differs {
        Some(path) => format!(
            "{} ({} fichiers copiés, {} relus)",
            path.display(),
            copied.len(),
            found.len()
        ),
        None => format!("{} fichiers copiés, {} relus", copied.len(), found.len()),
    }
}

/// Met le dossier d'attente à la place de `dest`. Destination absente : un seul renommage. Si elle
/// existe (vide, fichiers cachés mis à part : `.DS_Store`, dossier de service d'un outil de
/// synchronisation), son contenu n'est pas touché : les entrées du dossier d'attente y sont
/// déplacées une à une, en-têtes en dernier.
fn place(staging: &Path, dest: &Path) -> Result<()> {
    if !dest.exists() {
        std::fs::rename(staging, dest)?;
        return Ok(());
    }
    let mut entries: Vec<PathBuf> = std::fs::read_dir(staging)?
        .map(|entry| entry.map(|e| PathBuf::from(e.file_name())))
        .collect::<std::io::Result<_>>()?;
    entries.sort_by_key(|name| is_header(name));
    for name in entries {
        let target = dest.join(&name);
        if target.exists() {
            return Err(SyncError::DestinationNotEmpty);
        }
        std::fs::rename(staging.join(&name), target)?;
    }
    let _ = std::fs::remove_dir(staging);
    Ok(())
}

/// Ce qu'un changement de dossier a recopié du dossier courant de l'appareil.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Carried {
    /// Fichiers de cet appareil recopiés dans le nouveau dossier.
    pub files: u64,
    /// Le dossier courant n'était plus lisible (retiré, lecteur absent) : rien à comparer.
    pub source_missing: bool,
}

/// « Changer de dossier sans copier » : `new` contient déjà ce coffre (déplacé par l'outil de
/// synchronisation, copié à la main ou par un autre appareil). Ce que cet appareil a écrit dans
/// son dossier d'appareil de `current`, et que `new` n'a pas ou n'a pas à l'identique, y est
/// recopié : une copie faite avant ses dernières écritures les ignore, et son état de
/// synchronisation, lui, les tient pour publiées.
///
/// Rien n'est retiré de `new`, et rien n'y est écrit hors de `devices/<appareil>/` : la règle
/// « un appareil n'écrit que dans son dossier » tient. Les pièces jointes qui manqueraient sont
/// renvoyées par le passage suivant (union des dossiers).
pub fn carry_own_files(current: &Path, new: &Path, vault: &Vault, device: &str) -> Result<Carried> {
    if !is_device_id(device) {
        return Err(SyncError::Corrupt(format!(
            "identifiant d'appareil invalide : {device}"
        )));
    }
    verify_vault(new, vault)?;
    if same_folder(current, new) {
        return Ok(Carried::default());
    }
    distinct(current, new)?;
    // L'ancien dossier a disparu, ou n'est plus ce coffre : rien à en reprendre.
    if !matches!(read_header(current), Ok(Some(header)) if header.vault == vault.id()) {
        return Ok(Carried {
            files: 0,
            source_missing: true,
        });
    }
    let own = Path::new(DEVICES_DIR).join(device);
    let files = match walk(&current.join(&own)) {
        Ok(files) => files,
        Err(SyncError::Io(e)) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
        Err(e) => return Err(e),
    };
    let mut carried = 0;
    let mut buffer = vec![0u8; 1024 * 1024];
    for (relative, size) in files {
        let from = current.join(&own).join(&relative);
        let to = new.join(&own).join(&relative);
        let same = to.metadata().is_ok_and(|meta| meta.is_file() && meta.len() == size)
            && std::fs::read(&from)? == std::fs::read(&to)?;
        if same {
            continue;
        }
        // Écriture atomique, comme toute écriture du coffre : fichier temporaire, puis renommage.
        let name = to
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let temp = to.with_file_name(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
        let moved = copy_file(&from, &temp, &mut buffer, |_| Ok(())).and_then(|_| Ok(std::fs::rename(&temp, &to)?));
        if let Err(e) = moved {
            let _ = std::fs::remove_file(&temp);
            return Err(e);
        }
        carried += 1;
    }
    Ok(Carried {
        files: carried,
        source_missing: false,
    })
}

/// Fichiers de l'ancien dossier que le nouveau n'a pas.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Uncovered {
    pub total: usize,
    /// Les premiers, en chemins relatifs au coffre.
    pub sample: Vec<String>,
}

fn modified(path: &Path) -> Option<SystemTime> {
    path.metadata().and_then(|m| m.modified()).ok()
}

/// Le journal d'un document a-t-il, dans `dir`, un instantané qui couvre le numéro `seq` ?
fn snapshot_covers(dir: &Path, seq: u64) -> bool {
    std::fs::read_dir(dir).is_ok_and(|entries| {
        entries.flatten().any(|entry| {
            matches!(
                parse_name(&entry.file_name().to_string_lossy()),
                Some((Kind::Snapshot, covered)) if covered >= seq
            )
        })
    })
}

/// Fichier du journal d'un document (`devices/<appareil>/docs/<nom>/<fichier>`) : son numéro.
fn journal_seq(relative: &Path) -> Option<u64> {
    let parts: Vec<_> = relative
        .components()
        .map(|part| match part {
            Component::Normal(name) => name.to_str(),
            _ => None,
        })
        .collect::<Option<_>>()?;
    match parts.as_slice() {
        [devices, _, docs, _, file] if *devices == DEVICES_DIR && *docs == DOCS_DIR => {
            parse_name(file).map(|(_, seq)| seq)
        }
        _ => None,
    }
}

/// Ce que `old` contient et que `new` n'a pas : un autre appareil écrit peut-être encore dans
/// l'ancien dossier, qu'il ne faut alors pas retirer. Un fichier de `old` est couvert quand `new`
/// l'a, au moins aussi récent (les fichiers copiés gardent leur date ; un fichier réécrit depuis
/// dans `new` est plus récent), ou quand c'est un fichier de journal qu'un instantané de `new`
/// couvre (journal compacté depuis). Lecture seule.
pub fn uncovered_files(old: &Path, new: &Path) -> Result<Uncovered> {
    let mut missing = Uncovered::default();
    for (relative, size) in walk(old)? {
        let there = new.join(&relative);
        let covered = match there.metadata() {
            Ok(meta) if meta.is_file() => match (modified(&old.join(&relative)), meta.modified().ok()) {
                (Some(before), Some(after)) => after >= before || (meta.len() == size && after + DATE_SLACK >= before),
                _ => meta.len() == size,
            },
            _ => journal_seq(&relative).is_some_and(|seq| there.parent().is_some_and(|dir| snapshot_covers(dir, seq))),
        };
        if !covered {
            missing.total += 1;
            if missing.sample.len() < SAMPLE {
                missing.sample.push(relative.to_string_lossy().replace('\\', "/"));
            }
        }
    }
    Ok(missing)
}

/// Ce qu'a fait [`remove_vault`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub files: u64,
    /// Le dossier contient encore autre chose (dossier de service d'un outil de synchronisation,
    /// fichier posé à la main) : il est resté en place.
    pub folder_kept: bool,
}

/// Retire l'ancien dossier du coffre, à la demande de l'utilisateur et après sa confirmation.
///
/// Refusé, sans rien retirer, si `new` n'est pas ce coffre relu avec la clé, si `old` n'est pas ce
/// même coffre, si l'un contient l'autre, ou si `old` contient un fichier que `new` n'a pas
/// ([`uncovered_files`]). L'en-tête part en premier : un dossier retiré à moitié n'est plus un
/// coffre pour personne. Ne sont retirés que les fichiers du coffre et les dossiers qu'ils
/// laissent vides.
pub fn remove_vault(old: &Path, new: &Path, vault: &Vault) -> Result<Removed> {
    verify_vault(new, vault)?;
    distinct(old, new)?;
    match read_header(old)? {
        Some(header) if header.vault == vault.id() => {}
        Some(_) => return Err(SyncError::VaultDifferent),
        None => return Err(SyncError::NotAVault),
    }
    let missing = uncovered_files(old, new)?;
    if missing.total > 0 {
        return Err(SyncError::FolderAhead(missing));
    }
    let files = walk(old)?;
    let (headers, others): (Vec<&PathBuf>, Vec<&PathBuf>) = files.keys().partition(|path| is_header(path));
    let mut removed = 0;
    for relative in headers.into_iter().chain(others) {
        std::fs::remove_file(old.join(relative))?;
        removed += 1;
    }
    Ok(Removed {
        files: removed,
        folder_kept: !prune(old),
    })
}

/// Retire `dir` et ses sous-dossiers s'ils ne contiennent plus que des fichiers temporaires
/// d'Inkoi et des fichiers du système (`.DS_Store`, `desktop.ini`, `Thumbs.db`). `true` si le
/// dossier a disparu.
fn prune(dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return !dir.exists();
    };
    let mut junk = Vec::new();
    let mut empty = true;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if is_dir && !ignored(&name) {
            empty &= prune(&entry.path());
        } else if !is_dir && (is_temporary(&name) || is_system_file(&name)) {
            junk.push(entry.path());
        } else {
            empty = false;
        }
    }
    if !empty {
        return false;
    }
    for path in junk {
        let _ = std::fs::remove_file(path);
    }
    std::fs::remove_dir(dir).is_ok()
}

/// Fichier temporaire d'une écriture atomique d'Inkoi : `.<nom>.<32 hex>.tmp`.
fn is_temporary(name: &str) -> bool {
    name.starts_with('.')
        && name.strip_suffix(".tmp").is_some_and(|stem| {
            stem.rsplit('.')
                .next()
                .is_some_and(|tail| tail.len() == 32 && tail.bytes().all(|b| b.is_ascii_hexdigit()))
        })
}

fn is_system_file(name: &str) -> bool {
    matches!(name.to_lowercase().as_str(), ".ds_store" | "desktop.ini" | "thumbs.db")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::create_vault;

    #[test]
    fn noms_reconnus() {
        assert!(is_staging(&format!("{STAGING_PREFIX}{}", "a".repeat(32))));
        assert!(!is_staging(".inkoi-copie-court"));
        assert!(!is_staging(&"a".repeat(45)));
        assert!(is_temporary(&format!(".device.enc.{}.tmp", "0".repeat(32))));
        assert!(!is_temporary("device.enc"));
        assert!(!is_temporary(".stfolder"));
        assert_eq!(
            journal_seq(Path::new("devices/x/docs/y/000000000000000a.enc")),
            Some(10)
        );
        assert_eq!(journal_seq(Path::new("devices/x/pages/y.enc")), None);
    }

    #[test]
    fn un_dossier_ne_se_copie_pas_dans_lui_meme() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("Inkoi");
        let vault = create_vault(&source, "phrase de passe", true).unwrap();
        std::fs::create_dir(source.join("devices")).unwrap();
        for dest in [source.clone(), source.join("copie"), dir.path().to_path_buf()] {
            assert!(
                matches!(
                    copy_vault(&source, &dest, &vault, &CopyHooks::default()),
                    Err(SyncError::SameFolder)
                ),
                "{}",
                dest.display()
            );
        }
        // Un chemin qui revient sur ses pas désigne le même dossier.
        assert!(same_folder(&source, &source.join("devices").join("..")));
        assert!(!same_folder(&source, &dir.path().join("Autre")));
    }
}
