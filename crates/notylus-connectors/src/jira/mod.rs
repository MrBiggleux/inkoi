//! Connecteur Jira : affiche des tickets à partir de leur clé ou de leur adresse.
//!
//! Fonctionne avec Jira Cloud (e-mail + jeton d'API) et Jira Server / Data Center
//! auto-hébergé (jeton d'accès personnel, identifiant + mot de passe, ou lecture anonyme).
//! L'API REST v2, commune aux deux, sert pour les tickets ; la recherche passe par
//! `/rest/api/3/search/jql` sur Cloud (l'ancienne recherche y est retirée).

mod board;
mod config;
mod issue;
mod mentions;
mod refs;
mod search;

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::Duration;

use async_trait::async_trait;
use reqwest::{StatusCode, Url};
use serde_json::{json, Value};

pub use board::{BoardColumn, JiraBoard, JiraBoardInfo, Sprint};
pub use config::{guess_deployment, normalize_base_url, Deployment, JiraAuth, JiraConfig, JiraSite};
pub use issue::JiraIssue;
pub use refs::{key_from_url, parse_key, url_belongs_to};
pub use search::{IssueList, JiraFilter};

use crate::{ActionSpec, Connector, ConnectorError, ConnectorManifest, Permission, Result};

const MAX_RESULTS: u64 = 20;
/// Clés par requête groupée : bien au-delà des tickets d'une page, sous la limite de Jira Cloud.
const BATCH_SIZE: usize = 100;

