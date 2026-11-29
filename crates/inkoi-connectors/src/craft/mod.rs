//! Connecteur Craft (#326) : lit un espace Craft par l'API Craft Connect, sans passer par un
//! export (l'export de dossier n'existe que dans l'application Mac).
//!
//! - **Connexion** : l'adresse de l'API Craft Connect, créée dans Craft (« Connexions » dans la
//!   barre latérale, bouton « Ajoutez votre première connexion API » ; « Connections » et « Add
//!   Your First API Connection » en anglais, l'onglet s'appelait « Imagine » en 2025), et un jeton
//!   Bearer si la connexion en demande un. Les deux donnent accès à l'espace : ils sont
//!   rangés au trousseau (champs `secret` et `token` des réglages, `src-tauri/src/secrets.rs`) ;
//!   l'interface ne reçoit que `hasLink` et `hasToken`.
//! - **Lecture seule** : `GET /documents`, puis `GET /blocks?id=…` en Markdown
//!   (`Accept: text/markdown`, sous-pages en `<page>`, encadrés en `<callout>`). Aucune requête
//!   n'écrit dans Craft.
//! - **Débit** : 50 requêtes / 10 s par adresse IP et 100 / 60 s par espace (le plus strict : une
//!   requête toutes les [`MIN_INTERVAL`]), reprise sur `429` (en-tête `Retry-After`, sinon
//!   attente croissante). Import annulable à tout moment.
//! - **Conversion** : `inkoi_core::craft::plan_connect`, celle d'un export Craft ; les
//!   identifiants Craft donnent des identifiants de page stables. Un document déjà importé n'est
//!   pas réécrit, sauf réimport demandé (`inkoi_core::import::reimport`) : il est alors relu comme
//!   les autres, au même débit, et ses pages non modifiées dans Inkoi sont mises à jour.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::time::Instant;

use inkoi_core::craft::connect::ConnectDocument;

use crate::{invalid_input, ActionSpec, Connector, ConnectorManifest, Error, ErrorCode, Permission, Result};

/// Hôte de l'API Craft Connect.
pub const HOST: &str = "connect.craft.do";
/// Une requête toutes les 0,65 s : 92 par minute, sous les 100 par espace et par minute.
pub const MIN_INTERVAL: Duration = Duration::from_millis(650);
const MAX_RETRIES: u32 = 5;
/// Attente maximale acceptée d'un `Retry-After`.
const MAX_WAIT: Duration = Duration::from_secs(60);
/// Documents listés au plus.
const MAX_DOCUMENTS: usize = 5000;
/// Taille maximale du Markdown d'un document (16 Mo).
const MAX_MARKDOWN: usize = 16 * 1024 * 1024;

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

/// Adresse de l'API d'une connexion : HTTPS, chez Craft, sans paramètres ni fragment.
pub fn parse_link(link: &str) -> Result<String> {
    let url = Url::parse(link.trim()).map_err(|_| invalid_input("adresse de l'API Craft Connect invalide"))?;
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    if url.scheme() != "https" || !(host == HOST || host.ends_with(".craft.do")) {
        return Err(invalid_input(
            "l'adresse de l'API Craft Connect doit être une adresse https de Craft (connect.craft.do)",
        ));
    }
    if url.query().is_some() || url.fragment().is_some() || !url.username().is_empty() {
        return Err(invalid_input("adresse de l'API Craft Connect invalide"));
    }
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

/// Document de l'espace, pour la liste de l'interface.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentItem {
    /// Bloc racine du document : ce qu'on lit avec `GET /blocks`.
    pub id: String,
    pub title: String,
    /// Identifiant de la page une fois importée (le même à chaque import).
    pub page_id: Option<String>,
    pub last_modified: Option<String>,
}

/// Lit la réponse de `GET /documents`, au plus près de la documentation (`items`, `rootBlockId`,
/// `title`, état de suppression) mais sans s'y fier aveuglément : une liste nue est acceptée, un
/// document supprimé ou sans identifiant est laissé de côté.
pub fn documents_of(body: &Value) -> Vec<DocumentItem> {
    let list = body["items"]
        .as_array()
        .or_else(|| body["documents"].as_array())
        .or_else(|| body.as_array());
    let deleted = |item: &Value| {
        ["isDeleted", "deleted", "inTrash"].iter().any(|k| item[*k] == true)
            || item["deletionStatus"]
                .as_str()
                .is_some_and(|s| !s.eq_ignore_ascii_case("active") && !s.eq_ignore_ascii_case("none"))
    };
    list.into_iter()
        .flatten()
        .filter(|item| !deleted(item))
        .filter_map(|item| {
            let id = ["rootBlockId", "id", "documentId"]
                .iter()
                .find_map(|k| item[*k].as_str().filter(|s| !s.is_empty()))?;
            let title = item["title"]
                .as_str()
                .or_else(|| item["title"]["markdown"].as_str())
                .unwrap_or_default()
                .trim()
                .to_owned();
            Some(DocumentItem {
                id: id.to_owned(),
                page_id: inkoi_core::craft::connect_page_id(id),
                title,
                last_modified: item["lastModifiedAt"].as_str().map(str::to_owned),
            })
        })
        .take(MAX_DOCUMENTS)
        .collect()
}

