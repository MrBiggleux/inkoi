//! Import depuis OneNote par Microsoft Graph (connecteur `onenote`, `inkoi_connectors::onenote`).
//!
//! Comme l'import Notion : lecture au débit permis, sans verrouiller la base, avancement par
//! l'évènement `inkoi://onenote-progress`, puis écriture finale en une transaction. Interrompu ou
//! en échec, l'import n'écrit rien (et les fichiers déjà téléchargés sont effacés).

use std::collections::HashSet;

use inkoi_connectors::onenote::{fetch, ImportRequest, Node, Progress};
use inkoi_core::import::{self, ImportFolder};
use inkoi_core::notion::NotionReport;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;
use crate::{db, AppState};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneNoteImport {
    op_id: String,
    /// Arbre des carnets reçu par l'action `tree`.
    nodes: Vec<Node>,
    /// Sections choisies.
    sections: Vec<String>,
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
pub async fn onenote_import(
    app: AppHandle,
    state: State<'_, AppState>,
    request: OneNoteImport,
) -> CmdResult<NotionReport> {
    // Connecteur activé, sinon refusé.
    state.connectors.read().await.get_enabled("onenote")?;
    let client = state.onenote.client(&request.op_id)?;
    let existing: HashSet<String> = db::read(&state, |s| s.list_pages())
        .await?
        .into_iter()
        .map(|p| p.id)
        .collect();
    let files = attachments_dir(&app)?;
    let op_id = request.op_id.clone();
    let emit = |progress: Progress| {
        let _ = app.emit(
            "inkoi://onenote-progress",
            ProgressEvent {
                op_id: &op_id,
                progress,
            },
        );
    };
    let fetched = fetch(
        &client,
        &ImportRequest {
            nodes: request.nodes,
            sections: request.sections,
            existing,
        },
        &files,
        &emit,
    )
    .await;
    state.onenote.finish(&request.op_id);
    let fetched = fetched?;
    let mut report = fetched.report;
    let (pages, folder_title) = (fetched.pages, request.folder_title);
    let written = db::write(&state, move |store| {
        Ok(store.transaction(|s| {
            import::write_pages(
                s,
                pages,
                ImportFolder {
                    title: &folder_title,
                    icon: "📓",
                    space: None,
                },
            )
        }))
    })
    .await;
    // L'écriture n'a pas pu se faire du tout (base indisponible) : comme pour une transaction
    // refusée, les fichiers téléchargés ne restent pas, aucune page ne les cite.
    let written = match written {
        Ok(written) => written,
        Err(e) => {
            for path in &fetched.files {
                let _ = std::fs::remove_file(path);
            }
            return Err(e);
        }
    };
    match written {
        Ok(written) => {
            report.pages = written.pages;
            report.skipped += written.skipped;
            report.folder_id = written.folder_id;
            Ok(report)
        }
        Err(e) => {
            for path in &fetched.files {
                let _ = std::fs::remove_file(path);
            }
            Err(e.into())
        }
    }
}

/// Interrompt un import en cours : rien n'est écrit.
#[tauri::command]
pub async fn onenote_cancel(state: State<'_, AppState>, op_id: String) -> CmdResult<()> {
    state.onenote.cancel(&op_id);
    Ok(())
}
