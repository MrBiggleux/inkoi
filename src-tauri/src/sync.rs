//! Synchronisation entre appareils : configuration, déverrouillage du coffre et passages.
//!
//! La clé du coffre (dérivée de la phrase secrète) est gardée dans le trousseau du système
//! (Gestionnaire d'identifiants Windows, Trousseau macOS, Secret Service sous Linux) si
//! l'utilisateur le souhaite ; sinon elle ne vit qu'en mémoire jusqu'à la fermeture. Elle passe
//! par le trousseau de la session (`secrets.rs`), sous `coffre-<coffre>` : sous macOS, dans le
//! même élément que les autres secrets (une seule demande d'accès) ; l'ancien service
//! (« Notylus ») est repris à sa lecture, et rien n'est effacé à l'aveugle (`GuardedStore`).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use bestiaire_secrets::SecretStore;
use chrono::{DateTime, Utc};
use inkoi_core::SqliteStore;
use inkoi_sync::relocate::{self, CopyHooks, CopyProgress, Destination};
use inkoi_sync::{read_header, ForeignFiles, SyncError, SyncOptions, SyncReport, Vault};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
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
    /// Dossier que le coffre occupait avant d'être déplacé ou que l'appareil ne change de dossier
    /// (M2.5), tant qu'il contient encore ce coffre : il n'est jamais retiré d'office, son retrait
    /// est proposé à part (`sync_old_folder`).
    #[serde(default)]
    previous_folder: Option<String>,
}

