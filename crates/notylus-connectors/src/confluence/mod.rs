//! Connecteur Confluence : pages favorites (« Starred ») et suivies (« Watched »), et cartes
//! de pages à partir de leur adresse.
//!
//! Fonctionne avec Confluence Cloud (e-mail + jeton d'API, les mêmes que pour Jira) et
//! Confluence Server / Data Center (jeton d'accès personnel, identifiant + mot de passe, ou
//! lecture anonyme). Toutes les listes passent par une recherche CQL : `/wiki/rest/api/search`
//! sur Cloud, `/rest/api/content/search` en auto-hébergé ; une requête par liste (pages de 100
//! résultats), jamais une par page.
//!
//! Suivi (#193) : `changes` relit en une requête `id in (…)` toutes les pages suivies d'un site,
//! en marquant celles que l'utilisateur a modifiées lui-même ; `watch` et `unwatch` ajoutent ou
//! retirent l'utilisateur des observateurs d'une page dans Confluence (écritures confirmées par
//! l'interface).

mod config;
mod page;
mod refs;

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{StatusCode, Url};
use serde::Serialize;
use serde_json::{json, Value};

pub use config::{normalize_site_url, ConfluenceAuth, ConfluenceConfig, ConfluenceSite};
pub use page::{user_ids, ConfluencePage, Space};
pub use refs::{page_from_url, parse_page_id, PageRef};

use crate::jira::{url_belongs_to, Deployment, JiraAuth};
use crate::{ActionSpec, Connector, ConnectorError, ConnectorManifest, Permission, Result};

/// Résultats demandés par requête : bien au-delà des favoris d'une personne.
pub const PAGE_SIZE: usize = 100;
/// Plafond d'une liste, quelle que soit la demande.
pub const MAX_PAGES: usize = 1000;
/// Identifiants par requête `id in (…)`.
const BATCH_SIZE: usize = 100;

/// CQL des pages favorites et suivies, les plus récemment modifiées d'abord.
pub const FAVOURITES_CQL: &str = "favourite = currentUser() and type in (page, blogpost) order by lastmodified desc";
pub const WATCHED_CQL: &str = "watcher = currentUser() and type in (page, blogpost) order by lastmodified desc";

/// Résultat d'une liste : les pages, et s'il en reste au-delà du plafond demandé.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageList {
    pub pages: Vec<ConfluencePage>,
    pub truncated: bool,
}

pub struct ConfluenceConnector {
    manifest: ConnectorManifest,
    client: reqwest::Client,
    config: RwLock<ConfluenceConfig>,
    /// Identifiants de l'utilisateur connecté, par site, lus une fois (`/user/current`).
    me: RwLock<HashMap<String, Vec<String>>>,
}

fn failed(message: impl Into<String>) -> ConnectorError {
    ConnectorError::Failed(message.into())
}

fn action(id: &str, title: &str, description: &str, input_schema: Value) -> ActionSpec {
    ActionSpec {
        id: id.into(),
        title: title.into(),
        description: description.into(),
        input_schema,
    }
}

/// Texte CQL entre guillemets.
fn quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

