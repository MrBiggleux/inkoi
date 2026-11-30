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
//! - **Images** (ADR 0020 §2) : le Markdown cite ses images par leur adresse. Celles que Craft
//!   héberge (`https`, hôte de `craft.do`) sont téléchargées et enregistrées en pièces jointes,
//!   une à la fois, chacune bornée en durée ([`IMAGE_TIMEOUT`]) et en taille ([`MAX_IMAGE`]),
//!   sans jeton. Une image d'un autre hôte garde son adresse : le connecteur n'a pas la
//!   permission d'y aller. Une image qu'il n'a pas pu lire garde la sienne aussi, et le rapport
//!   la nomme.
//! - **Débit** : 50 requêtes / 10 s par adresse IP et 100 / 60 s par espace (le plus strict : une
//!   requête toutes les [`MIN_INTERVAL`]), reprise sur `429` (en-tête `Retry-After`, sinon
//!   attente croissante). Import annulable à tout moment.
//! - **Conversion** : `inkoi_core::craft::plan_connect`, celle d'un export Craft ; les
//!   identifiants Craft donnent des identifiants de page stables. Un document déjà importé n'est
//!   pas réécrit, sauf réimport demandé (`inkoi_core::import::reimport`) : il est alors relu comme
//!   les autres, au même débit, et ses pages non modifiées dans Inkoi sont mises à jour.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::time::Instant;

use inkoi_core::craft::connect::ConnectDocument;
use inkoi_core::import::images::{store_image, RemoteImages};
use inkoi_core::notion::export::mime;
use inkoi_core::notion::markdown::file_name;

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
/// Hôtes des images de Craft : le domaine de Craft, et lui seul.
pub const IMAGE_HOSTS: &str = "*.craft.do";
/// Image téléchargée au plus : ce que le cœur sait préparer en mémoire.
pub const MAX_IMAGE: u64 = 32 * 1024 * 1024;
/// Durée accordée au téléchargement d'une image.
pub const IMAGE_TIMEOUT: Duration = Duration::from_secs(30);
/// Images téléchargées au plus par import ; les suivantes gardent leur adresse, nommées au rapport.
const MAX_IMAGES: usize = 5000;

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

/// Image que le connecteur a le droit de télécharger : en `https`, hébergée par Craft.
pub fn is_craft_image(url: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    url.scheme() == "https" && (host == "craft.do" || host.ends_with(".craft.do"))
}

/// Adresses des images d'un Markdown, dans l'ordre et sans doublon, lues par le cœur. L'import
/// ne s'en sert pas pour savoir quoi télécharger : il part des pages converties
/// (`Plan::remote_images`), seules à dire ce que les pages citeront vraiment.
pub fn image_urls(markdown: &str) -> Vec<String> {
    inkoi_core::notion::markdown::image_urls(markdown)
}

/// Ce que l'import demande à Craft ; remplacé par un faux espace dans les tests.
#[async_trait]
pub trait CraftApi: Send + Sync {
    async fn documents(&self) -> Result<Vec<DocumentItem>>;
    /// Un document entier en Markdown.
    async fn markdown(&self, id: &str) -> Result<String>;
    /// Une image hébergée par Craft : ses octets et son type. `None` : refusée (hors de Craft,
    /// trop lourde, pas une image) ou injoignable.
    async fn image(&self, url: &str) -> Result<Option<(Vec<u8>, String)>>;
}

pub struct CraftClient {
    http: reqwest::Client,
    base: String,
    token: Option<String>,
    cancel: Arc<AtomicBool>,
    next: tokio::sync::Mutex<Instant>,
    interval: Duration,
    /// Client des images : sans jeton, et qui ne suit une redirection que vers un hôte permis.
    /// `None` s'il n'a pas pu être construit : aucune image n'est alors téléchargée.
    images: Option<reqwest::Client>,
    /// Règle d'hôte des images ([`is_craft_image`] ; les tests en donnent une pour un serveur local).
    image_rule: fn(&str) -> bool,
    image_timeout: Duration,
}

/// Redirections suivies au plus pour une image.
const MAX_IMAGE_REDIRECTS: usize = 5;

