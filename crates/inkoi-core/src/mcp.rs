//! Serveur MCP d'Inkoi (C4b.3, Model Context Protocol, transport stdio) : un assistant externe
//! (Claude Code, GitHub Copilot, VS Code…) consulte les pages, la recherche et les tâches.
//! Transport repris de Gitsune (`gitsune-core/src/mcp.rs`).
//!
//! - Lecture seule : la base est ouverte par une connexion `query_only` ([`SqliteStore::open_reader`]),
//!   aucun outil n'écrit.
//! - Le journal verrouillé n'est jamais exposé : une entrée scellée est absente de toutes les
//!   réponses (liste, recherche, tâches) et sa lecture répond « page introuvable ».
//! - Espaces choisis : seules les pages des espaces cochés dans les réglages (tous si aucun).
//! - Désactivé par défaut (`mcp.json` à côté de la base) : lancé désactivé, le serveur refuse.
//!
//! JSON-RPC 2.0, un message par ligne. Descriptions des outils en anglais : elles s'adressent
//! aux modèles.

use std::io::{BufRead, Write};
use std::path::Path;

use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::model::PageKind;
use crate::search::{MARK_END, MARK_START};
use crate::store::SqliteStore;

/// Versions du protocole comprises (la plus récente d'abord).
const PROTOCOL_VERSIONS: [&str; 4] = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
/// Limites par appel.
const MAX_SEARCH: usize = 50;
const MAX_PAGES: usize = 500;
const MAX_TASKS: usize = 500;
/// Texte d'une page renvoyé par défaut et au plus (caractères).
const DEFAULT_CHARS: usize = 20_000;
const MAX_CHARS: usize = 100_000;
/// `LIKE` d'un contenu scellé (journal verrouillé, #111) : repéré sans lire le contenu.
const SEALED_LIKE: &str = "{\"$sealed\":%";

/// `mcp.json` : réglages du serveur, écrits par l'interface.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    #[serde(default)]
    pub enabled: bool,
    /// Espaces exposés ; vide : tous.
    #[serde(default)]
    pub spaces: Vec<String>,
}

/// Réglages lus (absents ou illisibles : désactivé).
pub fn settings(file: &Path) -> McpSettings {
    std::fs::read(file)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

/// Écrit les réglages (fichier temporaire puis renommage : jamais à moitié écrit).
pub fn save_settings(file: &Path, settings: &McpSettings) -> std::io::Result<()> {
    let bytes = serde_json::to_vec_pretty(settings).unwrap_or_default();
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, file)
}

/// Noms des outils, pour l'interface.
pub fn tool_names() -> Vec<String> {
    tools()
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["name"].as_str().map(str::to_owned))
        .collect()
}

enum ToolError {
    Unknown,
    Failed(String),
}

impl From<crate::CoreError> for ToolError {
    fn from(e: crate::CoreError) -> Self {
        ToolError::Failed(e.to_string())
    }
}

impl From<rusqlite::Error> for ToolError {
    fn from(e: rusqlite::Error) -> Self {
        ToolError::Failed(e.to_string())
    }
}

type ToolResult = Result<Value, ToolError>;

pub struct Server {
    store: SqliteStore,
    /// Espaces exposés ; vide : tous.
    spaces: Vec<String>,
}

impl Server {
    /// Serveur sur une connexion de lecture (jamais un écrivain : rien ne doit pouvoir écrire).
    pub fn new(store: SqliteStore, spaces: Vec<String>) -> Self {
        Self { store, spaces }
    }

    /// Boucle du serveur : un message JSON par ligne lu, une réponse par ligne écrite.
    pub fn serve(&self, input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
        for line in input.lines() {
            let line = line?;
            if line.trim().is_empty() {
                continue;
            }
            let response = match serde_json::from_str::<Value>(&line) {
                Ok(message) => self.handle(&message),
                Err(e) => Some(error(Value::Null, -32700, &format!("parse error: {e}"))),
            };
            if let Some(response) = response {
                writeln!(output, "{response}")?;
                output.flush()?;
            }
        }
        Ok(())
    }

