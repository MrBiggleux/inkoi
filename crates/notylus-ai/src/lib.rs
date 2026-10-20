//! Intégration IA de Notylus.
//!
//! Principe « sans abonnement » : l'utilisateur apporte sa propre clé
//! (Claude, OpenAI-compatible…) ou utilise un modèle local (Ollama, LM Studio).
//! Les appels partent directement de l'appareil vers le fournisseur choisi.

mod anthropic;
mod openai;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use anthropic::AnthropicProvider;
pub use openai::OpenAiCompatibleProvider;

#[derive(Debug, Error)]
pub enum AiError {
    #[error("requête HTTP échouée : {0}")]
    Http(#[from] reqwest::Error),
    #[error("le fournisseur a répondu {status} : {body}")]
    Api { status: u16, body: String },
    #[error("le modèle a refusé la demande")]
    Refused,
    #[error("réponse inattendue du fournisseur : {0}")]
    InvalidResponse(String),
}

pub type Result<T> = std::result::Result<T, AiError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: Role,
    pub content: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionRequest {
    pub system: Option<String>,
    pub messages: Vec<ChatMessage>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub text: String,
    pub model: String,
}

/// Configuration persistée d'un fournisseur.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ProviderConfig {
    Anthropic {
        api_key: String,
        model: Option<String>,
    },
    /// Toute API compatible OpenAI : Ollama, LM Studio, Mistral, OpenAI…
    OpenAiCompatible {
        base_url: String,
        api_key: Option<String>,
        model: String,
    },
}

#[async_trait]
pub trait AiProvider: Send + Sync {
    async fn complete(&self, request: &CompletionRequest) -> Result<Completion>;
}

pub fn provider_from_config(config: &ProviderConfig) -> Box<dyn AiProvider> {
    match config {
        ProviderConfig::Anthropic { api_key, model } => {
            Box::new(AnthropicProvider::new(api_key.clone(), model.clone()))
        }
        ProviderConfig::OpenAiCompatible {
            base_url,
            api_key,
            model,
        } => Box::new(OpenAiCompatibleProvider::new(
            base_url.clone(),
            api_key.clone(),
            model.clone(),
        )),
    }
}

pub(crate) async fn error_from_response(response: reqwest::Response) -> AiError {
    let status = response.status().as_u16();
    let body = response.text().await.unwrap_or_default();
    AiError::Api { status, body }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_config_is_tagged() {
        let config: ProviderConfig = serde_json::from_str(
            r#"{"provider":"openAiCompatible","baseUrl":"http://localhost:11434/v1","model":"llama3.2"}"#,
        )
        .unwrap();
        assert!(matches!(config, ProviderConfig::OpenAiCompatible { api_key: None, .. }));
    }
}
