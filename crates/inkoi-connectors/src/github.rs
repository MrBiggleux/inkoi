//! Connecteur GitHub d'Inkoi (C3.1) : celui du kit du Bestiaire
//! (`bestiaire_connectors::github::GitHubConnector`, repris de Gitsune), avec les réglages
//! propres à Inkoi :
//!
//! - **portées** demandées et vérifiées : dépôts (issues, PR), organisations en lecture et
//!   projets en écriture (déplacer un élément d'un tableau GitHub Projects, C3.5) ;
//! - **connexion par code** (OAuth « device flow ») seulement si l'application OAuth d'Inkoi
//!   existe : son identifiant client (public) vient de [`CLIENT_ID`] ou de la variable de
//!   compilation `INKOI_GITHUB_CLIENT_ID`. Sans lui, les actions `login_*` sont retirées du
//!   manifeste : l'interface ne propose que le jeton personnel, et l'IA (C4b) ne voit pas
//!   d'action inutilisable.
//!
//! Les comptes (jeton compris) sont la configuration du connecteur : `src-tauri` en range les
//! jetons au trousseau (`connector:github:accounts/<id>/auth/token`), jamais en base, et
//! l'interface ne reçoit que `hasToken`.

use std::sync::Arc;

use async_trait::async_trait;
use bestiaire_connectors::github::{graphql_error, GitHubConnector};
use bestiaire_connectors::{
    ActionSpec, Connector, ConnectorManifest, ConnectorUpdates, Error, ErrorCode, Host, Result,
};
use bestiaire_net::ClientConfig;
use serde_json::{json, Map, Value};

use crate::github_offline::{parse_snapshots, repo_of, snapshot_query, SNAPSHOT_BATCH};

/// Identifiant client de l'application OAuth d'Inkoi sur github.com, « Enable Device Flow »
/// coché (github.com › Settings › Developer settings › OAuth Apps ; aucune adresse de rappel
/// ni secret client utilisés).
///
/// TODO(auteur) : créer l'application OAuth d'Inkoi et coller ici son identifiant (`Ov23li…`,
/// public : il peut figurer dans le dépôt). Tant qu'il manque, seul le jeton personnel est
/// proposé, comme dans Gitsune.
const CLIENT_ID: Option<&str> = None;

/// Portées demandées à la connexion et vérifiées par le test du compte.
pub const SCOPES: &[&str] = &["repo", "read:org", "project"];

/// Action propre à Inkoi : valeurs actuelles d'issues pour le rejeu hors ligne.
pub const SNAPSHOTS: &str = "issue_snapshots";

/// Actions de la connexion par code, retirées sans application OAuth.
const LOGIN_ACTIONS: &[&str] = &["login_start", "login_wait", "login_cancel"];

fn client_id() -> Option<&'static str> {
    CLIENT_ID
        .or(option_env!("INKOI_GITHUB_CLIENT_ID"))
        .filter(|c| !c.trim().is_empty())
}

pub struct InkoiGitHub {
    inner: GitHubConnector,
    manifest: ConnectorManifest,
}

impl InkoiGitHub {
    pub fn new(client: ClientConfig) -> Self {
        Self::with_client_id(client, client_id())
    }

    fn with_client_id(client: ClientConfig, client_id: Option<&str>) -> Self {
        let mut inner = GitHubConnector::new(client).with_scopes(SCOPES);
        if let Some(id) = client_id {
            inner = inner.with_oauth_client_id(id);
        }
        let mut manifest = inner.manifest().clone();
        if client_id.is_none() {
            manifest.actions.retain(|a| !LOGIN_ACTIONS.contains(&a.id.as_str()));
        }
        manifest.actions.push(ActionSpec::new(
            SNAPSHOTS,
            "Valeurs actuelles d'issues",
            "Titre, description, état, étiquettes et personnes de plusieurs issues d'un dépôt, en une requête",
            json!({ "type": "object", "required": ["repo", "numbers"], "properties": {
                "accountId": { "type": "string" },
                "repo": { "type": "string", "description": "Dépôt : propriétaire/nom" },
                "numbers": { "type": "array", "items": { "type": "integer", "minimum": 1 }, "maxItems": SNAPSHOT_BATCH }
            } }),
        ));
        Self { inner, manifest }
    }

