//! Connecteurs : passerelles entre Notylus et des applications externes.
//!
//! Chaque connecteur publie un manifeste (identité, permissions, actions)
//! et n'est utilisable qu'une fois activé explicitement par l'utilisateur.
//! Les actions sont décrites par un schéma JSON, ce qui permet de les
//! exposer telles quelles à l'IA sous forme d'outils (et, à terme, de
//! brancher des serveurs MCP comme connecteurs).

pub mod confluence;
pub mod google_calendar;
pub mod jira;
pub mod notion;
mod webhook;

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

pub use confluence::ConfluenceConnector;
pub use google_calendar::GoogleCalendarConnector;
pub use jira::JiraConnector;
pub use notion::NotionConnector;
pub use webhook::WebhookConnector;

#[derive(Debug, Error)]
pub enum ConnectorError {
    #[error("connecteur inconnu : {0}")]
    UnknownConnector(String),
    #[error("le connecteur « {0} » n'est pas activé")]
    Disabled(String),
    #[error("action inconnue : {0}")]
    UnknownAction(String),
    #[error("paramètres invalides : {0}")]
    InvalidInput(String),
    #[error("échec du connecteur : {0}")]
    Failed(String),
    #[error("opération annulée")]
    Cancelled,
}

pub type Result<T> = std::result::Result<T, ConnectorError>;

/// Permissions déclarées, affichées à l'utilisateur avant activation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Permission {
    /// Accès réseau ; `*` signifie « n'importe quel hôte choisi par l'utilisateur ».
    Network {
        hosts: Vec<String>,
    },
    ReadPages,
    WritePages,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionSpec {
    pub id: String,
    pub title: String,
    pub description: String,
    /// Schéma JSON des paramètres attendus.
    pub input_schema: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub permissions: Vec<Permission>,
    pub actions: Vec<ActionSpec>,
}

#[async_trait]
pub trait Connector: Send + Sync {
    fn manifest(&self) -> &ConnectorManifest;
    async fn invoke(&self, action: &str, input: Value) -> Result<Value>;

    /// Réglages présentés à l'interface, secrets masqués ; `None` si le connecteur n'en a pas.
    fn config(&self) -> Option<Value> {
        None
    }

    /// Applique des réglages (validés par le connecteur) et renvoie la version à enregistrer,
    /// secrets compris, que l'application rechargera au démarrage.
    fn configure(&self, _config: Value) -> Result<Value> {
        Err(ConnectorError::InvalidInput("ce connecteur n'a pas de réglages".into()))
    }

    /// Reçoit les services de l'application (ouvrir le navigateur du système…).
    fn attach_host(&self, _host: Arc<dyn Host>) {}

    /// Ce que le connecteur a changé de lui-même pendant une action (compte connecté,
    /// cache), à enregistrer par l'application. Vide par défaut.
    fn take_updates(&self) -> ConnectorUpdates {
        ConnectorUpdates::default()
    }

    /// Cache enregistré à la session précédente (`ConnectorUpdates::cache`).
    fn restore_cache(&self, _cache: Value) {}
}

/// Services de l'application offerts aux connecteurs, qui ne dépendent pas de Tauri.
pub trait Host: Send + Sync {
    /// Ouvre une adresse dans le navigateur du système.
    fn open_url(&self, url: &str) -> std::result::Result<(), String>;
}

/// Changements faits par un connecteur pendant une action, à enregistrer.
#[derive(Debug, Default, PartialEq)]
pub struct ConnectorUpdates {
    /// Nouvelle configuration, secrets compris (comme celle renvoyée par `configure`).
    pub config: Option<Value>,
    /// Cache local (données lisibles hors ligne), sans secret.
    pub cache: Option<Value>,
}

/// État d'un connecteur tel que présenté à l'interface.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectorInfo {
    #[serde(flatten)]
    pub manifest: ConnectorManifest,
    pub enabled: bool,
}

#[derive(Default)]
pub struct ConnectorRegistry {
    connectors: BTreeMap<String, Arc<dyn Connector>>,
    enabled: BTreeSet<String>,
}

