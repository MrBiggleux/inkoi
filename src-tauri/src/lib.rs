//! Application Tauri : expose le cœur Rust au frontend via des commandes IPC.

#[macro_use]
mod error;

mod ai;
mod ai_tools;
mod app_menu;
mod background;
mod books;
mod commands;
mod connector_updates;
mod craft;
mod data;
mod db;
mod fullscreen;
mod github;
mod goodnotes;
mod manuscript;
mod mcp_server;
mod notion;
mod onenote;
mod quick_note;
mod quit;
mod recipes;
mod recordings;
mod save_targets;
mod secrets;
mod settings_access;
mod shell;
mod storage;
mod sync;
mod transcribe;
mod updates;
mod versions;

use std::sync::Arc;

use bestiaire_net::{AppIdentity, ClientConfig};
use inkoi_connectors::{
    craft::CraftConnector, google_calendar, ConnectorRegistry, GoogleCalendarConnector, Host, NotionConnector,
    OneNoteConnector,
};
use inkoi_core::Database;
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

/// Services de l'application pour les connecteurs : le navigateur du système (connexion OAuth).
struct TauriHost(tauri::AppHandle);

impl Host for TauriHost {
    fn open_url(&self, url: &str) -> Result<(), String> {
        self.0.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
    }
}

/// Client HTTP des connecteurs du kit (Jira, Confluence, webhooks) : user agent `Inkoi/<version>`,
/// 15 s par requête (comme avant le kit), reprises sur 429 / 503 selon `Retry-After`.
fn connector_client() -> ClientConfig {
    ClientConfig::new(AppIdentity::new("Inkoi", env!("CARGO_PKG_VERSION"))).timeout(std::time::Duration::from_secs(15))
}

