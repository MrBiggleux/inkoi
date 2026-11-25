//! Transport « Streamable HTTP » de MCP : chaque message part en `POST` ; la réponse arrive en
//! JSON, ou en flux d'évènements (SSE) dont on garde le message qui porte notre identifiant.
//! L'identifiant de session (`Mcp-Session-Id`) donné à l'initialisation est renvoyé ensuite.

use std::time::Duration;

use async_trait::async_trait;
use bestiaire_connectors::{Error, ErrorCode, Result};
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use reqwest::{Client, StatusCode, Url};
use serde_json::Value;

use super::protocol::{classify, notification, request, Incoming, PROTOCOL_VERSION};
use super::session::{Rpc, MAX_MESSAGE};

const SESSION_HEADER: &str = "mcp-session-id";
const VERSION_HEADER: &str = "mcp-protocol-version";

pub struct HttpSession {
    client: Client,
    url: Url,
    token: Option<String>,
    session: Option<String>,
    next_id: u64,
}

impl HttpSession {
    /// `url` : adresse du point MCP (`https://…/mcp`, ou `http://localhost:…`) ; `token` : jeton
    /// envoyé en `Authorization: Bearer`.
    pub fn new(url: &str, token: Option<String>) -> Result<Self> {
        let url = Url::parse(url.trim()).map_err(|e| Error::new(ErrorCode::InvalidUrl).subject(url).detail(e))?;
        if !matches!(url.scheme(), "http" | "https") {
            return Err(Error::new(ErrorCode::InvalidUrl).subject(url.to_string()));
        }
        let client = Client::builder()
            .user_agent(concat!("Inkoi/", env!("CARGO_PKG_VERSION")))
            .connect_timeout(Duration::from_secs(15))
            .build()
            .map_err(Error::failed)?;
        Ok(Self {
            client,
            url,
            token: token.filter(|t| !t.is_empty()),
            session: None,
            next_id: 1,
        })
    }

    fn headers(&self) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT, HeaderValue::from_static("application/json, text/event-stream"));
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(VERSION_HEADER, HeaderValue::from_static(PROTOCOL_VERSION));
        if let Some(session) = self.session.as_deref().and_then(|s| HeaderValue::from_str(s).ok()) {
            headers.insert(SESSION_HEADER, session);
        }
        if let Some(token) = self
            .token
            .as_deref()
            .and_then(|t| HeaderValue::from_str(&format!("Bearer {t}")).ok())
        {
            headers.insert(AUTHORIZATION, token);
        }
        headers
    }

    async fn post(&mut self, body: &Value, wait: Duration) -> Result<(String, String)> {
        let host = self.url.host_str().unwrap_or_default().to_owned();
        let response = self
            .client
            .post(self.url.clone())
            .headers(self.headers())
            .json(body)
            .timeout(wait)
            .send()
            .await
            .map_err(|e| {
                let code = if e.is_timeout() {
                    ErrorCode::Timeout
                } else {
                    ErrorCode::Network
                };
                Error::new(code).subject(host.clone()).detail(e)
            })?;
        if let Some(session) = response.headers().get(SESSION_HEADER).and_then(|v| v.to_str().ok()) {
            self.session = Some(session.to_owned());
        }
        let status = response.status();
        let kind = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        if response.content_length().is_some_and(|n| n > MAX_MESSAGE) {
            return Err(Error::new(ErrorCode::TooLarge).subject("MCP").detail(MAX_MESSAGE));
        }
        let text = response
            .text()
            .await
            .map_err(|e| Error::new(ErrorCode::Network).subject(host.clone()).detail(e))?;
        match status {
            s if s.is_success() => Ok((kind, text)),
            StatusCode::UNAUTHORIZED => Err(Error::new(ErrorCode::TokenRejected).subject(host)),
            StatusCode::FORBIDDEN => Err(Error::new(ErrorCode::Forbidden).subject(host)),
            StatusCode::NOT_FOUND => Err(Error::new(ErrorCode::NotFound).subject(self.url.to_string())),
            s => Err(Error::new(ErrorCode::Api)
                .subject(s.as_u16().to_string())
                .detail(text.chars().take(300).collect::<String>())),
        }
    }
}

