//! Bibliothèque des décors (« Mes images ») entre appareils (#665, `docs/SYNC-FORMAT.md` § 12).
//!
//! ```text
//! devices/<appareil>/decor-library.enc     registre de la bibliothèque, nature `decor-library`
//! ```
//!
//! Chaque appareil publie dans son dossier son registre entier (`inkoi_core::decor_library`) :
//! images présentes, retirées, et ce qu'il a reçu des autres. Les images elles-mêmes voyagent
//! comme toute pièce jointe ; seule leur liste est ici. À chaque passage, avant les pages :
//!
//! 1. les registres des autres appareils dont le fichier a changé (date, taille) sont lus ; un
//!    fichier illisible, non téléchargé (#659) ou d'un format plus récent n'est pas retenu, il est
//!    compté et relu au passage suivant, et tant qu'il ne se lit pas, rien n'est dit orphelin ici
//!    (`LibraryMark::unread`) : ce qu'il cite n'est pas connu ;
//! 2. le cœur les réunit au registre d'ici et réécrit la vue (`decor.library`) si elle change,
//!    sous le verrou de l'écrivain : une opération de l'interface passe avant ou après, jamais au
//!    milieu ;
//! 3. le registre est republié s'il n'est plus celui que dit le fichier d'ici.
//!
//! Le fichier d'ici est relu et réuni, avant la réunion, dès que son dossier, sa date ou sa taille
//! n'est plus ce que le registre a noté en l'écrivant ou en le relisant (`LibraryMark::file`) :
//! une base restaurée d'une vraie sauvegarde, aux repères cohérents, retrouve ainsi ce qui a été
//! publié depuis, et un autre dossier du coffre est relu avant d'être remplacé. Illisible ou non
//! téléchargé, il compte comme « pas encore lu » (rien n'est dit orphelin) et n'est pas remplacé.
//! Sinon, son contenu est celui que le registre a écrit ou lu : il est remplacé sans être relu.
//!
//! Un passage sans changement ne lit que les repères du registre, la vue (pour une liste écrite
//! sans le registre) et la date de chaque fichier ; il n'écrit rien.

use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use inkoi_core::decor_library::{state_digest, LibraryState, Refusal};
use inkoi_core::SqliteStore;
use serde_json::Value;

use crate::engine::{absent, is_device_id, stamp_of, write_atomic, SyncOptions, SyncReport, DEVICES_DIR};
use crate::error::{Result, SyncError};
use crate::record::{open_json, seal_json};

/// Registre de la bibliothèque d'un appareil, dans son dossier.
pub const DECOR_LIBRARY_FILE: &str = "decor-library.enc";
/// Nature du fichier, liée à son chiffré.
const NATURE: &str = "decor-library";
/// En deçà de cet âge, un fichier est relu à chaque passage (dates à la seconde des partages).
const RECENT: std::time::Duration = std::time::Duration::from_secs(120);

/// Ce que dit un fichier de bibliothèque lu.
enum Reading {
    Read(LibraryState),
    /// D'une version plus récente : laissé de côté (compté dans `newer`).
    Newer,
    /// Illisible ou non téléchargé : compté par `SyncReport::refused` ou dans `unreadable`.
    Refused,
}

fn read_library(
    options: &SyncOptions,
    path: &Path,
    read: &std::io::Result<Vec<u8>>,
    report: &mut SyncReport,
) -> Reading {
    let value = read
        .as_ref()
        .ok()
        .and_then(|data| open_json::<Value>(options.vault, NATURE, data).ok());
    match value.as_ref().map(LibraryState::read) {
        Some(Ok(state)) => Reading::Read(state),
        Some(Err(Refusal::Newer)) => {
            report.newer += 1;
            Reading::Newer
        }
        Some(Err(Refusal::Damaged)) => {
            report.unreadable += 1;
            Reading::Refused
        }
        None => {
            report.refused(path, read);
            Reading::Refused
        }
    }
}

