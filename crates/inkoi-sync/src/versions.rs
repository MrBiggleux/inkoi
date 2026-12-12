//! Versions nommées dans le coffre (V1.6, ADR 0018 §6, étape 2).
//!
//! ```text
//! devices/<appareil>/versions/<page>/<version>.enc     une version nommée, nature `version`
//! ```
//!
//! - **Publier** : chaque version nommée de cet appareil (sauf journal scellé, sauf celles reçues
//!   d'un autre appareil) a son fichier, écrit une fois et réécrit seulement si son nom change.
//!   Retirer le nom ou supprimer la version retire le fichier (cet appareil n'écrit que chez lui).
//! - **Recevoir** : les fichiers des autres appareils, lus quand leur empreinte (date, taille)
//!   change, après l'application des pages (la page de la version existe alors). Une version
//!   déjà là n'est pas dupliquée ; un nom changé suit. Une version dont la page n'est pas (encore)
//!   ici est relue au passage suivant. Retirée du coffre par son auteur, elle reste ici : rien
//!   n'est perdu. Supprimée ici, elle n'y revient pas, même si son fichier est relu (dossier du
//!   coffre changé, date arrondie par le support) : réglage local `sync.versionsDeleted`.
//! - **Suivi** : réglage local `sync.versions` (jamais synchronisé) : versions publiées (page et
//!   nom) et versions reçues.

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;

use inkoi_core::versions::{VersionRecord, VERSIONS_SYNC_KEY, VERSION_RECORD_FORMAT};
use inkoi_core::SqliteStore;
use serde::{Deserialize, Serialize};

use crate::engine::{is_device_id, stamp_of, write_atomic, SyncOptions, SyncReport, DEVICES_DIR};
use crate::error::{Result, SyncError};
use crate::record::{open_json, seal_json};

/// Dossier des versions nommées d'un appareil.
pub const VERSIONS_DIR: &str = "versions";

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Tracking {
    /// Versions publiées par cet appareil : identifiant → (page, nom publié).
    #[serde(default)]
    published: BTreeMap<String, (String, String)>,
    /// Versions reçues d'un autre appareil : jamais republiées d'ici.
    #[serde(default)]
    received: BTreeSet<String>,
}

pub(crate) fn sync_versions(store: &Mutex<SqliteStore>, options: &SyncOptions, report: &mut SyncReport) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let mut tracking: Tracking = lock()?
        .get_setting(VERSIONS_SYNC_KEY)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default();
    let before = serde_json::to_value(&tracking).unwrap_or_default();
    receive(store, options, report, &mut tracking)?;
    publish(store, options, report, &mut tracking)?;
    let after = serde_json::to_value(&tracking).unwrap_or_default();
    if after != before {
        lock()?.set_setting(VERSIONS_SYNC_KEY, &after)?;
    }
    Ok(())
}

fn version_path(options: &SyncOptions, device: &str, page_id: &str, version_id: &str) -> std::path::PathBuf {
    options
        .root
        .join(DEVICES_DIR)
        .join(device)
        .join(VERSIONS_DIR)
        .join(options.vault.file_name("page", page_id))
        .join(format!("{}.enc", options.vault.file_name("version", version_id)))
}

fn publish(
    store: &Mutex<SqliteStore>,
    options: &SyncOptions,
    report: &mut SyncReport,
    tracking: &mut Tracking,
) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let named: Vec<_> = lock()?
        .named_versions()?
        .into_iter()
        .filter(|v| !tracking.received.contains(&v.id))
        .collect();
    // Versions qui ne sont plus nommées (ou supprimées) : leur fichier part.
    let keep: BTreeSet<&str> = named.iter().map(|v| v.id.as_str()).collect();
    let gone: Vec<String> = tracking
        .published
        .keys()
        .filter(|id| !keep.contains(id.as_str()))
        .cloned()
        .collect();
    for id in gone {
        if let Some((page, _)) = tracking.published.remove(&id) {
            let path = version_path(options, options.device, &page, &id);
            match std::fs::remove_file(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
            if let Some(dir) = path.parent() {
                // Dossier de la page vide : retiré aussi (échoue sans dommage s'il ne l'est pas).
                let _ = std::fs::remove_dir(dir);
            }
        }
    }
    for version in named {
        let current = (version.page_id.clone(), version.label.clone());
        let path = version_path(options, options.device, &version.page_id, &version.id);
        if tracking.published.get(&version.id) == Some(&current) && path.exists() {
            continue;
        }
        let record = lock()?.version_record(&version.id)?;
        write_atomic(&path, &seal_json(options.vault, "version", &record)?)?;
        tracking.published.insert(version.id, current);
        report.versions_sent += 1;
    }
    Ok(())
}

fn receive(
    store: &Mutex<SqliteStore>,
    options: &SyncOptions,
    report: &mut SyncReport,
    tracking: &mut Tracking,
) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let stamps = lock()?.sync_file_stamps()?;
    let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) else {
        return Ok(());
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
        if device_id == options.device {
            continue;
        }
        let Ok(pages) = std::fs::read_dir(device.path().join(VERSIONS_DIR)) else {
            continue;
        };
        for page in pages.flatten() {
            let page_name = page.file_name().to_string_lossy().into_owned();
            if page_name.starts_with('.') {
                continue;
            }
            let Ok(files) = std::fs::read_dir(page.path()) else {
                continue;
            };
            for file in files.flatten() {
                let name = file.file_name().to_string_lossy().into_owned();
                if name.starts_with('.') || !name.ends_with(".enc") {
                    continue;
                }
                let path = format!("{DEVICES_DIR}/{device_id}/{VERSIONS_DIR}/{page_name}/{name}");
                let stamp = file.metadata().map(|m| stamp_of(&m)).unwrap_or_default();
                if stamps.get(&path) == Some(&stamp) {
                    continue;
                }
                let read = std::fs::read(file.path());
                let record = read
                    .as_ref()
                    .ok()
                    .and_then(|data| open_json::<serde_json::Value>(options.vault, "version", data).ok());
                let Some(value) = record else {
                    // Copie en cours, non téléchargée (#659) : relue au passage suivant.
                    report.refused(&file.path(), &read);
                    continue;
                };
                let format = value.get("format").and_then(serde_json::Value::as_u64).unwrap_or(0);
                if format > u64::from(VERSION_RECORD_FORMAT) {
                    report.newer += 1;
                    continue;
                }
                let Ok(record) = serde_json::from_value::<VersionRecord>(value) else {
                    report.unreadable += 1;
                    continue;
                };
                let store = lock()?;
                // Supprimée ici : elle n'y revient pas, quel que soit l'état de l'empreinte de
                // son fichier (dossier changé, date arrondie par le support). Le fichier est
                // tenu pour lu.
                if store.version_deleted_here(&record.id)? {
                    store.put_sync_file_stamp(&path, &stamp)?;
                    continue;
                }
                match store.import_version_record(&record) {
                    Ok(true) => {
                        store.put_sync_file_stamp(&path, &stamp)?;
                        tracking.received.insert(record.id);
                        report.versions_received += 1;
                    }
                    // Page pas encore arrivée : relue au passage suivant.
                    Ok(false) => {}
                    // Enregistrement abîmé : laissé de côté, jamais rangé à moitié.
                    Err(_) => report.unreadable += 1,
                }
            }
        }
    }
    Ok(())
}
