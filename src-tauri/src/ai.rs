//! IA de Notylus : réglage `ai.provider`, demandes en flux vers le fournisseur choisi
//! (crate `bestiaire-ai`, repris de Gitsune) et annulation.
//!
//! Réglage (sans clé, la clé est au trousseau : `secrets.rs`) :
//! `{ provider: "anthropic" | "openai" | "gemini" | "copilot" | "local" | "compatible",
//!    model?, endpoint? }` ; `null` : IA désactivée (par défaut).
//!
//! Le texte arrive à l'interface au fur et à mesure (événement `notylus://ai`, avec l'identifiant
//! de la demande) ; `ai_cancel` l'interrompt en gardant ce qui est déjà reçu.

use bestiaire_ai::{AiJobs, AiText, Prompt, Provider};
use bestiaire_secrets::SecretStore;
use notylus_core::SqliteStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::error::Result as CmdResult;
use crate::secrets::ai_key;
use crate::settings_access::AI_PROVIDER_KEY;
use crate::AppState;

/// Événement : morceau de texte reçu pour la demande `opId`.
pub const AI_EVENT: &str = "notylus://ai";

/// Clients HTTP et demandes en cours.
pub struct AiState {
    pub jobs: AiJobs,
    /// Services en ligne (proxy du système).
    pub http: reqwest::Client,
    /// Serveur local : sans proxy.
    pub local_http: reqwest::Client,
}

impl AiState {
    pub fn new() -> Self {
        let user_agent = concat!("Notylus/", env!("CARGO_PKG_VERSION"));
        Self {
            jobs: AiJobs::default(),
            http: reqwest::Client::builder()
                .user_agent(user_agent)
                .connect_timeout(std::time::Duration::from_secs(10))
                .build()
                .unwrap_or_default(),
            local_http: bestiaire_ai::local_client(user_agent),
        }
    }
}

/// Réglage enregistré (sans clé).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiConfig {
    provider: Provider,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    endpoint: Option<String>,
}

/// Demande de l'interface : consigne, texte choisi par l'utilisateur, longueur et effort.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    pub op_id: String,
    #[serde(default)]
    pub system: String,
    pub prompt: String,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    /// `low`, `medium` ou `high` (par défaut `medium`).
    #[serde(default)]
    pub effort: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AiChunk {
    op_id: String,
    text: String,
}

/// Modèle par défaut de chaque fournisseur à clé (le plus rapide, comme Gitsune).
fn default_model(provider: Provider) -> &'static str {
    match provider {
        Provider::Anthropic => "claude-haiku-5-5",
        Provider::Openai => "gpt-6-luna",
        Provider::Gemini => "gemini-3.5-flash-lite",
        Provider::Copilot => "auto",
        Provider::Local | Provider::Compatible => "",
    }
}

fn effort(value: Option<&str>) -> &'static str {
    match value {
        Some("low") => "low",
        Some("high") => "high",
        _ => "medium",
    }
}

/// Clé d'API du fournisseur : au trousseau ; à défaut, encore en base si la migration des
/// secrets n'a pas pu se faire (trousseau indisponible au lancement).
fn api_key(state: &AppState, provider: Provider, stored: &Value) -> CmdResult<Option<String>> {
    let Some(name) = provider.key_name() else {
        return Ok(None);
    };
    if let Some(legacy) = stored.get("apiKey").and_then(Value::as_str).filter(|k| !k.is_empty()) {
        return Ok(Some(legacy.to_owned()));
    }
    Ok(state.secrets.get(name)?.filter(|k| !k.is_empty()))
}

fn stored_config(state: &AppState) -> CmdResult<(AiConfig, Value)> {
    let raw = state
        .store
        .lock()
        .map_err(|_| err!(DatabaseUnavailable))?
        .get_setting(AI_PROVIDER_KEY)?
        .filter(|v| !v.is_null())
        .ok_or(err!(AiNotConfigured))?;
    let config = serde_json::from_value(raw.clone()).map_err(|e| err!(AiConfigInvalid).detail(e))?;
    Ok((config, raw))
}

