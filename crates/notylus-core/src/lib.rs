//! Cœur de Notylus : modèle de domaine (pages, encre) et stockage local.
//!
//! Ce crate ne dépend d'aucun runtime graphique : il est partagé par l'app
//! Tauri (desktop + mobile) et pourra être compilé en WebAssembly plus tard.

pub mod archive;
pub mod error;
pub mod import;
pub mod ink;
pub mod meta;
pub mod model;
pub mod notion;
pub mod store;
pub mod trash;
pub mod tree;

pub use error::{CoreError, Result};
pub use model::{
    is_attachment_id, NewPage, Page, PageKind, PageMeta, PageMetaPatch, PagePatch, PageSummary, SyncRow, TrashEntry,
};
pub use store::{QuarantinedContent, SqliteStore};
