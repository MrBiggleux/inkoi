//! Fournisseurs d'IA de la suite Bestiaire, sans Tauri (ADR 0001).
//!
//! Repris de Gitsune `src-tauri/src/ai.rs` (transport seulement : les consignes propres à Git
//! y restent) et `copilot.rs`, version 0.5.0 (ae2c599) où les six fournisseurs fonctionnent.
//! Écarts : erreur propre au crate (`error.rs`, mêmes codes), `input_budget` au lieu de
//! `patch_budget`, `local_client` reçoit le nom de l'application. Corriger ensemble.
//!
//! - Claude (API Messages d'Anthropic), OpenAI (API Responses) et Gemini (API Gemini) : HTTP
//!   direct ; la clé d'API de chacun est rangée par l'application au trousseau
//!   (`Provider::key_name`), jamais envoyée à l'interface.
//! - GitHub Copilot : par la CLI de l'utilisateur (`copilot`).
//! - Modèle local : un serveur sur la machine (ou le réseau local) qui parle l'API
//!   « Chat Completions » d'OpenAI (LM Studio, Ollama, Jan, llama.cpp…) ; pas de clé, rien
//!   ne quitte la machine.
//! - Compatible OpenAI : un point d'accès « Chat Completions » avec une clé personnelle (Azure
//!   OpenAI, Mistral, OpenRouter, passerelle d'entreprise…).
//! - Réponse en flux (SSE) : `on_text` reçoit le texte au fur et à mesure ; une demande peut
//!   être annulée (`AiJobs`).

pub mod copilot;
mod error;

pub use error::{Error, ErrorCode};

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use crate::error::err;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const ANTHROPIC_API: &str = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION: &str = "2026-10-21";
/// Modèles Claude qui acceptent le repli côté serveur en cas de refus (`fallbacks`).
const FALLBACK_MODELS: [&str; 2] = ["claude-opus-5-5", "claude-sonnet-5-5"];
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";
const OPENAI_API: &str = "https://api.openai.com/v1";
const GEMINI_API: &str = "https://generativelanguage.googleapis.com/v1beta";
/// Texte envoyé à un modèle local (≈ 6 000 jetons).
const LOCAL_BUDGET: usize = 24_000;
/// Texte envoyé aux autres fournisseurs (≈ 15 000 jetons).
const DEFAULT_BUDGET: usize = 60_000;

/// Demandes en cours, annulables par leur identifiant d'opération.
#[derive(Default)]
pub struct AiJobs(Mutex<HashMap<String, Arc<AtomicBool>>>);

impl AiJobs {
    fn start(&self, op_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut jobs) = self.0.lock() {
            jobs.insert(op_id.to_string(), flag.clone());
        }
        flag
    }

    fn finish(&self, op_id: &str) {
        if let Ok(mut jobs) = self.0.lock() {
            jobs.remove(op_id);
        }
    }

    pub fn cancel(&self, op_id: &str) {
        if let Ok(jobs) = self.0.lock() {
            if let Some(flag) = jobs.get(op_id) {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    /// Lance `work` comme demande `op_id` (annulable), puis l'oublie.
    pub async fn run<T, F>(&self, op_id: &str, work: impl FnOnce(Arc<AtomicBool>) -> F) -> T
    where
        F: std::future::Future<Output = T>,
    {
        let flag = self.start(op_id);
        let result = work(flag).await;
        self.finish(op_id);
        result
    }
}

/// Demande au modèle : consigne (system), message, longueur et effort.
#[derive(Debug, Clone)]
pub struct Prompt {
    pub system: String,
    pub user: String,
    pub max_tokens: u32,
    /// `low` pour les tâches courtes (message de commit), plus pour une relecture.
    pub effort: &'static str,
}

/// Texte reçu, et s'il a été interrompu par l'utilisateur.
#[derive(Debug, Default, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiText {
    pub text: String,
    pub cancelled: bool,
}

/// Fournisseur d'une demande.
#[derive(Debug, Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum Provider {
    #[default]
    Anthropic,
    Openai,
    Gemini,
    /// GitHub Copilot, par sa CLI (pas de clé : voir `copilot.rs`).
    Copilot,
    /// Serveur de modèles local compatible OpenAI (pas de clé, adresse dans `endpoint`).
    Local,
    /// Point d'accès compatible OpenAI avec une clé personnelle (adresse dans `endpoint`).
    Compatible,
}

