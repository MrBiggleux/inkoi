//! Cœur de Notylus : modèle de domaine (pages, encre) et stockage local.
//!
//! Ce crate ne dépend d'aucun runtime graphique : il est partagé par l'app
//! Tauri (desktop + mobile) et pourra être compilé en WebAssembly plus tard.

pub mod archive;
pub mod error;
pub mod import;
pub mod ink;
pub mod model;
pub mod notion;
pub mod store;

pub use error::{CoreError, Result};
pub use model::{is_attachment_id, NewPage, Page, PageKind, PagePatch, PageSummary, SyncRow};
pub use store::{QuarantinedContent, SqliteStore};
