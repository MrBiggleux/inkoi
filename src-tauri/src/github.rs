//! GitHub hors ligne (C3.2) : lectures relues du cache sans réseau, écritures mises en attente
//! puis rejouées. La règle (clés, conflits, rejeu) est dans `inkoi_connectors::github_offline` ;
//! ce module la branche sur le registre des connecteurs et sur la base (`db.rs`).

use std::sync::Arc;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use inkoi_connectors::github_offline::{
    self, cache_key, fresh_enough, is_offline, FlushReport, Outbox, Remote, QUEUED_ACTIONS,
};
use inkoi_connectors::{Connector, Error as ConnectorError, ErrorCode, Result as ConnectorResult};
use inkoi_core::offline::{OutboxItem, OutboxStatus};
use inkoi_core::pool::Database;
use inkoi_core::SqliteStore;
use serde::Serialize;
use serde_json::Value;
use tauri::State;

use crate::db;
use crate::error::Result as CmdResult;
use crate::AppState;

pub const GITHUB: &str = "github";

/// Un seul rejeu à la fois (retour du réseau et bouton « Envoyer » peuvent se croiser).
static FLUSHING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Compte visé par une demande : celui qu'elle nomme, sinon le premier configuré (comme le
/// connecteur).
fn account_of(connector: &dyn Connector, input: &Value) -> Option<String> {
    if let Some(id) = input["accountId"].as_str().filter(|s| !s.is_empty()) {
        return Some(id.to_owned());
    }
    connector.config()?["accounts"][0]["id"].as_str().map(str::to_owned)
}

/// Lecture, depuis GitHub ou, sans réseau, depuis la dernière réponse gardée.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubRead {
    pub value: Value,
    /// Date de la réponse (maintenant, ou celle du cache).
    pub fetched_at: DateTime<Utc>,
    /// Réponse du cache : le réseau manquait.
    pub offline: bool,
}

#[tauri::command]
pub async fn github_read(state: State<'_, AppState>, action: String, input: Value) -> CmdResult<GitHubRead> {
    let connector = state.connectors.read().await.get_enabled(GITHUB)?;
    let key = cache_key(&action, &input).ok_or_else(|| ConnectorError::invalid_input("action").detail(&action))?;
    let account = account_of(connector.as_ref(), &input);
    // Lecture coûteuse (statistiques) : la réponse gardée de moins d'une heure suffit.
    if let Some(account) = account.clone() {
        if github_offline::MAX_AGE.iter().any(|(a, _)| *a == action) {
            let cached_key = key.clone();
            if let Some(cached) = db::read(&state, move |s| s.cache_get(GITHUB, &account, &cached_key)).await? {
                let age = (Utc::now() - cached.fetched_at).num_seconds();
                if fresh_enough(&action, &cached.value, age) {
                    return Ok(GitHubRead {
                        value: cached.value,
                        fetched_at: cached.fetched_at,
                        offline: false,
                    });
                }
            }
        }
    }
    match connector.invoke(&action, input).await {
        Ok(value) => {
            let now = Utc::now();
            if let Some(account) = account {
                let kept = value.clone();
                // Le cache sert hors ligne : une écriture ratée ne gâche pas la lecture.
                let _ = db::write(&state, move |s| Ok(s.cache_put(GITHUB, &account, &key, &kept, now)?)).await;
            }
            Ok(GitHubRead {
                value,
                fetched_at: now,
                offline: false,
            })
        }
        Err(error) if is_offline(&error) => {
            let Some(account) = account else {
                return Err(error.into());
            };
            match db::read(&state, move |s| s.cache_get(GITHUB, &account, &key)).await? {
                Some(cached) => Ok(GitHubRead {
                    value: cached.value,
                    fetched_at: cached.fetched_at,
                    offline: true,
                }),
                None => Err(error.into()),
            }
        }
        Err(error) => Err(error.into()),
    }
}

/// Écriture envoyée, ou mise en attente faute de réseau.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubWrite {
    pub value: Option<Value>,
    pub queued: Option<OutboxItem>,
}