impl Provider {
    /// Clé du trousseau de sa clé d'API (`None` : pas de clé, Copilot).
    pub fn key_name(self) -> Option<&'static str> {
        match self {
            Provider::Anthropic => Some("ai:anthropic"),
            Provider::Openai => Some("ai:openai"),
            Provider::Gemini => Some("ai:gemini"),
            Provider::Compatible => Some("ai:compatible"),
            Provider::Copilot | Provider::Local => None,
        }
    }

    /// Nom affiché (sujet des erreurs).
    pub fn label(self) -> &'static str {
        match self {
            Provider::Anthropic => "Claude",
            Provider::Openai => "OpenAI",
            Provider::Gemini => "Gemini",
            Provider::Copilot => "GitHub Copilot",
            Provider::Local => "modèle local",
            Provider::Compatible => "point d'accès compatible OpenAI",
        }
    }

    /// Taille du texte envoyé (en caractères) : réduite pour un modèle local, dont la fenêtre
    /// de contexte est souvent de quelques milliers de jetons seulement.
    pub fn input_budget(self) -> usize {
        match self {
            Provider::Local => LOCAL_BUDGET,
            _ => DEFAULT_BUDGET,
        }
    }

    fn host(self) -> &'static str {
        match self {
            Provider::Anthropic => "api.anthropic.com",
            Provider::Openai => "api.openai.com",
            Provider::Gemini => "generativelanguage.googleapis.com",
            Provider::Copilot => "GitHub Copilot",
            Provider::Local => "localhost",
            Provider::Compatible => "compatible OpenAI",
        }
    }
}

/// Requête de génération en flux, selon le fournisseur.
fn request(
    client: &reqwest::Client,
    provider: Provider,
    key: &str,
    model: &str,
    prompt: &Prompt,
) -> reqwest::RequestBuilder {
    let builder = match provider {
        Provider::Openai => client
            .post(format!("{OPENAI_API}/responses"))
            .bearer_auth(key)
            .json(&json!({
                "model": model,
                "instructions": prompt.system,
                "input": prompt.user,
                "max_output_tokens": prompt.max_tokens,
                "reasoning": { "effort": prompt.effort },
                "stream": true,
                // Rien n'est gardé côté OpenAI après la réponse.
                "store": false,
            })),
        Provider::Gemini => client
            .post(format!("{GEMINI_API}/models/{model}:streamGenerateContent?alt=sse"))
            .header("x-goog-api-key", key)
            .json(&json!({
                "systemInstruction": { "parts": [{ "text": prompt.system }] },
                "contents": [{ "role": "user", "parts": [{ "text": prompt.user }] }],
                // La réflexion du modèle compte dans cette limite : marge large.
                "generationConfig": { "maxOutputTokens": (prompt.max_tokens * 4).min(65_536) },
            })),
        Provider::Anthropic | Provider::Copilot | Provider::Local | Provider::Compatible => {
            let mut body = json!({
                "model": model,
                "max_tokens": prompt.max_tokens,
                "stream": true,
                "system": prompt.system,
                "messages": [{ "role": "user", "content": prompt.user }],
                "output_config": { "effort": prompt.effort },
            });
            let mut builder = client
                .post(format!("{ANTHROPIC_API}/messages"))
                .header("x-api-key", key)
                .header("anthropic-version", ANTHROPIC_VERSION);
            if FALLBACK_MODELS.contains(&model) {
                body["fallbacks"] = json!("default");
                builder = builder.header("anthropic-beta", FALLBACK_BETA);
            }
            builder.json(&body)
        }
    };
    // Réponse en flux : pas de délai global (celui du client coupe à 30 s).
    builder.timeout(std::time::Duration::from_secs(300))
}

/// Erreur structurée d'une réponse HTTP en échec (corps JSON `{error: {message…}}`, commun
/// aux trois services).
fn http_error(provider: Provider, status: u16, body: &str) -> Error {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_default();
    // Gemini : clé invalide en 400 (« API key not valid », raison API_KEY_INVALID).
    let bad_key = provider == Provider::Gemini && body.contains("API_KEY_INVALID");
    match status {
        401 | 403 => err!(AiKeyRejected, provider.label()).detail(message),
        400 if bad_key => err!(AiKeyRejected, provider.label()).detail(message),
        429 | 503 | 529 => err!(AiBusy, provider.label()).detail(message),
        _ => err!(ProviderApi, provider.host()).detail(format!("{status} {message}")),
    }
}

/// Événement du flux : texte à ajouter, échec, ou rien d'utile.
#[derive(Debug)]
enum Event {
    Text(String),
    Fail(Error),
    Other,
}

/// Données JSON d'un événement SSE (lignes `data:`).
fn event_data(block: &str) -> Option<Value> {
    let data: String = block
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(str::trim_start)
        .collect::<Vec<_>>()
        .join("\n");
    serde_json::from_str(&data).ok()
}

