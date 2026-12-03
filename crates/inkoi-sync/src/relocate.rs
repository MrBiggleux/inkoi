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
//! - [`complete_vault`] : la destination contient déjà ce coffre (copie plus ancienne, dossier
//!   déplacé à la main). Ce que le dossier courant a de plus, ou de plus récent, y est recopié et
//!   contrôlé, pour tous les appareils. L'état de l'appareil est ensuite réaligné sur ce dossier
//!   ([`crate::adopt`]).
//! - [`uncovered_files`] et [`remove_vault`] : l'ancien dossier n'est retiré qu'à la demande, et
//!   seulement si le nouveau contient tout ce qu'il contient.
//!
//! Rien ici ne lit ni n'écrit la phrase secrète ; la clé ne sert qu'à relire le texte de contrôle
//! de l'en-tête, et rien de plus n'est écrit en clair.

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::crypto::Vault;
use crate::engine::{
    is_device_id, is_vault, read_header, ATTACHMENTS_DIR, DEVICES_DIR, HEADER_FILE, PAGES_DIR, RENAMED_HEADER_FILE,
};
use crate::error::{Result, SyncError};
use crate::foreign::ignored;
use crate::journal::{folder_state, parse_name, read_file, readable, FileReading, DOCS_DIR};
use crate::record::{open_attachment, open_json};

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
/// Relectures du dossier d'origine pendant une copie : il peut recevoir des fichiers d'autres
/// appareils tant qu'elle dure. Au-delà, il change trop vite pour être copié.
const ROUNDS: usize = 4;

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
    /// Dossier d'attente créé, rien de copié. Complétion : en-tête du dossier courant relu,
    /// avant son parcours.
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

/// Un fichier du coffre, tel que le parcours le voit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Entry {
    len: u64,
    modified: Option<SystemTime>,
}

/// Fichiers d'un dossier, en chemins relatifs, avec leur taille et leur date. Fichiers cachés
/// (temporaires d'Inkoi, dossiers de service des outils de synchronisation) et fichiers du
/// système mis à part ; tout le reste est pris, même ce que cette version ne connaît pas : un
/// fichier écrit par une version plus récente d'Inkoi fait partie du coffre.
///
/// Un lien symbolique est refusé : le suivre copierait autre chose que le coffre, le sauter
/// donnerait pour entière une copie qui ne l'est pas. Toute autre erreur remonte : une copie
/// contrôlée est entière, ou n'est pas.
fn walk(root: &Path) -> Result<BTreeMap<PathBuf, Entry>> {
    let mut found = BTreeMap::new();
    visit(root, Path::new(""), &mut found, None)?;
    Ok(found)
}

/// Le même parcours, pour reprendre ce qui peut l'être d'un dossier abîmé : un sous-dossier qui
/// ne se parcourt pas, une entrée dont le système ne dit rien, sont laissés de côté et comptés
/// (second élément) ; une entrée disparue pendant le parcours (un autre appareil compacte son
/// journal) est ignorée. Le reste est rendu. Un lien symbolique fait toujours tout refuser.
fn walk_lenient(root: &Path) -> Result<(BTreeMap<PathBuf, Entry>, u64)> {
    let (mut found, mut skipped) = (BTreeMap::new(), 0);
    match visit(root, Path::new(""), &mut found, Some(&mut skipped)) {
        Ok(()) => Ok((found, skipped)),
        Err(e) => Err(e),
    }
}

fn visit(dir: &Path, base: &Path, found: &mut BTreeMap<PathBuf, Entry>, mut skipped: Option<&mut u64>) -> Result<()> {
    let gone = |e: &std::io::Error| e.kind() == std::io::ErrorKind::NotFound;
    // En parcours tolérant, une erreur du système est comptée ; sinon elle remonte.
    macro_rules! tolerate {
        ($result:expr) => {
            match $result {
                Ok(value) => value,
                Err(e) => match skipped.as_deref_mut() {
                    Some(_) if gone(&e) => continue,
                    Some(count) => {
                        *count += 1;
                        continue;
                    }
                    None => return Err(e.into()),
                },
            }
        };
    }
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) => {
            return match skipped {
                Some(_) if gone(&e) => Ok(()),
                Some(count) => {
                    *count += 1;
                    Ok(())
                }
                None => Err(e.into()),
            }
        }
    };
    for entry in entries {
        let entry = tolerate!(entry);
        let name = entry.file_name();
        if ignored(&name.to_string_lossy()) {
            continue;
        }
        let kind = tolerate!(entry.file_type());
        let relative = base.join(&name);
        if kind.is_symlink() {
            return Err(SyncError::SymbolicLink(relative.to_string_lossy().replace('\\', "/")));
        } else if kind.is_dir() {
            visit(&entry.path(), &relative, found, skipped.as_deref_mut())?;
        } else if kind.is_file() {
            let meta = tolerate!(entry.metadata());
            found.insert(
                relative,
                Entry {
                    len: meta.len(),
                    modified: meta.modified().ok(),
                },
            );
        }
    }
    Ok(())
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

/// Le même dossier sous deux écritures ? Deux chemins qui diffèrent par la casse désignent le
/// même dossier sur un volume insensible à la casse, et `canonicalize` ne le dit pas sous Linux :
/// le système, lui, le sait (même volume, même numéro de fichier).
#[cfg(unix)]
fn same_inode(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (a.metadata(), b.metadata()) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn same_inode(_: &Path, _: &Path) -> bool {
    false
}

/// Deux dossiers distincts, dont aucun ne contient l'autre.
fn distinct(a: &Path, b: &Path) -> Result<()> {
    if same_inode(a, b) {
        return Err(SyncError::SameFolder);
    }
    let (a, b) = (resolved(a), resolved(b));
    if a.starts_with(&b) || b.starts_with(&a) {
        return Err(SyncError::SameFolder);
    }
    Ok(())
}

/// Les deux chemins désignent-ils le même dossier ?
pub fn same_folder(a: &Path, b: &Path) -> bool {
    same_inode(a, b) || resolved(a) == resolved(b)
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

/// Ce qui a été lu d'un fichier du dossier d'origine, et écrit dans la copie.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Copied {
    len: u64,
    /// Date du fichier d'origine au moment de la lecture.
    modified: Option<SystemTime>,
    /// SHA-256 des octets lus : la copie relue doit donner la même.
    hash: [u8; 32],
}

/// Ce qu'il est advenu d'un fichier du dossier d'origine au moment de le copier.
enum Taken {
    Done(Copied),
    /// Il n'est plus là : retiré depuis le parcours.
    Gone,
    /// Il ne se lit pas (droits, fichier « à la demande » d'un outil de synchronisation hors
    /// ligne, support qui lâche) : l'erreur du système.
    Unreadable(std::io::Error),
}

/// Copie `from` vers `to` par morceaux, en gardant sa date de modification : l'état de
/// synchronisation reconnaît un fichier déjà lu à sa date et à sa taille. Ce qui tient au fichier
/// d'origine est rendu dans [`Taken`] ; une erreur de la destination remonte.
fn copy_file(from: &Path, to: &Path, buffer: &mut [u8], mut each: impl FnMut(u64) -> Result<()>) -> Result<Taken> {
    let mut input = match File::open(from) {
        Ok(input) => input,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Taken::Gone),
        Err(e) => return Ok(Taken::Unreadable(e)),
    };
    let modified = input.metadata().and_then(|m| m.modified()).ok();
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut output = File::create(to)?;
    let mut hasher = Sha256::new();
    let mut len = 0u64;
    loop {
        let read = match input.read(buffer) {
            Ok(read) => read,
            Err(e) => return Ok(Taken::Unreadable(e)),
        };
        if read == 0 {
            break;
        }
        output.write_all(&buffer[..read])?;
        hasher.update(&buffer[..read]);
        len += read as u64;
        each(read as u64)?;
    }
    if let Some(modified) = modified {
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
        _ => Ok(Taken::Done(Copied {
            len,
            modified,
            hash: hasher.finalize().into(),
        })),
    }
}

