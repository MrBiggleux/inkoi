//! Retraits de pièces jointes (M2.3, ADR 0020, `docs/SYNC-FORMAT.md` § 6).
//!
//! La synchronisation des pièces jointes fait l'union des dossiers : un fichier retiré d'un
//! appareil reviendrait du coffre, et un fichier retiré du coffre y reviendrait depuis tout
//! appareil qui le garde. Un retrait est donc publié :
//!
//! - l'appareil qui retire un fichier le note dans `devices/<appareil>/attachments-removed.enc`
//!   (identifiant et date), en tête du passage ([`publish`]) ;
//! - l'union des dossiers laisse de côté les identifiants listés par un appareil ([`listed`]) ;
//! - après l'application des pages reçues ([`settle`]), chacun est réglé sur ce qui le cite ici.
//!   Un retrait de cet appareil : copie du coffre effacée une fois si rien ne le cite, retrait
//!   retiré de la liste si quelque chose le cite de nouveau (la copie redescend), attente si une
//!   source n'a pas été lue. Un retrait reçu : fichier cité ou gardé, il reste (et revient au
//!   coffre s'il y manque) ; inconnu, il attend ; libre, il est mis de côté avec son propre délai.
//!   Un fichier listé qui manque ici n'est téléchargé que s'il est cité ou gardé ici.
//!
//! Le calcul de ce qui cite (tout l'inventaire du cœur) ne se fait que si un identifiant listé
//! concerne l'appareil, et qu'il peut avoir changé : liste en attente ou clés du journal ouvertes
//! différentes, pages, documents, versions, espaces ou bibliothèque des décors envoyés ou reçus
//! par ce passage, dernier calcul en échec, ou plus d'une heure depuis le dernier.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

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

/// Dernier calcul mené à bien, par coffre, appareil et base ouverte : empreinte des retraits en
/// attente et des clés du journal ouvertes, et son heure. En mémoire ; au lancement, le calcul
/// est refait une fois.
static CHECKED: LazyLock<Mutex<HashMap<String, (String, Instant)>>> = LazyLock::new(Default::default);

/// Au plus tard, le calcul est refait au bout de ce délai : une citation nouvelle hors des pages
/// (réglage) ne passe par aucun envoi. Une bibliothèque des décors reçue en est un (#665).
const RECHECK: Duration = Duration::from_secs(60 * 60);

/// Le passage a reçu ou envoyé quelque chose qui peut citer une pièce jointe : une écriture locale
/// part au passage qui la suit, une page reçue est déjà appliquée.
fn pass_changed(report: &SyncReport) -> bool {
    report.sent
        + report.received
        + report.deleted
        + report.docs_sent
        + report.docs_received
        + report.versions_sent
        + report.versions_received
        > 0
        || report.spaces_changed
        || report.decor_library_changed
}

