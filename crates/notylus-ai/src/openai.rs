use async_trait::async_trait;
use serde_json::{json, Value};

use crate::{error_from_response, AiError, AiProvider, Completion, CompletionRequest, Result};

/// Fournisseur compatible avec l'API `chat/completions` d'OpenAI.
///
/// Couvre les modèles locaux (Ollama : `http://localhost:11434/v1`,
/// LM Studio : `http://localhost:1234/v1`) pour une IA 100 % hors-ligne.
pub struct OpenAiCompatibleProvider {
    client: reqwest::Client,
    base_url: String,
    api_key: Option<String>,
    model: String,
}

impl OpenAiCompatibleProvider {
    pub fn new(base_url: String, api_key: Option<String>, model: String) -> Self {
        Self {
            client: reqwest::Client::new(),
            base_url: base_url.trim_end_matches('/').to_owned(),
            api_key: api_key.filter(|k| !k.is_empty()),
            model,
        }
    }

    pub(crate) fn body(&self, request: &CompletionRequest) -> Value {
        let mut messages = Vec::with_capacity(request.messages.len() + 1);
        if let Some(system) = &request.system {
            messages.push(json!({"role": "system", "content": system}));
        }
        messages.extend(request.messages.iter().map(|m| json!(m)));
        let mut body = json!({"model": self.model, "messages": messages});
        if let Some(max_tokens) = request.max_tokens {
            body["max_tokens"] = json!(max_tokens);
        }
        body
    }
}

#[async_trait]
impl AiProvider for OpenAiCompatibleProvider {
    async fn complete(&self, request: &CompletionRequest) -> Result<Completion> {
        let mut builder = self.client.post(format!("{}/chat/completions", self.base_url));
        if let Some(key) = &self.api_key {
            builder = builder.bearer_auth(key);
        }
        let response = builder.json(&self.body(request)).send().await?;
        if !response.status().is_success() {
            return Err(error_from_response(response).await);
        }
        let value: Value = response.json().await?;
        let text = value["choices"][0]["message"]["content"]
            .as_str()
            .ok_or_else(|| AiError::InvalidResponse("champ `choices[0].message.content` absent".into()))?;
        Ok(Completion {
            text: text.to_owned(),
            model: value["model"].as_str().unwrap_or(&self.model).to_owned(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ChatMessage, Role};

    #[test]
    fn system_prompt_becomes_first_message() {
        let provider = OpenAiCompatibleProvider::new("http://localhost:11434/v1/".into(), None, "llama3.2".into());
        let body = provider.body(&CompletionRequest {
            system: Some("Sois bref.".into()),
            messages: vec![ChatMessage {
                role: Role::User,
                content: "Salut".into(),
            }],
            max_tokens: Some(256),
        });
        assert_eq!(provider.base_url, "http://localhost:11434/v1");
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][1]["content"], "Salut");
        assert_eq!(body["max_tokens"], 256);
    }
}
