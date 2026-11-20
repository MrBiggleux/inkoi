//! Connecteur OneNote (#299) : importe des sections de carnets OneNote par Microsoft Graph.
//!
//! Lecture seule (portée `Notes.Read`) : aucune requête n'écrit dans OneNote. Connexion OAuth de
//! bureau (navigateur du système, retour sur `127.0.0.1`, PKCE) avec l'identifiant d'une
//! application inscrite par l'utilisateur dans Microsoft Entra (client public, sans secret,
//! docs/ONENOTE.md). Le jeton d'actualisation est rangé au trousseau (champ `token` des
//! réglages, `src-tauri/src/secrets.rs`) ; l'interface ne reçoit que `hasToken`.

mod client;
pub mod fetch;
pub mod oauth;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::Notify;

pub use client::{multipart, GraphApi, GraphClient, TokenSource, MIN_INTERVAL};
pub use fetch::{fetch, page_id, Fetched, ImportRequest, Node, NodeKind, Progress};
pub use oauth::{Endpoints, SCOPE};

use crate::{
    invalid_input, ActionSpec, Connector, ConnectorManifest, ConnectorUpdates, Error, ErrorCode, Host, Permission,
    Result,
};

/// Temps laissé pour se connecter dans le navigateur.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(300);

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

/// Compte Microsoft connecté : seul le jeton d'actualisation est gardé (au trousseau).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub token: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OneNoteConfig {
    /// Identifiant d'application (client) Microsoft Entra, client public.
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub account: Option<Account>,
}

impl OneNoteConfig {
    pub fn connected(&self) -> bool {
        self.account.as_ref().is_some_and(|a| !a.token.is_empty())
    }

    /// Version pour l'interface : aucun jeton, seulement des booléens.
    pub fn redacted(&self) -> Value {
        json!({
            "clientId": self.client_id,
            "account": self.account.as_ref().map(|a| json!({
                "name": a.name,
                "token": "",
                "hasToken": !a.token.is_empty(),
            })),
            "connected": self.connected(),
        })
    }
}

/// Identifiant d'application : un GUID.
fn valid_client_id(id: &str) -> bool {
    id.len() == 36
        && id.chars().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => c == '-',
            _ => c.is_ascii_hexdigit(),
        })
}

struct AccessToken {
    token: String,
    expires: Instant,
}

/// État partagé avec les clients d'import (jeton renouvelé pendant un long import).
struct Inner {
    http: reqwest::Client,
    endpoints: Endpoints,
    config: RwLock<OneNoteConfig>,
    access: tokio::sync::Mutex<Option<AccessToken>>,
    host: RwLock<Option<Arc<dyn Host>>>,
    connecting: Mutex<Option<Arc<Notify>>>,
    /// Réglages changés hors de `configure` (jeton d'actualisation renouvelé) : à enregistrer.
    dirty: AtomicBool,
}

impl Inner {
    fn config(&self) -> OneNoteConfig {
        self.config.read().map(|c| c.clone()).unwrap_or_default()
    }

    fn update(&self, change: impl FnOnce(&mut OneNoteConfig)) {
        if let Ok(mut config) = self.config.write() {
            change(&mut config);
            self.dirty.store(true, Ordering::Relaxed);
        }
    }

    fn remember(&self, tokens: &oauth::Tokens) -> AccessToken {
        AccessToken {
            token: tokens.access_token.clone(),
            // Une minute de marge avant l'expiration annoncée (une heure en général).
            expires: Instant::now() + Duration::from_secs(tokens.expires_in.unwrap_or(3600).saturating_sub(60)),
        }
    }
}