/// Réunit les bibliothèques des autres appareils et publie celle d'ici. Rend vrai si la
/// bibliothèque vue par l'interface a changé.
pub(crate) fn sync_decor_library(
    store: &Mutex<SqliteStore>,
    options: &SyncOptions,
    report: &mut SyncReport,
) -> Result<bool> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let own_path = options
        .root
        .join(DEVICES_DIR)
        .join(options.device)
        .join(DECOR_LIBRARY_FILE);
    let mark = lock()?.decor_library_mark()?;

    // 1. Registres des autres appareils, s'ils ont changé.
    let mut received = Vec::new();
    let mut stamps = Vec::new();
    let mut unread = Vec::new();
    if let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) {
        for device in devices.flatten() {
            let Some(id) = device
                .file_name()
                .to_str()
                .filter(|n| is_device_id(n))
                .map(str::to_owned)
            else {
                continue;
            };
            if id == options.device {
                continue;
            }
            let path = device.path().join(DECOR_LIBRARY_FILE);
            let relative = format!("{DEVICES_DIR}/{id}/{DECOR_LIBRARY_FILE}");
            if let Ok(meta) = std::fs::metadata(&path) {
                let stamp = stamp_of(&meta);
                let recent = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.elapsed().ok())
                    .is_none_or(|age| age < RECENT);
                if !recent && lock()?.sync_file_stamp(&relative)?.as_deref() == Some(stamp.as_str()) {
                    continue;
                }
                let read = std::fs::read(&path);
                if absent(&read) {
                    continue;
                }
                match read_library(options, &path, &read, report) {
                    Reading::Read(state) => {
                        received.push(state);
                        stamps.push((relative, stamp));
                    }
                    Reading::Newer | Reading::Refused => unread.push(id),
                }
            } else {
                // Rien à lire (pas de bibliothèque publiée), ou un fichier dont le système ne dit
                // rien : il est tenté comme les autres fichiers du coffre.
                let read = std::fs::read(&path);
                if absent(&read) {
                    continue;
                }
                if !matches!(read_library(options, &path, &read, report), Reading::Read(_)) {
                    unread.push(id);
                }
            }
        }
    }

    // Le fichier d'ici, s'il n'est plus celui que ce registre a écrit ou lu en dernier (base
    // restaurée d'une sauvegarde : il porte ce qui a été publié depuis ; autre dossier du coffre ;
    // fichier recopié). Seul cet appareil l'écrit : le dossier, la date et la taille suffisent,
    // même récent. Il ne se lit pas : rien n'est dit orphelin, et il n'est pas remplacé.
    let folder = format!("{}|", options.root.display());
    let mut own: Option<(String, String)> = None;
    if let Ok(meta) = std::fs::metadata(&own_path) {
        let file = format!("{folder}{}", stamp_of(&meta));
        if file != mark.file {
            let read = std::fs::read(&own_path);
            if !absent(&read) {
                match read_library(options, &own_path, &read, report) {
                    Reading::Read(state) => {
                        own = Some((file, state_digest(&state)));
                        received.push(state);
                    }
                    Reading::Newer | Reading::Refused => {
                        unread.push(options.device.to_owned());
                        let merged = merge(store, &received, &stamps, unread)?;
                        return Ok(merged);
                    }
                }
            }
        }
    }

    // 2. Réunion, sous le verrou de l'écrivain ; les fichiers lus ne sont tenus pour lus qu'avec
    // elle.
    let now = Utc::now();
    let changed = merge(store, &received, &stamps, unread)?;

    // 3. Publication, si le registre n'est plus celui que dit le fichier d'ici. Celui-ci, s'il n'a
    // pas été relu, est celui que ce registre a écrit ou lu en dernier : son contenu est déjà
    // réuni, il peut être remplacé sans être relu (même non téléchargé).
    let mark = lock()?.decor_library_mark()?;
    if let Some((file, print)) = &own {
        // Le fichier relu dit déjà tout le registre : rien à réécrire.
        if *print == mark.state {
            lock()?.decor_library_published(print, file)?;
            return Ok(changed);
        }
    }
    let exists = own_path.is_file();
    if mark.state.is_empty() || (own.is_none() && exists && mark.published == mark.state) {
        return Ok(changed);
    }
    let (state, print) = lock()?.decor_library_state(now)?;
    if state.entries.is_empty() && !exists {
        return Ok(changed);
    }
    write_atomic(&own_path, &seal_json(options.vault, NATURE, &state)?)?;
    let file = std::fs::metadata(&own_path)
        .map(|m| format!("{folder}{}", stamp_of(&m)))
        .unwrap_or_default();
    lock()?.decor_library_published(&print, &file)?;
    Ok(changed)
}

/// Réunit les registres lus, note les fichiers lus et ceux qui ne se lisent pas, sous le verrou
/// de l'écrivain. Rend vrai si la bibliothèque vue par l'interface a changé.
fn merge(
    store: &Mutex<SqliteStore>,
    received: &[LibraryState],
    stamps: &[(String, String)],
    unread: Vec<String>,
) -> Result<bool> {
    let now = Utc::now();
    let merged = store.lock().map_err(|_| SyncError::Poisoned)?.transaction(|store| {
        let merged = store.decor_library_merge(received, now)?;
        for (path, stamp) in stamps {
            store.put_sync_file_stamp(path, stamp)?;
        }
        store.decor_library_unread(unread)?;
        Ok(merged)
    })?;
    Ok(merged.changed)
}

/// Oublie les copies d'ici tenues pour des images pas encore arrivées, une fois arrivées
/// (`inkoi_core::decor_library::STANDINS_KEY`). Sans copie tenue : une seule lecture.
pub(crate) fn settle_arrivals(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<()> {
    let Some(dir) = options.attachments else {
        return Ok(());
    };
    store
        .lock()
        .map_err(|_| SyncError::Poisoned)?
        .decor_library_arrived(|id| dir.join(id).is_file())?;
    Ok(())
}