impl ConnectorRegistry {
    /// Registre pré-rempli avec les connecteurs intégrés (tous désactivés).
    pub fn with_builtins() -> Self {
        let mut registry = Self::default();
        registry.register(Arc::new(WebhookConnector::new()));
        registry.register(Arc::new(JiraConnector::new()));
        registry.register(Arc::new(ConfluenceConnector::new()));
        registry.register(Arc::new(GoogleCalendarConnector::new()));
        registry.register(Arc::new(NotionConnector::new()));
        registry
    }

    /// Donne à chaque connecteur les services de l'application.
    pub fn attach_host(&self, host: Arc<dyn Host>) {
        for connector in self.connectors.values() {
            connector.attach_host(host.clone());
        }
    }

    pub fn register(&mut self, connector: Arc<dyn Connector>) {
        self.connectors.insert(connector.manifest().id.clone(), connector);
    }

    pub fn list(&self) -> Vec<ConnectorInfo> {
        self.connectors
            .iter()
            .map(|(id, c)| ConnectorInfo {
                manifest: c.manifest().clone(),
                enabled: self.enabled.contains(id),
            })
            .collect()
    }

    pub fn set_enabled(&mut self, id: &str, enabled: bool) -> Result<()> {
        if !self.connectors.contains_key(id) {
            return Err(ConnectorError::UnknownConnector(id.to_owned()));
        }
        if enabled {
            self.enabled.insert(id.to_owned());
        } else {
            self.enabled.remove(id);
        }
        Ok(())
    }

    pub fn enabled_ids(&self) -> Vec<String> {
        self.enabled.iter().cloned().collect()
    }

    /// Renvoie un connecteur, activé ou non (pour ses réglages).
    pub fn get(&self, id: &str) -> Result<Arc<dyn Connector>> {
        self.connectors
            .get(id)
            .cloned()
            .ok_or_else(|| ConnectorError::UnknownConnector(id.to_owned()))
    }

    /// Renvoie un connecteur activé. Le `Arc` permet d'appeler `invoke`
    /// sans garder de verrou sur le registre pendant l'appel réseau.
    pub fn get_enabled(&self, id: &str) -> Result<Arc<dyn Connector>> {
        let connector = self
            .connectors
            .get(id)
            .ok_or_else(|| ConnectorError::UnknownConnector(id.to_owned()))?;
        if !self.enabled.contains(id) {
            return Err(ConnectorError::Disabled(id.to_owned()));
        }
        Ok(connector.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Echo(ConnectorManifest);

    #[async_trait]
    impl Connector for Echo {
        fn manifest(&self) -> &ConnectorManifest {
            &self.0
        }
        async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
            match action {
                "echo" => Ok(input),
                other => Err(ConnectorError::UnknownAction(other.into())),
            }
        }
    }

    fn echo() -> Arc<dyn Connector> {
        Arc::new(Echo(ConnectorManifest {
            id: "echo".into(),
            name: "Écho".into(),
            version: "1.0.0".into(),
            description: "Renvoie l'entrée".into(),
            permissions: vec![],
            actions: vec![],
        }))
    }

    #[tokio::test]
    async fn connectors_must_be_enabled() {
        let mut registry = ConnectorRegistry::default();
        registry.register(echo());
        assert!(matches!(registry.get_enabled("echo"), Err(ConnectorError::Disabled(_))));

        registry.set_enabled("echo", true).unwrap();
        let output = registry
            .get_enabled("echo")
            .unwrap()
            .invoke("echo", json!({"a": 1}))
            .await
            .unwrap();
        assert_eq!(output, json!({"a": 1}));
        assert!(registry.list()[0].enabled);
    }

    #[test]
    fn unknown_connector_is_rejected() {
        let mut registry = ConnectorRegistry::with_builtins();
        assert!(matches!(
            registry.set_enabled("nope", true),
            Err(ConnectorError::UnknownConnector(_))
        ));
        assert_eq!(registry.list().len(), 5);
        // Tous désactivés par défaut.
        assert!(registry.list().iter().all(|c| !c.enabled));
    }
}
