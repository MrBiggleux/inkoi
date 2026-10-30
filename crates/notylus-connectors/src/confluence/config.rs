//! Sites Confluence configurés par l'utilisateur : Cloud (`*.atlassian.net`, API sous `/wiki`)
//! ou auto-hébergés (Server / Data Center), avec les mêmes identifiants que Jira.

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::jira::{normalize_base_url, Deployment, JiraAuth};
use crate::{ConnectorError, Result};

/// Identifiants d'un compte Atlassian : les mêmes formes que pour Jira (anonyme, e-mail + jeton
/// d'API ou identifiant + mot de passe, jeton d'accès personnel).
pub type ConfluenceAuth = JiraAuth;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfluenceSite {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// Adresse du site, sans `/wiki` sur Cloud : `https://acme.atlassian.net`.
    pub base_url: String,
    #[serde(default)]
    pub deployment: Deployment,
    pub auth: ConfluenceAuth,
}

impl ConfluenceSite {
    /// Racine de l'API REST v1 : `…/wiki/rest/api` sur Cloud, `…/rest/api` en auto-hébergé.
    pub fn api(&self) -> String {
        format!("{}/rest/api", self.web_base())
    }

    /// Racine des pages web : `…/wiki` sur Cloud, l'adresse du site en auto-hébergé.
    pub fn web_base(&self) -> String {
        match self.deployment {
            Deployment::Cloud => format!("{}/wiki", self.base_url),
            Deployment::Server => self.base_url.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfluenceConfig {
    #[serde(default)]
    pub sites: Vec<ConfluenceSite>,
}

/// `acme.atlassian.net/wiki/` → `https://acme.atlassian.net` sur Cloud ; en auto-hébergé, le
/// chemin de base (`/confluence`) est gardé.
pub fn normalize_site_url(input: &str, deployment: Deployment) -> Result<String> {
    let url = normalize_base_url(input)
        .map_err(|_| ConnectorError::InvalidInput(format!("adresse Confluence invalide : {input}")))?;
    Ok(match deployment {
        Deployment::Cloud => url.strip_suffix("/wiki").unwrap_or(&url).to_owned(),
        Deployment::Server => url,
    })
}

impl ConfluenceConfig {
    /// Configuration sans secrets, pour l'interface : chaque jeton est remplacé par `hasToken`.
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

    /// Valide une configuration reçue de l'interface et complète les jetons omis à partir de
    /// la configuration précédente (même site, même type d'authentification).
    pub fn from_input(input: Value, previous: &ConfluenceConfig) -> Result<ConfluenceConfig> {
        let mut config: ConfluenceConfig = serde_json::from_value(input)
            .map_err(|e| ConnectorError::InvalidInput(format!("configuration Confluence : {e}")))?;
        for (index, site) in config.sites.iter_mut().enumerate() {
            site.base_url = normalize_site_url(&site.base_url, site.deployment)?;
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
                "deux sites Confluence ont le même identifiant".into(),
            ));
        }
        Ok(config)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn site_urls() {
        assert_eq!(
            normalize_site_url("acme.atlassian.net/wiki/", Deployment::Cloud).unwrap(),
            "https://acme.atlassian.net"
        );
        assert_eq!(
            normalize_site_url("https://intranet.fr/confluence/", Deployment::Server).unwrap(),
            "https://intranet.fr/confluence"
        );
        assert!(normalize_site_url("file:///etc/passwd", Deployment::Server).is_err());
        let site = |deployment| ConfluenceSite {
            id: "x".into(),
            name: "x".into(),
            base_url: "https://acme.atlassian.net".into(),
            deployment,
            auth: JiraAuth::None,
        };
        assert_eq!(
            site(Deployment::Cloud).api(),
            "https://acme.atlassian.net/wiki/rest/api"
        );
        assert_eq!(site(Deployment::Server).api(), "https://acme.atlassian.net/rest/api");
    }

    #[test]
    fn secrets_are_redacted_and_kept() {
        let input = json!({ "sites": [{
            "id": "acme", "baseUrl": "acme.atlassian.net/wiki",
            "auth": { "type": "basic", "username": "moi@acme.fr", "token": "secret" }
        }]});
        let config = ConfluenceConfig::from_input(input, &ConfluenceConfig::default()).unwrap();
        assert_eq!(config.sites[0].base_url, "https://acme.atlassian.net");
        let redacted = config.redacted();
        assert_eq!(redacted["sites"][0]["auth"]["hasToken"], true);
        assert!(!redacted.to_string().contains("secret"));
        let again = ConfluenceConfig::from_input(redacted, &config).unwrap();
        assert_eq!(again, config);
    }

    #[test]
    fn duplicate_ids_are_rejected() {
        let site = json!({ "id": "x", "baseUrl": "a.atlassian.net", "auth": { "type": "none" } });
        assert!(
            ConfluenceConfig::from_input(json!({ "sites": [site.clone(), site] }), &ConfluenceConfig::default())
                .is_err()
        );
    }
}
