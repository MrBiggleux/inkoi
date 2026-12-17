//! Cacher une fenêtre qui est peut-être en plein écran (macOS).
//!
//! Sous macOS, une fenêtre en plein écran a son propre bureau. La cacher telle quelle
//! (`orderOut:`) retire son contenu et laisse ce bureau, tout noir, que rien ne ferme. Il faut
//! donc quitter le plein écran, attendre la fin de l'animation, et seulement alors cacher la
//! fenêtre.
//!
//! La fin de l'animation se lit dans la notification `NSWindowDidExitFullScreen`, et nulle part
//! ailleurs : `is_fullscreen` répond non dès que la sortie est demandée, et la fenêtre change de
//! taille plusieurs fois pendant l'animation.
//!
//! Ailleurs que sous macOS, une fenêtre en plein écran se cache comme une autre.
//!
//! Module sans dépendance vers le reste d'Inkoi : il s'essaie dans une fenêtre à part.

use tauri::{Runtime, Window};

#[cfg(any(target_os = "macos", test))]
use std::{collections::BTreeSet, sync::Mutex};

/// Attente au plus de la fin de l'animation (une seconde environ). Au-delà, la demande est
/// oubliée : sinon une sortie refusée par le système rendrait la fermeture sans effet pour de bon.
#[cfg(target_os = "macos")]
const WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// Fenêtres qui quittent le plein écran pour être cachées ensuite, par étiquette.
#[cfg(any(target_os = "macos", test))]
struct Leaving(Mutex<BTreeSet<String>>);

/// Ce que demande `hide`, selon l'état de la fenêtre.
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, PartialEq, Eq)]
enum Step {
    /// Pas en plein écran : cachée tout de suite.
    Hide,
    /// En plein écran : en sortir, puis cacher.
    Leave,
    /// La sortie est déjà en cours (second ⌘W pendant l'animation) : rien de plus. La cacher
    /// maintenant laisserait le bureau noir.
    Wait,
}

#[cfg(any(target_os = "macos", test))]
impl Leaving {
    const fn new() -> Self {
        Self(Mutex::new(BTreeSet::new()))
    }

    fn set(&self) -> std::sync::MutexGuard<'_, BTreeSet<String>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn begin(&self, label: &str, fullscreen: bool) -> Step {
        let mut set = self.set();
        if set.contains(label) {
            Step::Wait
        } else if fullscreen {
            set.insert(label.to_owned());
            Step::Leave
        } else {
            Step::Hide
        }
    }

    /// Fin de l'animation, ou demande abandonnée : `true` si la fenêtre devait être cachée.
    fn take(&self, label: &str) -> bool {
        self.set().remove(label)
    }
}

#[cfg(target_os = "macos")]
static LEAVING: Leaving = Leaving::new();

/// Cache la fenêtre ; en plein écran sous macOS, après en être sortie.
pub fn hide<R: Runtime>(window: &Window<R>) {
    #[cfg(target_os = "macos")]
    match LEAVING.begin(window.label(), window.is_fullscreen().unwrap_or(false)) {
        Step::Hide => {}
        Step::Wait => return,
        Step::Leave => {
            if macos::leave_then_hide(window).is_ok() {
                return;
            }
            LEAVING.take(window.label());
        }
    }
    let _ = window.hide();
}

/// La fenêtre va être montrée : elle ne doit plus être cachée à la fin de l'animation.
pub fn keep(label: &str) {
    #[cfg(target_os = "macos")]
    LEAVING.take(label);
    #[cfg(not(target_os = "macos"))]
    let _ = label;
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ptr::NonNull;

    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::NSWindowDidExitFullScreenNotification;
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use tauri::{Runtime, Window};

    use super::{Leaving, LEAVING, WAIT};

    /// Fenêtres dont la sortie du plein écran est déjà écoutée.
    static WATCHED: Leaving = Leaving::new();

    pub fn leave_then_hide<R: Runtime>(window: &Window<R>) -> tauri::Result<()> {
        watch(window)?;
        window.set_fullscreen(false)?;
        let label = window.label().to_owned();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(WAIT).await;
            LEAVING.take(&label);
        });
        Ok(())
    }

    /// Écoute la fin de l'animation, une fois par fenêtre (elles vivent autant que l'application).
    fn watch<R: Runtime>(window: &Window<R>) -> tauri::Result<()> {
        let ns_window = window.ns_window()?.cast::<AnyObject>();
        if !WATCHED.set().insert(window.label().to_owned()) {
            return Ok(());
        }
        let window = window.clone();
        let block = RcBlock::new(move |_: NonNull<NSNotification>| {
            // Après les autres observateurs de la notification, dont celui de Tauri, qui finit
            // alors de remettre la fenêtre en place.
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                if LEAVING.take(window.label()) {
                    let _ = window.hide();
                }
            });
        });
        // SAFETY : `ns_window` est la fenêtre de Tauri, vivante tant que l'application tourne ; le
        // centre ne fait que la comparer. Le bloc ne tient qu'une poignée `Window`, qui passe
        // d'un fil à l'autre. Le centre garde le bloc : le jeton rendu peut être lâché.
        unsafe {
            NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
                Some(NSWindowDidExitFullScreenNotification),
                ns_window.as_ref(),
                None,
                &block,
            );
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_out_of_fullscreen_is_hidden_at_once() {
        let leaving = Leaving::new();
        assert_eq!(leaving.begin("main", false), Step::Hide);
        assert!(!leaving.take("main"), "rien à cacher plus tard");
    }

    #[test]
    fn a_fullscreen_window_is_hidden_once_out_of_it() {
        let leaving = Leaving::new();
        assert_eq!(leaving.begin("main", true), Step::Leave);
        // Second ⌘W pendant l'animation : `is_fullscreen` répond déjà non.
        assert_eq!(leaving.begin("main", false), Step::Wait);
        assert_eq!(leaving.begin("main", true), Step::Wait);
        // Une autre fenêtre n'attend pas celle-ci.
        assert_eq!(leaving.begin("quick-note", false), Step::Hide);
        assert!(leaving.take("main"));
        assert!(!leaving.take("main"), "cachée une seule fois");
        assert_eq!(leaving.begin("main", false), Step::Hide);
    }

    /// Clic sur le Dock pendant l'animation : la fenêtre reste, hors du plein écran. De même, une
    /// sortie du plein écran par le bouton vert ne cache rien.
    #[test]
    fn a_window_shown_meanwhile_is_not_hidden() {
        let leaving = Leaving::new();
        assert_eq!(leaving.begin("main", true), Step::Leave);
        leaving.take("main");
        assert!(!leaving.take("main"));
    }

    /// Cacher ou montrer la fenêtre principale passe par ce module : un `window.hide()` direct
    /// laisserait un bureau noir si elle est en plein écran.
    #[test]
    fn windows_are_hidden_through_this_module() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        for name in ["background.rs", "quick_note.rs", "lib.rs"] {
            let text = std::fs::read_to_string(root.join(name)).unwrap();
            assert!(!text.contains(concat!("window", ".hide()")), "{name}");
        }
    }
}
