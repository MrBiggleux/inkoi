//! Protocole MCP côté client : messages JSON-RPC 2.0, poignée de main (`initialize`), liste des
//! outils (`tools/list`) et lecture d'un résultat d'outil (`tools/call`).

use bestiaire_connectors::{Error, ErrorCode, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Version du protocole demandée ; le serveur peut en proposer une autre, qu'on garde.
pub const PROTOCOL_VERSION: &str = "2025-06-18";

/// Demande JSON-RPC.
pub fn request(id: u64, method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
}

/// Notification JSON-RPC (sans réponse).
pub fn notification(method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "method": method, "params": params })
}

/// Paramètres d'`initialize` : version, identité d'Inkoi, aucune capacité cliente (ni
/// échantillonnage, ni racines : le serveur ne peut rien demander à Inkoi).
pub fn initialize_params() -> Value {
    json!({
        "protocolVersion": PROTOCOL_VERSION,
        "capabilities": {},
        "clientInfo": { "name": "Inkoi", "version": env!("CARGO_PKG_VERSION") }
    })
}

/// Ce qu'un message reçu attend de nous.
#[derive(Debug, PartialEq)]
pub enum Incoming {
    /// Réponse à notre demande `id` : résultat ou erreur.
    Response { id: u64, result: Result<Value> },
    /// Demande du serveur (`ping`, `roots/list`…) : il faut répondre.
    Request { id: Value, method: String },
    /// Notification du serveur (journal, progression) : ignorée.
    Notification,
}

/// Lit un message JSON-RPC reçu.
pub fn classify(message: &Value) -> Incoming {
    let method = message.get("method").and_then(Value::as_str);
    match (message.get("id"), method) {
        (Some(id), Some(method)) if !id.is_null() => Incoming::Request {
            id: id.clone(),
            method: method.to_owned(),
        },
        (Some(id), None) => {
            let Some(id) = id.as_u64() else {
                return Incoming::Notification;
            };
            let result = match message.get("error") {
                Some(error) if !error.is_null() => Err(Error::new(ErrorCode::Api)
                    .subject(error["code"].as_i64().map(|c| c.to_string()).unwrap_or_default())
                    .detail(error["message"].as_str().unwrap_or("erreur MCP"))),
                _ => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
            };
            Incoming::Response { id, result }
        }
        _ => Incoming::Notification,
    }
}

/// Réponse à une demande du serveur : `ping` reçoit un résultat vide, tout le reste
/// « méthode inconnue » (Inkoi n'offre ni échantillonnage, ni racines, ni questions).
pub fn answer(id: &Value, method: &str) -> Value {
    if method == "ping" {
        json!({ "jsonrpc": "2.0", "id": id, "result": {} })
    } else {
        json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": "Method not found" } })
    }
}

/// Outil d'un serveur MCP.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpTool {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default)]
    pub description: String,
    pub input_schema: Value,
}

/// Outils d'une page de `tools/list` et curseur de la suivante.
pub fn parse_tools(result: &Value) -> (Vec<McpTool>, Option<String>) {
    let tools = result["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|tool| {
            let name = tool["name"].as_str()?.to_owned();
            let schema = match &tool["inputSchema"] {
                Value::Object(schema) => Value::Object(schema.clone()),
                _ => json!({ "type": "object" }),
            };
            Some(McpTool {
                name,
                title: tool["title"]
                    .as_str()
                    .or_else(|| tool["annotations"]["title"].as_str())
                    .map(str::to_owned),
                description: tool["description"].as_str().unwrap_or_default().to_owned(),
                input_schema: schema,
            })
        })
        .collect();
    let cursor = result["nextCursor"]
        .as_str()
        .filter(|c| !c.is_empty())
        .map(str::to_owned);
    (tools, cursor)
}

/// Résultat d'un outil, pour l'IA : texte des morceaux, données structurées, erreur.
pub fn call_result(result: &Value) -> Value {
    let text: Vec<String> = result["content"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|part| match part["type"].as_str() {
            Some("text") => part["text"].as_str().unwrap_or_default().to_owned(),
            Some("resource") => part["resource"]["text"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| format!("[ressource {}]", part["resource"]["uri"].as_str().unwrap_or("?"))),
            Some("resource_link") => format!("[lien {}]", part["uri"].as_str().unwrap_or("?")),
            Some(other) => format!("[{other}]"),
            None => String::new(),
        })
        .filter(|t| !t.is_empty())
        .collect();
    let mut out = json!({
        "isError": result["isError"].as_bool().unwrap_or(false),
        "text": text.join("\n"),
    });
    if let Some(data) = result.get("structuredContent").filter(|v| !v.is_null()) {
        out["structuredContent"] = data.clone();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_and_answers() {
        assert_eq!(
            classify(&json!({ "jsonrpc": "2.0", "id": 3, "result": { "ok": true } })),
            Incoming::Response {
                id: 3,
                result: Ok(json!({ "ok": true }))
            }
        );
        let Incoming::Response { result: Err(error), .. } =
            classify(&json!({ "jsonrpc": "2.0", "id": 4, "error": { "code": -32602, "message": "bad" } }))
        else {
            panic!("erreur attendue");
        };
        assert_eq!(error.code, ErrorCode::Api);
        assert_eq!(error.detail.as_deref(), Some("bad"));
        assert_eq!(
            classify(&json!({ "jsonrpc": "2.0", "id": "s1", "method": "ping" })),
            Incoming::Request {
                id: json!("s1"),
                method: "ping".into()
            }
        );
        assert_eq!(
            classify(&json!({ "jsonrpc": "2.0", "method": "notifications/message" })),
            Incoming::Notification
        );
        assert_eq!(answer(&json!(1), "ping")["result"], json!({}));
        assert_eq!(answer(&json!(1), "sampling/createMessage")["error"]["code"], -32601);
    }

    #[test]
    fn tools_and_results() {
        let (tools, cursor) = parse_tools(&json!({
            "tools": [
                { "name": "echo", "description": "Répète", "inputSchema": { "type": "object", "properties": { "message": { "type": "string" } } } },
                { "name": "sans_schema", "annotations": { "title": "Sans schéma" } },
                { "description": "sans nom" }
            ],
            "nextCursor": "p2"
        }));
        assert_eq!(tools.len(), 2);
        assert_eq!(tools[1].title.as_deref(), Some("Sans schéma"));
        assert_eq!(tools[1].input_schema, json!({ "type": "object" }));
        assert_eq!(cursor.as_deref(), Some("p2"));
        let out = call_result(&json!({
            "content": [{ "type": "text", "text": "Echo: hi" }, { "type": "image", "data": "…" }],
            "structuredContent": { "n": 1 }
        }));
        assert_eq!(out["text"], "Echo: hi\n[image]");
        assert_eq!(out["isError"], false);
        assert_eq!(out["structuredContent"]["n"], 1);
    }
}