/// Envoie la demande au fournisseur choisi dans les réglages ; le texte part en flux vers
/// l'interface (`notylus://ai`), la demande s'annule par `ai_cancel`.
#[tauri::command]
pub async fn ai_complete(app: AppHandle, state: State<'_, AppState>, request: AiRequest) -> CmdResult<AiText> {
    let (config, raw) = stored_config(&state)?;
    let provider = config.provider;
    let model = config
        .model
        .filter(|m| !m.trim().is_empty())
        .unwrap_or_else(|| default_model(provider).to_owned());
    let prompt = Prompt {
        system: request.system,
        user: request.prompt,
        max_tokens: request.max_tokens.unwrap_or(4096),
        effort: effort(request.effort.as_deref()),
    };
    let op_id = request.op_id;
    let emit = {
        let app = app.clone();
        let op_id = op_id.clone();
        move |text: &str| {
            let _ = app.emit(
                AI_EVENT,
                AiChunk {
                    op_id: op_id.clone(),
                    text: text.to_owned(),
                },
            );
        }
    };
    let ai = &state.ai;

    if provider == Provider::Copilot {
        return ai
            .jobs
            .run(&op_id, |cancel| async move {
                let text: CmdResult<AiText> = tauri::async_runtime::spawn_blocking(move || {
                    bestiaire_ai::copilot::complete(&model, &prompt, cancel, emit)
                })
                .await
                .map_err(|e| err!(Internal).detail(e))?
                .map_err(Into::into);
                text
            })
            .await;
    }

    if matches!(provider, Provider::Local | Provider::Compatible) {
        let endpoint = bestiaire_ai::local_endpoint(config.endpoint.as_deref())?;
        // Point d'accès compatible : sa clé et le client ordinaire (proxy du système) ;
        // modèle local : sans clé ni proxy.
        let (client, key) = if provider == Provider::Compatible {
            let key = api_key(&state, provider, &raw)?.ok_or(err!(AiKeyMissing, provider.label()))?;
            (&ai.http, Some(key))
        } else {
            (&ai.local_http, None)
        };
        return ai
            .jobs
            .run(&op_id, |cancel| async move {
                bestiaire_ai::complete_local(client, &endpoint, key.as_deref(), &model, &prompt, &cancel, emit)
                    .await
                    .map_err(Into::into)
            })
            .await;
    }

    let key = api_key(&state, provider, &raw)?.ok_or(err!(AiKeyMissing, provider.label()))?;
    ai.jobs
        .run(&op_id, |cancel| async move {
            bestiaire_ai::complete(&ai.http, provider, &key, &model, &prompt, &cancel, emit)
                .await
                .map_err(Into::into)
        })
        .await
}

/// Interrompt une demande en cours (le texte déjà reçu est gardé).
#[tauri::command]
pub fn ai_cancel(state: State<'_, AppState>, op_id: String) {
    state.ai.jobs.cancel(&op_id);
}

/// Clés enregistrées au trousseau, par fournisseur (jamais les clés elles-mêmes).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    pub anthropic_key: bool,
    pub openai_key: bool,
    pub gemini_key: bool,
    pub compatible_key: bool,
}

#[tauri::command]
pub fn ai_status(state: State<'_, AppState>) -> CmdResult<AiStatus> {
    let has = |provider: &str| -> CmdResult<bool> {
        Ok(state.secrets.get(&ai_key(provider))?.is_some_and(|k| !k.is_empty()))
    };
    Ok(AiStatus {
        anthropic_key: has("anthropic")?,
        openai_key: has("openai")?,
        gemini_key: has("gemini")?,
        compatible_key: has("compatible")?,
    })
}