/// Message d'erreur d'un événement, s'il y en a un.
fn message_of(value: &Value) -> String {
    value["message"]
        .as_str()
        .or(value["error"]["message"].as_str())
        .unwrap_or_default()
        .to_string()
}

/// API Messages (Anthropic).
fn parse_anthropic(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    let provider = Provider::Anthropic;
    match value["type"].as_str() {
        Some("content_block_delta") if value["delta"]["type"] == "text_delta" => {
            Event::Text(value["delta"]["text"].as_str().unwrap_or_default().to_string())
        }
        Some("message_delta") if value["delta"]["stop_reason"] == "refusal" => Event::Fail(err!(
            AiRefused,
            value["delta"]["stop_details"]["category"].as_str().unwrap_or("refusal")
        )),
        Some("error") => Event::Fail(match value["error"]["type"].as_str() {
            Some("overloaded_error" | "rate_limit_error") => err!(AiBusy, provider.label()).detail(message_of(&value)),
            Some("authentication_error" | "permission_error") => {
                err!(AiKeyRejected, provider.label()).detail(message_of(&value))
            }
            _ => err!(ProviderApi, provider.host()).detail(message_of(&value)),
        }),
        _ => Event::Other,
    }
}

/// API Responses (OpenAI).
fn parse_openai(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    let provider = Provider::Openai;
    match value["type"].as_str() {
        Some("response.output_text.delta") => Event::Text(value["delta"].as_str().unwrap_or_default().to_string()),
        Some("response.refusal.done") => {
            Event::Fail(err!(AiRefused, "refusal").detail(value["refusal"].as_str().unwrap_or_default()))
        }
        Some("response.failed") => {
            let error = &value["response"]["error"];
            Event::Fail(match error["code"].as_str() {
                Some("rate_limit_exceeded" | "server_error") => {
                    err!(AiBusy, provider.label()).detail(message_of(error))
                }
                _ => err!(ProviderApi, provider.host()).detail(message_of(error)),
            })
        }
        Some("error") => Event::Fail(match value["code"].as_str() {
            Some("rate_limit_exceeded") => err!(AiBusy, provider.label()).detail(message_of(&value)),
            _ => err!(ProviderApi, provider.host()).detail(message_of(&value)),
        }),
        _ => Event::Other,
    }
}

/// API Gemini (`streamGenerateContent`) : texte des parties hors réflexion du modèle.
fn parse_gemini(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    if let Some(reason) = value["promptFeedback"]["blockReason"].as_str() {
        return Event::Fail(err!(AiRefused, reason));
    }
    if value["error"].is_object() {
        return Event::Fail(err!(ProviderApi, Provider::Gemini.host()).detail(message_of(&value)));
    }
    let candidate = &value["candidates"][0];
    if let Some(reason @ ("SAFETY" | "PROHIBITED_CONTENT" | "BLOCKLIST" | "SPII" | "RECITATION")) =
        candidate["finishReason"].as_str()
    {
        return Event::Fail(err!(AiRefused, reason));
    }
    let text: String = candidate["content"]["parts"]
        .as_array()
        .map(|parts| {
            parts
                .iter()
                .filter(|p| p["thought"] != true)
                .filter_map(|p| p["text"].as_str())
                .collect()
        })
        .unwrap_or_default();
    if text.is_empty() {
        Event::Other
    } else {
        Event::Text(text)
    }
}

/// Fin du premier événement SSE complet de `buffer` : position et longueur du séparateur
/// (ligne vide, `\n\n` ou `\r\n\r\n`).
fn event_end(buffer: &[u8]) -> Option<(usize, usize)> {
    let lf = buffer.windows(2).position(|w| w == b"\n\n").map(|i| (i, 2));
    let crlf = buffer.windows(4).position(|w| w == b"\r\n\r\n").map(|i| (i, 4));
    match (lf, crlf) {
        (Some(a), Some(b)) => Some(if a.0 <= b.0 { a } else { b }),
        (a, b) => a.or(b),
    }
}

/// Envoie `prompt` à `model` du fournisseur `provider` (à clé d'API) en flux ; `on_text`
/// reçoit chaque morceau de texte.
pub async fn complete(
    client: &reqwest::Client,
    provider: Provider,
    key: &str,
    model: &str,
    prompt: &Prompt,
    cancel: &AtomicBool,
    on_text: impl FnMut(&str),
) -> Result<AiText, Error> {
    let response = request(client, provider, key, model, prompt)
        .send()
        .await
        .map_err(|e| net_error(provider, e))?;
    let status = response.status().as_u16();
    if status != 200 {
        let body = response.text().await.unwrap_or_default();
        return Err(http_error(provider, status, &body));
    }
    let parse = match provider {
        Provider::Openai => parse_openai,
        Provider::Gemini => parse_gemini,
        Provider::Anthropic | Provider::Copilot | Provider::Local | Provider::Compatible => parse_anthropic,
    };
    read_stream(response, parse, cancel, on_text, |e| net_error(provider, e)).await
}

