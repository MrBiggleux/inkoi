// Chaque commande d'Inkoi doit être autorisée explicitement dans `capabilities/` : le
// manifeste de l'application en fait une permission (`allow-<commande>`), regroupées par
// domaine dans `permissions/*.toml`. Une commande ajoutée ici sans être autorisée est refusée.
const COMMANDS: &[&str] = &[
    // Pages
    "pages_list",
    "pages_get",
    "pages_create",
    "pages_update",
    "pages_update_fields",
    "pages_move",
    "pages_move_to_space",
    // Espaces (E1.3)
    "spaces_list",
    "spaces_create",
    "spaces_update",
    "spaces_reorder",
    "spaces_delete",
    "pages_move_many",
    "pages_delete",
    "pages_search",
    "dashboard_run",
    "versions_list",
    "versions_get",
    "versions_create",
    "versions_label",
    "versions_delete",
    "versions_usage",
    "versions_restore",
    "versions_restore_copy",
    "pages_doc_state",
    "pages_awaiting",
    "pages_copy_awaiting",
    "pages_save_doc",
    "pages_merge_doc",
    "pages_weight",
    "pages_lighten_plan",
    "pages_lighten",
    "rows_content_get",
    "rows_content_set",
    "rows_image_move",
    "pages_image_move",
    "rows_contents",
    "rows_labels",
    "rows_search",
    "notebook_pages_get",
    // Tableau blanc (ADR 0023)
    "whiteboards_regions",
    "whiteboards_write",
    "whiteboards_create_beside",
    "pages_meta_get",
    "pages_meta_list",
    "pages_meta_update",
    "pages_meta_rename_tag",
    // Journal verrouillable (#111)
    "journal_status",
    "journal_enable",
    "journal_unlock",
    "journal_unlock_recovery",
    "journal_lock",
    "journal_change_passphrase",
    "journal_disable",
    "trash_list",
    "trash_restore",
    "trash_delete",
    "trash_empty",
    // Réglages de l'interface
    "settings_get",
    "settings_set",
    "decor_library_change",
    // Fichiers exportés et pièces jointes
    "files_choose_save_path",
    "files_write",
    "attachments_save",
    "attachments_path",
    // Toutes mes données
    "data_export",
    "data_import",
    "data_import_notion",
    "data_import_craft",
    "data_import_markdown",
    "data_import_evernote",
    "data_import_keep",
    "data_import_docs",
    // Sauvegarde GoodNotes (#559) : choix (jeton), import, annulation
    "goodnotes_choose",
    "goodnotes_import",
    "goodnotes_cancel",
    // Place sur le disque (M2.1)
    "storage_usage",
    "storage_compact",
    // Pièces jointes et leurs citations (M2.2)
    "storage_attachments",
    // Nettoyage des pièces jointes (M2.3)
    "storage_attachments_set_aside",
    "storage_attachments_restore",
    "recordings_start",
    "recordings_append",
    "recordings_finish",
    "recordings_pending",
    "recordings_discard",
    "transcribe_models",
    "transcribe_download",
    "transcribe_remove",
    "transcribe_run",
    "transcribe_cancel",
    "shell_dir",
    "shell_pick_dir",
    "shell_run",
    "shell_stop",
    // IA
    "ai_complete",
    "ai_cancel",
    "ai_tools",
    "ai_converse",
    "ai_tool_run",
    "ai_tool_log",
    "ai_tool_log_clear",
    "mcp_server_info",
    "mcp_server_set",
    "ai_transcribe",
    "ai_status",
    "ai_check",
    "ai_local_models",
    "ai_copilot_status",
    "ai_copilot_login",
    "ai_copilot_login_cancel",
    // Connecteurs
    "connectors_list",
    "connectors_set_enabled",
    "connectors_get_config",
    "connectors_set_config",
    "connectors_invoke",
    // GitHub hors ligne (C3.2)
    "github_read",
    "github_write",
    "github_outbox",
    "github_outbox_flush",
    "github_outbox_resolve",
    // Import depuis Notion (connecteur `notion`)
    "notion_import",
    "notion_cancel",
    // Import depuis Craft par l'API Craft Connect (connecteur `craft`, #326)
    "craft_import",
    "craft_cancel",
    // Import depuis OneNote (connecteur `onenote`, #299)
    "onenote_import",
    "onenote_cancel",
    // Liens
    "links_preview",
    "links_backlinks",
    "links_sources",
    // Projets Livre (L1.2)
    "books_outline",
    // Mots écrits par jour (L1.8)
    "writing_stats",
    // Export du livre (L1.5 PDF, L1.6 EPUB)
    "books_figures",
    "books_preview",
    "books_export_pdf",
    "books_export_epub",
    "books_cancel",
    // Manuscrit Word découpé en livre (L1.11)
    "manuscript_open",
    "manuscript_import",
    "manuscript_discard",
    // Tâches, rappels et arrière-plan (#98)
    "tasks_list",
    "reminders_configure",
    "system_background_get",
    "system_background_set",
    // Note rapide (#298)
    "quick_note_hide",
    "quick_note_saved",
    "quick_note_show",
    // Synchronisation
    "recipes_fetch",
    "books_export_recipes",
    "recipes_save_photo",
    // Trousseau de la session : refus, quarantaine (jamais un secret)
    "secrets_status",
    "sync_status",
    "sync_choose_folder",
    "sync_inspect_folder",
    "sync_check_folder",
    "sync_connect",
    "sync_unlock",
    "sync_now",
    "sync_configure",
    "sync_disconnect",
    // Déplacer ou copier le coffre (M2.5)
    "sync_choose_destination",
    "sync_inspect_destination",
    "sync_relocate",
    "sync_relocate_cancel",
    "sync_old_folder",
    // Mises à jour (#72)
    "updates_check",
    "updates_download",
    "updates_install",
    // Quitter sans rien perdre : la page a envoyé ce qui attendait (`quit.rs`)
    "app_quit_ready",
];

fn main() {
    // Clé publique des mises à jour (#72, docs/SIGNATURE.md) : la variable
    // `INKOI_UPDATE_PUBKEY` si elle est donnée (ou l'ancienne `NOTYLUS_UPDATE_PUBKEY`, #75),
    // sinon `updates.pub` s'il existe. Sans elle, Inkoi annonce une version sans la télécharger.
    println!("cargo:rerun-if-env-changed=INKOI_UPDATE_PUBKEY");
    println!("cargo:rerun-if-env-changed=NOTYLUS_UPDATE_PUBKEY");
    println!("cargo:rerun-if-changed=updates.pub");
    if std::env::var_os("INKOI_UPDATE_PUBKEY").is_none() {
        let key = std::env::var("NOTYLUS_UPDATE_PUBKEY")
            .ok()
            .or_else(|| std::fs::read_to_string("updates.pub").ok());
        if let Some(key) = key.as_deref().map(str::trim).filter(|k| !k.is_empty()) {
            println!("cargo:rustc-env=INKOI_UPDATE_PUBKEY={key}");
        }
    }
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri build");
}
