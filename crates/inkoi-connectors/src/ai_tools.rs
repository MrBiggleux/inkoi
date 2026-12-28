//! Actions des connecteurs exposées comme outils à l'IA (C4b.1).
//!
//! - **Catalogue** ([`catalog`]) : les actions des connecteurs **activés**, sous le nom
//!   `connecteur__action`, avec leur description et leur JSON Schema (déjà dans les manifestes).
//!   Les actions de compte (connexion, déconnexion, test) ne sont jamais proposées.
//! - **Lecture ou écriture** ([`is_read`]) : seules les actions listées dans [`READS`] sont des
//!   lectures. Toute autre action, y compris une action ajoutée plus tard à un connecteur, est
//!   traitée comme une écriture : par défaut, on demande.
//! - **Règle** ([`authorize`]) : une lecture part d'elle-même ; une écriture ne part qu'avec la
//!   confirmation de l'utilisateur. Sans elle, elle est bloquée, et le refus est journalisé.
//! - **Journal** ([`ToolLogEntry`], [`push_log`]) : chaque appel (exécuté, refusé ou bloqué) est
//!   gardé, [`MAX_LOG`] entrées au plus, les plus récentes d'abord.

use bestiaire_connectors::ConnectorInfo;

use crate::mcp::{ServerTools, MCP};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Séparateur entre connecteur et action dans le nom d'un outil (`github__issues`) : les noms
/// d'outils n'acceptent que lettres, chiffres, `_` et `-`.
pub const SEPARATOR: &str = "__";

/// Entrées gardées dans le journal des actions.
pub const MAX_LOG: usize = 200;

/// Taille gardée des paramètres et du résultat dans le journal (caractères).
pub const LOG_TEXT: usize = 400;

/// Actions de compte, jamais proposées à l'IA (connexion, jetons, essai de configuration).
pub const HIDDEN: &[&str] = &[
    "test",
    "connect",
    "cancel_connect",
    "disconnect",
    "login_start",
    "login_wait",
    "login_cancel",
    "sync",
];

/// Lectures, par connecteur. Toute action absente est une écriture (confirmation demandée).
pub const READS: &[(&str, &[&str])] = &[
    ("github", crate::github_offline::READ_ACTIONS),
    (
        "github",
        &["resolve", "rate_limit", "commit_pull_request", "pull_request"],
    ),
    // Actions (exécutions, journaux), alertes de sécurité et PR de plusieurs dépôts : `GET` ou
    // requête GraphQL sans mutation. Décision de l'auteur, 28 décembre 2026.
    (
        "github",
        &[
            "open_pull_requests",
            "workflow_runs",
            "workflow_run",
            "run_jobs",
            "job_log",
            "security_alerts",
            "code_scanning_alerts",
            "code_scanning_alert",
            "code_scanning_instances",
            "sarif_status",
            "issue_snapshots",
        ],
    ),
    (
        "jira",
        &[
            "get_issue",
            "get_issues",
            "resolve",
            "search",
            "query",
            "my_issues",
            "filters",
            "boards",
            "board",
            "mentions",
            "issue_detail",
            "comments",
            "transitions",
            "assignable_users",
            "projects",
            "issue_types",
        ],
    ),
    (
        "confluence",
        &[
            "favourites",
            "watched",
            "get_pages",
            "resolve",
            "changes",
            "search",
            "page_body",
            "recent",
            "spaces",
            "page_tree",
        ],
    ),
    ("notion", &["search"]),
    ("google-calendar", &["calendars", "events"]),
];

/// Outil proposé au modèle : nom, description, paramètres, et s'il écrit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub name: String,
    pub connector: String,
    pub connector_name: String,
    pub action: String,
    pub title: String,
    pub description: String,
    pub input_schema: Value,
    /// Écriture : jamais sans la confirmation de l'utilisateur.
    pub write: bool,
    /// Outil d'un serveur MCP (C4b.2) : l'appel passe par l'action `call` du connecteur `mcp`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp: Option<McpTarget>,
}

