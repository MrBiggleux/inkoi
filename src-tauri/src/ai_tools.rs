//! Outils de l'IA (C4b.1) : les actions des connecteurs activés, proposées au modèle dans la
//! discussion. La règle (lectures, écritures, confirmation) est dans
//! `inkoi_connectors::ai_tools` ; ici, les commandes :
//!
//! - `ai_tools` : outils proposables et si le fournisseur sait les utiliser ;
//! - `ai_converse` : un tour de conversation en flux (texte vers `inkoi://ai`), outils compris ;
//! - `ai_tool_run` : exécute un appel du modèle selon la décision de l'utilisateur — une
//!   écriture sans confirmation est **bloquée** (`AiToolNotConfirmed`) ; tout est journalisé ;
//! - `ai_tool_log`, `ai_tool_log_clear` : le journal des actions.

use bestiaire_ai::{Message, Reply, Request, StreamEvent, Tool};
use chrono::{SecondsFormat, Utc};
use inkoi_connectors::ai_tools::{
    abbreviate, authorize, catalog, mcp_catalog, push_log, read_log, Decision, Outcome, ToolLogEntry, ToolSpec,
    LOG_TEXT,
};
use inkoi_connectors::mcp::{ServerTools, MCP};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State};

use crate::ai::{effort, legacy_key, stored_config, AiChunk, AI_EVENT};
use crate::commands::invoke_connector;
use crate::error::Result as CmdResult;
use crate::{db, AppState};

/// Réglage du journal des actions des outils.
pub const TOOL_LOG_KEY: &str = "ai.toolLog";

/// Outils proposables et capacité du fournisseur réglé.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTools {
    /// Le fournisseur réglé sait appeler des outils (pas Copilot CLI) ; faux sans réglage.
    pub supported: bool,
    pub tools: Vec<ToolSpec>,
}

/// Outils proposables : actions des connecteurs activés, puis outils des serveurs MCP (C4b.2 ;
/// un serveur injoignable n'en donne simplement aucun).
async fn current_tools(state: &AppState) -> Vec<ToolSpec> {
    let list = state.connectors.read().await.list();
    let mut tools = catalog(&list);
    if list.iter().any(|c| c.enabled && c.manifest.id == MCP) {
        if let Ok(value) = invoke_connector(state, MCP.into(), "catalog".into(), json!({})).await {
            let servers: Vec<ServerTools> = serde_json::from_value(value).unwrap_or_default();
            tools.extend(mcp_catalog(&servers));
        }
    }
    tools
}

#[tauri::command]
pub async fn ai_tools(state: State<'_, AppState>) -> CmdResult<AiTools> {
    let supported = stored_config(&state)
        .map(|(config, _)| config.target().provider.supports_tools())
        .unwrap_or(false);
    Ok(AiTools {
        supported,
        tools: current_tools(&state).await,
    })
}

/// Un tour de conversation : consigne, messages (texte, appels d'outils et leurs résultats).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConverseRequest {
    pub op_id: String,
    #[serde(default)]
    pub system: String,
    pub messages: Vec<Message>,
    /// Proposer les outils des connecteurs activés (accord de l'utilisateur dans la discussion).
    #[serde(default)]
    pub tools: bool,
    #[serde(default)]
    pub max_tokens: Option<u32>,
    #[serde(default)]
    pub effort: Option<String>,
}