/// SHA-256 d'un fichier relu en entier.
fn hash_file(path: &Path, buffer: &mut [u8], mut each: impl FnMut() -> Result<()>) -> Result<[u8; 32]> {
    let mut input = File::open(path)?;
    let mut hasher = Sha256::new();
    loop {
        let read = input.read(buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        each()?;
    }
    Ok(hasher.finalize().into())
}

/// Vide sur le support le dossier lui-même, après un renommage : sans cela, une coupure de
/// courant peut le défaire. Sans effet là où un dossier ne s'ouvre pas (Windows).
fn sync_dir(dir: &Path) {
    if let Ok(handle) = File::open(dir) {
        let _ = handle.sync_all();
    }
}

/// Copie contrôlée du coffre `source` vers `dest`, qui doit être libre ([`Destination::Free`]).
///
/// 1. `source` est relu avec la clé : c'est bien ce coffre ;
/// 2. la place libre de la destination est vérifiée avant d'écrire quoi que ce soit ;
/// 3. les fichiers sont copiés dans un dossier d'attente caché à côté de `dest`, les en-têtes en
///    dernier. `source` est relu après chaque tour : un fichier arrivé, réécrit ou retiré
///    entre-temps (un autre appareil y écrit) est repris, jusqu'à ce que plus rien ne bouge ;
/// 4. la copie est contrôlée **contre la source** : en-tête et texte de contrôle relus avec la
///    clé, mêmes fichiers et mêmes tailles que la dernière lecture de `source`, et chaque fichier
///    de la copie relu en entier, son empreinte comparée à celle des octets lus dans `source` ;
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
    check_room(parent, &manifest, hooks)?;

    let staging = parent.join(format!("{STAGING_PREFIX}{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir(&staging)?;
    let done = fill(source, &staging, dest, vault, manifest, hooks);
    if done.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    done
}

/// Place libre du support qui porte `dir`, comparée à ce que `files` demande. Une place que le
/// système ne sait pas dire (certains partages réseau) ne bloque pas : la copie échoue alors
/// d'elle-même si elle manque, et ce qu'elle a écrit est retiré.
fn check_room(dir: &Path, files: &BTreeMap<PathBuf, Entry>, hooks: &CopyHooks) -> Result<()> {
    let needed = room_needed(files.len() as u64, files.values().map(|entry| entry.len).sum());
    match (hooks.free_space)(dir) {
        Ok(available) if available < needed => Err(SyncError::NoRoom { needed, available }),
        _ => Ok(()),
    }
}

/// En-têtes en dernier : tant qu'ils manquent, le dossier n'est un coffre pour personne.
fn headers_last<'a>(paths: impl Iterator<Item = &'a PathBuf>) -> Vec<&'a PathBuf> {
    let (headers, others): (Vec<_>, Vec<_>) = paths.partition(|path| is_header(path));
    others.into_iter().chain(headers).collect()
}

fn fill(
    source: &Path,
    staging: &Path,
    dest: &Path,
    vault: &Vault,
    mut manifest: BTreeMap<PathBuf, Entry>,
    hooks: &CopyHooks,
) -> Result<CopyReport> {
    (hooks.step)(CopyStep::Started)?;
    let mut progress = CopyProgress {
        files_total: manifest.len() as u64,
        bytes_total: manifest.values().map(|entry| entry.len).sum(),
        ..CopyProgress::default()
    };
    (hooks.progress)(progress);
    let cancelled = || match (hooks.cancelled)() {
        true => Err(SyncError::Cancelled),
        false => Ok(()),
    };
    let mut copied: BTreeMap<PathBuf, Copied> = BTreeMap::new();
    let mut buffer = vec![0u8; 1024 * 1024];
    let mut index = 0u64;
    let mut stable = false;
    for round in 0..ROUNDS {
        // Ce que `source` n'a plus (journal compacté, pièce jointe retirée par un autre
        // appareil) ne fait plus partie du coffre : retiré de la copie.
        let gone: Vec<PathBuf> = copied
            .keys()
            .filter(|path| !manifest.contains_key(*path))
            .cloned()
            .collect();
        for path in gone {
            std::fs::remove_file(staging.join(&path))?;
            copied.remove(&path);
        }
        // À copier : ce qui ne l'est pas encore, et ce qui a changé depuis sa lecture.
        let todo = headers_last(manifest.iter().filter_map(|(path, entry)| {
            let same = copied
                .get(path)
                .is_some_and(|done| done.len == entry.len && done.modified == entry.modified);
            (!same).then_some(path)
        }));
        if todo.is_empty() {
            stable = true;
            break;
        }
        for relative in todo {
            (hooks.step)(CopyStep::File(index))?;
            index += 1;
            let written = copy_file(&source.join(relative), &staging.join(relative), &mut buffer, |read| {
                progress.bytes_done += read;
                (hooks.progress)(progress);
                cancelled()
            })?;
            match written {
                Taken::Done(written) => {
                    copied.insert(relative.clone(), written);
                }
                // Retiré de `source` depuis sa lecture : la relecture qui suit le confirme.
                Taken::Gone => {
                    copied.remove(relative);
                    let _ = std::fs::remove_file(staging.join(relative));
                }
                // Une copie contrôlée est entière, ou n'est pas.
                Taken::Unreadable(e) => return Err(e.into()),
            }
            progress.files_done += 1;
            progress.files_total = progress.files_total.max(progress.files_done);
            (hooks.progress)(progress);
        }
        if round == 0 {
            (hooks.step)(CopyStep::Copied)?;
        }
        manifest = walk(source)?;
    }
    if !stable {
        return Err(SyncError::CopyMismatch(
            "le coffre change pendant la copie : réessayez quand vos autres appareils auront fini d'y écrire".into(),
        ));
    }

    progress.verifying = true;
    (hooks.progress)(progress);
    // Ce coffre, relu avec la clé ; un en-tête disparu de `source` en route n'y est pas non plus.
    verify_vault(staging, vault)?;
    let found = walk(staging)?;
    let wanted: BTreeMap<PathBuf, u64> = manifest.iter().map(|(path, entry)| (path.clone(), entry.len)).collect();
    let written: BTreeMap<PathBuf, u64> = found.iter().map(|(path, entry)| (path.clone(), entry.len)).collect();
    if written != wanted {
        return Err(SyncError::CopyMismatch(first_difference(&wanted, &written)));
    }
    for (relative, done) in &copied {
        if hash_file(&staging.join(relative), &mut buffer, cancelled)? != done.hash {
            return Err(SyncError::CopyMismatch(format!(
                "{} (contenu différent de l'original)",
                relative.display()
            )));
        }
    }
    (hooks.step)(CopyStep::Verified)?;
    place(staging, dest)?;
    (hooks.step)(CopyStep::Placed)?;
    Ok(CopyReport {
        files: copied.len() as u64,
        bytes: copied.values().map(|done| done.len).sum(),
    })
}

