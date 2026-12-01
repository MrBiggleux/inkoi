//! Quitter sans rien perdre.
//!
//! L'interface retarde certaines écritures : frappe dans une page ou un document, diagramme,
//! saisie en cours dans un champ, taille d'un widget de l'accueil, thème, onglets ouverts. Elle
//! les envoie au changement de page, au démontage, ou quelques centaines de millisecondes après.
//! Une sortie de l'application ne lui laissait aucun évènement : ce qui attendait était perdu.
//!
//! Désormais la sortie est retenue : le cœur prévient la fenêtre principale ([`EVENT`]), qui
//! envoie ce qui attend, attend que ce soit écrit, puis répond par [`app_quit_ready`]. La sortie
//! reprend alors, ou au bout de [`WAIT`] si la page ne répond pas (figée, ou pas encore
//! chargée) : quitter ne reste jamais bloqué.
//!
//! Sorties retenues :
//! - « Quitter » du menu de l'application (⌘Q sous macOS, `app_menu.rs`), du menu de l'icône de
//!   la zone de notification, et l'installation d'une mise à jour : `app.exit`, donc
//!   `RunEvent::ExitRequested` ;
//! - la fermeture de la fenêtre principale quand ni l'icône ni le Dock ne la gardent
//!   (`background.rs`, donc jamais sous macOS) : elle quitte l'application (la note rapide,
//!   préchargée et cachée, ne la garderait pas en vie).
//!
//! Hors de portée : « Quitter » depuis le Dock et la fermeture de la session sous macOS (le
//! système termine l'application sans passer par la boucle de Tauri, qui ne répond pas à
//! `applicationShouldTerminate`), un arrêt forcé, une coupure de courant. Il reste alors ce qui
//! était déjà écrit.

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

/// État de la sortie : une seule demande, conclue une seule fois, puis l'application quitte.
///
/// Il n'y a qu'un chemin (quitter) : une fermeture de fenêtre qui laisserait l'application
/// ouverte n'est pas retenue ici. Une réponse de la page et la fin de l'attente ne peuvent donc
/// pas conclure deux demandes différentes.
#[derive(Default)]
pub struct Quit {
    /// Une demande attend la réponse de la page.
    asked: AtomicBool,
    /// La demande est conclue : la sortie qui suit (`app.exit`) n'est plus retenue.
    ready: AtomicBool,
    /// Code de sortie de la première demande.
    code: AtomicI32,
}

impl Quit {
    /// Une sortie demandée maintenant doit-elle être retenue ? Non si elle est déjà conclue, s'il
    /// n'y a pas de fenêtre principale pour écrire, ou pour un redémarrage, que Tauri ne laisse
    /// pas retenir.
    pub fn should_hold(&self, has_main: bool, restart: bool) -> bool {
        has_main && !restart && !self.ready.load(Ordering::SeqCst)
    }

    /// Enregistre une demande ; `true` pour la première (il faut alors prévenir la page),
    /// `false` si une demande attend déjà (un second ⌘Q, un second clic sur Fermer) : la page
    /// n'est pas prévenue deux fois, et le code de la première demande est gardé.
    pub fn begin(&self, code: i32) -> bool {
        if self.asked.swap(true, Ordering::SeqCst) {
            return false;
        }
        self.code.store(code, Ordering::SeqCst);
        true
    }

    /// Conclut la demande : rend le code de sortie la première fois, `None` ensuite (la page
    /// répond après la fin de l'attente, ou l'inverse) ou sans demande.
    pub fn finish(&self) -> Option<i32> {
        if !self.asked.load(Ordering::SeqCst) || self.ready.swap(true, Ordering::SeqCst) {
            return None;
        }
        Some(self.code.load(Ordering::SeqCst))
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
    request(app, code.unwrap_or(0));
}

/// Demande de quitter : la page est prévenue, et la sortie part à sa réponse ou au bout de
/// [`WAIT`].
pub fn request(app: &AppHandle, code: i32) {
    let Some(state) = quit(app) else { return };
    if !state.begin(code) {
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

/// La page a fini, ou l'attente est écoulée : l'application quitte (une seule fois).
fn conclude(app: &AppHandle) {
    if let Some(code) = quit(app).and_then(Quit::finish) {
        app.exit(code);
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
    use super::Quit;

    #[test]
    fn une_demande_conclue_une_fois_puis_la_sortie_passe() {
        let quit = Quit::default();
        assert!(quit.should_hold(true, false));
        assert!(quit.begin(0));
        // Second ⌘Q ou second clic sur Fermer pendant l'attente : la page n'est pas prévenue
        // deux fois, le premier code est gardé.
        assert!(!quit.begin(3));
        assert!(quit.should_hold(true, false));
        assert_eq!(quit.finish(), Some(0));
        // La réponse de la page après la fin de l'attente (ou l'inverse) ne conclut pas deux fois.
        assert_eq!(quit.finish(), None);
        // La sortie relancée par `app.exit` n'est plus retenue, ni une demande de plus.
        assert!(!quit.should_hold(true, false));
        assert!(!quit.begin(0));
        assert_eq!(quit.finish(), None);
    }

    #[test]
    fn concurrence_entre_la_reponse_et_la_fin_de_l_attente() {
        let quit = std::sync::Arc::new(Quit::default());
        assert!(quit.begin(7));
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let quit = quit.clone();
                std::thread::spawn(move || quit.finish())
            })
            .collect();
        let results: Vec<_> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|r| r.is_some()).count(), 1);
        assert!(results.contains(&Some(7)));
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