    /// Réponse à un message (`None` : notification ou réponse, rien à répondre).
    pub fn handle(&self, message: &Value) -> Option<Value> {
        let id = message.get("id").cloned().filter(|id| !id.is_null())?;
        let method = message.get("method").and_then(Value::as_str)?;
        let params = &message["params"];
        Some(match method {
            "initialize" => {
                let asked = params["protocolVersion"].as_str().unwrap_or_default();
                let version = PROTOCOL_VERSIONS
                    .iter()
                    .find(|v| **v == asked)
                    .unwrap_or(&PROTOCOL_VERSIONS[0]);
                result(
                    id,
                    json!({
                        "protocolVersion": version,
                        "capabilities": { "tools": { "listChanged": false } },
                        "serverInfo": {
                            "name": "inkoi",
                            "title": "Inkoi",
                            "version": env!("CARGO_PKG_VERSION"),
                        },
                        "instructions": "Read-only access to the user's Inkoi notes: pages \
                            (documents, databases, projects…), full-text search and dated tasks. \
                            Use search_pages or list_pages to find a page, then read_page with \
                            its id. Locked journal entries are never available.",
                    }),
                )
            }
            "ping" => result(id, json!({})),
            "tools/list" => result(id, json!({ "tools": tools() })),
            "tools/call" => {
                let name = params["name"].as_str().unwrap_or_default();
                let args = &params["arguments"];
                match self.call(name, args) {
                    Ok(value) => result(
                        id,
                        json!({
                            "content": [{ "type": "text", "text": value.to_string() }],
                            "structuredContent": value,
                            "isError": false,
                        }),
                    ),
                    Err(ToolError::Unknown) => error(id, -32602, &format!("unknown tool: {name}")),
                    Err(ToolError::Failed(message)) => result(
                        id,
                        json!({
                            "content": [{ "type": "text", "text": message }],
                            "isError": true,
                        }),
                    ),
                }
            }
            _ => error(id, -32601, &format!("method not found: {method}")),
        })
    }

    fn call(&self, name: &str, args: &Value) -> ToolResult {
        match name {
            "list_spaces" => self.list_spaces(),
            "search_pages" => self.search_pages(args),
            "list_pages" => self.list_pages(args),
            "read_page" => self.read_page(args),
            "list_tasks" => self.list_tasks(args),
            _ => Err(ToolError::Unknown),
        }
    }

    /* ── Règles d'accès ─────────────────────────────────────────────────── */

    fn space_allowed(&self, space: &str) -> bool {
        self.spaces.is_empty() || self.spaces.iter().any(|s| s == space)
    }

    /// Espace demandé par l'assistant : il doit être exposé.
    fn requested_space(&self, args: &Value) -> Result<Option<String>, ToolError> {
        match args["space"].as_str().filter(|s| !s.is_empty()) {
            Some(space) if !self.space_allowed(space) => Err(ToolError::Failed(format!("unknown space: {space}"))),
            other => Ok(other.map(str::to_owned)),
        }
    }

    /// Page exposée : son espace est permis et ce n'est pas une entrée scellée du journal.
    /// Titre, type, parent, espace et date de mise à jour ; `None` sinon (introuvable).
    fn visible(&self, id: &str) -> Result<Option<PageRow>, ToolError> {
        let row = self
            .store
            .conn
            .query_row(
                "SELECT id, title, kind, parent_id, space_id, updated_at, content LIKE ?2 FROM pages WHERE id = ?1",
                params![id, SEALED_LIKE],
                |r| Ok((page_row(r)?, r.get::<_, bool>(6)?)),
            )
            .optional()?;
        Ok(row.and_then(|(page, sealed)| (!sealed && self.space_allowed(&page.space)).then_some(page)))
    }

    /* ── Outils ─────────────────────────────────────────────────────────── */

