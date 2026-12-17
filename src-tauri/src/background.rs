//! Inkoi en arrière-plan (#98) : rappels calculés par le cœur, icône dans la zone de
//! notification et lancement avec la session.
//!
//! - **Rappels** : toutes les 30 s, le cœur donne les rappels échus (`due_reminders`, table
//!   `tasks`) ; chacun part en notification du système, puis en évènement `inkoi://reminder` pour
//!   le toast de l'interface. La fenêtre peut être fermée : le processus reste dans la zone de
//!   notification et continue de sonner.
//! - **Textes** : le cœur n'a pas de traductions. L'interface envoie les textes dans sa langue
//!   (`reminders_configure`), gardés en mémoire et dans la base pour le lancement suivant.
//! - **Zone de notification** (réglage `system.tray`, actif par défaut) : fermer la fenêtre la
//!   cache ; l'icône la rouvre, son menu quitte Inkoi.
//! - **Sans icône** : fermer la fenêtre principale la cache quand même si quelque chose montre
//!   encore qu'Inkoi tourne, c'est-à-dire sous macOS, où il reste dans le Dock (un clic l'y
//!   rouvre, ⌘Q le quitte), comme les autres applications. Ailleurs, rien ne le montrerait : la
//!   fermeture quitte l'application.
//! - **Plein écran** (macOS) : la fenêtre en sort avant d'être cachée (`fullscreen.rs`), sinon son
//!   bureau resterait affiché, tout noir.
//! - **Lancement avec la session** : greffon `autostart`, fenêtre cachée (`--hidden`).
//! - **Note rapide** (#298, `quick_note.rs`) : double-clic sur l'icône (deux clics rapprochés,
//!   Windows et macOS), entrée du menu (tous systèmes, Linux n'envoyant pas les clics de l'icône)
//!   ou raccourci global (réglage `system.quickNoteShortcut`, désactivé par défaut).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt;

use crate::error::Result as CmdResult;
use crate::{db, fullscreen, quick_note, AppState};

/// Réglage : garder Inkoi dans la zone de notification quand la fenêtre se ferme.
const TRAY_KEY: &str = "system.tray";
/// Textes traduits envoyés par l'interface (rappels, menu de l'icône).
const TEXTS_KEY: &str = "system.texts";
/// Réglage : raccourci global de la note rapide.
const SHORTCUT_KEY: &str = "system.quickNoteShortcut";
/// Deux clics sur l'icône plus rapprochés : un double-clic.
const DOUBLE_CLICK: Duration = Duration::from_millis(450);
/// Argument du lancement avec la session : fenêtre cachée.
pub const HIDDEN_ARG: &str = "--hidden";
const TRAY_ID: &str = "main";
const CHECK_EVERY: Duration = Duration::from_secs(30);

/// Textes dans la langue de l'interface : `{title}` et `{time}` sont remplacés.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Texts {
    /// « Rappel : {title} ».
    pub reminder: String,
    /// Page inconnue : « Tâches ».
    pub tasks: String,
    /// « à {time} » (avec son espace initiale).
    pub at_time: String,
    /// Ligne de base sans titre.
    pub untitled_row: String,
    /// Rappel d'un document sans texte.
    pub untitled_reminder: String,
    /// Menu de l'icône : « Ouvrir Inkoi », « Quitter Inkoi », et son infobulle.
    pub tray_open: String,
    pub tray_quit: String,
    pub tray_tooltip: String,
    /// Menu de l'icône : « Note rapide » (#298 ; absent des textes enregistrés avant elle).
    #[serde(default)]
    pub tray_quick_note: String,
}

/// État de l'arrière-plan, dans `AppState`.
#[derive(Default)]
pub struct Background {
    tray: AtomicBool,
    quick_note_shortcut: AtomicBool,
    texts: Mutex<Option<Texts>>,
    /// Dernier clic sur l'icône, et la fenêtre principale était-elle visible avant lui.
    last_click: Mutex<Option<(Instant, bool)>>,
}