/// Lit un flux SSE jusqu'au bout (ou à l'annulation) : `parse` traduit chaque événement.
async fn read_stream(
    mut response: reqwest::Response,
    parse: fn(&str) -> Event,
    cancel: &AtomicBool,
    mut on_text: impl FnMut(&str),
    net_error: impl Fn(reqwest::Error) -> Error,
) -> Result<AiText, Error> {
    let mut out = AiText::default();
    // Octets reçus : un caractère accentué peut être coupé entre deux morceaux, on ne
    // décode que des événements complets.
    let mut buffer: Vec<u8> = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(&net_error)? {
        if cancel.load(Ordering::Relaxed) {
            out.cancelled = true;
            return Ok(out);
        }
        buffer.extend_from_slice(&chunk);
        while let Some((end, sep)) = event_end(&buffer) {
            let bytes: Vec<u8> = buffer.drain(..end + sep).collect();
            let block = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
            match parse(&block) {
                Event::Text(text) => {
                    out.text.push_str(&text);
                    on_text(&text);
                }
                Event::Fail(error) => return Err(error),
                Event::Other => {}
            }
        }
    }
    Ok(out)
}

/// Vérifie une clé (liste des modèles : gratuit, sans rien envoyer d'autre).
pub async fn check_key(client: &reqwest::Client, provider: Provider, key: &str) -> Result<(), Error> {
    // Point d'accès compatible : vérifié à son adresse (`local_models`), jamais ici, où sa
    // clé partirait chez Anthropic.
    if provider == Provider::Compatible {
        return Err(err!(ProviderApi, provider.label()));
    }
    let request = match provider {
        Provider::Openai => client.get(format!("{OPENAI_API}/models")).bearer_auth(key),
        Provider::Gemini => client
            .get(format!("{GEMINI_API}/models?pageSize=1"))
            .header("x-goog-api-key", key),
        Provider::Anthropic | Provider::Copilot | Provider::Local | Provider::Compatible => client
            .get(format!("{ANTHROPIC_API}/models?limit=1"))
            .header("x-api-key", key)
            .header("anthropic-version", ANTHROPIC_VERSION),
    };
    let response = request.send().await.map_err(|e| net_error(provider, e))?;
    let status = response.status().as_u16();
    if status == 200 {
        return Ok(());
    }
    let body = response.text().await.unwrap_or_default();
    Err(http_error(provider, status, &body))
}

fn net_error(provider: Provider, e: reqwest::Error) -> Error {
    if e.is_timeout() {
        err!(Timeout, provider.host())
    } else {
        err!(Network, provider.host()).detail(e)
    }
}

/* ── Modèle local ────────────────────────────────────────────────────────── */

/// Adresse de l'API d'un serveur local, sans `/` final (`http://localhost:1234/v1`).
pub fn local_endpoint(endpoint: Option<&str>) -> Result<String, Error> {
    let endpoint = endpoint.unwrap_or_default().trim().trim_end_matches('/');
    let valid = ["http://", "https://"]
        .iter()
        .any(|scheme| endpoint.len() > scheme.len() && endpoint.starts_with(scheme));
    if !valid || endpoint.contains(char::is_whitespace) {
        return Err(err!(AiServerUnreachable, endpoint).detail("adresse http(s) attendue"));
    }
    Ok(endpoint.to_string())
}

/// Client sans proxy : un serveur local (ou du réseau local) se joint directement, même
/// quand un proxy d'entreprise est configuré pour Internet. `user_agent` : `Application/version`.
pub fn local_client(user_agent: &str) -> reqwest::Client {
    reqwest::Client::builder()
        .user_agent(user_agent)
        .no_proxy()
        .connect_timeout(std::time::Duration::from_secs(5))
        .build()
        .unwrap_or_default()
}

/// Erreur réseau vers le serveur local : arrêté (connexion refusée) ou trop lent.
fn local_net_error(endpoint: &str, e: reqwest::Error) -> Error {
    if e.is_timeout() && !e.is_connect() {
        err!(Timeout, endpoint)
    } else {
        err!(AiServerUnreachable, endpoint).detail(e)
    }
}

