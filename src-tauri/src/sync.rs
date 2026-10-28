//! Synchronisation entre appareils : configuration, déverrouillage du coffre et passages.
//!
//! La clé du coffre (dérivée de la phrase secrète) est gardée dans le trousseau du système
//! (Gestionnaire d'identifiants Windows, Trousseau macOS, trousseau du noyau Linux) si
//! l'utilisateur le souhaite ; sinon elle ne vit qu'en mémoire jusqu'à la fermeture.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};
use notylus_core::SqliteStore;
use notylus_sync::{read_header, SyncError, SyncOptions, SyncReport, Vault};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zeroize::Zeroizing;

use crate::AppState;

type CmdResult<T> = Result<T, String>;

const CONFIG_KEY: &str = "sync.config";
const LAST_SYNC_KEY: &str = "sync.lastSync";
/// Sous-dossier créé dans le dossier choisi (OneDrive, Google Drive…) pour ne rien y éparpiller.
const VAULT_DIR: &str = "Notylus";
const KEYRING_SERVICE: &str = "Notylus";

/// Réglages de synchronisation de cet appareil (jamais synchronisés eux-mêmes).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncConfig {
    folder: String,
    device_id: String,
    device_name: String,
    vault: String,
    auto: bool,
}

#[derive(Default)]
pub struct SyncHandle {
    session: Mutex<Option<Session>>,
    /// Un seul passage à la fois.
    running: tokio::sync::Mutex<()>,
}

struct Session {
    config: SyncConfig,
    vault: Option<Arc<Vault>>,
    /// Clé du trousseau, en attente de l'en-tête (dossier absent au démarrage : NAS éteint…).
    key: Option<Zeroizing<[u8; 32]>>,
    last_error: Option<String>,
    last_report: Option<SyncReport>,
}