/// Réglages exposés à l'interface.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundSettings {
    pub tray: bool,
    pub autostart: bool,
    pub quick_note_shortcut: bool,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundPatch {
    pub tray: Option<bool>,
    pub autostart: Option<bool>,
    pub quick_note_shortcut: Option<bool>,
}

/// Au démarrage : réglages et textes enregistrés, icône, boucle des rappels.
pub fn start(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (tray, texts, shortcut) = state
        .db
        .read(|s| {
            Ok((
                s.get_setting(TRAY_KEY)?,
                s.get_setting(TEXTS_KEY)?,
                s.get_setting(SHORTCUT_KEY)?,
            ))
        })
        .unwrap_or((None, None, None));
    let shortcut = shortcut.and_then(|v| v.as_bool()).unwrap_or(false);
    state.background.quick_note_shortcut.store(shortcut, Ordering::Relaxed);
    if shortcut {
        if let Err(e) = quick_note::set_shortcut(app, true) {
            eprintln!("raccourci de la note rapide indisponible : {e}");
        }
    }
    // Note rapide prête à s'afficher sans attente (#298).
    quick_note::preload(app);
    state
        .background
        .tray
        .store(tray.and_then(|v| v.as_bool()).unwrap_or(true), Ordering::Relaxed);
    *state.background.texts.lock().unwrap_or_else(|e| e.into_inner()) =
        texts.and_then(|v| serde_json::from_value(v).ok());
    refresh_tray(app);
    // La fenêtre est créée cachée, replacée par `window-state` (lib.rs) : on la montre, sauf
    // lancement avec la session (rien à l'écran, si l'icône est là pour la rouvrir).
    let hidden = std::env::args().any(|a| a == HIDDEN_ARG) && app.tray_by_id(TRAY_ID).is_some();
    if !hidden {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let handle = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || check_reminders(&handle)).await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// Ce que fait la fermeture d'une fenêtre.
#[derive(Debug, PartialEq, Eq)]
pub enum OnClose {
    /// Cachée : la note rapide, ou la fenêtre principale quand l'icône ou le Dock est là pour la
    /// rouvrir.
    Hide,
    /// Quitter l'application, après que la page a envoyé ce qui attend (`quit.rs`) : la fenêtre
    /// principale quand plus rien ne montrerait qu'Inkoi tourne (ni icône, ni Dock). Détruire la
    /// seule fenêtre principale laisserait le processus en vie, sans fenêtre ni icône, tenu par
    /// la note rapide préchargée et cachée.
    Quit,
    /// Fermée : toute autre fenêtre.
    Close,
}

/// Le Dock montre-t-il Inkoi, fenêtre cachée comprise ? Sous macOS, oui : Inkoi est une
/// application ordinaire, qui ne retire jamais son icône du Dock (ni `LSUIElement` dans
/// `Info.plist`, ni politique d'activation « accessoire » : un test le tient). Les autres
/// systèmes n'ont rien de tel : une fenêtre cachée y quitte aussi la barre des tâches.
pub const fn dock_shows_app() -> bool {
    cfg!(target_os = "macos")
}

/// La décision, à part pour être testée. La fenêtre principale n'est cachée que si quelque chose
/// montre encore qu'Inkoi tourne et permet de la rouvrir : l'icône de la zone de notification
/// (`tray_kept`) ou le Dock (`dock_shown`). Sinon l'application quitte.
pub fn on_close(label: &str, tray_kept: bool, dock_shown: bool) -> OnClose {
    match label {
        quick_note::LABEL => OnClose::Hide,
        "main" if tray_kept || dock_shown => OnClose::Hide,
        "main" => OnClose::Quit,
        _ => OnClose::Close,
    }
}

/// La fenêtre se ferme : cachée si l'icône ou le Dock est là pour la rouvrir, sinon
/// l'application quitte.
pub fn on_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    let app = window.app_handle();
    let tray_kept =
        app.state::<AppState>().background.tray.load(Ordering::Relaxed) && app.tray_by_id(TRAY_ID).is_some();
    match on_close(window.label(), tray_kept, dock_shows_app()) {
        OnClose::Hide => {
            api.prevent_close();
            fullscreen::hide(window);
        }
        OnClose::Quit => {
            api.prevent_close();
            crate::quit::request(app, 0);
        }
        OnClose::Close => {}
    }
}

