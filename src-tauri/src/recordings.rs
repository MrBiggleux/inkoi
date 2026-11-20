//! Notes vocales (#321) : un enregistrement est écrit **au fil de l'eau** dans
//! `recordings/` (un morceau par seconde environ), puis devient une pièce jointe à l'arrêt.
//! Un enregistrement interrompu (fermeture, plantage) reste sur le disque et se retrouve au
//! lancement suivant (`recordings_pending`) : rien n'est perdu.
//!
//! Aucun son ne quitte l'appareil : ces commandes n'écrivent que dans le dossier de
//! l'application.

use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;

/// Enregistrement en cours ou interrompu (fichier `<id>.json` à côté du son).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recording {
    pub id: String,
    /// Type du son (`audio/webm;codecs=opus`, `audio/mp4`…).
    pub mime: String,
    /// Début de l'enregistrement (RFC 3339).
    pub started_at: String,
    /// Page où l'enregistrement a commencé, pour l'y ranger s'il faut le reprendre.
    #[serde(default)]
    pub page_id: Option<String>,
    /// Taille déjà écrite (octets), calculée à la lecture.
    #[serde(default)]
    pub size: u64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    mime: String,
    #[serde(default)]
    page_id: Option<String>,
}

/// Pièce jointe obtenue à l'arrêt.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub id: String,
    pub name: String,
    pub mime: String,
    pub size: u64,
}

fn recordings_dir(app: &tauri::AppHandle) -> CmdResult<PathBuf> {
    let dir = app.path().app_data_dir()?.join("recordings");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn valid_id(id: &str) -> bool {
    uuid::Uuid::parse_str(id).is_ok() && id.len() == 36
}

/// Extension du fichier d'après le type du son.
fn extension(mime: &str) -> &'static str {
    let base = mime.split(';').next().unwrap_or_default().trim();
    match base {
        "audio/webm" | "video/webm" => "webm",
        "audio/ogg" => "ogg",
        "audio/mp4" | "audio/x-m4a" | "audio/aac" => "m4a",
        "audio/mpeg" => "mp3",
        "audio/wav" | "audio/x-wav" => "wav",
        _ => "audio",
    }
}

fn sound_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.part"))
}

fn meta_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

fn start(dir: &Path, request: StartRequest, now: &str) -> CmdResult<Recording> {
    let base = request.mime.split(';').next().unwrap_or_default();
    if !base.starts_with("audio/") && base != "video/webm" {
        bail!(InvalidInput, "mime");
    }
    let recording = Recording {
        id: uuid::Uuid::new_v4().to_string(),
        mime: request.mime,
        started_at: now.to_owned(),
        page_id: request.page_id.filter(|p| p.len() <= 64),
        size: 0,
    };
    File::create(sound_path(dir, &recording.id))?;
    std::fs::write(meta_path(dir, &recording.id), serde_json::to_vec(&recording)?)?;
    Ok(recording)
}

fn append(dir: &Path, id: &str, data: &[u8]) -> CmdResult<u64> {
    if !valid_id(id) || !meta_path(dir, id).is_file() {
        bail!(InvalidInput, "recording");
    }
    let mut file = OpenOptions::new().append(true).open(sound_path(dir, id))?;
    file.write_all(data)?;
    // Écrit sur le disque à chaque morceau : un plantage ne perd au plus que le dernier.
    file.sync_data()?;
    Ok(file.metadata()?.len())
}

fn read_meta(dir: &Path, id: &str) -> CmdResult<Recording> {
    let raw = std::fs::read(meta_path(dir, id)).map_err(|_| err!(InvalidInput, "recording"))?;
    let mut recording: Recording = serde_json::from_slice(&raw).map_err(|e| err!(InvalidData).detail(e))?;
    recording.size = std::fs::metadata(sound_path(dir, id)).map(|m| m.len()).unwrap_or(0);
    Ok(recording)
}

fn finish(dir: &Path, attachments: &Path, id: &str, name: &str) -> CmdResult<Finished> {
    if !valid_id(id) {
        bail!(InvalidInput, "recording");
    }
    let recording = read_meta(dir, id)?;
    let ext = extension(&recording.mime);
    let stem = name.trim().trim_end_matches(&format!(".{ext}"));
    let name = format!("{}.{ext}", if stem.is_empty() { "Note vocale" } else { stem });
    let attachment = inkoi_core::import::new_attachment_id(&name);
    let target = attachments.join(&attachment);
    // Même disque en général : un renommage, sinon une copie.
    if std::fs::rename(sound_path(dir, id), &target).is_err() {
        std::fs::copy(sound_path(dir, id), &target)?;
        std::fs::remove_file(sound_path(dir, id))?;
    }
    let _ = std::fs::remove_file(meta_path(dir, id));
    Ok(Finished {
        id: attachment,
        name,
        mime: recording.mime.split(';').next().unwrap_or_default().to_owned(),
        size: recording.size,
    })
}

