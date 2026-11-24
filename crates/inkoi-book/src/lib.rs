//! Livres d'Inkoi (ADR 0016) : assemblage d'un livre depuis la base en un **modèle neutre**
//! (`model`), puis composition en PDF par Typst (`compose`, moteur choisi par le spike L1.4).
//!
//! Sans Tauri, testable seul. Tout le travail est synchrone et lourd : la commande Tauri
//! l'exécute hors du fil de l'interface.

pub mod assemble;
pub mod compose;
pub mod convert;
pub mod epub;
pub mod index;
pub mod model;
pub mod recipes;

pub use assemble::{assemble, AssembleOptions};
pub use compose::{compose, Composed, Output};

/// Erreurs du livre (converties en codes dans `src-tauri/src/error.rs`).
#[derive(Debug, thiserror::Error)]
pub enum BookError {
    #[error(transparent)]
    Core(#[from] inkoi_core::CoreError),
    #[error("la page {0} n'est pas un livre")]
    NotABook(String),
    #[error("export interrompu")]
    Cancelled,
    /// Le gabarit n'a pas pu composer le livre (défaut d'Inkoi, jamais du texte de l'auteur).
    #[error("composition impossible : {0}")]
    Compose(String),
}

pub type Result<T> = std::result::Result<T, BookError>;