/// Erreur HTTP du serveur local. Les serveurs ne s'accordent pas sur la forme
/// (`{error: {message}}` pour la plupart, `{error: "…"}` pour d'autres) ni sur le statut d'un
/// modèle absent (404, 400…) : on reconnaît ce dernier à son message.
fn local_http_error(endpoint: &str, model: &str, status: u16, body: &str) -> Error {
    let value = serde_json::from_str::<Value>(body).unwrap_or_default();
    let message = value["error"]["message"]
        .as_str()
        .or(value["error"].as_str())
        .or(value["message"].as_str())
        .unwrap_or(body)
        .trim()
        .to_string();
    let lower = message.to_lowercase();
    let too_long = [
        "context length",
        "context size",
        "context window",
        "n_ctx",
        "too many tokens",
    ]
    .iter()
    .any(|m| lower.contains(m));
    let missing = lower.contains("not found")
        || lower.contains("no models loaded")
        || lower.contains("not loaded")
        || lower.contains("does not exist")
        || lower.contains("try pulling");
    match status {
        // Point d'accès compatible OpenAI : clé personnelle refusée.
        401 | 403 => err!(AiKeyRejected, Provider::Compatible.label()).detail(message),
        400 | 413 if too_long => err!(AiContextExceeded, model).detail(message),
        404 | 400 if missing => err!(AiModelMissing, model).detail(message),
        429 | 503 => err!(AiBusy, Provider::Local.label()).detail(message),
        _ => err!(ProviderApi, endpoint).detail(format!("{status} {message}")),
    }
}

/// API Chat Completions en flux (`data: {choices: [{delta: {content}}]}`, fin `[DONE]`).
/// La réflexion des modèles qui en ont une (`reasoning_content`, ou `reasoning` chez Ollama)
/// est ignorée ; celle écrite en ligne (`<think>…</think>`) est retirée par l'interface.
fn parse_chat(block: &str) -> Event {
    let Some(value) = event_data(block) else {
        return Event::Other;
    };
    if value["error"].is_object() || value["error"].is_string() {
        let message = value["error"]["message"]
            .as_str()
            .or(value["error"].as_str())
            .unwrap_or_default();
        let code = if message.to_lowercase().contains("context") {
            err!(AiContextExceeded, Provider::Local.label())
        } else {
            err!(ProviderApi, Provider::Local.label())
        };
        return Event::Fail(code.detail(message));
    }
    let choice = &value["choices"][0];
    if choice["finish_reason"] == "content_filter" {
        return Event::Fail(err!(AiRefused, "content_filter"));
    }
    match choice["delta"]["content"].as_str() {
        Some(text) if !text.is_empty() => Event::Text(text.to_string()),
        _ => Event::Other,
    }
}

/// Envoie `prompt` au serveur `endpoint` (déjà validé, API « Chat Completions ») en flux ;
/// `key` : clé personnelle d'un point d'accès compatible OpenAI (aucune pour un modèle local).
pub async fn complete_local(
    client: &reqwest::Client,
    endpoint: &str,
    key: Option<&str>,
    model: &str,
    prompt: &Prompt,
    cancel: &AtomicBool,
    on_text: impl FnMut(&str),
) -> Result<AiText, Error> {
    if model.trim().is_empty() {
        return Err(err!(AiModelMissing, ""));
    }
    let response = local_request(client, endpoint, key, model, prompt)
        .send()
        .await
        .map_err(|e| local_net_error(endpoint, e))?;
    let status = response.status().as_u16();
    if status != 200 {
        let body = response.text().await.unwrap_or_default();
        return Err(local_http_error(endpoint, model, status, &body));
    }
    read_stream(response, parse_chat, cancel, on_text, |e| local_net_error(endpoint, e)).await
}

fn local_request(
    client: &reqwest::Client,
    endpoint: &str,
    key: Option<&str>,
    model: &str,
    prompt: &Prompt,
) -> reqwest::RequestBuilder {
    let builder = client.post(format!("{endpoint}/chat/completions"));
    let builder = match key {
        Some(key) => builder.bearer_auth(key),
        None => builder,
    };
    builder
        .json(&json!({
            "model": model,
            "messages": [
                { "role": "system", "content": prompt.system },
                { "role": "user", "content": prompt.user },
            ],
            // Marge pour les modèles qui réfléchissent avant de répondre.
            "max_tokens": (prompt.max_tokens * 4).min(32_768),
            "stream": true,
        }))
        // Un modèle local peut mettre plusieurs minutes à lire un long diff (et à se
        // charger en mémoire) ; l'utilisateur peut toujours arrêter la demande.
        .timeout(std::time::Duration::from_secs(1800))
}

