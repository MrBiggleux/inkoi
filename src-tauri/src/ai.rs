//! IA d'Inkoi : réglage `ai.provider`, demandes en flux vers le fournisseur choisi et
//! annulation, par le service `Ai` du kit du Bestiaire (`bestiaire-ai`, sous-module
//! `vendor/bestiaire`). Ici ne restent que les commandes Tauri, le réglage et sa migration.
//!
//! Réglage (sans clé, la clé est au trousseau : `secrets.rs`) :
//! `{ provider: "anthropic" | "openai" | "gemini" | "copilot" | "local" | "compatible",
//!    model?, endpoint? }` ; `null` : IA désactivée (par défaut).
//!
//! Le texte arrive à l'interface au fur et à mesure (événement `inkoi://ai`, avec l'identifiant
//! de la demande) ; `ai_cancel` l'interrompt en gardant ce qui est déjà reçu.
//!
//! Pas de règle du poste (`Policy`) : l'IA reste désactivée tant que l'utilisateur ne choisit
//! pas de fournisseur ; une variable d'environnement viendra avec le renommage en Inkoi.

use std::sync::Arc;

use bestiaire_ai::{Ai, AiClient, AiText, AppIdentity, Audio, Effort, Prompt, Provider, Target, MAX_AUDIO};
use bestiaire_secrets::SecretStore;
use inkoi_core::SqliteStore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::error::Result as CmdResult;
use crate::secrets::ai_key;
use crate::settings_access::AI_PROVIDER_KEY;
use crate::{db, AppState};

/// Événement : morceau de texte reçu pour la demande `opId`.
pub const AI_EVENT: &str = "inkoi://ai";

/// Service IA de l'application : clients HTTP (user agent `Inkoi/<version>`), clés au
/// trousseau (`ai:<fournisseur>`, le même que `AppState::secrets`) et demandes en cours.
pub fn service(secrets: Arc<dyn SecretStore>) -> bestiaire_ai::Result<Ai> {
    let client = AiClient::new(AppIdentity::new("Inkoi", env!("CARGO_PKG_VERSION")))?;
    Ok(Ai::new(client, secrets))
}

/// Réglage enregistré (sans clé).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AiConfig {
    pub(crate) provider: Provider,
    #[serde(default)]
    model: Option<String>,
    #[serde(default)]
    endpoint: Option<String>,
}

impl AiConfig {
    /// Fournisseur, modèle (vide : celui du catalogue par défaut) et adresse.
    pub(crate) fn target(self) -> Target {
        Target {
            provider: self.provider,
            model: self.model.unwrap_or_default(),
            endpoint: self.endpoint,
        }
    }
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
pub(crate) struct AiChunk {
    pub(crate) op_id: String,
    pub(crate) text: String,
}

/// Effort demandé ; une valeur inconnue vaut `medium`.
pub(crate) fn effort(value: Option<&str>) -> Effort {
    match value {
        Some("low") => Effort::Low,
        Some("high") => Effort::High,
        _ => Effort::Medium,
    }
}

/// Clé encore en base (`apiKey`), si la migration des secrets n'a pas pu se faire (trousseau
/// indisponible au lancement) : prise à la place de celle du trousseau.
pub(crate) fn legacy_key(provider: Provider, stored: &Value) -> Option<String> {
    provider.key_name()?;
    stored
        .get("apiKey")
        .and_then(Value::as_str)
        .filter(|k| !k.is_empty())
        .map(str::to_owned)
}

pub(crate) fn stored_config(state: &AppState) -> CmdResult<(AiConfig, Value)> {
    let raw = state
        .db
        .read(|s| s.get_setting(AI_PROVIDER_KEY))?
        .filter(|v| !v.is_null())
        .ok_or(err!(AiNotConfigured))?;
    let config = serde_json::from_value(raw.clone()).map_err(|e| err!(AiConfigInvalid).detail(e))?;
    Ok((config, raw))
}

/// Envoie la demande au fournisseur choisi dans les réglages ; le texte part en flux vers
/// l'interface (`inkoi://ai`), la demande s'annule par `ai_cancel`. Seul le texte reçu de
/// l'interface (celui que l'utilisateur a choisi) est envoyé.
#[tauri::command]
pub async fn ai_complete(app: AppHandle, state: State<'_, AppState>, request: AiRequest) -> CmdResult<AiText> {
    let (config, raw) = stored_config(&state)?;
    let legacy = legacy_key(config.provider, &raw);
    let target = config.target();
    let prompt = Prompt::new(request.system, request.prompt)
        .max_tokens(request.max_tokens.unwrap_or(4096))
        .effort(effort(request.effort.as_deref()));
    let op_id = request.op_id;
    let emit = {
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
    let text = match legacy {
        // Même chemin que `Ai::complete`, avec la clé lue en base.
        Some(key) => {
            ai.policy().check(target.provider)?;
            ai.jobs()
                .run(&op_id, |cancel| async move {
                    ai.client().complete(&target, Some(&key), &prompt, &cancel, emit).await
                })
                .await?
        }
        None => ai.complete(&op_id, &target, &prompt, emit).await?,
    };
    Ok(text)
}

/// Transcription d'une note vocale par le fournisseur choisi (#322).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTranscribeRequest {
    pub op_id: String,
    /// Pièce jointe audio (identifiant du dossier `attachments`).
    pub attachment: String,
    /// `auto` (ou absente) : langue détectée par le service.
    #[serde(default)]
    pub language: Option<String>,
    /// Modèle de transcription (serveur local ou compatible) ; par défaut `whisper-1`.
    #[serde(default)]
    pub model: Option<String>,
}

/// Type du son d'après l'extension de la pièce jointe (formats acceptés par l'API d'OpenAI).
fn audio_mime(extension: &str) -> &'static str {
    match extension {
        "webm" => "audio/webm",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "m4a" | "mp4" => "audio/mp4",
        "mp3" | "mpga" | "mpeg" => "audio/mpeg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        _ => "application/octet-stream",
    }
}

