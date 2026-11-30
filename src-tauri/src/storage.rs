//! Place prise sur le disque et compactage de la base à la demande (M2.1, Réglages › Données).
//! Les règles sont dans le cœur (`inkoi_core::storage`) : ici, seulement ce que l'application
//! sait de plus que lui, le dossier des pièces jointes et la synchronisation en cours.

use inkoi_core::citations::cleanup::AsideReport;
use inkoi_core::citations::AttachmentInventory;
use inkoi_core::storage::{Compaction, StorageUsage};
use inkoi_core::Database;
use tauri::AppHandle;

use crate::commands::attachments_dir;
use crate::db;
use crate::error::Result as CmdResult;
use crate::sync::SyncHandle;

/// Taille de la base (journal d'écriture compris), des versions et du dossier des pièces jointes.
/// Aucune page n'est lue ; le parcours du dossier se fait hors du fil de l'interface.
#[tauri::command]
pub async fn storage_usage(app: AppHandle) -> CmdResult<StorageUsage> {
    let files = attachments_dir(&app)?;
    db::blocking(app, move |state| Ok(state.db.storage_usage(&files)?)).await
}

/// Toutes les pièces jointes, avec ce qui cite chacune (M2.2, lecture seule) : toute la base est
/// lue, sur un lecteur du pool (les enregistrements n'attendent pas), hors du fil de l'interface.
#[tauri::command]
pub async fn storage_attachments(app: AppHandle) -> CmdResult<AttachmentInventory> {
    let files = attachments_dir(&app)?;
    db::blocking(app, move |state| {
        Ok(state.db.read(|s| s.attachment_inventory(&files))?)
    })
    .await
}

/// Met de côté celles des pièces jointes `ids` qui sont orphelines (M2.3, ADR 0020) : le cœur
/// recalcule l'inventaire sur l'écrivain, et refuse ce qui ne l'est plus. Rien n'est effacé ici :
/// le retrait se fait au bout du délai (`attachments_purge_due`).
#[tauri::command]
pub async fn storage_attachments_set_aside(app: AppHandle, ids: Vec<String>) -> CmdResult<AsideReport> {
    let files = attachments_dir(&app)?;
    db::blocking(app, move |state| {
        Ok(state.db.write(|s| s.attachments_set_aside(&files, &ids))?)
    })
    .await
}

/// Annule la mise de côté des pièces jointes `ids` (« Remettre »).
#[tauri::command]
pub async fn storage_attachments_restore(app: AppHandle, ids: Vec<String>) -> CmdResult<u32> {
    db::blocking(app, move |state| Ok(state.db.write(|s| s.attachments_restore(&ids))?)).await
}

/// Retire, en tâche de fond, ce qui est mis de côté depuis le délai et toujours orphelin : à
/// l'ouverture du journal, dont les entrées scellées empêchaient de le vérifier. Sans échéance
/// passée, rien n'est calculé.
pub(crate) fn spawn_attachments_purge(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let Ok(files) = attachments_dir(&app) else { return };
        let state = app.state::<crate::AppState>();
        if let Err(e) = state.db.write(|s| s.attachments_purge_due(&files)) {
            eprintln!("retrait des pièces jointes reporté : {e}");
        }
    });
}

/// Compacte la base, hors du fil de l'interface : rend la taille avant et après. Refusée pendant
/// une synchronisation, et tant qu'une longue écriture tient la base (import, page que l'on
/// allège) ; refusée aussi si la base est abîmée ou si la place libre manque. Dans tous ces cas,
/// rien n'est écrit.
#[tauri::command]
pub async fn storage_compact(app: AppHandle) -> CmdResult<Compaction> {
    db::blocking(app, |state| compact(&state.db, &state.sync)).await
}

fn compact(db: &Database, sync: &SyncHandle) -> CmdResult<Compaction> {
    // Un passage de synchronisation prend et rend l'écrivain page après page : c'est son propre
    // verrou qui dit qu'il est en cours. Gardé jusqu'à la fin, il fait attendre un passage
    // (manuel ou automatique) qui voudrait commencer pendant le compactage.
    let _no_sync = sync.idle().ok_or(err!(DatabaseBusy))?;
    Ok(db.compact()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;

    fn base(dir: &std::path::Path) -> Database {
        let db = Database::open(dir.join("notylus.db"), 1).unwrap();
        db.write(|s| s.set_setting("essai", &serde_json::json!("x".repeat(400_000))))
            .unwrap();
        db.write(|s| s.set_setting("essai", &serde_json::Value::Null)).unwrap();
        db
    }

    #[test]
    fn a_running_sync_refuses_the_compaction() {
        let dir = tempfile::tempdir().unwrap();
        let db = base(dir.path());
        let sync = SyncHandle::default();
        let running = sync.idle().expect("aucun passage en cours");
        let error = compact(&db, &sync).unwrap_err();
        assert_eq!(error.code, ErrorCode::DatabaseBusy);
        // Le passage fini, le compactage se fait, et un passage ne peut pas commencer pendant.
        drop(running);
        let done = compact(&db, &sync).unwrap();
        assert!(done.after < done.before, "{done:?}");
        assert!(sync.idle().is_some());
    }

    #[test]
    fn a_long_write_refuses_the_compaction() {
        let dir = tempfile::tempdir().unwrap();
        let db = base(dir.path());
        let sync = SyncHandle::default();
        let held = db.writer().lock().unwrap();
        let error = compact(&db, &sync).unwrap_err();
        assert_eq!(error.code, ErrorCode::DatabaseBusy);
        drop(held);
        // Le refus a rendu le verrou des passages : une synchronisation peut repartir.
        assert!(sync.idle().is_some());
    }
}