/// `base` : valeurs du serveur que l'utilisateur avait sous les yeux (modifier une issue), pour
/// la règle de conflit du rejeu.
#[tauri::command]
pub async fn github_write(
    state: State<'_, AppState>,
    action: String,
    input: Value,
    base: Option<Value>,
) -> CmdResult<GitHubWrite> {
    let connector = state.connectors.read().await.get_enabled(GITHUB)?;
    let account = account_of(connector.as_ref(), &input);
    match connector.invoke(&action, input.clone()).await {
        Ok(value) => Ok(GitHubWrite {
            value: Some(value),
            queued: None,
        }),
        Err(error) if is_offline(&error) && QUEUED_ACTIONS.contains(&action.as_str()) => {
            let Some(account) = account else {
                return Err(error.into());
            };
            let item = db::write(&state, move |s| {
                Ok(s.outbox_push(GITHUB, &account, &action, &input, base.as_ref(), Utc::now())?)
            })
            .await?;
            Ok(GitHubWrite {
                value: None,
                queued: Some(item),
            })
        }
        Err(error) => Err(error.into()),
    }
}

/// Modifications en attente, en conflit ou en échec, dans l'ordre où elles ont été faites.
#[tauri::command]
pub async fn github_outbox(state: State<'_, AppState>) -> CmdResult<Vec<OutboxItem>> {
    db::read(&state, |s| s.outbox_list(GITHUB)).await
}

struct RegistryRemote(Arc<dyn Connector>);

#[async_trait]
impl Remote for RegistryRemote {
    async fn invoke(&self, action: &str, input: Value) -> ConnectorResult<Value> {
        self.0.invoke(action, input).await
    }
}

/// La file dans la base de l'application, écrite hors du fil de l'interface.
struct DbOutbox(Arc<Database>);

impl DbOutbox {
    async fn with<T: Send + 'static>(
        &self,
        f: impl FnOnce(&SqliteStore) -> inkoi_core::Result<T> + Send + 'static,
    ) -> ConnectorResult<T> {
        let db = self.0.clone();
        let failed = |e: String| ConnectorError::new(ErrorCode::Failed).detail(e);
        tauri::async_runtime::spawn_blocking(move || {
            let store = db.writer().lock().map_err(|e| e.to_string())?;
            f(&store).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| failed(e.to_string()))?
        .map_err(failed)
    }
}

#[async_trait]
impl Outbox for DbOutbox {
    async fn pending(&self) -> ConnectorResult<Vec<OutboxItem>> {
        let items = self.with(|s| s.outbox_list(GITHUB)).await?;
        Ok(items
            .into_iter()
            .filter(|i| i.status == OutboxStatus::Pending)
            .collect())
    }

    async fn remove(&self, id: i64) -> ConnectorResult<()> {
        self.with(move |s| s.outbox_remove(id).map(|_| ())).await
    }

    async fn mark(
        &self,
        id: i64,
        status: OutboxStatus,
        error: Option<Value>,
        server: Option<Value>,
    ) -> ConnectorResult<()> {
        // Erreur gardée dans la forme de l'application (`connectorIssueNotFound`…), que l'interface
        // traduit comme celle d'une commande.
        let error = error.map(app_error);
        self.with(move |s| s.outbox_mark(id, status, error.as_ref(), server.as_ref(), Utc::now()))
            .await
    }

    async fn replace(&self, id: i64, input: Value, base: Option<Value>) -> ConnectorResult<()> {
        self.with(move |s| s.outbox_replace(id, &input, base.as_ref(), Utc::now()))
            .await
    }
}

/// Erreur du connecteur (sérialisée par le rejeu) convertie en erreur de l'application.
fn app_error(error: Value) -> Value {
    match serde_json::from_value::<ConnectorError>(error.clone()) {
        Ok(e) => serde_json::to_value(crate::error::Error::from(e)).unwrap_or(error),
        Err(_) => error,
    }
}

