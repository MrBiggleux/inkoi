//! Petit serveur MCP de référence (stdio, JSON-RPC ligne à ligne, protocole 2025-06-18), pour
//! l'essai de bout en bout du client (`tests/mcp_stdio.rs`) : poignée de main, liste des outils
//! en deux pages, une demande `ping` envoyée au client avant chaque appel, notifications de
//! journal, et trois outils :
//!
//! - `echo { message }` → « Echo: … » ;
//! - `add { a, b }` → la somme, en texte et en données structurées ;
//! - `env { name }` → la valeur d'une variable d'environnement (secret transmis par Inkoi).

use std::io::{self, BufRead, Write};

use serde_json::{json, Value};

fn send(out: &mut impl Write, message: &Value) {
    writeln!(out, "{message}").expect("sortie");
    out.flush().expect("sortie");
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required }
    })
}

fn main() {
    eprintln!("serveur de référence prêt");
    let stdin = io::stdin();
    let mut out = io::stdout().lock();
    let mut lines = stdin.lock().lines();
    let mut ping = 0;
    while let Some(Ok(line)) = lines.next() {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let Some(id) = message.get("id").cloned() else {
            continue; // notification (`notifications/initialized`)
        };
        if message.get("method").is_none() {
            continue; // réponse du client à notre `ping`
        }
        let params = &message["params"];
        let result = match message["method"].as_str().unwrap_or_default() {
            "initialize" => json!({
                "protocolVersion": "2025-06-18",
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "inkoi-reference", "version": "1.0.0" }
            }),
            "tools/list" if params["cursor"] == "2" => json!({
                "tools": [
                    tool("add", "Additionne deux nombres", json!({ "a": { "type": "number" }, "b": { "type": "number" } }), &["a", "b"]),
                    tool("env", "Lit une variable d'environnement", json!({ "name": { "type": "string" } }), &["name"]),
                ]
            }),
            "tools/list" => json!({
                "tools": [tool("echo", "Répète le message", json!({ "message": { "type": "string" } }), &["message"])],
                "nextCursor": "2"
            }),
            "tools/call" => {
                // Le serveur interroge le client avant de répondre, et journalise.
                ping += 1;
                send(
                    &mut out,
                    &json!({ "jsonrpc": "2.0", "id": format!("ping-{ping}"), "method": "ping" }),
                );
                send(
                    &mut out,
                    &json!({ "jsonrpc": "2.0", "method": "notifications/message", "params": { "level": "info", "data": "appel" } }),
                );
                let args = &params["arguments"];
                match params["name"].as_str().unwrap_or_default() {
                    "echo" => {
                        json!({ "content": [{ "type": "text", "text": format!("Echo: {}", args["message"].as_str().unwrap_or_default()) }] })
                    }
                    "add" => {
                        let sum = args["a"].as_f64().unwrap_or(0.0) + args["b"].as_f64().unwrap_or(0.0);
                        json!({ "content": [{ "type": "text", "text": sum.to_string() }], "structuredContent": { "sum": sum } })
                    }
                    "env" => {
                        let value = std::env::var(args["name"].as_str().unwrap_or_default()).unwrap_or_default();
                        json!({ "content": [{ "type": "text", "text": value }] })
                    }
                    other => {
                        json!({ "content": [{ "type": "text", "text": format!("outil inconnu : {other}") }], "isError": true })
                    }
                }
            }
            other => {
                send(
                    &mut out,
                    &json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("Method not found: {other}") } }),
                );
                continue;
            }
        };
        send(&mut out, &json!({ "jsonrpc": "2.0", "id": id, "result": result }));
    }
}