impl Session {
    /// Ouvre le coffre avec la clé mémorisée si ce n'est pas déjà fait.
    fn ensure_vault(&mut self) -> Result<Arc<Vault>, String> {
        if self.vault.is_none() {
            let key = self
                .key
                .as_ref()
                .ok_or("coffre verrouillé : saisissez la phrase secrète")?;
            let header = read_header(Path::new(&self.config.folder))
                .map_err(|e| e.to_string())?
                .ok_or("dossier de synchronisation introuvable (lecteur réseau déconnecté ?)")?;
            let vault = Vault::from_key(&header, key)
                .map_err(|_| "la phrase secrète du coffre a changé : déverrouillez-le à nouveau")?;
            self.vault = Some(Arc::new(vault));
        }
        Ok(self.vault.clone().expect("coffre ouvert"))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatus {
    configured: bool,
    unlocked: bool,
    folder: Option<String>,
    device_id: Option<String>,
    device_name: String,
    auto: bool,
    last_sync: Option<DateTime<Utc>>,
    last_error: Option<String>,
    last_report: Option<SyncReport>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    /// Jeton du dossier choisi, à renvoyer à `sync_connect` (l'interface ne fournit jamais de chemin).
    token: String,
    /// Dossier du coffre (le dossier choisi ou son sous-dossier « Notylus »), pour l'affichage.
    vault_dir: String,
    /// Un coffre existe déjà : il faut sa phrase secrète.
    exists: bool,
    /// D'autres appareils y ont déjà publié des pages.
    has_pages: bool,
}

/// Restaure la session au démarrage, clé du trousseau comprise.
pub fn restore(store: &SqliteStore) -> SyncHandle {
    let handle = SyncHandle::default();
    if let Some(config) = load_config(store) {
        let key = keychain::load(&config.vault);
        *handle.session.lock().expect("session") = Some(Session {
            config,
            vault: None,
            key,
            last_error: None,
            last_report: None,
        });
    }
    handle
}

fn load_config(store: &SqliteStore) -> Option<SyncConfig> {
    store
        .get_setting(CONFIG_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
}

fn with_store<T>(state: &AppState, f: impl FnOnce(&SqliteStore) -> notylus_core::Result<T>) -> CmdResult<T> {
    let store = state
        .store
        .lock()
        .map_err(|_| "base de données indisponible".to_string())?;
    f(&store).map_err(|e| e.to_string())
}

fn status(state: &AppState) -> CmdResult<SyncStatus> {
    let last_sync = with_store(state, |s| s.get_setting(LAST_SYNC_KEY))?.and_then(|v| serde_json::from_value(v).ok());
    let session = state.sync.session.lock().map_err(|e| e.to_string())?;
    Ok(match session.as_ref() {
        Some(s) => SyncStatus {
            configured: true,
            unlocked: s.vault.is_some() || s.key.is_some(),
            folder: Some(s.config.folder.clone()),
            device_id: Some(s.config.device_id.clone()),
            device_name: s.config.device_name.clone(),
            auto: s.config.auto,
            last_sync,
            last_error: s.last_error.clone(),
            last_report: s.last_report.clone(),
        },
        None => SyncStatus {
            configured: false,
            unlocked: false,
            folder: None,
            device_id: None,
            device_name: default_device_name(),
            auto: true,
            last_sync: None,
            last_error: None,
            last_report: None,
        },
    })
}

/// Nom de l'ordinateur, modifiable ensuite.
fn default_device_name() -> String {
    std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .map(|n| n.trim().to_owned())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "Cet appareil".into())
}

/// Le dossier choisi s'il contient déjà un coffre, sinon son sous-dossier « Notylus ».
fn vault_dir(chosen: &Path) -> PathBuf {
    let is_vault = |p: &Path| p.join(notylus_sync::HEADER_FILE).is_file();
    if is_vault(chosen) || chosen.file_name().is_some_and(|n| n == VAULT_DIR) {
        chosen.to_path_buf()
    } else {
        chosen.join(VAULT_DIR)
    }
}

#[tauri::command]
pub fn sync_status(state: State<'_, AppState>) -> CmdResult<SyncStatus> {
    status(&state)
}

/// Ouvre le choix du dossier de synchronisation côté cœur, puis décrit ce qu'il contient.
/// Le dossier du coffre reste derrière un jeton (`None` si l'utilisateur annule).
#[tauri::command]
pub async fn sync_choose_folder(window: WebviewWindow, state: State<'_, AppState>) -> CmdResult<Option<FolderInfo>> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Dossier de synchronisation")
        .pick_folder(move |folder| {
            let _ = sender.send(folder);
        });
    let Some(folder) = receiver
        .await
        .map_err(|_| "boîte de dialogue interrompue".to_string())?
    else {
        return Ok(None);
    };
    let dir = vault_dir(&folder.into_path().map_err(|e| e.to_string())?);
    Ok(Some(FolderInfo {
        exists: read_header(&dir).map_err(|e| e.to_string())?.is_some(),
        has_pages: notylus_sync::has_pages(&dir),
        vault_dir: dir.to_string_lossy().into_owned(),
        token: state.sync_folders.grant(dir),
    }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    /// Jeton obtenu par `sync_choose_folder`.
    folder_token: String,
    passphrase: String,
    device_name: String,
    remember: bool,
    /// Rejoindre un coffre existant en remplaçant les pages de cet appareil.
    replace_local: bool,
}

/// Crée le coffre (dossier sans coffre) ou le rejoint (phrase vérifiée), puis relie cet appareil.
#[tauri::command]
pub async fn sync_connect(app: AppHandle, request: ConnectRequest) -> CmdResult<SyncStatus> {
    // Le jeton reste valable jusqu'à une connexion réussie : une phrase secrète erronée se corrige
    // sans rechoisir le dossier.
    let root = app
        .state::<AppState>()
        .sync_folders
        .get(&request.folder_token)
        .ok_or("dossier non autorisé : choisissez-le dans la boîte de dialogue")?;
    let folder = root.to_string_lossy().into_owned();
    let vault_root = root.clone();
    let passphrase = Zeroizing::new(request.passphrase);
    // Argon2 occupe le processeur une demi-seconde : hors du fil principal.
    let vault = tauri::async_runtime::spawn_blocking(move || -> Result<Vault, SyncError> {
        match read_header(&vault_root)? {
            Some(header) => Vault::unlock(&header, &passphrase),
            None => notylus_sync::create_vault(&vault_root, &passphrase, false),
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;

    let state = app.state::<AppState>();
    state.sync_folders.take(&request.folder_token);
    let config = SyncConfig {
        folder,
        device_id: uuid::Uuid::new_v4().simple().to_string(),
        device_name: clean_name(&request.device_name),
        vault: vault.id().to_owned(),
        auto: true,
    };
    with_store(&state, |store| {
        store.transaction(|store| {
            if request.replace_local {
                for page in store.list_pages()?.iter().filter(|p| p.parent_id.is_none()) {
                    store.delete_page(&page.id)?;
                }
            }
            // Nouveau départ : toutes les pages de cet appareil seront publiées.
            store.clear_sync_state()?;
            store.set_setting(CONFIG_KEY, &serde_json::to_value(&config)?)?;
            store.set_setting(LAST_SYNC_KEY, &serde_json::Value::Null)
        })
    })?;
    if request.remember {
        keychain::save(&config.vault, &vault.master_key());
    }
    *state.sync.session.lock().map_err(|e| e.to_string())? = Some(Session {
        config,
        vault: Some(Arc::new(vault)),
        key: None,
        last_error: None,
        last_report: None,
    });
    status(&state)
}

/// Déverrouille le coffre après un redémarrage (clé non mémorisée).
#[tauri::command]
pub async fn sync_unlock(app: AppHandle, passphrase: String, remember: bool) -> CmdResult<SyncStatus> {
    let state = app.state::<AppState>();
    let folder = {
        let session = state.sync.session.lock().map_err(|e| e.to_string())?;
        session
            .as_ref()
            .ok_or("synchronisation non configurée")?
            .config
            .folder
            .clone()
    };
    let passphrase = Zeroizing::new(passphrase);
    let vault = tauri::async_runtime::spawn_blocking(move || -> Result<Vault, SyncError> {
        let header = read_header(Path::new(&folder))?.ok_or(SyncError::NotAVault)?;
        Vault::unlock(&header, &passphrase)
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    {
        let mut session = state.sync.session.lock().map_err(|e| e.to_string())?;
        let session = session.as_mut().ok_or("synchronisation non configurée")?;
        if remember {
            keychain::save(&session.config.vault, &vault.master_key());
        }
        session.vault = Some(Arc::new(vault));
        session.last_error = None;
    }
    status(&state)
}

/// Un passage complet : envoi des pages modifiées ici, réception des autres.
#[tauri::command]
pub async fn sync_now(app: AppHandle) -> CmdResult<SyncReport> {
    let state = app.state::<AppState>();
    let _running = state.sync.running.lock().await;
    let app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || -> CmdResult<SyncReport> {
        let state = app.state::<AppState>();
        let attachments = crate::commands::attachments_dir(&app)?;
        // Copie de la session : le verrou n'est pas gardé pendant le passage (l'interface lit l'état).
        let opened = {
            let mut session = state.sync.session.lock().map_err(|e| e.to_string())?;
            let session = session.as_mut().ok_or("synchronisation non configurée")?;
            session.ensure_vault().map(|vault| (vault, session.config.clone()))
        };
        let result = opened.and_then(|(vault, config)| {
            notylus_sync::sync(
                &state.store,
                &SyncOptions {
                    root: Path::new(&config.folder),
                    vault: &vault,
                    device: &config.device_id,
                    device_name: &config.device_name,
                    attachments: Some(&attachments),
                },
            )
            .map_err(|e| e.to_string())
        });
        if let Some(session) = state.sync.session.lock().map_err(|e| e.to_string())?.as_mut() {
            match &result {
                Ok(report) => {
                    session.last_error = None;
                    session.last_report = Some(report.clone());
                }
                Err(error) => session.last_error = Some(error.clone()),
            }
        }
        if result.is_ok() {
            with_store(&state, |s| s.set_setting(LAST_SYNC_KEY, &json!(Utc::now())))?;
        }
        result
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    device_name: Option<String>,
    auto: Option<bool>,
}

#[tauri::command]
pub fn sync_configure(state: State<'_, AppState>, settings: SyncSettings) -> CmdResult<SyncStatus> {
    let config = {
        let mut session = state.sync.session.lock().map_err(|e| e.to_string())?;
        let session = session.as_mut().ok_or("synchronisation non configurée")?;
        if let Some(name) = settings.device_name {
            session.config.device_name = clean_name(&name);
        }
        if let Some(auto) = settings.auto {
            session.config.auto = auto;
        }
        session.config.clone()
    };
    with_store(&state, |s| s.set_setting(CONFIG_KEY, &serde_json::to_value(&config)?))?;
    status(&state)
}

/// Délie cet appareil : les pages restent ici, le dossier reste intact pour les autres appareils.
#[tauri::command]
pub fn sync_disconnect(state: State<'_, AppState>) -> CmdResult<SyncStatus> {
    if let Some(session) = state.sync.session.lock().map_err(|e| e.to_string())?.take() {
        keychain::forget(&session.config.vault);
    }
    with_store(&state, |s| {
        s.transaction(|s| {
            s.clear_sync_state()?;
            s.set_setting(CONFIG_KEY, &serde_json::Value::Null)?;
            s.set_setting(LAST_SYNC_KEY, &serde_json::Value::Null)
        })
    })?;
    status(&state)
}

fn clean_name(name: &str) -> String {
    let name: String = name.trim().chars().take(60).collect();
    if name.is_empty() {
        default_device_name()
    } else {
        name
    }
}

/// Trousseau du système. Une erreur n'est pas bloquante : la phrase sera redemandée.
mod keychain {
    use zeroize::Zeroizing;

    fn entry(vault: &str) -> Option<keyring::Entry> {
        keyring::Entry::new(super::KEYRING_SERVICE, &format!("coffre-{vault}")).ok()
    }

    pub fn save(vault: &str, key: &[u8; 32]) {
        if let Some(entry) = entry(vault) {
            let _ = entry.set_password(&Zeroizing::new(hex::encode(key)));
        }
    }

    pub fn load(vault: &str) -> Option<Zeroizing<[u8; 32]>> {
        let secret = Zeroizing::new(entry(vault)?.get_password().ok()?);
        let bytes = Zeroizing::new(hex::decode(secret.as_str()).ok()?);
        let mut key = Zeroizing::new([0u8; 32]);
        if bytes.len() != key.len() {
            return None;
        }
        key.copy_from_slice(&bytes);
        Some(key)
    }

    pub fn forget(vault: &str) {
        if let Some(entry) = entry(vault) {
            let _ = entry.delete_credential();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_folder_is_created_inside_the_chosen_one() {
        let dir = std::env::temp_dir().join(format!("notylus-test-{}", uuid::Uuid::new_v4().simple()));
        assert_eq!(vault_dir(&dir), dir.join("Notylus"));
        assert_eq!(vault_dir(&dir.join("Notylus")), dir.join("Notylus"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(notylus_sync::HEADER_FILE), "{}").unwrap();
        assert_eq!(vault_dir(&dir), dir);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn device_names_are_trimmed() {
        assert_eq!(clean_name("  PC du bureau "), "PC du bureau");
        assert!(!clean_name("   ").is_empty());
        assert_eq!(clean_name(&"x".repeat(100)).len(), 60);
    }
}
