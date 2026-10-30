//! Sites Jira configurés par l'utilisateur : Cloud (`*.atlassian.net`) ou auto-hébergés
//! (Server / Data Center), avec leurs identifiants.

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{ConnectorError, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Deployment {
    #[default]
    Cloud,
    /// Jira Server ou Data Center, hébergé par l'entreprise.
    Server,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum JiraAuth {
    /// Instance publique, lisible sans compte.
    None,
    /// Cloud : adresse e-mail et jeton d'API. Auto-hébergé : identifiant et mot de passe.
    Basic {
        username: String,
        #[serde(default)]
        token: String,
    },
    /// Auto-hébergé : jeton d'accès personnel (Jira 8.14 et suivants).
    Bearer {
        #[serde(default)]
        token: String,
    },
}

impl JiraAuth {
    pub(crate) fn token_mut(&mut self) -> Option<&mut String> {
        match self {
            JiraAuth::None => None,
            JiraAuth::Basic { token, .. } | JiraAuth::Bearer { token } => Some(token),
        }
    }

    pub fn token(&self) -> Option<&str> {
        match self {
            JiraAuth::None => None,
            JiraAuth::Basic { token, .. } | JiraAuth::Bearer { token } => Some(token),
        }
    }

    pub fn is_anonymous(&self) -> bool {
        matches!(self, JiraAuth::None)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraSite {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub deployment: Deployment,
    pub auth: JiraAuth,
    /// Projet utilisé pour les recherches sans précision (facultatif).
    #[serde(default)]
    pub default_project: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraConfig {
    #[serde(default)]
    pub sites: Vec<JiraSite>,
}

impl JiraConfig {
    /// Configuration sans secrets, pour l'interface : chaque jeton est remplacé par
    /// `hasToken` (un jeton laissé vide à l'enregistrement conserve l'ancien).
    pub fn redacted(&self) -> Value {
        let mut value = serde_json::to_value(self).unwrap_or_default();
        if let Some(sites) = value["sites"].as_array_mut() {
            for site in sites {
                let auth = &mut site["auth"];
                if let Some(token) = auth.get("token").and_then(Value::as_str) {
                    let has_token = !token.is_empty();
                    auth["token"] = Value::String(String::new());
                    auth["hasToken"] = Value::Bool(has_token);
                }
            }
        }
        value
    }

    /// Valide une configuration reçue de l'interface et complète les jetons omis
    /// à partir de la configuration précédente (même site, même type d'authentification).
    pub fn from_input(input: Value, previous: &JiraConfig) -> Result<JiraConfig> {
        let mut config: JiraConfig = serde_json::from_value(input)
            .map_err(|e| ConnectorError::InvalidInput(format!("configuration Jira : {e}")))?;
        for (index, site) in config.sites.iter_mut().enumerate() {
            site.base_url = normalize_base_url(&site.base_url)?;
            let host = Url::parse(&site.base_url)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .unwrap_or_default();
            if site.id.trim().is_empty() {
                site.id = format!("{host}-{index}");
            }
            if site.name.trim().is_empty() {
                site.name = host;
            }
            site.default_project = site
                .default_project
                .take()
                .map(|p| p.trim().to_ascii_uppercase())
                .filter(|p| !p.is_empty());
            let kept = previous
                .sites
                .iter()
                .find(|old| {
                    old.id == site.id && std::mem::discriminant(&old.auth) == std::mem::discriminant(&site.auth)
                })
                .and_then(|old| old.auth.token().map(str::to_owned));
            if let Some(token) = site.auth.token_mut().filter(|t| t.is_empty()) {
                *token = kept.unwrap_or_default();
            }
        }
        let mut ids: Vec<_> = config.sites.iter().map(|s| &s.id).collect();
        ids.sort();
        ids.dedup();
        if ids.len() != config.sites.len() {
            return Err(ConnectorError::InvalidInput(
                "deux sites Jira ont le même identifiant".into(),
            ));
        }
        Ok(config)
    }
}

/// `acme.atlassian.net/` → `https://acme.atlassian.net` ; seules les adresses http(s) sont admises.
pub fn normalize_base_url(input: &str) -> Result<String> {
    let trimmed = input.trim();
    let with_scheme = if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let url = Url::parse(&with_scheme)
        .map_err(|_| ConnectorError::InvalidInput(format!("adresse Jira invalide : {input}")))?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(ConnectorError::InvalidInput(format!("adresse Jira invalide : {input}")));
    }
    Ok(format!(
        "{}{}",
        url.origin().ascii_serialization(),
        url.path().trim_end_matches('/')
    ))
}

/// Les sites `*.atlassian.net` et `*.jira.com` sont hébergés par Atlassian (Cloud).
pub fn guess_deployment(base_url: &str) -> Deployment {
    let host = Url::parse(base_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_ascii_lowercase))
        .unwrap_or_default();
    if host.ends_with(".atlassian.net") || host.ends_with(".jira.com") {
        Deployment::Cloud
    } else {
        Deployment::Server
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn base_urls() {
        assert_eq!(
            normalize_base_url("acme.atlassian.net/").unwrap(),
            "https://acme.atlassian.net"
        );
        assert_eq!(
            normalize_base_url("https://issues.apache.org/jira/").unwrap(),
            "https://issues.apache.org/jira"
        );
        assert_eq!(
            normalize_base_url("http://jira.local:8080").unwrap(),
            "http://jira.local:8080"
        );
        assert!(normalize_base_url("file:///etc/passwd").is_err());
        assert!(normalize_base_url("").is_err());
        assert_eq!(guess_deployment("https://acme.atlassian.net"), Deployment::Cloud);
        assert_eq!(guess_deployment("https://jira.entreprise.fr"), Deployment::Server);
    }

    #[test]
    fn secrets_are_redacted_and_kept() {
        let input = json!({ "sites": [{
            "id": "acme", "baseUrl": "acme.atlassian.net",
            "auth": { "type": "basic", "username": "moi@acme.fr", "token": "secret" }
        }]});
        let config = JiraConfig::from_input(input, &JiraConfig::default()).unwrap();
        assert_eq!(config.sites[0].name, "acme.atlassian.net");
        let redacted = config.redacted();
        assert_eq!(redacted["sites"][0]["auth"]["token"], "");
        assert_eq!(redacted["sites"][0]["auth"]["hasToken"], true);
        assert!(!redacted.to_string().contains("secret"));

        // L'interface renvoie la version masquée : le jeton est conservé…
        let again = JiraConfig::from_input(redacted, &config).unwrap();
        assert_eq!(again, config);
        // …sauf si le type d'authentification change.
        let bearer =
            json!({ "sites": [{ "id": "acme", "baseUrl": "acme.atlassian.net", "auth": { "type": "bearer" } }]});
        let changed = JiraConfig::from_input(bearer, &config).unwrap();
        assert_eq!(changed.sites[0].auth, JiraAuth::Bearer { token: String::new() });
    }

    #[test]
    fn duplicate_ids_are_rejected() {
        let site = json!({ "id": "x", "baseUrl": "a.atlassian.net", "auth": { "type": "none" } });
        assert!(JiraConfig::from_input(json!({ "sites": [site.clone(), site] }), &JiraConfig::default()).is_err());
    }
}
