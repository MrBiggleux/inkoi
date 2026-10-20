use async_trait::async_trait;
use serde_json::{json, Value};

use crate::{error_from_response, AiError, AiProvider, Completion, CompletionRequest, Result};

const API_URL: &str = "https://api.anthropic.com/v1/messages";
pub const DEFAULT_MODEL: &str = "claude-opus-5-5";
const DEFAULT_MAX_TOKENS: u32 = 16_000;
/// Modèles qui acceptent le repli automatique côté serveur en cas de refus.
const FALLBACK_MODELS: &[&str] = &[
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-fable-5-1",
    "claude-sonnet-5-5",
];
const FALLBACK_BETA: &str = "server-side-fallback-2026-07-01";

/// Client de l'API Messages de Claude (HTTP brut : pas de SDK Rust officiel).
pub struct AnthropicProvider {
    client: reqwest::Client,
    api_key: String,
    model: String,
}

impl AnthropicProvider {
    pub fn new(api_key: String, model: Option<String>) -> Self {
        Self {
            client: reqwest::Client::new(),
            api_key,
            model: model.filter(|m| !m.is_empty()).unwrap_or_else(|| DEFAULT_MODEL.into()),
        }
    }

    fn supports_fallback(&self) -> bool {
        FALLBACK_MODELS.contains(&self.model.as_str())
    }

    pub(crate) fn body(&self, request: &CompletionRequest) -> Value {
        let mut body = json!({
            "model": self.model,
            "max_tokens": request.max_tokens.unwrap_or(DEFAULT_MAX_TOKENS),
            "messages": request.messages,
        });
        if let Some(system) = &request.system {
            body["system"] = json!(system);
        }
        if self.supports_fallback() {
            body["fallbacks"] = json!("default");
        }
        body
    }
}

#[async_trait]
impl AiProvider for AnthropicProvider {
    async fn complete(&self, request: &CompletionRequest) -> Result<Completion> {
        let mut builder = self
            .client
            .post(API_URL)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", "2023-06-01");
        if self.supports_fallback() {
            builder = builder.header("anthropic-beta", FALLBACK_BETA);
        }
        let response = builder.json(&self.body(request)).send().await?;
        if !response.status().is_success() {
            return Err(error_from_response(response).await);
        }
        parse_response(response.json().await?)
    }
}

pub(crate) fn parse_response(value: Value) -> Result<Completion> {
    // Toujours vérifier `stop_reason` avant de lire le contenu.
    if value["stop_reason"] == "refusal" {
        return Err(AiError::Refused);
    }
    let blocks = value["content"]
        .as_array()
        .ok_or_else(|| AiError::InvalidResponse("champ `content` absent".into()))?;
    let text = blocks
        .iter()
        .filter(|b| b["type"] == "text")
        .filter_map(|b| b["text"].as_str())
        .collect::<Vec<_>>()
        .join("");
    Ok(Completion {
        text,
        model: value["model"].as_str().unwrap_or_default().to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ChatMessage, Role};

    fn request() -> CompletionRequest {
        CompletionRequest {
            system: Some("Tu es concis.".into()),
            messages: vec![ChatMessage {
                role: Role::User,
                content: "Bonjour".into(),
            }],
            max_tokens: None,
        }
    }

    #[test]
    fn body_uses_defaults_and_fallback() {
        let body = AnthropicProvider::new("k".into(), None).body(&request());
        assert_eq!(body["model"], DEFAULT_MODEL);
        assert_eq!(body["max_tokens"], DEFAULT_MAX_TOKENS);
        assert_eq!(body["system"], "Tu es concis.");
        assert_eq!(body["fallbacks"], "default");
        assert_eq!(body["messages"][0]["role"], "user");
    }

    #[test]
    fn body_omits_fallback_for_other_models() {
        let body = AnthropicProvider::new("k".into(), Some("claude-haiku-5-5".into())).body(&request());
        assert!(body.get("fallbacks").is_none());
    }

    #[test]
    fn parses_text_blocks_and_refusals() {
        let ok = parse_response(json!({
            "model": "claude-opus-5-5",
            "stop_reason": "end_turn",
            "content": [{"type": "thinking", "thinking": ""}, {"type": "text", "text": "Salut"}]
        }))
        .unwrap();
        assert_eq!(ok.text, "Salut");

        let refused = parse_response(json!({"stop_reason": "refusal", "content": []}));
        assert!(matches!(refused, Err(AiError::Refused)));
    }
}