#[async_trait]
impl TokenSource for Inner {
    async fn token(&self, renew: bool) -> Result<String> {
        let mut access = self.access.lock().await;
        if let Some(current) = access.as_ref().filter(|a| !renew && a.expires > Instant::now()) {
            return Ok(current.token.clone());
        }
        let config = self.config();
        let refresh_token = config
            .account
            .as_ref()
            .map(|a| a.token.clone())
            .filter(|t| !t.is_empty())
            .ok_or_else(|| failed("OneNote n'est pas connecté : connectez votre compte dans Réglages › Connecteurs"))?;
        match oauth::refresh(&self.http, &self.endpoints, &config.client_id, &refresh_token).await {
            Ok(tokens) => {
                // Microsoft remplace le jeton d'actualisation : le nouveau est gardé.
                if let Some(next) = tokens.refresh_token.clone().filter(|t| *t != refresh_token) {
                    self.update(|c| {
                        if let Some(account) = c.account.as_mut() {
                            account.token = next;
                        }
                    });
                }
                let remembered = self.remember(&tokens);
                let token = remembered.token.clone();
                *access = Some(remembered);
                Ok(token)
            }
            Err(oauth::RefreshError::Revoked) => {
                self.update(|c| c.account = None);
                Err(failed(
                    "l'accès à OneNote a été retiré ou a expiré : reconnectez votre compte",
                ))
            }
            Err(oauth::RefreshError::Other(e)) => Err(e),
        }
    }
}

pub struct OneNoteConnector {
    manifest: ConnectorManifest,
    inner: Arc<Inner>,
    /// Imports en cours : identifiant d'opération → drapeau d'annulation.
    runs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl Default for OneNoteConnector {
    fn default() -> Self {
        Self::new()
    }
}

impl OneNoteConnector {
    pub fn new() -> Self {
        Self::with_endpoints(Endpoints::default())
    }

    pub fn with_endpoints(endpoints: Endpoints) -> Self {
        let action = |id: &str, title: &str, description: &str| ActionSpec {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            input_schema: json!({ "type": "object", "properties": {} }),
        };
        Self {
            manifest: ConnectorManifest {
                id: "onenote".into(),
                name: "OneNote".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Importe des sections de vos carnets OneNote par Microsoft Graph (lecture seule)".into(),
                permissions: vec![Permission::Network {
                    hosts: vec!["login.microsoftonline.com".into(), "graph.microsoft.com".into()],
                }],
                actions: vec![
                    action(
                        "connect",
                        "Se connecter",
                        "Connexion au compte Microsoft dans le navigateur",
                    ),
                    action(
                        "cancel_connect",
                        "Annuler la connexion",
                        "Abandonne la connexion en cours",
                    ),
                    action(
                        "disconnect",
                        "Se déconnecter",
                        "Oublie le compte (jeton retiré du trousseau)",
                    ),
                    action("tree", "Carnets", "Carnets, groupes de sections et sections du compte"),
                ],
                credentials_from: None,
            },
            inner: Arc::new(Inner {
                http: reqwest::Client::builder()
                    .timeout(Duration::from_secs(120))
                    .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
                    .build()
                    .unwrap_or_default(),
                endpoints,
                config: RwLock::default(),
                access: tokio::sync::Mutex::new(None),
                host: RwLock::new(None),
                connecting: Mutex::new(None),
                dirty: AtomicBool::new(false),
            }),
            runs: Mutex::default(),
        }
    }

    fn graph(&self, cancel: Arc<AtomicBool>) -> Result<GraphClient> {
        if !self.inner.config().connected() {
            return Err(failed(
                "OneNote n'est pas connecté : connectez votre compte dans Réglages › Connecteurs",
            ));
        }
        Ok(GraphClient::new(
            self.inner.http.clone(),
            self.inner.clone(),
            &self.inner.endpoints.graph,
            cancel,
        ))
    }

