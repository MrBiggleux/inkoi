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
use inkoi_core::notion::api;

/// Résultats de recherche au plus (20 requêtes de 100).
const MAX_SEARCH: usize = 2000;
/// Blocs lus au plus pour retrouver la page d'un élément rangé dans un bloc (colonne, bascule…).
const MAX_BLOCK_LOOKUPS: usize = 300;
/// Profondeur au plus d'une remontée de blocs (colonnes dans des bascules…).
const MAX_BLOCK_DEPTH: usize = 8;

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
                .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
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
        resolve_block_parents(&client, &mut items).await;
        Ok(json!({ "items": items, "truncated": cursor.is_some() }))
    }
}

/// Élément rangé dans un bloc (base incorporée dans une colonne ou une bascule, page créée sous
/// une liste) : son parent devient la page (ou la base) qui contient ce bloc, pour que l'arbre le
/// montre à sa place. Une lecture par bloc distinct, mise en cache et plafonnée ; un bloc illisible
/// laisse l'élément à la racine, comme avant.
async fn resolve_block_parents(client: &dyn NotionApi, items: &mut [Value]) {
    let mut cache: HashMap<String, Option<String>> = HashMap::new();
    let mut lookups = 0;
    for item in items.iter_mut() {
        let Some(map) = item.as_object_mut() else { continue };
        let block = map
            .remove("parentType")
            .filter(|t| t == "block_id")
            .and_then(|_| map.get("parentId").and_then(Value::as_str).map(str::to_owned));
        let Some(block) = block else { continue };
        let mut visited = Vec::new();
        let mut current = block;
        let found = loop {
            if let Some(known) = cache.get(&current) {
                break known.clone();
            }
            if visited.len() >= MAX_BLOCK_DEPTH || lookups >= MAX_BLOCK_LOOKUPS {
                break None;
            }
            lookups += 1;
            visited.push(current.clone());
            let Ok(object) = client.get(&format!("/v1/blocks/{current}")).await else {
                break None;
            };
            match parent_ref(&object["parent"]) {
                Some(("block_id", id)) => current = id.to_owned(),
                Some((_, id)) => break Some(id.to_owned()),
                None => break None,
            }
        };
        for block in visited {
            cache.insert(block, found.clone());
        }
        if let Some(found) = found {
            map.insert("parentId".into(), found.into());
        }
    }
}

/// Type et identifiant d'un objet `parent` de Notion (`None` à la racine de l'espace).
fn parent_ref(parent: &Value) -> Option<(&str, &str)> {
    let kind = parent["type"].as_str()?;
    let id = match kind {
        "page_id" | "data_source_id" | "database_id" | "block_id" => parent[kind].as_str()?,
        _ => return None,
    };
    Some((kind, id))
}

/// Résultat de recherche pour l'arbre de l'interface.
fn item(result: &Value) -> Option<Value> {
    let object = result["object"].as_str()?;
    if result["in_trash"] == true || result["archived"] == true {
        return None;
    }
    let id = result["id"].as_str()?;
    let parent = &result["parent"];
    // Une source de données a pour parent sa base ; la page qui contient la base est dans
    // `database_parent` (API 2025-09-03) : c'est elle qui range la base dans l'arbre.
    let placed = if object == "data_source" {
        &result["database_parent"]
    } else {
        parent
    };
    let (parent_type, parent_id) = parent_ref(placed).unzip();
    let (title, page_id, database_id) = match object {
        "page" => (api::page_title(result), inkoi_core::notion::page_id(id), None),
        "data_source" => {
            let database = parent["database_id"].as_str().unwrap_or(id);
            (
                api::plain(&result["title"]),
                inkoi_core::notion::page_id(database),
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
        "icon": api::emoji_icon(&result["icon"]),
        "parentId": parent_id,
        // Retiré par `resolve_block_parents`, qui remonte un bloc jusqu'à sa page.
        "parentType": parent_type,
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
