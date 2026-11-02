//! Connecteur Notion : importe des pages et des bases partagées avec une intégration interne.
//!
//! Lecture seule : aucune requête n'écrit dans Notion. Le jeton d'intégration est rangé au
//! trousseau du système (champ `token` des réglages, `src-tauri/src/secrets.rs`) ; l'interface ne
//! reçoit que `hasToken`.

mod client;
pub mod fetch;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Value};

pub use client::{is_notion_file, NotionApi, NotionClient, API, MIN_INTERVAL, VERSION};
pub use fetch::{fetch, Fetched, ImportRequest, Progress, Root};

use crate::{invalid_input, ActionSpec, Connector, ConnectorManifest, Error, ErrorCode, Permission, Result};
use notylus_core::notion::api;

/// Résultats de recherche au plus (20 requêtes de 100).
const MAX_SEARCH: usize = 2000;

pub struct NotionConnector {
    manifest: ConnectorManifest,
    http: reqwest::Client,
    base: String,
    token: RwLock<Option<String>>,
    /// Imports en cours : identifiant d'opération → drapeau d'annulation.
    runs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

impl Default for NotionConnector {
    fn default() -> Self {
        Self::new()
    }
}

impl NotionConnector {
    pub fn new() -> Self {
        let action = |id: &str, title: &str, description: &str, input_schema: Value| ActionSpec {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            input_schema,
        };
        Self {
            manifest: ConnectorManifest {
                id: "notion".into(),
                name: "Notion".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Importe les pages et les bases Notion partagées avec votre intégration (lecture seule)"
                    .into(),
                permissions: vec![Permission::Network {
                    hosts: vec![
                        "api.notion.com".into(),
                        "*.amazonaws.com".into(),
                        "file.notion.so".into(),
                    ],
                }],
                actions: vec![
                    action(
                        "test",
                        "Tester la connexion",
                        "Vérifie le jeton et renvoie le nom de l'intégration et de l'espace",
                        json!({ "type": "object", "properties": {} }),
                    ),
                    action(
                        "search",
                        "Pages partagées",
                        "Pages et bases partagées avec l'intégration (titre, icône, parent)",
                        json!({ "type": "object", "properties": { "query": { "type": "string" } } }),
                    ),
                ],
                credentials_from: None,
            },
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(60))
                .user_agent(concat!("Notylus/", env!("CARGO_PKG_VERSION")))
                .build()
                .unwrap_or_default(),
            base: API.into(),
            token: RwLock::new(None),
            runs: Mutex::default(),
        }
    }

    fn token(&self) -> Result<String> {
        self.token.read().ok().and_then(|t| t.clone()).ok_or_else(|| {
            failed("aucun jeton Notion : ajoutez celui de votre intégration dans Réglages › Connecteurs")
        })
    }

    /// Client pour une opération ; `cancel(op_id)` l'interrompt.
    pub fn client(&self, op_id: &str) -> Result<NotionClient> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut runs) = self.runs.lock() {
            runs.insert(op_id.to_owned(), flag.clone());
        }
        Ok(NotionClient::new(self.http.clone(), self.token()?, &self.base, flag))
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

    async fn search(&self, query: &str) -> Result<Value> {
        let client = NotionClient::new(self.http.clone(), self.token()?, &self.base, Arc::default());
        let mut items = Vec::new();
        let mut cursor: Option<String> = None;
        loop {
            let mut body = json!({ "page_size": 100, "query": query });
            if let Some(cursor) = &cursor {
                body["start_cursor"] = cursor.clone().into();
            }
            let page = client.post("/v1/search", body).await?;
            items.extend(page["results"].as_array().into_iter().flatten().filter_map(item));
            cursor = page["next_cursor"].as_str().map(str::to_owned);
            if page["has_more"] != true || cursor.is_none() || items.len() >= MAX_SEARCH {
                break;
            }
        }
        Ok(json!({ "items": items, "truncated": cursor.is_some() }))
    }
}

/// Résultat de recherche pour l'arbre de l'interface.
fn item(result: &Value) -> Option<Value> {
    let object = result["object"].as_str()?;
    if result["in_trash"] == true || result["archived"] == true {
        return None;
    }
    let id = result["id"].as_str()?;
    let parent = &result["parent"];
    let parent_id = match parent["type"].as_str() {
        Some("page_id") => parent["page_id"].as_str(),
        Some("data_source_id") => parent["data_source_id"].as_str(),
        Some("database_id") => parent["database_id"].as_str(),
        Some("block_id") => parent["block_id"].as_str(),
        _ => None,
    };
    let (title, page_id, database_id) = match object {
        "page" => (api::page_title(result), notylus_core::notion::page_id(id), None),
        "data_source" => {
            let database = parent["database_id"].as_str().unwrap_or(id);
            (
                api::plain(&result["title"]),
                notylus_core::notion::page_id(database),
                Some(database),
            )
        }
        _ => return None,
    };
    Some(json!({
        "id": id,
        "object": object,
        "pageId": page_id,
        "databaseId": database_id,
        "title": title,
        "icon": api::icon(&result["icon"]),
        "parentId": parent_id,
        "url": result["url"],
        "lastEdited": result["last_edited_time"],
    }))
}

#[async_trait]
impl Connector for NotionConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        let has_token = self.token.read().map(|t| t.is_some()).unwrap_or(false);
        Some(json!({ "hasToken": has_token }))
    }

    /// `{ token }` remplace le jeton (vide : le garde) ; `{ forget: true }` l'oublie.
    fn configure(&self, input: Value) -> Result<Value> {
        let mut token = self
            .token
            .write()
            .map_err(|_| failed("réglages Notion indisponibles"))?;
        if input["forget"] == true {
            *token = None;
        } else if let Some(next) = input["token"].as_str().map(str::trim).filter(|t| !t.is_empty()) {
            if next.chars().any(char::is_whitespace) {
                return Err(invalid_input("jeton Notion invalide"));
            }
            *token = Some(next.to_owned());
        }
        Ok(json!({ "token": token.clone().unwrap_or_default() }))
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        match action {
            "test" => {
                let client = NotionClient::new(self.http.clone(), self.token()?, &self.base, Arc::default());
                let me = client.get("/v1/users/me").await?;
                Ok(json!({
                    "name": me["name"],
                    "workspace": me["bot"]["workspace_name"],
                }))
            }
            "search" => self.search(input["query"].as_str().unwrap_or_default()).await,
            other => Err(Error::new(ErrorCode::UnknownAction).subject(other)),
        }
    }
}

#[cfg(test)]
mod tests;
