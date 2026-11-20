//! Blocs de commande (#318) : une commande écrite dans une page, lancée **seulement** par un
//! appui de l'utilisateur sur le bouton du bloc.
//!
//! Garde-fous côté moteur (l'interface demande en plus confirmation à la première exécution) :
//! - réglage `commands.blocks` désactivé par défaut ; il n'est jamais repris d'une archive
//!   (`data::importable`) ;
//! - le dossier de travail d'un bloc n'est fixé que par le sélecteur du système
//!   (`shell_pick_dir`) et rangé sur cet appareil dans `commands.dirs`, une clé que
//!   l'interface ne peut pas écrire (absente de `settings_access`) : une page synchronisée ou
//!   importée ne peut pas désigner de dossier ;
//! - rien n'est lancé au chargement, à la synchronisation ou à l'import : seule la commande
//!   `shell_run`, appelée par le bouton, démarre un processus.
//!
//! Sorties standard et d'erreur envoyées ligne à ligne (`inkoi://shell`), plafonnées ;
//! `shell_stop` arrête le processus et ses enfants.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Command;
use tokio::sync::Notify;

use crate::error::Result as CmdResult;
use crate::{db, AppState};

/// Réglage de l'utilisateur : `{ enabled, shell, approved }` (lisible par l'interface).
pub const SETTINGS_KEY: &str = "commands.blocks";
/// Dossiers de travail des blocs sur cet appareil : identifiant du bloc → chemin.
const DIRS_KEY: &str = "commands.dirs";
pub const SHELL_EVENT: &str = "inkoi://shell";
/// Sortie envoyée au plus par exécution ; au-delà, elle est seulement comptée.
const MAX_OUTPUT: usize = 2 * 1024 * 1024;

/// Exécutions en cours : identifiant → signal d'arrêt.
static RUNS: LazyLock<Mutex<HashMap<String, Arc<Notify>>>> = LazyLock::new(Mutex::default);

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    #[serde(default)]
    enabled: bool,
    #[serde(default)]
    shell: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    run_id: String,
    block_id: String,
    command: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ShellChunk {
    run_id: String,
    /// `out` (sortie standard) ou `err` (sortie d'erreur).
    stream: &'static str,
    text: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// Code de retour ; `None` si le processus a été arrêté par un signal.
    code: Option<i32>,
    duration_ms: u64,
    stopped: bool,
    /// Sortie trop longue : la fin n'a pas été envoyée.
    truncated: bool,
}