pub struct JiraConnector {
    manifest: ConnectorManifest,
    client: reqwest::Client,
    config: RwLock<JiraConfig>,
    /// Utilisateur connecté de chaque site (mentions), lu une fois.
    me: RwLock<HashMap<String, mentions::Me>>,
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

impl JiraConnector {
    pub fn new() -> Self {
        let site_id = json!({ "type": "string", "description": "Identifiant du site ; le premier site par défaut" });
        Self {
            manifest: ConnectorManifest {
                id: "jira".into(),
                name: "Jira".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Affiche les tickets Jira (Cloud ou auto-hébergé) à partir de leur clé ou de leur adresse"
                    .into(),
                permissions: vec![Permission::Network {
                    hosts: vec!["*".into()],
                }],
                actions: vec![
                    action(
                        "get_issue",
                        "Ticket",
                        "Détails d'un ticket à partir de sa clé (PROJ-123)",
                        json!({ "type": "object", "required": ["key"], "properties": { "key": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "get_issues",
                        "Tickets",
                        "Détails de plusieurs tickets d'un même site en une requête JQL (`key in (…)`) ; les tickets introuvables sont omis",
                        json!({ "type": "object", "required": ["keys"], "properties": { "keys": { "type": "array", "items": { "type": "string" } }, "siteId": site_id } }),
                    ),
                    action(
                        "resolve",
                        "Référence",
                        "Détails d'un ticket à partir d'une clé ou d'une adresse Jira",
                        json!({ "type": "object", "required": ["reference"], "properties": { "reference": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "search",
                        "Recherche",
                        "Tickets correspondant à un texte ou une clé ; récents si le texte est vide",
                        json!({ "type": "object", "properties": { "query": { "type": "string" }, "siteId": site_id, "limit": { "type": "integer", "maximum": MAX_RESULTS } } }),
                    ),
                    action(
                        "query",
                        "Liste",
                        "Tickets d'une requête JQL ou d'un filtre enregistré, par pages de 100",
                        json!({ "type": "object", "properties": { "jql": { "type": "string" }, "filterId": { "type": "string" }, "siteId": site_id, "limit": { "type": "integer", "maximum": search::MAX_ISSUES } } }),
                    ),
                    action(
                        "filters",
                        "Filtres",
                        "Filtres favoris et enregistrés visibles par ce compte",
                        json!({ "type": "object", "properties": { "siteId": site_id } }),
                    ),
                    action(
                        "boards",
                        "Tableaux",
                        "Tableaux Scrum et Kanban d'un projet",
                        json!({ "type": "object", "properties": { "project": { "type": "string" }, "siteId": site_id } }),
                    ),
                    action(
                        "board",
                        "Tableau",
                        "Colonnes et tickets d'un tableau (sprint actif pour Scrum)",
                        json!({ "type": "object", "required": ["boardId"], "properties": { "boardId": { "type": "integer" }, "siteId": site_id } }),
                    ),
                    action(
                        "mentions",
                        "Mentions",
                        "Tickets en cours où l'utilisateur est mentionné (description ou commentaires)",
                        json!({ "type": "object", "properties": { "siteId": site_id } }),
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
            config: RwLock::new(JiraConfig::default()),
            me: RwLock::default(),
        }
    }

    fn sites(&self) -> Vec<JiraSite> {
        self.config.read().map(|c| c.sites.clone()).unwrap_or_default()
    }

    /// Site demandé, ou le premier configuré.
    fn site(&self, id: Option<&str>) -> Result<JiraSite> {
        let sites = self.sites();
        let site = match id {
            Some(id) => sites.iter().find(|s| s.id == id),
            None => sites.first(),
        };
        site.cloned().ok_or_else(|| {
            failed(if sites.is_empty() {
                "aucun site Jira configuré : ajoutez-en un dans Réglages → Connecteurs".to_string()
            } else {
                format!("site Jira inconnu : {}", id.unwrap_or_default())
            })
        })
    }

    /// Requête GET : renvoie le statut et le corps, et n'échoue que si Jira est injoignable.
    async fn send(&self, site: &JiraSite, path: &str, query: &[(&str, &str)]) -> Result<(StatusCode, Value)> {
        let mut url = Url::parse(&format!("{}{path}", site.base_url)).map_err(|e| failed(e.to_string()))?;
        url.query_pairs_mut().extend_pairs(query);
        let mut request = self.client.get(url).header(reqwest::header::ACCEPT, "application/json");
        request = match &site.auth {
            JiraAuth::None => request,
            JiraAuth::Basic { username, token } => request.basic_auth(username, Some(token)),
            JiraAuth::Bearer { token } => request.bearer_auth(token),
        };
        let response = request
            .send()
            .await
            .map_err(|e| failed(format!("Jira injoignable ({}) : {e}", site.base_url)))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        Ok((status, body))
    }

    async fn get(&self, site: &JiraSite, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        let (status, body) = self.send(site, path, query).await?;
        if status.is_success() {
            return Ok(body);
        }
        Err(http_error(site, status, &body))
    }

    pub async fn issue(&self, site: &JiraSite, key: &str) -> Result<JiraIssue> {
        let path = format!("/rest/api/2/issue/{key}");
        let json = self
            .get(site, &path, &[("fields", issue::ISSUE_FIELDS)])
            .await
            .map_err(|e| match e {
                ConnectorError::Failed(m) if m.starts_with("introuvable") => {
                    let hint = if site.auth.is_anonymous() {
                        " (connectez-vous pour voir les projets privés)"
                    } else {
                        ""
                    };
                    failed(format!("ticket {key} introuvable ou invisible pour ce compte{hint}"))
                }
                other => other,
            })?;
        JiraIssue::from_json(&json, site).ok_or_else(|| failed("réponse de Jira inattendue"))
    }

    /// Clé (`PROJ-123`) ou adresse d'un ticket. Une adresse choisit d'elle-même son site.
    pub async fn resolve(&self, reference: &str, site_id: Option<&str>) -> Result<JiraIssue> {
        let reference = reference.trim();
        if let Ok(url) = Url::parse(reference) {
            let key = key_from_url(&url).ok_or_else(|| failed("cette adresse ne désigne pas un ticket Jira"))?;
            let site = self
                .sites()
                .into_iter()
                .find(|s| url_belongs_to(&url, &s.base_url))
                .ok_or_else(|| {
                    failed(format!(
                        "le site Jira {} n'est pas configuré : ajoutez-le dans Réglages → Connecteurs",
                        url.host_str().unwrap_or_default()
                    ))
                })?;
            return self.issue(&site, &key).await;
        }
        let key = parse_key(reference)
            .ok_or_else(|| failed(format!("« {reference} » n'est ni une clé de ticket ni une adresse")))?;
        self.issue(&self.site(site_id)?, &key).await
    }

    /// Tickets d'un même site en une requête JQL par lot de [`BATCH_SIZE`] clés, dans l'ordre
    /// des clés demandées. Les tickets supprimés ou invisibles pour ce compte sont omis.
    pub async fn issues(&self, requested: &[String], site_id: Option<&str>) -> Result<Vec<JiraIssue>> {
        let site = self.site(site_id)?;
        let mut keys: Vec<String> = Vec::with_capacity(requested.len());
        for key in requested.iter().filter_map(|k| parse_key(k)) {
            if !keys.contains(&key) {
                keys.push(key);
            }
        }
        let mut found = Vec::with_capacity(requested.len());
        for chunk in keys.chunks(BATCH_SIZE) {
            found.extend(self.issues_batch(&site, chunk).await?);
        }
        found.sort_by_key(|issue: &JiraIssue| keys.iter().position(|k| *k == issue.key));
        Ok(found)
    }

    async fn issues_batch(&self, site: &JiraSite, keys: &[String]) -> Result<Vec<JiraIssue>> {
        let mut keys = keys.to_vec();
        // Jira Cloud refuse toute la requête si une clé n'existe pas (ou est invisible) : les clés
        // citées dans l'erreur sont retirées et la requête relancée une fois.
        for attempt in 0..2 {
            if keys.is_empty() {
                return Ok(Vec::new());
            }
            let jql = format!("key in ({}) ORDER BY key", keys.join(", "));
            let limit = keys.len().to_string();
            let mut params = vec![
                ("jql", jql.as_str()),
                ("maxResults", limit.as_str()),
                ("fields", issue::ISSUE_FIELDS),
            ];
            let path = match site.deployment {
                Deployment::Cloud => "/rest/api/3/search/jql",
                Deployment::Server => {
                    // Auto-hébergé : une clé inconnue devient un simple avertissement.
                    params.push(("validateQuery", "warn"));
                    "/rest/api/2/search"
                }
            };
            let (status, body) = self.send(site, path, &params).await?;
            if status.is_success() {
                return Ok(issues_of(&body, site));
            }
            if status == StatusCode::BAD_REQUEST && attempt == 0 {
                let missing = missing_keys(&body);
                if !missing.is_empty() {
                    keys.retain(|k| !missing.contains(k));
                    continue;
                }
            }
            return Err(http_error(site, status, &body));
        }
        Err(failed("Jira refuse la liste des tickets"))
    }

    pub async fn search(&self, query: &str, site_id: Option<&str>, limit: u64) -> Result<Vec<JiraIssue>> {
        let site = self.site(site_id)?;
        let query = query.trim();
        if let Some(key) = parse_key(query) {
            // Une clé exacte : pas besoin de JQL (et pas d'erreur si elle n'existe pas).
            return Ok(self.issue(&site, &key).await.map(|i| vec![i]).unwrap_or_default());
        }
        let jql = search_jql(query, &site);
        let limit = limit.clamp(1, MAX_RESULTS).to_string();
        let params = [
            ("jql", jql.as_str()),
            ("maxResults", limit.as_str()),
            ("fields", issue::SEARCH_FIELDS),
        ];
        let path = match site.deployment {
            Deployment::Cloud => "/rest/api/3/search/jql",
            Deployment::Server => "/rest/api/2/search",
        };
        let json = self.get(&site, path, &params).await?;
        Ok(issues_of(&json, &site))
    }

    /// Vérifie l'adresse puis, s'il y en a, les identifiants.
    pub async fn test(&self, site_id: Option<&str>) -> Result<Value> {
        let site = self.site(site_id)?;
        let info = self.get(&site, "/rest/api/2/serverInfo", &[]).await?;
        let user = if site.auth.is_anonymous() {
            None
        } else {
            let me = self.get(&site, "/rest/api/2/myself", &[]).await?;
            me["displayName"].as_str().map(str::to_owned)
        };
        Ok(json!({
            "serverTitle": info["serverTitle"],
            "version": info["version"],
            "deploymentType": info["deploymentType"],
            "user": user,
        }))
    }
}

/// Message d'erreur lisible pour une réponse HTTP en échec.
fn http_error(site: &JiraSite, status: StatusCode, body: &Value) -> ConnectorError {
    let detail = body["errorMessages"][0]
        .as_str()
        .map(|m| format!(" ({m})"))
        .unwrap_or_default();
    failed(match status {
        StatusCode::UNAUTHORIZED => match site.deployment {
            Deployment::Cloud => {
                "Jira refuse les identifiants : vérifiez l'adresse e-mail et le jeton d'API".to_string()
            }
            Deployment::Server => "Jira refuse les identifiants : vérifiez le jeton d'accès personnel".to_string(),
        },
        StatusCode::FORBIDDEN => format!(
            "accès refusé par Jira{detail} ; après plusieurs échecs, Jira peut exiger une connexion dans le navigateur"
        ),
        StatusCode::NOT_FOUND => format!("introuvable sur {}{detail}", site.name),
        other => format!("Jira a répondu {other}{detail}"),
    })
}

/// Tickets d'une réponse de recherche.
fn issues_of(json: &Value, site: &JiraSite) -> Vec<JiraIssue> {
    json["issues"]
        .as_array()
        .map(|issues| issues.iter().filter_map(|i| JiraIssue::from_json(i, site)).collect())
        .unwrap_or_default()
}

/// Clés citées dans les erreurs JQL de Jira : « An issue with key 'PAY-404' does not exist for
/// field 'key'. », ou « La valeur 'PAY-404' n'existe pas pour le champ 'key'. » selon la langue.
fn missing_keys(body: &Value) -> Vec<String> {
    body["errorMessages"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .flat_map(|message| message.split(['\'', '"', '«', '»', ' ']).filter_map(parse_key))
        .collect()
}

/// JQL d'une recherche libre, bornée comme l'exige Jira Cloud.
fn search_jql(query: &str, site: &JiraSite) -> String {
    let project = site
        .default_project
        .as_ref()
        .map(|p| format!("project = \"{p}\" AND "))
        .unwrap_or_default();
    if query.is_empty() {
        return if site.auth.is_anonymous() {
            format!("{project}updated >= -30d ORDER BY updated DESC")
        } else {
            // Les derniers tickets consultés, comme le menu « Récents » de Jira.
            format!("{project}issue in issueHistory() ORDER BY lastViewed DESC")
        };
    }
    let escaped = query.replace('\\', "\\\\").replace('"', "\\\"");
    format!("{project}text ~ \"{escaped}\" ORDER BY updated DESC")
}

impl Default for JiraConnector {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Connector for JiraConnector {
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
            .map_err(|_| failed("configuration Jira indisponible"))?;
        let next = JiraConfig::from_input(input, &current)?;
        let stored = serde_json::to_value(&next).map_err(|e| failed(e.to_string()))?;
        *current = next;
        Ok(stored)
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        let site_id = input["siteId"].as_str().filter(|s| !s.is_empty());
        let string = |name: &str| {
            input[name]
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| ConnectorError::InvalidInput(format!("`{name}` est requis")))
        };
        let value = match action {
            "get_issue" => {
                let key = parse_key(&string("key")?)
                    .ok_or_else(|| ConnectorError::InvalidInput("clé de ticket invalide".into()))?;
                json!(self.issue(&self.site(site_id)?, &key).await?)
            }
            "get_issues" => {
                let keys: Vec<String> = input["keys"]
                    .as_array()
                    .ok_or_else(|| ConnectorError::InvalidInput("`keys` est requis".into()))?
                    .iter()
                    .filter_map(|k| k.as_str().map(str::to_owned))
                    .collect();
                json!(self.issues(&keys, site_id).await?)
            }
            "resolve" => json!(self.resolve(&string("reference")?, site_id).await?),
            "search" => {
                let query = input["query"].as_str().unwrap_or_default();
                let limit = input["limit"].as_u64().unwrap_or(8);
                json!(self.search(query, site_id, limit).await?)
            }
            "query" => {
                let limit = input["limit"].as_u64().unwrap_or(500) as usize;
                json!(
                    self.query(input["jql"].as_str(), input["filterId"].as_str(), site_id, limit)
                        .await?
                )
            }
            "filters" => json!(self.filters(site_id).await?),
            "boards" => json!(self.boards(input["project"].as_str(), site_id).await?),
            "board" => {
                let id = input["boardId"]
                    .as_u64()
                    .ok_or_else(|| ConnectorError::InvalidInput("`boardId` est requis".into()))?;
                json!(self.board(id, site_id).await?)
            }
            "mentions" => json!(self.mentioned(site_id).await?),
            "test" => self.test(site_id).await?,
            other => return Err(ConnectorError::UnknownAction(other.into())),
        };
        Ok(value)
    }
}

#[cfg(test)]
mod tests;