    fn list_spaces(&self) -> ToolResult {
        let spaces: Vec<Value> = self
            .store
            .list_spaces()?
            .into_iter()
            .filter(|s| self.space_allowed(&s.id))
            .map(|s| {
                let name = if s.name.is_empty() && s.id == crate::PERSONAL_SPACE {
                    "Personal".to_owned()
                } else {
                    s.name
                };
                json!({ "id": s.id, "name": name, "pages": s.pages })
            })
            .collect();
        Ok(json!({ "spaces": spaces }))
    }

    fn search_pages(&self, args: &Value) -> ToolResult {
        let query = args["query"].as_str().unwrap_or_default().trim();
        if query.is_empty() {
            return Err(ToolError::Failed("query is required".into()));
        }
        let limit = limit(args, 20, MAX_SEARCH);
        let space = self.requested_space(args)?;
        // Quelques résultats de plus, ceux des espaces non exposés étant retirés ensuite.
        let wanted = if self.spaces.is_empty() || space.is_some() {
            limit
        } else {
            (limit * 4).min(200)
        };
        let mut results = Vec::new();
        for hit in self.store.search_in(query, wanted, space.as_deref())? {
            let Some(page) = self.visible(&hit.page_id)? else {
                continue;
            };
            results.push(json!({
                "id": page.id,
                "title": page.title,
                "kind": page.kind,
                "space": page.space,
                "snippet": hit.snippet.replace([MARK_START, MARK_END], "**"),
            }));
            if results.len() == limit {
                break;
            }
        }
        Ok(json!({ "results": results }))
    }

    fn list_pages(&self, args: &Value) -> ToolResult {
        let limit = limit(args, 100, MAX_PAGES);
        let space = self.requested_space(args)?;
        let parent = args["parentId"].as_str().filter(|p| !p.is_empty());
        if let Some(parent) = parent {
            if self.visible(parent)?.is_none() {
                return Err(ToolError::Failed(format!("page not found: {parent}")));
            }
        }
        // Sous-pages d'une page, ou pages racines : par l'index du parent, jamais toute la base.
        let mut stmt = self.store.conn.prepare_cached(
            "SELECT p.id, p.title, p.kind, p.parent_id, p.space_id, p.updated_at,
                    EXISTS (SELECT 1 FROM pages c WHERE c.parent_id = p.id)
             FROM pages p
             WHERE p.parent_id IS ?1 AND (?2 IS NULL OR p.space_id = ?2) AND p.content NOT LIKE ?3
             ORDER BY p.position
             LIMIT ?4",
        )?;
        let rows = stmt.query_map(params![parent, space, SEALED_LIKE, (MAX_PAGES * 2) as i64], |r| {
            Ok((page_row(r)?, r.get::<_, bool>(6)?))
        })?;
        let mut pages = Vec::new();
        let mut more = false;
        for row in rows {
            let (page, children) = row?;
            if !self.space_allowed(&page.space) {
                continue;
            }
            if pages.len() == limit {
                more = true;
                break;
            }
            let mut value = page.to_json();
            value["hasChildren"] = json!(children);
            pages.push(value);
        }
        Ok(json!({ "pages": pages, "truncated": more }))
    }

    fn read_page(&self, args: &Value) -> ToolResult {
        let id = args["id"].as_str().unwrap_or_default();
        let Some(page) = self.visible(id)? else {
            return Err(ToolError::Failed(format!("page not found: {id}")));
        };
        let max = limit_named(args, "maxChars", DEFAULT_CHARS, MAX_CHARS);
        let full = self.store.get_page(id)?;
        let mut text = String::new();
        for block in crate::search::extract(&full.kind, &full.content) {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(&block.text);
        }
        let truncated = text.chars().count() > max;
        if truncated {
            text = text.chars().take(max).collect();
        }
        let children: Vec<Value> = self
            .store
            .conn
            .prepare_cached(
                "SELECT id, title, kind, parent_id, space_id, updated_at FROM pages
                 WHERE parent_id = ?1 AND content NOT LIKE ?2 ORDER BY position LIMIT ?3",
            )?
            .query_map(params![id, SEALED_LIKE, MAX_PAGES as i64], page_row)?
            .filter_map(|r| r.ok())
            .map(|c| json!({ "id": c.id, "title": c.title, "kind": c.kind }))
            .collect();
        let mut value = page.to_json();
        value["text"] = json!(text);
        value["truncated"] = json!(truncated);
        value["children"] = json!(children);
        if text.is_empty() && !matches!(full.kind, PageKind::Document | PageKind::Database | PageKind::Project) {
            value["note"] = json!("This kind of page (ink, diagram…) has no text.");
        }
        Ok(value)
    }