/// Ce que l'import demande à Craft ; remplacé par un faux espace dans les tests.
#[async_trait]
pub trait CraftApi: Send + Sync {
    async fn documents(&self) -> Result<Vec<DocumentItem>>;
    /// Un document entier en Markdown.
    async fn markdown(&self, id: &str) -> Result<String>;
}

pub struct CraftClient {
    http: reqwest::Client,
    base: String,
    token: Option<String>,
    cancel: Arc<AtomicBool>,
    next: tokio::sync::Mutex<Instant>,
    interval: Duration,
}

impl CraftClient {
    pub fn new(http: reqwest::Client, base: String, token: Option<String>, cancel: Arc<AtomicBool>) -> Self {
        Self {
            http,
            base,
            token,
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

    /// Une requête toutes les [`MIN_INTERVAL`], quel que soit l'appelant.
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

    /// `GET` d'un chemin de l'API ; renvoie le type de contenu et le corps.
    async fn get(&self, path: &str, accept: &str) -> Result<(String, String)> {
        for attempt in 0..=MAX_RETRIES {
            self.check()?;
            self.turn().await;
            self.check()?;
            let mut request = self
                .http
                .get(format!("{}{path}", self.base))
                .header(reqwest::header::ACCEPT, accept);
            if let Some(token) = &self.token {
                request = request.bearer_auth(token);
            }
            let response = request
                .send()
                .await
                .map_err(|e| failed(format!("Craft injoignable : {e}")))?;
            let status = response.status();
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.trim().parse::<u64>().ok());
            let kind = response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_ascii_lowercase();
            let retryable = status == StatusCode::TOO_MANY_REQUESTS
                || status == StatusCode::BAD_GATEWAY
                || status == StatusCode::SERVICE_UNAVAILABLE
                || status == StatusCode::GATEWAY_TIMEOUT;
            if retryable && attempt < MAX_RETRIES {
                // Le délai demandé, sinon de plus en plus long.
                let wait = retry_after
                    .map(Duration::from_secs)
                    .unwrap_or(Duration::from_secs(1 << attempt));
                self.pause(wait).await?;
                continue;
            }
            let body = response
                .text()
                .await
                .map_err(|e| failed(format!("réponse de Craft illisible : {e}")))?;
            if status.is_success() {
                return Ok((kind, body));
            }
            return Err(error_of(status, &body));
        }
        Err(failed("Craft limite les requêtes : réessayez dans un moment"))
    }
}

fn error_of(status: StatusCode, body: &str) -> Error {
    let message = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v["message"].as_str().or_else(|| v["error"].as_str()).map(str::to_owned))
        .unwrap_or_default();
    failed(match status.as_u16() {
        401 | 403 => {
            "accès refusé par Craft : vérifiez l'adresse de l'API Craft Connect et le jeton dans Réglages › Connecteurs"
                .to_owned()
        }
        404 => "document ou connexion introuvable : la connexion API a peut-être été supprimée dans Craft".to_owned(),
        429 => "Craft limite les requêtes : réessayez dans un moment".to_owned(),
        code => format!("Craft a répondu {code} : {message}"),
    })
}

/// Identifiant encodé pour l'adresse (tout ce qui n'est ni lettre, ni chiffre, ni `-_.~`).
fn encode(id: &str) -> String {
    id.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Markdown d'une réponse de `GET /blocks` : texte (`text/markdown`), ou JSON qui le porte.
pub fn markdown_of(kind: &str, body: String) -> Result<String> {
    if body.len() > MAX_MARKDOWN {
        return Err(failed("document Craft trop volumineux (plus de 16 Mo)"));
    }
    if !kind.contains("json") {
        return Ok(body);
    }
    let value: Value = serde_json::from_str(&body).map_err(|_| failed("réponse de Craft illisible"))?;
    match &value {
        Value::String(text) => Ok(text.clone()),
        _ => value["markdown"]
            .as_str()
            .or_else(|| value["content"].as_str())
            .map(str::to_owned)
            .ok_or_else(|| failed("Craft n'a pas rendu le document en Markdown")),
    }
}

#[async_trait]
impl CraftApi for CraftClient {
    async fn documents(&self) -> Result<Vec<DocumentItem>> {
        let (_, body) = self.get("/documents", "application/json").await?;
        let value: Value = serde_json::from_str(&body).map_err(|_| failed("liste des documents Craft illisible"))?;
        Ok(documents_of(&value))
    }

    async fn markdown(&self, id: &str) -> Result<String> {
        let (kind, body) = self.get(&format!("/blocks?id={}", encode(id)), "text/markdown").await?;
        markdown_of(&kind, body)
    }
}

/// Document à importer, tel que choisi dans l'interface.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chosen {
    pub id: String,
    #[serde(default)]
    pub title: String,
}

/// Avancement d'un import : documents lus, documents restants, document en cours.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub pending: usize,
    pub title: String,
}

