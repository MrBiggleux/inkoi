//! Connecteur Google Agenda, en lecture seule : agendas du compte (OAuth 2.0 de bureau, PKCE,
//! portée `calendar.readonly`) ou adresses iCal secrètes, sans compte.
//!
//! - **Identifiant client** : fourni par l'utilisateur (son projet Google Cloud, type
//!   « Application de bureau ») ; aucun identifiant n'est livré avec Inkoi.
//! - **Jetons** : le jeton d'actualisation et le code secret du client sont rangés au
//!   trousseau par l'application (`take_updates`), le jeton d'accès ne vit qu'en mémoire et se
//!   renouvelle seul. La déconnexion le révoque chez Google.
//! - **Synchronisation** : une requête `events.list` par agenda (plus ses pages éventuelles),
//!   d'abord complète depuis un mois en arrière, puis incrémentale (`syncToken`) ; `410 Gone`
//!   relance une synchronisation complète. Les évènements sont gardés en cache
//!   (`connectors.cache.google-calendar`) et lus hors ligne par l'action `events`.

mod config;
mod events;
mod ical;
mod oauth;

use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use reqwest::{StatusCode, Url};
use serde_json::{json, Value};
use tokio::sync::Notify;

pub use config::{normalize_feed_url, Account, CalendarChoice, Feed, GoogleCalendarConfig, OAuthClient};
pub use events::{Cache, CachedEvent, CalendarEvent};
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
    access: tokio::sync::Mutex<Option<AccessToken>>,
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
                        "Se connecter",
                        "Ouvre la page de consentement de Google dans le navigateur et attend son retour",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "cancel_connect",
                        "Annuler la connexion",
                        "Abandonne la connexion en cours",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "disconnect",
                        "Se déconnecter",
                        "Révoque l'accès chez Google et oublie le compte et son cache",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "calendars",
                        "Agendas",
                        "Relit la liste des agendas du compte (`calendarList`)",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "sync",
                        "Synchroniser",
                        "Met à jour le cache : une requête par agenda, incrémentale après la première",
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
            access: tokio::sync::Mutex::default(),
            host: RwLock::default(),
            dirty: Mutex::default(),
            syncing: tokio::sync::Mutex::default(),
            connecting: Mutex::default(),
        }
    }

    fn config_snapshot(&self) -> GoogleCalendarConfig {
        self.config.read().map(|c| c.clone()).unwrap_or_default()
    }

    fn update_config(&self, change: impl FnOnce(&mut GoogleCalendarConfig)) {
        if let Ok(mut config) = self.config.write() {
            change(&mut config);
        }
        if let Ok(mut dirty) = self.dirty.lock() {
            dirty.config = true;
        }
    }

    fn update_cache(&self, change: impl FnOnce(&mut Cache) -> bool) {
        let changed = self.cache.write().map(|mut cache| change(&mut cache)).unwrap_or(false);
        if changed {
            if let Ok(mut dirty) = self.dirty.lock() {
                dirty.cache = true;
            }
        }
    }

    /// Jeton d'accès valable, renouvelé si besoin. Un jeton d'actualisation révoqué déconnecte.
    async fn access_token(&self) -> Result<String> {
        let mut access = self.access.lock().await;
        if let Some(current) = access.as_ref().filter(|a| a.expires > Instant::now()) {
            return Ok(current.token.clone());
        }
        let config = self.config_snapshot();
        let refresh_token = config
            .account
            .as_ref()
            .map(|a| a.token.clone())
            .filter(|t| !t.is_empty())
            .ok_or_else(|| {
                failed("Google Agenda n'est pas connecté : connectez votre compte dans Réglages → Connecteurs")
            })?;
        match oauth::refresh(&self.http, &self.endpoints, &config.client, &refresh_token).await {
            Ok(tokens) => {
                let token = tokens.access_token.clone();
                *access = Some(AccessToken {
                    token: tokens.access_token,
                    // Une minute de marge avant l'expiration annoncée (une heure en général).
                    expires: Instant::now() + Duration::from_secs(tokens.expires_in.unwrap_or(3600).saturating_sub(60)),
                });
                Ok(token)
            }
            Err(oauth::RefreshError::Revoked) => {
                self.forget_account();
                Err(failed(
                    "l'accès à Google Agenda a été retiré ou a expiré : reconnectez votre compte",
                ))
            }
            Err(oauth::RefreshError::Other(e)) => Err(e),
        }
    }

    /// Oublie le compte et ses agendas en cache (les adresses iCal restent).
    fn forget_account(&self) {
        self.update_config(|c| {
            c.account = None;
            c.calendars.clear();
        });
        self.update_cache(|cache| {
            let had = !cache.calendars.is_empty();
            cache.calendars.clear();
            had
        });
    }

    /// GET authentifié sur l'API ; un `401` renouvelle le jeton une fois.
    async fn api(&self, url: Url) -> Result<(StatusCode, Value)> {
        for attempt in 0..2 {
            let token = self.access_token().await?;
            let response = self
                .http
                .get(url.clone())
                .bearer_auth(&token)
                .send()
                .await
                .map_err(|e| failed(format!("Google injoignable : {e}")))?;
            let status = response.status();
            let body: Value = response.json().await.unwrap_or(Value::Null);
            if status == StatusCode::UNAUTHORIZED && attempt == 0 {
                *self.access.lock().await = None;
                continue;
            }
            return Ok((status, body));
        }
        Err(failed("Google refuse le jeton d'accès"))
    }

    fn api_url(&self, segments: &[&str]) -> Result<Url> {
        let mut url = Url::parse(&self.endpoints.api).map_err(|e| failed(e.to_string()))?;
        url.path_segments_mut()
            .map_err(|_| failed("adresse de l'API invalide"))?
            .extend(segments);
        Ok(url)
    }

    /// Agendas du compte (`calendarList`), toutes pages.
    async fn fetch_calendars(&self) -> Result<Vec<CalendarChoice>> {
        let mut calendars = Vec::new();
        let mut page: Option<String> = None;
        for _ in 0..MAX_PAGES {
            let mut url = self.api_url(&["users", "me", "calendarList"])?;
            url.query_pairs_mut().append_pair("maxResults", "250");
            if let Some(page) = &page {
                url.query_pairs_mut().append_pair("pageToken", page);
            }
            let (status, body) = self.api(url).await?;
            if !status.is_success() {
                return Err(api_error(status, &body));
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

    /// Relit les réglages enregistrés, au lancement de l'application : le compte connecté et ses
    /// agendas sont repris (voir [`GoogleCalendarConfig::restore`]). Les saisies de l'interface
    /// passent par `configure`, qui ne les accepte pas. Rien n'est marqué à réenregistrer.
    pub fn restore(&self, saved: Value) -> Result<Value> {
        let next = GoogleCalendarConfig::restore(saved)?;
        let mut current = self
            .config
            .write()
            .map_err(|_| failed("configuration Google Agenda indisponible"))?;
        *current = next;
        Ok(current.redacted())
    }

    /// Relit la liste des agendas en gardant les choix de l'utilisateur.
    pub async fn refresh_calendars(&self) -> Result<Value> {
        let fetched = self.fetch_calendars().await?;
        self.update_config(|config| {
            let previous = std::mem::take(&mut config.calendars);
            config.calendars = fetched
                .into_iter()
                .map(|mut calendar| {
                    if let Some(old) = previous.iter().find(|c| c.id == calendar.id) {
                        calendar.selected = old.selected;
                    }
                    calendar
                })
                .collect();
        });
        Ok(self.config_snapshot().redacted())
    }

    /// Connexion OAuth : page de consentement dans le navigateur, retour sur la boucle locale.
    pub async fn connect(&self) -> Result<Value> {
        let config = self.config_snapshot();
        if config.client.id.is_empty() {
            return Err(failed(
                "indiquez d'abord l'identifiant client OAuth de votre projet Google Cloud",
            ));
        }
        let host = self
            .host
            .read()
            .ok()
            .and_then(|h| h.clone())
            .ok_or_else(|| failed("navigateur du système indisponible"))?;
        let loopback = oauth::Loopback::bind().await?;
        let redirect = loopback.redirect_uri()?;
        let pkce = oauth::Pkce::new();
        let url = oauth::authorization_url(&self.endpoints, &config.client.id, &redirect, &pkce, &loopback.state);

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
        *self.access.lock().await = Some(AccessToken {
            token: tokens.access_token,
            expires: Instant::now() + Duration::from_secs(tokens.expires_in.unwrap_or(3600).saturating_sub(60)),
        });
        self.update_config(|c| {
            c.account = Some(Account {
                email: None,
                token: refresh_token,
            });
            c.calendars.clear();
        });
        // Un nouveau compte : le cache de l'ancien ne vaut plus.
        self.update_cache(|cache| {
            let had = !cache.calendars.is_empty();
            cache.calendars.clear();
            had
        });
        let calendars = self.fetch_calendars().await?;
        let email = calendars.iter().find(|c| c.primary).map(|c| c.id.clone());
        self.update_config(|c| {
            if let Some(account) = c.account.as_mut() {
                account.email = email;
            }
            c.calendars = calendars;
        });
        Ok(self.config_snapshot().redacted())
    }

    pub fn cancel_connect(&self) {
        if let Some(cancel) = self.connecting.lock().ok().and_then(|mut c| c.take()) {
            cancel.notify_one();
        }
    }

    /// Révoque le jeton chez Google, puis oublie le compte (même si Google est injoignable :
    /// l'accès peut aussi être retiré depuis le compte Google).
    pub async fn disconnect(&self) -> Result<Value> {
        let token = self
            .config_snapshot()
            .account
            .map(|a| a.token)
            .filter(|t| !t.is_empty());
        let revoked = match &token {
            Some(token) => oauth::revoke(&self.http, &self.endpoints, token).await.is_ok(),
            None => true,
        };
        *self.access.lock().await = None;
        self.forget_account();
        let mut config = self.config_snapshot().redacted();
        config["revoked"] = Value::Bool(revoked);
        Ok(config)
    }

    /// Synchronise un agenda : complète la première fois, incrémentale ensuite.
    async fn sync_calendar(&self, id: &str, now: DateTime<Utc>) -> Result<()> {
        let previous = self.cache.read().ok().and_then(|c| c.calendars.get(id).cloned());
        let mut entry = previous.clone().unwrap_or_default();
        'attempt: for _ in 0..2 {
            let full = entry.sync_token.is_none();
            let mut events = if full { Vec::new() } else { entry.events.clone() };
            let mut page: Option<String> = None;
            for _ in 0..MAX_PAGES {
                let mut url = self.api_url(&["calendars", id, "events"])?;
                {
                    let mut query = url.query_pairs_mut();
                    query
                        .append_pair("singleEvents", "true")
                        .append_pair("maxResults", "2500");
                    match &entry.sync_token {
                        Some(token) => query.append_pair("syncToken", token),
                        None => query.append_pair("timeMin", &events::initial_window(now).to_rfc3339()),
                    };
                    if let Some(page) = &page {
                        query.append_pair("pageToken", page);
                    }
                }
                let (status, body) = self.api(url).await?;
                if status == StatusCode::GONE {
                    // Jeton de synchronisation périmé : on repart d'un cache vide.
                    entry = Default::default();
                    continue 'attempt;
                }
                if !status.is_success() {
                    return Err(api_error(status, &body));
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
            .map_err(|e| failed(format!("Google Agenda injoignable : {e}")))?;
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
        let text = response.text().await.map_err(|e| failed(e.to_string()))?;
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

    /// Met à jour le cache de tous les agendas affichés et de toutes les adresses iCal.
    pub async fn sync(&self, now: DateTime<Utc>) -> Result<Value> {
        let _running = self.syncing.lock().await;
        let config = self.config_snapshot();
        let mut errors = Vec::new();
        if config.connected() {
            for calendar in config.selected_calendars() {
                if let Err(e) = self.sync_calendar(&calendar.id, now).await {
                    errors.push(json!({ "calendar": calendar.name, "message": message(e) }));
                    // Compte déconnecté (accès révoqué) : inutile d'insister sur les suivants.
                    if !self.config_snapshot().connected() {
                        break;
                    }
                }
            }
        }
        for feed in &config.feeds {
            if let Err(e) = self.sync_feed(feed, now).await {
                errors.push(json!({ "calendar": feed.name, "message": message(e) }));
            }
        }
        // Agendas décochés ou retirés : leur cache part.
        let config = self.config_snapshot();
        let ok = errors.is_empty();
        self.update_cache(|cache| {
            let before = (cache.calendars.len(), cache.feeds.len());
            cache
                .calendars
                .retain(|id, _| config.selected_calendars().any(|c| c.id == *id));
            cache.feeds.retain(|id, _| config.feeds.iter().any(|f| f.id == *id));
            let removed = before != (cache.calendars.len(), cache.feeds.len());
            if ok {
                cache.last_sync = Some(now.to_rfc3339());
            }
            removed || ok
        });
        let last_sync = self.cache.read().ok().and_then(|c| c.last_sync.clone());
        Ok(json!({ "lastSync": last_sync, "errors": errors, "connected": config.connected() }))
    }

    /// Évènements du cache qui chevauchent `[from, to)`, du plus tôt au plus tard.
    pub fn events(&self, from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<CalendarEvent> {
        let config = self.config_snapshot();
        let Ok(cache) = self.cache.read() else {
            return Vec::new();
        };
        let mut out = Vec::new();
        for calendar in config.selected_calendars() {
            let Some(entry) = cache.calendars.get(&calendar.id) else {
                continue;
            };
            for event in entry.events.iter().filter(|e| events::overlaps(e, from, to)) {
                let reminders = event
                    .reminders
                    .clone()
                    .unwrap_or_else(|| entry.default_reminders.clone());
                out.push(resolved(
                    "google",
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
                out.push(resolved("ical", &feed.id, &feed.name, None, event, reminders));
            }
        }
        out.sort_by_cached_key(|e| (events::instant(&e.start), e.id.clone()));
        out
    }
}

fn resolved(
    source: &'static str,
    calendar_id: &str,
    calendar_name: &str,
    color: Option<String>,
    event: &CachedEvent,
    reminders: Vec<u32>,
) -> CalendarEvent {
    CalendarEvent {
        id: format!("{source}:{calendar_id}:{}", event.id),
        source,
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
        let mut current = self
            .config
            .write()
            .map_err(|_| failed("configuration Google Agenda indisponible"))?;
        let next = GoogleCalendarConfig::from_input(input, &current)?;
        let stored = serde_json::to_value(&next).map_err(|e| failed(e.to_string()))?;
        if !next.connected() {
            // Autre client : le jeton d'accès de l'ancien ne doit plus servir.
            if let Ok(mut access) = self.access.try_lock() {
                *access = None;
            }
        }
        *current = next;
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
        if let (Ok(restored), Ok(mut current)) = (serde_json::from_value::<Cache>(cache), self.cache.write()) {
            *current = restored;
        }
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        let value = match action {
            "connect" => self.connect().await?,
            "cancel_connect" => {
                self.cancel_connect();
                Value::Null
            }
            "disconnect" => self.disconnect().await?,
            "calendars" => self.refresh_calendars().await?,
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