/// Envoie la conversation ; le texte part en flux vers l'interface, les appels d'outils
/// reviennent dans la réponse (`toolCalls`, `stop: "tool-use"`) : rien n'est exécuté ici.
#[tauri::command]
pub async fn ai_converse(app: AppHandle, state: State<'_, AppState>, request: AiConverseRequest) -> CmdResult<Reply> {
    let (config, raw) = stored_config(&state)?;
    let legacy = legacy_key(config.provider, &raw);
    let target = config.target();
    let tools: Vec<Tool> = if request.tools && target.provider.supports_tools() {
        current_tools(&state)
            .await
            .into_iter()
            .map(|t| Tool {
                name: t.name,
                description: t.description,
                input_schema: t.input_schema,
            })
            .collect()
    } else {
        Vec::new()
    };
    let body = Request {
        system: request.system,
        messages: request.messages,
        tools,
        max_tokens: request.max_tokens.unwrap_or(4096),
        effort: effort(request.effort.as_deref()),
    };
    let op_id = request.op_id;
    let emit = {
        let op_id = op_id.clone();
        move |event: &StreamEvent| {
            if let StreamEvent::Text { text } = event {
                let _ = app.emit(
                    AI_EVENT,
                    AiChunk {
                        op_id: op_id.clone(),
                        text: text.clone(),
                    },
                );
            }
        }
    };
    let ai = &state.ai;
    let reply = match legacy {
        Some(key) => {
            ai.policy().check(target.provider)?;
            ai.jobs()
                .run(&op_id, |cancel| async move {
                    ai.client().stream(&target, Some(&key), &body, &cancel, emit).await
                })
                .await?
        }
        None => ai.stream(&op_id, &target, &body, emit).await?,
    };
    Ok(reply)
}

/// Résultat d'un appel : la réponse du connecteur, ou rien (refusé).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiToolResult {
    pub outcome: Outcome,
    pub value: Value,
}

async fn log(state: &AppState, entry: ToolLogEntry) -> CmdResult<()> {
    db::write(state, move |s| {
        let mut entries = read_log(s.get_setting(TOOL_LOG_KEY)?);
        push_log(&mut entries, entry);
        s.set_setting(TOOL_LOG_KEY, &json!(entries))?;
        Ok(())
    })
    .await
}

/// Exécute un appel d'outil du modèle selon la décision de l'utilisateur. Une écriture ne part
/// qu'avec `decision: "confirmed"` ; sinon elle est bloquée. Chaque appel est journalisé.
#[tauri::command]
pub async fn ai_tool_run(
    state: State<'_, AppState>,
    name: String,
    input: Value,
    decision: Decision,
) -> CmdResult<AiToolResult> {
    let tool = current_tools(&state)
        .await
        .into_iter()
        .find(|t| t.name == name)
        .ok_or_else(|| err!(AiToolUnknown, name.clone()))?;
    let outcome = authorize(tool.write, decision);
    let mut entry = ToolLogEntry {
        at: Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        tool: tool.name.clone(),
        connector: tool.connector.clone(),
        action: tool.action.clone(),
        write: tool.write,
        outcome,
        ok: false,
        input: abbreviate(&input.to_string(), LOG_TEXT),
        error: None,
    };
    match outcome {
        Outcome::Blocked => {
            log(&state, entry).await?;
            Err(err!(AiToolNotConfirmed, tool.name))
        }
        Outcome::Refused => {
            log(&state, entry).await?;
            Ok(AiToolResult {
                outcome,
                value: Value::Null,
            })
        }
        Outcome::Run => {
            let result = match &tool.mcp {
                // Outil d'un serveur MCP : par l'action `call` du connecteur.
                Some(target) => {
                    let call = json!({ "server": target.server, "tool": target.tool, "arguments": input });
                    invoke_connector(&state, MCP.into(), "call".into(), call).await
                }
                None => invoke_connector(&state, tool.connector.clone(), tool.action.clone(), input).await,
            };
            entry.ok = result.is_ok();
            entry.error = result.as_ref().err().map(|e| format!("{:?}", e.code));
            log(&state, entry).await?;
            Ok(AiToolResult {
                outcome,
                value: result?,
            })
        }
    }
}

#[tauri::command]
pub async fn ai_tool_log(state: State<'_, AppState>) -> CmdResult<Vec<ToolLogEntry>> {
    db::read(&state, |s| Ok(read_log(s.get_setting(TOOL_LOG_KEY)?))).await
}

#[tauri::command]
pub async fn ai_tool_log_clear(state: State<'_, AppState>) -> CmdResult<()> {
    db::write(&state, |s| Ok(s.set_setting(TOOL_LOG_KEY, &json!([]))?)).await
}
