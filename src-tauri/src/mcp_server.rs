//! Serveur MCP d'Inkoi (C4b.3) : `inkoi --mcp --data <dossier>`, lancé par un assistant externe
//! (Claude Code, GitHub Copilot, VS Code…), répond sur l'entrée et la sortie standard en lecture
//! seule (`inkoi_core::mcp`). Désactivé par défaut : les réglages (`mcp.json`, à côté de la base)
//! sont écrits par Réglages › IA › Serveur MCP.
//!
//! - `mcp_server_info` : réglages, commande à donner aux assistants, outils ;
//! - `mcp_server_set` : active ou coupe le serveur, choisit les espaces exposés.

use std::path::{Path, PathBuf};

use inkoi_core::mcp::{self, McpSettings};
use tauri::{AppHandle, Manager};

use crate::error::Result as CmdResult;

/// Fichier des réglages, à côté de la base.
const SETTINGS_FILE: &str = "mcp.json";
/// Base des pages (nom gardé depuis Notylus, voir « Renommage »).
const DATABASE_FILE: &str = "notylus.db";
/// Identifiant Tauri (dossier des données, gardé depuis Notylus).
const IDENTIFIER: &str = "io.github.mrbiggleux.notylus";

/// Dossier des données par défaut, sans Tauri (`app_data_dir` : données de l'utilisateur, puis
/// l'identifiant). La commande donnée aux assistants passe toujours `--data` : ceci n'est qu'un
/// repli.
fn default_data_dir() -> Option<PathBuf> {
    let env = |key: &str| std::env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from);
    let base = if cfg!(windows) {
        env("APPDATA")
    } else if cfg!(target_os = "macos") {
        env("HOME").map(|h| h.join("Library").join("Application Support"))
    } else {
        env("XDG_DATA_HOME").or_else(|| env("HOME").map(|h| h.join(".local").join("share")))
    };
    base.map(|b| b.join(IDENTIFIER))
}

/// Dossier des données donné par `--data <dossier>`, sinon celui par défaut.
fn data_dir(args: &[String]) -> Option<PathBuf> {
    args.iter()
        .position(|a| a == "--data")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
        .or_else(default_data_dir)
}

/// Lance le serveur si `--mcp` est le premier argument : code de sortie, `None` sinon.
pub fn run_if_asked() -> Option<i32> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    (args.first().map(String::as_str) == Some("--mcp")).then(|| run(&args))
}

fn run(args: &[String]) -> i32 {
    let Some(dir) = data_dir(args) else {
        eprintln!("Inkoi (MCP) : dossier des données introuvable, passez --data <dossier>.");
        return 1;
    };
    let settings = mcp::settings(&dir.join(SETTINGS_FILE));
    if !settings.enabled {
        eprintln!("Le serveur MCP d'Inkoi est désactivé : activez-le dans Inkoi, Réglages › IA › Serveur MCP.");
        return 1;
    }
    let store = match mcp::open_database(&dir.join(DATABASE_FILE)) {
        Ok(store) => store,
        Err(e) => {
            eprintln!("Inkoi (MCP) : {e}");
            return 1;
        }
    };
    let server = mcp::Server::new(store, settings.spaces);
    match server.serve(std::io::stdin().lock(), std::io::stdout().lock()) {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("Inkoi (MCP) : {e}");
            1
        }
    }
}

/// Réglages du serveur, commande qui le lance et outils, pour l'interface.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub enabled: bool,
    /// Espaces exposés ; vide : tous.
    pub spaces: Vec<String>,
    pub command: String,
    pub args: Vec<String>,
    pub tools: Vec<String>,
}

fn settings_file(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(app.path().app_data_dir()?.join(SETTINGS_FILE))
}

/// Exécutable à lancer : sous Linux en AppImage, le fichier `.AppImage` lui-même (l'exécutable
/// courant est dans un dossier monté le temps du lancement).
fn command() -> String {
    std::env::var("APPIMAGE")
        .ok()
        .filter(|p| !p.is_empty())
        .or_else(|| std::env::current_exe().ok().map(|p| p.to_string_lossy().into_owned()))
        .unwrap_or_else(|| "inkoi".into())
}

fn info(file: &Path, data: &Path) -> McpServerInfo {
    let settings = mcp::settings(file);
    McpServerInfo {
        enabled: settings.enabled,
        spaces: settings.spaces,
        command: command(),
        args: vec!["--mcp".into(), "--data".into(), data.to_string_lossy().into_owned()],
        tools: mcp::tool_names(),
    }
}

#[tauri::command]
pub async fn mcp_server_info(app: AppHandle) -> CmdResult<McpServerInfo> {
    let file = settings_file(&app)?;
    let data = app.path().app_data_dir()?;
    tauri::async_runtime::spawn_blocking(move || info(&file, &data))
        .await
        .map_err(|e| err!(Io).detail(e))
}

#[tauri::command]
pub async fn mcp_server_set(app: AppHandle, enabled: bool, spaces: Vec<String>) -> CmdResult<McpServerInfo> {
    let file = settings_file(&app)?;
    let data = app.path().app_data_dir()?;
    tauri::async_runtime::spawn_blocking(move || {
        mcp::save_settings(&file, &McpSettings { enabled, spaces })?;
        Ok(info(&file, &data))
    })
    .await
    .map_err(|e| err!(Io).detail(e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_data_folder_comes_from_the_arguments_first() {
        let args = ["--mcp", "--data", "/tmp/inkoi"].map(String::from);
        assert_eq!(data_dir(&args), Some(PathBuf::from("/tmp/inkoi")));
        // Sans `--data` : le dossier par défaut, qui finit par l'identifiant gardé de Notylus.
        if let Some(dir) = data_dir(&["--mcp".to_owned()]) {
            assert!(dir.ends_with(IDENTIFIER));
        }
    }

    #[test]
    fn a_disabled_server_refuses_to_start() {
        let dir = tempfile::tempdir().unwrap();
        let args = ["--mcp", "--data", dir.path().to_str().unwrap()].map(String::from);
        assert_eq!(run(&args), 1);
        // Activé mais sans base : refusé aussi.
        mcp::save_settings(
            &dir.path().join(SETTINGS_FILE),
            &McpSettings {
                enabled: true,
                spaces: Vec::new(),
            },
        )
        .unwrap();
        assert_eq!(run(&args), 1);
    }

    #[test]
    fn the_identifier_matches_tauri_conf() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], IDENTIFIER);
    }
}
