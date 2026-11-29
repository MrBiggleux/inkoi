//! Connecteur Google Agenda, en lecture seule : agendas d'un ou de plusieurs comptes (OAuth 2.0
//! de bureau, PKCE, portée `calendar.readonly`) ou adresses iCal secrètes, sans compte.
//!
//! - **Identifiant client** : fourni par l'utilisateur (son projet Google Cloud, type
//!   « Application de bureau ») ; aucun identifiant n'est livré avec Inkoi. Tous les comptes
//!   passent par ce même client.
//! - **Comptes** : chacun a un identifiant stable, son jeton d'actualisation et ses agendas
//!   cochés. Reconnecter une adresse déjà présente remplace son jeton. Un accès retiré chez
//!   Google ne touche que ce compte : il reste dans la liste, à reconnecter, et les autres
//!   continuent.
//! - **Jetons** : les jetons d'actualisation et le code secret du client sont rangés au
//!   trousseau par l'application (`take_updates`), le jeton d'accès de chaque compte ne vit
//!   qu'en mémoire et se renouvelle seul. La déconnexion révoque celui du compte chez Google.
//! - **Synchronisation** : une requête `events.list` par agenda (plus ses pages éventuelles),
//!   d'abord complète depuis un mois en arrière, puis incrémentale (`syncToken`) ; `410 Gone`
//!   relance une synchronisation complète. Les comptes sont lus en parallèle. Un agenda coché
//!   dans plusieurs comptes n'est lu qu'une fois, par le compte qui y a le meilleur accès
//!   (`accessRole` : propriétaire, écriture, lecture, disponibilités seulement) et, à accès
//!   égal, par celui qui tient déjà son cache ; s'il ne le peut plus, un autre le relit en
//!   entier. Les évènements sont gardés en cache (`connectors.cache.google-calendar`) et lus
//!   hors ligne par l'action `events`.

mod config;
mod events;
mod ical;
mod oauth;

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use futures_util::future::{join, join_all};
use reqwest::{StatusCode, Url};
use serde_json::{json, Value};
use tokio::sync::Notify;

pub use config::{
    migrate_legacy, normalize_feed_url, AccessRole, Account, CalendarChoice, Feed, GoogleCalendarConfig, OAuthClient,
    LEGACY_ACCOUNT_ID,
};
pub use events::{Cache, CachedEvent, CalendarCache, CalendarEvent};
pub use oauth::{Endpoints, SCOPE};

use crate::{
    invalid_input, ActionSpec, Connector, ConnectorManifest, ConnectorUpdates, Error, ErrorCode, Host, Permission,
    Result,
};

/// Temps laissé pour accepter dans le navigateur.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// Pages d'une même synchronisation au plus (2 500 évènements chacune).
const MAX_PAGES: usize = 40;
/// Fenêtre des adresses iCal : les récurrences sont développées jusqu'à un an.
const FEED_DAYS_AHEAD: i64 = 366;
/// Évènements terminés depuis plus longtemps : oubliés.
const KEEP_DAYS_BEHIND: i64 = 60;
/// Fenêtre la plus large demandée par l'interface.
const MAX_WINDOW_DAYS: i64 = 400;

pub const ID: &str = "google-calendar";

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

fn unknown_account(id: &str) -> Error {
    invalid_input(format!("`accountId` : compte inconnu ({id})"))
}

fn action(id: &str, title: &str, description: &str, input_schema: Value) -> ActionSpec {
    ActionSpec {
        id: id.into(),
        title: title.into(),
        description: description.into(),
        input_schema,
    }
}

struct AccessToken {
    token: String,
    expires: Instant,
}

impl AccessToken {
    fn new(tokens: &oauth::Tokens) -> Self {
        Self {
            token: tokens.access_token.clone(),
            // Une minute de marge avant l'expiration annoncée (une heure en général).
            expires: Instant::now() + Duration::from_secs(tokens.expires_in.unwrap_or(3600).saturating_sub(60)),
        }
    }
}

/// Jeton d'accès d'un compte, renouvelé sous son propre verrou : un compte lent ou injoignable
/// ne fait pas attendre les autres.
type AccessSlot = Arc<tokio::sync::Mutex<Option<AccessToken>>>;