/// Vérifie une clé : celle saisie (`key`) ou, à défaut, celle du trousseau. Rien d'autre n'est
/// envoyé (liste des modèles).
#[tauri::command]
pub async fn ai_check(state: State<'_, AppState>, provider: Provider, key: Option<String>) -> CmdResult<()> {
    let key = match key.map(|k| k.trim().to_owned()).filter(|k| !k.is_empty()) {
        Some(key) => key,
        None => provider
            .key_name()
            .and_then(|name| state.secrets.get(name).ok().flatten())
            .filter(|k| !k.is_empty())
            .ok_or(err!(AiKeyMissing, provider.label()))?,
    };
    Ok(bestiaire_ai::check_key(&state.ai.http, provider, &key).await?)
}

/// Modèles du serveur local `endpoint`, ou d'un point d'accès compatible OpenAI (`provider`,
/// avec la clé saisie ou celle du trousseau) : sert aussi de test de connexion.
#[tauri::command]
pub async fn ai_local_models(
    state: State<'_, AppState>,
    endpoint: String,
    provider: Option<Provider>,
    key: Option<String>,
) -> CmdResult<Vec<String>> {
    let endpoint = bestiaire_ai::local_endpoint(Some(&endpoint))?;
    if provider == Some(Provider::Compatible) {
        let key = match key.map(|k| k.trim().to_owned()).filter(|k| !k.is_empty()) {
            Some(key) => Some(key),
            None => state.secrets.get(&ai_key("compatible"))?.filter(|k| !k.is_empty()),
        };
        return Ok(bestiaire_ai::local_models(&state.ai.http, &endpoint, key.as_deref()).await?);
    }
    Ok(bestiaire_ai::local_models(&state.ai.local_http, &endpoint, None).await?)
}

/// GitHub Copilot CLI : installée ou non, sa version et sa connexion.
#[tauri::command]
pub async fn ai_copilot_status() -> CmdResult<bestiaire_ai::copilot::CopilotStatus> {
    tauri::async_runtime::spawn_blocking(bestiaire_ai::copilot::status)
        .await
        .map_err(|e| err!(Internal).detail(e))
}

/// Événement : code à saisir sur GitHub pour connecter Copilot CLI (`{ code, url }`).
pub const COPILOT_CODE_EVENT: &str = "notylus://copilot-code";

