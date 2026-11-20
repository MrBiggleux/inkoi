//! Transcription des notes vocales sur l'appareil (#322) : modèles Whisper téléchargés à la
//! demande (vérifiés par leur empreinte, `inkoi_transcribe::install`) et transcription par
//! whisper.cpp hors du fil de l'interface.
//!
//! Le son arrive déjà décodé par la WebView (PCM 16 kHz mono) : rien ne quitte l'appareil, seul
//! le modèle est téléchargé (depuis Hugging Face, une fois).

use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use inkoi_transcribe::{Model, TranscribeError, Transcript, MODELS};
use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::{Error, Result as CmdResult};

pub const TRANSCRIBE_EVENT: &str = "inkoi://transcribe";

/// Opérations en cours (téléchargement, transcription) : identifiant → annulation.
static RUNS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = LazyLock::new(Mutex::default);

fn models_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_data_dir()?.join("models").join("whisper");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn model_of(id: &str) -> CmdResult<&'static Model> {
    inkoi_transcribe::model(id).ok_or_else(|| err!(InvalidInput, "model"))
}

impl From<TranscribeError> for Error {
    fn from(e: TranscribeError) -> Self {
        match e {
            TranscribeError::Cancelled => err!(Cancelled),
            TranscribeError::ModelMissing => err!(TranscribeModelMissing),
            TranscribeError::Corrupt => err!(TranscribeModelCorrupt),
            TranscribeError::NoAudio => err!(InvalidInput, "audio"),
            TranscribeError::UnknownModel(m) => err!(InvalidInput, m),
            TranscribeError::Io(e) => err!(Io).detail(e),
            TranscribeError::Whisper(e) => err!(TranscribeFailed).detail(e),
        }
    }
}

struct Run {
    id: String,
    cancel: Arc<AtomicBool>,
}

impl Run {
    fn new(id: &str) -> Self {
        let cancel = Arc::new(AtomicBool::new(false));
        if let Ok(mut runs) = RUNS.lock() {
            runs.insert(id.to_owned(), cancel.clone());
        }
        Self {
            id: id.to_owned(),
            cancel,
        }
    }
}

impl Drop for Run {
    fn drop(&mut self) {
        if let Ok(mut runs) = RUNS.lock() {
            runs.remove(&self.id);
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    #[serde(flatten)]
    model: Model,
    installed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    op_id: String,
    /// `download` (octets) ou `transcribe` (pour cent).
    phase: &'static str,
    done: u64,
    total: u64,
}

/// Modèles proposés et ceux déjà installés.
#[tauri::command]
pub async fn transcribe_models(app: AppHandle) -> CmdResult<Vec<ModelInfo>> {
    let dir = models_dir(&app)?;
    Ok(MODELS
        .iter()
        .map(|m| ModelInfo {
            model: *m,
            installed: inkoi_transcribe::installed(&dir, m),
        })
        .collect())
}

/// Télécharge un modèle (reprise impossible : un échec efface le fichier partiel), puis le
/// vérifie et l'installe. Progression par `inkoi://transcribe`, annulation par `transcribe_cancel`.
#[tauri::command]
pub async fn transcribe_download(app: AppHandle, op_id: String, model: String) -> CmdResult<()> {
    let model = model_of(&model)?;
    let dir = models_dir(&app)?;
    if inkoi_transcribe::installed(&dir, model) {
        return Ok(());
    }
    let run = Run::new(&op_id);
    let partial = inkoi_transcribe::partial_path(&dir, model);
    let result = download(&app, &op_id, model, &partial, &run.cancel).await;
    if let Err(e) = result {
        let _ = std::fs::remove_file(&partial);
        return Err(e);
    }
    let dir2 = dir.clone();
    tauri::async_runtime::spawn_blocking(move || inkoi_transcribe::install(&dir2, model))
        .await
        .map_err(|e| err!(Internal).detail(e))??;
    Ok(())
}

async fn download(
    app: &AppHandle,
    op_id: &str,
    model: &Model,
    partial: &std::path::Path,
    cancel: &AtomicBool,
) -> CmdResult<()> {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .build()
        .map_err(|e| err!(Network).detail(e))?;
    let mut response = http
        .get(inkoi_transcribe::model_url(model))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|e| err!(Network).detail(e))?;
    let mut file = std::fs::File::create(partial)?;
    let mut done = 0u64;
    let mut last = 0u64;
    while let Some(chunk) = response.chunk().await.map_err(|e| err!(Network).detail(e))? {
        if cancel.load(Ordering::Relaxed) {
            bail!(Cancelled);
        }
        done += chunk.len() as u64;
        if done > model.size {
            bail!(TranscribeModelCorrupt);
        }
        file.write_all(&chunk)?;
        // Au plus un évènement par Mo.
        if done - last >= 1 << 20 || done == model.size {
            last = done;
            let _ = app.emit(
                TRANSCRIBE_EVENT,
                Progress {
                    op_id: op_id.to_owned(),
                    phase: "download",
                    done,
                    total: model.size,
                },
            );
        }
    }
    file.sync_all()?;
    Ok(())
}

/// Efface un modèle installé.
#[tauri::command]
pub async fn transcribe_remove(app: AppHandle, model: String) -> CmdResult<()> {
    let model = model_of(&model)?;
    let path = inkoi_transcribe::model_path(&models_dir(&app)?, model);
    let _ = std::fs::remove_file(path);
    Ok(())
}

/// Transcrit un son déjà décodé : corps binaire en PCM `f32` petit-boutiste, 16 kHz mono ;
/// en-têtes `x-op`, `x-model` et `x-language` (`auto`, `fr`, `en`, `sr`).
#[tauri::command]
pub async fn transcribe_run(app: AppHandle, request: Request<'_>) -> CmdResult<Transcript> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned()
    };
    let (op_id, model, language) = (header("x-op"), header("x-model"), header("x-language"));
    let model = model_of(&model)?;
    if data.len() % 4 != 0 {
        bail!(InvalidInput, "audio");
    }
    let pcm: Vec<f32> = data
        .chunks_exact(4)
        .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
        .collect();
    let dir = models_dir(&app)?;
    let run = Run::new(&op_id);
    let cancel = run.cancel.clone();
    let transcript = tauri::async_runtime::spawn_blocking(move || {
        let progress = move |percent: i32| {
            let _ = app.emit(
                TRANSCRIBE_EVENT,
                Progress {
                    op_id: op_id.clone(),
                    phase: "transcribe",
                    done: percent.clamp(0, 100) as u64,
                    total: 100,
                },
            );
        };
        inkoi_transcribe::transcribe(
            &dir,
            model,
            &pcm,
            inkoi_transcribe::Options {
                language: inkoi_transcribe::language(&language),
                threads: 0,
                cancel,
                progress: Box::new(progress),
            },
        )
    })
    .await
    .map_err(|e| err!(Internal).detail(e))??;
    drop(run);
    Ok(transcript)
}

/// Annule un téléchargement ou une transcription en cours.
#[tauri::command]
pub async fn transcribe_cancel(op_id: String) -> CmdResult<()> {
    if let Some(cancel) = RUNS.lock().ok().and_then(|r| r.get(&op_id).cloned()) {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}
