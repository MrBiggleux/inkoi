//! Mises à jour de Notylus depuis le site du Bestiaire (#72) : le crate `bestiaire-updater`
//! (manifeste, empreinte SHA-256, signature minisign, installation), paramétré ici par
//! l'identité de Notylus. Les commandes ne font que transmettre ; l'installation ne lance que
//! le fichier téléchargé et vérifié par le moteur, jamais un chemin venu de l'interface.

use bestiaire_net::{AppIdentity, ClientConfig, HttpClient};
use bestiaire_updater::{Installed, UpdateInfo, Updater, UpdaterConfig};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::Result;
use crate::AppState;

type CmdResult<T> = Result<T>;

/// Clé de Notylus dans le manifeste du site.
const APP: &str = "notylus";

/// Clé publique minisign des mises à jour : `src-tauri/updates.pub` (lu par `build.rs`) ou la
/// variable `NOTYLUS_UPDATE_PUBKEY` à la compilation (docs/SIGNATURE.md). Avec elle, une mise
/// à jour non signée ou mal signée est refusée ; sans elle, seule l'empreinte est vérifiée.
const PUBLIC_KEY: Option<&str> = option_env!("NOTYLUS_UPDATE_PUBKEY");

/// Service des mises à jour de l'état de l'application.
pub struct Updates {
    updater: Updater,
    client: HttpClient,
}

pub fn service() -> Result<Updates> {
    let client = ClientConfig::new(AppIdentity::new("Notylus", env!("CARGO_PKG_VERSION"))).build()?;
    let config = UpdaterConfig::new(APP, env!("CARGO_PKG_VERSION")).public_key(PUBLIC_KEY);
    Ok(Updates {
        updater: Updater::new(config),
        client,
    })
}

/// Issue de l'installation, pour l'interface.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InstallOutcome {
    /// L'installateur est lancé, Notylus se ferme (puis redémarre).
    Restarting,
    /// Le fichier est ouvert par le système (image disque, paquet) : à installer à la main.
    Opened,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    op_id: &'a str,
    received: u64,
    total: u64,
}

/// Cherche une version plus récente ; `None` : Notylus est à jour.
#[tauri::command]
pub async fn updates_check(state: State<'_, AppState>, prerelease: bool) -> CmdResult<Option<UpdateInfo>> {
    let updates = &state.updates;
    Ok(updates.updater.check(&updates.client, prerelease).await?)
}

/// Télécharge et vérifie la version trouvée par la dernière recherche ; avancement par
/// l'événement `notylus://update-progress`.
#[tauri::command]
pub async fn updates_download(
    app: AppHandle,
    state: State<'_, AppState>,
    version: String,
    op_id: String,
) -> CmdResult<()> {
    let updates = &state.updates;
    updates
        .updater
        .download(&updates.client, &version, |received, total| {
            let _ = app.emit(
                "notylus://update-progress",
                ProgressEvent {
                    op_id: &op_id,
                    received,
                    total,
                },
            );
        })
        .await?;
    Ok(())
}

/// Lance l'installateur vérifié : Notylus se ferme un instant après (le temps de répondre), ou
/// le fichier est ouvert par le système.
#[tauri::command]
pub fn updates_install(app: AppHandle, state: State<'_, AppState>) -> CmdResult<InstallOutcome> {
    match state.updates.updater.install()? {
        Installed::Restart => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(800));
                app.exit(0);
            });
            Ok(InstallOutcome::Restarting)
        }
        Installed::Open(path) => {
            app.opener()
                .open_path(path.to_string_lossy(), None::<&str>)
                .map_err(|e| err!(UpdateFailed).detail(e))?;
            Ok(InstallOutcome::Opened)
        }
    }
}
