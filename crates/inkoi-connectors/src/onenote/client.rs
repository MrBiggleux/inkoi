//! Client de Microsoft Graph pour OneNote : lecture seule, débit espacé, reprise sur `429` /
//! `503` (en-tête `Retry-After`), jeton renouvelé sur `401`, annulation à tout moment.
//!
//! Le jeton d'accès ne part que vers l'hôte de Graph : une adresse de ressource venue d'une page
//! et pointant ailleurs n'est jamais téléchargée.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{StatusCode, Url};
use serde_json::Value;
use tokio::io::AsyncWriteExt;
use tokio::time::Instant;

use crate::{Error, ErrorCode, Result};

/// Entre deux requêtes : OneNote limite les appels par minute et par utilisateur.
pub const MIN_INTERVAL: Duration = Duration::from_millis(250);
const MAX_RETRIES: u32 = 5;
const MAX_WAIT: Duration = Duration::from_secs(120);
/// Taille maximale d'une ressource téléchargée.
const MAX_FILE: u64 = 1024 * 1024 * 1024;
/// Pages d'une liste suivies au plus (`@odata.nextLink`).
const MAX_PAGES: usize = 200;

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

/// Jeton d'accès valable ; `renew` après un `401` (jeton révoqué entre-temps).
#[async_trait]
pub trait TokenSource: Send + Sync {
    async fn token(&self, renew: bool) -> Result<String>;
}

/// Ce que l'import demande à Graph ; remplacé par un faux service dans les tests.
#[async_trait]
pub trait GraphApi: Send + Sync {
    /// Liste complète (toutes les pages `@odata.nextLink`) d'un chemin relatif à la racine.
    async fn list(&self, path: &str) -> Result<Vec<Value>>;
    /// Contenu d'une page : type de contenu et corps (HTML, ou `multipart/related` avec l'encre).
    async fn content(&self, page_id: &str) -> Result<(String, String)>;
    /// Télécharge une ressource de Graph dans `dest` ; renvoie sa taille.
    async fn download(&self, url: &str, dest: &Path) -> Result<u64>;
}

pub struct GraphClient {
    http: reqwest::Client,
    tokens: Arc<dyn TokenSource>,
    root: String,
    cancel: Arc<AtomicBool>,
    next: tokio::sync::Mutex<Instant>,
    interval: Duration,
}

impl GraphClient {
    pub fn new(http: reqwest::Client, tokens: Arc<dyn TokenSource>, root: &str, cancel: Arc<AtomicBool>) -> Self {
        Self {
            http,
            tokens,
            root: root.trim_end_matches('/').to_owned(),
            cancel,
            next: tokio::sync::Mutex::new(Instant::now()),
            interval: MIN_INTERVAL,
        }
    }

    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err(Error::new(ErrorCode::Cancelled))
        } else {
            Ok(())
        }
    }

    async fn turn(&self) {
        let mut next = self.next.lock().await;
        let now = Instant::now();
        if *next > now {
            tokio::time::sleep_until(*next).await;
        }
        *next = (*next).max(now) + self.interval;
    }

    async fn pause(&self, duration: Duration) -> Result<()> {
        let end = Instant::now() + duration.min(MAX_WAIT);
        while Instant::now() < end {
            self.check()?;
            tokio::time::sleep((end - Instant::now()).min(Duration::from_millis(200))).await;
        }
        self.check()
    }

    /// Adresse de Graph seulement (même schéma et même hôte que la racine).
    fn graph_url(&self, url: &str) -> Result<Url> {
        let root = Url::parse(&self.root).map_err(|e| failed(e.to_string()))?;
        let url = Url::parse(url).map_err(|_| failed("adresse de Graph invalide"))?;
        if url.scheme() != root.scheme() || url.host_str() != root.host_str() || url.port() != root.port() {
            return Err(failed("adresse hors de Microsoft Graph : non suivie"));
        }
        Ok(url)
    }

    /// GET authentifié, avec reprises ; renvoie la réponse réussie.
    async fn get(&self, url: Url) -> Result<reqwest::Response> {
        let mut renewed = false;
        let mut attempt = 0;
        loop {
            self.check()?;
            self.turn().await;
            self.check()?;
            let token = self.tokens.token(false).await?;
            let response = self
                .http
                .get(url.clone())
                .bearer_auth(&token)
                .send()
                .await
                .map_err(|e| failed(format!("Microsoft Graph injoignable : {e}")))?;
            let status = response.status();
            if status == StatusCode::UNAUTHORIZED && !renewed {
                renewed = true;
                self.tokens.token(true).await?;
                continue;
            }
            let retryable = matches!(
                status,
                StatusCode::TOO_MANY_REQUESTS
                    | StatusCode::SERVICE_UNAVAILABLE
                    | StatusCode::BAD_GATEWAY
                    | StatusCode::GATEWAY_TIMEOUT
            );
            if retryable && attempt < MAX_RETRIES {
                let wait = response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.trim().parse::<u64>().ok())
                    .map(Duration::from_secs)
                    .unwrap_or(Duration::from_secs(1 << attempt));
                attempt += 1;
                self.pause(wait).await?;
                continue;
            }
            if status.is_success() {
                return Ok(response);
            }
            let body: Value = response.json().await.unwrap_or(Value::Null);
            return Err(error_of(status, &body));
        }
    }
}

