//! Import d'une sauvegarde GoodNotes (#559, `inkoi_core::goodnotes`).
//!
//! Deux temps, comme « Enregistrer sous » (`save_targets.rs`) : `goodnotes_choose` ouvre la boîte
//! de dialogue, lit l'aperçu de la sauvegarde (son répertoire seul) et rend un **jeton** ;
//! `goodnotes_import` importe la sauvegarde de ce jeton. L'interface ne donne ni ne voit jamais de
//! chemin : un script injecté dans la page ne peut importer qu'un fichier que l'utilisateur vient
//! de choisir, et une seule fois.
//!
//! L'import se fait hors du fil de l'interface (`db::blocking`), sans tenir l'écrivain pendant la
//! lecture d'un carnet : le cœur ne le prend que pour écrire chaque carnet, en une transaction.
//! L'avancement part vers l'interface par l'événement `inkoi://goodnotes-progress` ; une demande
//! annulée (`goodnotes_cancel`) s'arrête entre deux pages : ce qui est arrivé est complet, le reste
//! est listé au bilan. Un second import lancé pendant le premier est refusé par le cœur
//! (`GoodnotesImportRunning`), et ce qu'un import coupé par la fermeture de l'application a laissé
//! est retiré au lancement suivant, en tâche de fond ([`spawn_recovery`]).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use inkoi_core::goodnotes::{
    self, BackupSummary, GoodnotesError, GoodnotesReport, ImportDirs, ImportOptions, Progress,
};
use inkoi_core::import::reimport::Reimport;
use inkoi_core::Database;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::commands::attachments_dir;
use crate::error::{Error, Result as CmdResult};
use crate::save_targets::SaveTargets;
use crate::{db, AppState};

/// Sauvegardes choisies en attente d'import, et imports annulés.
#[derive(Default)]
pub struct Goodnotes {
    chosen: SaveTargets,
    cancelled: Mutex<HashSet<String>>,
}

impl Goodnotes {
    fn cancel(&self, op_id: &str) {
        self.cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(op_id.to_owned());
    }
    fn is_cancelled(&self, op_id: &str) -> bool {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).contains(op_id)
    }
    fn finish(&self, op_id: &str) {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).remove(op_id);
    }
}

impl From<GoodnotesError> for Error {
    fn from(e: GoodnotesError) -> Self {
        match e {
            GoodnotesError::NotABackup => err!(NotAGoodnotesBackup),
            GoodnotesError::Busy => err!(GoodnotesImportRunning),
            GoodnotesError::Reader(e) => err!(GoodnotesUnreadable, e.code()).detail(e),
            GoodnotesError::Io(e) => e.into(),
            GoodnotesError::Core(e) => e.into(),
        }
    }
}

/// Dossier de travail des imports, dans le profil : les carnets copiés de la sauvegarde n'en
/// sortent pas.
fn work_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("imports")
}

/// Au lancement : retire, hors du fil de l'interface et sans retarder l'ouverture, ce qu'un import
/// coupé par la fermeture de l'application a laissé (carnet copié, fonds d'un carnet jamais
/// écrit). Le cœur ne le fait pas pendant un import.
pub fn spawn_recovery(db: Arc<Database>, data_dir: &Path) {
    let attachments = data_dir.join("attachments");
    let work = work_dir(data_dir);
    tauri::async_runtime::spawn_blocking(move || {
        let dirs = ImportDirs {
            attachments: &attachments,
            work: &work,
        };
        if let Err(e) = goodnotes::recover_interrupted(&db, dirs) {
            eprintln!("nettoyage de l'import GoodNotes interrompu reporté : {e}");
        }
    });
}

/// Sauvegarde choisie : le jeton à rendre à `goodnotes_import`, son nom et son aperçu.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChosenBackup {
    token: String,
    name: String,
    #[serde(flatten)]
    summary: BackupSummary,
}

/// Choisit une sauvegarde GoodNotes (ZIP) dans la boîte de dialogue et en lit l'aperçu (`None` si
/// l'utilisateur annule).
#[tauri::command]
pub async fn goodnotes_choose(app: AppHandle, window: WebviewWindow) -> CmdResult<Option<ChosenBackup>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Sauvegarde GoodNotes", &["zip"])
        .pick_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    db::blocking(app, move |state| {
        let summary = goodnotes::survey_backup(&path)?;
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let token = state.goodnotes.chosen.grant(path);
        Ok(Some(ChosenBackup { token, name, summary }))
    })
    .await
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoodnotesImport {
    op_id: String,
    /// Jeton de `goodnotes_choose` : consommé, il ne sert qu'une fois.
    token: String,
    /// « Importé de GoodNotes — date », dans la langue de l'interface.
    folder_title: String,
    /// « Sans titre », dans la langue de l'interface.
    untitled: String,
    #[serde(default)]
    space_id: Option<String>,
    #[serde(default)]
    reimport: Option<Reimport>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    op_id: &'a str,
    #[serde(flatten)]
    progress: &'a Progress,
}

/// Importe la sauvegarde choisie. Rend le bilan, même annulé (`cancelled`).
#[tauri::command]
pub async fn goodnotes_import(
    app: AppHandle,
    state: State<'_, AppState>,
    request: GoodnotesImport,
) -> CmdResult<GoodnotesReport> {
    let path = state
        .goodnotes
        .chosen
        .take(&request.token)
        .ok_or(err!(PathNotAllowed))?;
    let attachments = attachments_dir(&app)?;
    let work = work_dir(&app.path().app_data_dir()?);
    let op_id = request.op_id.clone();
    let handle = app.clone();
    let result = db::blocking(app, move |state| {
        let emit = |progress: &Progress| {
            let _ = handle.emit(
                "inkoi://goodnotes-progress",
                ProgressEvent {
                    op_id: &request.op_id,
                    progress,
                },
            );
        };
        let cancelled = || state.goodnotes.is_cancelled(&request.op_id);
        Ok(goodnotes::import_backup(
            &state.db,
            &path,
            ImportDirs {
                attachments: &attachments,
                work: &work,
            },
            ImportOptions {
                folder_title: &request.folder_title,
                folder_icon: "✍️",
                untitled: &request.untitled,
                space: request.space_id.as_deref(),
                reimport: request.reimport,
                limits: Default::default(),
            },
            &emit,
            &cancelled,
        )?)
    })
    .await;
    state.goodnotes.finish(&op_id);
    result
}

/// Interrompt un import en cours : le carnet en cours ne s'écrit pas, ceux qui sont arrivés
/// restent.
#[tauri::command]
pub fn goodnotes_cancel(state: State<'_, AppState>, op_id: String) {
    state.goodnotes.cancel(&op_id);
}