/// Serveur et nom d'origine d'un outil MCP.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct McpTarget {
    pub server: String,
    pub tool: String,
}

/// Longueur maximale d'un nom d'outil chez les fournisseurs.
pub const MAX_NAME: usize = 64;

/// Nom d'outil d'un outil MCP : `mcp__<serveur>__<outil>`, caractères hors `[A-Za-z0-9_-]`
/// remplacés, 64 caractères au plus.
pub fn mcp_tool_name(server: &str, tool: &str) -> String {
    let clean: String = tool
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let name = format!("{MCP}{SEPARATOR}{server}{SEPARATOR}{clean}");
    name.chars().take(MAX_NAME).collect()
}

/// Outils des serveurs MCP : **toujours des écritures** (le client ne peut pas savoir ce que fait
/// l'outil d'un serveur tiers), noms rendus uniques.
pub fn mcp_catalog(servers: &[ServerTools]) -> Vec<ToolSpec> {
    let mut seen = std::collections::HashSet::new();
    servers
        .iter()
        .flat_map(|s| s.tools.iter().map(move |t| (s, t)))
        .filter_map(|(server, tool)| {
            let mut name = mcp_tool_name(&server.server, &tool.name);
            let mut n = 2;
            while !seen.insert(name.clone()) {
                let suffix = format!("_{n}");
                name = mcp_tool_name(&server.server, &tool.name)
                    .chars()
                    .take(MAX_NAME - suffix.len())
                    .collect::<String>()
                    + &suffix;
                n += 1;
                if n > 99 {
                    return None;
                }
            }
            let title = tool.title.clone().unwrap_or_else(|| tool.name.clone());
            Some(ToolSpec {
                name,
                connector: MCP.into(),
                connector_name: server.server_name.clone(),
                action: tool.name.clone(),
                description: format!(
                    "{} (MCP) — {title} : {} (l'utilisateur doit confirmer chaque appel)",
                    server.server_name, tool.description
                ),
                title,
                input_schema: tool.input_schema.clone(),
                write: true,
                mcp: Some(McpTarget {
                    server: server.server.clone(),
                    tool: tool.name.clone(),
                }),
            })
        })
        .collect()
}

/// Nom d'outil d'une action.
pub fn tool_name(connector: &str, action: &str) -> String {
    format!("{connector}{SEPARATOR}{action}")
}

/// Connecteur et action d'un nom d'outil.
pub fn split_name(name: &str) -> Option<(&str, &str)> {
    let (connector, action) = name.split_once(SEPARATOR)?;
    (!connector.is_empty() && !action.is_empty()).then_some((connector, action))
}

/// Lecture connue ; tout le reste est une écriture.
pub fn is_read(connector: &str, action: &str) -> bool {
    READS
        .iter()
        .any(|(c, actions)| *c == connector && actions.contains(&action))
}

/// Outils des connecteurs activés (actions de compte exclues), dans l'ordre des manifestes.
pub fn catalog(connectors: &[ConnectorInfo]) -> Vec<ToolSpec> {
    connectors
        .iter()
        // Le connecteur MCP n'expose pas ses actions génériques : ses outils viennent des serveurs
        // ([`mcp_catalog`]).
        .filter(|c| c.enabled && c.manifest.id != MCP)
        .flat_map(|c| {
            let manifest = &c.manifest;
            manifest
                .actions
                .iter()
                .filter(|a| !HIDDEN.contains(&a.id.as_str()))
                .map(move |a| {
                    let write = !is_read(&manifest.id, &a.id);
                    let mut description = format!("{} — {} : {}", manifest.name, a.title, a.description);
                    if write {
                        description.push_str(" (écriture : l'utilisateur doit la confirmer)");
                    }
                    ToolSpec {
                        name: tool_name(&manifest.id, &a.id),
                        connector: manifest.id.clone(),
                        connector_name: manifest.name.clone(),
                        action: a.id.clone(),
                        title: a.title.clone(),
                        description,
                        input_schema: a.input_schema.clone(),
                        write,
                        mcp: None,
                    }
                })
        })
        .collect()
}