/// Premier écart entre ce qui devait être copié et ce qui est relu, pour le message d'erreur.
fn first_difference(wanted: &BTreeMap<PathBuf, u64>, found: &BTreeMap<PathBuf, u64>) -> String {
    let differs = wanted
        .iter()
        .find(|(path, size)| found.get(*path) != Some(size))
        .map(|(path, _)| path)
        .or_else(|| found.keys().find(|path| !wanted.contains_key(*path)));
    match differs {
        Some(path) => format!(
            "{} ({} fichiers à copier, {} relus)",
            path.display(),
            wanted.len(),
            found.len()
        ),
        None => format!("{} fichiers à copier, {} relus", wanted.len(), found.len()),
    }
}

/// Met le dossier d'attente à la place de `dest`. Destination absente : un seul renommage. Si elle
/// existe (vide, fichiers cachés mis à part : `.DS_Store`, dossier de service d'un outil de
/// synchronisation), son contenu n'est pas touché : les entrées du dossier d'attente y sont
/// déplacées une à une, en-têtes en dernier. Rien de ce qui s'y trouve n'est écrasé ; si une
/// entrée ne peut pas être déplacée (une autre y est apparue entre-temps), celles qui l'ont déjà
/// été reviennent dans le dossier d'attente, que l'appelant retire : la destination reste comme
/// elle était.
fn place(staging: &Path, dest: &Path) -> Result<()> {
    if !dest.exists() {
        std::fs::rename(staging, dest)?;
        if let Some(parent) = dest.parent() {
            sync_dir(parent);
        }
        return Ok(());
    }
    let mut entries: Vec<PathBuf> = std::fs::read_dir(staging)?
        .map(|entry| entry.map(|e| PathBuf::from(e.file_name())))
        .collect::<std::io::Result<_>>()?;
    entries.sort_by_key(|name| is_header(name));
    let mut moved: Vec<&PathBuf> = Vec::new();
    let placed = entries.iter().try_for_each(|name| -> Result<()> {
        let target = dest.join(name);
        // `symlink_metadata` : un lien cassé occupe la place lui aussi.
        if target.symlink_metadata().is_ok() {
            return Err(SyncError::DestinationNotEmpty);
        }
        std::fs::rename(staging.join(name), target)?;
        moved.push(name);
        Ok(())
    });
    if let Err(e) = placed {
        for name in moved.into_iter().rev() {
            // Ce qui ne revient pas dans le dossier d'attente (support retiré) est retiré de la
            // destination : ce sont les fichiers de cette copie, pas ceux de l'utilisateur.
            if std::fs::rename(dest.join(name), staging.join(name)).is_err() {
                let target = dest.join(name);
                let _ = match target.is_dir() {
                    true => std::fs::remove_dir_all(&target),
                    false => std::fs::remove_file(&target),
                };
            }
        }
        return Err(e);
    }
    let _ = std::fs::remove_dir(staging);
    sync_dir(dest);
    Ok(())
}

/// Ce qu'a fait [`complete_vault`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Completed {
    /// Fichiers du dossier courant recopiés dans le nouveau : il ne les avait pas, ou en plus
    /// ancien.
    pub files: u64,
    pub bytes: u64,
    /// Le dossier courant n'était plus lisible (retiré, lecteur absent) : rien à comparer.
    pub source_missing: bool,
    /// Fichiers du dossier courant qui n'ont pas pu être lus (droits, fichier « à la demande »
    /// hors ligne) : laissés de côté. Ce que l'appareil y avait publié repart par son état.
    pub unreadable: u64,
    /// Fichiers du journal de `new` refusés à la lecture (abîmés, tronqués) alors que
    /// l'exemplaire de `current` se lit : signalés, jamais remplacés (rien ne prouve que
    /// l'exemplaire de `current` est le même, ni qu'aucun appareil n'a lu celui de `new`). Ce que
    /// l'appareil qui change de dossier en connaît y repart par son état.
    pub damaged: u64,
}

/// Dates à moins de [`DATE_SLACK`] l'une de l'autre : l'ordre des deux fichiers ne se lit pas
/// sur elles (support aux dates arrondies), seul leur contenu les départage.
fn close_dates(a: SystemTime, b: SystemTime) -> bool {
    a.duration_since(b)
        .or_else(|_| b.duration_since(a))
        .is_ok_and(|gap| gap <= DATE_SLACK)
}

/// Morceaux lus pour comparer deux fichiers : la mémoire prise ne dépend pas de leur taille.
const COMPARE_CHUNK: usize = 64 * 1024;

/// Lit jusqu'à remplir `buffer`, ou jusqu'à la fin du fichier ; renvoie le nombre d'octets lus.
fn read_full(file: &mut File, buffer: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buffer.len() {
        match file.read(&mut buffer[filled..])? {
            0 => break,
            read => filled += read,
        }
    }
    Ok(filled)
}

/// Les deux fichiers ont-ils le même contenu ? Comparés en flux, par morceaux, et la lecture
/// s'arrête au premier écart. Un fichier illisible n'est égal à rien.
fn same_content(a: &Path, b: &Path) -> bool {
    let (Ok(mut a), Ok(mut b)) = (File::open(a), File::open(b)) else {
        return false;
    };
    let (mut left, mut right) = (vec![0u8; COMPARE_CHUNK], vec![0u8; COMPARE_CHUNK]);
    loop {
        match (read_full(&mut a, &mut left), read_full(&mut b, &mut right)) {
            (Ok(read), Ok(other)) if read == other && left[..read] == right[..read] => {
                if read < COMPARE_CHUNK {
                    return true;
                }
            }
            _ => return false,
        }
    }
}

