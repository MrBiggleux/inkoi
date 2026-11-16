// Chaque commande de Notylus doit être autorisée explicitement dans `capabilities/` : le
// manifeste de l'application en fait une permission (`allow-<commande>`), regroupées par
// domaine dans `permissions/*.toml`. Une commande ajoutée ici sans être autorisée est refusée.
const COMMANDS: &[&str] = &[
    // Pages
    "pages_list",
    "pages_get",
    "pages_create",
    "pages_update",
    "pages_move",
    "pages_delete",
    "pages_meta_get",
    "pages_meta_list",
    "pages_meta_update",
    "trash_list",
    "trash_restore",
    "trash_delete",
    "trash_empty",
    // Réglages de l'interface
    "settings_get",
    "settings_set",
    // Fichiers exportés et pièces jointes
    "files_choose_save_path",
    "files_write",
    "attachments_save",
    "attachments_path",
    // Toutes mes données
    "data_export",
    "data_import",
    "data_import_notion",
    // IA
    "ai_complete",
    "ai_cancel",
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
    // Import depuis Notion (connecteur `notion`)
    "notion_import",
    "notion_cancel",
    // Liens
    "links_preview",
    // Synchronisation
    "sync_status",
    "sync_choose_folder",
    "sync_connect",
    "sync_unlock",
    "sync_now",
    "sync_configure",
    "sync_disconnect",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("tauri build");
}