/// Affiche la fenêtre principale (icône, menu, second lancement, clic sur le Dock).
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        fullscreen::keep(window.label());
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Crée, met à jour ou retire l'icône selon le réglage et les textes connus.
fn refresh_tray(app: &AppHandle) {
    let state = app.state::<AppState>();
    let texts = state.background.texts.lock().unwrap_or_else(|e| e.into_inner()).clone();
    // « Quitter » du menu de l'application (macOS), dans la langue de l'interface.
    if let Some(texts) = &texts {
        crate::app_menu::set_quit_text(app, &texts.tray_quit);
    }
    let wanted = state.background.tray.load(Ordering::Relaxed);
    let (true, Some(texts)) = (wanted, texts) else {
        let _ = app.remove_tray_by_id(TRAY_ID);
        return;
    };
    let menu = (|| -> tauri::Result<Menu<tauri::Wry>> {
        let open = MenuItem::with_id(app, "open", &texts.tray_open, true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", &texts.tray_quit, true, None::<&str>)?;
        if texts.tray_quick_note.is_empty() {
            return Menu::with_items(app, &[&open, &quit]);
        }
        let note = MenuItem::with_id(app, "quick-note", &texts.tray_quick_note, true, None::<&str>)?;
        Menu::with_items(app, &[&note, &open, &quit])
    })();
    let Ok(menu) = menu else { return };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_menu(Some(menu));
        let _ = tray.set_tooltip(Some(&texts.tray_tooltip));
        return;
    }
    let Some(icon) = app.default_window_icon().cloned() else {
        return;
    };
    let built = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(&texts.tray_tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "quick-note" => quick_note::show(app, None),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                on_icon_click(tray.app_handle(), rect);
            }
        })
        .build(app);
    if let Err(e) = built {
        eprintln!("icône de la zone de notification indisponible : {e}");
    }
}

/// Un clic ouvre la fenêtre principale ; un second clic rapproché (double-clic) ouvre la note
/// rapide près de l'icône et recache la fenêtre principale si elle l'était avant.
fn on_icon_click(app: &AppHandle, rect: tauri::Rect) {
    let background = &app.state::<AppState>().background;
    let mut last = background.last_click.lock().unwrap_or_else(|e| e.into_inner());
    let now = Instant::now();
    match last.take() {
        Some((at, main_was_visible)) if now.duration_since(at) < DOUBLE_CLICK => {
            drop(last);
            if !main_was_visible {
                if let Some(window) = app.get_webview_window("main") {
                    fullscreen::hide(&window.as_ref().window());
                }
            }
            quick_note::show(app, Some(rect));
        }
        _ => {
            let visible = app
                .get_webview_window("main")
                .is_some_and(|w| w.is_visible().unwrap_or(false) && !w.is_minimized().unwrap_or(false));
            *last = Some((now, visible));
            drop(last);
            show_main(app);
        }
    }
}

/// Rappel envoyé à l'interface (toast « Ouvrir »).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderEvent {
    page_id: String,
    title: String,
    body: String,
    /// Tâche du contenu d'une ligne (ADR 0021 §5) : la tâche et sa ligne, que « Ouvrir » montre.
    #[serde(skip_serializing_if = "Option::is_none")]
    row_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_row: Option<String>,
}

impl ReminderEvent {
    /// Rappel d'une tâche : une tâche de fiche dit sa tâche et sa ligne, les autres n'en disent rien.
    fn of(task: &inkoi_core::tasks::Task, title: String, body: String) -> Self {
        Self {
            page_id: task.page_id.clone(),
            title,
            body,
            row_id: task.source_row.as_ref().map(|_| task.row_id.clone()),
            source_row: task.source_row.clone(),
        }
    }
}