/// Nature d'un fichier du coffre, d'après son chemin : elle dit comment savoir lequel de deux
/// exemplaires est le plus récent.
enum Class<'a> {
    /// `attachments/<nom>.enc` : écrite une fois, jamais modifiée ; son nom opaque.
    Attachment(&'a str),
    /// `devices/<appareil>/pages/<nom>.enc` : dernière version d'une page écrite par l'appareil.
    Page(&'a str),
    /// `devices/<appareil>/versions/<page>/<version>.enc` : une version nommée.
    Version {
        page: &'a str,
        file: &'a str,
    },
    /// `devices/<appareil>/docs/<nom>/<fichier>` : fichier du journal d'un document.
    Journal {
        device: &'a str,
        name: &'a str,
        file: &'a str,
    },
    Other,
}

fn class(relative: &Path) -> Class<'_> {
    let parts: Option<Vec<&str>> = relative
        .components()
        .map(|part| match part {
            Component::Normal(name) => name.to_str(),
            _ => None,
        })
        .collect();
    match parts.as_deref() {
        Some([attachments, file]) if *attachments == ATTACHMENTS_DIR => {
            file.strip_suffix(".enc").map_or(Class::Other, Class::Attachment)
        }
        Some([devices, device, pages, _]) if *devices == DEVICES_DIR && *pages == PAGES_DIR && is_device_id(device) => {
            Class::Page(device)
        }
        Some([devices, device, versions, page, file])
            if *devices == DEVICES_DIR && *versions == crate::versions::VERSIONS_DIR && is_device_id(device) =>
        {
            Class::Version { page, file }
        }
        Some([devices, device, docs, name, file])
            if *devices == DEVICES_DIR && *docs == DOCS_DIR && is_device_id(device) && parse_name(file).is_some() =>
        {
            Class::Journal { device, name, file }
        }
        _ => Class::Other,
    }
}

/// Compteur de versions de l'appareil dans une version de page qu'il a écrite. Il ne fait que
/// croître, d'un dossier à l'autre comme d'une écriture à l'autre (c'est un réglage de
/// l'appareil, pas du dossier) : de deux exemplaires du fichier, le plus grand est le plus récent.
fn page_counter(path: &Path, vault: &Vault, device: &str) -> Option<u64> {
    let record = open_json::<serde_json::Value>(vault, "page", &std::fs::read(path).ok()?).ok()?;
    (record["device"].as_str()? == device).then(|| record["vv"][device].as_u64())?
}

/// La version nommée rangée sous `page` / `file` se déchiffre-t-elle, et est-elle bien celle de
/// ce chemin (même version, même page) ? Une autre version rangée sous ce nom (fichier déplacé ou
/// renommé) ne couvre pas celle qui devrait s'y trouver.
fn version_opens(path: &Path, vault: &Vault, page: &str, file: &str) -> bool {
    let Some(stem) = file.strip_suffix(".enc") else {
        return false;
    };
    let named = |record: &serde_json::Value, field: &str, nature: &str, expected: &str| {
        record[field]
            .as_str()
            .is_some_and(|id| vault.file_name(nature, id) == expected)
    };
    std::fs::read(path)
        .ok()
        .and_then(|data| open_json::<serde_json::Value>(vault, "version", &data).ok())
        .is_some_and(|record| named(&record, "id", "version", stem) && named(&record, "pageId", "page", page))
}

/// La pièce jointe rangée sous le nom opaque `name` se déchiffre-t-elle, et est-elle bien celle
/// de ce nom ? Son scellement authentifie tout son contenu : un exemplaire tronqué ou abîmé est
/// refusé. La pièce jointe est lue en entier, en mémoire : réservé aux cas où l'on va retirer ou
/// remplacer un exemplaire.
fn attachment_opens(path: &Path, vault: &Vault, name: &str) -> bool {
    attachment_reading(path, vault, name) == Opening::Opens
}

/// Ce que dit une pièce jointe lue en entier.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Opening {
    /// Elle se déchiffre, et c'est bien celle de ce nom.
    Opens,
    /// Lue, et refusée : scellement invalide (abîmée, tronquée) ou autre pièce jointe.
    Refused,
    /// Pas lue (droits, fichier « à la demande » hors ligne, verrou) : peut-être saine.
    Unread,
}

fn attachment_reading(path: &Path, vault: &Vault, name: &str) -> Opening {
    let Ok(data) = std::fs::read(path) else {
        return Opening::Unread;
    };
    match open_attachment(vault, &data) {
        Ok((id, _)) if vault.file_name("attachment", &id) == name => Opening::Opens,
        _ => Opening::Refused,
    }
}

/// Jusqu'où vérifier la pièce jointe du nouveau dossier.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Proof {
    /// Elle est là. Assez pour ne pas la remplacer.
    Present,
    /// Elle se déchiffre. Exigé avant de retirer l'autre exemplaire.
    Opens,
}

/// Comparaison d'un dossier du coffre (`old`) à un autre (`new`) du même coffre.
struct Compare<'a> {
    old: &'a Path,
    new: &'a Path,
    vault: &'a Vault,
    /// Ce que les journaux de `new` contiennent de chaque document, tous appareils confondus,
    /// par nom opaque, tel qu'un lecteur le lit : lu une fois par document.
    journals: RefCell<HashMap<String, Option<Vec<u8>>>>,
    /// Fichiers qu'un lecteur lit dans chaque journal de `new` (appareil, document).
    read_in_new: RefCell<HashMap<(String, String), HashSet<String>>>,
}

impl<'a> Compare<'a> {
    fn new(old: &'a Path, new: &'a Path, vault: &'a Vault) -> Self {
        Self {
            old,
            new,
            vault,
            journals: RefCell::default(),
            read_in_new: RefCell::default(),
        }
    }

    /// Le fichier `file` du journal de `device` pour le document `name` est-il lu dans `new` ?
    /// (Au-delà d'un trou, d'un fichier refusé ou d'un format plus récent, il n'est lu par
    /// personne.)
    fn read_in_new(&self, device: &str, name: &str, file: &str) -> bool {
        self.read_in_new
            .borrow_mut()
            .entry((device.to_owned(), name.to_owned()))
            .or_insert_with(|| readable(self.new, self.vault, device, name).files)
            .contains(file)
    }

    /// La mise à jour `update` est-elle déjà dans les journaux de `new` pour ce document ? La
    /// fusionner à ce qu'ils contiennent n'y change alors rien.
    fn journal_includes(&self, name: &str, update: &[u8]) -> bool {
        let mut journals = self.journals.borrow_mut();
        let known = journals.entry(name.to_owned()).or_insert_with(|| {
            let state = folder_state(self.new, self.vault, name)?;
            inkoi_core::ydoc::apply(&inkoi_core::ydoc::empty_update(), &[&state]).ok()
        });
        known
            .as_deref()
            .is_some_and(|known| inkoi_core::ydoc::apply(known, &[update]).is_ok_and(|merged| merged == known))
    }