/// Connecte GitHub Copilot CLI au compte GitHub par code : le code affiché par la CLI part vers
/// l'interface (`notylus://copilot-code`), qui le montre avec la page où le saisir. Notylus ne
/// voit aucun jeton : la CLI le garde elle-même.
#[tauri::command]
pub async fn ai_copilot_login(app: AppHandle) -> CmdResult<()> {
    tauri::async_runtime::spawn_blocking(move || {
        bestiaire_ai::copilot::login(|code| {
            let _ = app.emit(COPILOT_CODE_EVENT, code);
        })
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
    .map_err(Into::into)
}

/// Annule la connexion de Copilot CLI en cours.
#[tauri::command]
pub fn ai_copilot_login_cancel() {
    bestiaire_ai::copilot::cancel_login();
}

/// Adresses d'un serveur sur la machine ou le réseau local : modèle local, sans clé.
fn is_local(url: &str) -> bool {
    let host = reqwest::Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default();
    host == "localhost"
        || host.ends_with(".local")
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| match ip {
                std::net::IpAddr::V4(ip) => ip.is_loopback() || ip.is_private() || ip.is_link_local(),
                std::net::IpAddr::V6(ip) => ip.is_loopback(),
            })
}

/// Réglage des versions précédentes (`openAiCompatible` + `baseUrl`) : devient `local` (serveur
/// de la machine ou du réseau local, sans clé) ou `compatible` (service en ligne, sa clé passe
/// de `ai:openAiCompatible` à `ai:compatible`). Renvoie `true` si le réglage a changé.
pub fn migrate_config(store: &SqliteStore, secrets: &dyn SecretStore) -> CmdResult<bool> {
    let Some(Value::Object(config)) = store.get_setting(AI_PROVIDER_KEY)? else {
        return Ok(false);
    };
    if config.get("provider").and_then(Value::as_str) != Some("openAiCompatible") {
        return Ok(false);
    }
    let endpoint = config
        .get("baseUrl")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let model = config.get("model").cloned().unwrap_or(Value::Null);
    let old_key = ai_key("openAiCompatible");
    let provider = if is_local(&endpoint) { "local" } else { "compatible" };
    if provider == "compatible" {
        if let Some(key) = secrets.get(&old_key)? {
            secrets.set(&ai_key("compatible"), &key)?;
        }
    }
    let mut next = json!({ "provider": provider, "model": model, "endpoint": endpoint });
    // Clé encore en base (migration des secrets reportée) : gardée jusqu'à la prochaine.
    if let Some(key) = config.get("apiKey").filter(|k| k.is_string()) {
        next["apiKey"] = key.clone();
    }
    store.set_setting(AI_PROVIDER_KEY, &next)?;
    secrets.delete(&old_key)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bestiaire_secrets::MemoryStore;

    #[test]
    fn adresses_locales() {
        for url in [
            "http://localhost:11434/v1",
            "http://127.0.0.1:1234/v1",
            "http://192.168.1.20:8080/v1",
            "http://mac-studio.local:1234/v1",
            "http://[::1]:1234/v1",
        ] {
            assert!(is_local(url), "{url}");
        }
        for url in [
            "https://api.mistral.ai/v1",
            "https://openrouter.ai/api/v1",
            "pas une adresse",
        ] {
            assert!(!is_local(url), "{url}");
        }
    }

    #[test]
    fn ancien_reglage_local() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "openAiCompatible", "baseUrl": "http://localhost:11434/v1", "model": "llama3.2" }),
            )
            .unwrap();
        assert!(migrate_config(&store, &secrets).unwrap());
        assert_eq!(
            store.get_setting(AI_PROVIDER_KEY).unwrap(),
            Some(json!({ "provider": "local", "endpoint": "http://localhost:11434/v1", "model": "llama3.2" }))
        );
        assert!(!migrate_config(&store, &secrets).unwrap());
        let config: AiConfig = serde_json::from_value(store.get_setting(AI_PROVIDER_KEY).unwrap().unwrap()).unwrap();
        assert_eq!(config.provider, Provider::Local);
    }

    #[test]
    fn ancien_reglage_en_ligne_garde_sa_cle() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        secrets.set("ai:openAiCompatible", "cle-mistral").unwrap();
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "openAiCompatible", "baseUrl": "https://api.mistral.ai/v1", "model": "mistral-large" }),
            )
            .unwrap();
        assert!(migrate_config(&store, &secrets).unwrap());
        assert_eq!(
            store.get_setting(AI_PROVIDER_KEY).unwrap().unwrap()["provider"],
            json!("compatible")
        );
        assert_eq!(secrets.keys(), ["ai:compatible"]);
        assert_eq!(secrets.get("ai:compatible").unwrap().as_deref(), Some("cle-mistral"));
    }

    #[test]
    fn claude_et_desactivee_inchanges() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        assert!(!migrate_config(&store, &secrets).unwrap());
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "anthropic", "model": "claude-opus-5-5" }),
            )
            .unwrap();
        assert!(!migrate_config(&store, &secrets).unwrap());
        let config: AiConfig = serde_json::from_value(store.get_setting(AI_PROVIDER_KEY).unwrap().unwrap()).unwrap();
        assert_eq!(config.provider, Provider::Anthropic);
    }

    #[test]
    fn effort_par_defaut() {
        assert_eq!(effort(None), "medium");
        assert_eq!(effort(Some("low")), "low");
        assert_eq!(effort(Some("n'importe quoi")), "medium");
    }
}
