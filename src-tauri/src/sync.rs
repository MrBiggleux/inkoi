//! Synchronisation entre appareils : configuration, déverrouillage du coffre et passages.
//!
//! La clé du coffre (dérivée de la phrase secrète) est gardée dans le trousseau du système
//! (Gestionnaire d'identifiants Windows, Trousseau macOS, Secret Service sous Linux) si
//! l'utilisateur le souhaite ; sinon elle ne vit qu'en mémoire jusqu'à la fermeture. Elle passe
//! par le trousseau de la session (`secrets.rs`), sous `coffre-<coffre>` : sous macOS, dans le
//! même élément que les autres secrets (une seule demande d'accès) ; l'ancien service
//! (« Notylus ») est repris à sa lecture, et rien n'est effacé à l'aveugle (`GuardedStore`).

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use bestiaire_secrets::SecretStore;
use chrono::{DateTime, Utc};
use inkoi_core::SqliteStore;
use inkoi_sync::{read_header, ForeignFiles, SyncError, SyncOptions, SyncReport, Vault};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zeroize::Zeroizing;

use crate::error::{Error, Result as CmdResult};
use crate::{db, AppState};

const CONFIG_KEY: &str = "sync.config";
const LAST_SYNC_KEY: &str = "sync.lastSync";
/// Sous-dossier créé dans le dossier choisi (OneDrive, Google Drive…) pour ne rien y éparpiller.
const VAULT_DIR: &str = "Inkoi";
/// Dossier du coffre avant le renommage (#75) : toujours reconnu.
const LEGACY_VAULT_DIR: &str = "Notylus";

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

impl SyncHandle {
    /// Aucun passage en cours : le verrou des passages, tenu par qui ne doit pas tourner en même
    /// temps qu'eux (compactage de la base, `storage.rs`). Un passage demandé entre-temps attend.
    pub fn idle(&self) -> Option<tokio::sync::MutexGuard<'_, ()>> {
        self.running.try_lock().ok()
    }
}

struct Session {
    config: SyncConfig,
    vault: Option<Arc<Vault>>,
    /// Clé du trousseau, en attente de l'en-tête (dossier absent au démarrage : NAS éteint…).
    key: Option<Zeroizing<[u8; 32]>>,
    last_error: Option<Error>,
    last_report: Option<SyncReport>,
}