    /// Le fichier `relative` de `old` est-il dans `new`, au moins aussi récent ?
    ///
    /// - **pièce jointe** : l'exemplaire de `new` est là (`Proof::Present`), et se déchiffre
    ///   (`Proof::Opens`). Sa taille ne prouve rien : elle est nommée par son identifiant, pas par
    ///   son contenu, et un exemplaire abîmé garde sa taille ;
    /// - **version de page** : le compteur de son auteur, lu dans les deux fichiers
    ///   ([`page_counter`]). Les dates n'y entrent pas : deux supports ne tiennent pas la même
    ///   heure (FAT garde l'heure locale) ;
    /// - **fichier du journal** : son contenu, jamais son numéro ni sa date. Le numéro vient du
    ///   dossier où le fichier a été écrit : d'un dossier à l'autre, le même numéro porte autre
    ///   chose, et un instantané couvre une autre suite. Le fichier est couvert si ce qu'un
    ///   lecteur lit dans les journaux de `new`, tous appareils confondus, l'inclut déjà (ce qui
    ///   suit un trou n'y est pas). **Refusé** ici (personne n'a pu le lire), il est couvert par
    ///   un exemplaire de `new` qu'un lecteur y lit, dans la même suite ([`same_suite`]). **Pas
    ///   lu** (droits, fichier « à la demande »), seul un exemplaire identique le couvre ;
    /// - **le reste** (versions nommées, fichiers de l'appareil, fichiers inconnus de cette
    ///   version, page illisible) : présent dans `new`, et à dates nettement différentes, la
    ///   plus récente le dit ; à dates proches ou illisibles, seul un contenu identique le dit,
    ///   comparé en flux.
    fn covered(&self, relative: &Path, entry: &Entry, proof: Proof) -> bool {
        let (here, there) = (self.old.join(relative), self.new.join(relative));
        let class = class(relative);
        if let Class::Journal { device, name, file } = class {
            return match read_file(self.vault, device, name, file, &here) {
                FileReading::Update(update) => self.journal_includes(name, &update),
                FileReading::Refused => {
                    identical(&here, &there)
                        || (self.read_in_new(device, name, file) && same_suite(self.old, self.new, relative))
                }
                FileReading::Unknown => identical(&here, &there),
            };
        }
        let meta = match there.metadata() {
            Ok(meta) if meta.is_file() => meta,
            _ => return false,
        };
        match class {
            Class::Attachment(name) => {
                return proof == Proof::Present || attachment_opens(&there, self.vault, name);
            }
            Class::Page(device) => {
                let counter = |path: &Path| page_counter(path, self.vault, device);
                let after = counter(&there);
                if let (Some(before), Some(after)) = (counter(&here), after) {
                    return after >= before;
                }
                // Pour retirer l'ancien dossier, un exemplaire du nouveau qui ne s'ouvre pas ne
                // couvre rien, quelle que soit sa date ; seul son double exact le couvre.
                if proof == Proof::Opens && after.is_none() {
                    return identical(&here, &there);
                }
            }
            Class::Version { page, file } => {
                if proof == Proof::Opens && !version_opens(&there, self.vault, page, file) {
                    return identical(&here, &there);
                }
            }
            Class::Journal { .. } | Class::Other => {}
        }
        match (entry.modified, meta.modified().ok()) {
            (Some(before), Some(after)) if !close_dates(before, after) => after > before,
            _ => meta.len() == entry.len && same_content(&here, &there),
        }
    }

    /// `complete_vault` doit-il recopier ce fichier de `old` dans `new` ?
    ///
    /// - **en-tête** : jamais, `new` garde le sien ;
    /// - **fichier du journal** : seulement d'un journal (appareil, document) que `new` n'a pas
    ///   du tout, et seulement jusqu'où un lecteur le lit dans `old` (`prefix`, relevé avant la
    ///   première écriture). Jamais par-dessus un fichier de `new`, jamais à côté d'un journal
    ///   que `new` a déjà, même en partie : leurs numéros n'y disent pas la même chose. Ce que
    ///   les journaux de `old` contiennent de plus voyage par l'appareil qui change de dossier :
    ///   il le lit dans `old` avant de partir, et le republie dans `new` sous son propre journal,
    ///   au numéro suivant ([`crate::absorb_journals`], [`crate::adopt`]) ;
    /// - **pièce jointe** : absente de `new`, oui. Présente, elle n'est remplacée que si son
    ///   exemplaire a été lu et refusé et que celui de `old` se déchiffre ; à taille égale, elle
    ///   est tenue pour bonne sans être relue ;
    /// - **le reste** : ce que `new` n'a pas au moins aussi récent ([`Self::covered`]).
    fn to_complete(&self, relative: &Path, entry: &Entry, prefix: &HashSet<PathBuf>) -> bool {
        if is_header(relative) {
            return false;
        }
        let (here, there) = (self.old.join(relative), self.new.join(relative));
        match class(relative) {
            Class::Journal { .. } => prefix.contains(relative) && !there.exists(),
            Class::Attachment(name) => match there.metadata() {
                Ok(meta) if meta.is_file() => {
                    meta.len() != entry.len
                        && attachment_reading(&there, self.vault, name) == Opening::Refused
                        && attachment_opens(&here, self.vault, name)
                }
                _ => true,
            },
            Class::Page(_) | Class::Version { .. } | Class::Other => !self.covered(relative, entry, Proof::Present),
        }
    }
}

