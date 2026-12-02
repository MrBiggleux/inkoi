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
/// Délai laissé aux processus d'un bloc entre la demande d'arrêt (`SIGTERM`) et l'arrêt forcé
/// (`SIGKILL`).
#[cfg(unix)]
const GRACE: Duration = Duration::from_millis(400);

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
        // Groupe créé par `process_group(0)` : il porte le numéro du processus, et tout l'arbre
        // reçoit le signal. Un échec n'arrête rien ici : `start_kill` reste le dernier recours.
        let _ = signal_group(pid, libc::SIGTERM);
        tokio::time::sleep(GRACE).await;
        let _ = signal_group(pid, libc::SIGKILL);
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

/// Envoie un signal au groupe de processus `group`, par l'appel système et jamais par un
/// programme : celui de procps-ng (Linux) lit un numéro négatif comme une option et n'en garde
/// que le premier chiffre. Le signal partait alors vers un autre groupe, ou vers tous les
/// processus de l'utilisateur.
#[cfg(unix)]
fn signal_group(group: u32, signal: libc::c_int) -> std::io::Result<()> {
    signal_group_with(group, signal, |group, signal| {
        // SAFETY: `killpg` ne reçoit que deux entiers et ne touche à aucune mémoire de ce
        // processus ; `signal_group_with` n'appelle cette fermeture qu'avec un numéro de groupe
        // supérieur à 1, qui tient dans `pid_t`.
        if unsafe { libc::killpg(group, signal) } == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    })
}