    /// Client pour un import ; `cancel(op_id)` l'interrompt.
    pub fn client(&self, op_id: &str) -> Result<GraphClient> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut runs) = self.runs.lock() {
            runs.insert(op_id.to_owned(), flag.clone());
        }
        self.graph(flag)
    }

    pub fn cancel(&self, op_id: &str) {
        if let Some(flag) = self.runs.lock().ok().and_then(|r| r.get(op_id).cloned()) {
            flag.store(true, Ordering::Relaxed);
        }
    }

    pub fn finish(&self, op_id: &str) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(op_id);
        }
    }

    /// Réglages enregistrés, relus au lancement (jeton remis depuis le trousseau) : le compte
    /// est repris tel quel, ce que `configure` refuse à l'interface.
    pub fn restore(&self, saved: Value) {
        if let (Ok(saved), Ok(mut current)) = (
            serde_json::from_value::<OneNoteConfig>(saved),
            self.inner.config.write(),
        ) {
            if saved.client_id.is_empty() || valid_client_id(&saved.client_id) {
                *current = saved;
            }
        }
    }

    /// Connexion OAuth : page de connexion de Microsoft dans le navigateur, retour local.
    async fn connect(&self) -> Result<Value> {
        let config = self.inner.config();
        if config.client_id.is_empty() {
            return Err(failed(
                "indiquez d'abord l'identifiant d'application (client) inscrit dans Microsoft Entra",
            ));
        }
        let host = self
            .inner
            .host
            .read()
            .ok()
            .and_then(|h| h.clone())
            .ok_or_else(|| failed("navigateur du système indisponible"))?;
        let loopback = crate::oauth::Loopback::bind(oauth::MICROSOFT).await?;
        let redirect = loopback.redirect_uri()?;
        let pkce = crate::oauth::Pkce::new();
        let url = oauth::authorization_url(
            &self.inner.endpoints,
            &config.client_id,
            &redirect,
            &pkce,
            &loopback.state,
        );
        let cancel = Arc::new(Notify::new());
        if let Ok(mut connecting) = self.inner.connecting.lock() {
            if let Some(previous) = connecting.replace(cancel.clone()) {
                previous.notify_one();
            }
        }
        host.open_url(&url)
            .map_err(|e| failed(format!("ouverture du navigateur impossible : {e}")))?;
        let code = tokio::select! {
            code = loopback.code(CONNECT_TIMEOUT) => code,
            _ = cancel.notified() => Err(failed("connexion annulée")),
        };
        if let Ok(mut connecting) = self.inner.connecting.lock() {
            if connecting.as_ref().is_some_and(|c| Arc::ptr_eq(c, &cancel)) {
                *connecting = None;
            }
        }
        let tokens = oauth::exchange_code(
            &self.inner.http,
            &self.inner.endpoints,
            &config.client_id,
            &code?,
            &pkce.verifier,
            &redirect,
        )
        .await?;
        let refresh_token = tokens
            .refresh_token
            .clone()
            .ok_or_else(|| failed("Microsoft n'a pas fourni de jeton d'actualisation : recommencez la connexion"))?;
        let access = self.inner.remember(&tokens);
        let name = self.account_name(&access.token).await;
        *self.inner.access.lock().await = Some(access);
        self.inner.update(|c| {
            c.account = Some(Account {
                name,
                token: refresh_token,
            })
        });
        Ok(self.inner.config().redacted())
    }

    /// Nom du compte (`/me`), pour l'afficher ; facultatif.
    async fn account_name(&self, token: &str) -> Option<String> {
        let me: Value = self
            .inner
            .http
            .get(format!(
                "{}/me?$select=displayName,userPrincipalName",
                self.inner.endpoints.graph
            ))
            .bearer_auth(token)
            .send()
            .await
            .ok()?
            .json()
            .await
            .ok()?;
        me["userPrincipalName"]
            .as_str()
            .or(me["displayName"].as_str())
            .map(str::to_owned)
    }

    fn cancel_connect(&self) {
        if let Some(cancel) = self.inner.connecting.lock().ok().and_then(|mut c| c.take()) {
            cancel.notify_one();
        }
    }

    /// Oublie le compte (Microsoft n'a pas de révocation pour un client public : l'accès se
    /// retire aussi depuis le compte Microsoft, « Applications et services »).
    async fn disconnect(&self) -> Value {
        *self.inner.access.lock().await = None;
        self.inner.update(|c| c.account = None);
        self.inner.config().redacted()
    }

    /// Carnets, groupes de sections et sections, à plat avec leur parent.
    async fn tree(&self) -> Result<Value> {
        let graph = self.graph(Arc::default())?;
        let nodes = tree(&graph).await?;
        Ok(json!({ "nodes": nodes }))
    }
}

