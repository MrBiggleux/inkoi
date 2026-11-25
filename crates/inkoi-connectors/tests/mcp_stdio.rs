//! Client MCP de bout en bout (C4b.2) : le serveur de référence (`examples/mcp_reference_server.rs`)
//! est lancé comme un vrai processus stdio, par le connecteur lui-même.

use std::path::PathBuf;

use bestiaire_connectors::Connector;
use inkoi_connectors::mcp::McpConnector;
use serde_json::json;

/// Binaire de l'exemple, construit par `cargo test` à côté des tests (`target/<profil>/examples`).
fn reference_server() -> Option<PathBuf> {
    let deps = std::env::current_exe().ok()?.parent()?.to_path_buf();
    let path = deps
        .parent()?
        .join("examples")
        .join(format!("mcp_reference_server{}", std::env::consts::EXE_SUFFIX));
    path.exists().then_some(path)
}

#[tokio::test]
async fn reference_server_end_to_end() {
    let Some(server) = reference_server() else {
        eprintln!("exemple mcp_reference_server non construit : `cargo test -p inkoi-connectors` le construit");
        return;
    };
    let connector = McpConnector::new();
    connector
        .configure(json!({ "servers": [{
            "id": "ref",
            "name": "Référence",
            "transport": {
                "type": "stdio",
                "command": server.to_string_lossy(),
                "env": [{ "id": "INKOI_MCP_SECRET", "secret": "valeur-secrète" }]
            }
        }] }))
        .unwrap();

    // Deux pages de `tools/list`.
    let listed = connector.invoke("tools", json!({ "server": "ref" })).await.unwrap();
    let names: Vec<_> = listed["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(names, ["echo", "add", "env"]);

    // Appels : le serveur pose une question (`ping`) et journalise avant de répondre.
    let echo = connector
        .invoke(
            "call",
            json!({ "server": "ref", "tool": "echo", "arguments": { "message": "Bonjour" } }),
        )
        .await
        .unwrap();
    assert_eq!(echo, json!({ "isError": false, "text": "Echo: Bonjour" }));
    let add = connector
        .invoke(
            "call",
            json!({ "server": "ref", "tool": "add", "arguments": { "a": 2, "b": 40 } }),
        )
        .await
        .unwrap();
    assert_eq!(add["structuredContent"]["sum"], 42.0);
    // Le secret arrive au serveur par son environnement.
    let env = connector
        .invoke(
            "call",
            json!({ "server": "ref", "tool": "env", "arguments": { "name": "INKOI_MCP_SECRET" } }),
        )
        .await
        .unwrap();
    assert_eq!(env["text"], "valeur-secrète");
    let unknown = connector
        .invoke("call", json!({ "server": "ref", "tool": "nope" }))
        .await
        .unwrap();
    assert_eq!(unknown["isError"], true);

    // Catalogue : outils gardés en mémoire.
    let catalog = connector.invoke("catalog", json!({})).await.unwrap();
    assert_eq!(catalog[0]["tools"].as_array().unwrap().len(), 3);
    assert!(catalog[0].get("error").is_none());

    // Secrets jamais rendus à l'interface.
    let shown = connector.config().unwrap();
    assert_eq!(shown["servers"][0]["transport"]["env"][0]["secret"], "");
    assert_eq!(shown["servers"][0]["transport"]["env"][0]["hasSecret"], true);
}
