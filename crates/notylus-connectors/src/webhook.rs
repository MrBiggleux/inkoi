use std::time::Duration;

use async_trait::async_trait;
use serde_json::{json, Value};

use crate::{ActionSpec, Connector, ConnectorError, ConnectorManifest, Permission, Result};

const TIMEOUT: Duration = Duration::from_secs(15);

/// Envoie une page (ou n'importe quel JSON) vers une URL : Zapier, n8n,
/// Make, Home Assistant, un script maison…
///
/// Seules les adresses de l'internet public sont acceptées (`notylus-net`) : ni l'ordinateur,
/// ni le réseau local. Un accès local explicite (n8n auto-hébergé…) demandera un réglage dédié.
pub struct WebhookConnector {
    manifest: ConnectorManifest,
}

impl WebhookConnector {
    pub fn new() -> Self {
        Self {
            manifest: ConnectorManifest {
                id: "webhook".into(),
                name: "Webhook".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Envoie du contenu en JSON vers une URL (n8n, Zapier, Make…)".into(),
                permissions: vec![
                    Permission::Network {
                        hosts: vec!["*".into()],
                    },
                    Permission::ReadPages,
                ],
                actions: vec![ActionSpec {
                    id: "post".into(),
                    title: "Envoyer".into(),
                    description: "POST du contenu JSON vers l'URL indiquée".into(),
                    input_schema: json!({
                        "type": "object",
                        "required": ["url", "payload"],
                        "properties": {
                            "url": {"type": "string", "format": "uri"},
                            "payload": {}
                        }
                    }),
                }],
            },
        }
    }
}

impl Default for WebhookConnector {
    fn default() -> Self {
        Self::new()
    }
}

#[async_trait]
impl Connector for WebhookConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        if action != "post" {
            return Err(ConnectorError::UnknownAction(action.into()));
        }
        let url = input["url"]
            .as_str()
            .and_then(|u| reqwest::Url::parse(u).ok())
            .filter(|u| matches!(u.scheme(), "http" | "https"))
            .ok_or_else(|| ConnectorError::InvalidInput("`url` doit être une URL http(s)".into()))?;
        notylus_net::check_url(&url).map_err(|e| ConnectorError::InvalidInput(e.into()))?;
        // Client construit à chaque envoi : un webhook est rare, et une erreur d'initialisation
        // (TLS) devient une erreur d'envoi plutôt qu'un client sans protection.
        let client = notylus_net::public_client(reqwest::Client::builder().timeout(TIMEOUT), 5)
            .map_err(|e| ConnectorError::Failed(e.to_string()))?;
        let response = client
            .post(url)
            .json(&input["payload"])
            .send()
            .await
            .map_err(|e| ConnectorError::Failed(e.to_string()))?;
        Ok(json!({ "status": response.status().as_u16() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn rejects_non_http_urls() {
        let result = WebhookConnector::new()
            .invoke("post", json!({"url": "file:///etc/passwd", "payload": {}}))
            .await;
        assert!(matches!(result, Err(ConnectorError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn rejects_local_and_private_addresses() {
        for url in [
            "http://127.0.0.1:5678/webhook",
            "http://[::1]/",
            "http://192.168.1.10/",
            "http://169.254.169.254/latest/meta-data",
        ] {
            let result = WebhookConnector::new()
                .invoke("post", json!({"url": url, "payload": {}}))
                .await;
            assert!(matches!(result, Err(ConnectorError::InvalidInput(_))), "{url}");
        }
    }
}