/// Modèles proposés par le serveur (`GET /models`, triés) : sert aussi de test de
/// connexion (et de la clé, pour un point d'accès compatible OpenAI).
pub async fn local_models(client: &reqwest::Client, endpoint: &str, key: Option<&str>) -> Result<Vec<String>, Error> {
    let request = client.get(format!("{endpoint}/models"));
    let request = match key {
        Some(key) => request.bearer_auth(key),
        None => request,
    };
    let response = request
        .timeout(std::time::Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| local_net_error(endpoint, e))?;
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    if status != 200 {
        return Err(local_http_error(endpoint, "", status, &body));
    }
    let value: Value = serde_json::from_str(&body)
        .map_err(|e| err!(ProviderApi, endpoint).detail(format!("réponse illisible : {e}")))?;
    let mut models: Vec<String> = value["data"]
        .as_array()
        .map(|data| {
            data.iter()
                .filter_map(|m| m["id"].as_str())
                // Modèles de plongement (embeddings) : inutiles pour rédiger.
                .filter(|id| !id.to_lowercase().contains("embed"))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    models.sort_by_key(|m| m.to_lowercase());
    models.dedup();
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block_on<F: std::future::Future>(future: F) -> F::Output {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(future)
    }

    fn text(event: Event) -> Option<String> {
        match event {
            Event::Text(text) => Some(text),
            _ => None,
        }
    }

    fn code(event: Event) -> Option<crate::error::ErrorCode> {
        match event {
            Event::Fail(error) => Some(error.code),
            _ => None,
        }
    }

    #[test]
    fn flux_anthropic() {
        assert_eq!(
            text(parse_anthropic(
                "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"index\":0,\"delta\":{\"type\":\"text_delta\",\"text\":\"feat: \"}}\n\n"
            )),
            Some("feat: ".into())
        );
        assert!(matches!(
            parse_anthropic("data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}"),
            Event::Other
        ));
        assert_eq!(
            code(parse_anthropic("data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"refusal\",\"stop_details\":{\"category\":\"cyber\"}}}")),
            Some(crate::error::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_anthropic("event: error\ndata: {\"type\":\"error\",\"error\":{\"type\":\"overloaded_error\",\"message\":\"Overloaded\"}}")),
            Some(crate::error::ErrorCode::AiBusy)
        );
        // Pensée et événements sans texte : ignorés.
        assert!(matches!(
            parse_anthropic(
                "data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"thinking_delta\",\"thinking\":\"\"}}"
            ),
            Event::Other
        ));
        assert!(matches!(
            parse_anthropic("event: ping\ndata: {\"type\":\"ping\"}"),
            Event::Other
        ));
    }

    #[test]
    fn flux_openai() {
        assert_eq!(
            text(parse_openai("event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"item_id\":\"msg\",\"output_index\":0,\"content_index\":0,\"delta\":\"Hi\",\"sequence_number\":4}")),
            Some("Hi".into())
        );
        assert_eq!(
            code(parse_openai(
                "data: {\"type\":\"response.refusal.done\",\"refusal\":\"non\"}"
            )),
            Some(crate::error::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_openai("data: {\"type\":\"response.failed\",\"response\":{\"error\":{\"code\":\"server_error\",\"message\":\"oups\"}}}")),
            Some(crate::error::ErrorCode::AiBusy)
        );
        assert_eq!(
            code(parse_openai(
                "data: {\"type\":\"error\",\"code\":\"ERR\",\"message\":\"Something went wrong\",\"param\":null}"
            )),
            Some(crate::error::ErrorCode::ProviderApi)
        );
        assert!(matches!(
            parse_openai("data: {\"type\":\"response.created\"}"),
            Event::Other
        ));
    }

    #[test]
    fn flux_local() {
        let delta = |content: &str| format!(r#"data: {{"choices":[{{"index":0,"delta":{{"content":"{content}"}}}}]}}"#);
        assert_eq!(text(parse_chat(&delta("Bon"))).as_deref(), Some("Bon"));
        // Réflexion à part (LM Studio, Ollama) et fin du flux : rien à afficher.
        let reasoning = r#"data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}"#;
        assert!(text(parse_chat(reasoning)).is_none());
        assert!(text(parse_chat("data: [DONE]")).is_none());
        assert!(text(parse_chat(&delta(""))).is_none());
        assert_eq!(
            code(parse_chat(r#"data: {"error":"Model unloaded"}"#)),
            Some(crate::error::ErrorCode::ProviderApi)
        );
        let filtered = r#"data: {"choices":[{"delta":{},"finish_reason":"content_filter"}]}"#;
        assert_eq!(code(parse_chat(filtered)), Some(crate::error::ErrorCode::AiRefused));
    }

    #[test]
    fn serveur_local() {
        assert_eq!(
            local_endpoint(Some(" http://localhost:1234/v1/ ")).unwrap(),
            "http://localhost:1234/v1"
        );
        for bad in [
            None,
            Some(""),
            Some("localhost:1234"),
            Some("http://"),
            Some("file:///x"),
        ] {
            assert_eq!(
                local_endpoint(bad).unwrap_err().code,
                crate::error::ErrorCode::AiServerUnreachable
            );
        }
        let url = "http://localhost:11434/v1";
        // Ollama : modèle à télécharger ; LM Studio : modèle non chargé.
        let ollama = r#"{"error":{"message":"model \"qwen3\" not found, try pulling it first"}}"#;
        assert_eq!(
            local_http_error(url, "qwen3", 404, ollama).code,
            crate::error::ErrorCode::AiModelMissing
        );
        assert_eq!(
            local_http_error(url, "qwen3", 400, r#"{"error":"No models loaded."}"#).code,
            crate::error::ErrorCode::AiModelMissing
        );
        let long =
            r#"{"error":"The number of tokens to keep from the initial prompt is greater than the context length"}"#;
        assert_eq!(
            local_http_error(url, "qwen3", 400, long).code,
            crate::error::ErrorCode::AiContextExceeded
        );
        assert_eq!(
            local_http_error(url, "qwen3", 500, "boom").code,
            crate::error::ErrorCode::ProviderApi
        );
        let client = reqwest::Client::new();
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let built = local_request(&client, url, None, "qwen3", &prompt).build().unwrap();
        assert_eq!(built.url().as_str(), "http://localhost:11434/v1/chat/completions");
        assert!(built.headers().get("authorization").is_none());
        let body: Value = serde_json::from_slice(built.body().unwrap().as_bytes().unwrap()).unwrap();
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][1]["content"], "u");
        assert_eq!(body["stream"], true);
    }

    /// Point d'accès compatible OpenAI (repris de Kodama) : même API que le modèle local,
    /// avec la clé personnelle du trousseau ; une clé refusée est signalée comme telle.
    #[test]
    fn point_d_acces_compatible() {
        let provider: Provider = serde_json::from_str(r#""compatible""#).unwrap();
        assert_eq!(provider, Provider::Compatible);
        assert_eq!(provider.key_name(), Some("ai:compatible"));
        assert_eq!(provider.input_budget(), DEFAULT_BUDGET);
        let url = "https://api.mistral.ai/v1";
        for status in [401, 403] {
            let error = local_http_error(url, "", status, r#"{"message":"Unauthorized"}"#);
            assert_eq!(error.code, crate::error::ErrorCode::AiKeyRejected);
        }
        assert_eq!(
            local_http_error(url, "mistral-small", 429, "").code,
            crate::error::ErrorCode::AiBusy
        );
        let client = reqwest::Client::new();
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let built = local_request(&client, url, Some("cle-de-test"), "mistral-small", &prompt)
            .build()
            .unwrap();
        assert_eq!(built.url().as_str(), "https://api.mistral.ai/v1/chat/completions");
        assert_eq!(built.headers().get("authorization").unwrap(), "Bearer cle-de-test");
    }

    /// Bout en bout contre un faux serveur local : texte en flux (accent coupé entre deux
    /// paquets), liste des modèles, serveur arrêté.
    #[test]
    fn serveur_local_de_bout_en_bout() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let n = stream.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..n]).to_string();
                if request.starts_with("GET /v1/models") {
                    let body = r#"{"data":[{"id":"qwen3-8b"},{"id":"Gemma-3"},{"id":"nomic-embed-text"}]}"#;
                    let _ = write!(
                        stream,
                        "HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n{body}",
                        body.len()
                    );
                    continue;
                }
                let _ = stream
                    .write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\nconnection: close\r\n\r\n");
                let event = "data: {\"choices\":[{\"delta\":{\"content\":\"fix: corrigé\"}}]}\n\n";
                let (a, b) = event.as_bytes().split_at(event.find('é').unwrap() + 1);
                let _ = stream.write_all(a);
                let _ = stream.flush();
                std::thread::sleep(std::time::Duration::from_millis(20));
                let _ = stream.write_all(b);
                let _ = stream.write_all(b"data: [DONE]\n\n");
            }
        });
        let client = local_client("Bestiaire/test");
        let models = block_on(local_models(&client, &endpoint, None)).unwrap();
        assert_eq!(models, ["Gemma-3", "qwen3-8b"]);
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let mut chunks = Vec::new();
        let cancel = AtomicBool::new(false);
        let text = block_on(complete_local(
            &client,
            &endpoint,
            None,
            "qwen3-8b",
            &prompt,
            &cancel,
            |t| chunks.push(t.to_string()),
        ))
        .unwrap();
        assert_eq!(text.text, "fix: corrigé");
        assert_eq!(chunks, ["fix: corrigé"]);
        // Plus personne n'écoute : serveur injoignable.
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let gone = format!("http://{}/v1", closed.local_addr().unwrap());
        drop(closed);
        let error = block_on(local_models(&client, &gone, None)).unwrap_err();
        assert_eq!(error.code, crate::error::ErrorCode::AiServerUnreachable);
    }

    #[test]
    fn flux_gemini() {
        assert_eq!(
            text(parse_gemini("data: {\"candidates\":[{\"content\":{\"role\":\"model\",\"parts\":[{\"text\":\"réflexion\",\"thought\":true},{\"text\":\"feat: a\"}]}}]}")),
            Some("feat: a".into())
        );
        assert_eq!(
            code(parse_gemini("data: {\"promptFeedback\":{\"blockReason\":\"SAFETY\"}}")),
            Some(crate::error::ErrorCode::AiRefused)
        );
        assert_eq!(
            code(parse_gemini(
                "data: {\"candidates\":[{\"finishReason\":\"PROHIBITED_CONTENT\"}]}"
            )),
            Some(crate::error::ErrorCode::AiRefused)
        );
        assert!(matches!(
            parse_gemini("data: {\"candidates\":[{\"content\":{\"parts\":[]},\"finishReason\":\"STOP\"}]}"),
            Event::Other
        ));
    }

    #[test]
    fn erreurs_http() {
        assert_eq!(
            http_error(
                Provider::Anthropic,
                401,
                r#"{"error":{"type":"authentication_error","message":"invalid x-api-key"}}"#
            )
            .code,
            crate::error::ErrorCode::AiKeyRejected
        );
        assert_eq!(
            http_error(Provider::Anthropic, 529, "").code,
            crate::error::ErrorCode::AiBusy
        );
        assert_eq!(
            http_error(
                Provider::Gemini,
                400,
                r#"{"error":{"code":400,"message":"API key not valid.","status":"INVALID_ARGUMENT","details":[{"reason":"API_KEY_INVALID"}]}}"#
            )
            .code,
            crate::error::ErrorCode::AiKeyRejected
        );
        assert_eq!(
            http_error(Provider::Openai, 500, "").code,
            crate::error::ErrorCode::ProviderApi
        );
    }

    #[test]
    fn corps_de_requete() {
        let client = reqwest::Client::new();
        let prompt = Prompt {
            system: "s".into(),
            user: "u".into(),
            max_tokens: 100,
            effort: "low",
        };
        let body = |provider, model| -> Value {
            let req = request(&client, provider, "k", model, &prompt).build().unwrap();
            serde_json::from_slice(req.body().unwrap().as_bytes().unwrap()).unwrap()
        };
        let haiku = body(Provider::Anthropic, "claude-haiku-5-5");
        assert_eq!(haiku["output_config"]["effort"], "low");
        assert!(haiku.get("fallbacks").is_none());
        // Aucun paramètre d'échantillonnage (refusés par la version 2026-10-21).
        assert!(haiku.get("temperature").is_none());
        assert_eq!(body(Provider::Anthropic, "claude-opus-5-5")["fallbacks"], "default");
        let openai = body(Provider::Openai, "gpt-6-luna");
        assert_eq!(openai["instructions"], "s");
        assert_eq!(openai["store"], false);
        assert_eq!(openai["reasoning"]["effort"], "low");
        let gemini = body(Provider::Gemini, "gemini-3.8-flash");
        assert_eq!(gemini["systemInstruction"]["parts"][0]["text"], "s");
        assert_eq!(gemini["contents"][0]["parts"][0]["text"], "u");
        let url = request(&client, Provider::Gemini, "k", "gemini-3.8-flash", &prompt)
            .build()
            .unwrap()
            .url()
            .to_string();
        assert!(url.ends_with("/models/gemini-3.8-flash:streamGenerateContent?alt=sse"));
    }

    #[test]
    fn fin_des_evenements() {
        assert_eq!(event_end(b"data: a\n\ndata: b"), Some((7, 2)));
        assert_eq!(event_end(b"data: a\r\n\r\nx"), Some((7, 4)));
        assert_eq!(event_end(b"data: \xc3"), None);
    }
}