    fn list_tasks(&self, args: &Value) -> ToolResult {
        let limit = limit(args, 100, MAX_TASKS);
        let from = date_arg(args, "from")?;
        let to = date_arg(args, "to")?;
        let include_done = args["includeDone"].as_bool().unwrap_or(false);
        let space = self.requested_space(args)?;
        // Par l'index des dates ; `to` compte toute la journée (`YYYY-MM-DDTHH:mm` aussi).
        let mut stmt = self.store.conn.prepare_cached(
            "SELECT t.page_id, t.row_id, t.title, t.date, t.done, t.priority, t.flagged, t.repeat,
                    p.title, p.space_id
             FROM tasks t JOIN pages p ON p.id = t.page_id
             WHERE (?1 IS NULL OR t.date >= ?1) AND (?2 IS NULL OR t.date < ?2 || 'U')
               AND (?3 OR NOT t.done) AND (?4 IS NULL OR p.space_id = ?4)
               AND p.content NOT LIKE ?5
             ORDER BY t.date, t.page_id, t.seq
             LIMIT ?6",
        )?;
        let rows = stmt.query_map(
            params![from, to, include_done, space, SEALED_LIKE, (MAX_TASKS * 2) as i64],
            |r| {
                Ok(json!({
                    "pageId": r.get::<_, String>(0)?,
                    "rowId": r.get::<_, String>(1)?,
                    "title": r.get::<_, String>(2)?,
                    "date": r.get::<_, String>(3)?,
                    "done": r.get::<_, bool>(4)?,
                    "priority": r.get::<_, Option<String>>(5)?,
                    "flagged": r.get::<_, bool>(6)?,
                    "repeat": r.get::<_, Option<String>>(7)?,
                    "pageTitle": r.get::<_, String>(8)?,
                    "space": r.get::<_, String>(9)?,
                }))
            },
        )?;
        let mut tasks = Vec::new();
        let mut more = false;
        for task in rows {
            let task = task?;
            if !self.space_allowed(task["space"].as_str().unwrap_or_default()) {
                continue;
            }
            if tasks.len() == limit {
                more = true;
                break;
            }
            tasks.push(task);
        }
        Ok(json!({ "tasks": tasks, "truncated": more }))
    }
}

/// Ligne d'une page (sans son contenu).
struct PageRow {
    id: String,
    title: String,
    kind: String,
    parent: Option<String>,
    space: String,
    updated_at: String,
}

impl PageRow {
    fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "title": self.title,
            "kind": self.kind,
            "parentId": self.parent,
            "space": self.space,
            "updatedAt": self.updated_at,
        })
    }
}

fn page_row(r: &rusqlite::Row) -> rusqlite::Result<PageRow> {
    Ok(PageRow {
        id: r.get(0)?,
        title: r.get(1)?,
        kind: r.get(2)?,
        parent: r.get(3)?,
        space: r.get(4)?,
        updated_at: r.get(5)?,
    })
}

fn limit(args: &Value, default: usize, max: usize) -> usize {
    limit_named(args, "limit", default, max)
}

fn limit_named(args: &Value, key: &str, default: usize, max: usize) -> usize {
    args[key]
        .as_u64()
        .map(|n| (n as usize).clamp(1, max))
        .unwrap_or(default)
}

/// Date `YYYY-MM-DD` facultative.
fn date_arg(args: &Value, key: &str) -> Result<Option<String>, ToolError> {
    match args[key].as_str().filter(|s| !s.is_empty()) {
        None => Ok(None),
        Some(day) if chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok() => Ok(Some(day.to_owned())),
        Some(day) => Err(ToolError::Failed(format!("{key} must be a YYYY-MM-DD date, not {day}"))),
    }
}

