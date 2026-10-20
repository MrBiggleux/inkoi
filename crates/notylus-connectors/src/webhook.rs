use async_trait::async_trait;
use serde_json::{json, Value};

use crate::{ActionSpec, Connector, ConnectorError, ConnectorManifest, Permission, Result};

/// Envoie une page (ou n'importe quel JSON) vers une URL : Zapier, n8n,
/// Make, Home Assistant, un script maison…
pub struct WebhookConnector {
    manifest: ConnectorManifest,
    client: reqwest::Client,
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
            client: reqwest::Client::new(),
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
            .filter(|u| u.starts_with("https://") || u.starts_with("http://"))
            .ok_or_else(|| ConnectorError::InvalidInput("`url` doit être une URL http(s)".into()))?;
        let response = self
            .client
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
}
