//! Accès à la base depuis les commandes (#95) : hors du fil de l'interface.
//!
//! Une commande Tauri synchrone s'exécute sur le fil principal : une lecture lente, ou une attente
//! du verrou pendant une synchronisation, y figeait la fenêtre. Les commandes qui touchent la base
//! sont donc `async` et passent par ces fonctions, qui font le travail dans `spawn_blocking` :
//! - [`read`] sur un lecteur du pool (WAL : n'attend pas les écritures) ;
//! - [`write`] sur l'écrivain, seul à modifier la base.

use std::sync::MutexGuard;

use inkoi_core::SqliteStore;

use crate::error::Result as CmdResult;
use crate::AppState;

/// Lecture sur un lecteur libre, hors du fil de l'interface. La fonction peut être appelée deux
/// fois (contenu illisible : relue par l'écrivain, qui le met en quarantaine).
pub async fn read<T, F>(state: &AppState, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: Fn(&SqliteStore) -> inkoi_core::Result<T> + Send + 'static,
{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.read(f))
        .await
        .map_err(|e| err!(Internal).detail(e))?
        .map_err(Into::into)
}

/// Écriture (ou lecture qui écrit en passant) sur l'écrivain, hors du fil de l'interface.
pub async fn write<T, F>(state: &AppState, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&SqliteStore) -> CmdResult<T> + Send + 'static,
{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = db.writer().lock().map_err(|_| err!(DatabaseUnavailable))?;
        f(&store)
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// L'écrivain, pour du code déjà hors du fil de l'interface (démarrage, `spawn_blocking`).
pub fn writer(state: &AppState) -> CmdResult<MutexGuard<'_, SqliteStore>> {
    state.db.writer().lock().map_err(|_| err!(DatabaseUnavailable))
}

/// Exécute `f` hors du fil de l'interface, avec l'état de l'application : pour une commande dont
/// le travail est bloquant sans être une lecture ou une écriture simple (trousseau, plusieurs accès).
pub async fn blocking<T, F>(app: tauri::AppHandle, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&AppState) -> CmdResult<T> + Send + 'static,
{
    use tauri::Manager;
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>()))
        .await
        .map_err(|e| err!(Internal).detail(e))?
}

#[cfg(test)]
mod tests {
    /// Commandes synchrones permises : elles ne touchent ni la base, ni le disque au-delà d'un
    /// chemin, ni le réseau, et rendent la main tout de suite (annulation, lancement d'un
    /// installateur déjà téléchargé).
    const SYNC_ALLOWED: &[&str] = &[
        "ai_cancel",
        "ai_copilot_login_cancel",
        "attachments_path",
        "craft_cancel",
        "goodnotes_cancel",
        "notion_cancel",
        "sync_relocate_cancel",
        "updates_install",
    ];

    /// Une commande synchrone s'exécute sur le fil principal (#95) : toute nouvelle commande est
    /// `async` et fait son travail bloquant dans `spawn_blocking` (`db::read`, `db::write`,
    /// `db::blocking`), sauf exception justifiée ci-dessus.
    #[test]
    fn commands_do_not_run_on_the_main_thread() {
        let sources = [
            include_str!("ai.rs"),
            include_str!("background.rs"),
            include_str!("books.rs"),
            include_str!("manuscript.rs"),
            include_str!("commands.rs"),
            include_str!("craft.rs"),
            include_str!("data.rs"),
            include_str!("goodnotes.rs"),
            include_str!("notion.rs"),
            include_str!("quit.rs"),
            include_str!("recordings.rs"),
            include_str!("shell.rs"),
            include_str!("storage.rs"),
            include_str!("sync.rs"),
            include_str!("transcribe.rs"),
            include_str!("updates.rs"),
        ];
        let mut sync = Vec::new();
        let mut count = 0;
        for source in sources {
            let mut lines = source.lines();
            while let Some(line) = lines.next() {
                if line.trim() != "#[tauri::command]" {
                    continue;
                }
                count += 1;
                let signature = lines.next().unwrap_or_default().trim();
                if let Some(rest) = signature.strip_prefix("pub fn ") {
                    let name = rest.split(['(', '<']).next().unwrap_or_default();
                    if !SYNC_ALLOWED.contains(&name) {
                        sync.push(name.to_owned());
                    }
                }
            }
        }
        assert!(count > 40, "commandes trouvées : {count}");
        assert!(sync.is_empty(), "commandes synchrones (fil principal) : {sync:?}");
    }
}
