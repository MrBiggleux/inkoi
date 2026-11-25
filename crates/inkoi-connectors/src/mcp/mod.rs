//! Client MCP (C4b.2) : brancher n'importe quel serveur MCP, local (stdio : une commande lancée
//! par Inkoi) ou distant (Streamable HTTP). Ses outils sont proposés à l'IA dans la discussion
//! (`ai_tools`), **toujours** comme des écritures : chacun attend l'accord de l'utilisateur.
//!
//! Réglages : `{ servers: [{ id, name, enabled, transport }] }` avec
//! `transport` = `{ type: "stdio", command, args, env: [{ id: NOM, secret }] }` ou
//! `{ type: "http", url, token }`. Le jeton et les valeurs des variables d'environnement sont
//! des secrets (`token`, `secret`) : au trousseau, jamais en base ni dans l'interface, qui ne
//! reçoit que `hasToken` / `hasSecret`.
//!
//! Chaque action ouvre une session (lancement du serveur ou connexion), l'initialise, fait sa
//! demande et la ferme. La liste des outils est gardée en mémoire dix minutes.

pub mod http;
pub mod protocol;
pub mod session;

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, RwLock};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use bestiaire_connectors::{ActionSpec, Connector, ConnectorManifest, Error, ErrorCode, Permission, Result};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use self::protocol::{call_result, initialize_params, parse_tools, McpTool};
use self::session::Rpc;

pub const MCP: &str = "mcp";

