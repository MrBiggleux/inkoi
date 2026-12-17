//! Note rapide (#298) : petite fenêtre sans décor, toujours au premier plan, ouverte d'un
//! double-clic sur l'icône de la zone de notification, par son menu, par la palette de la
//! fenêtre principale ou par un raccourci global (désactivé par défaut).
//!
//! - **Rapide** : la fenêtre est créée cachée peu après le lancement puis seulement montrée ;
//!   fermée (Échap, Alt+F4), elle est cachée et garde son brouillon.
//! - **Placée** près de l'icône quand on l'ouvre depuis elle (au-dessus d'une barre des tâches en
//!   bas, au-dessous d'une barre de menus en haut), sinon au centre de l'écran.
//! - **Permissions** limitées (`capabilities/quick-note.json`) : lire la liste des pages, en créer
//!   une, lire et écrire les réglages de l'interface, se cacher et prévenir la fenêtre principale.

use std::time::Duration;

use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, Position, Rect, Size, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

use crate::error::Result as CmdResult;

/// Étiquette de la fenêtre (capacités, évènements).
pub const LABEL: &str = "quick-note";
/// Taille logique de la fenêtre.
const WIDTH: f64 = 440.0;
const HEIGHT: f64 = 360.0;
/// Marge entre la fenêtre, l'icône et les bords de l'écran (pixels physiques).
const GAP: f64 = 8.0;
/// Délai avant de préparer la fenêtre : le lancement d'Inkoi n'attend pas sa vue.
const PRELOAD_AFTER: Duration = Duration::from_secs(4);

/// Raccourci global : Ctrl + Alt + N (⌘⌥N sur macOS).
pub fn shortcut() -> Shortcut {
    let modifiers = if cfg!(target_os = "macos") {
        Modifiers::SUPER | Modifiers::ALT
    } else {
        Modifiers::CONTROL | Modifiers::ALT
    };
    Shortcut::new(Some(modifiers), Code::KeyN)
}

/// Fenêtre de la note rapide, créée cachée si elle n'existe pas encore.
fn window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window(LABEL) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html#quick-note".into()))
        .title("Inkoi")
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(320.0, 240.0)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()
}

/// Prépare la fenêtre en arrière-plan, peu après le lancement.
pub fn preload(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(PRELOAD_AFTER).await;
        if let Err(e) = window(&app) {
            eprintln!("note rapide indisponible : {e}");
        }
    });
}

/// Montre la note rapide, près de l'icône `anchor` si elle est connue.
pub fn show(app: &AppHandle, anchor: Option<Rect>) {
    let app = app.clone();
    // Créer une fenêtre depuis le fil principal bloque sous Windows : tâche asynchrone.
    tauri::async_runtime::spawn(async move {
        let window = match window(&app) {
            Ok(window) => window,
            Err(e) => {
                eprintln!("note rapide indisponible : {e}");
                return;
            }
        };
        match anchor.and_then(|rect| near(&window, rect)) {
            Some(position) => {
                let _ = window.set_position(position);
            }
            None => {
                let _ = window.center();
            }
        }
        crate::fullscreen::keep(LABEL);
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    });
}

/// Position de la fenêtre près de l'icône, dans la zone utile de son écran.
fn near(window: &WebviewWindow, rect: Rect) -> Option<PhysicalPosition<i32>> {
    let app = window.app_handle();
    // Position de l'icône en pixels physiques (le système la donne d'ordinaire ainsi).
    let primary = app.primary_monitor().ok().flatten().map_or(1.0, |m| m.scale_factor());
    let to_physical = |position: Position, size: Size| match (position, size) {
        (Position::Physical(p), Size::Physical(s)) => (p.x as f64, p.y as f64, s.width as f64, s.height as f64),
        (position, size) => {
            let (p, s) = (position.to_physical::<f64>(primary), size.to_physical::<f64>(primary));
            (p.x, p.y, s.width, s.height)
        }
    };
    let icon = to_physical(rect.position, rect.size);
    let monitor = app.monitor_from_point(icon.0, icon.1).ok().flatten()?;
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let (left, top) = (area.position.x as f64, area.position.y as f64);
    let (right, bottom) = (left + area.size.width as f64, top + area.size.height as f64);
    let (x, y) = place(icon, (WIDTH * scale, HEIGHT * scale), (left, top, right, bottom));
    Some(PhysicalPosition::new(x as i32, y as i32))
}

/// Coin haut gauche de la fenêtre : centrée sur l'icône, au-dessus d'elle si l'icône est dans la
/// moitié basse de l'écran (barre des tâches), au-dessous sinon (barre de menus de macOS), sans
/// sortir de la zone utile `(gauche, haut, droite, bas)`.
fn place(icon: (f64, f64, f64, f64), size: (f64, f64), area: (f64, f64, f64, f64)) -> (f64, f64) {
    let (ix, iy, iw, ih) = icon;
    let (width, height) = size;
    let (left, top, right, bottom) = area;
    let x = (ix + iw / 2.0 - width / 2.0).clamp(left + GAP, (right - width - GAP).max(left + GAP));
    let below = iy < (top + bottom) / 2.0;
    let y = if below { iy + ih + GAP } else { iy - height - GAP };
    (x, y.clamp(top + GAP, (bottom - height - GAP).max(top + GAP)))
}

/// Active ou retire le raccourci global de la note rapide.
pub fn set_shortcut(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let shortcuts = app.global_shortcut();
    let key = shortcut();
    let registered = shortcuts.is_registered(key);
    if enabled && !registered {
        shortcuts
            .on_shortcut(key, |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    show(app, None);
                }
            })
            .map_err(|e| e.to_string())?;
    } else if !enabled && registered {
        shortcuts.unregister(key).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Cache la note rapide (Échap, enregistrement) ; son brouillon reste dans la fenêtre.
#[tauri::command]
pub async fn quick_note_hide(window: WebviewWindow) -> CmdResult<()> {
    if window.label() == LABEL {
        crate::fullscreen::hide(&window.as_ref().window());
    }
    Ok(())
}

/// Note enregistrée : la fenêtre principale relit l'arbre et peut l'ouvrir.
#[tauri::command]
pub async fn quick_note_saved(app: AppHandle, page_id: String) -> CmdResult<()> {
    let _ = app.emit_to("main", "inkoi://quick-note", page_id);
    Ok(())
}

/// Ouvre la note rapide depuis la fenêtre principale (palette).
#[tauri::command]
pub async fn quick_note_show(app: AppHandle) -> CmdResult<()> {
    show(&app, None);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::place;

    const SCREEN: (f64, f64, f64, f64) = (0.0, 0.0, 1920.0, 1040.0);

    #[test]
    fn au_dessus_d_une_barre_des_taches_en_bas() {
        let (x, y) = place((1800.0, 1045.0, 24.0, 24.0), (440.0, 360.0), SCREEN);
        // Collée à droite sans dépasser, au-dessus de l'icône et dans la zone utile.
        assert_eq!(x, 1920.0 - 440.0 - 8.0);
        assert_eq!(y, 1040.0 - 360.0 - 8.0);
    }

    #[test]
    fn sous_une_barre_de_menus_en_haut() {
        let (x, y) = place((900.0, 0.0, 24.0, 24.0), (440.0, 360.0), (0.0, 25.0, 1920.0, 1080.0));
        assert_eq!(x, 912.0 - 220.0);
        // Sous la barre de menus (zone utile dès 25 px), avec la marge.
        assert_eq!(y, 33.0);
    }
}