/// Lit les documents choisis, un par un au débit permis ; `progress` après chacun. Interrompu ou
/// en échec, rien n'est renvoyé (donc rien n'est écrit).
pub async fn fetch(
    api: &dyn CraftApi,
    chosen: &[Chosen],
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<Vec<ConnectDocument>> {
    let mut out = Vec::with_capacity(chosen.len());
    for (index, doc) in chosen.iter().enumerate() {
        progress(Progress {
            done: index,
            pending: chosen.len() - index,
            title: doc.title.clone(),
        });
        let markdown = api.markdown(&doc.id).await?;
        out.push(ConnectDocument {
            id: doc.id.clone(),
            title: doc.title.clone(),
            markdown,
        });
    }
    progress(Progress {
        done: chosen.len(),
        pending: 0,
        title: String::new(),
    });
    Ok(out)
}

/// Connexion : adresse de l'API et jeton éventuel.
#[derive(Debug, Clone, Default)]
struct Connection {
    link: Option<String>,
    token: Option<String>,
}

pub struct CraftConnector {
    manifest: ConnectorManifest,
    http: reqwest::Client,
    connection: RwLock<Connection>,
    /// Imports en cours : identifiant d'opération → drapeau d'annulation.
    runs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for CraftConnector {
    fn default() -> Self {
        Self::new()
    }
}

impl CraftConnector {
    pub fn new() -> Self {
        let action = |id: &str, title: &str, description: &str| ActionSpec {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            input_schema: json!({ "type": "object", "properties": {} }),
        };
        Self {
            manifest: ConnectorManifest {
                id: "craft".into(),
                name: "Craft".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Importe les documents d'un espace Craft par l'API Craft Connect (lecture seule)".into(),
                permissions: vec![Permission::Network {
                    hosts: vec![HOST.into()],
                }],
                actions: vec![
                    action(
                        "test",
                        "Tester la connexion",
                        "Vérifie l'adresse de l'API Craft Connect et compte les documents",
                    ),
                    action("documents", "Documents", "Documents de l'espace (titre, date)"),
                ],
                credentials_from: None,
            },
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_default(),
            connection: RwLock::default(),
            runs: Mutex::default(),
        }
    }

    fn connection(&self) -> Connection {
        self.connection.read().map(|c| c.clone()).unwrap_or_default()
    }

    /// Client pour une opération ; `cancel(op_id)` l'interrompt.
    pub fn client(&self, op_id: &str) -> Result<CraftClient> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut runs) = self.runs.lock() {
            runs.insert(op_id.to_owned(), flag.clone());
        }
        self.client_with(flag)
    }

    fn client_with(&self, cancel: Arc<AtomicBool>) -> Result<CraftClient> {
        let connection = self.connection();
        let link = connection.link.ok_or_else(|| {
            failed("aucune connexion Craft : collez l'adresse de l'API Craft Connect dans Réglages › Connecteurs")
        })?;
        Ok(CraftClient::new(self.http.clone(), link, connection.token, cancel))
    }

    pub fn cancel(&self, op_id: &str) {
        if let Some(flag) = self.runs.lock().ok().and_then(|r| r.get(op_id).cloned()) {
            flag.store(true, Ordering::Relaxed);
        }
    }

    /// Oublie une opération terminée.
    pub fn finish(&self, op_id: &str) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(op_id);
        }
    }
}

#[async_trait]
impl Connector for CraftConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        let c = self.connection();
        Some(json!({ "hasLink": c.link.is_some(), "hasToken": c.token.is_some() }))
    }

    /// `{ secret, token }` : adresse de l'API et jeton (vides : gardés) ; `{ token: null }` retire
    /// le jeton ; `{ forget: true }` oublie la connexion. Renvoie les valeurs à ranger au trousseau.
    fn configure(&self, input: Value) -> Result<Value> {
        let mut connection = self
            .connection
            .write()
            .map_err(|_| failed("réglages Craft indisponibles"))?;
        if input["forget"] == true {
            *connection = Connection::default();
        } else {
            if let Some(link) = input["secret"].as_str().map(str::trim).filter(|l| !l.is_empty()) {
                connection.link = Some(parse_link(link)?);
            }
            match &input["token"] {
                Value::String(token) if !token.trim().is_empty() => {
                    let token = token.trim();
                    if token.chars().any(char::is_whitespace) {
                        return Err(invalid_input("jeton Craft invalide"));
                    }
                    connection.token = Some(token.to_owned());
                }
                Value::Null if input.get("token").is_some() => connection.token = None,
                _ => {}
            }
        }
        Ok(json!({
            "secret": connection.link.clone().unwrap_or_default(),
            "token": connection.token.clone().unwrap_or_default(),
        }))
    }

    async fn invoke(&self, action: &str, _input: Value) -> Result<Value> {
        match action {
            "test" => {
                let documents = self.client_with(Arc::default())?.documents().await?;
                Ok(json!({ "documents": documents.len() }))
            }
            "documents" => {
                let documents = self.client_with(Arc::default())?.documents().await?;
                Ok(json!({ "items": documents }))
            }
            other => Err(Error::new(ErrorCode::UnknownAction).subject(other)),
        }
    }
}

#[cfg(test)]
mod tests;
