//! « Toutes mes données » : export complet en une archive et import (ADR 0002,
//! `inkoi_core::archive`), et import d'un export Notion (`inkoi_core::notion`). Le cœur ouvre
//! lui-même les boîtes de dialogue : l'interface ne choisit ni ne voit aucun chemin, et les
//! fichiers (pièces jointes comprises) ne passent pas par elle.

use std::collections::HashSet;

use inkoi_core::archive::{self, ImportReport, Manifest};
use inkoi_core::craft;
use inkoi_core::import::reimport::Reimport;
use inkoi_core::notion::{self, NotionReport};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::commands::attachments_dir;
use crate::error::Result as CmdResult;
use crate::settings_access;
use crate::{db, AppState};

const GENERATOR: &str = concat!("Inkoi ", env!("CARGO_PKG_VERSION"));

/// Réglages exportés : ceux de l'interface et de l'IA, sans aucun secret.
fn exportable_settings(store: &inkoi_core::SqliteStore) -> CmdResult<Vec<(String, Value)>> {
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
        .add_filter("Archive Inkoi", &["zip"])
        .save_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    let settings = db::write(&state, exportable_settings).await?;
    // Écriture dans un fichier voisin, renommé à la fin : jamais d'archive à moitié écrite.
    let partial = path.with_extension("zip.partiel");
    // Sur un lecteur, en une transaction de lecture (#95) : l'archive est cohérente et les
    // enregistrements continuent pendant l'export. Un contenu illisible la fait refaire par
    // l'écrivain, qui le met en quarantaine (`quarantine.json`).
    let manifest = {
        let (db, partial) = (state.db.clone(), partial.clone());
        tauri::async_runtime::spawn_blocking(move || {
            archive::export_to_file(&db, &settings, &files, GENERATOR, &partial)
        })
        .await
        .map_err(|e| err!(Internal).detail(e))?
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
    space_id: Option<String>,
) -> CmdResult<Option<ImportReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Archive Inkoi", &["zip"])
        .pick_file(move |path| {
            let _ = sender.send(path);
        });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    // Lecture et écriture hors du fil de l'interface (#95), sur l'écrivain, en une transaction.
    db::write(&state, move |store| {
        let file = std::io::BufReader::new(std::fs::File::open(path)?);
        Ok(Some(archive::import(
            store,
            &files,
            &importable,
            &folder_title,
            space_id.as_deref(),
            file,
        )?))
    })
    .await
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
        let mut existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        // Lignes qui ont déjà un contenu : le fichier d'une ligne n'en refait pas une page (R1.5).
        existing.extend(state.db.read(|s| s.rows_with_content())?);
        let file = std::io::BufReader::new(std::fs::File::open(path)?);
        let plan = notion::plan(file, &existing)?;
        let store = db::writer(&state)?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Importe un export Craft (#300) : ZIP d'un dossier ou d'un document en Markdown, ou document
/// `.md` seul. Mêmes règles que l'import Notion (rien n'est écrasé, une transaction).
///
/// `reimport` : les pages déjà importées sont comparées une à une (par identifiant) et mises à
/// jour, version d'avant gardée (`inkoi_core::import::reimport`) ; sans lui, elles sont ignorées.
#[tauri::command]
pub async fn data_import_craft(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
    reimport: Option<Reimport>,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(
            "Export Craft (Markdown, TextBundle)",
            &["zip", "textpack", "md", "markdown"],
        )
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
        // Réimport : tout est converti, puis comparé à la base page par page, sans la lire en
        // entier. Sinon, les pages déjà là ne sont pas converties.
        let existing: HashSet<String> = match reimport {
            Some(_) => HashSet::new(),
            None => state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect(),
        };
        let markdown = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"));
        let plan = if markdown {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            craft::plan_markdown(&name, &std::fs::read(&path)?, &existing)
        } else {
            craft::plan(std::io::BufReader::new(std::fs::File::open(&path)?), &existing)
        }
        .map_err(|e| match e {
            notion::NotionError::NotAnExport => err!(NotACraftExport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(Some(match reimport {
            Some(mode) => plan.commit_reimport(&store, &files, &folder_title, mode)?,
            None => plan.commit(&store, &files, &folder_title)?,
        }))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Importe des notes Markdown ou texte (fichiers choisis, ZIP ou dossier) ou un coffre Obsidian
/// (dossier ou ZIP). Même lecteur que l'import Craft, mêmes règles (rien n'est écrasé, une
/// transaction). `folder` : choisir un dossier plutôt que des fichiers.
#[tauri::command]
pub async fn data_import_markdown(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
    obsidian: bool,
    folder: bool,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let dialog = window.dialog().file().set_parent(&window);
    if folder {
        dialog.pick_folder(move |path| {
            let _ = sender.send(path.map(|p| vec![p]));
        });
    } else if obsidian {
        dialog
            .add_filter("Coffre Obsidian (ZIP)", &["zip"])
            .pick_file(move |path| {
                let _ = sender.send(path.map(|p| vec![p]));
            });
    } else {
        dialog
            .add_filter("Markdown, texte", &["md", "markdown", "txt", "zip"])
            .pick_files(move |paths| {
                let _ = sender.send(paths);
            });
    }
    let Some(paths) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let paths = paths
        .into_iter()
        .map(|p| p.into_path().map_err(|e| err!(Io).detail(e)))
        .collect::<CmdResult<Vec<_>>>()?;
    if paths.is_empty() {
        return Ok(None);
    }
    let files = attachments_dir(&app)?;
    let flavor = if obsidian {
        craft::Flavor::Obsidian
    } else {
        craft::Flavor::Markdown
    };
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<NotionReport>> {
        let state = app.state::<AppState>();
        let existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        let zip = paths.len() == 1 && paths[0].extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"));
        let plan = if folder {
            // Dossier mis dans un ZIP temporaire (sans compression), effacé à la fermeture.
            let temp = inkoi_core::obsidian::zip_folder(&paths[0], tempfile::tempfile()?)?;
            craft::plan_with(std::io::BufReader::new(temp), &existing, flavor)
        } else if zip {
            craft::plan_with(
                std::io::BufReader::new(std::fs::File::open(&paths[0])?),
                &existing,
                flavor,
            )
        } else {
            let mut read = Vec::new();
            for path in &paths {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                read.push((name, std::fs::read(path)?));
            }
            craft::plan_files(&read, &existing, flavor)
        }
        .map_err(|e| match e {
            notion::NotionError::NotAnExport => err!(NoNotesToImport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Importe un ou plusieurs exports Evernote (`.enex`, un fichier par carnet) choisis dans le
/// dialogue. Mêmes règles que les autres imports (rien n'est écrasé, une transaction).
#[tauri::command]
pub async fn data_import_evernote(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Evernote (ENEX)", &["enex"])
        .pick_files(move |paths| {
            let _ = sender.send(paths);
        });
    let Some(paths) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let paths = paths
        .into_iter()
        .map(|p| p.into_path().map_err(|e| err!(Io).detail(e)))
        .collect::<CmdResult<Vec<_>>>()?;
    if paths.is_empty() {
        return Ok(None);
    }
    let files = attachments_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<NotionReport>> {
        let state = app.state::<AppState>();
        let existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        let mut read = Vec::new();
        for path in &paths {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            read.push((name, std::fs::read(path)?));
        }
        let plan = inkoi_core::enex::plan(&read, &existing).map_err(|e| match e {
            notion::NotionError::NotAnExport => err!(NoNotesToImport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Importe les notes Google Keep d'un export Takeout (ZIP, ou dossier décompressé si `folder`).
/// `archive_title` : titre du sous-dossier des notes archivées. Mêmes règles que les autres imports.
#[tauri::command]
pub async fn data_import_keep(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
    archive_title: String,
    folder: bool,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let dialog = window.dialog().file().set_parent(&window);
    if folder {
        dialog.pick_folder(move |path| {
            let _ = sender.send(path);
        });
    } else {
        dialog
            .add_filter("Google Takeout (ZIP)", &["zip"])
            .pick_file(move |path| {
                let _ = sender.send(path);
            });
    }
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    let files = attachments_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<NotionReport>> {
        let state = app.state::<AppState>();
        let existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        let plan = if folder {
            // Dossier mis dans un ZIP temporaire (sans compression), effacé à la fermeture.
            let temp = inkoi_core::obsidian::zip_folder(&path, tempfile::tempfile()?)?;
            inkoi_core::keep::plan(std::io::BufReader::new(temp), &existing, &archive_title)
        } else {
            inkoi_core::keep::plan(
                std::io::BufReader::new(std::fs::File::open(&path)?),
                &existing,
                &archive_title,
            )
        }
        .map_err(|e| match e {
            notion::NotionError::NotAnExport => err!(NoNotesToImport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Importe des documents Google Docs ou Word (`.docx`, ou ZIP Takeout de Drive) choisis dans le
/// dialogue : un document Inkoi par fichier. Mêmes règles que les autres imports.
#[tauri::command]
pub async fn data_import_docs(
    app: AppHandle,
    window: WebviewWindow,
    folder_title: String,
) -> CmdResult<Option<NotionReport>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Google Docs, Word (.docx, ZIP)", &["docx", "zip"])
        .pick_files(move |paths| {
            let _ = sender.send(paths);
        });
    let Some(paths) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let paths = paths
        .into_iter()
        .map(|p| p.into_path().map_err(|e| err!(Io).detail(e)))
        .collect::<CmdResult<Vec<_>>>()?;
    if paths.is_empty() {
        return Ok(None);
    }
    let files = attachments_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || -> CmdResult<Option<NotionReport>> {
        let state = app.state::<AppState>();
        let existing: HashSet<String> = state.db.read(|s| s.list_pages())?.into_iter().map(|p| p.id).collect();
        let mut read = Vec::new();
        for path in &paths {
            let name = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            read.push((name, std::fs::read(path)?));
        }
        let plan = inkoi_core::docs_import::plan(&read, &existing).map_err(|e| match e {
            notion::NotionError::NotAnExport => err!(NoNotesToImport),
            other => other.into(),
        })?;
        let store = db::writer(&state)?;
        Ok(Some(plan.commit(&store, &files, &folder_title)?))
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Réglages repris d'une archive : ceux de l'interface. Le choix du fournisseur d'IA n'en fait pas
/// partie : l'IA reste désactivée tant que l'utilisateur ne l'a pas choisie sur cet appareil. Les
/// blocs de commande non plus (#318) : une archive ne peut ni les activer ni confirmer une commande.
fn importable(key: &str) -> bool {
    key != settings_access::AI_PROVIDER_KEY
        && key != crate::shell::SETTINGS_KEY
        && key != crate::recipes::SETTINGS_KEY
        && key != inkoi_core::citations::QUICK_NOTE_DRAFT_KEY
        && settings_access::check_key(key).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn aucun_secret_dans_les_reglages_exportes() {
        let store = inkoi_core::SqliteStore::open_in_memory().unwrap();
        store
            .set_setting(
                "ai.provider",
                &json!({ "provider": "anthropic", "apiKey": "sk-ant-ancienne" }),
            )
            .unwrap();
        store.set_setting("ui.theme", &json!({ "palette": "brume" })).unwrap();
        store
            .set_setting("mentions.people", &json!(["Camille Martin"]))
            .unwrap();
        store
            .set_setting("connectors.config.jira", &json!({ "sites": [] }))
            .unwrap();
        let settings = exportable_settings(&store).unwrap();
        let text = serde_json::to_string(&settings).unwrap();
        assert!(!text.contains("sk-ant-ancienne"));
        assert!(!text.contains("connectors.config"));
        assert!(text.contains("brume"));
        // Personnes déjà mentionnées : des données de l'utilisateur, gardées avec le reste.
        assert!(text.contains("Camille Martin"));
    }

    #[test]
    fn l_import_ne_reactive_pas_l_ia() {
        assert!(importable("ui.theme"));
        assert!(importable("mentions.people"));
        assert!(!importable(settings_access::AI_PROVIDER_KEY));
        assert!(!importable("connectors.config.jira"));
        assert!(!importable(crate::shell::SETTINGS_KEY));
        assert!(!importable("commands.dirs"));
    }
}