/// Décision de l'utilisateur sur un appel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Decision {
    /// Aucune question posée (lecture).
    Auto,
    /// L'utilisateur a accepté l'écriture.
    Confirmed,
    /// L'utilisateur a refusé.
    Refused,
}

/// Ce qu'il advient d'un appel.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Outcome {
    /// L'action part.
    Run,
    /// Refusée par l'utilisateur : rien ne part.
    Refused,
    /// Écriture sans confirmation : bloquée, rien ne part.
    Blocked,
}

/// Règle des outils : une écriture ne part jamais sans confirmation.
pub fn authorize(write: bool, decision: Decision) -> Outcome {
    match (write, decision) {
        (_, Decision::Refused) => Outcome::Refused,
        (true, Decision::Auto) => Outcome::Blocked,
        _ => Outcome::Run,
    }
}

/// Une entrée du journal des actions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolLogEntry {
    /// Date (RFC 3339).
    pub at: String,
    pub tool: String,
    pub connector: String,
    pub action: String,
    pub write: bool,
    pub outcome: Outcome,
    /// Exécutée sans erreur (faux si refusée, bloquée ou en échec).
    pub ok: bool,
    /// Paramètres, abrégés.
    pub input: String,
    /// Code d'erreur, s'il y en a une.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Texte abrégé à `max` caractères (sans couper un caractère).
pub fn abbreviate(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_owned();
    }
    let mut short: String = text.chars().take(max).collect();
    short.push('…');
    short
}

/// Ajoute une entrée en tête du journal, [`MAX_LOG`] entrées au plus.
pub fn push_log(log: &mut Vec<ToolLogEntry>, entry: ToolLogEntry) {
    log.insert(0, entry);
    log.truncate(MAX_LOG);
}

