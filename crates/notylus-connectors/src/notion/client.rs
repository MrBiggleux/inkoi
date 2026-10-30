//! Client de l'API Notion : en lecture seule, au débit permis (3 requêtes par seconde), avec
//! reprise sur `429` / `529` (en-tête `Retry-After`) et annulation à tout moment.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{Method, StatusCode, Url};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio::time::Instant;

use crate::{ConnectorError, Result};

pub const API: &str = "https://api.notion.com";
/// Version de l'API (en-tête `Notion-Version`) : sources de données (`/v1/data_sources`),
/// champ `in_trash`.
pub const VERSION: &str = "2026-03-11";
/// Un peu plus d'un tiers de seconde entre deux requêtes : 3 par seconde au plus.
pub const MIN_INTERVAL: Duration = Duration::from_millis(340);
const MAX_RETRIES: u32 = 5;
/// Attente maximale demandée par Notion (`Retry-After`, 60 s au plus d'après la documentation).
const MAX_WAIT: Duration = Duration::from_secs(60);
/// Taille maximale d'un fichier téléchargé.
const MAX_FILE: u64 = 1024 * 1024 * 1024;

fn failed(message: impl Into<String>) -> ConnectorError {
    ConnectorError::Failed(message.into())
}

/// Ce que l'import demande à Notion ; remplacé par un faux espace dans les tests.
#[async_trait]
pub trait NotionApi: Send + Sync {
    async fn get(&self, path: &str) -> Result<Value>;
    async fn post(&self, path: &str, body: Value) -> Result<Value>;
    /// Télécharge un fichier hébergé par Notion dans `dest` ; renvoie sa taille.
    async fn download(&self, url: &str, dest: &Path) -> Result<u64>;
}

/// Fichier hébergé par Notion (adresse signée, valable une heure) : le seul qu'on télécharge.
/// Un fichier externe garde son adresse, sans aucun accès réseau ailleurs que chez Notion.
pub fn is_notion_file(url: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    url.scheme() == "https"
        && (host.ends_with(".amazonaws.com")
            || host == "file.notion.so"
            || host.ends_with(".notion-static.com")
            || host.ends_with(".notionusercontent.com"))
}

pub struct NotionClient {
    http: reqwest::Client,
    token: String,
    base: String,
    cancel: Arc<AtomicBool>,
    /// Prochain moment où une requête peut partir (toutes les requêtes passent par lui).
    next: tokio::sync::Mutex<Instant>,
    interval: Duration,
}

impl NotionClient {
    pub fn new(http: reqwest::Client, token: String, base: &str, cancel: Arc<AtomicBool>) -> Self {
        Self {
            http,
            token,
            base: base.trim_end_matches('/').to_owned(),
            cancel,
            next: tokio::sync::Mutex::new(Instant::now()),
            interval: MIN_INTERVAL,
        }
    }

    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err(ConnectorError::Cancelled)
        } else {
            Ok(())
        }
    }

    /// Attend son tour : une requête toutes les [`MIN_INTERVAL`], quel que soit l'appelant.
    async fn turn(&self) {
        let mut next = self.next.lock().await;
        let now = Instant::now();
        if *next > now {
            tokio::time::sleep_until(*next).await;
        }
        *next = (*next).max(now) + self.interval;
    }

    /// Attente interrompue aussitôt par une annulation.
    async fn pause(&self, duration: Duration) -> Result<()> {
        let end = Instant::now() + duration.min(MAX_WAIT);
        while Instant::now() < end {
            self.check()?;
            tokio::time::sleep((end - Instant::now()).min(Duration::from_millis(200))).await;
        }
        self.check()
    }

    async fn send(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        for attempt in 0..=MAX_RETRIES {
            self.check()?;
            self.turn().await;
            self.check()?;
            let mut request = self
                .http
                .request(method.clone(), format!("{}{path}", self.base))
                .bearer_auth(&self.token)
                .header("Notion-Version", VERSION);
            if let Some(body) = &body {
                request = request.json(body);
            }
            let response = request
                .send()
                .await
                .map_err(|e| failed(format!("Notion injoignable : {e}")))?;
            let status = response.status();
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.trim().parse::<u64>().ok());
            let json: Value = response.json().await.unwrap_or(Value::Null);
            let retryable = status == StatusCode::TOO_MANY_REQUESTS
                || status.as_u16() == 529
                || status == StatusCode::BAD_GATEWAY
                || status == StatusCode::SERVICE_UNAVAILABLE
                || status == StatusCode::GATEWAY_TIMEOUT;
            if retryable && json["code"] != "public_api_request_blocked" && attempt < MAX_RETRIES {
                // Au moins le délai demandé, puis de plus en plus long.
                let wait = retry_after
                    .map(Duration::from_secs)
                    .unwrap_or(Duration::from_secs(1 << attempt));
                self.pause(wait).await?;
                continue;
            }
            if status.is_success() {
                return Ok(json);
            }
            return Err(error_of(status, &json));
        }
        Err(failed("Notion reste surchargé : réessayez plus tard"))
    }
}

fn error_of(status: StatusCode, body: &Value) -> ConnectorError {
    let message = body["message"].as_str().unwrap_or_default();
    failed(match status.as_u16() {
        401 => "jeton refusé par Notion : vérifiez-le dans Réglages › Connecteurs".to_owned(),
        403 => "accès refusé : partagez la page avec l'intégration dans Notion (menu ⋯ › Connexions)".to_owned(),
        404 => "page introuvable, ou pas encore partagée avec l'intégration".to_owned(),
        429 => "Notion limite les requêtes : réessayez dans un moment".to_owned(),
        code => format!("Notion a répondu {code} : {message}"),
    })
}

#[async_trait]
impl NotionApi for NotionClient {
    async fn get(&self, path: &str) -> Result<Value> {
        self.send(Method::GET, path, None).await
    }

    async fn post(&self, path: &str, body: Value) -> Result<Value> {
        self.send(Method::POST, path, Some(body)).await
    }

    async fn download(&self, url: &str, dest: &Path) -> Result<u64> {
        if !is_notion_file(url) {
            return Err(failed("fichier hors de Notion : non téléchargé"));
        }
        self.check()?;
        // Adresse signée : ni jeton ni en-tête Notion (le stockage les refuserait).
        let mut response = self
            .http
            .get(url)
            .send()
            .await
            .map_err(|e| failed(format!("fichier injoignable : {e}")))?;
        if !response.status().is_success() {
            return Err(failed(format!("fichier : réponse {}", response.status())));
        }
        let mut file = tokio::fs::File::create(dest).await.map_err(|e| failed(e.to_string()))?;
        let mut size = 0u64;
        while let Some(chunk) = response.chunk().await.map_err(|e| failed(e.to_string()))? {
            self.check()?;
            size += chunk.len() as u64;
            if size > MAX_FILE {
                return Err(failed("fichier trop volumineux (plus de 1 Go)"));
            }
            file.write_all(&chunk).await.map_err(|e| failed(e.to_string()))?;
        }
        file.flush().await.map_err(|e| failed(e.to_string()))?;
        Ok(size)
    }
}

#[cfg(test)]
impl NotionClient {
    pub(crate) fn with_interval(mut self, interval: Duration) -> Self {
        self.interval = interval;
        self
    }
}
