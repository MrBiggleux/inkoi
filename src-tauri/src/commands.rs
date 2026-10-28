//! Commandes appelées depuis le frontend avec `invoke("nom", { ... })`, seulement par
//! `src/lib/backend/tauri.ts`. Chaque commande est aussi déclarée dans `build.rs` et autorisée
//! dans `capabilities/default.json`.
//!
//! Les erreurs sont structurées (`error.rs`) : côté TypeScript, la promesse est rejetée avec
//! `{ code, subject?, detail? }`.

use notylus_ai::{provider_from_config, Completion, CompletionRequest, ProviderConfig};
use notylus_connectors::ConnectorInfo;
use notylus_core::{NewPage, Page, PagePatch, PageSummary, SqliteStore};
use notylus_links::LinkPreview;
use notylus_sync::is_attachment_id;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::error::Result as CmdResult;
use crate::settings_access::{self, AI_PROVIDER_KEY};
use crate::{save_targets, AppState};

const ENABLED_CONNECTORS_KEY: &str = "connectors.enabled";

fn with_store<T>(state: &State<'_, AppState>, f: impl FnOnce(&SqliteStore) -> notylus_core::Result<T>) -> CmdResult<T> {
    let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
    Ok(f(&store)?)
}

/// Réglages d'un connecteur (secrets compris), enregistrés à part de leur activation.
fn connector_config_key(id: &str) -> String {
    format!("connectors.config.{id}")
}

pub fn saved_connector_config(store: &SqliteStore, id: &str) -> Option<Value> {
    store.get_setting(&connector_config_key(id)).ok().flatten()
}

pub fn enabled_connectors(store: &SqliteStore) -> Vec<String> {
    store
        .get_setting(ENABLED_CONNECTORS_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn pages_list(state: State<'_, AppState>) -> CmdResult<Vec<PageSummary>> {
    with_store(&state, |s| s.list_pages())
}

#[tauri::command]
pub fn pages_get(state: State<'_, AppState>, id: String) -> CmdResult<Page> {
    with_store(&state, |s| s.get_page(&id))
}

#[tauri::command]
pub fn pages_create(state: State<'_, AppState>, input: NewPage) -> CmdResult<Page> {
    with_store(&state, |s| s.create_page(input))
}

#[tauri::command]
pub fn pages_update(state: State<'_, AppState>, id: String, patch: PagePatch) -> CmdResult<Page> {
    with_store(&state, |s| s.update_page(&id, patch))
}

#[tauri::command]
pub fn pages_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    with_store(&state, |s| s.delete_page(&id))
}

/// Lit un réglage de l'interface (liste dans `settings_access`). La clé d'IA n'en sort pas.
#[tauri::command]
pub fn settings_get(state: State<'_, AppState>, key: String) -> CmdResult<Option<Value>> {
    settings_access::check_key(&key)?;
    let value = with_store(&state, |s| s.get_setting(&key))?;
    Ok(if key == AI_PROVIDER_KEY {
        value.map(settings_access::redact_ai)
    } else {
        value
    })
}

/// Enregistre un réglage de l'interface. Pour l'IA, une clé absente garde celle déjà enregistrée.
#[tauri::command]
pub fn settings_set(state: State<'_, AppState>, key: String, value: Value) -> CmdResult<()> {
    settings_access::check_key(&key)?;
    let value = if key == AI_PROVIDER_KEY {
        let stored = with_store(&state, |s| s.get_setting(&key))?;
        settings_access::merge_ai(value, stored.as_ref())
    } else {
        value
    };
    with_store(&state, |s| s.set_setting(&key, &value))
}

#[tauri::command]
pub async fn ai_complete(state: State<'_, AppState>, request: CompletionRequest) -> CmdResult<Completion> {
    let raw = with_store(&state, |s| s.get_setting(AI_PROVIDER_KEY))?.ok_or(err!(AiNotConfigured))?;
    let config: ProviderConfig = serde_json::from_value(raw).map_err(|e| err!(AiConfigInvalid).detail(e))?;
    Ok(provider_from_config(&config).complete(&request).await?)
}

#[tauri::command]
pub async fn connectors_list(state: State<'_, AppState>) -> CmdResult<Vec<ConnectorInfo>> {
    Ok(state.connectors.read().await.list())
}

#[tauri::command]
pub async fn connectors_set_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> CmdResult<()> {
    let mut registry = state.connectors.write().await;
    registry.set_enabled(&id, enabled)?;
    let ids = serde_json::json!(registry.enabled_ids());
    with_store(&state, |s| s.set_setting(ENABLED_CONNECTORS_KEY, &ids))
}

/// Réglages d'un connecteur pour l'interface : les secrets n'en sortent pas.
#[tauri::command]
pub async fn connectors_get_config(state: State<'_, AppState>, id: String) -> CmdResult<Option<Value>> {
    let connector = state.connectors.read().await.get(&id)?;
    Ok(connector.config())
}

/// Valide et applique des réglages, les enregistre, puis renvoie leur version sans secrets.
#[tauri::command]
pub async fn connectors_set_config(state: State<'_, AppState>, id: String, config: Value) -> CmdResult<Option<Value>> {
    let connector = state.connectors.read().await.get(&id)?;
    let stored = connector.configure(config)?;
    with_store(&state, |s| s.set_setting(&connector_config_key(&id), &stored))?;
    Ok(connector.config())
}

#[tauri::command]
pub async fn connectors_invoke(
    state: State<'_, AppState>,
    id: String,
    action: String,
    input: Value,
) -> CmdResult<Value> {
    let connector = state.connectors.read().await.get_enabled(&id)?;
    Ok(connector.invoke(&action, input).await?)
}

/// Écrit un fichier exporté à l'emplacement choisi dans la boîte de dialogue « Enregistrer ».
///
/// Le contenu arrive en binaire brut (pas de sérialisation JSON d'un tableau d'octets).
/// L'emplacement n'est jamais donné par l'interface : l'en-tête `x-token` porte le jeton à
/// usage unique obtenu par `files_choose_save_path`, après le choix de l'utilisateur.
#[tauri::command]
pub fn files_write(state: State<'_, AppState>, request: Request<'_>) -> CmdResult<()> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let token = request
        .headers()
        .get("x-token")
        .and_then(|v| v.to_str().ok())
        .ok_or(err!(PathNotAllowed))?;
    state.save_targets.write(token, data)
}