    /// Valeurs actuelles de plusieurs issues d'un dépôt (rejeu hors ligne, C3.2) : une requête
    /// GraphQL à alias, [`SNAPSHOT_BATCH`] issues au plus. Rend `{ "<numéro>": { title, body,
    /// state, stateReason, labels, assignees } }` ; une issue absente n'y est pas.
    async fn snapshots(&self, input: &Value) -> Result<Value> {
        let account = self
            .inner
            .account(input["accountId"].as_str().filter(|s| !s.is_empty()))?;
        let repo = repo_of(input)?;
        let mut numbers: Vec<u64> = input["numbers"]
            .as_array()
            .map(|n| n.iter().filter_map(Value::as_u64).filter(|n| *n > 0).collect())
            .unwrap_or_default();
        numbers.sort_unstable();
        numbers.dedup();
        if numbers.is_empty() || numbers.len() > SNAPSHOT_BATCH {
            return Err(Error::invalid_input("numbers"));
        }
        let reply = self
            .inner
            .api()
            .graphql(
                &account,
                &snapshot_query(&numbers),
                json!({ "owner": repo.owner, "name": repo.name }),
            )
            .await?;
        let repository = &reply.data["repository"];
        if repository.is_null() {
            return Err(graphql_error(&account, &reply.errors, None)
                .unwrap_or_else(|| Error::new(ErrorCode::NotFound).subject(repo.to_string())));
        }
        let found: Map<String, Value> = parse_snapshots(repository, &numbers)
            .into_iter()
            .map(|(n, s)| (n.to_string(), Value::Object(s)))
            .collect();
        Ok(Value::Object(found))
    }

    /// La connexion par code est-elle proposée ?
    pub fn device_login(&self) -> bool {
        self.manifest.actions.iter().any(|a| a.id == "login_start")
    }
}

#[async_trait]
impl Connector for InkoiGitHub {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        // Une action retirée du manifeste reste refusée, même appelée par son nom.
        if !self.manifest.actions.iter().any(|a| a.id == action) {
            return Err(Error::new(ErrorCode::UnknownAction).detail(action));
        }
        if action == SNAPSHOTS {
            return self.snapshots(&input).await;
        }
        self.inner.invoke(action, input).await
    }

    fn config(&self) -> Option<Value> {
        self.inner.config()
    }

    fn configure(&self, config: Value) -> Result<Value> {
        self.inner.configure(config)
    }

    fn attach_host(&self, host: Arc<dyn Host>) {
        self.inner.attach_host(host);
    }

    fn take_updates(&self) -> ConnectorUpdates {
        self.inner.take_updates()
    }

    fn restore_cache(&self, cache: Value) {
        self.inner.restore_cache(cache);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bestiaire_connectors::ErrorCode;
    use bestiaire_net::AppIdentity;
    use serde_json::json;

    fn client() -> ClientConfig {
        ClientConfig::new(AppIdentity::new("Inkoi", "0.1.0"))
    }

    #[tokio::test]
    async fn sans_application_oauth_seul_le_jeton_personnel() {
        let github = InkoiGitHub::with_client_id(client(), None);
        assert!(!github.device_login());
        let ids: Vec<_> = github.manifest().actions.iter().map(|a| a.id.as_str()).collect();
        assert!(ids.contains(&"test") && ids.contains(&"issues"));
        assert!(!ids.iter().any(|id| id.starts_with("login_")));
        let refused = github.invoke("login_start", json!({})).await.unwrap_err();
        assert_eq!(refused.code, ErrorCode::UnknownAction);
        assert!(InkoiGitHub::with_client_id(client(), Some("Ov23liExemple")).device_login());
    }

    #[test]
    fn les_jetons_ne_sortent_pas_vers_l_interface() {
        let github = InkoiGitHub::with_client_id(client(), None);
        let stored = github
            .configure(json!({ "accounts": [
                { "id": "perso", "host": "github.com", "auth": { "type": "pat", "token": "ghp_secret" } }
            ] }))
            .unwrap();
        // Rendu à l'application (qui range le jeton au trousseau) ; l'interface n'a que `hasToken`.
        assert_eq!(stored["accounts"][0]["auth"]["token"], "ghp_secret");
        let shown = github.config().unwrap();
        assert_eq!(shown["accounts"][0]["auth"]["token"], "");
        assert_eq!(shown["accounts"][0]["auth"]["hasToken"], true);
        // Enregistré sans jeton : celui d'avant est gardé.
        let again = github
            .configure(json!({ "accounts": [
                { "id": "perso", "name": "Perso", "host": "github.com", "auth": { "type": "pat", "token": "" } }
            ] }))
            .unwrap();
        assert_eq!(again["accounts"][0]["auth"]["token"], "ghp_secret");
    }

    #[tokio::test]
    async fn sans_compte_une_erreur_claire() {
        let github = InkoiGitHub::with_client_id(client(), None);
        let error = github.invoke("test", json!({})).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::NoSite);
    }
}
