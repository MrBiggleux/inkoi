//! Import d'un manuscrit Word découpé en livre (L1.11).
//!
//! Deux temps : `manuscript_open` lit le `.docx` choisi dans la boîte de dialogue et rend
//! l'aperçu du découpage (le manuscrit lu reste en mémoire, un seul à la fois) ;
//! `manuscript_import` crée le livre selon le plan validé par l'auteur, en une transaction.
//! Rien n'est écrit avant la validation ; `manuscript_discard` oublie le manuscrit.

use std::sync::Mutex;

use inkoi_core::docx::{self, Docx, DocxError};
use inkoi_core::manuscript::{self, ManuscriptImported, ManuscriptOutline, ManuscriptPlan};
use serde::Serialize;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::error::{Error, Result as CmdResult};
use crate::{db, AppState};

/// Manuscrit lu, en attente de validation (un seul : en ouvrir un autre l'oublie).
#[derive(Default)]
pub struct Manuscripts(Mutex<Option<(String, Docx)>>);

impl Manuscripts {
    fn put(&self, id: String, doc: Docx) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((id, doc));
    }
    fn take(&self, id: &str) -> Option<Docx> {
        let mut slot = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match slot.take() {
            Some((current, doc)) if current == id => Some(doc),
            other => {
                *slot = other;
                None
            }
        }
    }
}

fn docx_error(e: DocxError) -> Error {
    match e {
        DocxError::NotADocx => err!(NotADocx),
        DocxError::Io(e) => e.into(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedManuscript {
    id: String,
    outline: ManuscriptOutline,
}

/// Choisit et lit un manuscrit (`None` si l'utilisateur annule).
#[tauri::command]
pub async fn manuscript_open(app: AppHandle, window: WebviewWindow) -> CmdResult<Option<OpenedManuscript>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Word", &["docx"])
        .pick_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    // Lecture et repérage hors du fil de l'interface (#95) : quelques centaines de millisecondes
    // pour un manuscrit de 250 000 mots.
    db::blocking(app, move |state| {
        let name = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let file = std::io::BufReader::new(std::fs::File::open(&path)?);
        let mut doc = docx::read(file).map_err(docx_error)?;
        let signatures = manuscript::prepare(&mut doc);
        let outline = manuscript::outline(&doc, &signatures, &name);
        let id = uuid::Uuid::new_v4().to_string();
        state.manuscripts.put(id.clone(), doc);
        Ok(Some(OpenedManuscript { id, outline }))
    })
    .await
}

/// Crée le livre selon le plan validé.
#[tauri::command]
pub async fn manuscript_import(
    state: State<'_, AppState>,
    id: String,
    plan: ManuscriptPlan,
) -> CmdResult<ManuscriptImported> {
    if plan.title.trim().is_empty() {
        bail!(InvalidInput);
    }
    let doc = state
        .manuscripts
        .take(&id)
        .ok_or(err!(InvalidInput).detail("manuscrit oublié"))?;
    db::write(&state, move |store| {
        Ok(store.transaction(|s| manuscript::write_book(s, doc, &plan))?)
    })
    .await
}

/// Oublie le manuscrit lu (fenêtre fermée sans importer).
#[tauri::command]
pub async fn manuscript_discard(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    drop(state.manuscripts.take(&id));
    Ok(())
}
