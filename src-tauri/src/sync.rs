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
use crate::secrets::GuardedStore;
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
    /// La clé du coffre est-elle gardée au trousseau ? `Some(false)` : jamais gardée, ou absente
    /// au dernier lancement ; `None` : inconnu (réglages d'avant ce champ, trousseau illisible
    /// depuis). « Déconnecter » s'en sert : sans clé gardée, un trousseau absent ou en panne ne
    /// l'empêche pas (Linux sans Secret Service, où `keyring` ne distingue pas « pas de trousseau »
    /// de « trousseau qui refuse »).
    #[serde(default)]
    key_kept: Option<bool>,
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
    if let Some(mut config) = load_config(store) {
        let (key, kept) = keychain::load(secrets, &config.vault);
        // Ce que le trousseau vient de dire de la clé, retenu pour « Déconnecter ».
        if kept.is_some() && kept != config.key_kept {
            config.key_kept = kept;
            if let Err(e) = save_config(store, &config) {
                eprintln!("synchronisation : état de la clé du coffre non enregistré ({e})");
            }
        }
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

fn save_config(store: &SqliteStore, config: &SyncConfig) -> inkoi_core::Result<()> {
    store.set_setting(CONFIG_KEY, &serde_json::to_value(config)?)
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

    // Une clé de ce coffre peut déjà être au trousseau (appareil relié avant, ou sous « Notylus ») :
    // « Déconnecter » devra l'oublier même sans « se souvenir ».
    let vault_id = vault.id().to_owned();
    let key_kept = {
        let vault_id = vault_id.clone();
        db::blocking(app.clone(), move |state| {
            Ok(keychain::kept_at_connection(state.secrets.as_ref(), &vault_id))
        })
        .await?
    };
    let state = app.state::<AppState>();
    state.sync_folders.take(&request.folder_token);
    let config = SyncConfig {
        folder,
        device_id: uuid::Uuid::new_v4().simple().to_string(),
        device_name: clean_name(&request.device_name),
        vault: vault_id.clone(),
        auto: true,
        key_kept,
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
    let key = Zeroizing::new(vault.master_key());
    *state.sync.session.lock()? = Some(Session {
        config,
        vault: Some(Arc::new(vault)),
        key: None,
        last_error: None,
        last_report: None,
    });
    if request.remember {
        // Hors du fil asynchrone ; `key_kept` noté sous le verrou de la base (`finish_remember`).
        db::blocking(app.clone(), move |state| remember_key(state, &vault_id, &key)).await?;
    }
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
    let key = Zeroizing::new(vault.master_key());
    let vault_id = {
        let mut session = state.sync.session.lock()?;
        let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
        session.vault = Some(Arc::new(vault));
        session.last_error = None;
        session.config.vault.clone()
    };
    if remember {
        // Hors du verrou de la session et du fil asynchrone : macOS peut poser une question.
        db::blocking(app.clone(), move |state| remember_key(state, &vault_id, &key)).await?;
    }
    status(&state)
}

/// Garde la clé du coffre au trousseau (« se souvenir »).
fn remember_key(state: &AppState, vault_id: &str, key: &[u8; 32]) -> CmdResult<()> {
    remember(
        &state.sync.session,
        state.secrets.as_ref(),
        state.db.writer(),
        vault_id,
        key,
    )
}

/// Écrit la clé, hors de tout verrou (macOS peut poser une question), puis
/// [`finish_remember`].
fn remember<S: SecretStore>(
    slot: &Mutex<Option<Session>>,
    secrets: &GuardedStore<S>,
    writer: &Mutex<SqliteStore>,
    vault_id: &str,
    key: &[u8; 32],
) -> CmdResult<()> {
    if !keychain::save(secrets, vault_id, key) {
        return Ok(());
    }
    finish_remember(slot, secrets, writer, vault_id)
}

/// Note que la clé est gardée, sous le verrou de la base et seulement si l'appareil est toujours
/// relié à ce coffre ([`update_config`]). Un « Déconnecter » passé pendant l'écriture de la clé a
/// effacé les réglages : ils ne reviennent pas, et la clé écrite après lui est oubliée de nouveau
/// (hors de tout verrou), comme gardée (`Some(true)` : un refus remonte).
fn finish_remember<S: SecretStore>(
    slot: &Mutex<Option<Session>>,
    secrets: &GuardedStore<S>,
    writer: &Mutex<SqliteStore>,
    vault_id: &str,
) -> CmdResult<()> {
    let linked = update_config(slot, writer, Some(vault_id), |config| config.key_kept = Some(true))?;
    if !linked {
        keychain::forget(secrets, vault_id, Some(true))?;
    }
    Ok(())
}

/// Modifie les réglages de la session et les enregistre **sous le verrou de la base**, en
/// revérifiant sous ce même verrou que l'appareil est toujours relié (à ce coffre, si `vault` est
/// donné). [`unlink`] retire la session avant d'effacer les réglages sous ce verrou : des réglages
/// écrits ici ne reviennent donc jamais après un « Déconnecter ». `false` (rien d'écrit) si
/// l'appareil n'est plus relié. Ordre des verrous : la base, puis la session ; aucun appel au
/// trousseau sous l'un ou l'autre.
fn update_config(
    slot: &Mutex<Option<Session>>,
    writer: &Mutex<SqliteStore>,
    vault: Option<&str>,
    change: impl FnOnce(&mut SyncConfig),
) -> CmdResult<bool> {
    let store = writer.lock().map_err(|_| err!(DatabaseUnavailable))?;
    let config = {
        let mut session = slot.lock()?;
        let Some(session) = session.as_mut().filter(|s| vault.is_none_or(|v| s.config.vault == v)) else {
            return Ok(false);
        };
        change(&mut session.config);
        session.config.clone()
    };
    save_config(&store, &config)?;
    Ok(true)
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
    // Sous le verrou de la base, appareil toujours relié : un « Déconnecter » passé entre-temps
    // ne voit pas ses réglages revenir.
    let linked = update_config(&state.sync.session, state.db.writer(), None, |config| {
        if let Some(name) = settings.device_name {
            config.device_name = clean_name(&name);
        }
        if let Some(auto) = settings.auto {
            config.auto = auto;
        }
    })?;
    if !linked {
        return Err(err!(SyncNotConfigured));
    }
    status(state)
}

/// Délie cet appareil : les pages restent ici, le dossier reste intact pour les autres appareils.
#[tauri::command]
pub async fn sync_disconnect(app: AppHandle) -> CmdResult<SyncStatus> {
    db::blocking(app, disconnect).await
}

fn disconnect(state: &AppState) -> CmdResult<SyncStatus> {
    unlink(&state.sync.session, state.secrets.as_ref(), state.db.writer())?;
    status(state)
}

/// Délie l'appareil, dans cet ordre :
/// 1. la session est retirée, sous son verrou : un « Déverrouiller » qui arrive ensuite ne la
///    trouve plus et ne peut plus réenregistrer la clé (`remember_key` revérifie aussi) ;
/// 2. la clé du coffre est oubliée, hors de tout verrou (ni la session ni la base : macOS peut
///    poser une question, et les écritures des pages ne l'attendent pas). Si le trousseau refuse,
///    la session est remise et l'erreur remonte : rien n'a changé, la clé maîtresse ne reste pas
///    au trousseau d'un appareil dit délié ;
/// 3. la base oublie les réglages, sous son verrou ([`update_config`] ne peut plus les réécrire :
///    la session n'est plus là).
fn unlink<S: SecretStore>(
    slot: &Mutex<Option<Session>>,
    secrets: &GuardedStore<S>,
    writer: &Mutex<SqliteStore>,
) -> CmdResult<()> {
    let session = slot.lock()?.take();
    if let Some(session) = session {
        if let Err(e) = keychain::forget(secrets, &session.config.vault, session.config.key_kept) {
            let mut slot = slot.lock()?;
            if slot.is_none() {
                *slot = Some(session);
            }
            return Err(e.into());
        }
    }
    let store = writer.lock().map_err(|_| err!(DatabaseUnavailable))?;
    store.transaction(|s| {
        s.clear_sync_state()?;
        s.set_setting(CONFIG_KEY, &serde_json::Value::Null)?;
        s.set_setting(LAST_SYNC_KEY, &serde_json::Value::Null)
    })?;
    Ok(())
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

    use crate::secrets::GuardedStore;

    /// Clé au trousseau, la même qu'avant le passage par le magasin de la session : un élément
    /// `coffre-<coffre>` (sous « Notylus » avant le renommage) est retrouvé.
    pub fn key_name(vault: &str) -> String {
        format!("coffre-{vault}")
    }

    fn report(what: &str, vault: &str, e: SecretError) {
        let SecretError::Unavailable(cause) = e;
        eprintln!("clé du coffre {vault} : {what} impossible ({cause})");
    }

    /// `true` si la clé est au trousseau.
    pub fn save(secrets: &dyn SecretStore, vault: &str, key: &[u8; 32]) -> bool {
        match secrets.set(&key_name(vault), &Zeroizing::new(hex::encode(key))) {
            Ok(()) => true,
            Err(e) => {
                report("enregistrement", vault, e);
                false
            }
        }
    }

    /// La clé, si elle se lit ; et ce que le trousseau dit de sa présence (`None` : illisible).
    pub fn load(secrets: &dyn SecretStore, vault: &str) -> (Option<Zeroizing<[u8; 32]>>, Option<bool>) {
        match secrets.get(&key_name(vault)) {
            Ok(None) => (None, Some(false)),
            Ok(Some(secret)) => (decode(&Zeroizing::new(secret)), Some(true)),
            Err(e) => {
                report("lecture", vault, e);
                (None, None)
            }
        }
    }

    /// À la connexion : une clé de ce coffre est-elle déjà au trousseau ? Lue par le trousseau de
    /// la session (une clé sous « Notylus » est reprise sous « Inkoi »). Illisible : tenue pour
    /// absente (`Some(false)`), sans quoi un poste sans trousseau (Linux sans Secret Service) ne
    /// pourrait plus se délier ; une clé qui serait quand même là est vue au lancement suivant
    /// (`restore` met `key_kept` à jour).
    pub fn kept_at_connection(secrets: &dyn SecretStore, vault: &str) -> Option<bool> {
        match secrets.get(&key_name(vault)) {
            Ok(found) => Some(found.map(Zeroizing::new).is_some()),
            Err(e) => {
                report("lecture", vault, e);
                Some(false)
            }
        }
    }

    fn decode(secret: &str) -> Option<Zeroizing<[u8; 32]>> {
        let bytes = Zeroizing::new(hex::decode(secret).ok()?);
        let mut key = Zeroizing::new([0u8; 32]);
        if bytes.len() != key.len() {
            return None;
        }
        key.copy_from_slice(&bytes);
        Some(key)
    }

    /// Oubli demandé par l'utilisateur (« Déconnecter ») : hors de la garde de la session, qui
    /// protège des effacements à l'aveugle, pas de ceux que l'on demande. Si l'effacement échoue,
    /// l'erreur remonte, sauf s'il n'y a rien à oublier : la clé n'a jamais été gardée (`kept`
    /// vaut `Some(false)`, quel que soit l'état du trousseau : Linux sans Secret Service), ou le
    /// trousseau confirme qu'elle n'y est pas. `keyring` ne distingue pas « pas de trousseau » de
    /// « trousseau qui refuse » (les deux sont des `PlatformFailure` selon le système) : seul
    /// `kept` permet de laisser passer le premier sans laisser passer le second.
    pub fn forget<S: SecretStore>(
        secrets: &GuardedStore<S>,
        vault: &str,
        kept: Option<bool>,
    ) -> Result<(), SecretError> {
        let name = key_name(vault);
        match secrets.delete_requested(&name) {
            Ok(()) => Ok(()),
            Err(_) if kept == Some(false) => Ok(()),
            Err(e) => match secrets.get(&name) {
                Ok(None) => Ok(()),
                _ => Err(e),
            },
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

    use std::sync::atomic::{AtomicBool, Ordering};

    use bestiaire_secrets::{MemoryStore, SecretError};

    /// Trousseau simulé d'un service : un jeton de connecteur illisible (« Refuser »), et des
    /// pannes à la demande : effacement refusé, effacement rendu `Ok` sans avoir lieu (comme
    /// `keyring` sous macOS), trousseau absent (tout échoue : Linux sans Secret Service). Un
    /// espion note si la session était encore là au moment d'un effacement.
    #[derive(Default)]
    struct Keyring {
        inner: MemoryStore,
        refuse_delete: AtomicBool,
        silent_delete: AtomicBool,
        absent: AtomicBool,
        slot: Option<Arc<Mutex<Option<Session>>>>,
        session_during_delete: Mutex<Vec<bool>>,
        /// Espion : la base était-elle libre au moment d'un effacement ?
        writer: Option<Arc<Mutex<SqliteStore>>>,
        writer_free_during_delete: Mutex<Vec<bool>>,
    }

    fn refused() -> SecretError {
        SecretError::Unavailable("accès refusé".into())
    }

    impl SecretStore for &Keyring {
        fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
            if self.absent.load(Ordering::SeqCst) || key.starts_with("connector:") {
                return Err(refused());
            }
            self.inner.get(key)
        }
        fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
            if self.absent.load(Ordering::SeqCst) {
                return Err(refused());
            }
            self.inner.set(key, value)
        }
        fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
            if let Some(slot) = &self.slot {
                self.session_during_delete
                    .lock()
                    .unwrap()
                    .push(slot.lock().unwrap().is_some());
            }
            if let Some(writer) = &self.writer {
                self.writer_free_during_delete
                    .lock()
                    .unwrap()
                    .push(writer.try_lock().is_ok());
            }
            if self.absent.load(Ordering::SeqCst) || self.refuse_delete.load(Ordering::SeqCst) {
                return Err(refused());
            }
            if !self.silent_delete.load(Ordering::SeqCst) {
                self.inner.delete(key)?;
            }
            Ok(())
        }
    }

    const KEY: [u8; 32] = [7u8; 32];

    /// Clé du coffre au trousseau de la session : enregistrée, relue, oubliée ; celle d'avant le
    /// renommage (« Notylus ») est retrouvée et passe sous « Inkoi ».
    #[test]
    fn cle_du_coffre_au_trousseau_de_la_session() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let session = crate::secrets::session_store(&current, &legacy);
        assert!(keychain::save(&session, "v1", &KEY));
        assert_eq!(current.inner.keys(), ["coffre-v1"]);
        let (key, kept) = keychain::load(&session, "v1");
        assert_eq!((*key.unwrap(), kept), (KEY, Some(true)));
        keychain::forget(&session, "v1", Some(true)).unwrap();
        assert!(current.inner.keys().is_empty());
        let (key, kept) = keychain::load(&session, "v1");
        assert_eq!((key.is_none(), kept), (true, Some(false)));

        legacy.inner.set("coffre-v2", &hex::encode([9u8; 32])).unwrap();
        assert_eq!(*keychain::load(&session, "v2").0.unwrap(), [9u8; 32]);
        assert_eq!(current.inner.keys(), ["coffre-v2"]);
        assert!(legacy.inner.keys().is_empty());

        // Valeur abîmée : la phrase sera redemandée, rien n'est effacé, la clé est « gardée ».
        current.inner.set("coffre-v3", "pas-hexa").unwrap();
        assert_eq!(keychain::load(&session, "v3").1, Some(true));
        assert_eq!(current.inner.keys(), ["coffre-v2", "coffre-v3"]);
    }

    /// « Déconnecter » après une lecture refusée dans la session (un jeton de connecteur) : la clé
    /// du coffre est quand même oubliée, la garde ne protège que des effacements à l'aveugle. Un
    /// trousseau qui refuse l'effacement fait échouer l'oubli, sauf s'il confirme que la clé n'y
    /// est pas.
    #[test]
    fn deconnecter_oublie_la_cle_meme_apres_une_lecture_refusee() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let session = crate::secrets::session_store(&current, &legacy);
        assert!(session.get("connector:jira:sites/a/auth/token").is_err());
        keychain::save(&session, "v1", &KEY);
        // La garde refuse un effacement ordinaire…
        assert!(session.delete("coffre-v1").is_err());
        // … pas l'oubli demandé.
        keychain::forget(&session, "v1", Some(true)).unwrap();
        assert!(current.inner.keys().is_empty());

        keychain::save(&session, "v2", &KEY);
        current.refuse_delete.store(true, Ordering::SeqCst);
        assert!(keychain::forget(&session, "v2", Some(true)).is_err());
        assert!(keychain::forget(&session, "v2", None).is_err());
        assert_eq!(current.inner.keys(), ["coffre-v2"]);
        // Rien à oublier : l'échec de l'effacement ne bloque pas.
        keychain::forget(&session, "jamais-garde", None).unwrap();
    }

    /// La clé encore sous « Notylus », dont l'effacement est refusé, ou rendu `Ok` sans avoir eu
    /// lieu : l'oubli échoue (la clé serait relue au lancement suivant).
    #[test]
    fn deconnecter_echoue_si_la_cle_reste_sous_notylus() {
        for silent in [false, true] {
            let (current, legacy) = (Keyring::default(), Keyring::default());
            legacy.inner.set("coffre-v1", &hex::encode(KEY)).unwrap();
            if silent {
                legacy.silent_delete.store(true, Ordering::SeqCst);
            } else {
                legacy.refuse_delete.store(true, Ordering::SeqCst);
            }
            let session = crate::secrets::session_store(&current, &legacy);
            assert!(keychain::load(&session, "v1").0.is_some());
            assert!(
                keychain::forget(&session, "v1", Some(true)).is_err(),
                "silencieux : {silent}"
            );
            assert_eq!(legacy.inner.keys(), ["coffre-v1"]);
            // La clé reprise sous « Inkoi » n'a pas été effacée non plus : rien n'a changé.
            assert_eq!(current.inner.keys(), ["coffre-v1"]);
        }
    }

    /// Sans trousseau du tout (tout échoue) : délier l'appareil marche si la clé n'a jamais été
    /// gardée (`Some(false)`) ; si elle l'a été, ou si on ne le sait pas (réglages d'avant), on ne
    /// peut pas savoir qu'elle a disparu : l'oubli échoue.
    #[test]
    fn sans_trousseau_on_delie_si_la_cle_n_a_jamais_ete_gardee() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        current.absent.store(true, Ordering::SeqCst);
        legacy.absent.store(true, Ordering::SeqCst);
        let session = crate::secrets::session_store(&current, &legacy);
        assert!(!keychain::save(&session, "v1", &KEY));
        assert_eq!(keychain::load(&session, "v1").1, None);
        keychain::forget(&session, "v1", Some(false)).unwrap();
        assert!(keychain::forget(&session, "v1", None).is_err());
        assert!(keychain::forget(&session, "v1", Some(true)).is_err());
    }

    fn config(vault: &str, key_kept: Option<bool>) -> SyncConfig {
        SyncConfig {
            folder: "/coffre".into(),
            device_id: "appareil".into(),
            device_name: "Mac".into(),
            vault: vault.into(),
            auto: true,
            key_kept,
        }
    }

    fn session(config: SyncConfig) -> Session {
        Session {
            config,
            vault: None,
            key: None,
            last_error: None,
            last_report: None,
        }
    }

    /// Délier : la session d'abord retirée (un « Déverrouiller » ne la trouve plus pendant
    /// l'oubli), la clé oubliée, puis la base ; un refus du trousseau remet la session et ne
    /// change rien d'autre.
    #[test]
    fn delier_dans_l_ordre_et_rien_ne_change_sur_un_refus() {
        let slot = Arc::new(Mutex::new(Some(session(config("v1", Some(true))))));
        let writer = Arc::new(Mutex::new(SqliteStore::open_in_memory().unwrap()));
        let current = Keyring {
            slot: Some(slot.clone()),
            writer: Some(writer.clone()),
            ..Keyring::default()
        };
        let legacy = Keyring::default();
        let secrets = crate::secrets::session_store(&current, &legacy);
        keychain::save(&secrets, "v1", &KEY);
        save_config(&writer.lock().unwrap(), &config("v1", Some(true))).unwrap();

        current.refuse_delete.store(true, Ordering::SeqCst);
        assert!(unlink(&slot, &secrets, &writer).is_err());
        assert_eq!(*current.session_during_delete.lock().unwrap(), [false]);
        assert_eq!(*current.writer_free_during_delete.lock().unwrap(), [true], "base tenue");
        assert!(slot.lock().unwrap().is_some(), "session perdue");
        assert!(load_config(&writer.lock().unwrap()).is_some());
        assert_eq!(current.inner.keys(), ["coffre-v1"]);

        current.refuse_delete.store(false, Ordering::SeqCst);
        unlink(&slot, &secrets, &writer).unwrap();
        assert_eq!(*current.session_during_delete.lock().unwrap(), [false, false]);
        assert_eq!(*current.writer_free_during_delete.lock().unwrap(), [true, true]);
        assert!(slot.lock().unwrap().is_none());
        assert!(load_config(&writer.lock().unwrap()).is_none());
        assert!(current.inner.keys().is_empty());
    }

    /// « Se souvenir » après un « Déconnecter » : la clé écrite après l'oubli est oubliée de
    /// nouveau, elle ne reste pas au trousseau d'un appareil délié. Appareil toujours relié :
    /// elle reste, et les réglages le retiennent, en base et en mémoire.
    #[test]
    fn se_souvenir_apres_deconnecter_n_y_laisse_pas_la_cle() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let secrets = crate::secrets::session_store(&current, &legacy);
        let writer = Mutex::new(SqliteStore::open_in_memory().unwrap());
        let slot = Mutex::new(None);
        remember(&slot, &secrets, &writer, "v1", &KEY).unwrap();
        assert!(current.inner.keys().is_empty(), "clé restée après « Déconnecter »");
        assert!(load_config(&writer.lock().unwrap()).is_none());

        let slot = Mutex::new(Some(session(config("v1", Some(false)))));
        remember(&slot, &secrets, &writer, "v1", &KEY).unwrap();
        assert_eq!(current.inner.keys(), ["coffre-v1"]);
        assert_eq!(slot.lock().unwrap().as_ref().unwrap().config.key_kept, Some(true));
        assert_eq!(load_config(&writer.lock().unwrap()).unwrap().key_kept, Some(true));
    }

    /// « Déconnecter » pendant « se souvenir » (clé écrite, réglages pas encore notés) : les
    /// réglages ne reviennent pas, l'appareil reste délié au relancement, la clé est oubliée.
    /// Même chose pour « Réglages » (`sync_configure`).
    #[test]
    fn deconnecter_pendant_se_souvenir_les_reglages_ne_reviennent_pas() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let secrets = crate::secrets::session_store(&current, &legacy);
        let slot = Mutex::new(Some(session(config("v1", Some(false)))));
        let writer = Mutex::new(SqliteStore::open_in_memory().unwrap());
        save_config(&writer.lock().unwrap(), &config("v1", Some(false))).unwrap();

        assert!(keychain::save(&secrets, "v1", &KEY));
        unlink(&slot, &secrets, &writer).unwrap();
        finish_remember(&slot, &secrets, &writer, "v1").unwrap();
        assert!(load_config(&writer.lock().unwrap()).is_none(), "réglages revenus");
        assert!(slot.lock().unwrap().is_none());
        assert!(current.inner.keys().is_empty());
        let relaunched = restore(&writer.lock().unwrap(), &secrets);
        assert!(relaunched.session.lock().unwrap().is_none(), "appareil redit relié");

        let renamed = update_config(&slot, &writer, None, |config| config.device_name = "Autre".into());
        assert!(!renamed.unwrap());
        assert!(load_config(&writer.lock().unwrap()).is_none());
    }

    /// Clé écrite après un « Déconnecter », que le trousseau refuse ensuite d'effacer : le second
    /// oubli échoue en le disant (la clé passe pour gardée), il n'est pas avalé.
    #[test]
    fn se_souvenir_apres_deconnecter_un_refus_remonte() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let secrets = crate::secrets::session_store(&current, &legacy);
        let slot = Mutex::new(None);
        let writer = Mutex::new(SqliteStore::open_in_memory().unwrap());
        assert!(keychain::save(&secrets, "v1", &KEY));
        current.refuse_delete.store(true, Ordering::SeqCst);
        assert!(finish_remember(&slot, &secrets, &writer, "v1").is_err());
        assert_eq!(current.inner.keys(), ["coffre-v1"]);
    }

    /// À la connexion, une clé de ce coffre déjà au trousseau (sous « Notylus », par exemple) est
    /// vue : « Déconnecter » l'oubliera même sans « se souvenir ». Sans trousseau du tout, la clé
    /// est tenue pour absente : l'appareil pourra se délier.
    #[test]
    fn la_connexion_voit_une_cle_deja_la() {
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let secrets = crate::secrets::session_store(&current, &legacy);
        assert_eq!(keychain::kept_at_connection(&secrets, "v1"), Some(false));
        // Session suivante (rien n'écrit plus sous « Notylus » pendant une session).
        legacy.inner.set("coffre-v1", &hex::encode(KEY)).unwrap();
        let secrets = crate::secrets::session_store(&current, &legacy);
        assert_eq!(keychain::kept_at_connection(&secrets, "v1"), Some(true));
        keychain::forget(&secrets, "v1", Some(true)).unwrap();
        assert!(current.inner.keys().is_empty() && legacy.inner.keys().is_empty());

        let (current, legacy) = (Keyring::default(), Keyring::default());
        current.absent.store(true, Ordering::SeqCst);
        legacy.absent.store(true, Ordering::SeqCst);
        let secrets = crate::secrets::session_store(&current, &legacy);
        let kept = keychain::kept_at_connection(&secrets, "v1");
        assert_eq!(kept, Some(false));
        keychain::forget(&secrets, "v1", kept).unwrap();
    }

    /// Au lancement, ce que le trousseau dit de la clé est retenu dans les réglages (`key_kept`) ;
    /// un trousseau illisible ne change rien.
    #[test]
    fn le_lancement_retient_si_la_cle_est_gardee() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (current, legacy) = (Keyring::default(), Keyring::default());
        let secrets = crate::secrets::session_store(&current, &legacy);
        save_config(&store, &config("v1", None)).unwrap();
        restore(&store, &secrets);
        assert_eq!(load_config(&store).unwrap().key_kept, Some(false));
        keychain::save(&secrets, "v1", &KEY);
        restore(&store, &secrets);
        assert_eq!(load_config(&store).unwrap().key_kept, Some(true));
        current.absent.store(true, Ordering::SeqCst);
        legacy.absent.store(true, Ordering::SeqCst);
        let secrets = crate::secrets::session_store(&current, &legacy);
        restore(&store, &secrets);
        assert_eq!(load_config(&store).unwrap().key_kept, Some(true));
        // Réglages d'avant ce champ : lus comme « inconnu ».
        store
            .set_setting(
                CONFIG_KEY,
                &serde_json::json!({ "folder": "/c", "deviceId": "a", "deviceName": "M", "vault": "v1", "auto": true }),
            )
            .unwrap();
        assert_eq!(load_config(&store).unwrap().key_kept, None);
    }

    #[test]
    fn device_names_are_trimmed() {
        assert_eq!(clean_name("  PC du bureau "), "PC du bureau");
        assert!(!clean_name("   ").is_empty());
        assert_eq!(clean_name(&"x".repeat(100)).len(), 60);
    }
}