/// Ouvre la boîte de dialogue « Enregistrer sous » et renvoie un jeton à usage unique pour
/// l'emplacement choisi (`None` si l'utilisateur annule). Voir `save_targets`.
#[tauri::command]
pub async fn files_choose_save_path(
    window: WebviewWindow,
    state: State<'_, AppState>,
    file_name: String,
    extension: String,
) -> CmdResult<Option<String>> {
    let extension = save_targets::clean_extension(&extension);
    let mut dialog = window.dialog().file().set_parent(&window).set_file_name(file_name);
    if !extension.is_empty() {
        dialog = dialog.add_filter(extension.to_uppercase(), &[extension.as_str()]);
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    dialog.save_file(move |path| {
        let _ = sender.send(path);
    });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    Ok(Some(state.save_targets.grant(path)))
}

/// Nom de fichier d'une pièce jointe : identifiant unique + extension d'origine (assainie).
fn attachment_file_name(original: &str) -> String {
    let extension: String = original
        .rsplit_once('.')
        .map(|(_, ext)| {
            ext.chars()
                .filter(char::is_ascii_alphanumeric)
                .take(8)
                .collect::<String>()
        })
        .unwrap_or_default()
        .to_ascii_lowercase();
    let id = uuid::Uuid::new_v4();
    if extension.is_empty() {
        id.to_string()
    } else {
        format!("{id}.{extension}")
    }
}

pub(crate) fn attachments_dir(app: &tauri::AppHandle) -> CmdResult<std::path::PathBuf> {
    use tauri::Manager;
    let dir = app.path().app_data_dir()?.join("attachments");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Enregistre une pièce jointe (PDF, audio, vidéo…) dans le dossier de l'application.
///
/// Le contenu arrive en binaire brut, son nom d'origine (encodé) dans l'en-tête `x-name` ;
/// renvoie l'identifiant du fichier, à garder dans le document.
#[tauri::command]
pub fn attachments_save(app: tauri::AppHandle, request: Request<'_>) -> CmdResult<String> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_default();
    let id = attachment_file_name(&name);
    std::fs::write(attachments_dir(&app)?.join(&id), data)?;
    Ok(id)
}

/// Chemin d'une pièce jointe, pour la lire (protocole `asset:`) ou l'ouvrir avec l'application du système.
#[tauri::command]
pub fn attachments_path(app: tauri::AppHandle, id: String) -> CmdResult<String> {
    if !is_attachment_id(&id) {
        bail!(InvalidAttachment, id);
    }
    Ok(attachments_dir(&app)?.join(id).to_string_lossy().into_owned())
}

/// Aperçu enrichi d'un lien (titre, description, image…), récupéré côté Rust : pas de CORS.
#[tauri::command]
pub async fn links_preview(url: String) -> CmdResult<LinkPreview> {
    Ok(notylus_links::fetch_preview(&url).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_names_keep_a_safe_extension() {
        assert!(attachment_file_name("Compte rendu.PDF").ends_with(".pdf"));
        assert!(attachment_file_name("clip.mp4").ends_with(".mp4"));
        let odd = attachment_file_name("../../etc/passwd");
        assert!(is_attachment_id(&odd), "{odd}");
        assert!(!attachment_file_name("sans-extension").contains('.'));
    }

    #[test]
    fn attachment_ids_cannot_escape_the_folder() {
        for bad in ["", "../notylus.db", "a/b.pdf", "..", ".cache", "a\\b", "x..pdf"] {
            assert!(!is_attachment_id(bad), "{bad}");
        }
        assert!(is_attachment_id("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.pdf"));
    }
}
