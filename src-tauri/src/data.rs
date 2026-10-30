//! « Toutes mes données » : export complet en une archive et import (ADR 0002,
//! `notylus_core::archive`), et import d'un export Notion (`notylus_core::notion`). Le cœur ouvre
//! lui-même les boîtes de dialogue : l'interface ne choisit ni ne voit aucun chemin, et les
//! fichiers (pièces jointes comprises) ne passent pas par elle.

use std::collections::HashSet;

use notylus_core::archive::{self, ImportReport, Manifest};
use notylus_core::notion::{self, NotionReport};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;
use crate::settings_access;
use crate::AppState;

const GENERATOR: &str = concat!("Notylus ", env!("CARGO_PKG_VERSION"));

/// Réglages exportés : ceux de l'interface et de l'IA, sans aucun secret.
fn exportable_settings(store: &notylus_core::SqliteStore) -> CmdResult<Vec<(String, Value)>> {
    let mut settings = Vec::new();
    for key in settings_access::exportable_keys() {
        if let Some(mut value) = store.get_setting(key)? {
            // Une clé d'une version précédente, pas encore passée au trousseau, ne sort pas.
            if let Some(config) = value.as_object_mut() {
                config.remove("apiKey");
            }
            settings.push((key.to_owned(), value));
        }
    }
    Ok(settings)
}

/// Enregistre l'archive complète à l'emplacement choisi (`None` si l'utilisateur annule).
#[tauri::command]
pub async fn data_export(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    file_name: String,
) -> CmdResult<Option<Manifest>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name(file_name)
        .add_filter("Archive Notylus", &["zip"])
        .save_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    let settings = {
        let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
        exportable_settings(&store)?
    };
    // Écriture dans un fichier voisin, renommé à la fin : jamais d'archive à moitié écrite.
    let partial = path.with_extension("zip.partiel");
    let manifest = {
        let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
        let file = std::fs::File::create(&partial)?;
        archive::export(&store, &settings, &files, GENERATOR, std::io::BufWriter::new(file))
    };
    match manifest {
        Ok(manifest) => {
            std::fs::rename(&partial, &path)?;
            Ok(Some(manifest))
        }
        Err(e) => {
            let _ = std::fs::remove_file(&partial);
            Err(e.into())
        }
    }
}

/// Importe une archive choisie dans la boîte de dialogue (`None` si l'utilisateur annule).
#[tauri::command]
pub async fn data_import(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    folder_title: String,
) -> CmdResult<Option<ImportReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Archive Notylus", &["zip"])
        .pick_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    let file = std::io::BufReader::new(std::fs::File::open(path)?);
    let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
    Ok(Some(archive::import(&store, &files, &importable, &folder_title, file)?))
}

/// Importe un export Notion « Markdown & CSV » (ZIP) choisi dans la boîte de dialogue (`None` si
/// l'utilisateur annule). Lecture et conversion se font hors du fil de l'interface, sans
/// verrouiller la base : seule l'écriture finale, en une transaction, la verrouille.
#[tauri::command]
pub async fn data_import_notion(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Export Notion (Markdown & CSV)", &["zip"])
        .pick_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<NotionReport>> {
        let state = app.state::<AppState>();
        let existing: HashSet<String> = {
            let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
            store.list_pages()?.into_iter().map(|p| p.id).collect()
        };
        let file = std::io::BufReader::new(std::fs::File::open(path)?);
        let plan = notion::plan(file, &existing)?;
        let store = state.store.lock().map_err(|_| err!(DatabaseUnavailable))?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Réglages repris d'une archive : ceux de l'interface. Le choix du fournisseur d'IA n'en fait pas
/// partie : l'IA reste désactivée tant que l'utilisateur ne l'a pas choisie sur cet appareil.
fn importable(key: &str) -> bool {
    key != settings_access::AI_PROVIDER_KEY && settings_access::check_key(key).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn aucun_secret_dans_les_reglages_exportes() {
        let store = notylus_core::SqliteStore::open_in_memory().unwrap();
        store
            .set_setting(
                "ai.provider",
                &json!({ "provider": "anthropic", "apiKey": "sk-ant-ancienne" }),
            )
            .unwrap();
        store.set_setting("ui.theme", &json!({ "palette": "brume" })).unwrap();
        store
            .set_setting("connectors.config.jira", &json!({ "sites": [] }))
            .unwrap();
        let settings = exportable_settings(&store).unwrap();
        let text = serde_json::to_string(&settings).unwrap();
        assert!(!text.contains("sk-ant-ancienne"));
        assert!(!text.contains("connectors.config"));
        assert!(text.contains("brume"));
    }

    #[test]
    fn l_import_ne_reactive_pas_l_ia() {
        assert!(importable("ui.theme"));
        assert!(!importable(settings_access::AI_PROVIDER_KEY));
        assert!(!importable("connectors.config.jira"));
    }
}