/// La destination contient déjà ce coffre : copie plus ancienne (clé USB, sauvegarde), dossier
/// déplacé par l'outil de synchronisation ou copié à la main. Avant d'y relier l'appareil, ce que
/// `current` a de plus y est recopié : les fichiers que `new` n'a pas, et ceux qu'il a en plus
/// ancien, **pour tous les appareils**. Sans cela, une page publiée depuis la copie par un autre
/// appareil manquerait au nouveau dossier, et un appareil qui le rejoint ne la recevrait jamais.
///
/// Même contrôle que la copie : `new` est ce coffre, relu avec la clé ; la place libre est
/// vérifiée avant d'écrire ; chaque fichier est écrit sous un nom temporaire, relu en entier, son
/// empreinte comparée à celle des octets lus dans `current`, puis renommé, si `new` ne l'a
/// toujours pas au moins aussi récent à cet instant. Un lien symbolique dans `current` fait tout
/// refuser.
///
/// Rien n'est retiré de `new`, un fichier que `new` a en plus récent n'est pas touché (un
/// appareil déjà relié y a écrit depuis), et ni un fichier de journal ni une pièce jointe qui se
/// lisent ne sont remplacés ([`Compare::to_complete`]). Les en-têtes ne sont pas recopiés : `new`
/// garde le sien, relu avec la clé. Interrompue, la complétion laisse dans `new` des fichiers
/// entiers et contrôlés, en plus de ceux qu'il avait.
///
/// Ce qui ne se lit pas dans `current` (un fichier, un sous-dossier, une entrée dont le système
/// ne dit rien) est laissé de côté et compté ([`Completed::unreadable`]), et tout le reste est
/// repris : c'est quand le dossier courant est abîmé que l'on veut en changer. Seule exception, la
/// recopie d'un journal s'arrête au premier de ses fichiers laissé de côté : la suite, derrière un
/// trou, ne serait lue de personne, et elle voyage par l'état de l'appareil. Interrompue au
/// milieu d'un journal que `new` n'avait pas, elle ne le reprend pas à la relance (il n'est plus
/// absent) : le reste voyage par l'état de l'appareil, comme tout ce qui manque aux journaux. Si `current`
/// disparaît en cours de route (support débranché), la complétion s'arrête et le dit
/// ([`Completed::source_missing`]) : elle ne passe pas pour complète.
///
/// Ne suffit pas à relier l'appareil : son état doit encore être réaligné sur `new`
/// ([`crate::adopt`]), que `current` soit lisible ou non. C'est lui qui fait repartir ce que la
/// complétion n'a pas pu reprendre, et ce que les journaux de `current` avaient de plus.
pub fn complete_vault(current: &Path, new: &Path, vault: &Vault, hooks: &CopyHooks) -> Result<Completed> {
    verify_vault(new, vault)?;
    if same_folder(current, new) {
        return Ok(Completed::default());
    }
    distinct(current, new)?;
    // L'ancien dossier a disparu, ou n'est plus ce coffre : rien à en reprendre.
    let holds = || matches!(read_header(current), Ok(Some(header)) if header.vault == vault.id());
    if !holds() {
        return Ok(Completed {
            source_missing: true,
            ..Completed::default()
        });
    }
    (hooks.step)(CopyStep::Started)?;
    let (files, skipped) = walk_lenient(current)?;
    let compare = Compare::new(current, new, vault);
    // Journaux que `new` n'a pas du tout, relevés avant d'y écrire quoi que ce soit : ce qu'un
    // lecteur en lit dans `current` y est recopié, rien au-delà. Et les fichiers du journal que
    // `new` a abîmés, alors que `current` les a lisibles : signalés, jamais remplacés.
    let mut prefix: HashSet<PathBuf> = HashSet::new();
    // Rang de lecture de chaque fichier du journal à recopier : ils partent dans cet ordre.
    let mut rank: HashMap<PathBuf, usize> = HashMap::new();
    let mut damaged = 0;
    let mut seen: HashSet<&Path> = HashSet::new();
    for relative in files.keys() {
        let Class::Journal { device, name, file } = class(relative) else {
            continue;
        };
        let Some(dir) = relative.parent() else { continue };
        if !new.join(dir).exists() {
            if seen.insert(dir) {
                for (index, file) in readable(current, vault, device, name).order.into_iter().enumerate() {
                    rank.insert(dir.join(&file), index);
                    prefix.insert(dir.join(file));
                }
            }
        } else if new.join(relative).is_file()
            && read_file(vault, device, name, file, &new.join(relative)) == FileReading::Refused
            && matches!(
                read_file(vault, device, name, file, &current.join(relative)),
                FileReading::Update(_)
            )
        {
            damaged += 1;
        }
    }
    let todo: BTreeMap<PathBuf, Entry> = files
        .into_iter()
        .filter(|(relative, entry)| compare.to_complete(relative, entry, &prefix))
        .collect();
    check_room(new, &todo, hooks)?;
    let mut progress = CopyProgress {
        files_total: todo.len() as u64,
        bytes_total: todo.values().map(|entry| entry.len).sum(),
        ..CopyProgress::default()
    };
    (hooks.progress)(progress);
    let cancelled = || match (hooks.cancelled)() {
        true => Err(SyncError::Cancelled),
        false => Ok(()),
    };
    let mut completed = Completed {
        unreadable: skipped,
        damaged,
        ..Completed::default()
    };
    let mut buffer = vec![0u8; 1024 * 1024];
    // Un journal se recopie dans l'ordre où un lecteur le lit (son instantané avant les mises à
    // jour qui le suivent, alors que le nom d'un instantané se range après elles) : interrompue,
    // la complétion laisse un début de journal qui se lit, jamais un trou.
    let mut ordered: Vec<(&PathBuf, &Entry)> = todo.iter().collect();
    ordered.sort_by_key(|(relative, _)| match (rank.get(*relative), relative.parent()) {
        (Some(index), Some(dir)) => dir.join(format!("{index:020}")),
        _ => (*relative).clone(),
    });
    // Journaux dont la recopie s'est arrêtée : un fichier laissé de côté (illisible à cet instant,
    // retiré entre-temps, ou que `new` a reçu depuis le parcours) y laisserait un trou, et ce qui
    // le suit ne serait lu de personne. Le reste voyage par l'état de l'appareil, comme après une
    // interruption.
    let mut stopped: HashSet<PathBuf> = HashSet::new();
    for (index, (relative, entry)) in ordered.into_iter().enumerate() {
        (hooks.step)(CopyStep::File(index as u64))?;
        let journal = rank.contains_key(relative).then(|| relative.parent()).flatten();
        if journal.is_some_and(|dir| stopped.contains(dir)) {
            progress.files_done += 1;
            (hooks.progress)(progress);
            continue;
        }
        let to = new.join(relative);
        // Écriture atomique, comme toute écriture du coffre : fichier temporaire, puis renommage.
        let temp = temp_beside(&to);
        let mut gone = false;
        let written = (|| -> Result<Option<u64>> {
            let copied = copy_file(&current.join(relative), &temp, &mut buffer, |read| {
                progress.bytes_done += read;
                (hooks.progress)(progress);
                cancelled()
            })?;
            let copied = match copied {
                Taken::Done(copied) => copied,
                // Retiré de l'ancien dossier entre-temps, ou l'ancien dossier lui-même.
                Taken::Gone => {
                    gone = true;
                    return Ok(None);
                }
                Taken::Unreadable(_) => {
                    completed.unreadable += 1;
                    return Ok(None);
                }
            };
            (hooks.step)(CopyStep::Copied)?;
            if hash_file(&temp, &mut buffer, cancelled)? != copied.hash {
                return Err(SyncError::CopyMismatch(format!(
                    "{} (contenu différent de l'original)",
                    relative.display()
                )));
            }
            // Relu juste avant de prendre la place : un appareil déjà relié à `new` a pu y
            // écrire ce fichier depuis le parcours, en plus récent.
            if !compare.to_complete(relative, entry, &prefix) {
                return Ok(None);
            }
            std::fs::rename(&temp, &to)?;
            Ok(Some(copied.len))
        })();
        match written {
            Ok(Some(len)) => {
                completed.files += 1;
                completed.bytes += len;
            }
            Ok(None) => {
                let _ = std::fs::remove_file(&temp);
                if let Some(dir) = journal {
                    stopped.insert(dir.to_path_buf());
                }
            }
            Err(e) => {
                let _ = std::fs::remove_file(&temp);
                return Err(e);
            }
        }
        progress.files_done += 1;
        (hooks.progress)(progress);
        // Un fichier manque : journal compacté par un autre appareil, ou support débranché ?
        // Sans son en-tête, l'ancien dossier n'est plus là : inutile d'essayer le reste.
        if gone && !holds() {
            break;
        }
    }
    progress.verifying = true;
    (hooks.progress)(progress);
    // Débranché pendant le parcours (il n'a plus rien trouvé, sans erreur) ou pendant la reprise :
    // ce qui a été repris n'est pas tout ce qu'il y avait à reprendre, et cela se dit.
    completed.source_missing = !holds();
    Ok(completed)
}

/// Nom temporaire, caché, à côté de `to` : [`is_temporary`] le reconnaît.
fn temp_beside(to: &Path) -> PathBuf {
    let name = to
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    to.with_file_name(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()))
}

/// Deux exemplaires identiques, octet pour octet (comparés en flux).
fn identical(a: &Path, b: &Path) -> bool {
    match (a.metadata(), b.metadata()) {
        (Ok(left), Ok(right)) => left.is_file() && right.is_file() && left.len() == right.len() && same_content(a, b),
        _ => false,
    }
}