/// Délais : poignée de main et liste des outils, appel d'un outil.
const HANDSHAKE: Duration = Duration::from_secs(30);
const CALL: Duration = Duration::from_secs(120);
/// Durée de vie de la liste des outils gardée en mémoire.
const TOOLS_TTL: Duration = Duration::from_secs(600);
/// Pages de `tools/list` lues au plus.
const MAX_PAGES: usize = 20;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    /// Nom de la variable (sert aussi de clé au trousseau).
    pub id: String,
    #[serde(default)]
    pub secret: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Transport {
    Stdio {
        command: String,
        #[serde(default)]
        args: Vec<String>,
        #[serde(default)]
        env: Vec<EnvVar>,
    },
    Http {
        url: String,
        #[serde(default)]
        token: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    /// Identifiant court (`[a-z0-9-]`, 16 caractères au plus) : il entre dans le nom des outils.
    pub id: String,
    pub name: String,
    #[serde(default = "enabled")]
    pub enabled: bool,
    pub transport: Transport,
}

fn enabled() -> bool {
    true
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct McpConfig {
    #[serde(default)]
    pub servers: Vec<McpServer>,
}

/// Identifiant de serveur valide.
pub fn valid_id(id: &str) -> bool {
    (1..=16).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Vérifie les réglages ; les secrets laissés vides reprennent ceux de `previous` (même serveur,
/// même variable) : l'interface ne les connaît pas et ne les renvoie pas.
pub fn merge(mut config: McpConfig, previous: &McpConfig) -> Result<McpConfig> {
    let mut ids = HashSet::new();
    for server in &mut config.servers {
        server.name = server.name.trim().to_owned();
        if !valid_id(&server.id) || !ids.insert(server.id.clone()) {
            return Err(Error::invalid_input("id").detail(&server.id));
        }
        if server.name.is_empty() {
            return Err(Error::invalid_input("name").detail(&server.id));
        }
        let before = previous
            .servers
            .iter()
            .find(|s| s.id == server.id)
            .map(|s| &s.transport);
        match &mut server.transport {
            Transport::Stdio { command, env, .. } => {
                *command = command.trim().to_owned();
                if command.is_empty() {
                    return Err(Error::invalid_input("command").detail(&server.id));
                }
                let mut names = HashSet::new();
                for var in env.iter_mut() {
                    var.id = var.id.trim().to_owned();
                    if var.id.is_empty()
                        || !var.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                        || !names.insert(var.id.clone())
                    {
                        return Err(Error::invalid_input("env").detail(&var.id));
                    }
                    if var.secret.is_empty() {
                        if let Some(Transport::Stdio { env: old, .. }) = before {
                            if let Some(old) = old.iter().find(|o| o.id == var.id) {
                                var.secret = old.secret.clone();
                            }
                        }
                    }
                }
            }
            Transport::Http { url, token } => {
                *url = url.trim().to_owned();
                http::HttpSession::new(url, None)?;
                if token.is_empty() {
                    if let Some(Transport::Http { token: old, .. }) = before {
                        *token = old.clone();
                    }
                }
            }
        }
    }
    Ok(config)
}

/// Réglages pour l'interface : secrets remplacés par `hasToken` / `hasSecret`.
pub fn public(config: &McpConfig) -> Value {
    let servers: Vec<Value> = config
        .servers
        .iter()
        .map(|server| {
            let mut value = serde_json::to_value(server).unwrap_or(Value::Null);
            match &server.transport {
                Transport::Http { token, .. } => {
                    value["transport"]["token"] = json!("");
                    value["transport"]["hasToken"] = json!(!token.is_empty());
                }
                Transport::Stdio { env, .. } => {
                    value["transport"]["env"] = json!(env
                        .iter()
                        .map(|v| json!({ "id": v.id, "secret": "", "hasSecret": !v.secret.is_empty() }))
                        .collect::<Vec<_>>());
                }
            }
            value
        })
        .collect();
    json!({ "servers": servers })
}

/// Outils d'un serveur, ou l'erreur qui empêche de les lire.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerTools {
    pub server: String,
    pub server_name: String,
    pub tools: Vec<McpTool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub struct McpConnector {
    manifest: ConnectorManifest,
    config: RwLock<McpConfig>,
    tools: Mutex<HashMap<String, (Instant, Vec<McpTool>)>>,
}

impl Default for McpConnector {
    fn default() -> Self {
        Self::new()
    }
}

/// Ouvre une session sur un serveur et l'initialise.
pub async fn connect(server: &McpServer) -> Result<Box<dyn Rpc>> {
    let mut rpc: Box<dyn Rpc> = match &server.transport {
        Transport::Stdio { command, args, env } => {
            let env: Vec<(String, String)> = env.iter().map(|v| (v.id.clone(), v.secret.clone())).collect();
            Box::new(session::spawn(command, args, &env)?)
        }
        Transport::Http { url, token } => Box::new(http::HttpSession::new(url, Some(token.clone()))?),
    };
    rpc.call("initialize", initialize_params(), HANDSHAKE)
        .await
        .map_err(|e| e.subject(server.name.clone()))?;
    rpc.notify("notifications/initialized", json!({})).await?;
    Ok(rpc)
}

/// Tous les outils d'un serveur (pages suivies).
pub async fn list_tools(rpc: &mut dyn Rpc) -> Result<Vec<McpTool>> {
    let mut tools = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..MAX_PAGES {
        let params = cursor
            .as_ref()
            .map(|c| json!({ "cursor": c }))
            .unwrap_or_else(|| json!({}));
        let (page, next) = parse_tools(&rpc.call("tools/list", params, HANDSHAKE).await?);
        tools.extend(page);
        match next {
            Some(next) => cursor = Some(next),
            None => break,
        }
    }
    Ok(tools)
}

impl McpConnector {
    pub fn new() -> Self {
        let action = |id: &str, title: &str, description: &str, input_schema: Value| ActionSpec {
            id: id.into(),
            title: title.into(),
            description: description.into(),
            input_schema,
        };
        let server = json!({ "type": "string", "description": "Identifiant du serveur" });
        Self {
            manifest: ConnectorManifest {
                id: MCP.into(),
                name: "MCP".into(),
                version: env!("CARGO_PKG_VERSION").into(),
                description: "Serveurs MCP (Model Context Protocol) : leurs outils, proposés à l'Assistant avec votre accord pour chaque appel".into(),
                permissions: vec![Permission::Network { hosts: vec!["*".into()] }],
                actions: vec![
                    action("test", "Tester un serveur", "Se connecte au serveur et liste ses outils", json!({ "type": "object", "required": ["server"], "properties": { "server": server } })),
                    action("tools", "Outils d'un serveur", "Outils du serveur, relus", json!({ "type": "object", "required": ["server"], "properties": { "server": server } })),
                    action("catalog", "Outils des serveurs", "Outils de tous les serveurs activés (gardés dix minutes)", json!({ "type": "object", "properties": { "refresh": { "type": "boolean" } } })),
                    action("call", "Appeler un outil", "Appelle un outil d'un serveur", json!({ "type": "object", "required": ["server", "tool"], "properties": { "server": server, "tool": { "type": "string" }, "arguments": { "type": "object" } } })),
                ],
                credentials_from: None,
            },
            config: RwLock::default(),
            tools: Mutex::default(),
        }
    }

    fn server(&self, id: &str) -> Result<McpServer> {
        self.config
            .read()
            .ok()
            .and_then(|c| c.servers.iter().find(|s| s.id == id).cloned())
            .ok_or_else(|| Error::new(ErrorCode::UnknownSite).subject(id.to_owned()))
    }

    async fn fetch_tools(&self, server: &McpServer) -> Result<Vec<McpTool>> {
        let mut rpc = connect(server).await?;
        let tools = list_tools(rpc.as_mut()).await;
        rpc.close().await;
        let tools = tools?;
        if let Ok(mut cache) = self.tools.lock() {
            cache.insert(server.id.clone(), (Instant::now(), tools.clone()));
        }
        Ok(tools)
    }

    fn cached(&self, id: &str) -> Option<Vec<McpTool>> {
        let cache = self.tools.lock().ok()?;
        let (at, tools) = cache.get(id)?;
        (at.elapsed() < TOOLS_TTL).then(|| tools.clone())
    }

    async fn catalog(&self, refresh: bool) -> Vec<ServerTools> {
        let servers: Vec<McpServer> = self
            .config
            .read()
            .map(|c| c.servers.iter().filter(|s| s.enabled).cloned().collect())
            .unwrap_or_default();
        join_all(servers.iter().map(|server| async move {
            let cached = if refresh { None } else { self.cached(&server.id) };
            let result = match cached {
                Some(tools) => Ok(tools),
                None => self.fetch_tools(server).await,
            };
            ServerTools {
                server: server.id.clone(),
                server_name: server.name.clone(),
                tools: result.clone().unwrap_or_default(),
                error: result.err().map(|e| e.to_string()),
            }
        }))
        .await
    }
}

#[async_trait]
impl Connector for McpConnector {
    fn manifest(&self) -> &ConnectorManifest {
        &self.manifest
    }

    fn config(&self) -> Option<Value> {
        self.config.read().ok().map(|c| public(&c))
    }

    fn configure(&self, config: Value) -> Result<Value> {
        let incoming: McpConfig =
            serde_json::from_value(config).map_err(|e| Error::invalid_input("servers").detail(e))?;
        let previous = self.config.read().map(|c| c.clone()).unwrap_or_default();
        let merged = merge(incoming, &previous)?;
        if let Ok(mut current) = self.config.write() {
            *current = merged.clone();
        }
        if let Ok(mut cache) = self.tools.lock() {
            cache.clear();
        }
        serde_json::to_value(merged).map_err(Error::failed)
    }

    async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
        let server_id = || {
            input["server"]
                .as_str()
                .map(str::to_owned)
                .ok_or_else(|| Error::invalid_input("server"))
        };
        match action {
            "test" | "tools" => {
                let server = self.server(&server_id()?)?;
                let tools = self.fetch_tools(&server).await?;
                Ok(json!({ "server": server.id, "tools": tools }))
            }
            "catalog" => Ok(json!(self.catalog(input["refresh"].as_bool().unwrap_or(false)).await)),
            "call" => {
                let server = self.server(&server_id()?)?;
                if !server.enabled {
                    return Err(Error::new(ErrorCode::Disabled).subject(server.id));
                }
                let tool = input["tool"].as_str().ok_or_else(|| Error::invalid_input("tool"))?;
                let arguments = match &input["arguments"] {
                    Value::Object(map) => Value::Object(map.clone()),
                    _ => json!({}),
                };
                let mut rpc = connect(&server).await?;
                let result = rpc
                    .call("tools/call", json!({ "name": tool, "arguments": arguments }), CALL)
                    .await;
                rpc.close().await;
                Ok(call_result(&result?))
            }
            other => Err(Error::new(ErrorCode::UnknownAction).subject(other.to_owned())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stdio(id: &str, env: &[(&str, &str)]) -> McpServer {
        McpServer {
            id: id.into(),
            name: format!("Serveur {id}"),
            enabled: true,
            transport: Transport::Stdio {
                command: "npx".into(),
                args: vec!["-y".into(), "serveur".into()],
                env: env
                    .iter()
                    .map(|(k, v)| EnvVar {
                        id: (*k).into(),
                        secret: (*v).into(),
                    })
                    .collect(),
            },
        }
    }

    #[test]
    fn empty_secrets_keep_the_previous_ones() {
        let previous = McpConfig {
            servers: vec![
                stdio("a", &[("API_KEY", "clé")]),
                McpServer {
                    id: "h".into(),
                    name: "Distant".into(),
                    enabled: true,
                    transport: Transport::Http {
                        url: "https://mcp.exemple.fr/mcp".into(),
                        token: "jeton".into(),
                    },
                },
            ],
        };
        let mut incoming = previous.clone();
        if let Transport::Stdio { env, .. } = &mut incoming.servers[0].transport {
            env[0].secret.clear();
        }
        if let Transport::Http { token, .. } = &mut incoming.servers[1].transport {
            token.clear();
        }
        assert_eq!(merge(incoming, &previous).unwrap(), previous);
        let shown = public(&previous);
        assert_eq!(shown["servers"][0]["transport"]["env"][0]["secret"], "");
        assert_eq!(shown["servers"][0]["transport"]["env"][0]["hasSecret"], true);
        assert_eq!(shown["servers"][1]["transport"]["token"], "");
        assert_eq!(shown["servers"][1]["transport"]["hasToken"], true);
    }

    #[test]
    fn invalid_settings_are_refused() {
        let none = McpConfig::default();
        let bad_id = McpConfig {
            servers: vec![stdio("Pas Bon", &[])],
        };
        assert!(merge(bad_id, &none).is_err());
        let twice = McpConfig {
            servers: vec![stdio("a", &[]), stdio("a", &[])],
        };
        assert!(merge(twice, &none).is_err());
        let bad_env = McpConfig {
            servers: vec![stdio("a", &[("A B", "x")])],
        };
        assert!(merge(bad_env, &none).is_err());
        let mut no_command = stdio("a", &[]);
        if let Transport::Stdio { command, .. } = &mut no_command.transport {
            *command = "  ".into();
        }
        assert!(merge(
            McpConfig {
                servers: vec![no_command]
            },
            &none
        )
        .is_err());
        let ftp = McpServer {
            id: "f".into(),
            name: "F".into(),
            enabled: true,
            transport: Transport::Http {
                url: "ftp://x".into(),
                token: String::new(),
            },
        };
        assert!(merge(McpConfig { servers: vec![ftp] }, &none).is_err());
    }
}