fn check_reminders(app: &AppHandle) {
    let state = app.state::<AppState>();
    let now = chrono::Local::now().naive_local();
    let due = match state.db.read(move |s| s.due_reminders(now)) {
        Ok(due) if !due.is_empty() => due,
        Ok(_) => return,
        Err(e) => {
            eprintln!("rappels : {e}");
            return;
        }
    };
    let Some(texts) = state.background.texts.lock().unwrap_or_else(|e| e.into_inner()).clone() else {
        // Textes pas encore reçus (toute première ouverture) : au passage suivant.
        return;
    };
    let keys: Vec<String> = due.iter().map(|d| d.key.clone()).collect();
    for reminder in &due {
        let task = &reminder.task;
        let fallback = if task.property_id == "mention" {
            &texts.untitled_reminder
        } else {
            &texts.untitled_row
        };
        let title = if task.title.is_empty() { fallback } else { &task.title };
        let page = if reminder.page_title.is_empty() {
            &texts.tasks
        } else {
            &reminder.page_title
        };
        let when = task
            .date
            .get(11..16)
            .map(|time| texts.at_time.replace("{time}", time))
            .unwrap_or_default();
        let heading = texts.reminder.replace("{title}", title);
        let body = format!("{page}{when}");
        let _ = app.notification().builder().title(&heading).body(&body).show();
        let _ = app.emit(
            "inkoi://reminder",
            ReminderEvent::of(task, format!("{title}{when}"), body),
        );
    }
    let now = chrono::Utc::now();
    let marked = db::writer(&state).and_then(|store| Ok(store.mark_reminders_fired(&keys, now)?));
    if let Err(e) = marked {
        eprintln!("rappels envoyés non notés : {e:?}");
    }
}

/// Toutes les tâches datées (agenda, accueil), lues dans la table `tasks` (#98).
#[tauri::command]
pub async fn tasks_list(state: State<'_, AppState>) -> CmdResult<Vec<inkoi_core::tasks::Task>> {
    db::read(&state, |s| s.list_tasks()).await
}

/// Textes des rappels et du menu de l'icône, dans la langue de l'interface.
#[tauri::command]
pub async fn reminders_configure(app: AppHandle, texts: Texts) -> CmdResult<()> {
    db::blocking(app.clone(), move |state| {
        let value = serde_json::to_value(&texts)?;
        *state.background.texts.lock().unwrap_or_else(|e| e.into_inner()) = Some(texts);
        db::writer(state)?.set_setting(TEXTS_KEY, &value)?;
        Ok(())
    })
    .await?;
    refresh_tray(&app);
    Ok(())
}

#[tauri::command]
pub async fn system_background_get(app: AppHandle) -> CmdResult<BackgroundSettings> {
    db::blocking(app.clone(), move |state| {
        Ok(BackgroundSettings {
            tray: state.background.tray.load(Ordering::Relaxed),
            autostart: app.autolaunch().is_enabled().unwrap_or(false),
            quick_note_shortcut: state.background.quick_note_shortcut.load(Ordering::Relaxed),
        })
    })
    .await
}

