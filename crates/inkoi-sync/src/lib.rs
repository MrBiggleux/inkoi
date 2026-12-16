//! Synchronisation chiffrée de bout en bout entre appareils, à travers un dossier que
//! l'utilisateur synchronise déjà (OneDrive, Google Drive, partage du NAS, Syncthing…).
//!
//! Aucun serveur Inkoi : le dossier ne contient que des fichiers chiffrés, et la phrase
//! secrète ne quitte jamais l'appareil. Ce crate ne dépend pas de Tauri.

pub mod adopt;
pub mod crypto;
mod decor;
mod engine;
pub mod error;
mod foreign;
pub mod journal;
mod placeholder;
pub mod record;
pub mod relocate;
mod removals;
pub mod versions;
pub mod vv;

pub use crypto::{Vault, VaultHeader, VAULT_FORMAT};
pub use decor::DECOR_LIBRARY_FILE;
pub use engine::{
    absorb_journals, create_vault, has_pages, is_attachment_id, is_device_id, is_vault, read_header, sync, sync_db,
    upgrade_vault, Absorbed, Conflict, JournalStops, SyncOptions, SyncReport, CONFLICT_SUFFIX, COUNTER_KEY,
    HEADER_FILE, RENAMED_HEADER_FILE,
};
pub use error::{Result, SyncError};
pub use foreign::{foreign_files, ForeignFiles, FOREIGN_SAMPLE};
pub use journal::{
    CompactPolicy, Compaction, Cursors, DocUpdate, Healing, Journal, JournalRead, FIRST_JOURNAL_FORMAT, JOURNAL_FORMAT,
};
pub use record::DeviceInfo;