/// Client des images. La règle d'hôte s'applique **à chaque saut, avant qu'il soit suivi** : la
/// vérifier à l'arrivée seulement laisserait partir une requête vers n'importe quel hôte, réseau
/// local compris, sur une simple redirection.
fn image_client(rule: fn(&str) -> bool) -> Option<reqwest::Client> {
    let policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() > MAX_IMAGE_REDIRECTS {
            attempt.error("trop de redirections")
        } else if rule(attempt.url().as_str()) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    reqwest::Client::builder()
        .redirect(policy)
        .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
        .build()
        .ok()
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
            images: image_client(is_craft_image),
            image_rule: is_craft_image,
            image_timeout: IMAGE_TIMEOUT,
        }
    }

    /// Autre règle d'hôte pour les images (tests : serveur local).
    #[cfg(test)]
    fn with_image_rule(mut self, rule: fn(&str) -> bool, timeout: Duration) -> Self {
        self.images = image_client(rule);
        self.image_rule = rule;
        self.image_timeout = timeout;
        self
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

impl CraftClient {
    /// Télécharge une image de Craft, dans les limites du connecteur : `https` et hôte de Craft,
    /// au départ comme à chaque redirection (vérifiée avant d'être suivie), sans jeton, durée et
    /// taille bornées.
    async fn download_image(&self, url: &str) -> Result<Option<(Vec<u8>, String)>> {
        let Some(images) = self.images.as_ref().filter(|_| (self.image_rule)(url)) else {
            return Ok(None);
        };
        self.check()?;
        let Ok(mut response) = images.get(url).timeout(self.image_timeout).send().await else {
            return Ok(None);
        };
        let declared = response.content_length().unwrap_or(0);
        // Redirection refusée : la réponse est le saut lui-même (3xx), pas une image.
        let arrived = response.status().is_success() && (self.image_rule)(response.url().as_str());
        if !arrived || declared > MAX_IMAGE {
            return Ok(None);
        }
        let kind = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(';').next())
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let mut data = Vec::new();
        loop {
            self.check()?;
            match response.chunk().await {
                Ok(Some(chunk)) => {
                    if (data.len() + chunk.len()) as u64 > MAX_IMAGE {
                        return Ok(None);
                    }
                    data.extend_from_slice(&chunk);
                }
                Ok(None) => break,
                Err(_) => return Ok(None),
            }
        }
        Ok(Some((data, kind)))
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

    async fn image(&self, url: &str) -> Result<Option<(Vec<u8>, String)>> {
        self.download_image(url).await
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

/// Ce qu'un import a lu de Craft : les documents, et leurs images déjà enregistrées.
#[derive(Debug, Default)]
pub struct Fetched {
    pub documents: Vec<ConnectDocument>,
    pub images: RemoteImages,
    /// Fichiers créés dans le dossier des pièces jointes : à retirer si l'import n'aboutit pas, ou
    /// si aucune page écrite ne les cite.
    pub written: Vec<PathBuf>,
}

/// Type d'une image téléchargée : celui que le serveur annonce, sinon celui de son extension.
fn image_kind(declared: &str, name: &str) -> Option<String> {
    if declared.starts_with("image/") {
        return Some(declared.to_owned());
    }
    Some(mime(name).to_owned()).filter(|kind| kind.starts_with("image/"))
}

/// Télécharge et enregistre celles de ces images que Craft héberge, `limit` tentatives au plus.
/// Chaque adresse de Craft finit enregistrée ou notée en échec : aucune ne reste sans suite.
async fn fetch_images(
    api: &dyn CraftApi,
    urls: &[String],
    dir: &Path,
    limit: usize,
    fetched: &mut Fetched,
) -> Result<()> {
    for url in urls {
        let url = url.clone();
        let seen = fetched.images.stored.contains_key(&url) || fetched.images.failed.contains(&url);
        if seen || !is_craft_image(&url) {
            continue;
        }
        // Toutes les tentatives comptent, réussies ou non : pas de requête sans borne.
        if fetched.images.stored.len() + fetched.images.failed.len() >= limit {
            fetched.images.failed.insert(url);
            continue;
        }
        let name = file_name(url.split(['?', '#']).next().unwrap_or(&url));
        let image = api.image(&url).await?.and_then(|(data, declared)| {
            let kind = image_kind(&declared, &name)?;
            store_image(dir, &data, &kind, &name).ok()
        });
        match image {
            Some((image, created)) => {
                fetched.written.extend(created);
                if image.metadata_kept {
                    fetched.images.unclean.insert(url.clone());
                }
                fetched.images.stored.insert(url, (image.id, image.ratio));
            }
            None => {
                fetched.images.failed.insert(url);
            }
        }
    }
    Ok(())
}

/// Lit les documents choisis, un par un au débit permis, et enregistre leurs images dans `dir`
/// (dossier des pièces jointes) ; `progress` après chaque document. Interrompu ou en échec, rien
/// n'est renvoyé (donc rien n'est écrit) et les images déjà enregistrées sont retirées.
///
/// `wanted` : les adresses d'image à télécharger, une fois tous les documents lus. L'appelant les
/// tire des pages qui seront écrites, telles que le convertisseur les produit
/// (`Plan::remote_images`) : une lecture à part du Markdown en oubliait (image d'une sous-page,
/// d'un encadré), et un saut par document oubliait celles d'une sous-page nouvelle d'un document
/// déjà importé.
pub async fn fetch(
    api: &dyn CraftApi,
    chosen: &[Chosen],
    dir: &Path,
    wanted: &(dyn Fn(&[ConnectDocument]) -> Vec<String> + Sync),
    progress: &(dyn Fn(Progress) + Sync),
) -> Result<Fetched> {
    let mut fetched = Fetched::default();
    let read = async {
        for (index, doc) in chosen.iter().enumerate() {
            progress(Progress {
                done: index,
                pending: chosen.len() - index,
                title: doc.title.clone(),
            });
            let markdown = api.markdown(&doc.id).await?;
            fetched.documents.push(ConnectDocument {
                id: doc.id.clone(),
                title: doc.title.clone(),
                markdown,
            });
        }
        let urls = wanted(&fetched.documents);
        fetch_images(api, &urls, dir, MAX_IMAGES, &mut fetched).await
    }
    .await;
    if let Err(error) = read {
        remove_written(&fetched.written);
        return Err(error);
    }
    progress(Progress {
        done: chosen.len(),
        pending: 0,
        title: String::new(),
    });
    Ok(fetched)
}

/// Retire des fichiers que cet import a créés et qu'aucune page ne citera.
pub fn remove_written(written: &[PathBuf]) {
    for path in written {
        let _ = std::fs::remove_file(path);
    }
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
                // L'API, et les images des documents, que Craft héberge sur son domaine.
                permissions: vec![Permission::Network {
                    hosts: vec![HOST.into(), IMAGE_HOSTS.into()],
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
