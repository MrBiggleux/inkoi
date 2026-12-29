//! Livres d'Inkoi (ADR 0016) : assemblage d'un livre depuis la base en un **modèle neutre**
//! (`model`), puis composition en PDF par Typst (`compose`, moteur choisi par le spike L1.4).
//!
//! Sans Tauri, testable seul. Tout le travail est synchrone et lourd : la commande Tauri
//! l'exécute hors du fil de l'interface.

pub mod assemble;
pub mod cards;
pub mod compose;
pub mod convert;
pub mod epub;
pub mod figures;
pub mod index;
pub mod model;
mod quotes;
pub mod recipes;

pub use assemble::{assemble, AssembleOptions};
pub use cards::Texts;
pub use compose::{compose, Composed, Output};

/// Erreurs du livre (converties en codes dans `src-tauri/src/error.rs`).
#[derive(Debug, thiserror::Error)]
pub enum BookError {
    #[error(transparent)]
    Core(#[from] inkoi_core::CoreError),
    #[error("la page {0} n'est pas un livre")]
    NotABook(String),
    /// Un tableau blanc ou un diagramme du livre a changé depuis que l'interface a rendu ses figures
    /// (#700) : elle les rend de nouveau.
    #[error("les figures du livre ont changé")]
    FiguresChanged,
    #[error("export interrompu")]
    Cancelled,
    /// Le gabarit n'a pas pu composer le livre (défaut d'Inkoi, jamais du texte de l'auteur).
    #[error("composition impossible : {0}")]
    Compose(String),
}

pub type Result<T> = std::result::Result<T, BookError>;