/// Publie la liste des retraits de cet appareil (avant tout effacement de la copie du coffre :
/// un appareil qui verrait la copie disparaître sans elle la remettrait).
pub(crate) fn publish(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<()> {
    let local = store
        .lock()
        .map_err(|_| SyncError::Poisoned)?
        .attachments_removed_published(Utc::now())?;
    let own = options.root.join(DEVICES_DIR).join(options.device).join(REMOVED_FILE);
    let published = std::fs::read(&own)
        .ok()
        .and_then(|data| open_json::<Vec<RemovedAttachment>>(options.vault, NATURE, &data).ok());
    let stale = match &published {
        Some(list) => *list != local,
        None => !local.is_empty(),
    };
    if stale {
        write_atomic(&own, &seal_json(options.vault, NATURE, &local)?)?;
    }
    Ok(())
}

/// Identifiants listés par un retrait, de cet appareil (relus en base juste avant l'union) ou
/// d'un autre ; un identifiant qui n'en est pas un (`../…`) est écarté.
pub(crate) fn listed(
    store: &Mutex<SqliteStore>,
    options: &SyncOptions,
    report: &mut SyncReport,
) -> Result<HashSet<String>> {
    let mut listed = store
        .lock()
        .map_err(|_| SyncError::Poisoned)?
        .attachments_removed_ids()?;
    if let Ok(devices) = std::fs::read_dir(options.root.join(DEVICES_DIR)) {
        for device in devices.flatten() {
            if device.file_name().to_str() == Some(options.device) {
                continue;
            }
            let path = device.path().join(REMOVED_FILE);
            let read = std::fs::read(&path);
            if crate::engine::absent(&read) {
                continue;
            }
            // Illisible pour l'instant (copie en cours, abîmée, non téléchargée) : comptée comme les
            // autres fichiers du coffre (#662), et relue au prochain passage.
            match read
                .as_ref()
                .ok()
                .and_then(|data| open_json::<Vec<RemovedAttachment>>(options.vault, NATURE, data).ok())
            {
                Some(list) => listed.extend(list.into_iter().map(|r| r.id)),
                None => report.refused(&path, &read),
            }
        }
    }
    listed.retain(|id| is_attachment_id(id));
    Ok(listed)
}

/// Règle les fichiers listés que l'union a laissés de côté (`listed`), et la copie du coffre des
/// retraits de cet appareil, après l'application des pages reçues : ce qui les cite ici est
/// alors à jour. Une copie du coffre qui ne s'efface pas est comptée, pas fatale : le passage
/// continue, et l'essai reprend au suivant. Une remise au coffre ou un téléchargement qui échouent
/// à l'écriture font échouer le passage, comme dans l'union des dossiers ; une copie reçue
/// illisible (copie en cours) est comptée et retentée.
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
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let remote_dir = options.root.join(ATTACHMENTS_DIR);
    let vault_path = |id: &str| remote_dir.join(format!("{}.enc", options.vault.file_name("attachment", id)));
    let here = |id: &str| local_dir.join(id).is_file();
    let (seen, own, mut clear) = {
        let store = lock()?;
        (
            store.attachments_removals_seen()?,
            store.attachments_removed_ids()?,
            store.attachments_vault_pending()?,
        )
    };
    let mut unseen = Vec::new();
    let mut upload = Vec::new();
    let mut download = Vec::new();
    for id in listed {
        match (here(id), vault_path(id).is_file()) {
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
    let mut pending: Vec<String> = unseen
        .iter()
        .chain(&upload)
        .chain(&download)
        .chain(&clear)
        .cloned()
        .collect();
    pending.sort();
    pending.dedup();
    if pending.is_empty() {
        return Ok(());
    }
    let key = format!(
        "{}|{}|{:p}",
        options.root.display(),
        options.device,
        store as *const Mutex<SqliteStore>
    );
    let stamp = lock()?.attachment_holds_stamp(&pending)?;
    let fresh = CHECKED
        .lock()
        .map_err(|_| SyncError::Poisoned)?
        .get(&key)
        .is_some_and(|(last, at)| *last == stamp && at.elapsed() < RECHECK);
    if fresh && !pass_changed(report) {
        return Ok(());
    }
    let holds = match db {
        Some(db) => db.read(|s| s.attachment_holds(&pending))?,
        None => lock()?.attachment_holds(&pending)?,
    };
    let mut failed = false;

    // Retraits de cet appareil : cités de nouveau, ils sortent de la liste (leur copie reste au
    // coffre et redescend) ; inconnus, ils attendent ; libres, leur copie est effacée.
    let withdrawn: Vec<String> = pending
        .iter()
        .filter(|id| own.contains(*id) && holds.of(id) == Some(true))
        .cloned()
        .collect();
    lock()?.attachments_withdraw_removals(&withdrawn)?;
    // Les autres attendent l'effacement, décidé plus bas sous l'écrivain.
    clear.retain(|id| !withdrawn.contains(id) && holds.of(id).is_none_or(|held| !held));
    let mut kept = Vec::new();
    if !clear.is_empty() {
        // Relu sous le verrou de l'écrivain, tenu jusqu'à l'effacement : aucune écriture (version
        // restaurée, page enregistrée) ne peut citer le fichier entre la lecture et l'effacement de
        // ce qui est peut-être sa dernière copie. Seul ce calcul décide : libre, la copie part ;
        // cité ou inconnu (journal verrouillé, source abîmée), elle attend.
        let store = lock()?;
        let now = store.attachment_holds(&clear)?;
        clear.retain(|id| now.of(id) == Some(false));
        // Noté effacé d'abord : un arrêt entre les deux laisse la copie au coffre (de la place,
        // pas une perte), plutôt qu'un effacement refait plus tard sur une copie qu'un autre
        // appareil vient de remettre.
        store.attachments_vault_cleared(&clear)?;
        for id in &clear {
            match std::fs::remove_file(vault_path(id)) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => kept.push(id.clone()),
            }
        }
        if !kept.is_empty() {
            store.attachments_vault_not_cleared(&kept)?;
        }
    }
    if !kept.is_empty() {
        report.attachments_unremoved += kept.len();
        failed = true;
    }

    // Retraits reçus.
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
        if receive(options, &remote_dir, local_dir, id, report)? {
            report.attachments_received += 1;
        } else {
            // Copie en cours, non téléchargée (compté par `receive`) : retentée au passage suivant.
            failed = true;
        }
    }
    // Un échec efface le dernier calcul : le passage suivant le refait, même sans rien de neuf.
    let mut checked = CHECKED.lock().map_err(|_| SyncError::Poisoned)?;
    if failed {
        checked.remove(&key);
    } else {
        checked.insert(key, (stamp, Instant::now()));
    }
    Ok(())
}

/// Copie ici un fichier du coffre ; `false` s'il ne se lit pas encore (compté dans `report`,
/// non téléchargé ou illisible) : rien n'est alors écrit ici.
fn receive(
    options: &SyncOptions,
    remote_dir: &Path,
    local_dir: &Path,
    id: &str,
    report: &mut SyncReport,
) -> Result<bool> {
    let name = options.vault.file_name("attachment", id);
    let path = remote_dir.join(format!("{name}.enc"));
    let read = std::fs::read(&path);
    let received = read
        .as_ref()
        .ok()
        .and_then(|data| open_attachment(options.vault, data).ok());
    match received {
        Some((found, data)) if found == id => {
            write_atomic(&local_dir.join(id), &data)?;
            Ok(true)
        }
        _ => {
            report.refused(&path, &read);
            Ok(false)
        }
    }
}