/// Journal lu tel qu'enregistré ; une valeur illisible donne un journal vide.
pub fn read_log(value: Option<Value>) -> Vec<ToolLogEntry> {
    value.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use bestiaire_connectors::{ActionSpec, ConnectorManifest};
    use serde_json::json;

    fn info(id: &str, enabled: bool, actions: &[&str]) -> ConnectorInfo {
        let mut manifest: ConnectorManifest = serde_json::from_value(json!({
            "id": id, "name": id.to_uppercase(), "version": "1", "description": "", "permissions": [], "actions": []
        }))
        .unwrap();
        manifest.actions = actions
            .iter()
            .map(|a| ActionSpec::new(a, a, "", json!({ "type": "object" })))
            .collect();
        ConnectorInfo { manifest, enabled }
    }

    #[test]
    fn catalog_of_enabled_connectors_without_account_actions() {
        let tools = catalog(&[
            info("github", true, &["issues", "create_issue", "login_start", "test"]),
            info("jira", false, &["search"]),
        ]);
        let names: Vec<_> = tools.iter().map(|t| (t.name.as_str(), t.write)).collect();
        assert_eq!(names, vec![("github__issues", false), ("github__create_issue", true)]);
        assert!(tools[1].description.contains("écriture"));
        assert_eq!(split_name("github__issues"), Some(("github", "issues")));
        assert_eq!(
            split_name("google-calendar__events"),
            Some(("google-calendar", "events"))
        );
        assert_eq!(split_name("issues"), None);
    }

    #[test]
    fn mcp_tools_are_always_writes_with_safe_unique_names() {
        use crate::mcp::protocol::McpTool;
        let tool = |name: &str| McpTool {
            name: name.into(),
            title: None,
            description: "d".into(),
            input_schema: json!({ "type": "object" }),
        };
        let servers = [ServerTools {
            server: "fs".into(),
            server_name: "Fichiers".into(),
            tools: vec![tool("read.file"), tool("read_file"), tool(&"x".repeat(80))],
            error: None,
        }];
        let tools = mcp_catalog(&servers);
        let names: Vec<_> = tools.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(names[0], "mcp__fs__read_file");
        assert_eq!(names[1], "mcp__fs__read_file_2");
        assert_eq!(names[2].len(), MAX_NAME);
        assert!(tools.iter().all(|t| t.write));
        assert_eq!(
            tools[0].mcp,
            Some(McpTarget {
                server: "fs".into(),
                tool: "read.file".into()
            })
        );
        // Les actions génériques du connecteur MCP ne sont pas des outils.
        assert!(catalog(&[info("mcp", true, &["call", "catalog"])]).is_empty());
    }

    #[test]
    fn unknown_actions_are_writes() {
        assert!(is_read("github", "pull_request_lists"));
        assert!(is_read("jira", "issue_detail"));
        assert!(!is_read("jira", "transition"));
        assert!(!is_read("github", "une_action_future"));
        assert!(!is_read("webhooks", "send"));
    }

    /// Écritures de GitHub, une à une : une action ajoutée au kit ou à Inkoi n'est ni ici ni dans
    /// [`READS`], et fait échouer l'essai qui suit. À ranger après avoir lu son code.
    const GITHUB_WRITES: &[&str] = &[
        "add_to_project",
        "comment_issue",
        "comment_pull_request",
        "create_issue",
        "move_project_item",
        "reply_thread",
        "resolve_thread",
        "set_file_viewed",
        "submit_review",
        "update_code_scanning_alert",
        "update_issue",
        "upload_sarif",
    ];

    /// Le vrai registre, tout activé : chaque action de GitHub est classée, dans un seul sens.
    #[test]
    fn every_github_action_is_classified() {
        let client = bestiaire_net::ClientConfig::new(bestiaire_net::AppIdentity::new("Inkoi", "0.1.0"));
        let mut list = crate::registry(&client).list();
        list.iter_mut().for_each(|c| c.enabled = true);
        let tools = catalog(&list);
        let github: Vec<_> = tools.iter().filter(|t| t.connector == "github").collect();
        let mut writes: Vec<_> = github.iter().filter(|t| t.write).map(|t| t.action.as_str()).collect();
        let mut known = GITHUB_WRITES.to_vec();
        writes.sort_unstable();
        known.sort_unstable();
        assert_eq!(writes, known);
        for action in [
            "open_pull_requests",
            "workflow_runs",
            "workflow_run",
            "run_jobs",
            "job_log",
            "security_alerts",
            "code_scanning_alerts",
            "code_scanning_alert",
            "code_scanning_instances",
            "sarif_status",
            "issue_snapshots",
        ] {
            assert!(is_read("github", action), "{action}");
            assert!(github.iter().any(|t| t.action == action && !t.write), "{action}");
        }
    }

    /// Critère de l'issue : aucune écriture sans confirmation.
    #[test]
    fn no_write_without_confirmation() {
        assert_eq!(authorize(true, Decision::Auto), Outcome::Blocked);
        assert_eq!(authorize(true, Decision::Refused), Outcome::Refused);
        assert_eq!(authorize(true, Decision::Confirmed), Outcome::Run);
        assert_eq!(authorize(false, Decision::Auto), Outcome::Run);
        assert_eq!(authorize(false, Decision::Refused), Outcome::Refused);
    }

    #[test]
    fn journal_keeps_the_latest_entries() {
        let entry = |n: usize| ToolLogEntry {
            at: format!("2026-11-25T10:00:{:02}Z", n % 60),
            tool: "github__issues".into(),
            connector: "github".into(),
            action: "issues".into(),
            write: false,
            outcome: Outcome::Run,
            ok: true,
            input: abbreviate(&"x".repeat(n), 5),
            error: None,
        };
        let mut log = Vec::new();
        for n in 0..MAX_LOG + 5 {
            push_log(&mut log, entry(n));
        }
        assert_eq!(log.len(), MAX_LOG);
        assert_eq!(log[0], entry(MAX_LOG + 4));
        assert_eq!(abbreviate("abcdef", 3), "abc…");
        let stored = serde_json::to_value(&log).unwrap();
        assert_eq!(read_log(Some(stored)).len(), MAX_LOG);
        assert!(read_log(Some(json!("illisible"))).is_empty());
    }
}
