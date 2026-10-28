//! Application Tauri : expose le cœur Rust au frontend via des commandes IPC.

#[macro_use]
mod error;

mod commands;
mod save_targets;
mod settings_access;
mod sync;

use std::sync::Mutex;

use notylus_connectors::ConnectorRegistry;
use notylus_core::SqliteStore;
use tauri::Manager;

pub struct AppState {
    pub store: Mutex<SqliteStore>,
    pub connectors: tokio::sync::RwLock<ConnectorRegistry>,
    pub sync: sync::SyncHandle,
    /// Emplacements choisis dans « Enregistrer sous », en attente d'écriture.
    pub save_targets: save_targets::SaveTargets,
    /// Dossiers de coffre choisis pour la synchronisation, en attente de connexion.
    pub sync_folders: save_targets::SaveTargets,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let store = SqliteStore::open(data_dir.join("notylus.db"))?;

            let mut connectors = ConnectorRegistry::with_builtins();
            for info in connectors.list() {
                if let (Ok(connector), Some(saved)) = (
                    connectors.get(&info.manifest.id),
                    commands::saved_connector_config(&store, &info.manifest.id),
                ) {
                    // Des réglages devenus invalides (nouvelle version) sont ignorés plutôt que bloquants.
                    let _ = connector.configure(saved);
                }
            }
            for id in commands::enabled_connectors(&store) {
                // Un connecteur disparu depuis la dernière session est ignoré.
                let _ = connectors.set_enabled(&id, true);
            }

            let sync = sync::restore(&store);
            app.manage(AppState {
                sync,
                store: Mutex::new(store),
                connectors: tokio::sync::RwLock::new(connectors),
                save_targets: save_targets::SaveTargets::default(),
                sync_folders: save_targets::SaveTargets::default(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::pages_list,
            commands::pages_get,
            commands::pages_create,
            commands::pages_update,
            commands::pages_delete,
            commands::settings_get,
            commands::settings_set,
            commands::ai_complete,
            commands::connectors_list,
            commands::connectors_set_enabled,
            commands::connectors_get_config,
            commands::connectors_set_config,
            commands::connectors_invoke,
            commands::files_write,
            commands::files_choose_save_path,
            commands::attachments_save,
            commands::attachments_path,
            commands::links_preview,
            sync::sync_status,
            sync::sync_choose_folder,
            sync::sync_connect,
            sync::sync_unlock,
            sync::sync_now,
            sync::sync_configure,
            sync::sync_disconnect,
        ])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Notylus");
}