/// Phrases du fournisseur dans le format de la transcription locale (même bloc, même affichage).
fn to_transcript(t: bestiaire_ai::Transcription) -> inkoi_transcribe::Transcript {
    inkoi_transcribe::Transcript {
        language: t.language,
        segments: t
            .segments
            .into_iter()
            .map(|s| inkoi_transcribe::Segment {
                start: s.start,
                end: s.end,
                text: s.text,
            })
            .collect(),
    }
}

/// Envoie une note vocale, et elle seule, au fournisseur des réglages pour la transcrire (après
/// un clic de l'utilisateur, qui voit le nom du fournisseur avant l'envoi). Plus de 25 Mo :
/// `audioTooLarge` sans rien envoyer. Annulation par `ai_cancel`.
#[tauri::command]
pub async fn ai_transcribe(
    app: AppHandle,
    state: State<'_, AppState>,
    request: AiTranscribeRequest,
) -> CmdResult<inkoi_transcribe::Transcript> {
    let (config, raw) = stored_config(&state)?;
    let legacy = legacy_key(config.provider, &raw);
    let target = config.target();
    if !target.provider.transcribes() {
        bail!(AiTranscribeUnsupported, target.provider.label());
    }
    if !inkoi_core::model::is_attachment_id(&request.attachment) {
        bail!(InvalidAttachment, request.attachment);
    }
    let path = crate::commands::attachments_dir(&app)?.join(&request.attachment);
    let size = tokio::fs::metadata(&path).await?.len();
    if size > MAX_AUDIO as u64 {
        bail!(AudioTooLarge);
    }
    let extension = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let audio = Audio {
        bytes: tokio::fs::read(&path).await?,
        file_name: format!("note.{extension}"),
        mime: audio_mime(&extension).to_owned(),
    };
    let language = request.language.filter(|l| !l.is_empty() && l != "auto");
    let model = request.model.filter(|m| !m.trim().is_empty());
    let ai = &state.ai;
    let result = match legacy {
        // Même chemin que `Ai::transcribe`, avec la clé lue en base.
        Some(key) => {
            ai.policy().check(target.provider)?;
            let (target, audio) = (&target, &audio);
            let (model, language) = (model.as_deref(), language.as_deref());
            ai.jobs()
                .run(&request.op_id, |cancel| async move {
                    ai.client()
                        .transcribe(target, Some(&key), audio, model, language, &cancel)
                        .await
                })
                .await
        }
        None => {
            ai.transcribe(&request.op_id, &target, &audio, model.as_deref(), language.as_deref())
                .await
        }
    };
    match result {
        Ok(Some(transcription)) => Ok(to_transcript(transcription)),
        Ok(None) => bail!(Cancelled),
        // Contrôle du kit (son vide ou trop lourd) : le message d'Inkoi conseille l'appareil.
        Err(e) if e.code == bestiaire_ai::ErrorCode::InvalidInput && e.subject.as_deref() == Some("audioSize") => {
            bail!(AudioTooLarge)
        }
        Err(e) => Err(e.into()),
    }
}