/// Rejoue les modifications en attente (retour du réseau, ou à la demande).
#[tauri::command]
pub async fn github_outbox_flush(state: State<'_, AppState>) -> CmdResult<FlushReport> {
    let _guard = FLUSHING.lock().await;
    let connector = state.connectors.read().await.get_enabled(GITHUB)?;
    let report = github_offline::replay(&RegistryRemote(connector), &DbOutbox(state.db.clone())).await?;
    Ok(report)
}

/// Choix de l'utilisateur pour une modification en conflit ou en échec.
#[derive(Debug, Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OutboxChoice {
    /// Réessayer telle quelle (échec passager, droits rétablis).
    Retry,
    /// Appliquer quand même : les valeurs du serveur vues au conflit deviennent la base.
    Force,
    /// Abandonner la modification.
    Discard,
}

#[tauri::command]
pub async fn github_outbox_resolve(state: State<'_, AppState>, id: i64, choice: OutboxChoice) -> CmdResult<()> {
    db::write(&state, move |s| {
        let Some(item) = s.outbox_get(id)? else {
            return Ok(());
        };
        match choice {
            OutboxChoice::Discard => {
                s.outbox_remove(id)?;
            }
            OutboxChoice::Retry => s.outbox_replace(id, &item.input, item.base.as_ref(), Utc::now())?,
            OutboxChoice::Force => {
                let base = merged_base(item.base.as_ref(), item.server.as_ref());
                s.outbox_replace(id, &item.input, base.as_ref(), Utc::now())?;
            }
        }
        Ok(())
    })
    .await
}

/// Base d'une modification appliquée quand même : les valeurs du serveur remplacent celles de
/// départ pour les champs en conflit.
fn merged_base(base: Option<&Value>, server: Option<&Value>) -> Option<Value> {
    let mut merged = base.and_then(Value::as_object).cloned().unwrap_or_default();
    for (key, value) in server.and_then(Value::as_object).into_iter().flatten() {
        merged.insert(key.clone(), value.clone());
    }
    Some(Value::Object(merged))
}

/// Après un enregistrement des comptes : les réponses gardées des comptes retirés sont
/// oubliées. Leurs modifications en attente restent (elles seront en échec, visibles).
pub fn forget_removed_accounts(store: &SqliteStore, config: &Value) -> inkoi_core::Result<()> {
    let kept: Vec<&str> = config["accounts"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| a["id"].as_str())
        .collect();
    for account in store.cache_accounts(GITHUB)? {
        if !kept.contains(&account.as_str()) {
            store.cache_forget(GITHUB, Some(&account))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn erreur_du_rejeu_gardee_comme_celle_d_une_commande() {
        let raw = serde_json::to_value(ConnectorError::new(ErrorCode::IssueNotFound).subject("o/r#9")).unwrap();
        assert_eq!(
            app_error(raw),
            json!({ "code": "connectorIssueNotFound", "subject": "o/r#9" })
        );
    }

    #[test]
    fn appliquer_quand_meme_prend_les_valeurs_du_serveur_comme_base() {
        let merged = merged_base(
            Some(&json!({ "title": "Avant", "body": "B" })),
            Some(&json!({ "title": "Serveur" })),
        );
        assert_eq!(merged, Some(json!({ "title": "Serveur", "body": "B" })));
    }

    #[test]
    fn un_compte_retire_perd_son_cache_pas_ses_modifications() {
        let store = SqliteStore::open_in_memory().unwrap();
        let now = Utc::now();
        store.cache_put(GITHUB, "garde", "k", &json!(1), now).unwrap();
        store.cache_put(GITHUB, "retire", "k", &json!(2), now).unwrap();
        store
            .outbox_push(GITHUB, "retire", "comment_issue", &json!({ "body": "x" }), None, now)
            .unwrap();
        forget_removed_accounts(&store, &json!({ "accounts": [{ "id": "garde" }] })).unwrap();
        assert_eq!(store.cache_accounts(GITHUB).unwrap(), ["garde"]);
        assert_eq!(store.outbox_list(GITHUB).unwrap().len(), 1);
    }
}
