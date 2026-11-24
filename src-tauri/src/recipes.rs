//! Import d'une recette depuis une page web (D7.7) : la page n'est lue qu'à la demande, par le
//! client HTTP commun (internet public seulement), et seulement si l'utilisateur l'a permis
//! (`recipes.webImport`, désactivé par défaut). Lecture du JSON-LD : `inkoi_links::recipe`.

use inkoi_links::recipe::WebRecipe;
use tauri::{AppHandle, State};

use crate::error::Result as CmdResult;
use crate::{db, AppState};

/// Réglage : lecture des pages web permise (`{ "enabled": true }`).
pub const SETTINGS_KEY: &str = "recipes.webImport";

async fn ensure_enabled(state: &State<'_, AppState>) -> CmdResult<()> {
    let enabled = db::read(state, |s| s.get_setting(SETTINGS_KEY))
        .await?
        .is_some_and(|v| v["enabled"].as_bool() == Some(true));
    if enabled {
        Ok(())
    } else {
        bail!(WebImportDisabled)
    }
}

/// Lit la recette d'une page (aperçu, rien n'est enregistré).
#[tauri::command]
pub async fn recipes_fetch(state: State<'_, AppState>, url: String) -> CmdResult<WebRecipe> {
    ensure_enabled(&state).await?;
    Ok(inkoi_links::recipe::fetch_recipe(&url).await?)
}

/// Télécharge la photo d'une recette et la range en pièce jointe ; renvoie son identifiant.
#[tauri::command]
pub async fn recipes_save_photo(app: AppHandle, state: State<'_, AppState>, url: String) -> CmdResult<String> {
    ensure_enabled(&state).await?;
    let (data, mime) = inkoi_links::recipe::fetch_image(&url).await?;
    let extension = match mime.as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/avif" => "avif",
        _ => "jpg",
    };
    let id = inkoi_core::import::new_attachment_id(&format!("recette.{extension}"));
    let path = crate::commands::attachments_dir(&app)?.join(&id);
    tauri::async_runtime::spawn_blocking(move || std::fs::write(path, data)).await??;
    Ok(id)
}
