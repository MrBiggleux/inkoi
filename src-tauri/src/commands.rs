//! Commandes appelées depuis le frontend avec `invoke("nom", { ... })`.
//!
//! Les erreurs sont renvoyées sous forme de chaîne : côté TypeScript, la
//! promesse est rejetée avec ce message.

use notylus_ai::{provider_from_config, Completion, CompletionRequest, ProviderConfig};
use notylus_connectors::ConnectorInfo;
use notylus_core::{NewPage, Page, PagePatch, PageSummary, SqliteStore};
use notylus_links::LinkPreview;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use crate::AppState;

type CmdResult<T> = Result<T, String>;

const AI_PROVIDER_KEY: &str = "ai.provider";
const ENABLED_CONNECTORS_KEY: &str = "connectors.enabled";

fn with_store<T>(state: &State<'_, AppState>, f: impl FnOnce(&SqliteStore) -> notylus_core::Result<T>) -> CmdResult<T> {
    let store = state
        .store
        .lock()
        .map_err(|_| "base de données indisponible".to_string())?;
    f(&store).map_err(|e| e.to_string())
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
pub fn list_pages(state: State<'_, AppState>) -> CmdResult<Vec<PageSummary>> {
    with_store(&state, |s| s.list_pages())
}

#[tauri::command]
pub fn get_page(state: State<'_, AppState>, id: String) -> CmdResult<Page> {
    with_store(&state, |s| s.get_page(&id))
}

#[tauri::command]
pub fn create_page(state: State<'_, AppState>, input: NewPage) -> CmdResult<Page> {
    with_store(&state, |s| s.create_page(input))
}

#[tauri::command]
pub fn update_page(state: State<'_, AppState>, id: String, patch: PagePatch) -> CmdResult<Page> {
    with_store(&state, |s| s.update_page(&id, patch))
}

#[tauri::command]
pub fn delete_page(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    with_store(&state, |s| s.delete_page(&id))
}

#[tauri::command]
pub fn get_setting(state: State<'_, AppState>, key: String) -> CmdResult<Option<Value>> {
    with_store(&state, |s| s.get_setting(&key))
}

#[tauri::command]
pub fn set_setting(state: State<'_, AppState>, key: String, value: Value) -> CmdResult<()> {
    with_store(&state, |s| s.set_setting(&key, &value))
}

#[tauri::command]
pub async fn ai_complete(state: State<'_, AppState>, request: CompletionRequest) -> CmdResult<Completion> {
    let raw = with_store(&state, |s| s.get_setting(AI_PROVIDER_KEY))?.ok_or("aucun fournisseur d'IA configuré")?;
    let config: ProviderConfig = serde_json::from_value(raw).map_err(|e| format!("configuration IA invalide : {e}"))?;
    provider_from_config(&config)
        .complete(&request)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn list_connectors(state: State<'_, AppState>) -> CmdResult<Vec<ConnectorInfo>> {
    Ok(state.connectors.read().await.list())
}

#[tauri::command]
pub async fn set_connector_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> CmdResult<()> {
    let mut registry = state.connectors.write().await;
    registry.set_enabled(&id, enabled).map_err(|e| e.to_string())?;
    let ids = serde_json::json!(registry.enabled_ids());
    with_store(&state, |s| s.set_setting(ENABLED_CONNECTORS_KEY, &ids))
}

/// Réglages d'un connecteur pour l'interface : les secrets n'en sortent pas.
#[tauri::command]
pub async fn get_connector_config(state: State<'_, AppState>, id: String) -> CmdResult<Option<Value>> {
    let connector = state.connectors.read().await.get(&id).map_err(|e| e.to_string())?;
    Ok(connector.config())
}

/// Valide et applique des réglages, les enregistre, puis renvoie leur version sans secrets.
#[tauri::command]
pub async fn set_connector_config(state: State<'_, AppState>, id: String, config: Value) -> CmdResult<Option<Value>> {
    let connector = state.connectors.read().await.get(&id).map_err(|e| e.to_string())?;
    let stored = connector.configure(config).map_err(|e| e.to_string())?;
    with_store(&state, |s| s.set_setting(&connector_config_key(&id), &stored))?;
    Ok(connector.config())
}

#[tauri::command]
pub async fn invoke_connector(
    state: State<'_, AppState>,
    id: String,
    action: String,
    input: Value,
) -> CmdResult<Value> {
    let connector = state
        .connectors
        .read()
        .await
        .get_enabled(&id)
        .map_err(|e| e.to_string())?;
    connector.invoke(&action, input).await.map_err(|e| e.to_string())
}

/// Écrit un fichier exporté à l'emplacement choisi dans la boîte de dialogue « Enregistrer ».
///
/// Le contenu arrive en binaire brut (pas de sérialisation JSON d'un tableau d'octets) ;
/// le chemin, encodé avec `encodeURIComponent`, passe dans l'en-tête `x-path`.
#[tauri::command]
pub fn write_file(request: Request<'_>) -> CmdResult<()> {
    let InvokeBody::Raw(data) = request.body() else {
        return Err("contenu binaire attendu".into());
    };
    let encoded = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or("chemin manquant")?;
    let path = percent_decode_str(encoded).decode_utf8().map_err(|e| e.to_string())?;
    std::fs::write(path.as_ref(), data).map_err(|e| format!("écriture impossible : {e}"))
}

/// Aperçu enrichi d'un lien (titre, description, image…), récupéré côté Rust : pas de CORS.
#[tauri::command]
pub async fn link_preview(url: String) -> CmdResult<LinkPreview> {
    notylus_links::fetch_preview(&url).await.map_err(|e| e.to_string())
}