/// Arbre des carnets, en trois listes (les `$expand` imbriqués de Graph sont limités).
pub async fn tree(api: &dyn GraphApi) -> Result<Vec<Node>> {
    let parent_of = |item: &Value| {
        item["parentSectionGroup"]["id"]
            .as_str()
            .or(item["parentNotebook"]["id"].as_str())
            .map(str::to_owned)
    };
    let node = |item: &Value, kind: NodeKind, parent: Option<String>| -> Option<Node> {
        Some(Node {
            id: item["id"].as_str()?.to_owned(),
            kind,
            title: item["displayName"].as_str().unwrap_or_default().to_owned(),
            parent_id: parent,
        })
    };
    let expand = "$select=id,displayName&$expand=parentNotebook($select=id),parentSectionGroup($select=id)";
    let mut nodes: Vec<Node> = api
        .list("/me/onenote/notebooks?$select=id,displayName&$orderby=displayName")
        .await?
        .iter()
        .filter_map(|n| node(n, NodeKind::Notebook, None))
        .collect();
    for item in api.list(&format!("/me/onenote/sectionGroups?{expand}")).await? {
        nodes.extend(node(&item, NodeKind::SectionGroup, parent_of(&item)));
    }
    for item in api.list(&format!("/me/onenote/sections?{expand}")).await? {
        nodes.extend(node(&item, NodeKind::Section, parent_of(&item)));
    }
    Ok(nodes)
}

#[async_trait]
impl Connector for OneNoteConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        Some(self.inner.config().redacted())
    }

    /// `{ clientId }` change l'identifiant d'application (et oublie le compte s'il change). Le
    /// compte ne vient jamais de l'interface : de la connexion, ou de [`OneNoteConnector::restore`].
    fn configure(&self, input: Value) -> Result<Value> {
        let mut current = self
            .inner
            .config
            .write()
            .map_err(|_| failed("réglages OneNote indisponibles"))?;
        let client_id = input["clientId"]
            .as_str()
            .map(str::trim)
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !client_id.is_empty() && !valid_client_id(&client_id) {
            return Err(invalid_input("identifiant d'application invalide (GUID attendu)"));
        }
        let mut next = current.clone();
        if client_id != next.client_id {
            next.client_id = client_id;
            next.account = None;
        }
        if !next.connected() {
            if let Ok(mut access) = self.inner.access.try_lock() {
                *access = None;
            }
        }
        *current = next.clone();
        serde_json::to_value(&next).map_err(|e| failed(e.to_string()))
    }

    fn attach_host(&self, host: Arc<dyn Host>) {
        if let Ok(mut current) = self.inner.host.write() {
            *current = Some(host);
        }
    }

    fn take_updates(&self) -> ConnectorUpdates {
        if !self.inner.dirty.swap(false, Ordering::Relaxed) {
            return ConnectorUpdates::default();
        }
        ConnectorUpdates {
            config: serde_json::to_value(self.inner.config()).ok(),
            cache: None,
        }
    }

    async fn invoke(&self, action: &str, _input: Value) -> Result<Value> {
        match action {
            "connect" => self.connect().await,
            "cancel_connect" => {
                self.cancel_connect();
                Ok(Value::Null)
            }
            "disconnect" => Ok(self.disconnect().await),
            "tree" => self.tree().await,
            other => Err(Error::new(ErrorCode::UnknownAction).subject(other)),
        }
    }
}

#[cfg(test)]
mod tests;