/// Le fichier du journal `relative` appartient-il à la même suite dans `old` et dans `new` ?
/// Oui si tous les autres fichiers que les deux journaux (un appareil, un document) ont en
/// commun sont identiques, octet pour octet : les mêmes numéros y portent la même chose. Sans
/// autre fichier commun, rien ne les distingue. Sert à tenir pour couvert un fichier de `old` refusé à la
/// lecture par l'exemplaire que `new` a, sain, sous ce nom.
fn same_suite(old: &Path, new: &Path, relative: &Path) -> bool {
    let (Some(dir), Some(file)) = (relative.parent(), relative.file_name()) else {
        return false;
    };
    let Ok(entries) = std::fs::read_dir(new.join(dir)) else {
        return false;
    };
    for entry in entries {
        let Ok(entry) = entry else { return false };
        let name = entry.file_name();
        if name == file || ignored(&name.to_string_lossy()) {
            continue;
        }
        let mine = old.join(dir).join(&name);
        if !mine.exists() {
            continue;
        }
        if !identical(&mine, &entry.path()) {
            return false;
        }
    }
    true
}

/// Répare l'exemplaire de `new` d'une pièce jointe **lu et refusé** (abîmé, tronqué) par celui
/// de `old` : copie dans un fichier temporaire, qui doit se déchiffrer à son tour, puis
/// renommage, si l'exemplaire de `new` ne se déchiffre toujours pas à cet instant. `false` : rien
/// à réparer ainsi (absente de `new`, pas lue, saine, ou abîmée des deux côtés).
fn repair_attachment(old: &Path, new: &Path, relative: &Path, name: &str, vault: &Vault) -> Result<bool> {
    let (here, there) = (old.join(relative), new.join(relative));
    if attachment_reading(&there, vault, name) != Opening::Refused {
        return Ok(false);
    }
    let temp = temp_beside(&there);
    let repaired = (|| -> Result<bool> {
        let mut buffer = vec![0u8; 1024 * 1024];
        if !matches!(copy_file(&here, &temp, &mut buffer, |_| Ok(()))?, Taken::Done(_)) {
            return Ok(false);
        }
        if !attachment_opens(&temp, vault, name) || attachment_opens(&there, vault, name) {
            return Ok(false);
        }
        std::fs::rename(&temp, &there)?;
        Ok(true)
    })();
    if !matches!(repaired, Ok(true)) {
        let _ = std::fs::remove_file(&temp);
    }
    repaired
}

/// Fichiers de l'ancien dossier que le nouveau n'a pas.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Uncovered {
    pub total: usize,
    /// Les premiers, en chemins relatifs au coffre.
    pub sample: Vec<String>,
}

/// Ce que `old` contient et que `new` n'a pas ([`Compare::covered`]) : un autre appareil écrit
/// peut-être encore dans l'ancien dossier, qu'il ne faut alors pas retirer. Lecture seule, faite
/// pour précéder un retrait : chaque pièce jointe de `new` est déchiffrée (une à la fois, en
/// mémoire), pour ne jamais retirer le dernier exemplaire qui se lit ; les versions de pages et
/// les fichiers de journal sont déchiffrés ; le reste n'est lu, en flux, que si les dates ne
/// départagent pas.
pub fn uncovered_files(old: &Path, new: &Path, vault: &Vault) -> Result<Uncovered> {
    Ok(Uncovered::of(uncovered(old, new, vault)?))
}

fn uncovered(old: &Path, new: &Path, vault: &Vault) -> Result<Vec<PathBuf>> {
    let compare = Compare::new(old, new, vault);
    Ok(walk(old)?
        .into_iter()
        .filter(|(relative, entry)| !compare.covered(relative, entry, Proof::Opens))
        .map(|(relative, _)| relative)
        .collect())
}

impl Uncovered {
    fn of(paths: Vec<PathBuf>) -> Self {
        Uncovered {
            total: paths.len(),
            sample: paths
                .iter()
                .take(SAMPLE)
                .map(|path| path.to_string_lossy().replace('\\', "/"))
                .collect(),
        }
    }
}

/// Ce qu'a fait [`remove_vault`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub files: u64,
    /// Pièces jointes du nouveau dossier qui ne se déchiffraient pas, réparées par l'exemplaire
    /// de l'ancien avant son retrait.
    pub repaired: u64,
    /// Le dossier contient encore autre chose (dossier de service d'un outil de synchronisation,
    /// fichier posé à la main) : il est resté en place.
    pub folder_kept: bool,
}

/// Retire l'ancien dossier du coffre, à la demande de l'utilisateur et après sa confirmation.
///
/// Refusé, sans rien retirer, si `new` n'est pas ce coffre relu avec la clé, si `old` n'est pas ce
/// même coffre, si l'un contient l'autre, ou si `old` contient un fichier que `new` n'a pas
/// ([`uncovered_files`]). L'en-tête part en premier, mis de côté sous un nom caché : le dossier
/// n'est plus un coffre pour personne pendant le retrait. Ne sont retirés que les fichiers du
/// coffre et les dossiers qu'ils laissent vides.
///
/// Chaque fichier est contrôlé trois fois : au parcours, avant de rien retirer ; une fois
/// l'en-tête de côté, tous ensemble, avant le premier retrait (`hooks.step` reçoit
/// [`CopyStep::Started`] juste avant) ; puis juste avant son retrait (`hooks.step` est appelé
/// entre les deux, avec son rang : les essais y glissent l'écriture d'un autre appareil). Un
/// appareil qui écrivait encore dans `old` pendant le premier parcours est ainsi vu avant que
/// rien ne soit retiré.
///
/// Un retrait qui échoue en cours de route (fichier réécrit entre-temps, support retiré,
/// annulation) **rend l'en-tête** sous son nom ([`restore_header`]) : un appareil qui écrit
/// encore dans `old` le retrouve, et ne reçoit pas « dossier introuvable » pour un dossier qui
/// est là. Seul un arrêt brutal le laisse de côté ; le retrait suivant reprend alors
/// ([`removal_started`]), et « Le garder » le rend. Chaque pièce jointe du nouveau dossier est déchiffrée au
/// premier contrôle : c'est son seul exemplaire qui va rester. Si celui de `new` ne se déchiffre
/// pas et que celui de `old` se déchiffre, il est d'abord réparé ([`Removed::repaired`]) : un
/// exemplaire abîmé à la même taille n'est pas vu par la complétion (elle ne relit pas les
/// pièces jointes), et son auteur ne la republie pas (son nom est déjà là).
pub fn remove_vault(old: &Path, new: &Path, vault: &Vault, hooks: &CopyHooks) -> Result<Removed> {
    verify_vault(new, vault)?;
    distinct(old, new)?;
    // Un retrait interrompu a mis l'en-tête de côté : il reprend.
    match read_header(old)?.or_else(|| set_aside_header(old)) {
        Some(header) if header.vault == vault.id() => {}
        Some(_) => return Err(SyncError::VaultDifferent),
        None => return Err(SyncError::NotAVault),
    }
    // L'en-tête, s'il est de côté (retrait repris après un arrêt brutal, ou mis de côté par
    // celui-ci), est rendu sous son nom si quoi que ce soit échoue avant que tout soit retiré.
    let (mut removed, repaired) = match check_and_remove(old, new, vault, hooks) {
        Ok(done) => done,
        Err(e) => {
            let _ = restore_header(old);
            return Err(e);
        }
    };
    let marker = old.join(REMOVAL_MARKER);
    if marker.exists() {
        std::fs::remove_file(&marker)?;
        removed += 1;
    }
    Ok(Removed {
        files: removed,
        repaired,
        folder_kept: !prune(old),
    })
}

