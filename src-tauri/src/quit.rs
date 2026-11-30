//! Quitter sans rien perdre.
//!
//! L'interface retarde certaines écritures (frappe dans une page, taille d'un widget de
//! l'accueil, saisie en cours dans un champ) : elle les envoie quand on change de page, quand
//! la fenêtre est cachée, ou quelques centaines de millisecondes après. « Quitter » (menu de
//! l'icône, ⌘Q, installation d'une mise à jour) et la fermeture de la dernière fenêtre ne lui
//! laissaient aucun évènement : ce qui attendait était perdu.
//!
//! Désormais la sortie est retenue : le cœur prévient la fenêtre principale
//! ([`EVENT`]), qui envoie ce qui attend, attend que ses écritures soient faites, puis répond
//! par [`app_quit_ready`]. La sortie reprend alors, ou au bout de [`WAIT`] si la page ne répond
//! pas (figée, ou pas encore chargée) : quitter ne reste jamais bloqué.

use std::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, ExitRequestApi, Manager};

use crate::error::Result as CmdResult;

/// Évènement envoyé à la fenêtre principale avant de quitter.
pub const EVENT: &str = "inkoi://before-quit";
/// Fenêtre qui écrit : la principale (la note rapide écrit tout de suite).
const MAIN: &str = "main";
/// Attente au plus de la réponse de la page.
pub const WAIT: Duration = Duration::from_secs(3);

/// Ce qui suit la réponse de la page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Then {
    /// Quitter l'application, avec ce code de sortie.
    Exit(i32),
    /// Fermer la fenêtre principale (rien ne la garde dans la zone de notification).
    Close,
}

/// État de la sortie : une seule demande à la fois, conclue une seule fois.
#[derive(Default)]
pub struct Quit {
    /// Une demande attend la réponse de la page.
    asked: AtomicBool,
    /// La page a répondu (ou l'attente est finie) : la sortie qui suit n'est plus retenue.
    ready: AtomicBool,
    /// Ce qui suit : 0 fermer la fenêtre, 1 quitter avec `code`.
    exit: AtomicBool,
    code: AtomicI32,
}

impl Quit {
    /// Une sortie demandée maintenant doit-elle être retenue ? Non si la page a déjà répondu, s'il
    /// n'y a plus de fenêtre principale pour écrire (déjà fermée), ou pour un redémarrage que
    /// Tauri ne laisse pas retenir.
    pub fn should_hold(&self, has_main: bool, restart: bool) -> bool {
        has_main && !restart && !self.ready.load(Ordering::SeqCst)
    }

    /// Enregistre une demande ; `true` pour la première (il faut alors prévenir la page),
    /// `false` si une demande attend déjà (un second ⌘Q, un second clic sur Fermer). Quitter
    /// l'emporte sur fermer la fenêtre.
    pub fn begin(&self, then: Then) -> bool {
        if let Then::Exit(code) = then {
            self.code.store(code, Ordering::SeqCst);
            self.exit.store(true, Ordering::SeqCst);
        }
        !self.asked.swap(true, Ordering::SeqCst)
    }

    /// Conclut la demande en cours : rend ce qui suit la première fois, `None` ensuite (la page
    /// répond après la fin de l'attente, ou l'inverse).
    pub fn finish(&self) -> Option<Then> {
        if !self.asked.load(Ordering::SeqCst) || self.ready.swap(true, Ordering::SeqCst) {
            return None;
        }
        Some(if self.exit.load(Ordering::SeqCst) {
            Then::Exit(self.code.load(Ordering::SeqCst))
        } else {
            Then::Close
        })
    }

    /// Fenêtre fermée et l'application toujours là (une autre fenêtre reste ouverte) : une
    /// prochaine sortie sera de nouveau retenue.
    fn reset(&self) {
        self.asked.store(false, Ordering::SeqCst);
        self.ready.store(false, Ordering::SeqCst);
        self.exit.store(false, Ordering::SeqCst);
    }
}

fn quit(app: &AppHandle) -> Option<&Quit> {
    app.try_state::<crate::AppState>().map(|s| &s.inner().quit)
}

/// `RunEvent::ExitRequested` : retenue le temps que la page envoie ce qui attend.
pub fn on_exit_requested(app: &AppHandle, code: Option<i32>, api: &ExitRequestApi) {
    let Some(state) = quit(app) else { return };
    let has_main = app.get_webview_window(MAIN).is_some();
    if !state.should_hold(has_main, code == Some(tauri::RESTART_EXIT_CODE)) {
        return;
    }
    api.prevent_exit();
    request(app, Then::Exit(code.unwrap_or(0)));
}

/// Demande de quitter ou de fermer la fenêtre principale : la page est prévenue, et la suite
/// part à sa réponse ou au bout de [`WAIT`].
pub fn request(app: &AppHandle, then: Then) {
    let Some(state) = quit(app) else { return };
    if !state.begin(then) {
        return;
    }
    if app.emit_to(MAIN, EVENT, ()).is_err() {
        return conclude(app);
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(WAIT);
        conclude(&app);
    });
}

/// La page a fini (ou l'attente est écoulée) : on quitte, ou on ferme la fenêtre principale.
fn conclude(app: &AppHandle) {
    let Some(state) = quit(app) else { return };
    match state.finish() {
        Some(Then::Exit(code)) => app.exit(code),
        Some(Then::Close) => {
            if let Some(window) = app.get_webview_window(MAIN) {
                // `destroy` ne repasse pas par `CloseRequested` ; s'il ne reste aucune fenêtre,
                // la sortie qui suit n'a plus de page à prévenir et n'est pas retenue.
                let _ = window.destroy();
            }
            state.reset();
        }
        None => {}
    }
}

/// La page a envoyé ce qui attendait et ses écritures sont faites : la sortie reprend.
#[tauri::command]
pub async fn app_quit_ready(app: AppHandle) -> CmdResult<()> {
    conclude(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Quit, Then};

    #[test]
    fn une_demande_a_la_fois_conclue_une_fois() {
        let quit = Quit::default();
        assert!(quit.should_hold(true, false));
        assert!(quit.begin(Then::Exit(0)));
        // Second ⌘Q pendant l'attente : rien de plus à prévenir.
        assert!(!quit.begin(Then::Exit(0)));
        assert_eq!(quit.finish(), Some(Then::Exit(0)));
        // La réponse de la page après la fin de l'attente (ou l'inverse) ne conclut pas deux fois.
        assert_eq!(quit.finish(), None);
        // La sortie relancée par `app.exit` passe.
        assert!(!quit.should_hold(true, false));
    }

    #[test]
    fn quitter_l_emporte_sur_fermer() {
        let quit = Quit::default();
        assert!(quit.begin(Then::Close));
        assert!(!quit.begin(Then::Exit(3)));
        assert_eq!(quit.finish(), Some(Then::Exit(3)));
    }

    #[test]
    fn fermer_puis_rester_ouvert() {
        let quit = Quit::default();
        assert!(quit.begin(Then::Close));
        assert_eq!(quit.finish(), Some(Then::Close));
        quit.reset();
        // L'application continue (note rapide) : la sortie suivante est retenue à son tour.
        assert!(quit.should_hold(true, false));
        assert!(quit.begin(Then::Exit(0)));
    }

    #[test]
    fn rien_a_retenir() {
        let quit = Quit::default();
        // Plus de fenêtre principale, ou redémarrage (Tauri ne le laisse pas retenir).
        assert!(!quit.should_hold(false, false));
        assert!(!quit.should_hold(true, true));
        // Aucune demande : rien à conclure.
        assert_eq!(quit.finish(), None);
    }
}