fn result(id: Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

fn error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn read_only() -> Value {
    json!({ "readOnlyHint": true, "openWorldHint": false })
}

/// Outils et leurs schémas.
fn tools() -> Value {
    let space = json!({ "type": "string", "description": "Optional space id (see list_spaces)." });
    let mut tools = vec![
        json!({
            "name": "list_spaces",
            "title": "List spaces",
            "description": "Spaces (separate sets of pages) available to you, with their ids.",
            "inputSchema": { "type": "object", "properties": {} },
        }),
        json!({
            "name": "search_pages",
            "title": "Search pages",
            "description": "Full-text search in page titles and contents (accent and case insensitive). \
                Returns the best matching pages with a snippet, matches between **.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words to look for." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": MAX_SEARCH, "default": 20 },
                    "space": space,
                },
                "required": ["query"],
            },
        }),
        json!({
            "name": "list_pages",
            "title": "List pages",
            "description": "Pages of the tree: root pages, or the sub-pages of parentId, in their order.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "parentId": { "type": "string", "description": "Parent page id; omit for root pages." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": MAX_PAGES, "default": 100 },
                    "space": space,
                },
            },
        }),
        json!({
            "name": "read_page",
            "title": "Read a page",
            "description": "Text of a page (documents, databases rows, projects), block by block, \
                with its sub-pages.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "id": { "type": "string", "description": "Page id (from search_pages or list_pages)." },
                    "maxChars": { "type": "integer", "minimum": 1, "maximum": MAX_CHARS, "default": DEFAULT_CHARS },
                },
                "required": ["id"],
            },
        }),
        json!({
            "name": "list_tasks",
            "title": "List tasks",
            "description": "Dated tasks and deadlines (checkboxes with a date, database dates), by date. \
                Dates are local, YYYY-MM-DD or YYYY-MM-DDTHH:mm.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "from": { "type": "string", "description": "First day, YYYY-MM-DD." },
                    "to": { "type": "string", "description": "Last day (included), YYYY-MM-DD." },
                    "includeDone": { "type": "boolean", "default": false },
                    "limit": { "type": "integer", "minimum": 1, "maximum": MAX_TASKS, "default": 100 },
                    "space": space,
                },
            },
        }),
    ];
    for tool in &mut tools {
        tool["annotations"] = read_only();
    }
    Value::Array(tools)
}