#[derive(Default)]
pub struct SyncHandle {
    session: Mutex<Option<Session>>,
    /// Un seul passage à la fois.
    running: tokio::sync::Mutex<()>,
    /// Copies du coffre en cours (M2.5), par identifiant d'opération : leur demande d'annulation.
    transfers: Mutex<HashMap<String, Arc<AtomicBool>>>,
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
    /// Ancien dossier du coffre, encore en place après un déplacement (M2.5).
    previous_folder: Option<String>,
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
            previous_folder: s.config.previous_folder.clone(),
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
            previous_folder: None,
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

/// Ce que contient la destination choisie pour déplacer ou copier le coffre (M2.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum DestinationState {
    /// Absente ou vide : le coffre peut y être copié.
    Free,
    /// Elle contient déjà ce coffre : l'appareil peut s'y relier sans copier.
    SameVault,
    OtherVault,
    /// Elle contient autre chose qu'un coffre.
    Occupied,
    /// C'est le dossier où l'appareil synchronise déjà.
    Current,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DestinationInfo {
    /// Jeton du dossier choisi, à renvoyer à `sync_relocate` (l'interface ne fournit jamais de chemin).
    token: String,
    /// Dossier que le coffre occuperait (le dossier choisi ou son sous-dossier « Inkoi »).
    vault_dir: String,
    state: DestinationState,
    /// Le dossier courant contient encore le coffre : sans lui, ni copie ni déplacement, seulement
    /// « changer de dossier ».
    source_available: bool,
}

fn describe_destination(config: &SyncConfig, dir: &Path, token: String) -> CmdResult<DestinationInfo> {
    let current = Path::new(&config.folder);
    let state = if relocate::same_folder(current, dir) {
        DestinationState::Current
    } else {
        match relocate::inspect_destination(dir, &config.vault)? {
            Destination::Free => DestinationState::Free,
            Destination::SameVault => DestinationState::SameVault,
            Destination::OtherVault => DestinationState::OtherVault,
            Destination::Occupied => DestinationState::Occupied,
        }
    };
    Ok(DestinationInfo {
        token,
        vault_dir: dir.to_string_lossy().into_owned(),
        state,
        source_available: holds_vault(current, &config.vault),
    })
}

/// Le dossier contient-il ce coffre (même identifiant) ?
fn holds_vault(dir: &Path, vault: &str) -> bool {
    matches!(read_header(dir), Ok(Some(header)) if header.vault == vault)
}

fn linked_config(state: &AppState) -> CmdResult<SyncConfig> {
    let session = state.sync.session.lock()?;
    Ok(session.as_ref().ok_or(err!(SyncNotConfigured))?.config.clone())
}

/// Ouvre le choix du dossier où déplacer ou copier le coffre, côté cœur comme
/// `sync_choose_folder`, puis dit ce qu'il contient. Le dossier reste derrière un jeton (`None`
/// si l'utilisateur annule).
#[tauri::command]
pub async fn sync_choose_destination(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> CmdResult<Option<DestinationInfo>> {
    let config = linked_config(&state)?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    window.dialog().file().set_parent(&window).pick_folder(move |folder| {
        let _ = sender.send(folder);
    });
    let Some(folder) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let dir = vault_dir(&folder.into_path().map_err(|e| err!(Io).detail(e))?);
    let token = state.sync_folders.grant(dir.clone());
    Ok(Some(
        tauri::async_runtime::spawn_blocking(move || describe_destination(&config, &dir, token)).await??,
    ))
}

/// Relit la destination déjà choisie : la copie faite par un autre appareil vient peut-être
/// d'arriver.
#[tauri::command]
pub async fn sync_inspect_destination(state: State<'_, AppState>, token: String) -> CmdResult<DestinationInfo> {
    let config = linked_config(&state)?;
    let dir = state.sync_folders.get(&token).ok_or(err!(PathNotAllowed))?;
    tauri::async_runtime::spawn_blocking(move || describe_destination(&config, &dir, token)).await?
}

/// Ce que l'on fait du dossier choisi (M2.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum RelocateMode {
    /// Copie contrôlée du coffre, puis l'appareil est relié au nouveau dossier.
    Move,
    /// Le dossier contient déjà ce coffre : l'appareil y est relié tel quel, sans copier.
    Relink,
    /// Copie contrôlée seulement : le dossier de synchronisation ne change pas.
    Copy,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RelocateRequest {
    /// Jeton obtenu par `sync_choose_destination`.
    folder_token: String,
    /// Identifiant de l'opération, pour son avancement et son annulation.
    op_id: String,
    mode: RelocateMode,
    /// Changer de dossier, coffre verrouillé : la phrase secrète, vérifiée sur l'en-tête de la
    /// destination. Jamais gardée.
    #[serde(default)]
    passphrase: Option<String>,
    /// Garder au trousseau la clé dérivée de cette phrase.
    #[serde(default)]
    remember: bool,
}

/// Ce qu'a fait `sync_relocate`.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Relocated {
    /// Fichiers et octets copiés et contrôlés (déplacer, copier).
    files: u64,
    bytes: u64,
    /// Fichiers de cet appareil repris de son ancien dossier (changer de dossier).
    carried: u64,
    /// L'ancien dossier n'était plus lisible : rien n'a pu y être comparé.
    source_missing: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelocateResult {
    #[serde(flatten)]
    done: Relocated,
    status: SyncStatus,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RelocateProgress<'a> {
    op_id: &'a str,
    #[serde(flatten)]
    progress: CopyProgress,
}

/// Intervalle entre deux annonces d'avancement : une copie lit des milliers de petits fichiers.
const PROGRESS_EVERY: Duration = Duration::from_millis(80);

/// Déplace le coffre, relie l'appareil à un dossier qui le contient déjà, ou en fait une copie
/// (M2.5). Hors du fil de l'interface ; avancement par l'événement
/// `inkoi://sync-relocate-progress`, annulation par `sync_relocate_cancel`. Refusé pendant un
/// passage de synchronisation ; un passage demandé entre-temps attend.
#[tauri::command]
pub async fn sync_relocate(app: AppHandle, request: RelocateRequest) -> CmdResult<RelocateResult> {
    let dest = app
        .state::<AppState>()
        .sync_folders
        .get(&request.folder_token)
        .ok_or(err!(PathNotAllowed))?;
    let RelocateRequest {
        folder_token,
        op_id,
        mode,
        passphrase,
        remember,
    } = request;
    let passphrase = passphrase.map(Zeroizing::new);
    db::blocking(app.clone(), move |state| {
        let cancel = Arc::new(AtomicBool::new(false));
        state.sync.transfers.lock()?.insert(op_id.clone(), cancel.clone());
        let last = Mutex::new(Instant::now() - PROGRESS_EVERY);
        let progress = |progress: CopyProgress| {
            let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
            let closing = progress.verifying || progress.files_done == progress.files_total;
            if closing || last.elapsed() >= PROGRESS_EVERY {
                *last = Instant::now();
                let _ = app.emit(
                    "inkoi://sync-relocate-progress",
                    RelocateProgress {
                        op_id: &op_id,
                        progress,
                    },
                );
            }
        };
        let hooks = CopyHooks {
            progress: &progress,
            cancelled: &|| cancel.load(Ordering::SeqCst),
            ..CopyHooks::default()
        };
        let done = relocate_vault(
            &state.sync,
            state.db.writer(),
            &dest,
            mode,
            passphrase.as_ref().map(|p| p.as_str()),
            &hooks,
        );
        state.sync.transfers.lock()?.remove(&op_id);
        let done = done?;
        // Le jeton reste valable après un échec (phrase erronée, place libérée) ; consommé ici.
        state.sync_folders.take(&folder_token);
        if remember && passphrase.is_some() {
            let kept = {
                let session = state.sync.session.lock()?;
                session
                    .as_ref()
                    .and_then(|s| Some((s.config.vault.clone(), s.vault.as_ref()?.master_key())))
            };
            if let Some((vault_id, key)) = kept {
                remember_key(state, &vault_id, &key)?;
            }
        }
        Ok(RelocateResult {
            done,
            status: status(state)?,
        })
    })
    .await
}

/// Interrompt une copie du coffre en cours : la copie partielle est retirée, rien d'autre ne change.
#[tauri::command]
pub fn sync_relocate_cancel(state: State<'_, AppState>, op_id: String) {
    if let Ok(transfers) = state.sync.transfers.lock() {
        if let Some(cancel) = transfers.get(&op_id) {
            cancel.store(true, Ordering::SeqCst);
        }
    }
}

/// Le travail de `sync_relocate`, sans Tauri.
///
/// Le verrou des passages est tenu du début à la fin (le même que le compactage de la base) :
/// aucun passage n'écrit dans l'ancien dossier pendant la copie, et le suivant part dans le
/// dossier que les réglages désignent alors. L'appareil garde son identifiant, sa clé et son état
/// de synchronisation : seul le dossier change, par une seule écriture des réglages, faite après
/// que la copie a été contrôlée et mise en place. Un arrêt avant cette écriture laisse l'appareil
/// relié à l'ancien dossier, intact ; après, au nouveau, complet.
fn relocate_vault(
    sync: &SyncHandle,
    writer: &Mutex<SqliteStore>,
    dest: &Path,
    mode: RelocateMode,
    passphrase: Option<&str>,
    hooks: &CopyHooks,
) -> CmdResult<Relocated> {
    let _no_sync = sync.idle().ok_or(err!(SyncBusy))?;
    // Copie de la session : son verrou n'est pas gardé pendant la copie (l'interface lit l'état).
    let (config, opened, key) = {
        let mut session = sync.session.lock()?;
        let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
        let opened = match mode {
            // Copier demande le coffre d'origine, ouvert avec la clé.
            RelocateMode::Move | RelocateMode::Copy => Some(session.ensure_vault()?),
            RelocateMode::Relink => session.vault.clone(),
        };
        (session.config.clone(), opened, session.key.clone())
    };
    let old = PathBuf::from(&config.folder);
    if relocate::same_folder(&old, dest) {
        return Err(err!(SyncSameFolder));
    }
    match mode {
        RelocateMode::Copy => {
            let vault = opened.ok_or(err!(SyncLocked))?;
            let report = relocate::copy_vault(&old, dest, &vault, hooks)?;
            Ok(Relocated {
                files: report.files,
                bytes: report.bytes,
                ..Relocated::default()
            })
        }
        RelocateMode::Move => {
            let vault = opened.ok_or(err!(SyncLocked))?;
            let report = relocate::copy_vault(&old, dest, &vault, hooks)?;
            switch_folder(&sync.session, writer, &config.vault, &old, dest, vault)?;
            Ok(Relocated {
                files: report.files,
                bytes: report.bytes,
                ..Relocated::default()
            })
        }
        RelocateMode::Relink => {
            // Le coffre de la destination, ouvert avec ce que l'appareil a : le coffre déjà
            // ouvert, la clé du trousseau, sinon la phrase secrète (Argon2 : hors de tout verrou).
            let header = read_header(dest)?.ok_or(err!(SyncVaultNotFound))?;
            if header.vault != config.vault {
                return Err(err!(VaultDifferent));
            }
            let vault = match (opened, key, passphrase) {
                (Some(vault), ..) => vault,
                (None, Some(key), _) => Arc::new(Vault::from_key(&header, &key).map_err(|e| match e {
                    SyncError::WrongPassphrase => err!(VaultDifferent),
                    e => Error::from(e),
                })?),
                (None, None, Some(passphrase)) => Arc::new(Vault::unlock(&header, passphrase)?),
                (None, None, None) => return Err(err!(SyncLocked)),
            };
            // Même identifiant ne suffit pas : le texte de contrôle est relu avec la clé.
            relocate::verify_vault(dest, &vault)?;
            let carried = relocate::carry_own_files(&old, dest, &vault, &config.device_id)?;
            switch_folder(&sync.session, writer, &config.vault, &old, dest, vault)?;
            Ok(Relocated {
                carried: carried.files,
                source_missing: carried.source_missing,
                ..Relocated::default()
            })
        }
    }
}

/// Relie l'appareil au dossier `dest` : les réglages d'abord, sous le verrou de la base et
/// seulement si l'appareil est toujours relié à ce coffre, puis la session. L'ancien dossier est
/// retenu s'il contient encore ce coffre : son retrait sera proposé à part.
fn switch_folder(
    slot: &Mutex<Option<Session>>,
    writer: &Mutex<SqliteStore>,
    vault_id: &str,
    old: &Path,
    dest: &Path,
    vault: Arc<Vault>,
) -> CmdResult<()> {
    let previous = holds_vault(old, vault_id).then(|| old.to_string_lossy().into_owned());
    let store = writer.lock().map_err(|_| err!(DatabaseUnavailable))?;
    let mut config = {
        let session = slot.lock()?;
        let session = session.as_ref().filter(|s| s.config.vault == vault_id);
        session.ok_or(err!(SyncNotConfigured))?.config.clone()
    };
    config.folder = dest.to_string_lossy().into_owned();
    config.previous_folder = previous;
    // La base d'abord : si l'écriture échoue, la session reste sur l'ancien dossier.
    save_config(&store, &config)?;
    if let Some(session) = slot.lock()?.as_mut().filter(|s| s.config.vault == vault_id) {
        // Réglages changés entre-temps (nom de l'appareil) : seuls les dossiers sont reportés.
        session.config.folder = config.folder;
        session.config.previous_folder = config.previous_folder;
        session.vault = Some(vault);
        session.last_error = None;
    }
    Ok(())
}

/// Ce que l'on fait de l'ancien dossier du coffre, resté en place après un déplacement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OldFolderAction {
    /// Le retirer, après confirmation dans l'interface.
    Remove,
    /// Le garder et ne plus le proposer.
    Forget,
}

/// Retire l'ancien dossier du coffre ou cesse de le proposer (M2.5). Rien n'est retiré si le
/// nouveau dossier ne contient pas tout ce que l'ancien contient.
#[tauri::command]
pub async fn sync_old_folder(app: AppHandle, action: OldFolderAction) -> CmdResult<SyncStatus> {
    db::blocking(app, move |state| {
        old_folder(&state.sync, state.db.writer(), action)?;
        status(state)
    })
    .await
}

fn old_folder(sync: &SyncHandle, writer: &Mutex<SqliteStore>, action: OldFolderAction) -> CmdResult<()> {
    if action == OldFolderAction::Remove {
        // Pas pendant un passage : le nouveau dossier est comparé à l'ancien.
        let _no_sync = sync.idle().ok_or(err!(SyncBusy))?;
        let (config, vault) = {
            let mut session = sync.session.lock()?;
            let session = session.as_mut().ok_or(err!(SyncNotConfigured))?;
            (session.config.clone(), session.ensure_vault()?)
        };
        if let Some(previous) = config.previous_folder.as_deref().map(Path::new) {
            // Déjà retiré à la main : il n'y a plus qu'à l'oublier.
            if inkoi_sync::is_vault(previous) {
                relocate::remove_vault(previous, Path::new(&config.folder), &vault)?;
            }
        }
    }
    update_config(&sync.session, writer, None, |config| config.previous_folder = None)?;
    Ok(())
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
        previous_folder: None,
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
    let vault = tauri::async_runtime::spawn_blocking(move || -> CmdResult<Vault> {
        // Coffre absent du dossier (déplacé depuis un autre appareil, lecteur déconnecté) : dit
        // comme pour un passage, l'interface propose alors de changer de dossier (M2.5).
        let header = read_header(Path::new(&folder))?.ok_or(err!(SyncFolderMissing))?;
        Ok(Vault::unlock(&header, &passphrase)?)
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
            // Coffre ouvert plus tôt, dont le dossier ne contient plus l'en-tête (déplacé depuis
            // un autre appareil, lecteur absent) : même erreur qu'au lancement, l'interface
            // propose alors de changer de dossier (M2.5).
            .map_err(|e| match e {
                SyncError::NotAVault if !inkoi_sync::is_vault(Path::new(&config.folder)) => err!(SyncFolderMissing),
                e => Error::from(e),
            })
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

    use crate::error::ErrorCode;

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
            previous_folder: None,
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

    /* Déplacer ou copier le coffre (M2.5) */

    use inkoi_core::{NewPage, PageKind, PagePatch};
    use inkoi_sync::relocate::CopyStep;
    use std::collections::BTreeMap;
    use std::panic::{catch_unwind, AssertUnwindSafe};

    const PASSPHRASE: &str = "cheval correct agrafe";
    const DEVICE: &str = "0123456789abcdef0123456789abcdef";

    /// Un appareil relié à un coffre réel (dossier temporaire), base en mémoire, deux pages
    /// déjà synchronisées.
    struct Linked {
        dir: tempfile::TempDir,
        old: PathBuf,
        sync: SyncHandle,
        writer: Mutex<SqliteStore>,
        vault_id: String,
        key: Zeroizing<[u8; 32]>,
    }

    impl Linked {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let old = dir.path().join("OneDrive").join("Inkoi");
            let vault = inkoi_sync::create_vault(&old, PASSPHRASE, true).unwrap();
            let (vault_id, key) = (vault.id().to_owned(), vault.master_key());
            let config = SyncConfig {
                folder: old.to_string_lossy().into_owned(),
                device_id: DEVICE.into(),
                ..config(&vault_id, Some(true))
            };
            let writer = Mutex::new(SqliteStore::open_in_memory().unwrap());
            save_config(&writer.lock().unwrap(), &config).unwrap();
            let sync = SyncHandle::default();
            *sync.session.lock().unwrap() = Some(Session {
                vault: Some(Arc::new(vault)),
                ..session(config)
            });
            let linked = Self {
                dir,
                old,
                sync,
                writer,
                vault_id,
                key,
            };
            for title in ["Courses", "Budget"] {
                linked.write(title, "contenu");
            }
            assert_eq!(linked.pass().sent, 2);
            assert_eq!(linked.pass().sent, 0);
            linked
        }

        fn write(&self, title: &str, text: &str) {
            let store = self.writer.lock().unwrap();
            let page = store
                .create_page(NewPage {
                    parent_id: None,
                    title: title.into(),
                    icon: None,
                    kind: PageKind::Spreadsheet,
                })
                .unwrap();
            let content = Some(serde_json::json!({ "v": text }));
            store
                .update_page(
                    &page.id,
                    PagePatch {
                        content,
                        ..Default::default()
                    },
                )
                .unwrap();
        }

        /// Un passage, comme `sync_now` : dans le dossier et sous l'identité que dit la session.
        fn pass(&self) -> SyncReport {
            let _running = self.sync.idle().expect("aucun passage en cours");
            let (vault, config) = {
                let mut session = self.sync.session.lock().unwrap();
                let session = session.as_mut().unwrap();
                (session.ensure_vault().unwrap(), session.config.clone())
            };
            inkoi_sync::sync(
                &self.writer,
                &SyncOptions {
                    root: Path::new(&config.folder),
                    vault: &vault,
                    device: &config.device_id,
                    device_name: &config.device_name,
                    attachments: None,
                },
            )
            .unwrap()
        }

        fn config(&self) -> SyncConfig {
            self.sync.session.lock().unwrap().as_ref().unwrap().config.clone()
        }

        fn folder(&self) -> PathBuf {
            PathBuf::from(self.config().folder)
        }

        fn relocate(&self, dest: &Path, mode: RelocateMode) -> CmdResult<Relocated> {
            relocate_vault(&self.sync, &self.writer, dest, mode, None, &CopyHooks::default())
        }

        /// Relance de l'application : la session est relue de la base, la clé du trousseau
        /// (simulé). Renvoie le dossier auquel l'appareil est relié, coffre ouvert et vérifié.
        fn relaunch(&self) -> PathBuf {
            let (current, legacy) = (Keyring::default(), Keyring::default());
            let secrets = crate::secrets::session_store(&current, &legacy);
            assert!(keychain::save(&secrets, &self.vault_id, &self.key));
            let handle = restore(&self.writer.lock().unwrap(), &secrets);
            let mut session = handle.session.lock().unwrap();
            let session = session.as_mut().expect("appareil délié");
            assert_eq!(session.config.device_id, DEVICE);
            assert_eq!(session.config.vault, self.vault_id);
            session.ensure_vault().expect("coffre incomplet ou illisible");
            PathBuf::from(&session.config.folder)
        }
    }

    /// Fichiers d'un dossier : chemin relatif, contenu.
    fn tree(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
        fn visit(dir: &Path, base: &Path, found: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let relative = base.join(entry.file_name());
                if entry.file_type().unwrap().is_dir() {
                    visit(&entry.path(), &relative, found);
                } else {
                    found.insert(relative, std::fs::read(entry.path()).unwrap());
                }
            }
        }
        let mut found = BTreeMap::new();
        visit(root, Path::new(""), &mut found);
        found
    }

    fn code<T: std::fmt::Debug>(result: CmdResult<T>) -> crate::error::ErrorCode {
        result.expect_err("refus attendu").code
    }

    /// Déplacer : même coffre, même identifiant d'appareil, même clé, même état. Le passage
    /// suivant ne republie rien, et l'ancien dossier reste en place, tel quel.
    #[test]
    fn deplacer_garde_l_appareil_et_ne_republie_rien() {
        let linked = Linked::new();
        let before = linked.config();
        let original = tree(&linked.old);
        let state = linked.writer.lock().unwrap().sync_rows().unwrap().len();
        assert_eq!(state, 2);
        let dest = linked.dir.path().join("NAS").join("Inkoi");

        let done = linked.relocate(&dest, RelocateMode::Move).unwrap();
        assert_eq!(done.files as usize, original.len());
        let after = linked.config();
        assert_eq!(PathBuf::from(&after.folder), dest);
        assert_eq!(after.previous_folder.as_deref(), Some(before.folder.as_str()));
        assert_eq!(
            (&after.device_id, &after.vault, &after.device_name, after.key_kept),
            (&before.device_id, &before.vault, &before.device_name, before.key_kept)
        );
        // Les réglages enregistrés disent la même chose que la session.
        let saved = load_config(&linked.writer.lock().unwrap()).unwrap();
        assert_eq!(
            (saved.folder, saved.previous_folder),
            (after.folder, after.previous_folder)
        );
        assert_eq!(linked.writer.lock().unwrap().sync_rows().unwrap().len(), state);

        let copied = tree(&dest);
        assert_eq!(copied, original);
        let report = linked.pass();
        assert_eq!((report.sent, report.docs_sent, report.received), (0, 0, 0));
        assert_eq!(tree(&dest), copied, "le passage a republié");
        assert_eq!(report.devices.len(), 1, "appareil en double");
        assert_eq!(report.devices[0].id, DEVICE);
        // L'ancien dossier n'est jamais retiré d'office.
        assert_eq!(tree(&linked.old), original);

        // La suite s'écrit dans le nouveau dossier seulement.
        linked.write("Voyage", "billets");
        assert_eq!(linked.pass().sent, 1);
        assert_eq!(tree(&linked.old), original);
        assert_eq!(linked.relaunch(), dest);
    }

    /// Critère d'acceptation : arrêt brutal à chaque étape. Au relancement, l'appareil est relié
    /// à l'ancien dossier ou au nouveau, jamais à un coffre incomplet, et rien n'est perdu.
    #[test]
    fn arret_brutal_l_appareil_reste_relie_a_un_coffre_complet() {
        for stop in [
            CopyStep::Started,
            CopyStep::File(1),
            CopyStep::Copied,
            CopyStep::Verified,
            CopyStep::Placed,
        ] {
            let linked = Linked::new();
            let original = tree(&linked.old);
            let dest = linked.dir.path().join("NAS").join("Inkoi");
            let hooks = CopyHooks {
                step: &|step| {
                    if step == stop {
                        panic!("arrêt brutal simulé");
                    }
                    Ok(())
                },
                ..CopyHooks::default()
            };
            let stopped = catch_unwind(AssertUnwindSafe(|| {
                relocate_vault(&linked.sync, &linked.writer, &dest, RelocateMode::Move, None, &hooks)
            }));
            assert!(stopped.is_err(), "{stop:?}");

            // Relancement : toujours relié à l'ancien dossier, intact.
            assert_eq!(linked.relaunch(), linked.old, "{stop:?}");
            assert_eq!(tree(&linked.old), original, "{stop:?}");
            assert!(linked.sync.idle().is_some(), "verrou des passages resté pris");
            assert_eq!(linked.pass().sent, 0, "{stop:?}");
            // La destination n'est un coffre que complète.
            assert!(!inkoi_sync::is_vault(&dest) || tree(&dest) == original, "{stop:?}");

            // On recommence : la copie se refait, ou le coffre déjà en place est adopté tel quel.
            let mode = if stop == CopyStep::Placed {
                assert_eq!(code(linked.relocate(&dest, RelocateMode::Move)), ErrorCode::VaultExists);
                RelocateMode::Relink
            } else {
                RelocateMode::Move
            };
            linked.relocate(&dest, mode).unwrap();
            assert_eq!(linked.relaunch(), dest, "{stop:?}");
            assert_eq!(tree(&dest), original, "{stop:?}");
            assert_eq!(linked.pass().sent, 0, "{stop:?}");
            assert_eq!(linked.writer.lock().unwrap().list_pages().unwrap().len(), 2);
        }
    }

    /// Les réglages ne s'enregistrent pas (base indisponible) : l'appareil reste relié à l'ancien
    /// dossier, en mémoire comme au relancement.
    #[test]
    fn la_bascule_qui_echoue_laisse_l_ancien_dossier() {
        let linked = Linked::new();
        let dest = linked.dir.path().join("NAS").join("Inkoi");
        let vault = linked
            .sync
            .session
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .vault
            .clone()
            .unwrap();
        inkoi_sync::relocate::copy_vault(&linked.old, &dest, &vault, &CopyHooks::default()).unwrap();
        // Coffre d'un autre identifiant dans la session : la bascule est refusée, rien n'est écrit.
        let refused = switch_folder(&linked.sync.session, &linked.writer, "autre", &linked.old, &dest, vault);
        assert_eq!(code(refused), ErrorCode::SyncNotConfigured);
        assert_eq!(linked.folder(), linked.old);
        assert_eq!(linked.relaunch(), linked.old);
    }

    /// Refusé pendant un passage (même verrou que le compactage) ; et pendant la copie, c'est le
    /// passage qui attend.
    #[test]
    fn refuse_pendant_un_passage() {
        let linked = Linked::new();
        let dest = linked.dir.path().join("NAS").join("Inkoi");
        let running = linked.sync.idle().expect("aucun passage en cours");
        for mode in [RelocateMode::Move, RelocateMode::Copy, RelocateMode::Relink] {
            assert_eq!(code(linked.relocate(&dest, mode)), ErrorCode::SyncBusy);
        }
        assert_eq!(
            code(old_folder(&linked.sync, &linked.writer, OldFolderAction::Remove)),
            ErrorCode::SyncBusy
        );
        assert!(!linked.dir.path().join("NAS").exists(), "rien ne doit être écrit");
        assert_eq!(linked.folder(), linked.old);
        drop(running);

        let held = Mutex::new(Vec::new());
        let hooks = CopyHooks {
            step: &|_| {
                held.lock().unwrap().push(linked.sync.idle().is_none());
                Ok(())
            },
            ..CopyHooks::default()
        };
        relocate_vault(&linked.sync, &linked.writer, &dest, RelocateMode::Move, None, &hooks).unwrap();
        let held = held.into_inner().unwrap();
        assert!(held.len() > 4 && held.iter().all(|held| *held), "{held:?}");
        assert!(linked.sync.idle().is_some());
    }

    /// Changer de dossier sans copier : la destination contient déjà ce coffre. Un autre coffre,
    /// ou pas de coffre : refus, et rien ne change.
    #[test]
    fn changer_de_dossier_sans_copier() {
        let linked = Linked::new();
        let before = linked.config();
        let other = linked.dir.path().join("Autre").join("Inkoi");
        inkoi_sync::create_vault(&other, "une autre phrase", true).unwrap();
        let empty = linked.dir.path().join("Vide");
        for (dest, expected) in [
            (&other, ErrorCode::VaultDifferent),
            (&empty, ErrorCode::SyncVaultNotFound),
            (&linked.old, ErrorCode::SyncSameFolder),
        ] {
            assert_eq!(code(linked.relocate(dest, RelocateMode::Relink)), expected);
            assert_eq!(linked.folder(), linked.old);
            assert_eq!(linked.relaunch(), linked.old);
        }
        // Déplacer ou copier sur un autre coffre : refusé aussi, il n'est pas touché.
        let untouched = tree(&other);
        for mode in [RelocateMode::Move, RelocateMode::Copy] {
            assert_eq!(code(linked.relocate(&other, mode)), ErrorCode::VaultExists);
        }
        assert_eq!(tree(&other), untouched);

        // Copié à la main (ou déplacé par l'outil de synchronisation) : relié tel quel.
        let moved = linked.dir.path().join("Dropbox").join("Inkoi");
        std::fs::create_dir_all(moved.parent().unwrap()).unwrap();
        for (path, data) in tree(&linked.old) {
            std::fs::create_dir_all(moved.join(&path).parent().unwrap()).unwrap();
            std::fs::write(moved.join(&path), data).unwrap();
        }
        let copied = tree(&moved);
        let done = linked.relocate(&moved, RelocateMode::Relink).unwrap();
        assert_eq!((done.files, done.carried, done.source_missing), (0, 0, false));
        let after = linked.config();
        assert_eq!(PathBuf::from(&after.folder), moved);
        assert_eq!((&after.device_id, &after.vault), (&before.device_id, &before.vault));
        assert_eq!(linked.pass().sent, 0, "rien à republier");
        assert_eq!(tree(&moved), copied);
        assert_eq!(linked.relaunch(), moved);
    }

    /// Le coffre a été déplacé depuis un autre appareil : l'ancien dossier a disparu, le coffre
    /// est verrouillé ici. La clé du trousseau, sinon la phrase secrète, ouvre la destination.
    #[test]
    fn changer_de_dossier_quand_l_ancien_a_disparu() {
        let linked = Linked::new();
        let moved = linked.dir.path().join("NAS").join("Inkoi");
        std::fs::create_dir_all(moved.parent().unwrap()).unwrap();
        std::fs::rename(&linked.old, &moved).unwrap();
        let relink = |passphrase: Option<&str>| {
            relocate_vault(
                &linked.sync,
                &linked.writer,
                &moved,
                RelocateMode::Relink,
                passphrase,
                &CopyHooks::default(),
            )
        };
        let lock = |key: Option<Zeroizing<[u8; 32]>>| {
            let mut session = linked.sync.session.lock().unwrap();
            let session = session.as_mut().unwrap();
            session.config.folder = linked.old.to_string_lossy().into_owned();
            session.vault = None;
            session.key = key;
        };

        // Ni coffre ouvert, ni clé, ni phrase : rien ne bouge.
        lock(None);
        assert_eq!(code(relink(None)), ErrorCode::SyncLocked);
        assert_eq!(code(relink(Some("mauvaise phrase"))), ErrorCode::WrongPassphrase);
        assert_eq!(linked.folder(), linked.old);
        // Un autre coffre : refusé pour ce qu'il est, sans même essayer la phrase dessus.
        let other = linked.dir.path().join("Autre").join("Inkoi");
        inkoi_sync::create_vault(&other, "une autre phrase", true).unwrap();
        let wrong_vault = relocate_vault(
            &linked.sync,
            &linked.writer,
            &other,
            RelocateMode::Relink,
            Some("une autre phrase"),
            &CopyHooks::default(),
        );
        assert_eq!(code(wrong_vault), ErrorCode::VaultDifferent);
        assert_eq!(linked.folder(), linked.old);
        // Déplacer ou copier demande le coffre d'origine.
        assert_eq!(code(linked.relocate(&moved, RelocateMode::Copy)), ErrorCode::SyncLocked);

        let done = relink(Some(PASSPHRASE)).unwrap();
        assert!(done.source_missing);
        assert_eq!(linked.folder(), moved);
        // L'ancien dossier n'existe plus : rien à proposer au retrait.
        assert_eq!(linked.config().previous_folder, None);
        assert!(linked.sync.session.lock().unwrap().as_ref().unwrap().vault.is_some());
        assert_eq!(linked.pass().sent, 0);

        // Avec la clé du trousseau, sans phrase. Une clé d'un autre coffre est refusée.
        lock(Some(Zeroizing::new([9u8; 32])));
        assert_eq!(code(relink(None)), ErrorCode::VaultDifferent);
        lock(Some(linked.key.clone()));
        relink(None).unwrap();
        assert_eq!(linked.folder(), moved);
        assert_eq!(linked.pass().sent, 0);
    }

    /// Copier le coffre : une copie contrôlée, et le dossier de synchronisation ne change pas.
    #[test]
    fn copier_ne_change_pas_le_dossier() {
        let linked = Linked::new();
        let before = linked.config();
        let usb = linked.dir.path().join("Clé USB").join("Inkoi");
        let done = linked.relocate(&usb, RelocateMode::Copy).unwrap();
        assert_eq!(tree(&usb), tree(&linked.old));
        assert_eq!(done.files as usize, tree(&usb).len());
        let after = linked.config();
        assert_eq!((&after.folder, &after.previous_folder), (&before.folder, &None));
        assert_eq!(linked.relaunch(), linked.old);
        assert_eq!(linked.pass().sent, 0);
        // La copie s'ouvre avec la phrase secrète seule.
        let header = read_header(&usb).unwrap().unwrap();
        assert_eq!(Vault::unlock(&header, PASSPHRASE).unwrap().id(), linked.vault_id);
    }

    /// L'ancien dossier : gardé, ou retiré à la demande seulement si le nouveau le couvre.
    #[test]
    fn l_ancien_dossier_se_garde_ou_se_retire_a_la_demande() {
        let linked = Linked::new();
        let dest = linked.dir.path().join("NAS").join("Inkoi");
        linked.relocate(&dest, RelocateMode::Move).unwrap();
        assert!(linked.config().previous_folder.is_some());

        // Un autre appareil y a encore écrit : il n'est pas retiré, et reste proposé.
        let late = linked.old.join("devices").join("f".repeat(32)).join("pages");
        std::fs::create_dir_all(&late).unwrap();
        std::fs::write(late.join(format!("{}.enc", "a".repeat(32))), b"x").unwrap();
        let before = tree(&linked.old);
        let refused = old_folder(&linked.sync, &linked.writer, OldFolderAction::Remove).unwrap_err();
        assert_eq!(refused.code, ErrorCode::SyncFolderAhead);
        assert_eq!(refused.subject.as_deref(), Some("1"));
        assert_eq!(tree(&linked.old), before);
        assert!(linked.config().previous_folder.is_some());

        // Garder : il n'est plus proposé, et reste en place.
        old_folder(&linked.sync, &linked.writer, OldFolderAction::Forget).unwrap();
        assert_eq!(linked.config().previous_folder, None);
        assert_eq!(
            load_config(&linked.writer.lock().unwrap()).unwrap().previous_folder,
            None
        );
        assert_eq!(tree(&linked.old), before);

        // Retour à l'ancien dossier sans copier, puis retrait de l'autre, couvert.
        std::fs::remove_dir_all(linked.old.join("devices").join("f".repeat(32))).unwrap();
        linked.relocate(&linked.old.clone(), RelocateMode::Relink).unwrap();
        assert_eq!(linked.config().previous_folder.map(PathBuf::from), Some(dest.clone()));
        old_folder(&linked.sync, &linked.writer, OldFolderAction::Remove).unwrap();
        assert!(!dest.exists());
        assert_eq!(linked.config().previous_folder, None);
        assert_eq!(linked.relaunch(), linked.old);
        assert_eq!(linked.pass().sent, 0);
    }

    /// Ce que l'interface apprend de la destination, sans jamais fournir de chemin.
    #[test]
    fn la_destination_est_decrite() {
        let linked = Linked::new();
        let config = linked.config();
        let state = |dir: &Path| describe_destination(&config, dir, "jeton".into()).unwrap().state;
        assert_eq!(state(&linked.old), DestinationState::Current);
        assert_eq!(state(&linked.dir.path().join("Absent")), DestinationState::Free);
        assert_eq!(state(linked.dir.path()), DestinationState::Occupied);
        let other = linked.dir.path().join("Autre");
        inkoi_sync::create_vault(&other, "une autre phrase", true).unwrap();
        assert_eq!(state(&other), DestinationState::OtherVault);
        let usb = linked.dir.path().join("USB").join("Inkoi");
        linked.relocate(&usb, RelocateMode::Copy).unwrap();
        let info = describe_destination(&config, &usb, "jeton".into()).unwrap();
        assert_eq!((info.state, info.source_available), (DestinationState::SameVault, true));
        // Le dossier choisi est celui de la copie, pas son parent : le coffre y est retrouvé.
        assert_eq!(vault_dir(usb.parent().unwrap()), usb);
        std::fs::remove_dir_all(&linked.old).unwrap();
        assert!(
            !describe_destination(&config, &usb, "jeton".into())
                .unwrap()
                .source_available
        );
    }
}