/// Premier contrôle (et réparation des pièces jointes du nouveau dossier), puis
/// [`remove_files`]. Renvoie le nombre de fichiers retirés et de pièces jointes réparées.
fn check_and_remove(old: &Path, new: &Path, vault: &Vault, hooks: &CopyHooks) -> Result<(u64, u64)> {
    let mut left = Vec::new();
    let mut repaired = 0;
    for relative in uncovered(old, new, vault)? {
        if let Class::Attachment(name) = class(&relative) {
            if repair_attachment(old, new, &relative, name, vault)? {
                repaired += 1;
                continue;
            }
        }
        left.push(relative);
    }
    if !left.is_empty() {
        return Err(SyncError::FolderAhead(Uncovered::of(left)));
    }
    Ok((remove_files(old, new, vault, hooks)?, repaired))
}

/// Met l'en-tête de côté, puis retire les fichiers du coffre de `old` (sauf l'en-tête mis de
/// côté). Renvoie le nombre de fichiers retirés.
fn remove_files(old: &Path, new: &Path, vault: &Vault, hooks: &CopyHooks) -> Result<u64> {
    // L'en-tête part en premier : mis de côté sous un nom caché, le dossier n'est plus un coffre
    // pour personne, et un retrait interrompu se reconnaît et reprend.
    let marker = old.join(REMOVAL_MARKER);
    for name in [HEADER_FILE, RENAMED_HEADER_FILE] {
        let header = old.join(name);
        if header.is_file() {
            match marker.exists() {
                false => std::fs::rename(&header, &marker)?,
                true => std::fs::remove_file(&header)?,
            }
        }
    }
    (hooks.step)(CopyStep::Started)?;
    let files = walk(old)?;
    let compare = Compare::new(old, new, vault);
    let uncovered = |relative: &Path| {
        SyncError::FolderAhead(Uncovered {
            total: 1,
            sample: vec![relative.to_string_lossy().replace('\\', "/")],
        })
    };
    // Contrôle d'ensemble, l'en-tête de côté : ce qu'un appareil a écrit depuis le premier
    // parcours arrête tout avant le premier retrait.
    let mut ahead = Vec::new();
    for (relative, entry) in files.iter().filter(|(path, _)| !is_header(path)) {
        // (Une pièce jointe vient d'être déchiffrée par le premier contrôle : sa présence suffit ici.)
        if !compare.covered(relative, entry, Proof::Present) {
            ahead.push(relative.clone());
        }
    }
    if !ahead.is_empty() {
        return Err(SyncError::FolderAhead(Uncovered::of(ahead)));
    }
    let mut removed = 0;
    for (index, relative) in files.keys().filter(|path| !is_header(path)).enumerate() {
        (hooks.step)(CopyStep::File(index as u64))?;
        // Relu juste avant d'être retiré : un fichier réécrit depuis le contrôle (un autre
        // appareil y écrit encore) arrête tout, et reste là. L'intervalle entre ce contrôle et
        // le retrait ne se ferme pas tout à fait sur un dossier que d'autres peuvent écrire.
        let entry = match old.join(relative).metadata() {
            Ok(meta) => Entry {
                len: meta.len(),
                modified: meta.modified().ok(),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        if !compare.covered(relative, &entry, Proof::Present) {
            return Err(uncovered(relative));
        }
        std::fs::remove_file(old.join(relative))?;
        removed += 1;
    }
    Ok(removed)
}

/// Rend sous son nom l'en-tête qu'un retrait de `old` a mis de côté ([`remove_vault`]) : retrait
/// arrêté, ou « Le garder » choisi après un retrait commencé. Le dossier redevient un coffre pour
/// les appareils qui y écrivent encore. Rien n'est remplacé : si un en-tête est déjà là, celui mis
/// de côté (le même coffre) est seulement retiré. `true` si l'en-tête a été rendu.
///
/// Limite : la présence d'un en-tête et le renommage se font en deux temps. Un en-tête arrivé
/// entre les deux (rapporté par l'outil de synchronisation au même instant) serait remplacé par celui mis
/// de côté : c'est l'en-tête du même coffre, rien ne se perd.
pub fn restore_header(old: &Path) -> Result<bool> {
    let marker = old.join(REMOVAL_MARKER);
    if set_aside_header(old).is_none() {
        return Ok(false);
    }
    if is_vault(old) {
        std::fs::remove_file(&marker)?;
        return Ok(false);
    }
    std::fs::rename(&marker, old.join(HEADER_FILE))?;
    sync_dir(old);
    Ok(true)
}

/// Nom caché sous lequel [`remove_vault`] met l'en-tête de côté le temps du retrait.
const REMOVAL_MARKER: &str = ".inkoi-retrait.json";

/// L'en-tête mis de côté par un retrait interrompu, s'il se lit.
fn set_aside_header(old: &Path) -> Option<crate::VaultHeader> {
    serde_json::from_slice(&std::fs::read(old.join(REMOVAL_MARKER)).ok()?).ok()
}

/// Un retrait de ce dossier a-t-il commencé sans aboutir ? Il n'est plus un coffre (son en-tête
/// est de côté), mais [`remove_vault`] le reprend.
pub fn removal_started(old: &Path) -> bool {
    set_aside_header(old).is_some()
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
        let device = "0".repeat(32);
        let docs = Path::new("devices").join(&device).join("docs").join("y");
        for file in ["000000000000000a.enc", "s000000000000000a.enc"] {
            assert!(matches!(
                class(&docs.join(file)),
                Class::Journal { device: d, name: "y", file: f } if d == device && f == file
            ));
        }
        // Un fichier posé dans le dossier d'un journal, qui n'en est pas un : rien de connu.
        assert!(matches!(class(&docs.join("notes.txt")), Class::Other));
        assert!(matches!(
            class(&Path::new("devices").join(&device).join("pages").join("y.enc")),
            Class::Page(found) if found == device
        ));
        // Un dossier d'appareil qui n'en est pas un, un fichier posé là : rien de connu.
        assert!(matches!(class(Path::new("devices/x/pages/y.enc")), Class::Other));
        assert!(matches!(class(Path::new("attachments/y.enc")), Class::Attachment("y")));
        assert!(matches!(class(Path::new("attachments/y.txt")), Class::Other));
        assert!(matches!(class(Path::new("attachments/sous/y.enc")), Class::Other));
        assert!(matches!(class(Path::new("notylus-sync.json")), Class::Other));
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