fn valid_block_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Programme et arguments du shell choisi (`auto` : `$SHELL` en session de connexion sous Unix,
/// pour retrouver le `PATH` de l'utilisateur ; PowerShell sous Windows).
fn shell_command(shell: Option<&str>, command: &str) -> (String, Vec<String>) {
    let unix = |program: &str| (program.to_owned(), vec!["-l".into(), "-c".into(), command.to_owned()]);
    let powershell = |program: &str| {
        (
            program.to_owned(),
            vec![
                "-NoProfile".into(),
                "-NonInteractive".into(),
                "-Command".into(),
                command.to_owned(),
            ],
        )
    };
    match shell.unwrap_or("auto") {
        "sh" => unix("/bin/sh"),
        "bash" => unix("bash"),
        "zsh" => unix("zsh"),
        "powershell" => powershell("powershell"),
        "pwsh" => powershell("pwsh"),
        "cmd" => ("cmd".into(), vec!["/C".into(), command.to_owned()]),
        _ if cfg!(windows) => powershell("powershell"),
        _ => unix(
            &std::env::var("SHELL")
                .ok()
                .filter(|s| !s.is_empty())
                .unwrap_or("/bin/sh".into()),
        ),
    }
}

fn settings(value: Option<Value>) -> Settings {
    value.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

/// Dossier de travail d'un bloc sur cet appareil (`None` s'il n'a pas été choisi).
#[tauri::command]
pub async fn shell_dir(state: State<'_, AppState>, block_id: String) -> CmdResult<Option<String>> {
    if !valid_block_id(&block_id) {
        bail!(InvalidInput, "block");
    }
    let dirs = db::read(&state, |s| s.get_setting(DIRS_KEY)).await?;
    Ok(dirs.and_then(|d| d[&block_id].as_str().map(str::to_owned)))
}

/// Choix du dossier de travail d'un bloc par le sélecteur du système ; rangé sur cet appareil.
#[tauri::command]
pub async fn shell_pick_dir(
    window: WebviewWindow,
    state: State<'_, AppState>,
    block_id: String,
) -> CmdResult<Option<String>> {
    if !valid_block_id(&block_id) {
        bail!(InvalidInput, "block");
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).pick_folder(move |folder| {
        let _ = sender.send(folder);
    });
    let Some(folder) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = folder
        .into_path()
        .map_err(|e| err!(Io).detail(e))?
        .to_string_lossy()
        .into_owned();
    let stored = path.clone();
    db::write(&state, move |s| {
        let mut dirs = s.get_setting(DIRS_KEY)?.filter(Value::is_object).unwrap_or(json!({}));
        dirs[&block_id] = stored.into();
        Ok(s.set_setting(DIRS_KEY, &dirs)?)
    })
    .await?;
    Ok(Some(path))
}

/// Lance la commande d'un bloc (appui sur son bouton) et attend sa fin ; la sortie part en flux.
#[tauri::command]
pub async fn shell_run(app: AppHandle, state: State<'_, AppState>, request: RunRequest) -> CmdResult<RunResult> {
    if !valid_block_id(&request.block_id) || request.run_id.is_empty() {
        bail!(InvalidInput, "block");
    }
    if request.command.trim().is_empty() {
        bail!(InvalidInput, "command");
    }
    let block = request.block_id.clone();
    let (config, dir) = db::read(&state, move |s| {
        let dir = s
            .get_setting(DIRS_KEY)?
            .and_then(|d| d[&block].as_str().map(PathBuf::from));
        Ok((settings(s.get_setting(SETTINGS_KEY)?), dir))
    })
    .await?;
    if !config.enabled {
        bail!(CommandBlocksDisabled);
    }
    let dir = dir.ok_or(err!(CommandNoFolder))?;
    if !dir.is_dir() {
        return Err(err!(CommandNoFolder).subject(dir.to_string_lossy()));
    }

    let (program, args) = shell_command(config.shell.as_deref(), &request.command);
    let run_id = request.run_id.clone();
    execute(&program, &args, &dir, &request.run_id, move |stream, text| {
        let _ = app.emit(
            SHELL_EVENT,
            ShellChunk {
                run_id: run_id.clone(),
                stream,
                text,
            },
        );
    })
    .await
}

/// Lance le processus, transmet ses sorties ligne à ligne à `emit` et attend sa fin (ou
/// `shell_stop`).
async fn execute<E>(program: &str, args: &[String], dir: &Path, run_id: &str, emit: E) -> CmdResult<RunResult>
where
    E: Fn(&'static str, String) + Clone + Send + Sync + 'static,
{
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let started = Instant::now();
    let mut child = command
        .spawn()
        .map_err(|e| err!(CommandFailed).subject(program).detail(e))?;

    let stop = Arc::new(Notify::new());
    if let Ok(mut runs) = RUNS.lock() {
        runs.insert(run_id.to_owned(), stop.clone());
    }
    let sent = Arc::new(AtomicUsize::new(0));
    let forward = |reader: Option<Box<dyn AsyncRead + Unpin + Send>>, stream: &'static str| {
        let emit = emit.clone();
        let sent = sent.clone();
        tokio::spawn(async move {
            let Some(reader) = reader else { return };
            let mut lines = BufReader::new(reader);
            let mut line = Vec::new();
            while lines.read_until(b'\n', &mut line).await.unwrap_or(0) > 0 {
                let total = sent.fetch_add(line.len(), Ordering::Relaxed) + line.len();
                if total <= MAX_OUTPUT {
                    emit(stream, String::from_utf8_lossy(&line).into_owned());
                }
                line.clear();
            }
        })
    };
    let out = forward(child.stdout.take().map(|r| Box::new(r) as _), "out");
    let err_task = forward(child.stderr.take().map(|r| Box::new(r) as _), "err");

    let mut stopped = false;
    let status = tokio::select! {
        status = child.wait() => status,
        () = stop.notified() => {
            stopped = true;
            terminate(&mut child).await;
            child.wait().await
        }
    };
    // Un programme lancé en arrière-plan par la commande peut garder les sorties ouvertes : on
    // n'attend pas sa fin au-delà d'un court délai.
    let _ = tokio::time::timeout(Duration::from_secs(2), async {
        let _ = tokio::join!(out, err_task);
    })
    .await;
    if let Ok(mut runs) = RUNS.lock() {
        runs.remove(run_id);
    }
    let status = status.map_err(|e| err!(CommandFailed).detail(e))?;
    Ok(RunResult {
        code: status.code(),
        duration_ms: started.elapsed().as_millis() as u64,
        stopped,
        truncated: sent.load(Ordering::Relaxed) > MAX_OUTPUT,
    })
}

/// Arrête le processus et ses enfants (`npm run build` lance node, qui lance d'autres outils).
async fn terminate(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // Groupe créé par `process_group(0)` : tout l'arbre reçoit le signal.
        let _ = Command::new("kill").args(["-TERM", &format!("-{pid}")]).status().await;
        tokio::time::sleep(Duration::from_millis(400)).await;
        let _ = Command::new("kill").args(["-KILL", &format!("-{pid}")]).status().await;
    }
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let _ = Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .creation_flags(0x0800_0000)
            .status()
            .await;
    }
    let _ = child.start_kill();
}

