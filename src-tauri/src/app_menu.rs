//! Menu de l'application sous macOS : celui que Tauri pose par défaut (`Menu::default`), à une
//! entrée près. Son « Quitter » prédéfini est relié par muda au sélecteur `terminate:` de
//! macOS, qui termine l'application sans passer par `RunEvent::ExitRequested` : ⌘Q ne laissait
//! pas la page envoyer ce qui attendait (`quit.rs`). Il est remplacé par une entrée à Inkoi
//! (même place, même raccourci ⌘Q) qui appelle `app.exit`. Le reste est identique : Édition
//! (annuler, rétablir, couper, copier, coller, tout sélectionner, que les champs de saisie
//! utilisent), Présentation (plein écran), Fenêtre, Masquer, Services, À propos.
//!
//! Les autres systèmes n'ont pas de menu d'application (Tauri n'en pose que sous macOS).

use tauri::menu::MenuEvent;
use tauri::AppHandle;

/// Identifiant de l'entrée « Quitter » d'Inkoi.
pub const QUIT_ID: &str = "app-quit";

/// Clic sur une entrée du menu de l'application.
pub fn on_menu_event(app: &AppHandle, event: MenuEvent) {
    if event.id() == QUIT_ID {
        // `ExitRequested`, retenu le temps que la page envoie ce qui attend (`quit.rs`).
        app.exit(0);
    }
}

/// Texte de « Quitter », dans la langue de l'interface (le même que celui du menu de l'icône,
/// `background.rs`). Avant que l'interface l'ait donné, celui de Tauri.
#[cfg(target_os = "macos")]
pub fn quit_text(app: &AppHandle, translated: Option<&str>) -> String {
    quit_label(&app.package_info().name, translated)
}

#[cfg(any(target_os = "macos", test))]
fn quit_label(app_name: &str, translated: Option<&str>) -> String {
    match translated.map(str::trim).filter(|t| !t.is_empty()) {
        Some(text) => text.to_owned(),
        None => format!("Quit {app_name}"),
    }
}

#[cfg(target_os = "macos")]
pub use macos::{build, set_quit_text};

#[cfg(not(target_os = "macos"))]
pub fn set_quit_text(_app: &AppHandle, _text: &str) {}

#[cfg(target_os = "macos")]
mod macos {
    use tauri::menu::{
        AboutMetadata, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu, HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
    };
    use tauri::{AppHandle, Wry};

    use super::{quit_text, QUIT_ID};

    /// Le menu par défaut de Tauri 2 (`tauri::menu::Menu::default`, macOS), « Quitter » à part.
    pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
        let pkg = app.package_info();
        let config = app.config();
        let about = AboutMetadata {
            name: Some(pkg.name.clone()),
            version: Some(pkg.version.to_string()),
            copyright: config.bundle.copyright.clone(),
            authors: config.bundle.publisher.clone().map(|p| vec![p]),
            ..Default::default()
        };
        let quit = MenuItem::with_id(app, QUIT_ID, quit_text(app, None), true, Some("CmdOrCtrl+Q"))?;
        let window_menu = Submenu::with_id_and_items(
            app,
            WINDOW_SUBMENU_ID,
            "Window",
            true,
            &[
                &PredefinedMenuItem::minimize(app, None)?,
                &PredefinedMenuItem::maximize(app, None)?,
                &PredefinedMenuItem::separator(app)?,
                &PredefinedMenuItem::close_window(app, None)?,
            ],
        )?;
        let help_menu = Submenu::with_id_and_items(app, HELP_SUBMENU_ID, "Help", true, &[])?;
        Menu::with_items(
            app,
            &[
                &Submenu::with_items(
                    app,
                    pkg.name.clone(),
                    true,
                    &[
                        &PredefinedMenuItem::about(app, None, Some(about))?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::services(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::hide(app, None)?,
                        &PredefinedMenuItem::hide_others(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &quit,
                    ],
                )?,
                &Submenu::with_items(app, "File", true, &[&PredefinedMenuItem::close_window(app, None)?])?,
                &Submenu::with_items(
                    app,
                    "Edit",
                    true,
                    &[
                        &PredefinedMenuItem::undo(app, None)?,
                        &PredefinedMenuItem::redo(app, None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::cut(app, None)?,
                        &PredefinedMenuItem::copy(app, None)?,
                        &PredefinedMenuItem::paste(app, None)?,
                        &PredefinedMenuItem::select_all(app, None)?,
                    ],
                )?,
                &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
                &window_menu,
                &help_menu,
            ],
        )
    }

    /// Texte de « Quitter » dans la langue de l'interface, dès qu'elle l'a donné.
    pub fn set_quit_text(app: &AppHandle, text: &str) {
        let Some(menu) = app.menu() else { return };
        let Ok(items) = menu.items() else { return };
        for item in items {
            let MenuItemKind::Submenu(submenu) = item else { continue };
            if let Some(MenuItemKind::MenuItem(quit)) = submenu.get(QUIT_ID) {
                let _ = quit.set_text(quit_text(app, Some(text)));
                return;
            }
        }
    }
}

/// Menu de l'application (macOS) et ses clics, posés sur le constructeur de Tauri.
pub fn with_menu(builder: tauri::Builder<tauri::Wry>) -> tauri::Builder<tauri::Wry> {
    let builder = builder.on_menu_event(on_menu_event);
    #[cfg(target_os = "macos")]
    let builder = builder.menu(build);
    builder
}

#[cfg(test)]
mod tests {
    use super::quit_label;

    #[test]
    fn quit_label_follows_the_interface_language() {
        assert_eq!(quit_label("Inkoi", Some("Quitter Inkoi")), "Quitter Inkoi");
        assert_eq!(quit_label("Inkoi", Some("  ")), "Quit Inkoi");
        assert_eq!(quit_label("Inkoi", None), "Quit Inkoi");
    }

    /// Relecture de la PR 538, point 1 : ⌘Q ne doit plus être l'entrée prédéfinie de Tauri
    /// (sélecteur `terminate:`, sans `ExitRequested`), et le menu garde l'Édition du menu par
    /// défaut, dont les champs de saisie ont besoin.
    #[test]
    fn the_app_menu_quits_through_exit_requested_and_keeps_editing() {
        let source = include_str!("app_menu.rs");
        let menu = &source[source.find("mod macos").unwrap()..source.find("mod tests").unwrap()];
        assert!(!menu.contains("PredefinedMenuItem::quit"));
        assert!(menu.contains("MenuItem::with_id(app, QUIT_ID"));
        assert!(menu.contains("Some(\"CmdOrCtrl+Q\")"));
        for item in [
            "undo",
            "redo",
            "cut",
            "copy",
            "paste",
            "select_all",
            "hide",
            "fullscreen",
        ] {
            assert!(menu.contains(&format!("PredefinedMenuItem::{item}(")), "{item}");
        }
        let app = include_str!("lib.rs");
        assert!(app.contains("app_menu::with_menu(tauri::Builder::default())"));
        assert!(app.contains("quit::on_exit_requested(app, *code, api)"));
        assert!(app.contains("quit::app_quit_ready"));
        let close = include_str!("background.rs");
        assert!(close.contains("crate::quit::request(app, 0)"));
    }
}
