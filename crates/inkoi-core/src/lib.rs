//! Cœur d'Inkoi : modèle de domaine (pages, encre) et stockage local.
//!
//! Ce crate ne dépend d'aucun runtime graphique : il est partagé par l'app
//! Tauri (desktop + mobile) et pourra être compilé en WebAssembly plus tard.

pub mod archive;
pub mod awaiting_copy;
pub mod book;
pub mod citations;
pub mod content;
pub mod craft;
pub mod dashboard;
pub mod database;
pub mod db_rows;
pub mod decor_library;
pub mod docs_import;
pub mod docx;
pub mod enex;
pub mod error;
// Avant `search` : ses macros (`fold_sql!`) servent à la migration de l'index plein texte.
#[macro_use]
pub mod fold;
pub mod goodnotes;
pub mod import;
pub mod ink;
pub mod journal;
pub mod keep;
pub mod lighten;
pub mod links;
pub mod manuscript;
pub mod mcp;
pub mod meta;
pub mod model;
pub mod notebook_pages;
pub mod notion;
pub mod obsidian;
pub mod offline;
pub mod onenote;
pub mod page_image;
#[cfg(test)]
mod page_size_tests;
pub mod pool;
pub mod row_image;
#[cfg(test)]
mod schema_tests;
pub mod search;
pub mod spaces;
pub mod storage;
pub mod store;
pub mod tasks;
pub mod trash;
pub mod tree;
#[cfg(test)]
mod ts_export;
pub mod versions;
pub mod whiteboard;
pub mod whiteboard_beside;
pub mod writing;
pub mod ydiagram;
pub mod ydoc;
pub mod ygaps;
pub mod ymove;
pub mod ynotebook;
pub mod ywhiteboard;

pub use content::{PageContent, ATTACHMENT_IMAGE_SCHEMA, FIRST_SCHEMA, SIZED_PAGE_SCHEMA};
pub use error::{CoreError, Result};
pub use journal::{JournalEnvelope, JournalStatus};
pub use model::{
    is_attachment_id, NewPage, Page, PageDescription, PageKind, PageMeta, PageMetaPatch, PagePatch, PageSummary,
    SyncRow, TrashEntry,
};
pub use pool::Database;
pub use spaces::{NewSpace, Space, SpacePatch, SpaceState, PERSONAL_SPACE};
pub use store::{QuarantinedContent, SqliteStore};