/// Arrête une exécution en cours (bouton « Arrêter » du bloc).
#[tauri::command]
pub async fn shell_stop(run_id: String) -> CmdResult<()> {
    if let Some(stop) = RUNS.lock().ok().and_then(|r| r.get(&run_id).cloned()) {
        stop.notify_one();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desactive_par_defaut() {
        assert!(!settings(None).enabled);
        assert!(!settings(Some(json!({ "shell": "bash" }))).enabled);
        assert!(!settings(Some(json!("n'importe quoi"))).enabled);
        assert!(settings(Some(json!({ "enabled": true }))).enabled);
    }

    #[test]
    fn identifiants_de_bloc() {
        assert!(valid_block_id("0f3c2b1a-9d8e-4f00-8a1b-2c3d4e5f6a7b"));
        assert!(!valid_block_id(""));
        assert!(!valid_block_id("../../etc"));
        assert!(!valid_block_id(&"a".repeat(65)));
    }

    #[test]
    fn shells() {
        let (program, args) = shell_command(Some("bash"), "npm run build");
        assert_eq!(program, "bash");
        assert_eq!(args, ["-l", "-c", "npm run build"]);
        let (program, args) = shell_command(Some("pwsh"), "dir");
        assert_eq!(program, "pwsh");
        assert_eq!(args.last().map(String::as_str), Some("dir"));
        // La commande reste un seul argument : rien n'est découpé ni interprété ici.
        let (_, args) = shell_command(Some("sh"), "echo 'a b'; ls");
        assert_eq!(args.last().map(String::as_str), Some("echo 'a b'; ls"));
        let (program, _) = shell_command(Some("cmd"), "dir");
        assert_eq!(program, "cmd");
    }

    type Seen = Arc<Mutex<Vec<(&'static str, String)>>>;

    fn collector() -> (Seen, impl Fn(&'static str, String) + Clone + Send + Sync + 'static) {
        let seen: Seen = Arc::default();
        let log = seen.clone();
        (seen, move |stream, text| log.lock().unwrap().push((stream, text)))
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sorties_code_et_dossier() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("repere.txt"), "").unwrap();
        let (seen, emit) = collector();
        let args = vec!["-c".to_owned(), "ls; echo erreur >&2; exit 3".to_owned()];
        let result = execute("/bin/sh", &args, dir.path(), "essai-1", emit).await.unwrap();
        assert_eq!(result.code, Some(3));
        assert!(!result.stopped && !result.truncated);
        let seen = seen.lock().unwrap();
        assert!(seen.contains(&("out", "repere.txt\n".into())), "{seen:?}");
        assert!(seen.contains(&("err", "erreur\n".into())), "{seen:?}");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn arret_du_processus_et_de_ses_enfants() {
        let dir = tempfile::tempdir().unwrap();
        let (_, emit) = collector();
        let args = vec!["-c".to_owned(), "sleep 30 & sleep 30; echo fin".to_owned()];
        let run = tokio::spawn(async move { execute("/bin/sh", &args, dir.path(), "essai-2", emit).await });
        tokio::time::sleep(Duration::from_millis(300)).await;
        shell_stop("essai-2".into()).await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(5), run)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(result.stopped);
        assert_ne!(result.code, Some(0));
    }

    #[tokio::test]
    async fn shell_introuvable() {
        let dir = tempfile::tempdir().unwrap();
        let (_, emit) = collector();
        let error = execute("inkoi-shell-absent", &[], dir.path(), "essai-3", emit)
            .await
            .unwrap_err();
        assert_eq!(error.code, crate::error::ErrorCode::CommandFailed);
    }
}