pub struct AppState {
    /// Base locale : un écrivain et des lecteurs WAL (#95), lus par `db.rs`.
    pub db: Arc<Database>,
    pub connectors: tokio::sync::RwLock<ConnectorRegistry>,
    /// Réglages qu'un connecteur a changés de lui-même et qui n'ont pas pu être enregistrés
    /// (trousseau indisponible) : réessayés avec l'enregistrement suivant (`connector_updates.rs`).
    pub unsaved_connector_configs: Arc<connector_updates::UnsavedConfigs>,
    /// Le connecteur Notion, aussi inscrit au registre : ses imports passent par `notion.rs`.
    pub notion: Arc<NotionConnector>,
    /// Le connecteur Craft (#326), aussi inscrit au registre : ses imports passent par `craft.rs`.
    pub craft: Arc<CraftConnector>,
    /// Le connecteur OneNote (#299), aussi inscrit au registre : ses imports passent par `onenote.rs`.
    pub onenote: Arc<OneNoteConnector>,
    pub sync: sync::SyncHandle,
    /// Clés d'IA, jetons des connecteurs et clé du coffre : trousseau du système (`secrets.rs`).
    pub secrets: Arc<secrets::SessionStore>,
    /// Service IA du kit (`bestiaire-ai`) : clients HTTP, clés au trousseau `secrets`, demandes
    /// en cours (`ai.rs`).
    pub ai: bestiaire_ai::Ai,
    /// Emplacements choisis dans « Enregistrer sous », en attente d'écriture.
    pub save_targets: save_targets::SaveTargets,
    /// Dossiers de coffre choisis pour la synchronisation, en attente de connexion.
    pub sync_folders: save_targets::SaveTargets,
    /// Mises à jour depuis les releases GitHub (#72, `updates.rs`).
    pub updates: updates::Updates,
    /// Sortie retenue le temps que la page envoie ce qui attend (`quit.rs`).
    pub quit: quit::Quit,
    /// Rappels, icône de la zone de notification (#98, `background.rs`).
    pub background: background::Background,
    /// Exports de livres en cours (L1.5, `books.rs`) : annulation.
    pub books: books::Books,
    /// Manuscrit Word lu, en attente de validation du découpage (L1.11, `manuscript.rs`).
    pub manuscripts: manuscript::Manuscripts,
    /// Sauvegardes GoodNotes choisies et imports en cours (#559, `goodnotes.rs`) : jeton, annulation.
    pub goodnotes: goodnotes::Goodnotes,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Serveur MCP (`inkoi --mcp`, C4b.3) : code de sortie s'il est demandé, `None` sinon.
pub fn run_mcp_if_asked() -> Option<i32> {
    mcp_server::run_if_asked()
}

pub fn run() {
    // Menu de l'application (macOS) : son « Quitter » (⌘Q) passe par `ExitRequested` (`app_menu.rs`).
    app_menu::with_menu(tauri::Builder::default())
        // Un second lancement (raccourci, session) montre la fenêtre déjà ouverte (#98).
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            background::show_main(app)
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![background::HIDDEN_ARG]),
        ))
        // Raccourci global de la note rapide (#298), enregistré seulement s'il est activé.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        // Fenêtre telle qu'on l'a laissée (comme Gitsune) : taille, position, agrandie ou plein
        // écran, enregistrées à la fermeture et rétablies à la création. Elle est créée cachée
        // (tauri.conf.json) et montrée à la fin de `setup`, une fois replacée : sinon elle
        // apparaît à sa taille par défaut puis saute. La visibilité n'est pas mémorisée (un état
        // « cachée » ne doit jamais la laisser invisible) ; la note rapide garde sa place à elle.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() - StateFlags::VISIBLE)
                .with_denylist(&[quick_note::LABEL])
                .build(),
        )
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db = Arc::new(Database::open(
                data_dir.join("notylus.db"),
                inkoi_core::pool::DEFAULT_READERS,
            )?);
            // Versions des pages (V1.2) : entretien en tâche de fond.
            versions::spawn_maintenance(db.clone(), data_dir.join("attachments"));
            // Import GoodNotes coupé par la fermeture : ses restes retirés, en tâche de fond.
            goodnotes::spawn_recovery(db.clone(), &data_dir);
            // Démarrage : l'écrivain, le temps des reprises et de la lecture des réglages.
            let store = db.writer().lock().map_err(|_| inkoi_core::CoreError::Unavailable)?;
            // Versions automatiques avant les écritures de l'interface (V1.2, ADR 0018 §2).
            store.set_auto_versions(true);
            // Corbeille : les entrées plus anciennes que le délai choisi partent au démarrage.
            if let Err(e) = store.trash_purge_expired(chrono::Utc::now()) {
                eprintln!("vidage de la corbeille reporté : {e}");
            }
            // Trousseau sous « Inkoi » (sous macOS, un seul élément pour tous les secrets), les
            // secrets de « Notylus » repris à leur lecture (#75) ; après une lecture en échec, plus
            // aucun secret n'est effacé jusqu'à la fermeture.
            let secrets = secrets::system_store();
            // Secrets des versions précédentes, encore en clair : déplacés au trousseau. S'il est
            // indisponible, rien n'est effacé et l'essai recommence au prochain lancement.
            if let Err(e) = secrets::migrate(&store, secrets.as_ref()) {
                eprintln!("migration des secrets reportée : {e}");
            }
            // Réglage de l'IA des versions précédentes (`openAiCompatible`).
            if let Err(e) = ai::migrate_config(&store, secrets.as_ref()) {
                eprintln!("migration du réglage de l'IA reportée : {e}");
            }

            let mut connectors = inkoi_connectors::registry(&connector_client());
            let notion = Arc::new(NotionConnector::new());
            connectors.register(notion.clone());
            let craft = Arc::new(CraftConnector::new());
            connectors.register(craft.clone());
            let onenote = Arc::new(OneNoteConnector::new());
            connectors.register(onenote.clone());
            // Gardé à part pour `restore` : `configure` ne reprend pas les comptes connectés.
            let google_calendar_connector = Arc::new(GoogleCalendarConnector::new());
            connectors.register(google_calendar_connector.clone());
            for info in connectors.list() {
                if let (Ok(connector), Some(saved)) = (
                    connectors.get(&info.manifest.id),
                    secrets::connector_config(&store, &info.manifest.id, secrets.as_ref()),
                ) {
                    let mut saved = saved;
                    inkoi_connectors::migrate_config(&info.manifest.id, &mut saved);
                    // Des réglages devenus invalides (nouvelle version) sont ignorés plutôt que bloquants.
                    // OneNote : le compte (jeton relu du trousseau) n'est repris qu'ici, jamais
                    // depuis l'interface.
                    if info.manifest.id == "onenote" {
                        onenote.restore(saved.clone());
                    }
                    let _ = if info.manifest.id == google_calendar::ID {
                        // Google Agenda : comptes et agendas repris par `restore` seulement
                        // (réglages d'une version à un seul compte déjà passés à la nouvelle
                        // forme par `secrets::connector_config`).
                        google_calendar_connector.restore(saved)
                    } else {
                        connector.configure(saved)
                    };
                }
                let cache_key = format!("{}{}", commands::CONNECTOR_CACHE_PREFIX, info.manifest.id);
                if let (Ok(connector), Ok(Some(cache))) =
                    (connectors.get(&info.manifest.id), store.get_setting(&cache_key))
                {
                    connector.restore_cache(cache);
                }
            }
            connectors.attach_host(Arc::new(TauriHost(app.handle().clone())));
            for id in commands::enabled_connectors(&store) {
                // Un connecteur disparu depuis la dernière session est ignoré.
                let _ = connectors.set_enabled(&id, true);
            }

            let sync = sync::restore(&store, secrets.as_ref());
            drop(store);
            let ai = ai::service(secrets.clone())?;
            let updates = updates::service()?;
            app.manage(AppState {
                sync,
                secrets,
                ai,
                db,
                connectors: tokio::sync::RwLock::new(connectors),
                unsaved_connector_configs: Arc::default(),
                notion,
                craft,
                onenote,
                save_targets: save_targets::SaveTargets::default(),
                sync_folders: save_targets::SaveTargets::default(),
                updates,
                quit: quit::Quit::default(),
                background: background::Background::default(),
                books: books::Books::default(),
                manuscripts: manuscript::Manuscripts::default(),
                goodnotes: goodnotes::Goodnotes::default(),
            });
            background::start(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                background::on_close_requested(window, api);
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::pages_list,
            commands::pages_get,
            commands::pages_create,
            commands::pages_update,
            commands::pages_update_fields,
            commands::pages_move,
            commands::pages_move_to_space,
            commands::spaces_list,
            commands::spaces_create,
            commands::spaces_update,
            commands::spaces_reorder,
            commands::spaces_delete,
            commands::pages_move_many,
            commands::pages_delete,
            commands::pages_search,
            commands::dashboard_run,
            commands::versions_list,
            commands::versions_get,
            commands::versions_create,
            commands::versions_label,
            commands::versions_delete,
            commands::versions_usage,
            commands::versions_restore,
            commands::versions_restore_copy,
            commands::pages_doc_state,
            commands::pages_awaiting,
            commands::pages_copy_awaiting,
            commands::pages_save_doc,
            commands::pages_merge_doc,
            commands::pages_weight,
            commands::pages_lighten_plan,
            commands::pages_lighten,
            commands::rows_content_get,
            commands::rows_content_set,
            commands::rows_image_move,
            commands::pages_image_move,
            commands::rows_contents,
            commands::rows_labels,
            commands::rows_search,
            commands::notebook_pages_get,
            commands::whiteboards_regions,
            commands::whiteboards_write,
            commands::whiteboards_create_beside,
            commands::pages_meta_get,
            commands::pages_meta_list,
            commands::pages_meta_update,
            commands::pages_meta_rename_tag,
            commands::journal_status,
            commands::journal_enable,
            commands::journal_unlock,
            commands::journal_unlock_recovery,
            commands::journal_lock,
            commands::journal_change_passphrase,
            commands::journal_disable,
            commands::trash_list,
            commands::trash_restore,
            commands::trash_delete,
            commands::trash_empty,
            commands::settings_get,
            commands::settings_set,
            commands::decor_library_change,
            ai::ai_complete,
            ai::ai_cancel,
            ai_tools::ai_tools,
            ai_tools::ai_converse,
            ai_tools::ai_tool_run,
            ai_tools::ai_tool_log,
            ai_tools::ai_tool_log_clear,
            mcp_server::mcp_server_info,
            mcp_server::mcp_server_set,
            ai::ai_transcribe,
            ai::ai_status,
            ai::ai_check,
            ai::ai_local_models,
            ai::ai_copilot_status,
            ai::ai_copilot_login,
            ai::ai_copilot_login_cancel,
            commands::connectors_list,
            commands::connectors_set_enabled,
            commands::connectors_get_config,
            commands::connectors_set_config,
            commands::connectors_invoke,
            github::github_read,
            github::github_write,
            github::github_outbox,
            github::github_outbox_flush,
            github::github_outbox_resolve,
            commands::files_write,
            commands::files_choose_save_path,
            commands::attachments_save,
            commands::attachments_path,
            commands::links_preview,
            commands::links_backlinks,
            commands::links_sources,
            commands::books_outline,
            commands::writing_stats,
            books::books_figures,
            books::books_preview,
            books::books_export_pdf,
            books::books_export_epub,
            books::books_cancel,
            manuscript::manuscript_open,
            manuscript::manuscript_import,
            manuscript::manuscript_discard,
            background::tasks_list,
            background::reminders_configure,
            background::system_background_get,
            background::system_background_set,
            quick_note::quick_note_hide,
            quick_note::quick_note_saved,
            quick_note::quick_note_show,
            data::data_export,
            data::data_import,
            data::data_import_notion,
            data::data_import_craft,
            data::data_import_markdown,
            data::data_import_evernote,
            data::data_import_keep,
            data::data_import_docs,
            storage::storage_usage,
            storage::storage_compact,
            storage::storage_attachments,
            storage::storage_attachments_set_aside,
            storage::storage_attachments_restore,
            recordings::recordings_start,
            recordings::recordings_append,
            recordings::recordings_finish,
            recordings::recordings_pending,
            recordings::recordings_discard,
            transcribe::transcribe_models,
            transcribe::transcribe_download,
            transcribe::transcribe_remove,
            transcribe::transcribe_run,
            transcribe::transcribe_cancel,
            shell::shell_dir,
            shell::shell_pick_dir,
            shell::shell_run,
            shell::shell_stop,
            notion::notion_import,
            notion::notion_cancel,
            craft::craft_import,
            craft::craft_cancel,
            goodnotes::goodnotes_choose,
            goodnotes::goodnotes_import,
            goodnotes::goodnotes_cancel,
            onenote::onenote_import,
            onenote::onenote_cancel,
            recipes::recipes_fetch,
            books::books_export_recipes,
            recipes::recipes_save_photo,
            secrets::secrets_status,
            sync::sync_status,
            sync::sync_choose_folder,
            sync::sync_inspect_folder,
            sync::sync_check_folder,
            sync::sync_connect,
            sync::sync_unlock,
            sync::sync_now,
            sync::sync_configure,
            sync::sync_disconnect,
            sync::sync_choose_destination,
            sync::sync_inspect_destination,
            sync::sync_relocate,
            sync::sync_relocate_cancel,
            sync::sync_old_folder,
            updates::updates_check,
            updates::updates_download,
            updates::updates_install,
            quit::app_quit_ready,
        ])
        .build(tauri::generate_context!())
        .expect("erreur au lancement d'Inkoi")
        .run(|app, event| {
            // Quitter (⌘Q, menu de l'icône, mise à jour, fenêtre fermée) : la page envoie d'abord
            // ce qui attend (`quit.rs`).
            if let tauri::RunEvent::ExitRequested { code, api, .. } = &event {
                quit::on_exit_requested(app, *code, api);
            }
            // Clic sur l'icône du Dock (macOS) : la fenêtre principale, cachée à sa fermeture
            // (`background::on_close`), revient.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event {
                background::show_main(app);
            }
        });
}
