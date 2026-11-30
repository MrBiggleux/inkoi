//! Import depuis Notion par l'API (connecteur `notion`, `inkoi_connectors::notion`).
//!
//! La lecture se fait au débit permis par Notion, sans verrouiller la base ; l'avancement part
//! vers l'interface par l'événement `inkoi://notion-progress`. Seule l'écriture finale, en une
//! transaction, verrouille la base : interrompu ou en échec, l'import n'écrit rien (et les
//! fichiers déjà téléchargés sont effacés).

use std::collections::HashSet;

use inkoi_connectors::notion::{fetch, ImportRequest, Progress, Root};
use inkoi_core::import::{self, ImportFolder};
use inkoi_core::notion::NotionReport;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;
use crate::{db, AppState};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotionImport {
    op_id: String,
    roots: Vec<Root>,
    /// Pages déjà importées que l'utilisateur a accepté de mettre à jour.
    #[serde(default)]
    update: Vec<String>,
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
pub async fn notion_import(
    app: AppHandle,
    state: State<'_, AppState>,
    request: NotionImport,
) -> CmdResult<NotionReport> {
    // Connecteur activé, sinon refusé.
    state.connectors.read().await.get_enabled("notion")?;
    let client = state.notion.client(&request.op_id)?;
    let existing: HashSet<String> = db::read(&state, |s| s.list_pages())
        .await?
        .into_iter()
        .map(|p| p.id)
        .collect();
    let files = attachments_dir(&app)?;
    let op_id = request.op_id.clone();
    let emit = |progress: Progress| {
        let _ = app.emit(
            "inkoi://notion-progress",
            ProgressEvent {
                op_id: &op_id,
                progress,
            },
        );
    };
    let fetched = fetch(
        &client,
        &ImportRequest {
            roots: request.roots,
            existing,
            update: request.update.into_iter().collect(),
        },
        &files,
        &emit,
    )
    .await;
    state.notion.finish(&request.op_id);
    let fetched = fetched?;
    let mut report = fetched.report;
    // Écriture finale en une transaction, hors du fil de l'interface (#95).
    let (pages, updates, folder_title) = (fetched.pages, fetched.updates, request.folder_title);
    let written = db::write(&state, move |store| {
        Ok(store.transaction(|s| {
            let written = import::write_pages(
                s,
                pages,
                ImportFolder {
                    title: &folder_title,
                    icon: "📥",
                    space: None,
                },
            )?;
            let updated = import::update_pages(s, updates)?;
            Ok((written, updated))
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
        Ok((written, updated)) => {
            report.pages = written.pages;
            report.skipped += written.skipped;
            report.updated = updated;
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
pub fn notion_cancel(state: State<'_, AppState>, op_id: String) {
    state.notion.cancel(&op_id);
}