fn pending(dir: &Path) -> CmdResult<Vec<Recording>> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let Some(id) = path
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json"))
        else {
            continue;
        };
        if let Ok(recording) = read_meta(dir, id) {
            found.push(recording);
        }
    }
    found.sort_by(|a, b| a.started_at.cmp(&b.started_at));
    Ok(found)
}

fn discard(dir: &Path, id: &str) -> CmdResult<()> {
    if !valid_id(id) {
        bail!(InvalidInput, "recording");
    }
    let _ = std::fs::remove_file(sound_path(dir, id));
    let _ = std::fs::remove_file(meta_path(dir, id));
    Ok(())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> CmdResult<T> + Send + 'static) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| err!(Internal).detail(e))?
}

/// Commence un enregistrement : fichier vide et description, à remplir par `recordings_append`.
#[tauri::command]
pub async fn recordings_start(app: tauri::AppHandle, request: StartRequest) -> CmdResult<Recording> {
    let dir = recordings_dir(&app)?;
    let now = chrono::Utc::now().to_rfc3339();
    blocking(move || start(&dir, request, &now)).await
}

/// Ajoute un morceau (binaire brut, identifiant dans l'en-tête `x-recording`) ; renvoie la
/// taille écrite.
#[tauri::command]
pub async fn recordings_append(app: tauri::AppHandle, request: Request<'_>) -> CmdResult<u64> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let id = request
        .headers()
        .get("x-recording")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let dir = recordings_dir(&app)?;
    let data = data.clone();
    blocking(move || append(&dir, &id, &data)).await
}

/// Termine un enregistrement : le son devient une pièce jointe nommée `name`.
#[tauri::command]
pub async fn recordings_finish(app: tauri::AppHandle, id: String, name: String) -> CmdResult<Finished> {
    let dir = recordings_dir(&app)?;
    let attachments = attachments_dir(&app)?;
    blocking(move || finish(&dir, &attachments, &id, &name)).await
}

/// Enregistrements interrompus (fermeture, plantage), à reprendre ou à jeter.
#[tauri::command]
pub async fn recordings_pending(app: tauri::AppHandle) -> CmdResult<Vec<Recording>> {
    let dir = recordings_dir(&app)?;
    blocking(move || pending(&dir)).await
}

/// Jette un enregistrement (annulé, ou interrompu et non repris).
#[tauri::command]
pub async fn recordings_discard(app: tauri::AppHandle, id: String) -> CmdResult<()> {
    let dir = recordings_dir(&app)?;
    blocking(move || discard(&dir, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(mime: &str) -> StartRequest {
        StartRequest {
            mime: mime.into(),
            page_id: Some("page-1".into()),
        }
    }

    #[test]
    fn au_fil_de_l_eau_puis_piece_jointe() {
        let dir = tempfile::tempdir().unwrap();
        let attachments = tempfile::tempdir().unwrap();
        let recording = start(dir.path(), request("audio/webm;codecs=opus"), "2026-11-20T10:00:00Z").unwrap();
        assert_eq!(append(dir.path(), &recording.id, b"abc").unwrap(), 3);
        assert_eq!(append(dir.path(), &recording.id, b"def").unwrap(), 6);
        let done = finish(dir.path(), attachments.path(), &recording.id, "Réunion").unwrap();
        assert_eq!(done.name, "Réunion.webm");
        assert_eq!(done.mime, "audio/webm");
        assert_eq!(done.size, 6);
        assert!(done.id.ends_with(".webm"));
        assert_eq!(std::fs::read(attachments.path().join(&done.id)).unwrap(), b"abcdef");
        // Plus rien en attente.
        assert!(pending(dir.path()).unwrap().is_empty());
    }

    #[test]
    fn interrompu_retrouve_au_lancement() {
        let dir = tempfile::tempdir().unwrap();
        let first = start(dir.path(), request("audio/mp4"), "2026-11-20T10:00:00Z").unwrap();
        append(dir.path(), &first.id, b"m4a").unwrap();
        let second = start(dir.path(), request("audio/ogg"), "2026-11-20T09:00:00Z").unwrap();
        // « Plantage » : rien n'est terminé ; au lancement suivant, les deux sont là.
        let found = pending(dir.path()).unwrap();
        assert_eq!(
            found.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
            [&second.id, &first.id]
        );
        assert_eq!(found[1].size, 3);
        assert_eq!(found[1].page_id.as_deref(), Some("page-1"));
        discard(dir.path(), &second.id).unwrap();
        assert_eq!(pending(dir.path()).unwrap().len(), 1);
    }

    #[test]
    fn refus() {
        let dir = tempfile::tempdir().unwrap();
        assert!(start(dir.path(), request("text/html"), "x").is_err());
        assert!(append(dir.path(), "../../etc/passwd", b"x").is_err());
        assert!(append(dir.path(), &uuid::Uuid::new_v4().to_string(), b"x").is_err());
        assert!(discard(dir.path(), "..").is_err());
        assert_eq!(extension("audio/webm;codecs=opus"), "webm");
        assert_eq!(extension("audio/mp4"), "m4a");
    }
}
