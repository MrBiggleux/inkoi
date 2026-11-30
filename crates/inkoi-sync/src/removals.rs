//! Retraits de pièces jointes (M2.3, ADR 0020, `docs/SYNC-FORMAT.md` § 6).
//!
//! La synchronisation des pièces jointes fait l'union des dossiers : un fichier retiré d'un
//! appareil reviendrait du coffre, et un fichier retiré du coffre y reviendrait depuis tout
//! appareil qui le garde. Un retrait est donc publié :
//!
//! - l'appareil qui retire un fichier le note dans `devices/<appareil>/attachments-removed.enc`
//!   (identifiant et date), puis efface une fois la copie du coffre ;
//! - les autres lisent ces listes et se règlent sur ce qui cite le fichier chez eux : cité ou
//!   gardé, il reste (et revient au coffre s'il y manque) ; inconnu, il attend ; libre, il est mis
//!   de côté avec son propre délai. Un fichier listé qui manque ici n'est téléchargé que s'il est
//!   cité ou gardé ici.
//!
//! Le calcul de ce qui cite (tout l'inventaire du cœur) ne se fait que si un identifiant listé
//! concerne l'appareil, et que la liste ou la base a changé depuis le dernier calcul.

use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;

use chrono::Utc;
use inkoi_core::citations::cleanup::RemovedAttachment;
use inkoi_core::{is_attachment_id, Database, SqliteStore};

use crate::engine::{write_atomic, SyncOptions, SyncReport, ATTACHMENTS_DIR, DEVICES_DIR};
use crate::error::{Result, SyncError};
use crate::record::{open_attachment, open_json, seal_attachment, seal_json};

/// Liste des retraits d'un appareil, dans son dossier.
pub(crate) const REMOVED_FILE: &str = "attachments-removed.enc";
/// Nature du fichier, liée à son chiffré.
const NATURE: &str = "attachments-removed";
/// Empreinte du dernier calcul (`SqliteStore::attachment_holds_stamp`) : ni identifiant ni
/// contenu.
pub const CHECKED_KEY: &str = "sync.attachmentRemovals";

/// Publie la liste des retraits de cet appareil, puis efface du coffre, une fois, la copie de
/// ceux qui n'y ont pas encore été effacés. Rend les identifiants listés par tous les appareils.
pub(crate) fn publish(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<HashSet<String>> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let (local, pending) = {
        let store = lock()?;
        (
            store.attachments_removed_published(Utc::now())?,
            store.attachments_vault_pending()?,
        )
    };
    let own = options.root.join(DEVICES_DIR).join(options.device).join(REMOVED_FILE);
    let published = std::fs::read(&own)
        .ok()
        .and_then(|data| open_json::<Vec<RemovedAttachment>>(options.vault, NATURE, &data).ok());
    // La liste d'abord : un appareil qui verrait la copie disparaître sans elle la remettrait.
    let stale = match &published {
        Some(list) => *list != local,
        None => !local.is_empty(),
    };
    if stale {
        write_atomic(&own, &seal_json(options.vault, NATURE, &local)?)?;
    }
    if !pending.is_empty() {
        let remote_dir = options.root.join(ATTACHMENTS_DIR);
        for id in &pending {
            let path = remote_dir.join(format!("{}.enc", options.vault.file_name("attachment", id)));
            match std::fs::remove_file(&path) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(error.into()),
            }
        }
        lock()?.attachments_vault_cleared(&pending)?;
    }
    let mut listed: HashSet<String> = local.into_iter().map(|r| r.id).collect();
    if let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) {
        for device in devices.flatten() {
            if device.file_name().to_str() == Some(options.device) {
                continue;
            }
            let Ok(data) = std::fs::read(device.path().join(REMOVED_FILE)) else {
                continue;
            };
            // Illisible pour l'instant (copie en cours) : relue au prochain passage.
            if let Ok(list) = open_json::<Vec<RemovedAttachment>>(options.vault, NATURE, &data) {
                listed.extend(list.into_iter().map(|r| r.id).filter(|id| is_attachment_id(id)));
            }
        }
    }
    Ok(listed)
}

/// Règle les fichiers listés que l'union a laissés de côté (`listed`), après l'application des
/// pages reçues : ce qui les cite ici est alors à jour.
pub(crate) fn settle(
    store: &Mutex<SqliteStore>,
    db: Option<&Database>,
    options: &SyncOptions,
    listed: &HashSet<String>,
    report: &mut SyncReport,
) -> Result<()> {
    let Some(local_dir) = options.attachments else {
        return Ok(());
    };
    if listed.is_empty() {
        return Ok(());
    }
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let remote_dir = options.root.join(ATTACHMENTS_DIR);
    let in_vault = |id: &str| {
        remote_dir
            .join(format!("{}.enc", options.vault.file_name("attachment", id)))
            .is_file()
    };
    let here = |id: &str| local_dir.join(id).is_file();
    let seen = lock()?.attachments_removals_seen()?;
    let mut unseen = Vec::new();
    let mut upload = Vec::new();
    let mut download = Vec::new();
    for id in listed {
        match (here(id), in_vault(id)) {
            (true, vault) => {
                if !seen.contains(id) {
                    unseen.push(id.clone());
                }
                if !vault {
                    upload.push(id.clone());
                }
            }
            (false, true) => download.push(id.clone()),
            (false, false) => {}
        }
    }
    let mut pending: Vec<String> = unseen.iter().chain(&upload).chain(&download).cloned().collect();
    pending.sort();
    pending.dedup();
    if pending.is_empty() {
        return Ok(());
    }
    let stamp = lock()?.attachment_holds_stamp(&pending)?;
    let checked = lock()?.get_setting(CHECKED_KEY)?;
    if checked.as_ref().and_then(|v| v.as_str()) == Some(stamp.as_str()) {
        return Ok(());
    }
    let holds = match db {
        Some(db) => db.read(|s| s.attachment_holds(&pending))?,
        None => lock()?.attachment_holds(&pending)?,
    };
    unseen.sort();
    let put = lock()?.attachments_apply_removals(&unseen, &holds, Utc::now())?;
    report.attachments_set_aside += put.len();
    for id in upload.iter().filter(|id| holds.of(id) == Some(true)) {
        let data = match std::fs::read(local_dir.join(id)) {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.into()),
        };
        let name = options.vault.file_name("attachment", id);
        write_atomic(
            &remote_dir.join(format!("{name}.enc")),
            &seal_attachment(options.vault, id, &data)?,
        )?;
        report.attachments_sent += 1;
    }
    for id in download.iter().filter(|id| holds.of(id) == Some(true)) {
        if receive(options, &remote_dir, local_dir, id)? {
            report.attachments_received += 1;
        } else {
            report.unreadable += 1;
        }
    }
    lock()?.set_setting(CHECKED_KEY, &serde_json::json!(stamp))?;
    Ok(())
}

/// Copie ici un fichier du coffre ; `false` s'il ne se lit pas encore.
fn receive(options: &SyncOptions, remote_dir: &Path, local_dir: &Path, id: &str) -> Result<bool> {
    let name = options.vault.file_name("attachment", id);
    let received = std::fs::read(remote_dir.join(format!("{name}.enc")))
        .map_err(SyncError::from)
        .and_then(|data| open_attachment(options.vault, &data));
    match received {
        Ok((found, data)) if found == id => {
            write_atomic(&local_dir.join(id), &data)?;
            Ok(true)
        }
        _ => Ok(false),
    }
}