/// Garde-fous de [`signal_group`], séparés de l'appel système pour être essayés sans qu'aucun
/// signal ne parte : `send` n'est appelé que pour un groupe que l'on a le droit de viser.
#[cfg(unix)]
fn signal_group_with(
    group: u32,
    signal: libc::c_int,
    send: impl FnOnce(libc::pid_t, libc::c_int) -> std::io::Result<()>,
) -> std::io::Result<()> {
    // `killpg(0)` vise le groupe d'Inkoi lui-même et `killpg(1)` vaut `kill(-1)`, c'est-à-dire
    // tous les processus de l'utilisateur ; un numéro trop grand pour `pid_t` deviendrait négatif.
    let target = libc::pid_t::try_from(group)
        .ok()
        .filter(|target| *target > 1)
        .ok_or_else(|| {
            std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                format!("groupe de processus refusé : {group}"),
            )
        })?;
    match send(target, signal) {
        // Plus aucun processus dans le groupe : il n'y a plus rien à arrêter.
        Err(error) if error.raw_os_error() == Some(libc::ESRCH) => Ok(()),
        result => result,
    }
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

    /// Vrai tant que le processus tourne. Signal 0 : rien n'est envoyé, le système dit
    /// seulement si le processus existe.
    #[cfg(unix)]
    fn alive(pid: libc::pid_t) -> bool {
        assert!(pid > 1, "numéro de processus inattendu : {pid}");
        // SAFETY: `kill` ne reçoit que deux entiers ; avec le signal 0, il n'envoie rien.
        let found = unsafe { libc::kill(pid, 0) } == 0;
        let exists = found || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM);
        // Sous Linux, un processus terminé que son parent n'a pas encore relevé existe toujours :
        // son état (`Z`, ou `X`) suit la dernière parenthèse de `/proc/<pid>/stat`.
        #[cfg(target_os = "linux")]
        if let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) {
            let ended = stat
                .rsplit(')')
                .next()
                .is_some_and(|state| state.trim_start().starts_with(['Z', 'X']));
            return exists && !ended;
        }
        exists
    }

    /// Numéros des processus annoncés par la commande sur sa sortie (lignes `pid <numéro>`).
    #[cfg(unix)]
    async fn announced(seen: &Seen, count: usize) -> Vec<libc::pid_t> {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let pids: Vec<libc::pid_t> = seen
                .lock()
                .unwrap()
                .iter()
                .filter_map(|(_, line)| line.strip_prefix("pid ")?.trim().parse().ok())
                .collect();
            if pids.len() >= count {
                return pids;
            }
            assert!(Instant::now() < deadline, "processus non annoncés : {pids:?}");
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    /// Processus qui tournent encore, après leur avoir laissé le temps de finir.
    #[cfg(unix)]
    async fn survivors(pids: &[libc::pid_t]) -> Vec<libc::pid_t> {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let left: Vec<libc::pid_t> = pids.iter().copied().filter(|pid| alive(*pid)).collect();
            if left.is_empty() || Instant::now() >= deadline {
                return left;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    /// Lance `script` comme un bloc de commande, attend que ses `count` processus soient
    /// annoncés et en marche, appuie sur « Arrêter », puis rend leurs numéros, le résultat et
    /// les sorties. Les `sleep` des scripts sont courts : si un essai échoue, ce qu'il laisse
    /// tourner s'arrête de lui-même, sans qu'aucun signal ne parte vers un numéro relu.
    #[cfg(unix)]
    async fn run_then_stop(run_id: &'static str, script: &str, count: usize) -> (Vec<libc::pid_t>, RunResult, Seen) {
        let dir = tempfile::tempdir().unwrap();
        let (seen, emit) = collector();
        let args = vec!["-c".to_owned(), script.to_owned()];
        let run = tokio::spawn(async move { execute("/bin/sh", &args, dir.path(), run_id, emit).await });
        let pids = announced(&seen, count).await;
        assert!(pids.iter().all(|pid| alive(*pid)), "{pids:?}");
        shell_stop(run_id.into()).await.unwrap();
        let result = tokio::time::timeout(Duration::from_secs(5), run)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        (pids, result, seen)
    }

    /// Le processus du bloc, son enfant et son petit-enfant : le signal va au groupe entier,
    /// pas au seul processus lancé.
    #[cfg(unix)]
    #[tokio::test]
    async fn arret_de_tout_l_arbre() {
        let script = r#"sh -c 'sleep 20 & echo "pid $!"; wait' & echo "pid $!"; echo "pid $$"; wait"#;
        let (pids, result, _) = run_then_stop("essai-arbre", script, 3).await;
        assert!(result.stopped);
        let left = survivors(&pids).await;
        assert!(left.is_empty(), "encore en marche : {left:?} parmi {pids:?}");
    }

    /// Processus témoin, lancé par l'essai dans son propre groupe ; arrêté quand il sort de
    /// portée, même si l'essai échoue.
    #[cfg(unix)]
    struct Witness(std::process::Child);

    #[cfg(unix)]
    impl Witness {
        fn start() -> Self {
            use std::os::unix::process::CommandExt;
            let child = std::process::Command::new("sleep")
                .arg("20")
                .stdin(Stdio::null())
                .process_group(0)
                .spawn()
                .unwrap();
            Self(child)
        }

        /// Lu par le parent lui-même (`try_wait`) : aucun numéro de processus n'est relu.
        fn running(&mut self) -> bool {
            matches!(self.0.try_wait(), Ok(None))
        }
    }

    #[cfg(unix)]
    impl Drop for Witness {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }

    /// L'arrêt d'un bloc ne touche à rien d'autre : un processus d'un autre groupe tourne
    /// toujours. C'est ce que l'ancien arrêt, par le programme du système, ne tenait pas sous
    /// Linux.
    #[cfg(unix)]
    #[tokio::test]
    async fn arret_sans_toucher_aux_autres_groupes() {
        let mut witness = Witness::start();
        let script = r#"sleep 20 & echo "pid $!"; echo "pid $$"; wait"#;
        let (pids, result, _) = run_then_stop("essai-temoin", script, 2).await;
        assert!(result.stopped);
        let left = survivors(&pids).await;
        assert!(left.is_empty(), "encore en marche : {left:?} parmi {pids:?}");
        assert!(witness.running(), "le témoin d'un autre groupe a été arrêté");
    }

    /// Un programme qui s'arrête de lui-même à la demande en a le temps : `SIGTERM` part
    /// d'abord, et le shell sort par son propre code de retour.
    #[cfg(unix)]
    #[tokio::test]
    async fn arret_demande_avant_d_etre_force() {
        let script = r#"trap 'echo "arrêt demandé"; exit 7' TERM; echo "pid $$"; sleep 20 & wait"#;
        let (_, result, seen) = run_then_stop("essai-demande", script, 1).await;
        assert!(result.stopped);
        assert_eq!(result.code, Some(7));
        let seen = seen.lock().unwrap();
        assert!(seen.contains(&("out", "arrêt demandé\n".into())), "{seen:?}");
    }

    /// Des processus qui ignorent `SIGTERM` (le shell et le `sleep` qui en hérite) sont arrêtés
    /// par le `SIGKILL` qui suit, eux aussi par leur groupe.
    #[cfg(unix)]
    #[tokio::test]
    async fn arret_force_de_ce_qui_ignore_sigterm() {
        let script = r#"trap '' TERM; sleep 20 & echo "pid $!"; echo "pid $$"; wait"#;
        let (pids, result, _) = run_then_stop("essai-sourd", script, 2).await;
        assert!(result.stopped);
        // Arrêté par un signal : pas de code de retour.
        assert_eq!(result.code, None);
        assert!(result.duration_ms >= GRACE.as_millis() as u64, "{result:?}");
        let left = survivors(&pids).await;
        assert!(left.is_empty(), "encore en marche : {left:?} parmi {pids:?}");
    }

    /// Garde-fous de l'envoi, sans aucun signal réel : `send` note ce qu'il aurait envoyé.
    #[cfg(unix)]
    #[test]
    fn groupes_refuses_sans_rien_envoyer() {
        let sent = std::cell::RefCell::new(Vec::new());
        let send = |group: libc::pid_t, signal: libc::c_int| {
            sent.borrow_mut().push((group, signal));
            Ok(())
        };
        // 0 : le groupe d'Inkoi ; 1 : tous les processus ; au-delà : hors de `pid_t`.
        for group in [0, 1, libc::pid_t::MAX as u32 + 1, u32::MAX] {
            let error = signal_group_with(group, libc::SIGTERM, send).unwrap_err();
            assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput, "{group}");
        }
        assert!(sent.borrow().is_empty(), "un signal serait parti : {sent:?}");

        // Un groupe ordinaire reçoit le signal demandé, et lui seul.
        signal_group_with(4242, libc::SIGTERM, send).unwrap();
        signal_group_with(libc::pid_t::MAX as u32, libc::SIGKILL, send).unwrap();
        assert_eq!(
            *sent.borrow(),
            [(4242, libc::SIGTERM), (libc::pid_t::MAX, libc::SIGKILL)]
        );
    }

    /// Un groupe déjà terminé n'est pas une erreur ; un refus du système en reste une.
    #[cfg(unix)]
    #[test]
    fn groupe_deja_termine() {
        let failing = |code: i32| {
            move |_: libc::pid_t, _: libc::c_int| -> std::io::Result<()> {
                Err(std::io::Error::from_raw_os_error(code))
            }
        };
        assert!(signal_group_with(4242, libc::SIGKILL, failing(libc::ESRCH)).is_ok());
        let error = signal_group_with(4242, libc::SIGKILL, failing(libc::EPERM)).unwrap_err();
        assert_eq!(error.raw_os_error(), Some(libc::EPERM));
    }

    /// Aucun signal ne part par un programme : ni dans le moteur, ni dans les crates du cœur.
    /// Le programme du système ne lit pas partout un numéro négatif comme un groupe (voir
    /// `signal_group`) ; un arrêt passe par l'appel système, ou par `Child::kill`.
    #[test]
    fn aucun_signal_par_un_programme() {
        fn sources(dir: &Path, out: &mut Vec<PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    sources(&path, out);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    out.push(path);
                }
            }
        }
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        // Noms coupés en deux pour que cet essai ne se trouve pas lui-même : le programme nommé
        // seul ou par son chemin, appelé dans une ligne de shell, et ses deux cousins.
        let programs = [
            concat!("\"ki", "ll\""),
            concat!("bin/ki", "ll"),
            concat!("ki", "ll -"),
            concat!("pki", "ll"),
            concat!("killa", "ll"),
        ];
        for folder in ["src", "../crates"] {
            let mut files = Vec::new();
            sources(&root.join(folder), &mut files);
            assert!(files.len() > 10, "sources introuvables dans {folder} : {files:?}");
            for file in files {
                let text = std::fs::read_to_string(&file).unwrap();
                for program in programs {
                    assert!(
                        !text.contains(program),
                        "{} envoie un signal par un programme ({program}) : passer par `signal_group`",
                        file.display()
                    );
                }
            }
        }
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
