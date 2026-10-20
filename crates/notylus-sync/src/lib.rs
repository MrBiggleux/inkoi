//! Synchronisation chiffrée de bout en bout entre appareils, à travers un dossier que
//! l'utilisateur synchronise déjà (OneDrive, Google Drive, partage du NAS, Syncthing…).
//!
//! Aucun serveur Notylus : le dossier ne contient que des fichiers chiffrés, et la phrase
//! secrète ne quitte jamais l'appareil. Ce crate ne dépend pas de Tauri.

pub mod crypto;
mod engine;
pub mod error;
pub mod record;
pub mod vv;

pub use crypto::{Vault, VaultHeader};
pub use engine::{
    create_vault, has_pages, is_attachment_id, is_device_id, read_header, sync, Conflict, SyncOptions, SyncReport,
    CONFLICT_SUFFIX, COUNTER_KEY, HEADER_FILE,
};
pub use error::{Result, SyncError};
pub use record::DeviceInfo;
