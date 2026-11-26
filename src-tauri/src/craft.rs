//! Import depuis Craft par l'API Craft Connect (connecteur `craft`, `inkoi_connectors::craft`,
//! #326).
//!
//! La lecture se fait au débit permis par Craft, sans verrouiller la base ; l'avancement part
//! vers l'interface par l'événement `inkoi://craft-progress`. La conversion (celle d'un export
//! Craft) puis l'écriture, en une transaction, se font hors du fil de l'interface : interrompu ou
//! en échec, l'import n'écrit rien.

use std::collections::HashSet;

use inkoi_connectors::craft::{fetch, Chosen, Progress};
use inkoi_core::craft;
use inkoi_core::notion::{NotionError, NotionReport};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;
use crate::{db, AppState};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CraftImport {
    op_id: String,
    documents: Vec<Chosen>,
    folder_title: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    op_id: &'a str,
    #[serde(flatten)]
    progress: Progress,
}

#[tauri::command]
pub async fn craft_import(app: AppHandle, state: State<'_, AppState>, request: CraftImport) -> CmdResult<NotionReport> {
    // Connecteur activé, sinon refusé.
    state.connectors.read().await.get_enabled("craft")?;
    let client = state.craft.client(&request.op_id)?;
    let op_id = request.op_id.clone();
    let emit = |progress: Progress| {
        let _ = app.emit(
            "inkoi://craft-progress",
            ProgressEvent {
                op_id: &op_id,
                progress,
            },
        );
    };
    let documents = fetch(&client, &request.documents, &emit).await;
    state.craft.finish(&request.op_id);
    let documents = documents?;
    let files = attachments_dir(&app)?;
    let folder_title = request.folder_title;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<NotionReport> {
        let state = handle.state::<AppState>();
        let existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        let plan = craft::plan_connect(&documents, &existing).map_err(|e| match e {
            NotionError::NotAnExport => err!(NoNotesToImport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(plan.commit(&store, &files, &folder_title)?)
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Interrompt un import en cours : rien n'est écrit.
#[tauri::command]
pub fn craft_cancel(state: State<'_, AppState>, op_id: String) {
    state.craft.cancel(&op_id);
}
