//! Essai de bout en bout du client MCP d'Inkoi contre un vrai serveur, par le connecteur lui-même
//! (réglages, liste des outils, appel) :
//!
//! ```text
//! cargo run -p inkoi-connectors --example mcp_probe -- stdio npx -y @modelcontextprotocol/server-everything
//! cargo run -p inkoi-connectors --example mcp_probe -- http http://localhost:3001/mcp
//! ```
//!
//! Appelle `echo` (serveur de référence) s'il existe, sinon le premier outil sans paramètre.

use bestiaire_connectors::Connector;
use inkoi_connectors::mcp::McpConnector;
use serde_json::json;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let transport = match args.first().map(String::as_str) {
        Some("stdio") if args.len() >= 2 => json!({ "type": "stdio", "command": args[1], "args": args[2..] }),
        Some("http") if args.len() == 2 => json!({ "type": "http", "url": args[1] }),
        _ => {
            eprintln!("usage : mcp_probe stdio <commande> [arguments…] | mcp_probe http <adresse>");
            std::process::exit(2);
        }
    };
    let connector = McpConnector::new();
    connector
        .configure(json!({ "servers": [{ "id": "ref", "name": "Référence", "transport": transport }] }))
        .expect("réglages");
    let started = std::time::Instant::now();
    let listed = connector
        .invoke("tools", json!({ "server": "ref" }))
        .await
        .expect("liste des outils");
    let tools = listed["tools"].as_array().cloned().unwrap_or_default();
    println!("{} outils en {:?} :", tools.len(), started.elapsed());
    for tool in &tools {
        println!(
            "  - {} : {}",
            tool["name"].as_str().unwrap_or("?"),
            tool["description"].as_str().unwrap_or("").lines().next().unwrap_or("")
        );
    }
    let (name, arguments) = if tools.iter().any(|t| t["name"] == "echo") {
        ("echo".to_owned(), json!({ "message": "Bonjour depuis Inkoi" }))
    } else {
        let first = tools.first().expect("aucun outil");
        (first["name"].as_str().unwrap_or_default().to_owned(), json!({}))
    };
    let result = connector
        .invoke("call", json!({ "server": "ref", "tool": name, "arguments": arguments }))
        .await
        .expect("appel");
    println!("appel de « {name} » : {result}");
    let catalog = connector.invoke("catalog", json!({})).await.expect("catalogue");
    println!(
        "catalogue (gardé en mémoire) : {} serveur(s)",
        catalog.as_array().map_or(0, Vec::len)
    );
}