/// Messages JSON d'une réponse : un objet, un lot, ou les `data:` d'un flux SSE.
pub fn messages(kind: &str, body: &str) -> Vec<Value> {
    let parse = |text: &str| -> Vec<Value> {
        match serde_json::from_str::<Value>(text) {
            Ok(Value::Array(items)) => items,
            Ok(value) => vec![value],
            Err(_) => Vec::new(),
        }
    };
    if !kind.starts_with("text/event-stream") {
        return parse(body);
    }
    // Évènements séparés par une ligne vide ; les lignes `data:` d'un évènement se suivent.
    let mut out = Vec::new();
    let mut data = String::new();
    for line in body.lines().chain(std::iter::once("")) {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            if !data.is_empty() {
                out.extend(parse(&data));
                data.clear();
            }
        } else if let Some(rest) = line.strip_prefix("data:") {
            if !data.is_empty() {
                data.push('\n');
            }
            data.push_str(rest.strip_prefix(' ').unwrap_or(rest));
        }
    }
    out
}

#[async_trait]
impl Rpc for HttpSession {
    async fn call(&mut self, method: &str, params: Value, wait: Duration) -> Result<Value> {
        let id = self.next_id;
        self.next_id += 1;
        let (kind, body) = self.post(&request(id, method, params), wait).await?;
        for message in messages(&kind, &body) {
            if let Incoming::Response { id: got, result } = classify(&message) {
                if got == id {
                    return result;
                }
            }
        }
        Err(Error::new(ErrorCode::UnexpectedResponse)
            .subject(method.to_owned())
            .detail(body.chars().take(300).collect::<String>()))
    }

    async fn notify(&mut self, method: &str, params: Value) -> Result<()> {
        self.post(&notification(method, params), Duration::from_secs(15))
            .await
            .map(|_| ())
    }

    async fn close(&mut self) {
        if self.session.is_some() {
            let _ = self
                .client
                .delete(self.url.clone())
                .headers(self.headers())
                .timeout(Duration::from_secs(5))
                .send()
                .await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn json_batches_and_event_streams() {
        assert_eq!(messages("application/json", r#"{"id":1}"#), vec![json!({ "id": 1 })]);
        assert_eq!(messages("application/json", r#"[{"id":1},{"id":2}]"#).len(), 2);
        let sse = "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/progress\"}\r\n\r\nid: 2\ndata: {\"jsonrpc\":\"2.0\",\ndata: \"id\":7,\"result\":{}}\n\n";
        let found = messages("text/event-stream; charset=utf-8", sse);
        assert_eq!(found.len(), 2);
        assert_eq!(found[1]["id"], 7);
        assert!(messages("application/json", "pas du json").is_empty());
    }

    /// Faux serveur HTTP : réponse SSE avec identifiant de session, puis vérification qu'il est
    /// renvoyé avec le jeton.
    #[tokio::test]
    async fn session_id_and_token_are_sent_back() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let mut seen = Vec::new();
            for reply in [
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nMcp-Session-Id: abc\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n{body}",
                "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            ] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut buffer = vec![0u8; 8192];
                let n = socket.read(&mut buffer).await.unwrap();
                seen.push(String::from_utf8_lossy(&buffer[..n]).to_lowercase());
                let body = "data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"protocolVersion\":\"2025-06-18\"}}\n\n";
                let reply = reply.replace("{len}", &body.len().to_string()).replace("{body}", body);
                socket.write_all(reply.as_bytes()).await.unwrap();
            }
            seen
        });
        let mut session = HttpSession::new(&format!("http://{address}/mcp"), Some("jeton".into())).unwrap();
        let result = session
            .call("initialize", json!({}), Duration::from_secs(5))
            .await
            .unwrap();
        assert_eq!(result["protocolVersion"], "2025-06-18");
        session.notify("notifications/initialized", json!({})).await.unwrap();
        let seen = server.await.unwrap();
        assert!(seen[0].contains("authorization: bearer jeton"), "{}", seen[0]);
        assert!(seen[1].contains("mcp-session-id: abc"), "{}", seen[1]);
        assert!(HttpSession::new("ftp://x", None).is_err());
    }
}