impl ConfluenceConnector {
    pub fn new() -> Self {
        let site_id = json!({ "type": "string", "description": "Identifiant du site ; le premier site par défaut" });
        let limit = json!({ "type": "integer", "maximum": MAX_PAGES });
        Self {
            manifest: ConnectorManifest {
                id: "confluence".into(),
                name: "Confluence".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Pages Confluence favorites et suivies (Cloud ou auto-hébergé), et cartes de pages".into(),
                permissions: vec![Permission::Network {
                    hosts: vec!["*".into()],
                }],
                actions: vec![
                    action(
                        "favourites",
                        "Pages favorites",
                        "Pages et billets marqués comme favoris (« Starred ») par l'utilisateur",
                        json!({ "type": "object", "properties": { "siteId": site_id, "limit": limit } }),
                    ),
                    action(
                        "watched",
                        "Pages suivies",
                        "Pages et billets suivis (« Watched ») par l'utilisateur",
                        json!({ "type": "object", "properties": { "siteId": site_id, "limit": limit } }),
                    ),
                    action(
                        "get_pages",
                        "Pages",
                        "Plusieurs pages d'un même site en une requête CQL (`id in (…)`) ; les pages introuvables sont omises",
                        json!({ "type": "object", "required": ["ids"], "properties": { "ids": { "type": "array", "items": { "type": "string" } }, "siteId": site_id } }),
                    ),
                    action(
                        "resolve",
                        "Adresse",
                        "Page désignée par une adresse Confluence ; l'adresse choisit son site",
                        json!({ "type": "object", "required": ["reference"], "properties": { "reference": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "changes",
                        "Modifications",
                        "Dernière version de pages suivies, en une requête CQL `id in (…) and lastmodified >= …` ; chaque page dit si l'utilisateur l'a modifiée lui-même (`byMe`)",
                        json!({ "type": "object", "required": ["ids"], "properties": { "ids": { "type": "array", "items": { "type": "string" } }, "since": { "type": "string", "description": "Date AAAA-MM-JJ : seules les pages modifiées depuis ce jour" }, "siteId": site_id } }),
                    ),
                    action(
                        "watch",
                        "Suivre dans Confluence",
                        "Ajoute l'utilisateur aux observateurs d'une page (écriture dans Confluence)",
                        json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "unwatch",
                        "Ne plus suivre dans Confluence",
                        "Retire l'utilisateur des observateurs d'une page (écriture dans Confluence)",
                        json!({ "type": "object", "required": ["id"], "properties": { "id": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "test",
                        "Tester la connexion",
                        "Vérifie l'adresse et les identifiants d'un site",
                        json!({ "type": "object", "properties": { "siteId": site_id } }),
                    ),
                ],
            },
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(15))
                .user_agent(concat!("Notylus/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_default(),
            config: RwLock::new(ConfluenceConfig::default()),
            me: RwLock::default(),
        }
    }

    fn sites(&self) -> Vec<ConfluenceSite> {
        self.config.read().map(|c| c.sites.clone()).unwrap_or_default()
    }

    /// Site demandé, ou le premier configuré.
    fn site(&self, id: Option<&str>) -> Result<ConfluenceSite> {
        let sites = self.sites();
        let site = match id {
            Some(id) => sites.iter().find(|s| s.id == id),
            None => sites.first(),
        };
        site.cloned().ok_or_else(|| {
            failed(if sites.is_empty() {
                "aucun site Confluence configuré : ajoutez-en un dans Réglages → Connecteurs".to_string()
            } else {
                format!("site Confluence inconnu : {}", id.unwrap_or_default())
            })
        })
    }

    /// Requête vers l'API du site (`path` relatif à `…/rest/api`) : renvoie le statut et le
    /// corps, et n'échoue que si Confluence est injoignable.
    async fn send(
        &self,
        method: reqwest::Method,
        site: &ConfluenceSite,
        path: &str,
        query: &[(&str, &str)],
    ) -> Result<(StatusCode, Value)> {
        let mut url = Url::parse(&format!("{}{path}", site.api())).map_err(|e| failed(e.to_string()))?;
        url.query_pairs_mut().extend_pairs(query);
        let mut request = self
            .client
            .request(method, url)
            .header(reqwest::header::ACCEPT, "application/json")
            // Écritures (suivi) : protection XSRF de Confluence, sans effet sur les lectures.
            .header("X-Atlassian-Token", "no-check");
        request = match &site.auth {
            JiraAuth::None => request,
            JiraAuth::Basic { username, token } => request.basic_auth(username, Some(token)),
            JiraAuth::Bearer { token } => request.bearer_auth(token),
        };
        let response = request
            .send()
            .await
            .map_err(|e| failed(format!("Confluence injoignable ({}) : {e}", site.base_url)))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        Ok((status, body))
    }

    async fn get(&self, site: &ConfluenceSite, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        let (status, body) = self.send(reqwest::Method::GET, site, path, query).await?;
        if status.is_success() {
            return Ok(body);
        }
        Err(http_error(site, status, &body))
    }

    /// Pages d'une requête CQL, par pages de [`PAGE_SIZE`] jusqu'à `limit` : `cursor` (Cloud)
    /// ou `start` (auto-hébergé), lus dans `_links.next`. Renvoie aussi s'il en restait.
    pub async fn search(&self, site: &ConfluenceSite, cql: &str, limit: usize) -> Result<(Vec<ConfluencePage>, bool)> {
        let limit = limit.clamp(1, MAX_PAGES);
        let (path, expand) = match site.deployment {
            Deployment::Cloud => ("/search", "content.space,content.version"),
            Deployment::Server => ("/content/search", "space,version"),
        };
        let mut found: Vec<ConfluencePage> = Vec::new();
        let mut next: Vec<(String, String)> = Vec::new();
        loop {
            let size = PAGE_SIZE.min(limit - found.len()).to_string();
            let mut params = vec![("cql", cql), ("limit", size.as_str()), ("expand", expand)];
            params.extend(next.iter().map(|(k, v)| (k.as_str(), v.as_str())));
            let body = self.get(site, path, &params).await?;
            let results = body["results"].as_array().cloned().unwrap_or_default();
            found.extend(results.iter().filter_map(|r| ConfluencePage::from_json(r, site)));
            next = next_page(&body);
            if next.is_empty() || results.is_empty() {
                return Ok((found, false));
            }
            if found.len() >= limit {
                found.truncate(limit);
                return Ok((found, true));
            }
        }
    }

    /// Pages favorites (`favourite`) ou suivies (`watcher`) de l'utilisateur connecté.
    pub async fn list(&self, cql: &str, site_id: Option<&str>, limit: usize) -> Result<PageList> {
        let site = self.site(site_id)?;
        if site.auth.is_anonymous() {
            return Err(failed(
                "les favoris et les pages suivies demandent un compte : ajoutez vos identifiants au site",
            ));
        }
        let (pages, truncated) = self.search(&site, cql, limit).await?;
        Ok(PageList { pages, truncated })
    }

    /// Pages d'un même site en une requête `id in (…)` par lot de [`BATCH_SIZE`], dans l'ordre
    /// demandé. Les pages supprimées ou invisibles pour ce compte sont omises.
    pub async fn pages(&self, requested: &[String], site_id: Option<&str>) -> Result<Vec<ConfluencePage>> {
        let site = self.site(site_id)?;
        let mut ids: Vec<String> = Vec::with_capacity(requested.len());
        for id in requested.iter().filter_map(|id| parse_page_id(id)) {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        let mut found = Vec::with_capacity(ids.len());
        for chunk in ids.chunks(BATCH_SIZE) {
            let cql = format!("id in ({})", chunk.join(", "));
            found.extend(self.search(&site, &cql, chunk.len()).await?.0);
        }
        found.sort_by_key(|page: &ConfluencePage| ids.iter().position(|id| *id == page.id));
        Ok(found)
    }

    /// Page désignée par une adresse (qui choisit son site) ou par son identifiant.
    pub async fn resolve(&self, reference: &str, site_id: Option<&str>) -> Result<ConfluencePage> {
        let reference = reference.trim();
        let (site, page) = match Url::parse(reference) {
            Ok(url) => {
                let page = page_from_url(&url).ok_or_else(|| {
                    failed(
                        "cette adresse ne désigne pas une page Confluence (les liens courts /x/… ne sont pas reconnus)",
                    )
                })?;
                let site = self
                    .sites()
                    .into_iter()
                    .find(|s| url_belongs_to(&url, &s.base_url))
                    .ok_or_else(|| {
                        failed(format!(
                            "le site Confluence {} n'est pas configuré : ajoutez-le dans Réglages → Connecteurs",
                            url.host_str().unwrap_or_default()
                        ))
                    })?;
                (site, page)
            }
            Err(_) => {
                let id = parse_page_id(reference).ok_or_else(|| {
                    failed(format!(
                        "« {reference} » n'est ni une adresse ni un identifiant de page"
                    ))
                })?;
                (self.site(site_id)?, PageRef::Id(id))
            }
        };
        let cql = match &page {
            PageRef::Id(id) => format!("id = {id}"),
            PageRef::Title { space, title } => format!("space = {} and title = {}", quoted(space), quoted(title)),
        };
        let (pages, _) = self.search(&site, &cql, 1).await?;
        pages.into_iter().next().ok_or_else(|| {
            let hint = if site.auth.is_anonymous() {
                " (connectez-vous pour voir les espaces privés)"
            } else {
                ""
            };
            failed(format!("page introuvable ou invisible pour ce compte{hint}"))
        })
    }

    /// Identifiants de l'utilisateur connecté sur un site, lus une fois.
    async fn me(&self, site: &ConfluenceSite) -> Result<Vec<String>> {
        if let Some(ids) = self.me.read().ok().and_then(|m| m.get(&site.id).cloned()) {
            return Ok(ids);
        }
        let ids = user_ids(&self.get(site, "/user/current", &[]).await?);
        if let Ok(mut me) = self.me.write() {
            me.insert(site.id.clone(), ids.clone());
        }
        Ok(ids)
    }

    /// Dernière version des pages suivies d'un site : une requête `id in (…)` par lot de
    /// [`BATCH_SIZE`] pages (une seule en pratique), restreinte aux pages modifiées depuis
    /// `since` (`AAAA-MM-JJ`). Chaque page dit si l'utilisateur l'a modifiée lui-même.
    pub async fn changes(
        &self,
        requested: &[String],
        since: Option<&str>,
        site_id: Option<&str>,
    ) -> Result<Vec<ConfluencePage>> {
        let site = self.site(site_id)?;
        if site.auth.is_anonymous() {
            return Err(failed(
                "le suivi des pages demande un compte : ajoutez vos identifiants au site",
            ));
        }
        let since = match since.map(str::trim).filter(|s| !s.is_empty()) {
            Some(date) if is_date(date) => Some(date),
            Some(date) => return Err(ConnectorError::InvalidInput(format!("date invalide : {date}"))),
            None => None,
        };
        let me = self.me(&site).await?;
        let mut ids: Vec<String> = Vec::new();
        for id in requested.iter().filter_map(|id| parse_page_id(id)) {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        let mut found = Vec::new();
        for chunk in ids.chunks(BATCH_SIZE) {
            let mut cql = format!("id in ({})", chunk.join(", "));
            if let Some(date) = since {
                // Date seule : les heures de CQL suivent le fuseau du compte, pas le nôtre.
                cql.push_str(&format!(" and lastmodified >= \"{date}\""));
            }
            found.extend(self.search(&site, &cql, chunk.len()).await?.0);
        }
        for page in &mut found {
            page.by_me = Some(!me.is_empty() && page.author_ids.iter().any(|id| me.contains(id)));
        }
        Ok(found)
    }

    /// Ajoute (`watch`) ou retire l'utilisateur des observateurs d'une page dans Confluence.
    pub async fn set_watching(&self, id: &str, watching: bool, site_id: Option<&str>) -> Result<()> {
        let site = self.site(site_id)?;
        if site.auth.is_anonymous() {
            return Err(failed("suivre une page dans Confluence demande un compte"));
        }
        let id = parse_page_id(id)
            .ok_or_else(|| ConnectorError::InvalidInput(format!("identifiant de page invalide : {id}")))?;
        let method = if watching {
            reqwest::Method::POST
        } else {
            reqwest::Method::DELETE
        };
        let (status, body) = self
            .send(method, &site, &format!("/user/watch/content/{id}"), &[])
            .await?;
        if status.is_success() {
            return Ok(());
        }
        Err(http_error(&site, status, &body))
    }

    /// Vérifie l'adresse puis, s'il y en a, les identifiants.
    pub async fn test(&self, site_id: Option<&str>) -> Result<Value> {
        let site = self.site(site_id)?;
        if site.auth.is_anonymous() {
            self.get(&site, "/space", &[("limit", "1")]).await?;
            return Ok(json!({ "user": null }));
        }
        let me = self.get(&site, "/user/current", &[]).await?;
        // Des identifiants refusés peuvent donner l'utilisateur anonyme plutôt qu'une erreur.
        if me["type"] == "anonymous" {
            return Err(http_error(&site, StatusCode::UNAUTHORIZED, &Value::Null));
        }
        Ok(json!({ "user": me["displayName"].as_str() }))
    }
}

/// `AAAA-MM-JJ`.
fn is_date(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                *b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

/// Paramètres de la page suivante (`cursor`, `start`) lus dans `_links.next`, sans jamais
/// suivre l'adresse elle-même : la requête reste sur le site configuré.
fn next_page(body: &Value) -> Vec<(String, String)> {
    let Some(next) = body["_links"]["next"].as_str() else {
        return Vec::new();
    };
    let Ok(url) = Url::parse("http://confluence.invalid/").and_then(|base| base.join(next)) else {
        return Vec::new();
    };
    url.query_pairs()
        .filter(|(name, _)| name == "cursor" || name == "start")
        .map(|(name, value)| (name.into_owned(), value.into_owned()))
        .collect()
}

/// Message d'erreur lisible pour une réponse HTTP en échec.
fn http_error(site: &ConfluenceSite, status: StatusCode, body: &Value) -> ConnectorError {
    let detail = body["message"]
        .as_str()
        .or_else(|| body["errorMessages"][0].as_str())
        .map(|m| format!(" ({m})"))
        .unwrap_or_default();
    failed(match status {
        StatusCode::UNAUTHORIZED => match site.deployment {
            Deployment::Cloud => {
                "Confluence refuse les identifiants : vérifiez l'adresse e-mail et le jeton d'API".to_string()
            }
            Deployment::Server => {
                "Confluence refuse les identifiants : vérifiez le jeton d'accès personnel".to_string()
            }
        },
        StatusCode::FORBIDDEN => format!(
            "accès refusé par Confluence{detail} ; après plusieurs échecs, Confluence peut exiger une connexion dans le navigateur"
        ),
        StatusCode::NOT_FOUND => format!("introuvable sur {}{detail} ; vérifiez l'adresse du site", site.name),
        StatusCode::BAD_REQUEST => format!("Confluence refuse la recherche{detail}"),
        other => format!("Confluence a répondu {other}{detail}"),
    })
}

impl Default for ConfluenceConnector {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Connector for ConfluenceConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        Some(self.config.read().map(|c| c.redacted()).unwrap_or_default())
    }

    fn configure(&self, input: Value) -> Result<Value> {
        let mut current = self
            .config
            .write()
            .map_err(|_| failed("configuration Confluence indisponible"))?;
        let next = ConfluenceConfig::from_input(input, &current)?;
        let stored = serde_json::to_value(&next).map_err(|e| failed(e.to_string()))?;
        *current = next;
        Ok(stored)
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        let site_id = input["siteId"].as_str().filter(|s| !s.is_empty());
        let limit = input["limit"].as_u64().unwrap_or(500) as usize;
        let value = match action {
            "favourites" => json!(self.list(FAVOURITES_CQL, site_id, limit).await?),
            "watched" => json!(self.list(WATCHED_CQL, site_id, limit).await?),
            "get_pages" => {
                let ids: Vec<String> = input["ids"]
                    .as_array()
                    .ok_or_else(|| ConnectorError::InvalidInput("`ids` est requis".into()))?
                    .iter()
                    .filter_map(|id| id.as_str().map(str::to_owned))
                    .collect();
                json!(self.pages(&ids, site_id).await?)
            }
            "resolve" => {
                let reference = input["reference"]
                    .as_str()
                    .ok_or_else(|| ConnectorError::InvalidInput("`reference` est requis".into()))?;
                json!(self.resolve(reference, site_id).await?)
            }
            "changes" => {
                let ids: Vec<String> = input["ids"]
                    .as_array()
                    .ok_or_else(|| ConnectorError::InvalidInput("`ids` est requis".into()))?
                    .iter()
                    .filter_map(|id| id.as_str().map(str::to_owned))
                    .collect();
                json!(self.changes(&ids, input["since"].as_str(), site_id).await?)
            }
            "watch" | "unwatch" => {
                let id = input["id"]
                    .as_str()
                    .ok_or_else(|| ConnectorError::InvalidInput("`id` est requis".into()))?;
                self.set_watching(id, action == "watch", site_id).await?;
                json!({ "watching": action == "watch" })
            }
            "test" => self.test(site_id).await?,
            other => return Err(ConnectorError::UnknownAction(other.into())),
        };
        Ok(value)
    }
}

#[cfg(test)]
mod tests;