#[tauri::command]
pub async fn system_background_set(app: AppHandle, patch: BackgroundPatch) -> CmdResult<BackgroundSettings> {
    let handle = app.clone();
    let settings = db::blocking(app.clone(), move |state| {
        if let Some(tray) = patch.tray {
            state.background.tray.store(tray, Ordering::Relaxed);
            db::writer(state)?.set_setting(TRAY_KEY, &Value::Bool(tray))?;
        }
        if let Some(autostart) = patch.autostart {
            let launcher = handle.autolaunch();
            let result = if autostart {
                launcher.enable()
            } else {
                launcher.disable()
            };
            result.map_err(|e| err!(Io).detail(e))?;
        }
        if let Some(enabled) = patch.quick_note_shortcut {
            // Raccourci déjà pris par une autre application : refusé par le système.
            quick_note::set_shortcut(&handle, enabled).map_err(|e| err!(Io).detail(e))?;
            state.background.quick_note_shortcut.store(enabled, Ordering::Relaxed);
            db::writer(state)?.set_setting(SHORTCUT_KEY, &Value::Bool(enabled))?;
        }
        Ok(BackgroundSettings {
            tray: state.background.tray.load(Ordering::Relaxed),
            autostart: handle.autolaunch().is_enabled().unwrap_or(false),
            quick_note_shortcut: state.background.quick_note_shortcut.load(Ordering::Relaxed),
        })
    })
    .await?;
    refresh_tray(&app);
    Ok(settings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use inkoi_core::tasks::Task;

    /// Relecture de la PR 538, point 5 : la fenêtre principale fermée quitte l'application quand
    /// plus rien ne montrerait qu'elle tourne (la détruire laissait le processus en vie, tenu par
    /// la note rapide cachée). L'icône ou le Dock la gardent : elle est cachée.
    #[test]
    fn closing_the_main_window_quits_unless_something_still_shows_the_app() {
        assert_eq!(on_close("main", true, false), OnClose::Hide);
        assert_eq!(on_close("main", false, true), OnClose::Hide);
        assert_eq!(on_close("main", true, true), OnClose::Hide);
        assert_eq!(on_close("main", false, false), OnClose::Quit);
        for (tray, dock) in [(false, false), (true, false), (false, true), (true, true)] {
            assert_eq!(on_close(quick_note::LABEL, tray, dock), OnClose::Hide);
            assert_eq!(on_close("autre", tray, dock), OnClose::Close);
        }
    }

    /// Seul macOS a un Dock : ailleurs, sans icône, la fenêtre fermée quitte l'application.
    #[test]
    fn only_macos_has_a_dock() {
        assert_eq!(dock_shows_app(), cfg!(target_os = "macos"));
        let without_tray = on_close("main", false, dock_shows_app());
        if cfg!(target_os = "macos") {
            assert_eq!(without_tray, OnClose::Hide);
        } else {
            assert_eq!(without_tray, OnClose::Quit);
        }
    }

    /// `dock_shows_app` suppose qu'Inkoi ne retire jamais son icône du Dock. Le jour où il le
    /// ferait (application « accessoire »), la fenêtre cachée ne laisserait plus rien voir : la
    /// décision devrait alors lire l'état réel du Dock au lieu de le supposer.
    #[test]
    fn the_app_never_leaves_the_dock() {
        fn sources(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    sources(&path, out);
                } else if path.extension().is_some_and(|e| e == "rs") {
                    out.push(path);
                }
            }
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        // Noms coupés en deux pour que ce test ne se trouve pas lui-même.
        let calls = [
            concat!("set_activation", "_policy"),
            concat!("set_dock", "_visibility"),
            concat!("Activation", "Policy"),
        ];
        let mut files = Vec::new();
        sources(&root.join("src"), &mut files);
        assert!(files.len() > 10, "sources introuvables : {files:?}");
        for file in files {
            let text = std::fs::read_to_string(&file).unwrap();
            for call in calls {
                assert!(!text.contains(call), "{} retire Inkoi du Dock ({call})", file.display());
            }
        }
        let hidden = concat!("LSUI", "Element");
        for name in ["Info.plist", "tauri.conf.json"] {
            let text = std::fs::read_to_string(root.join(name)).unwrap();
            assert!(!text.contains(hidden), "{name} retire Inkoi du Dock ({hidden})");
        }
    }

    /// Relecture de la PR 511, point 8 : le rappel d'une tâche de fiche dit sa tâche et sa ligne
    /// à l'interface (« Ouvrir » mène à la fiche, sur la case) ; celui d'une autre tâche, non.
    #[test]
    fn a_row_task_reminder_names_its_task_and_its_row() {
        let task = Task {
            page_id: "base".into(),
            row_id: "semis".into(),
            property_id: "task".into(),
            source_row: Some("r2".into()),
            ..Task::default()
        };
        let event = serde_json::to_value(ReminderEvent::of(&task, "Semer".into(), "Jardin".into())).unwrap();
        assert_eq!(
            event,
            serde_json::json!({
                "pageId": "base", "title": "Semer", "body": "Jardin", "rowId": "semis", "sourceRow": "r2"
            })
        );
        let cell = Task {
            source_row: None,
            ..task
        };
        let event = serde_json::to_value(ReminderEvent::of(&cell, "Semer".into(), "Jardin".into())).unwrap();
        assert_eq!(
            event,
            serde_json::json!({ "pageId": "base", "title": "Semer", "body": "Jardin" })
        );
    }
}