impl Session {
    /// Ouvre le coffre avec la clé mémorisée si ce n'est pas déjà fait.
    fn ensure_vault(&mut self) -> CmdResult<Arc<Vault>> {
        if self.vault.is_none() {
            let key = self.key.as_ref().ok_or(err!(SyncLocked))?;
            let header = read_header(Path::new(&self.config.folder))?.ok_or(err!(SyncFolderMissing))?;
            // Coffre d'un format plus récent (#102) : mettre Inkoi à jour, pas ressaisir la phrase.
            let vault = Vault::from_key(&header, key).map_err(|e| match e {
                SyncError::UnsupportedVault => err!(UnsupportedVault),
                _ => err!(SyncPassphraseChanged),
            })?;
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
    last_error: Option<Error>,
    last_report: Option<SyncReport>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderInfo {
    /// Jeton du dossier choisi, à renvoyer à `sync_connect` (l'interface ne fournit jamais de chemin).
    token: String,
    /// Dossier du coffre (le dossier choisi ou son sous-dossier « Inkoi »), pour l'affichage.
    vault_dir: String,
    /// Un coffre existe déjà : il faut sa phrase secrète.
    exists: bool,
    /// D'autres appareils y ont déjà publié des pages.
    has_pages: bool,
    /// Copies en conflit et autres fichiers étrangers au coffre (#171).
    foreign: ForeignFiles,
}

/// Ce que contient le dossier du coffre, sous le jeton déjà accordé.
fn describe(dir: PathBuf, token: String) -> CmdResult<FolderInfo> {
    Ok(FolderInfo {
        exists: read_header(&dir)?.is_some(),
        has_pages: inkoi_sync::has_pages(&dir),
        foreign: inkoi_sync::foreign_files(&dir),
        vault_dir: dir.to_string_lossy().into_owned(),
        token,
    })
}

/// Restaure la session au démarrage, clé du trousseau comprise.
pub fn restore(store: &SqliteStore, secrets: &dyn SecretStore) -> SyncHandle {
    let handle = SyncHandle::default();
    if let Some(config) = load_config(store) {
        let key = keychain::load(secrets, &config.vault);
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

/// Sur l'écrivain ; à n'appeler que hors du fil de l'interface (`spawn_blocking`, #95).
fn with_store<T>(state: &AppState, f: impl FnOnce(&SqliteStore) -> inkoi_core::Result<T>) -> CmdResult<T> {
    let store = db::writer(state)?;
    Ok(f(&store)?)
}

fn status(state: &AppState) -> CmdResult<SyncStatus> {
    // Sur un lecteur : l'état s'affiche même pendant qu'un passage écrit.
    let last_sync = state
        .db
        .read(|s| s.get_setting(LAST_SYNC_KEY))?
        .and_then(|v| serde_json::from_value(v).ok());
    let session = state.sync.session.lock()?;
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

/// Le dossier choisi s'il contient déjà un coffre, sinon son sous-dossier « Inkoi », ou
/// « Notylus » s'il y en a déjà un (coffre créé avant le renommage, #75 : les autres appareils,
/// encore sur une ancienne version, continuent d'y écrire).
fn vault_dir(chosen: &Path) -> PathBuf {
    let named = |name: &str| chosen.file_name().is_some_and(|n| n == name);
    if inkoi_sync::is_vault(chosen) || named(VAULT_DIR) || named(LEGACY_VAULT_DIR) {
        chosen.to_path_buf()
    } else if inkoi_sync::is_vault(&chosen.join(LEGACY_VAULT_DIR)) {
        chosen.join(LEGACY_VAULT_DIR)
    } else {
        chosen.join(VAULT_DIR)
    }
}

#[tauri::command]
pub async fn sync_status(app: AppHandle) -> CmdResult<SyncStatus> {
    db::blocking(app, status).await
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
    let Some(folder) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let dir = vault_dir(&folder.into_path().map_err(|e| err!(Io).detail(e))?);
    let token = state.sync_folders.grant(dir.clone());
    // Le dossier peut être long à parcourir (NAS, milliers de fichiers) : hors du fil principal.
    Ok(Some(
        tauri::async_runtime::spawn_blocking(move || describe(dir, token)).await??,
    ))
}

/// Relit le dossier déjà choisi (#171) : l'en-tête du coffre vient peut-être d'arriver, l'outil de
/// synchronisation (QSync, OneDrive…) n'avait pas fini de le copier.
#[tauri::command]
pub async fn sync_inspect_folder(state: State<'_, AppState>, token: String) -> CmdResult<FolderInfo> {
    let dir = state.sync_folders.get(&token).ok_or(err!(PathNotAllowed))?;
    tauri::async_runtime::spawn_blocking(move || describe(dir, token)).await?
}

/// Fichiers étrangers du coffre relié (#171) : copies en conflit laissées par l'outil de
/// synchronisation. Lecture seule ; rien n'est supprimé.
#[tauri::command]
pub async fn sync_check_folder(app: AppHandle) -> CmdResult<ForeignFiles> {
    let folder = {
        let state = app.state::<AppState>();
        let session = state.sync.session.lock()?;
        session.as_ref().ok_or(err!(SyncNotConfigured))?.config.folder.clone()
    };
    let root = PathBuf::from(folder);
    if !root.is_dir() {
        return Err(err!(SyncFolderMissing));
    }
    Ok(tauri::async_runtime::spawn_blocking(move || inkoi_sync::foreign_files(&root)).await?)
}

/// Créer un coffre ou en rejoindre un : dit explicitement par l'utilisateur (#171).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConnectMode {
    /// Premier appareil : le dossier ne doit pas encore contenir de coffre.
    Create,
    /// Appareil suivant : le coffre doit déjà être là. Sans en-tête (copie pas encore arrivée),
    /// refus plutôt qu'un second coffre au même endroit.
    Join,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectRequest {
    /// Jeton obtenu par `sync_choose_folder`.
    folder_token: String,
    passphrase: String,
    device_name: String,
    remember: bool,
    mode: ConnectMode,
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
        .ok_or(err!(PathNotAllowed))?;
    let folder = root.to_string_lossy().into_owned();
    let vault_root = root.clone();
    let passphrase = Zeroizing::new(request.passphrase);
    // Argon2 occupe le processeur une demi-seconde : hors du fil principal.
    let mode = request.mode;
    let vault = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Vault> {
        match (read_header(&vault_root)?, mode) {
            (Some(header), ConnectMode::Join) => Ok(Vault::unlock(&header, &passphrase)?),
            (Some(_), ConnectMode::Create) => Err(err!(VaultExists)),
            (None, ConnectMode::Join) => Err(err!(SyncVaultNotFound)),
            (None, ConnectMode::Create) => Ok(inkoi_sync::create_vault(&vault_root, &passphrase, false)?),
        }
    })
    .await??;
    // Reprendre le coffre (#171) : copie de la base d'abord, à côté des sauvegardes d'avant
    // migration ; les pages d'ici iront ensuite à la corbeille.
    let replace = request.replace_local && mode == ConnectMode::Join;
    if replace {
        let backups = app.path().app_data_dir()?.join("backups");
        db::blocking(app.clone(), move |state| {
            with_store(state, |store| store.backup(&backups, "before-sync")).map(|_| ())
        })
        .await?;
    }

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
            if replace {
                // Remplacées par celles du coffre : mises à la corbeille, restaurables.
                for page in store.list_pages()?.iter().filter(|p| p.parent_id.is_none()) {
                    store.trash_page(&page.id)?;
                }
                // Espaces : ceux du coffre l'emportent, ceux d'ici ne repartent pas vers lui.
                store.yield_spaces_to_vault()?;
            }
            // Nouveau départ : toutes les pages de cet appareil seront publiées.
            store.clear_sync_state()?;
            store.set_setting(CONFIG_KEY, &serde_json::to_value(&config)?)?;
            store.set_setting(LAST_SYNC_KEY, &serde_json::Value::Null)
        })
    })?;
    if request.remember {
        keychain::save(state.secrets.as_ref(), &config.vault, &vault.master_key());
    }
    *state.sync.session.lock()? = Some(Session {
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
        let session = state.sync.session.lock()?;
        session.as_ref().ok_or(err!(SyncNotConfigured))?.config.folder.clone()
    };
    let passphrase = Zeroizing::new(passphrase);
    let vault = tauri::async_runtime::spawn_blocking(move || -> Result<Vault, SyncError> {
        let header = read_header(Path::new(&folder))?.ok_or(SyncError::NotAVault)?;
        Vault::unlock(&header, &passphrase)
    })
    .await??;
    {
        let mut session = state.sync.session.lock()?;
        let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
        if remember {
            keychain::save(state.secrets.as_ref(), &session.config.vault, &vault.master_key());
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
            let mut session = state.sync.session.lock()?;
            let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
            session.ensure_vault().map(|vault| (vault, session.config.clone()))
        };
        let result = opened.and_then(|(vault, config)| {
            inkoi_sync::sync_db(
                &state.db,
                &SyncOptions {
                    root: Path::new(&config.folder),
                    vault: &vault,
                    device: &config.device_id,
                    device_name: &config.device_name,
                    attachments: Some(&attachments),
                },
            )
            .map_err(Error::from)
        });
        if let Some(session) = state.sync.session.lock()?.as_mut() {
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
    .await?;
    result
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncSettings {
    device_name: Option<String>,
    auto: Option<bool>,
}

#[tauri::command]
pub async fn sync_configure(app: AppHandle, settings: SyncSettings) -> CmdResult<SyncStatus> {
    db::blocking(app, move |state| configure(state, settings)).await
}

fn configure(state: &AppState, settings: SyncSettings) -> CmdResult<SyncStatus> {
    let config = {
        let mut session = state.sync.session.lock()?;
        let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
        if let Some(name) = settings.device_name {
            session.config.device_name = clean_name(&name);
        }
        if let Some(auto) = settings.auto {
            session.config.auto = auto;
        }
        session.config.clone()
    };
    with_store(state, |s| s.set_setting(CONFIG_KEY, &serde_json::to_value(&config)?))?;
    status(state)
}

/// Délie cet appareil : les pages restent ici, le dossier reste intact pour les autres appareils.
#[tauri::command]
pub async fn sync_disconnect(app: AppHandle) -> CmdResult<SyncStatus> {
    db::blocking(app, disconnect).await
}

fn disconnect(state: &AppState) -> CmdResult<SyncStatus> {
    if let Some(session) = state.sync.session.lock()?.take() {
        keychain::forget(state.secrets.as_ref(), &session.config.vault);
    }
    with_store(state, |s| {
        s.transaction(|s| {
            s.clear_sync_state()?;
            s.set_setting(CONFIG_KEY, &serde_json::Value::Null)?;
            s.set_setting(LAST_SYNC_KEY, &serde_json::Value::Null)
        })
    })?;
    status(state)
}

fn clean_name(name: &str) -> String {
    let name: String = name.trim().chars().take(60).collect();
    if name.is_empty() {
        default_device_name()
    } else {
        name
    }
}

/// Clé du coffre au trousseau de la session. Une erreur n'est pas bloquante : la phrase sera
/// redemandée. Rien de secret dans les messages (seulement l'identifiant du coffre et la cause).
mod keychain {
    use bestiaire_secrets::{SecretError, SecretStore};
    use zeroize::Zeroizing;

    /// Clé au trousseau, la même qu'avant le passage par le magasin de la session : un élément
    /// `coffre-<coffre>` (sous « Notylus » avant le renommage) est retrouvé.
    pub fn key_name(vault: &str) -> String {
        format!("coffre-{vault}")
    }

    fn report(what: &str, vault: &str, e: SecretError) {
        let SecretError::Unavailable(cause) = e;
        eprintln!("clé du coffre {vault} : {what} impossible ({cause})");
    }

    pub fn save(secrets: &dyn SecretStore, vault: &str, key: &[u8; 32]) {
        if let Err(e) = secrets.set(&key_name(vault), &Zeroizing::new(hex::encode(key))) {
            report("enregistrement", vault, e);
        }
    }

    pub fn load(secrets: &dyn SecretStore, vault: &str) -> Option<Zeroizing<[u8; 32]>> {
        let secret = match secrets.get(&key_name(vault)) {
            Ok(secret) => Zeroizing::new(secret?),
            Err(e) => {
                report("lecture", vault, e);
                return None;
            }
        };
        let bytes = Zeroizing::new(hex::decode(secret.as_str()).ok()?);
        let mut key = Zeroizing::new([0u8; 32]);
        if bytes.len() != key.len() {
            return None;
        }
        key.copy_from_slice(&bytes);
        Some(key)
    }

    pub fn forget(secrets: &dyn SecretStore, vault: &str) {
        if let Err(e) = secrets.delete(&key_name(vault)) {
            report("effacement", vault, e);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_folder_is_created_inside_the_chosen_one() {
        let dir = std::env::temp_dir().join(format!("notylus-test-{}", uuid::Uuid::new_v4().simple()));
        assert_eq!(vault_dir(&dir), dir.join("Inkoi"));
        assert_eq!(vault_dir(&dir.join("Inkoi")), dir.join("Inkoi"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(inkoi_sync::HEADER_FILE), "{}").unwrap();
        assert_eq!(vault_dir(&dir), dir);
        std::fs::remove_dir_all(&dir).unwrap();
        // En-tête sous le nom d'après le renommage : reconnu aussi.
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(inkoi_sync::RENAMED_HEADER_FILE), "{}").unwrap();
        assert_eq!(vault_dir(&dir), dir);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Coffre créé avant le renommage (#75) : le dossier « Notylus » est retrouvé, choisi
    /// directement ou par son dossier parent ; sans lui, le nouveau coffre va dans « Inkoi ».
    #[test]
    fn ancien_dossier_du_coffre_reconnu() {
        let dir = std::env::temp_dir().join(format!("inkoi-legacy-{}", uuid::Uuid::new_v4().simple()));
        let legacy = dir.join("Notylus");
        assert_eq!(vault_dir(&legacy), legacy);
        std::fs::create_dir_all(&legacy).unwrap();
        // Dossier « Notylus » sans coffre : ignoré.
        assert_eq!(vault_dir(&dir), dir.join("Inkoi"));
        std::fs::write(legacy.join(inkoi_sync::HEADER_FILE), "{}").unwrap();
        assert_eq!(vault_dir(&dir), legacy);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Clé du coffre au trousseau de la session : enregistrée, relue, oubliée ; celle d'avant le
    /// renommage (« Notylus ») est retrouvée et passe sous « Inkoi ».
    #[test]
    fn cle_du_coffre_au_trousseau_de_la_session() {
        use bestiaire_secrets::{MemoryStore, Result};

        /// Par référence : le test regarde ce que chaque service contient.
        struct Ref<'a>(&'a MemoryStore);
        impl SecretStore for Ref<'_> {
            fn get(&self, key: &str) -> Result<Option<String>> {
                self.0.get(key)
            }
            fn set(&self, key: &str, value: &str) -> Result<()> {
                self.0.set(key, value)
            }
            fn delete(&self, key: &str) -> Result<()> {
                self.0.delete(key)
            }
        }

        let (current, legacy) = (MemoryStore::default(), MemoryStore::default());
        let session = crate::secrets::session_store(Ref(&current), Ref(&legacy));
        let key = [7u8; 32];
        keychain::save(&session, "v1", &key);
        assert_eq!(current.keys(), ["coffre-v1"]);
        assert_eq!(*keychain::load(&session, "v1").unwrap(), key);
        keychain::forget(&session, "v1");
        assert!(current.keys().is_empty());
        assert!(keychain::load(&session, "v1").is_none());

        legacy.set("coffre-v2", &hex::encode([9u8; 32])).unwrap();
        assert_eq!(*keychain::load(&session, "v2").unwrap(), [9u8; 32]);
        assert_eq!(current.keys(), ["coffre-v2"]);
        assert!(legacy.keys().is_empty());

        // Valeur abîmée : la phrase sera redemandée, rien n'est effacé.
        current.set("coffre-v3", "pas-hexa").unwrap();
        assert!(keychain::load(&session, "v3").is_none());
        assert_eq!(current.keys(), ["coffre-v2", "coffre-v3"]);
    }

    #[test]
    fn device_names_are_trimmed() {
        assert_eq!(clean_name("  PC du bureau "), "PC du bureau");
        assert!(!clean_name("   ").is_empty());
        assert_eq!(clean_name(&"x".repeat(100)).len(), 60);
    }
}