fn error_of(status: StatusCode, body: &Value) -> Error {
    let message = body["error"]["message"].as_str().unwrap_or_default();
    failed(match status.as_u16() {
        401 => "Microsoft refuse le jeton : reconnectez votre compte dans Réglages › Connecteurs".to_owned(),
        403 => "accès refusé à OneNote : vérifiez l'autorisation « Notes.Read » de l'application".to_owned(),
        404 => "carnet, section ou page introuvable (supprimé entre-temps ?)".to_owned(),
        429 => "Microsoft limite les requêtes : réessayez dans un moment".to_owned(),
        code => format!("Microsoft Graph a répondu {code} : {message}"),
    })
}

#[async_trait]
impl GraphApi for GraphClient {
    async fn list(&self, path: &str) -> Result<Vec<Value>> {
        let mut items = Vec::new();
        let mut url = self.graph_url(&format!("{}{path}", self.root))?;
        for _ in 0..MAX_PAGES {
            let body: Value = self
                .get(url)
                .await?
                .json()
                .await
                .map_err(|e| failed(format!("réponse de Graph illisible : {e}")))?;
            items.extend(body["value"].as_array().into_iter().flatten().cloned());
            match body["@odata.nextLink"].as_str() {
                Some(next) => url = self.graph_url(next)?,
                None => break,
            }
        }
        Ok(items)
    }

    async fn content(&self, page_id: &str) -> Result<(String, String)> {
        let mut url = self.graph_url(&format!("{}/me/onenote/pages", self.root))?;
        url.path_segments_mut()
            .map_err(|_| failed("adresse de Graph invalide"))?
            .extend([page_id, "content"]);
        url.query_pairs_mut().append_pair("includeInkML", "true");
        let response = self.get(url).await?;
        let kind = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("text/html")
            .to_owned();
        let body = response
            .text()
            .await
            .map_err(|e| failed(format!("page illisible : {e}")))?;
        Ok((kind, body))
    }

    async fn download(&self, url: &str, dest: &Path) -> Result<u64> {
        let url = self.graph_url(url)?;
        let mut response = self.get(url).await?;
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

/// Parties d'une réponse `multipart/related` (contenu de page avec l'encre) : type et corps.
pub fn multipart(content_type: &str, body: &str) -> Vec<(String, String)> {
    let Some(boundary) = content_type.split(';').find_map(|p| {
        let (name, value) = p.split_once('=')?;
        (name.trim().eq_ignore_ascii_case("boundary")).then(|| value.trim().trim_matches('"').to_owned())
    }) else {
        return vec![(content_type.to_owned(), body.to_owned())];
    };
    let delimiter = format!("--{boundary}");
    body.split(&delimiter)
        .filter_map(|part| {
            let part = part.trim_start_matches(['\r', '\n']);
            if part.starts_with("--") || part.trim().is_empty() {
                return None;
            }
            let (headers, content) = part.split_once("\r\n\r\n").or_else(|| part.split_once("\n\n"))?;
            let kind = headers
                .lines()
                .find_map(|line| {
                    let (name, value) = line.split_once(':')?;
                    (name.trim().eq_ignore_ascii_case("content-type")).then(|| value.trim().to_owned())
                })
                .unwrap_or_default();
            Some((kind, content.trim_end_matches(['\r', '\n']).to_owned()))
        })
        .collect()
}

#[cfg(test)]
impl GraphClient {
    pub(crate) fn with_interval(mut self, interval: Duration) -> Self {
        self.interval = interval;
        self
    }
}