/// Ouvre la base pour le serveur : en lecture seule, et seulement si son schéma est celui de
/// cette version (une base pas encore migrée attend qu'Inkoi l'ouvre : le serveur ne migre rien).
pub fn open_database(path: &Path) -> Result<SqliteStore, String> {
    if !path.exists() {
        return Err(format!("base introuvable : {}", path.display()));
    }
    let store = SqliteStore::open_reader(path).map_err(|e| e.to_string())?;
    let version = store.schema_version().map_err(|e| e.to_string())?;
    if version != crate::store::SCHEMA_VERSION {
        return Err(format!(
            "la base est au schéma {version}, cette version d'Inkoi attend {} : ouvrez Inkoi une fois",
            crate::store::SCHEMA_VERSION
        ));
    }
    Ok(store)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use crate::NewSpace;

    fn page(store: &SqliteStore, title: &str, parent: Option<&str>, content: Value) -> String {
        page_in(store, title, parent, None, content)
    }

    fn page_in(store: &SqliteStore, title: &str, parent: Option<&str>, space: Option<&str>, content: Value) -> String {
        let id = store
            .create_page_in_space(
                NewPage {
                    parent_id: parent.map(str::to_owned),
                    title: title.into(),
                    icon: None,
                    kind: PageKind::Document,
                },
                space,
            )
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        id
    }

    fn doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
    }

    fn call(server: &Server, name: &str, args: Value) -> Value {
        let response = server
            .handle(&json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": { "name": name, "arguments": args } }))
            .unwrap();
        response["result"].clone()
    }

    #[test]
    fn protocol() {
        let server = Server::new(SqliteStore::open_in_memory().unwrap(), Vec::new());
        let init = server
            .handle(&json!({ "jsonrpc": "2.0", "id": 0, "method": "initialize",
                "params": { "protocolVersion": "2025-06-18", "capabilities": {} } }))
            .unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
        assert_eq!(init["result"]["serverInfo"]["name"], "inkoi");
        assert!(server
            .handle(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }))
            .is_none());
        // Réponse du client à une demande : rien à répondre.
        assert!(server
            .handle(&json!({ "jsonrpc": "2.0", "id": 7, "result": {} }))
            .is_none());
        let list = server
            .handle(&json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }))
            .unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 5);
        assert!(tools.iter().all(|t| t["annotations"]["readOnlyHint"] == true));
        assert_eq!(
            server
                .handle(&json!({ "jsonrpc": "2.0", "id": 3, "method": "resources/list" }))
                .unwrap()["error"]["code"],
            -32601
        );
        assert_eq!(call(&server, "write_page", json!({})), Value::Null);

        let input = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n\nnot json\n";
        let mut out = Vec::new();
        server.serve(input.as_bytes(), &mut out).unwrap();
        let lines: Vec<Value> = String::from_utf8(out)
            .unwrap()
            .lines()
            .map(|l| serde_json::from_str(l).unwrap())
            .collect();
        assert_eq!(lines[0]["result"], json!({}));
        assert_eq!(lines[1]["error"]["code"], -32700);
    }

    #[test]
    fn tools_read_pages_search_and_tasks() {
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = page(&store, "Projet Atlas", None, doc("Plan général"));
        let child = page(
            &store,
            "Réunion",
            Some(&parent),
            doc("Décider du calendrier de l'éléphant"),
        );
        page(
            &store,
            "Tâches",
            None,
            json!({ "type": "doc", "content": [{ "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": false }, "content": [{ "type": "paragraph", "content": [
                    { "type": "text", "text": "Envoyer le rapport " },
                    { "type": "dateMention", "attrs": { "id": "d1", "date": "2026-12-01" } }
                ] }] }
            ] }] }),
        );
        let server = Server::new(store, Vec::new());

        let roots = call(&server, "list_pages", json!({}));
        let titles: Vec<&str> = roots["structuredContent"]["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["title"].as_str().unwrap())
            .collect();
        assert_eq!(titles, ["Projet Atlas", "Tâches"]);
        assert_eq!(roots["structuredContent"]["pages"][0]["hasChildren"], true);
        let sub = call(&server, "list_pages", json!({ "parentId": parent }));
        assert_eq!(sub["structuredContent"]["pages"][0]["id"], child);

        // Recherche sans accents, extrait balisé.
        let found = call(&server, "search_pages", json!({ "query": "elephant" }));
        let hit = &found["structuredContent"]["results"][0];
        assert_eq!(hit["id"], child);
        assert!(hit["snippet"].as_str().unwrap().contains("**éléphant**"));

        let read = call(&server, "read_page", json!({ "id": parent }));
        assert_eq!(read["structuredContent"]["text"], "Plan général");
        assert_eq!(read["structuredContent"]["children"][0]["title"], "Réunion");
        let short = call(&server, "read_page", json!({ "id": child, "maxChars": 6 }));
        assert_eq!(short["structuredContent"]["text"], "Décide");
        assert_eq!(short["structuredContent"]["truncated"], true);

        let tasks = call(
            &server,
            "list_tasks",
            json!({ "from": "2026-11-01", "to": "2026-12-01" }),
        );
        assert_eq!(tasks["structuredContent"]["tasks"][0]["pageTitle"], "Tâches");
        let none = call(&server, "list_tasks", json!({ "to": "2026-11-30" }));
        assert_eq!(none["structuredContent"]["tasks"].as_array().unwrap().len(), 0);
        assert_eq!(
            call(&server, "list_tasks", json!({ "from": "demain" }))["isError"],
            true
        );
        assert_eq!(call(&server, "read_page", json!({ "id": "nope" }))["isError"], true);
        assert_eq!(call(&server, "search_pages", json!({}))["isError"], true);
    }

    #[test]
    fn only_the_chosen_spaces_are_exposed() {
        let store = SqliteStore::open_in_memory().unwrap();
        let work = store
            .create_space(NewSpace {
                name: "Travail".into(),
                icon: None,
                color: None,
            })
            .unwrap();
        let personal = page(&store, "Secret perso", None, doc("mot commun"));
        let pro = page_in(&store, "Compte rendu", None, Some(&work.id), doc("mot commun"));
        let server = Server::new(store, vec![work.id.clone()]);
        let spaces = call(&server, "list_spaces", json!({}));
        assert_eq!(spaces["structuredContent"]["spaces"].as_array().unwrap().len(), 1);
        let found = call(&server, "search_pages", json!({ "query": "commun" }));
        let ids: Vec<&str> = found["structuredContent"]["results"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, [pro.as_str()]);
        assert_eq!(call(&server, "read_page", json!({ "id": personal }))["isError"], true);
        assert_eq!(
            call(&server, "list_pages", json!({ "space": "personal" }))["isError"],
            true
        );
        let roots = call(&server, "list_pages", json!({}));
        assert_eq!(roots["structuredContent"]["pages"].as_array().unwrap().len(), 1);
    }

    /// Entrée scellée du journal (#111) : absente de toutes les réponses, même si un index
    /// en gardait une trace.
    #[test]
    fn a_sealed_journal_entry_is_never_exposed() {
        let store = SqliteStore::open_in_memory().unwrap();
        let open = page(&store, "Ouvert", None, doc("visible"));
        let sealed = page(
            &store,
            "Cher journal",
            None,
            json!({ "type": "doc", "content": [{ "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": false }, "content": [{ "type": "paragraph", "content": [
                    { "type": "text", "text": "confidence secrète " },
                    { "type": "dateMention", "attrs": { "id": "d1", "date": "2026-12-01" } }
                ] }] }
            ] }] }),
        );
        let tasks_before: i64 = store
            .conn
            .query_row("SELECT COUNT(*) FROM tasks WHERE page_id = ?1", [&sealed], |r| r.get(0))
            .unwrap();
        assert!(tasks_before > 0, "la tâche de l'essai doit être indexée");
        // Contenu scellé posé tel quel : la recherche et les tâches en gardent ici une trace.
        store
            .conn
            .execute(
                "UPDATE pages SET content = '{\"$sealed\":{\"v\":1}}' WHERE id = ?1",
                [&sealed],
            )
            .unwrap();
        let server = Server::new(store, Vec::new());
        let pages = call(&server, "list_pages", json!({}));
        let ids: Vec<&str> = pages["structuredContent"]["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, [open.as_str()]);
        for query in ["confidence", "journal"] {
            let found = call(&server, "search_pages", json!({ "query": query }));
            assert_eq!(found["structuredContent"]["results"], json!([]), "{query}");
        }
        let read = call(&server, "read_page", json!({ "id": sealed }));
        assert_eq!(read["isError"], true);
        assert!(!read.to_string().contains("Cher journal"));
        let tasks = call(&server, "list_tasks", json!({ "includeDone": true }));
        assert_eq!(tasks["structuredContent"]["tasks"], json!([]));
    }

    #[test]
    fn settings_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("mcp.json");
        assert_eq!(settings(&file), McpSettings::default());
        let on = McpSettings {
            enabled: true,
            spaces: vec!["personal".into()],
        };
        save_settings(&file, &on).unwrap();
        assert_eq!(settings(&file), on);
        std::fs::write(&file, "pas du json").unwrap();
        assert!(!settings(&file).enabled);
        assert_eq!(tool_names().len(), 5);
    }

    #[test]
    fn the_server_refuses_a_missing_or_old_database() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        assert!(open_database(&path).is_err());
        drop(SqliteStore::open(&path).unwrap());
        assert!(open_database(&path).is_ok());
        let conn = rusqlite::Connection::open(&path).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        drop(conn);
        assert!(open_database(&path).err().unwrap().contains("ouvrez Inkoi"));
    }
}
