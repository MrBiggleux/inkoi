//! Mises à jour d'Inkoi depuis ses releases GitHub (#72, ADR 0024) : le crate `bestiaire-updater`
//! (choix de la version, empreinte SHA-256, signature minisign, installation), paramétré ici par
//! l'identité d'Inkoi. Les commandes ne font que transmettre ; l'installation ne lance que
//! le fichier téléchargé et vérifié par le moteur, jamais un chemin venu de l'interface.

use std::time::Duration;

use bestiaire_net::{AppIdentity, ClientConfig, HttpClient};
use bestiaire_updater::{Installed, UpdateInfo, Updater, UpdaterConfig};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::error::Result;
use crate::AppState;

type CmdResult<T> = Result<T>;

/// Dépôt des releases d'Inkoi.
const REPOSITORY: &str = "MrBiggleux/inkoi";

/// Clé publique minisign des mises à jour : `src-tauri/updates.pub` (lu par `build.rs`) ou la
/// variable `INKOI_UPDATE_PUBKEY` à la compilation (docs/SIGNATURE.md). Avec elle, une mise à
/// jour non signée ou mal signée est refusée ; sans elle, rien n'est téléchargé, la page de la
/// version s'ouvre.
const PUBLIC_KEY: Option<&str> = option_env!("INKOI_UPDATE_PUBKEY");

/// Un téléchargement qui ne reçoit plus rien pendant ce temps est abandonné.
const STALLED: Duration = Duration::from_secs(60);

/// Service des mises à jour de l'état de l'application.
pub struct Updates {
    updater: Updater,
    client: HttpClient,
}

pub fn service() -> Result<Updates> {
    // HTTPS aussi après une redirection : GitHub sert les fichiers depuis un autre hôte.
    let client = ClientConfig::new(AppIdentity::new("Inkoi", env!("CARGO_PKG_VERSION")))
        .build_with(|builder| builder.https_only(true).read_timeout(STALLED))?;
    let config = UpdaterConfig::new("inkoi", REPOSITORY, env!("CARGO_PKG_VERSION")).public_key(PUBLIC_KEY);
    Ok(Updates {
        updater: Updater::new(config),
        client,
    })
}

/// Issue de l'installation, pour l'interface.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum InstallOutcome {
    /// L'installateur est lancé, Inkoi se ferme (puis redémarre).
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

/// Cherche une version plus récente ; `None` : Inkoi est à jour.
#[tauri::command]
pub async fn updates_check(state: State<'_, AppState>, prerelease: bool) -> CmdResult<Option<UpdateInfo>> {
    let updates = &state.updates;
    Ok(updates.updater.check(&updates.client, prerelease).await?)
}

/// Télécharge et vérifie la version trouvée par la dernière recherche ; avancement par
/// l'événement `inkoi://update-progress`.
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
                "inkoi://update-progress",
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

/// Lance l'installateur vérifié : Inkoi se ferme un instant après (le temps de répondre), ou
/// le fichier est ouvert par le système.
#[tauri::command]
pub fn updates_install(app: AppHandle, state: State<'_, AppState>) -> CmdResult<InstallOutcome> {
    match state.updates.updater.install()? {
        Installed::Restart => {
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(800));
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