/// Qui signe une requête : un compte de la liste (jeton renouvelé au besoin), ou le jeton
/// d'accès tout juste reçu d'une connexion, avant de savoir de quel compte il s'agit.
#[derive(Clone, Copy)]
enum Auth<'a> {
    Account(&'a str),
    Token(&'a str),
}

/// Échec d'une lecture chez Google, selon ce qu'il touche.
#[derive(Debug)]
enum Failure {
    /// Le compte lui-même : jeton refusé ou absent (`reconnect`), ou Google injoignable.
    /// Inutile d'insister sur ses autres agendas.
    Account {
        reconnect: bool,
        error: Error,
    },
    /// L'agenda n'existe plus pour ce compte (`404`) : un autre compte qui l'affiche le relit.
    Lost(Error),
    Other(Error),
}

impl Failure {
    fn into_error(self) -> Error {
        match self {
            Failure::Account { error, .. } | Failure::Lost(error) | Failure::Other(error) => error,
        }
    }

    fn of_status(status: StatusCode, body: &Value) -> Self {
        let error = api_error(status, body);
        if status == StatusCode::NOT_FOUND {
            Failure::Lost(error)
        } else {
            Failure::Other(error)
        }
    }
}

type Fetched<T> = std::result::Result<T, Failure>;

/// Agenda à lire pendant une synchronisation, et les comptes qui peuvent le faire : le premier
/// essaie, les suivants prennent le relais s'il ne le peut plus.
struct Job {
    calendar_id: String,
    name: String,
    candidates: VecDeque<String>,
}

/// Ce qu'un compte n'a pas pu lire pendant une synchronisation.
#[derive(Default)]
struct AccountOutcome {
    /// Échec du compte lui-même, et s'il est à reconnecter.
    account: Option<(bool, Error)>,
    /// Agendas non lus à cause de cet échec.
    unread: Vec<Job>,
    /// Agendas en échec pour une raison qui leur est propre.
    failed: Vec<(Job, Failure)>,
}

#[derive(Default)]
struct Dirty {
    config: bool,
    cache: bool,
}

pub struct GoogleCalendarConnector {
    manifest: ConnectorManifest,
    http: reqwest::Client,
    endpoints: Endpoints,
    config: RwLock<GoogleCalendarConfig>,
    cache: RwLock<Cache>,
    /// Jetons d'accès en mémoire, un par compte (par identifiant).
    access: Mutex<HashMap<String, AccessSlot>>,
    /// Comptes dont la liste d'agendas a déjà été relue pendant cette session pour y trouver
    /// le niveau d'accès (`learn_access_roles`).
    roles_checked: Mutex<HashSet<String>>,
    host: RwLock<Option<Arc<dyn Host>>>,
    dirty: Mutex<Dirty>,
    /// Une seule synchronisation à la fois (interrogation périodique et bouton).
    syncing: tokio::sync::Mutex<()>,
    /// Connexion en cours, interrompue par `cancel_connect`.
    connecting: Mutex<Option<Arc<Notify>>>,
}

impl Default for GoogleCalendarConnector {
    fn default() -> Self {
        Self::new()
    }
}

impl GoogleCalendarConnector {
    pub fn new() -> Self {
        let window = json!({ "type": "string", "format": "date-time" });
        let account = |description: &str| json!({ "type": "string", "description": description });
        Self {
            manifest: ConnectorManifest {
                id: ID.into(),
                name: "Google Agenda".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Évènements de vos agendas Google et leurs rappels, en lecture seule".into(),
                permissions: vec![Permission::Network {
                    hosts: vec![
                        "www.googleapis.com".into(),
                        "oauth2.googleapis.com".into(),
                        "calendar.google.com".into(),
                    ],
                }],
                actions: vec![
                    action(
                        "connect",
                        "Ajouter un compte",
                        "Ouvre la page de consentement de Google dans le navigateur et attend son retour ; \
                         une adresse déjà connectée garde sa place, avec un nouveau jeton",
                        json!({ "type": "object", "properties": {
                            "accountId": account("Compte à reconnecter, proposé d'emblée par Google ; sans ce champ, Google fait choisir le compte")
                        } }),
                    ),
                    action(
                        "cancel_connect",
                        "Annuler la connexion",
                        "Abandonne la connexion en cours",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "disconnect",
                        "Déconnecter un compte",
                        "Révoque l'accès de ce compte chez Google et l'oublie, avec le cache de ses agendas",
                        json!({ "type": "object", "required": ["accountId"], "properties": {
                            "accountId": account("Compte à déconnecter")
                        } }),
                    ),
                    action(
                        "calendars",
                        "Agendas",
                        "Relit la liste des agendas d'un compte (`calendarList`), ou de tous les comptes connectés",
                        json!({ "type": "object", "properties": {
                            "accountId": account("Compte à relire ; tous les comptes connectés sans ce champ")
                        } }),
                    ),
                    action(
                        "sync",
                        "Synchroniser",
                        "Met à jour le cache : une requête par agenda, incrémentale après la première, les comptes en parallèle",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "events",
                        "Évènements",
                        "Évènements du cache qui chevauchent la fenêtre, rappels résolus (aucune requête réseau)",
                        json!({ "type": "object", "properties": { "from": window, "to": window } }),
                    ),
                ],
                credentials_from: None,
            },
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_default(),
            endpoints: Endpoints::default(),
            config: RwLock::default(),
            cache: RwLock::default(),
            access: Mutex::default(),
            roles_checked: Mutex::default(),
            host: RwLock::default(),
            dirty: Mutex::default(),
            syncing: tokio::sync::Mutex::default(),
            connecting: Mutex::default(),
        }
    }

    fn config_snapshot(&self) -> GoogleCalendarConfig {
        self.config.read().map(|c| c.clone()).unwrap_or_default()
    }

    /// Modifie les réglages ; ils ne sont à réenregistrer que s'ils ont changé.
    fn update_config<R>(&self, change: impl FnOnce(&mut GoogleCalendarConfig) -> R) -> Option<R> {
        let (result, changed) = {
            let mut config = self.config.write().ok()?;
            let before = config.clone();
            let result = change(&mut config);
            (result, *config != before)
        };
        if changed {
            if let Ok(mut dirty) = self.dirty.lock() {
                dirty.config = true;
            }
        }
        Some(result)
    }

    fn update_cache(&self, change: impl FnOnce(&mut Cache) -> bool) {
        let changed = self.cache.write().map(|mut cache| change(&mut cache)).unwrap_or(false);
        if changed {
            if let Ok(mut dirty) = self.dirty.lock() {
                dirty.cache = true;
            }
        }
    }

    /// Oublie le cache des agendas que plus aucun compte n'affiche et des adresses iCal
    /// retirées, et retire son lecteur au cache d'un compte qui n'existe plus ([`tidy_cache`]).
    fn prune_cache(&self) {
        let config = self.config_snapshot();
        self.update_cache(|cache| tidy_cache(cache, &config));
    }

    fn access_slot(&self, account_id: &str) -> AccessSlot {
        self.access
            .lock()
            .map(|mut slots| slots.entry(account_id.to_owned()).or_default().clone())
            .unwrap_or_default()
    }

    /// Oublie les jetons d'accès des comptes qui ne sont plus connectés.
    fn forget_access(&self, keep: impl Fn(&str) -> bool) {
        if let Ok(mut slots) = self.access.lock() {
            slots.retain(|id, _| keep(id));
        }
    }

    /// Jeton d'accès valable d'un compte, renouvelé si besoin. Un jeton d'actualisation refusé
    /// met ce compte, et lui seul, à reconnecter.
    async fn access_token(&self, account_id: &str) -> Fetched<String> {
        let slot = self.access_slot(account_id);
        let mut access = slot.lock().await;
        if let Some(current) = access.as_ref().filter(|a| a.expires > Instant::now()) {
            return Ok(current.token.clone());
        }
        let config = self.config_snapshot();
        // Compte déconnecté pendant une synchronisation : ses agendas passent aux autres.
        let account = config.account(account_id).ok_or_else(|| Failure::Account {
            reconnect: true,
            error: failed("compte déconnecté entre-temps"),
        })?;
        if !account.connected() {
            return Err(Failure::Account {
                reconnect: true,
                error: failed(format!(
                    "{} n'est plus connecté à Google Agenda : reconnectez ce compte dans Réglages → Connecteurs",
                    account.label()
                )),
            });
        }
        match oauth::refresh(&self.http, &self.endpoints, &config.client, &account.token).await {
            Ok(tokens) => {
                let token = tokens.access_token.clone();
                *access = Some(AccessToken::new(&tokens));
                Ok(token)
            }
            Err(oauth::RefreshError::Revoked) => {
                *access = None;
                self.require_reconnect(account_id, &account.token);
                Err(Failure::Account {
                    reconnect: true,
                    error: failed(format!(
                        "l'accès de {} à Google Agenda a été retiré ou a expiré : reconnectez ce compte",
                        account.label()
                    )),
                })
            }
            Err(oauth::RefreshError::Other(error)) => Err(Failure::Account {
                reconnect: false,
                error,
            }),
        }
    }

    /// Jeton d'actualisation refusé par Google : le compte reste dans la liste, sans jeton,
    /// avec ses agendas cochés et leur cache. Rien ne change si le compte a été reconnecté
    /// entre-temps (autre jeton).
    fn require_reconnect(&self, account_id: &str, refused: &str) {
        self.update_config(|config| {
            if let Some(account) = config.account_mut(account_id).filter(|a| a.token == refused) {
                account.token.clear();
                account.access_lost = true;
            }
        });
    }

    /// GET authentifié sur l'API ; pour un compte, un `401` renouvelle le jeton une fois.
    async fn api(&self, auth: Auth<'_>, url: Url) -> Fetched<(StatusCode, Value)> {
        for attempt in 0..2 {
            let token = match auth {
                Auth::Account(id) => self.access_token(id).await?,
                Auth::Token(token) => token.to_owned(),
            };
            let response = self
                .http
                .get(url.clone())
                .bearer_auth(&token)
                .send()
                .await
                .map_err(|e| Failure::Account {
                    reconnect: false,
                    error: failed(format!("Google injoignable : {}", e.without_url())),
                })?;
            let status = response.status();
            let body: Value = response.json().await.unwrap_or(Value::Null);
            if let (StatusCode::UNAUTHORIZED, 0, Auth::Account(id)) = (status, attempt, auth) {
                *self.access_slot(id).lock().await = None;
                continue;
            }
            return Ok((status, body));
        }
        Err(Failure::Other(failed("Google refuse le jeton d'accès")))
    }

    fn api_url(&self, segments: &[&str]) -> Result<Url> {
        let mut url = Url::parse(&self.endpoints.api).map_err(|e| failed(e.to_string()))?;
        url.path_segments_mut()
            .map_err(|_| failed("adresse de l'API invalide"))?
            .extend(segments);
        Ok(url)
    }

    /// Agendas d'un compte (`calendarList`), toutes pages.
    async fn fetch_calendars(&self, auth: Auth<'_>) -> Fetched<Vec<CalendarChoice>> {
        let mut calendars = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let mut url = self.api_url(&["users", "me", "calendarList"]).map_err(Failure::Other)?;
            url.query_pairs_mut().append_pair("maxResults", "250");
            if let Some(page) = &page {
                url.query_pairs_mut().append_pair("pageToken", page);
            }
            let (status, body) = self.api(auth, url).await?;
            if !status.is_success() {
                return Err(Failure::Other(api_error(status, &body)));
            }
            for item in body["items"].as_array().into_iter().flatten() {
                let Some(id) = item["id"].as_str() else {
                    continue;
                };
                let primary = item["primary"].as_bool().unwrap_or(false);
                calendars.push(CalendarChoice {
                    id: id.to_owned(),
                    name: item["summaryOverride"]
                        .as_str()
                        .or(item["summary"].as_str())
                        .unwrap_or(id)
                        .to_owned(),
                    color: item["backgroundColor"].as_str().map(str::to_owned),
                    // Par défaut, les agendas cochés dans Google Agenda.
                    selected: primary || item["selected"].as_bool().unwrap_or(false),
                    primary,
                    // Une valeur que nous ne connaissons pas vaut « inconnu ».
                    access_role: serde_json::from_value(item["accessRole"].clone()).ok(),
                });
            }
            match body["nextPageToken"].as_str() {
                Some(next) => page = Some(next.to_owned()),
                None => break,
            }
        }
        calendars.sort_by(|a, b| b.primary.cmp(&a.primary).then_with(|| a.name.cmp(&b.name)));
        Ok(calendars)
    }

    /// Relit les réglages enregistrés, au lancement de l'application : les comptes connectés et
    /// leurs agendas sont repris (voir [`GoogleCalendarConfig::restore`]). Les saisies de
    /// l'interface passent par `configure`, qui ne les accepte pas. Rien n'est marqué à
    /// réenregistrer.
    pub fn restore(&self, saved: Value) -> Result<Value> {
        let next = GoogleCalendarConfig::restore(saved)?;
        let mut current = self
            .config
            .write()
            .map_err(|_| failed("configuration Google Agenda indisponible"))?;
        *current = next;
        Ok(current.redacted())
    }

    /// Relit la liste des agendas en gardant les choix de l'utilisateur : celle d'un compte,
    /// ou de tous les comptes connectés (en parallèle). Pour un seul compte, son échec est
    /// celui de l'action ; pour tous, les comptes joignables sont relus malgré les autres.
    pub async fn refresh_calendars(&self, account_id: Option<&str>) -> Result<Value> {
        let config = self.config_snapshot();
        let ids: Vec<String> = match account_id {
            Some(id) => vec![config.account(id).ok_or_else(|| unknown_account(id))?.id.clone()],
            None => config
                .accounts
                .iter()
                .filter(|a| a.connected())
                .map(|a| a.id.clone())
                .collect(),
        };
        let fetched = join_all(
            ids.iter()
                .map(|id| async move { (id, self.fetch_calendars(Auth::Account(id)).await) }),
        )
        .await;
        let mut first_error = None;
        let mut read = 0;
        for (id, calendars) in fetched {
            match calendars {
                Ok(calendars) => {
                    read += 1;
                    self.update_config(|config| {
                        if let Some(account) = config.account_mut(id) {
                            // Adresse encore inconnue (connexion interrompue d'une ancienne
                            // version) : la liste la donne, et une reconnexion la reconnaîtra.
                            if account.email.is_none() {
                                account.email = calendars.iter().find(|c| c.primary).map(|c| c.id.clone());
                            }
                            account.set_calendars(calendars);
                        }
                    });
                }
                Err(failure) => first_error = first_error.or(Some(failure.into_error())),
            }
        }
        // Agendas disparus d'un compte : leur cache part si plus personne ne les affiche.
        self.prune_cache();
        match first_error {
            Some(error) if account_id.is_some() || read == 0 => Err(error),
            _ => Ok(self.config_snapshot().redacted()),
        }
    }

    /// Connexion OAuth : page de consentement dans le navigateur, retour sur la boucle locale.
    ///
    /// Le compte obtenu est reconnu à son adresse (identifiant de son agenda principal) : une
    /// adresse déjà dans la liste garde son identifiant et ses agendas cochés, seul son jeton
    /// est remplacé ; une autre devient un nouveau compte. `account_id` : compte à reconnecter,
    /// que Google propose d'emblée (l'utilisateur peut en choisir un autre).
    pub async fn connect(&self, account_id: Option<&str>) -> Result<Value> {
        let config = self.config_snapshot();
        if config.client.id.is_empty() {
            return Err(failed(
                "indiquez d'abord l'identifiant client OAuth de votre projet Google Cloud",
            ));
        }
        let requested = match account_id {
            Some(id) => Some(config.account(id).ok_or_else(|| unknown_account(id))?),
            None => None,
        };
        let host = self
            .host
            .read()
            .ok()
            .and_then(|h| h.clone())
            .ok_or_else(|| failed("navigateur du système indisponible"))?;
        let loopback = oauth::Loopback::bind().await?;
        let redirect = loopback.redirect_uri()?;
        let pkce = oauth::Pkce::new();
        let url = oauth::authorization_url(
            &self.endpoints,
            &config.client.id,
            &redirect,
            &pkce,
            &loopback.state,
            requested.and_then(|a| a.email.as_deref()),
        );

        let cancel = Arc::new(Notify::new());
        if let Ok(mut connecting) = self.connecting.lock() {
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
        if let Ok(mut connecting) = self.connecting.lock() {
            if connecting.as_ref().is_some_and(|c| Arc::ptr_eq(c, &cancel)) {
                *connecting = None;
            }
        }
        let code = code?;
        let tokens = oauth::exchange_code(
            &self.http,
            &self.endpoints,
            &config.client,
            &code,
            &pkce.verifier,
            &redirect,
        )
        .await?;
        let refresh_token = tokens
            .refresh_token
            .clone()
            .ok_or_else(|| failed("Google n'a pas fourni de jeton d'actualisation : recommencez la connexion"))?;
        // La liste des agendas dit de quel compte il s'agit ; rien n'est enregistré avant.
        let calendars = self
            .fetch_calendars(Auth::Token(&tokens.access_token))
            .await
            .map_err(Failure::into_error)?;
        let email = calendars.iter().find(|c| c.primary).map(|c| c.id.clone());

        let adopted = self.update_config(|current| {
            // Autre client enregistré pendant l'attente dans le navigateur : ce jeton ne
            // vaudrait pas pour lui.
            if current.client.id != config.client.id {
                return None;
            }
            let known = email
                .as_deref()
                .and_then(|email| current.account_by_email(email))
                // Adresse inconnue de Google comme de nous : le compte demandé, s'il y en a un.
                .or_else(|| {
                    account_id
                        .filter(|_| email.is_none())
                        .and_then(|id| current.account(id))
                })
                .map(|a| a.id.clone());
            let id = match known {
                Some(id) => id,
                None => {
                    let id = current.next_account_id();
                    current.accounts.push(Account {
                        id: id.clone(),
                        ..Account::default()
                    });
                    id
                }
            };
            let account = current.account_mut(&id)?;
            account.token = refresh_token;
            account.access_lost = false;
            if email.is_some() {
                account.email = email;
            }
            account.set_calendars(calendars);
            Some(id)
        });
        let id = adopted
            .flatten()
            .ok_or_else(|| failed("l'identifiant client a changé pendant la connexion : recommencez"))?;
        *self.access_slot(&id).lock().await = Some(AccessToken::new(&tokens));
        let mut config = self.config_snapshot().redacted();
        config["connectedAccountId"] = Value::String(id);
        Ok(config)
    }

    pub fn cancel_connect(&self) {
        if let Some(cancel) = self.connecting.lock().ok().and_then(|mut c| c.take()) {
            cancel.notify_one();
        }
    }

    /// Révoque le jeton d'un compte chez Google, puis l'oublie (même si Google est
    /// injoignable : l'accès peut aussi être retiré depuis le compte Google). Les autres
    /// comptes ne sont pas touchés ; le cache des agendas que lui seul affichait part, celui
    /// d'un agenda qu'un autre compte affiche aussi reste lisible, sans lecteur, jusqu'à ce que
    /// cet autre compte le relise.
    ///
    /// La réponse dit ce qu'il en est chez Google : `revoked`, et sinon `notRevoked`, soit
    /// `unreachable` (Google n'a pas répondu), soit `noToken` (le jeton n'a pas pu être lu au
    /// trousseau pendant cette session : il existe peut-être encore chez Google, rien n'a pu
    /// être révoqué d'ici). Un compte dont Google avait déjà refusé le jeton n'a plus rien à
    /// révoquer.
    pub async fn disconnect(&self, account_id: &str) -> Result<Value> {
        let account = self
            .config_snapshot()
            .account(account_id)
            .cloned()
            .ok_or_else(|| unknown_account(account_id))?;
        let not_revoked = if account.connected() {
            oauth::revoke(&self.http, &self.endpoints, &account.token)
                .await
                .err()
                .map(|_| "unreachable")
        } else if account.access_lost {
            None
        } else {
            Some("noToken")
        };
        self.forget_access(|id| id != account_id);
        self.update_config(|config| config.remove_account(account_id));
        self.prune_cache();
        let mut config = self.config_snapshot().redacted();
        config["revoked"] = Value::Bool(not_revoked.is_none());
        if let Some(reason) = not_revoked {
            config["notRevoked"] = Value::String(reason.into());
        }
        Ok(config)
    }

    /// Synchronise un agenda depuis un compte : complète la première fois, incrémentale
    /// ensuite. Un cache lu par un autre compte (déconnecté, qui n'a plus cet agenda, ou qui le
    /// voit moins bien) est refait en entier ; il n'est remplacé qu'une fois la relecture
    /// réussie, et les rappels déjà échus gardent ceux de l'ancien lecteur
    /// ([`events::keep_due_reminders`]).
    async fn sync_calendar(&self, account_id: &str, id: &str, now: DateTime<Utc>) -> Fetched<()> {
        let previous = self.cache.read().ok().and_then(|c| c.calendars.get(id).cloned());
        let same_reader = previous.as_ref().is_some_and(|p| p.account == account_id);
        let mut entry = previous
            .clone()
            .filter(|_| same_reader)
            .unwrap_or_else(|| CalendarCache::empty(account_id));
        // Relecture complète d'un agenda déjà en cache : aussi loin que le cache garde, pour ne
        // rien retirer de ce qui était affiché. Première lecture : un mois.
        let since = match previous {
            Some(_) => now - chrono::Duration::days(KEEP_DAYS_BEHIND),
            None => events::initial_window(now),
        };
        'attempt: for _ in 0..2 {
            let full = entry.sync_token.is_none();
            let mut events = if full { Vec::new() } else { entry.events.clone() };
            let mut page: Option<String> = None;
            for _ in 0..MAX_PAGES {
                let mut url = self.api_url(&["calendars", id, "events"]).map_err(Failure::Other)?;
                {
                    let mut query = url.query_pairs_mut();
                    query
                        .append_pair("singleEvents", "true")
                        .append_pair("maxResults", "2500");
                    match &entry.sync_token {
                        Some(token) => query.append_pair("syncToken", token),
                        None => query.append_pair("timeMin", &since.to_rfc3339()),
                    };
                    if let Some(page) = &page {
                        query.append_pair("pageToken", page);
                    }
                }
                let (status, body) = self.api(Auth::Account(account_id), url).await?;
                // Jeton de synchronisation périmé (`410`), ou refusé d'une autre façon (`400` à
                // une requête qui ne porte que lui) : on repart d'un cache vide, une fois.
                let refused =
                    status == StatusCode::GONE || (status == StatusCode::BAD_REQUEST && entry.sync_token.is_some());
                if refused {
                    entry = CalendarCache::empty(account_id);
                    continue 'attempt;
                }
                if !status.is_success() {
                    return Err(Failure::of_status(status, &body));
                }
                let items = body["items"].as_array().map(Vec::as_slice).unwrap_or_default();
                events::apply(&mut events, items);
                entry.default_reminders = events::popup_minutes(&body["defaultReminders"]);
                if let Some(next) = body["nextPageToken"].as_str() {
                    page = Some(next.to_owned());
                    continue;
                }
                entry.sync_token = body["nextSyncToken"].as_str().map(str::to_owned);
                break;
            }
            events::prune(&mut events, now - chrono::Duration::days(KEEP_DAYS_BEHIND));
            entry.events = events;
            break;
        }
        if let Some(previous) = previous.as_ref().filter(|_| !same_reader) {
            events::keep_due_reminders(&mut entry, previous, now);
        }
        if previous.as_ref() != Some(&entry) {
            self.update_cache(|cache| {
                cache.calendars.insert(id.to_owned(), entry);
                true
            });
        }
        Ok(())
    }

    /// Relit une adresse iCal, sauf si elle n'a pas changé (`If-None-Match`).
    async fn sync_feed(&self, feed: &Feed, now: DateTime<Utc>) -> Result<()> {
        let previous = self.cache.read().ok().and_then(|c| c.feeds.get(&feed.id).cloned());
        let address = feed
            .secret
            .replacen("https://calendar.google.com", &self.endpoints.ical, 1);
        let mut request = self.http.get(&address);
        if let Some(etag) = previous.as_ref().and_then(|p| p.etag.as_deref()) {
            request = request.header(reqwest::header::IF_NONE_MATCH, etag);
        }
        let response = request
            .send()
            .await
            // L'adresse est un secret : l'erreur de `reqwest` la citerait.
            .map_err(|e| failed(format!("Google Agenda injoignable : {}", e.without_url())))?;
        let status = response.status();
        if status == StatusCode::NOT_MODIFIED {
            return Ok(());
        }
        if !status.is_success() {
            return Err(failed(match status {
                StatusCode::NOT_FOUND | StatusCode::FORBIDDEN => {
                    "adresse iCal refusée : elle a peut-être été réinitialisée dans Google Agenda".to_owned()
                }
                other => format!("Google Agenda a répondu {other}"),
            }));
        }
        let etag = response
            .headers()
            .get(reqwest::header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let text = response
            .text()
            .await
            .map_err(|e| failed(format!("réponse de Google Agenda illisible : {}", e.without_url())))?;
        if !text.contains("BEGIN:VCALENDAR") {
            return Err(failed("cette adresse ne renvoie pas un agenda iCal"));
        }
        let from = now - chrono::Duration::days(KEEP_DAYS_BEHIND);
        let to = now + chrono::Duration::days(FEED_DAYS_AHEAD);
        let entry = events::FeedCache {
            etag,
            events: ical::parse(&text, from, to),
        };
        if previous.as_ref() != Some(&entry) {
            let id = feed.id.clone();
            self.update_cache(|cache| {
                cache.feeds.insert(id, entry);
                true
            });
        }
        Ok(())
    }

    /// Listes d'agendas lues par une version qui ne gardait pas le niveau d'accès : relues une
    /// fois par session, en parallèle, avant de choisir qui lit quoi. Une requête par compte
    /// concerné, aucune quand tout est connu. Seul le niveau d'accès est repris : ni la liste
    /// ni les cases ne changent (c'est le rôle de « Relire la liste »). Renvoie les comptes
    /// trouvés à reconnecter.
    async fn learn_access_roles(&self, config: &GoogleCalendarConfig) -> Vec<(String, Error)> {
        let checked = |id: &str| self.roles_checked.lock().map(|c| c.contains(id)).unwrap_or(true);
        let ids: Vec<&str> = config
            .accounts
            .iter()
            .filter(|a| a.connected() && a.selected_calendars().any(|c| c.access_role.is_none()))
            .map(|a| a.id.as_str())
            .filter(|id| !checked(id))
            .collect();
        let fetched = join_all(
            ids.iter()
                .map(|id| async move { (*id, self.fetch_calendars(Auth::Account(id)).await) }),
        )
        .await;
        let mut lost = Vec::new();
        for (id, result) in fetched {
            // Google injoignable : nouvel essai à la synchronisation suivante.
            if matches!(result, Err(Failure::Account { reconnect: false, .. })) {
                continue;
            }
            if let Ok(mut checked) = self.roles_checked.lock() {
                checked.insert(id.to_owned());
            }
            match result {
                Ok(fetched) => {
                    self.update_config(|config| {
                        for calendar in config.account_mut(id).into_iter().flat_map(|a| &mut a.calendars) {
                            if let Some(read) = fetched.iter().find(|f| f.id == calendar.id) {
                                calendar.access_role = read.access_role;
                            }
                        }
                    });
                }
                Err(Failure::Account { error, .. }) => lost.push((id.to_owned(), error)),
                Err(_) => {}
            }
        }
        lost
    }

    /// Agendas à lire, chacun une seule fois même s'il est coché dans plusieurs comptes, avec
    /// les comptes connectés qui l'affichent, le lecteur en tête : celui qui y a le meilleur
    /// accès ([`CalendarChoice::access_rank`]) ; à accès égal, celui qui tient déjà son cache
    /// (sa synchronisation reste incrémentale), puis l'ordre de la liste. Un compte qui ne voit
    /// que les disponibilités d'un agenda ne le lit donc pas à la place de son propriétaire.
    fn plan(&self, config: &GoogleCalendarConfig) -> Vec<Job> {
        /// Agenda affiché et ses lecteurs possibles : (qualité d'accès, compte).
        struct Shown {
            calendar_id: String,
            name: String,
            candidates: Vec<(u8, String)>,
        }
        let mut shown: Vec<Shown> = Vec::new();
        for account in config.accounts.iter().filter(|a| a.connected()) {
            for calendar in account.selected_calendars() {
                let candidate = (calendar.access_rank(), account.id.clone());
                match shown.iter_mut().find(|s| s.calendar_id == calendar.id) {
                    Some(known) => known.candidates.push(candidate),
                    None => shown.push(Shown {
                        calendar_id: calendar.id.clone(),
                        name: calendar.name.clone(),
                        candidates: vec![candidate],
                    }),
                }
            }
        }
        let cache = self.cache.read().ok();
        shown
            .into_iter()
            .map(|mut calendar| {
                let reader = cache
                    .as_ref()
                    .and_then(|c| c.calendars.get(&calendar.calendar_id))
                    .map(|c| c.account.clone());
                // Tri stable : l'ordre de la liste départage ce qui reste égal.
                calendar
                    .candidates
                    .sort_by_key(|(rank, id)| (std::cmp::Reverse(*rank), reader.as_deref() != Some(id.as_str())));
                Job {
                    calendar_id: calendar.calendar_id,
                    name: calendar.name,
                    candidates: calendar.candidates.into_iter().map(|(_, id)| id).collect(),
                }
            })
            .collect()
    }

    /// Lit les agendas confiés à un compte, l'un après l'autre. Si le compte lui-même est en
    /// cause (à reconnecter, Google injoignable), ses agendas restants ne sont pas essayés.
    async fn sync_account(&self, account_id: String, jobs: Vec<Job>, now: DateTime<Utc>) -> (String, AccountOutcome) {
        let mut outcome = AccountOutcome::default();
        let mut jobs = jobs.into_iter();
        while let Some(job) = jobs.next() {
            match self.sync_calendar(&account_id, &job.calendar_id, now).await {
                Ok(()) => {}
                Err(Failure::Account { reconnect, error }) => {
                    outcome.account = Some((reconnect, error));
                    outcome.unread.push(job);
                    outcome.unread.extend(jobs);
                    break;
                }
                Err(failure) => outcome.failed.push((job, failure)),
            }
        }
        (account_id, outcome)
    }

    /// Lit tous les agendas prévus, les comptes en parallèle. Un agenda qu'un compte ne peut
    /// plus lire (compte à reconnecter, agenda qui n'existe plus pour lui) passe au compte
    /// suivant qui l'affiche, au tour d'après. Renvoie les erreurs du rapport.
    async fn sync_accounts(&self, config: &GoogleCalendarConfig, mut jobs: Vec<Job>, now: DateTime<Utc>) -> Vec<Value> {
        let label = |id: &str| config.account(id).map_or(id, Account::label).to_owned();
        let mut errors = Vec::new();
        // Comptes en échec pendant cette synchronisation : ils ne sont pas réessayés pour un
        // agenda repris d'un autre compte, et n'ont donc qu'une ligne dans le rapport.
        let mut down: HashSet<String> = HashSet::new();
        // Chaque tour retire au moins un compte à chaque agenda repris : la boucle s'arrête.
        while !jobs.is_empty() {
            let mut batches: BTreeMap<String, Vec<Job>> = BTreeMap::new();
            for mut job in jobs.drain(..) {
                while job.candidates.front().is_some_and(|c| down.contains(c)) {
                    job.candidates.pop_front();
                }
                if let Some(account) = job.candidates.front().cloned() {
                    batches.entry(account).or_default().push(job);
                }
            }
            let outcomes = join_all(
                batches
                    .into_iter()
                    .map(|(account, jobs)| self.sync_account(account, jobs, now)),
            )
            .await;
            for (account_id, outcome) in outcomes {
                if let Some((reconnect, error)) = outcome.account {
                    down.insert(account_id.clone());
                    // Une ligne pour le compte, pas une par agenda.
                    errors.push(json!({
                        "calendar": label(&account_id),
                        "accountId": account_id,
                        "message": message(error),
                    }));
                    if reconnect {
                        jobs.extend(outcome.unread.into_iter().filter_map(next_candidate));
                    }
                }
                for (job, failure) in outcome.failed {
                    let lost = matches!(failure, Failure::Lost(_));
                    let (name, error) = (job.name.clone(), failure.into_error());
                    match next_candidate(job).filter(|_| lost) {
                        Some(job) => jobs.push(job),
                        None => errors.push(json!({
                            "calendar": name,
                            "accountId": account_id,
                            "message": message(error),
                        })),
                    }
                }
            }
        }
        errors
    }

    /// Met à jour le cache de tous les agendas affichés et de toutes les adresses iCal. Les
    /// comptes et les adresses sont lus en parallèle : l'échec ou la lenteur de l'un ne retient
    /// pas les autres.
    pub async fn sync(&self, now: DateTime<Utc>) -> Result<Value> {
        let _running = self.syncing.lock().await;
        let lost = self.learn_access_roles(&self.config_snapshot()).await;
        let config = self.config_snapshot();
        let jobs = self.plan(&config);
        let feeds = join_all(
            config
                .feeds
                .iter()
                .map(|feed| async move { (feed, self.sync_feed(feed, now).await) }),
        );
        let (mut errors, feeds) = join(self.sync_accounts(&config, jobs, now), feeds).await;
        // Comptes trouvés à reconnecter avant même la lecture : ils n'ont pas été interrogés.
        for (account_id, error) in lost {
            errors.push(json!({
                "calendar": config.account(&account_id).map_or(account_id.as_str(), Account::label),
                "accountId": account_id,
                "message": message(error),
            }));
        }
        for (feed, result) in feeds {
            if let Err(e) = result {
                errors.push(json!({ "calendar": feed.name, "message": message(e) }));
            }
        }
        // Agendas décochés ou retirés : leur cache part.
        self.prune_cache();
        let ok = errors.is_empty();
        if ok {
            self.update_cache(|cache| {
                cache.last_sync = Some(now.to_rfc3339());
                true
            });
        }
        let config = self.config_snapshot();
        let last_sync = self.cache.read().ok().and_then(|c| c.last_sync.clone());
        // Comptes sans jeton : ils ne sont pas lus, et l'interface dit lesquels reconnecter.
        let reconnect: Vec<&str> = config
            .accounts
            .iter()
            .filter(|a| !a.connected())
            .map(|a| a.id.as_str())
            .collect();
        Ok(json!({
            "lastSync": last_sync,
            "errors": errors,
            "connected": config.connected(),
            "reconnect": reconnect,
        }))
    }

    /// Évènements du cache qui chevauchent `[from, to)`, du plus tôt au plus tard. Un agenda
    /// coché dans plusieurs comptes n'y figure qu'une fois, sous le compte qui l'a lu (sinon
    /// celui qui le voit le mieux, le premier de la liste à égalité). Le cache d'un compte à
    /// reconnecter reste lisible.
    pub fn events(&self, from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<CalendarEvent> {
        let config = self.config_snapshot();
        let Ok(cache) = self.cache.read() else {
            return Vec::new();
        };
        let mut shown: Vec<(&Account, &CalendarChoice)> = Vec::new();
        for account in &config.accounts {
            for calendar in account.selected_calendars() {
                match shown.iter_mut().find(|(_, c)| c.id == calendar.id) {
                    Some(slot) => {
                        let reads = |account: &Account| {
                            cache
                                .calendars
                                .get(&calendar.id)
                                .is_some_and(|c| c.account == account.id)
                        };
                        if reads(account) || (!reads(slot.0) && calendar.access_rank() > slot.1.access_rank()) {
                            *slot = (account, calendar);
                        }
                    }
                    None => shown.push((account, calendar)),
                }
            }
        }
        let mut out = Vec::new();
        for (account, calendar) in shown {
            let Some(entry) = cache.calendars.get(&calendar.id) else {
                continue;
            };
            for event in entry.events.iter().filter(|e| events::overlaps(e, from, to)) {
                let reminders = entry.reminders_of(event);
                out.push(resolved(
                    "google",
                    Some(account),
                    &calendar.id,
                    &calendar.name,
                    calendar.color.clone(),
                    event,
                    reminders,
                ));
            }
        }
        for feed in &config.feeds {
            let Some(entry) = cache.feeds.get(&feed.id) else {
                continue;
            };
            for event in entry.events.iter().filter(|e| events::overlaps(e, from, to)) {
                let reminders = event.reminders.clone().unwrap_or_default();
                out.push(resolved("ical", None, &feed.id, &feed.name, None, event, reminders));
            }
        }
        out.sort_by_cached_key(|e| (events::instant(&e.start), e.id.clone()));
        out
    }
}

/// Ménage du cache d'après les réglages : les agendas que plus aucun compte n'affiche et les
/// adresses iCal retirées partent ; le cache lu par un compte qui n'existe plus, quand un autre
/// compte affiche encore l'agenda, reste lisible mais perd son lecteur et son `syncToken`, pour
/// qu'aucun compte ne le reprenne à son nom. Renvoie `true` si le cache a changé.
fn tidy_cache(cache: &mut Cache, config: &GoogleCalendarConfig) -> bool {
    let before = (cache.calendars.len(), cache.feeds.len());
    cache.calendars.retain(|id, _| config.shows_calendar(id));
    cache.feeds.retain(|id, _| config.feeds.iter().any(|f| f.id == *id));
    let mut changed = before != (cache.calendars.len(), cache.feeds.len());
    for entry in cache.calendars.values_mut() {
        if !entry.account.is_empty() && config.account(&entry.account).is_none() {
            entry.forget_reader();
            changed = true;
        }
    }
    changed
}

/// L'agenda passe au compte suivant qui l'affiche, s'il en reste un.
fn next_candidate(mut job: Job) -> Option<Job> {
    job.candidates.pop_front();
    (!job.candidates.is_empty()).then_some(job)
}

fn resolved(
    source: &'static str,
    account: Option<&Account>,
    calendar_id: &str,
    calendar_name: &str,
    color: Option<String>,
    event: &CachedEvent,
    reminders: Vec<u32>,
) -> CalendarEvent {
    CalendarEvent {
        id: format!("{source}:{calendar_id}:{}", event.id),
        source,
        account_id: account.map(|a| a.id.clone()),
        account_email: account.and_then(|a| a.email.clone()),
        calendar_id: calendar_id.to_owned(),
        calendar_name: calendar_name.to_owned(),
        color,
        title: event.title.clone(),
        location: event.location.clone(),
        url: event.url.clone(),
        start: event.start.clone(),
        end: event.end.clone(),
        all_day: event.all_day,
        reminders,
        tentative: event.tentative,
    }
}

/// Message d'une erreur pour le rapport de synchronisation, sans le préfixe générique.
fn message(error: Error) -> String {
    match error.code {
        ErrorCode::Failed | ErrorCode::InvalidInput => error.detail.clone().unwrap_or_else(|| error.to_string()),
        _ => error.to_string(),
    }
}

/// Message lisible pour une réponse de l'API en échec.
fn api_error(status: StatusCode, body: &Value) -> Error {
    let detail = body["error"]["message"]
        .as_str()
        .map(|m| format!(" ({m})"))
        .unwrap_or_default();
    failed(match status {
        StatusCode::FORBIDDEN if detail.contains("has not been used") || detail.contains("disabled") => {
            format!("l'API Google Calendar n'est pas activée dans votre projet Google Cloud{detail}")
        }
        StatusCode::FORBIDDEN => format!("accès refusé par Google{detail}"),
        StatusCode::NOT_FOUND => format!("agenda introuvable{detail}"),
        StatusCode::TOO_MANY_REQUESTS => "trop de requêtes vers Google : nouvel essai plus tard".to_owned(),
        other => format!("Google a répondu {other}{detail}"),
    })
}

/// Champ `accountId` d'une action, s'il est donné.
fn account_input(input: &Value) -> Option<&str> {
    input["accountId"].as_str().filter(|id| !id.is_empty())
}

fn parse_instant(input: &Value, name: &str) -> Result<Option<DateTime<Utc>>> {
    match input[name].as_str() {
        None => Ok(None),
        Some(text) => events::instant(text)
            .map(Some)
            .ok_or_else(|| invalid_input(format!("`{name}` : date invalide"))),
    }
}

#[async_trait]
impl Connector for GoogleCalendarConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        Some(self.config_snapshot().redacted())
    }

    fn configure(&self, input: Value) -> Result<Value> {
        let stored = {
            let mut current = self
                .config
                .write()
                .map_err(|_| failed("configuration Google Agenda indisponible"))?;
            let next = GoogleCalendarConfig::from_input(input, &current)?;
            let stored = serde_json::to_value(&next).map_err(|e| failed(e.to_string()))?;
            // Autre client : les jetons d'accès obtenus avec l'ancien ne doivent plus servir.
            self.forget_access(|id| next.account(id).is_some_and(Account::connected));
            *current = next;
            stored
        };
        // Comptes retirés (autre client OAuth), agendas décochés : leur cache ne doit plus
        // servir, ni être repris par un autre compte. Verrou des réglages rendu d'abord.
        self.prune_cache();
        Ok(stored)
    }

    fn attach_host(&self, host: Arc<dyn Host>) {
        if let Ok(mut current) = self.host.write() {
            *current = Some(host);
        }
    }

    fn take_updates(&self) -> ConnectorUpdates {
        let Ok(mut dirty) = self.dirty.lock() else {
            return ConnectorUpdates::default();
        };
        let updates = ConnectorUpdates {
            config: dirty
                .config
                .then(|| self.config.read().ok().and_then(|c| serde_json::to_value(&*c).ok()))
                .flatten(),
            cache: dirty
                .cache
                .then(|| self.cache.read().ok().and_then(|c| serde_json::to_value(&*c).ok()))
                .flatten(),
        };
        *dirty = Dirty::default();
        updates
    }

    fn restore_cache(&self, cache: Value) {
        // Un cache illisible (version précédente) est ignoré : la synchronisation le refait.
        let Ok(mut restored) = serde_json::from_value::<Cache>(cache) else {
            return;
        };
        // Les réglages sont relus avant le cache : ce qui ne correspond plus à aucun compte
        // (compte retiré, client changé juste avant la fermeture) est écarté dès maintenant.
        tidy_cache(&mut restored, &self.config_snapshot());
        if let Ok(mut current) = self.cache.write() {
            *current = restored;
        }
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        let value = match action {
            "connect" => self.connect(account_input(&input)).await?,
            "cancel_connect" => {
                self.cancel_connect();
                Value::Null
            }
            "disconnect" => {
                let id = account_input(&input).ok_or_else(|| invalid_input("`accountId` : compte à déconnecter"))?;
                self.disconnect(id).await?
            }
            "calendars" => self.refresh_calendars(account_input(&input)).await?,
            "sync" => self.sync(Utc::now()).await?,
            "events" => {
                let now = Utc::now();
                let from = parse_instant(&input, "from")?.unwrap_or(now - chrono::Duration::days(1));
                let to = parse_instant(&input, "to")?.unwrap_or(from + chrono::Duration::days(31));
                if to <= from || to - from > chrono::Duration::days(MAX_WINDOW_DAYS) {
                    return Err(invalid_input("fenêtre de dates invalide"));
                }
                let last_sync = self.cache.read().ok().and_then(|c| c.last_sync.clone());
                json!({ "events": self.events(from, to), "lastSync": last_sync })
            }
            other => return Err(Error::new(ErrorCode::UnknownAction).subject(other)),
        };
        Ok(value)
    }
}

#[cfg(test)]
mod tests;