/// Interrompt une demande en cours (le texte déjà reçu est gardé).
#[tauri::command]
pub fn ai_cancel(state: State<'_, AppState>, op_id: String) {
    state.ai.cancel(&op_id);
}

/// Clés enregistrées au trousseau, par fournisseur (jamais les clés elles-mêmes).
#[tauri::command]
pub async fn ai_status(app: AppHandle) -> CmdResult<bestiaire_ai::KeyStatus> {
    // Trousseau du système (D-Bus, Keychain) : hors du fil de l'interface (#95).
    db::blocking(app, |state| Ok(state.ai.key_status()?)).await
}

/// Vérifie une clé : celle saisie (`key`) ou, à défaut, celle du trousseau. Rien d'autre n'est
/// envoyé (liste des modèles).
#[tauri::command]
pub async fn ai_check(state: State<'_, AppState>, provider: Provider, key: Option<String>) -> CmdResult<()> {
    Ok(state.ai.check(provider, key).await?)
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
    let provider = match provider {
        Some(Provider::Compatible) => Provider::Compatible,
        _ => Provider::Local,
    };
    let target = Target::new(provider, "").endpoint(endpoint);
    Ok(state.ai.models(&target, key).await?)
}

/// GitHub Copilot CLI : installée ou non, sa version et sa connexion.
#[tauri::command]
pub async fn ai_copilot_status() -> CmdResult<bestiaire_ai::copilot::CopilotStatus> {
    tauri::async_runtime::spawn_blocking(bestiaire_ai::copilot::status)
        .await
        .map_err(|e| err!(Internal).detail(e))
}

/// Événement : code à saisir sur GitHub pour connecter Copilot CLI (`{ code, url }`).
pub const COPILOT_CODE_EVENT: &str = "inkoi://copilot-code";

/// Connecte GitHub Copilot CLI au compte GitHub par code : le code affiché par la CLI part vers
/// l'interface (`inkoi://copilot-code`), qui le montre avec la page où le saisir. Inkoi ne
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
    fn type_du_son_et_phrases_reprises() {
        assert_eq!(audio_mime("webm"), "audio/webm");
        assert_eq!(audio_mime("m4a"), "audio/mp4");
        assert_eq!(audio_mime("xyz"), "application/octet-stream");
        let transcript = to_transcript(bestiaire_ai::Transcription {
            language: "fr".into(),
            text: "Bonjour".into(),
            segments: vec![bestiaire_ai::Segment {
                start: 0,
                end: 1200,
                text: "Bonjour".into(),
            }],
        });
        assert_eq!(transcript.language, "fr");
        assert_eq!(transcript.segments[0].end, 1200);
    }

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
        assert_eq!(effort(None), Effort::Medium);
        assert_eq!(effort(Some("low")), Effort::Low);
        assert_eq!(effort(Some("n'importe quoi")), Effort::Medium);
    }

    #[test]
    fn modele_par_defaut_du_catalogue() {
        let config: AiConfig = serde_json::from_value(json!({ "provider": "anthropic", "model": " " })).unwrap();
        assert_eq!(config.target().model(), "claude-haiku-5-5");
        let config: AiConfig =
            serde_json::from_value(json!({ "provider": "local", "endpoint": "http://localhost:1234/v1" })).unwrap();
        let target = config.target();
        assert_eq!(
            (target.model(), target.endpoint.as_deref()),
            ("", Some("http://localhost:1234/v1"))
        );
    }

    #[test]
    fn cle_encore_en_base() {
        let stored = json!({ "provider": "anthropic", "apiKey": "sk-ant-v01" });
        assert_eq!(legacy_key(Provider::Anthropic, &stored).as_deref(), Some("sk-ant-v01"));
        // Modèle local : jamais de clé, même si la base en garde une.
        assert_eq!(legacy_key(Provider::Local, &stored), None);
        assert_eq!(legacy_key(Provider::Anthropic, &json!({ "apiKey": "" })), None);
    }
}
