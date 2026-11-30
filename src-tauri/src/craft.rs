//! Import depuis Craft par l'API Craft Connect (connecteur `craft`, `inkoi_connectors::craft`,
//! #326).
//!
//! La lecture se fait au débit permis par Craft, sans verrouiller la base ; l'avancement part
//! vers l'interface par l'événement `inkoi://craft-progress`. La conversion (celle d'un export
//! Craft) puis l'écriture, en une transaction, se font hors du fil de l'interface : interrompu ou
//! en échec, l'import n'écrit rien.
//!
//! Les images des documents (ADR 0020 §2) sont téléchargées par le connecteur pendant la lecture
//! et enregistrées dans le dossier des pièces jointes. Celles qu'aucune page écrite ne cite, et
//! toutes si l'import échoue, sont retirées.
//!
//! `reimport` : les documents déjà importés sont relus comme les autres (même débit, toujours en
//! lecture seule) puis leurs pages comparées une à une et mises à jour, version d'avant gardée
//! (`inkoi_core::import::reimport`). Sans lui, une page déjà là n'est pas réécrite.

use std::collections::HashSet;

use inkoi_connectors::craft::{fetch, remove_written, Chosen, Fetched, Progress};
use inkoi_core::craft;
use inkoi_core::craft::connect::ConnectDocument;
use inkoi_core::import::images::RemoteImages;
use inkoi_core::import::reimport::Reimport;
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
    /// Mettre à jour les pages déjà importées (`update`), celles modifiées dans Inkoi comprises
    /// (`replace`).
    #[serde(default)]
    reimport: Option<Reimport>,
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
    let files = attachments_dir(&app)?;
    // Pages déjà là, qui ne seront pas réécrites (hors réimport) : leurs images ne sont pas
    // téléchargées pour être effacées ensuite.
    let present: HashSet<String> = match request.reimport {
        Some(_) => HashSet::new(),
        None => db::read(&state, |s| s.list_pages())
            .await?
            .into_iter()
            .map(|p| p.id)
            .collect(),
    };
    // Images à télécharger : celles que citent les pages qui seront écrites, telles que le
    // convertisseur les produit (une première conversion, sans rien de téléchargé).
    let wanted = |documents: &[ConnectDocument]| {
        craft::plan_connect(documents, &RemoteImages::default(), &present)
            .map(|plan| plan.remote_images())
            .unwrap_or_default()
    };
    let fetched = fetch(&client, &request.documents, &files, &wanted, &emit).await;
    state.craft.finish(&request.op_id);
    let Fetched {
        documents,
        images,
        written,
    } = fetched?;
    let (folder_title, reimport) = (request.folder_title, request.reimport);
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<NotionReport> {
        let state = handle.state::<AppState>();
        let done = (|| -> CmdResult<NotionReport> {
            // Réimport : tout est converti, puis comparé à la base page par page, sans la lire en
            // entier. Sinon, les pages déjà là ne sont pas converties.
            let existing: HashSet<String> = match reimport {
                Some(_) => HashSet::new(),
                None => state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect(),
            };
            let plan = craft::plan_connect(&documents, &images, &existing).map_err(|e| match e {
                NotionError::NotAnExport => err!(NoNotesToImport),
                other => other.into(),
            })?;
            // Images d'un document dont aucune page ne sera écrite (déjà importé) : retirées.
            let cited = plan.cited();
            let unused: Vec<_> = written
                .iter()
                .filter(|path| {
                    let id = path.file_name().and_then(|name| name.to_str()).unwrap_or_default();
                    !cited.contains(id)
                })
                .cloned()
                .collect();
            remove_written(&unused);
            let store = db::writer(&state)?;
            Ok(match reimport {
                Some(mode) => plan.commit_reimport(&store, &files, &folder_title, mode)?,
                None => plan.commit(&store, &files, &folder_title)?,
            })
        })();
        // L'import n'a rien écrit : ses images non plus ne restent pas.
        if done.is_err() {
            remove_written(&written);
        }
        done
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Interrompt un import en cours : rien n'est écrit.
#[tauri::command]
pub fn craft_cancel(state: State<'_, AppState>, op_id: String) {
    state.craft.cancel(&op_id);
}
