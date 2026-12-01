//! Secrets d'Inkoi au trousseau du système (crate `bestiaire-secrets`) : clé d'API de
//! chaque fournisseur d'IA et jetons des connecteurs. La base ne garde que la configuration
//! sans eux ; l'interface ne reçoit que des booléens (`hasKey`, `hasToken`).
//!
//! - **IA** : une clé par fournisseur (`ai:<fournisseur>`), retrouvée quand on y revient ; lue
//!   et écrite par le service `Ai` du kit (`bestiaire-ai`), sur ce même trousseau.
//! - **Connecteurs** : tout champ secret (`token`, `apiKey`, `password`, `secret`) de leur
//!   configuration, rangé sous `connector:<id>:<chemin>` ; dans une liste, le chemin prend
//!   l'identifiant de l'élément (`sites/acme-0/auth/token`), pas sa position. Règles communes
//!   à la suite : `bestiaire_connectors::credentials` (kit du Bestiaire) ; ici, la base.
//! - **Migration** des versions précédentes, qui gardaient ces secrets en clair dans
//!   `settings` : copie au trousseau d'abord, puis réécriture de la base en transaction, puis
//!   purge du fichier. Si le trousseau est indisponible, rien n'est effacé : l'application
//!   continue de lire les anciennes valeurs et réessaie au lancement suivant.
//! - **Google Agenda à plusieurs comptes** (C9.3) : les réglages d'une version à un seul compte
//!   prennent la nouvelle forme, puis le jeton passe de `…:account/token` à la clé du compte
//!   (`…:accounts/account-1/token`), la nouvelle écrite avant que l'ancienne soit effacée
//!   ([`connector_config`]).
//! - **Aucun effacement à l'aveugle** : un secret que la session n'a pas pu lire n'est jamais
//!   effacé. Un connecteur ne relit ses secrets qu'au lancement (`connector_config`) ; si le
//!   trousseau ne répond pas à ce moment-là, il démarre sans eux, et un champ secret vide veut
//!   dire « à effacer » à l'enregistrement (`save_connector_config`). Le trousseau de la session
//!   (`session_store`) passe donc par `GuardedStore` : dès qu'une lecture a échoué, plus aucun
//!   secret présent n'est effacé jusqu'à la fermeture, et l'enregistrement est refusé
//!   (`KeyringUnavailable`) au lieu de détruire. Il faut relancer l'application, trousseau
//!   accessible, pour relire les secrets.
//! - **macOS : un seul élément** pour tous les secrets (`bundle`) : le trousseau de macOS demande
//!   l'autorisation élément par élément, une question par secret au lancement d'une version qu'il
//!   ne reconnaît pas. Les éléments d'avant (un par secret) sont repris à leur lecture. Windows et
//!   Linux gardent un élément par secret : ils ne posent pas de question, et le gestionnaire
//!   d'identification de Windows limite un secret à 2 560 octets.
//! - **Clé du coffre de synchronisation** (`coffre-<coffre>`, `sync.rs`) : dans ce même magasin.

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod bundle;

use std::collections::HashSet;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

use bestiaire_ai::{Ai, Provider};
use bestiaire_secrets::{KeyringStore, SecretError, SecretStore};
use inkoi_connectors::credentials::{fill_secrets, secret_entries, secret_key, strip_secrets};
use inkoi_connectors::google_calendar;
use inkoi_core::SqliteStore;
use serde::Serialize;
use serde_json::{Map, Value};
use zeroize::Zeroizing;

use crate::error::Result;
use crate::settings_access::AI_PROVIDER_KEY;

/// Service du trousseau, commun à la synchronisation (`sync.rs`).
pub const SERVICE: &str = "Inkoi";
/// Service des versions d'avant le renommage (#75, ADR 0015) : encore lu, jamais écrit.
pub const LEGACY_SERVICE: &str = "Notylus";

/// Trousseau après le renommage (#75) : les secrets enregistrés sous l'ancien nom (`Notylus`)
/// sont encore trouvés, puis recopiés sous le nouveau (`Inkoi`) et effacés de l'ancien à leur
/// première lecture. On ne peut pas lister le trousseau : chaque secret passe donc au nouveau
/// service quand il est lu, sans rien perdre s'il ne l'est jamais. Un ancien service qui ne
/// répond pas est une lecture en échec, jamais un secret absent.
///
/// **Un effacement de l'ancien service est toujours relu** : `keyring` rend `Ok` sous macOS même
/// quand `SecKeychainItemDelete` échoue. L'ancien magasin doit donc lire le trousseau à chaque
/// appel (`NativeStore`, pas le `KeyringStore` du kit, dont le cache répondrait « absent »). Un
/// effacement voulu qui laisse l'ancienne valeur échoue en le disant, sans rien changer : sinon,
/// le secret reviendrait par la reprise. Une opération à la fois (`lock`) : une reprise en cours ne
/// croise pas un effacement, qui la rendrait vivante après lui.
pub struct RenamedStore<C, L> {
    current: C,
    legacy: L,
    lock: Mutex<()>,
    /// Clés que l'ancien service n'a pas (cherchées, ou effacées et relues) : pas de nouvelle
    /// requête.
    gone: Mutex<HashSet<String>>,
    /// Clés dont l'ancienne valeur est restée après un effacement : pas de nouvel essai dans la
    /// session (chacun pourrait poser une question de macOS à chaque enregistrement).
    stuck: Mutex<HashSet<String>>,
}

/// Début du détail d'une erreur « ancien élément qui ne s'efface pas » ; la suite est le service
/// et le compte (`Notylus : connector:…`), rendus à l'interface pour qu'on le supprime à la main
/// (`ErrorCode::KeyringStaleItem`, `error.rs`).
pub const STALE_ITEM: &str = "ancien élément qui ne s'efface pas : ";

/// Erreur d'un ancien élément resté au trousseau après son effacement.
pub fn stale_item(service: &str, key: &str) -> SecretError {
    SecretError::Unavailable(format!("{STALE_ITEM}{service} : {key}"))
}

impl<C: SecretStore, L: SecretStore> RenamedStore<C, L> {
    pub fn new(current: C, legacy: L) -> Self {
        Self {
            current,
            legacy,
            lock: Mutex::new(()),
            gone: Mutex::new(HashSet::new()),
            stuck: Mutex::new(HashSet::new()),
        }
    }

    fn lock(&self) -> bestiaire_secrets::Result<MutexGuard<'_, ()>> {
        self.lock
            .lock()
            .map_err(|_| SecretError::Unavailable("trousseau d'Inkoi : verrou empoisonné".into()))
    }

    fn is_gone(&self, key: &str) -> bool {
        self.gone.lock().is_ok_and(|gone| gone.contains(key))
    }

    fn mark_gone(&self, key: &str) {
        if let Ok(mut gone) = self.gone.lock() {
            gone.insert(key.to_owned());
        }
    }

    fn is_stuck(&self, key: &str) -> bool {
        self.stuck.lock().is_ok_and(|stuck| stuck.contains(key))
    }

    /// Efface la valeur de l'ancien service et vérifie par une lecture qu'elle a disparu. Une
    /// relecture refusée est un échec, jamais « parti ». Restée : erreur qui nomme l'élément, et
    /// plus d'essai dans la session.
    fn erase_legacy(&self, key: &str) -> bestiaire_secrets::Result<()> {
        if self.is_gone(key) {
            return Ok(());
        }
        if self.is_stuck(key) {
            return Err(stale_item(LEGACY_SERVICE, key));
        }
        self.legacy.delete(key)?;
        match self.legacy.get(key)?.map(Zeroizing::new) {
            None => {
                self.mark_gone(key);
                Ok(())
            }
            Some(_) => {
                if let Ok(mut stuck) = self.stuck.lock() {
                    stuck.insert(key.to_owned());
                }
                Err(stale_item(LEGACY_SERVICE, key))
            }
        }
    }
}

impl<C: SecretStore, L: SecretStore> SecretStore for RenamedStore<C, L> {
    fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
        let _one = self.lock()?;
        if let Some(value) = self.current.get(key)? {
            return Ok(Some(value));
        }
        if self.is_gone(key) {
            return Ok(None);
        }
        // Ancien service illisible : il garde peut-être ce secret. L'erreur remonte, car le dire
        // « absent » laisserait l'enregistrement suivant l'effacer (`GuardedStore`).
        let Some(value) = self.legacy.get(key)? else {
            self.mark_gone(key);
            return Ok(None);
        };
        // Recopié d'abord : l'ancien n'est effacé que si le nouveau l'a bien reçu.
        if self.current.set(key, &value).is_ok() {
            if let Err(SecretError::Unavailable(cause)) = self.erase_legacy(key) {
                eprintln!("trousseau : ancien élément « {LEGACY_SERVICE} » « {key} » gardé ({cause})");
            }
        }
        Ok(Some(value))
    }

    fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
        let _one = self.lock()?;
        self.current.set(key, value)?;
        // L'ancienne valeur ne doit pas revenir : effacée et relue. Si elle reste, la nouvelle la
        // masque, et un effacement voulu échouera en le disant plutôt que de la ramener.
        if let Err(SecretError::Unavailable(cause)) = self.erase_legacy(key) {
            eprintln!("trousseau : ancien élément « {LEGACY_SERVICE} » « {key} » gardé ({cause})");
        }
        Ok(())
    }

    fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
        let _one = self.lock()?;
        // L'ancien service d'abord, effacement relu : sinon la reprise ramènerait sa valeur.
        self.erase_legacy(key)?;
        self.current.delete(key)
    }
}

/// Trousseau qui n'efface rien à l'aveugle : dès qu'une lecture a échoué (trousseau verrouillé,
/// accès refusé), il refuse d'effacer un secret présent, jusqu'à la fermeture de l'application.
///
/// La session a pu démarrer sans des secrets qui existent : un connecteur relu au lancement
/// sans ses jetons les rendrait vides au premier enregistrement de ses réglages, et un secret
/// vide veut dire « à effacer ». Si le trousseau est revenu entre-temps, cet enregistrement
/// détruirait ce que la session n'a jamais vu. La règle vaut pour tous les secrets, pas
/// seulement pour celui dont la lecture a échoué : `fill_secrets` s'arrête à la première
/// lecture en échec, les secrets suivants du connecteur n'ont pas été lus non plus.
///
/// Écrire reste permis (une valeur saisie remplace l'ancienne en connaissance de cause), et
/// effacer une entrée absente aussi (rien à perdre). Rien ne lève la garde en cours de
/// session : les connecteurs ne relisent leurs secrets qu'au lancement.
pub struct GuardedStore<S> {
    inner: S,
    /// Première lecture en échec de la session (clé et cause), rendue à chaque refus.
    unread: OnceLock<String>,
}

impl<S: SecretStore> GuardedStore<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            unread: OnceLock::new(),
        }
    }
}

impl<S: SecretStore> SecretStore for GuardedStore<S> {
    fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
        let value = self.inner.get(key);
        if let Err(SecretError::Unavailable(cause)) = &value {
            self.unread.get_or_init(|| format!("{key} : {cause}"));
        }
        value
    }

    fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
        self.inner.set(key, value)
    }

    fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
        let Some(unread) = self.unread.get() else {
            return self.inner.delete(key);
        };
        // Rien à cette clé : rien à perdre, et les réglages aux champs vides s'enregistrent.
        if self.inner.get(key)?.is_none() {
            return Ok(());
        }
        Err(SecretError::Unavailable(unread.clone()))
    }
}

impl<S: SecretStore> GuardedStore<S> {
    /// Effacement **demandé par l'utilisateur** (« Déconnecter » la synchronisation) : il sait ce
    /// qu'il efface, la garde (qui protège des effacements à l'aveugle, d'un secret vide parce que
    /// non lu) ne s'applique pas. L'échec remonte à l'appelant, jamais avalé.
    pub fn delete_requested(&self, key: &str) -> bestiaire_secrets::Result<()> {
        self.inner.delete(key)
    }
}

/// Trousseau d'une session de l'application : secrets de l'ancien service repris à leur
/// lecture (`RenamedStore`), aucun effacement à l'aveugle (`GuardedStore`).
pub fn session_store<C: SecretStore, L: SecretStore>(current: C, legacy: L) -> GuardedStore<RenamedStore<C, L>> {
    GuardedStore::new(RenamedStore::new(current, legacy))
}

/// Magasin du service « Inkoi » : sous macOS, tous les secrets dans un seul élément (`bundle`,
/// une demande d'accès au plus) ; ailleurs, un élément par secret.
#[cfg(target_os = "macos")]
type Current = bundle::BundleStore<bundle::NativeStore>;
#[cfg(not(target_os = "macos"))]
type Current = KeyringStore;

/// Trousseau de la session (`AppState::secrets`).
pub type SessionStore = GuardedStore<RenamedStore<Current, bundle::NativeStore>>;

/// Trousseau de la session, au lancement.
pub fn system_store() -> Arc<SessionStore> {
    #[cfg(target_os = "macos")]
    let current = bundle::BundleStore::new(bundle::NativeStore::new(SERVICE));
    #[cfg(not(target_os = "macos"))]
    let current = KeyringStore::new(SERVICE);
    // Ancien service sans cache : ses effacements sont relus (`RenamedStore`).
    Arc::new(session_store(current, bundle::NativeStore::new(LEGACY_SERVICE)))
}

/// Copie de quarantaine de l'élément des secrets faite dans la session (macOS seulement).
pub trait Quarantined {
    fn quarantined(&self) -> Option<String> {
        None
    }
}

impl Quarantined for KeyringStore {}

impl<S: bundle::RawItems> Quarantined for bundle::BundleStore<S> {
    fn quarantined(&self) -> Option<String> {
        self.quarantine_name()
    }
}

/// Ce que l'interface doit savoir du trousseau de la session, au lancement : jamais un secret.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretsStatus {
    /// Une lecture a été refusée ou a échoué : des secrets manquent jusqu'au lancement suivant,
    /// et rien de présent ne sera effacé (`GuardedStore`).
    pub unread: bool,
    /// Nom de la copie d'un élément des secrets illisible (Trousseaux d'accès, service « Inkoi »).
    pub quarantine: Option<String>,
}

impl<C: SecretStore + Quarantined, L: SecretStore> GuardedStore<RenamedStore<C, L>> {
    pub fn status(&self) -> SecretsStatus {
        SecretsStatus {
            unread: self.unread.get().is_some(),
            quarantine: self.inner.current.quarantined(),
        }
    }
}

/// État du trousseau de la session, pour prévenir l'utilisateur au lancement.
#[tauri::command]
pub async fn secrets_status(app: tauri::AppHandle) -> Result<SecretsStatus> {
    // Hors du fil asynchrone : le verrou du trousseau peut être tenu pendant une question de macOS.
    crate::db::blocking(app, |state| Ok(state.secrets.status())).await
}

const CONNECTOR_CONFIG_PREFIX: &str = "connectors.config.";

pub fn ai_key(provider: &str) -> String {
    format!("ai:{provider}")
}

fn provider_of(config: &Map<String, Value>) -> Option<&str> {
    config.get("provider").and_then(Value::as_str)
}

/// Fournisseur du réglage, s'il est connu du kit (un ancien `openAiCompatible` ne l'est pas).
fn ai_provider(config: &Map<String, Value>) -> Option<Provider> {
    config
        .get("provider")
        .cloned()
        .and_then(|p| serde_json::from_value(p).ok())
}

fn non_empty(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// Configuration de l'IA pour l'interface : jamais de clé, seulement `hasKey`.
pub fn ai_for_ui(stored: Value, ai: &Ai) -> Value {
    let Value::Object(mut config) = stored else {
        return stored;
    };
    // Une clé encore en base (migration pas encore faite) compte comme enregistrée.
    let legacy = non_empty(config.remove("apiKey").as_ref()).is_some();
    let in_keychain = ai_provider(&config).is_some_and(|p| ai.key(p).ok().flatten().is_some());
    config.insert("hasKey".into(), Value::Bool(legacy || in_keychain));
    Value::Object(config)
}

/// Enregistre la clé reçue de l'interface au trousseau et renvoie la configuration à garder
/// en base, sans clé :
/// - `apiKey` absente ou `null` : la clé du fournisseur reste celle du trousseau ;
/// - `apiKey` vide : la clé du fournisseur est effacée ;
/// - `hasKey` (champ d'affichage) n'est jamais enregistré ;
/// - Copilot et le modèle local n'ont pas de clé : rien n'est écrit.
pub fn save_ai(incoming: Value, ai: &Ai) -> Result<Value> {
    let Value::Object(mut config) = incoming else {
        return Ok(incoming);
    };
    config.remove("hasKey");
    let key = config.remove("apiKey");
    if let (Some(provider), Some(Value::String(key))) = (ai_provider(&config), key) {
        if provider.key_name().is_some() {
            ai.set_key(provider, Some(&key))?;
        }
    }
    Ok(Value::Object(config))
}

/// Google Agenda (C9.3) : `true` tant que le jeton d'une version à un seul compte attend encore
/// sous son ancienne clé ([`GOOGLE_LEGACY_TOKEN`]).
const GOOGLE_LEGACY_TOKEN_PENDING: &str = "connectors.google-calendar.legacyToken";
/// Chemin du jeton du compte unique, avant les comptes en liste.
const GOOGLE_LEGACY_TOKEN: &str = "account/token";

/// Configuration d'un connecteur relue au lancement, secrets compris.
pub fn connector_config(store: &SqliteStore, id: &str, secrets: &dyn SecretStore) -> Option<Value> {
    let key = format!("{CONNECTOR_CONFIG_PREFIX}{id}");
    let mut value = store.get_setting(&key).ok().flatten()?;
    let google = id == google_calendar::ID;
    let reshaped = google && reshape_google_calendar(store, &key, &mut value);
    // Trousseau indisponible : la configuration reste utilisable sans ses secrets. Le trousseau
    // de la session retient l'échec et n'effacera pas ce qui n'a pas été lu (`GuardedStore`).
    let _ = fill_secrets(id, &mut value, secrets);
    if google {
        adopt_google_legacy_token(store, &mut value, secrets, reshaped);
    }
    Some(value)
}

/// Google Agenda, premier temps du passage à plusieurs comptes : les réglages d'une version à
/// un seul compte (`account` et `calendars` à la racine) prennent la forme à plusieurs comptes,
/// le compte devenant `accounts[0]` avec ses agendas cochés. Le trousseau n'est pas touché :
/// cette étape réussit même s'il est indisponible, et un enregistrement fait ensuite ne peut
/// plus effacer l'ancienne clé, que la base ne cite plus. Renvoie `true` si un compte a été
/// repris (son jeton reste à déplacer).
///
/// Si la base refuse l'écriture, elle garde l'ancienne forme, qui cite encore l'ancienne clé :
/// la session travaille sur la nouvelle forme, et un enregistrement fait ensuite effacerait
/// cette clé comme celle d'un élément disparu. Deux cas : le trousseau répond, et le jeton a
/// déjà changé de clé dans la session ([`adopt_google_legacy_token`]) ; il ne répond pas, et
/// le trousseau de la session refuse l'effacement (`GuardedStore`, une lecture a échoué).
fn reshape_google_calendar(store: &SqliteStore, key: &str, config: &mut Value) -> bool {
    let had_account = config.get("account").is_some_and(Value::is_object);
    if !google_calendar::migrate_legacy(config) {
        return false;
    }
    // La forme et la marque ensemble : sans la marque, le jeton ne serait jamais repris.
    let saved = store.transaction(|s| {
        s.set_setting(key, config)?;
        if had_account {
            s.set_setting(GOOGLE_LEGACY_TOKEN_PENDING, &Value::Bool(true))?;
        }
        Ok(())
    });
    if let Err(e) = saved {
        // La base garde l'ancienne forme, sans la marque : tout recommence au lancement suivant.
        eprintln!("réglages de Google Agenda : nouvelle forme non enregistrée ({e})");
    }
    had_account
}

/// Google Agenda, second temps : le jeton de la version à un seul compte passe de son ancienne
/// clé à celle du compte repris. La nouvelle clé est écrite d'abord ; l'ancienne n'est effacée
/// qu'ensuite, et la marque levée en dernier. Trousseau indisponible à l'une de ces étapes :
/// rien n'est perdu, la marque reste et l'essai recommence au lancement suivant (le compte est
/// « à reconnecter » le temps de la session).
///
/// Les deux clés sont lues ici, pour de bon : un jeton vide dans `config` peut être une clé que
/// la relecture n'a pas pu lire, pas un jeton absent, et l'ancien jeton ne doit pas remplacer
/// un jeton plus récent.
///
/// - Le compte a un jeton sous sa nouvelle clé (reconnecté entre-temps, ou reprise déjà écrite) :
///   ce jeton reste, l'ancienne clé est seulement effacée.
/// - Le compte a été déconnecté : l'ancien jeton ne sert plus, sa clé est seulement effacée.
/// - Aucune des deux clés n'a de jeton alors que le compte attend le sien : la marque reste. Le
///   trousseau a pu répondre « absent » à tort ; la reprise se fera quand l'ancienne clé se
///   lira, ou se fermera quand le compte sera reconnecté ou déconnecté.
fn adopt_google_legacy_token(store: &SqliteStore, config: &mut Value, secrets: &dyn SecretStore, reshaped: bool) {
    let pending = reshaped || store.get_setting(GOOGLE_LEGACY_TOKEN_PENDING).ok().flatten() == Some(Value::Bool(true));
    if !pending {
        return;
    }
    let id = google_calendar::ID;
    let legacy_key = secret_key(id, GOOGLE_LEGACY_TOKEN);
    let new_key = secret_key(id, &format!("accounts/{}/token", google_calendar::LEGACY_ACCOUNT_ID));
    let (Ok(legacy), Ok(current)) = (secrets.get(&legacy_key), secrets.get(&new_key)) else {
        return;
    };
    let account = config
        .get_mut("accounts")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
        .find(|a| a["id"] == google_calendar::LEGACY_ACCOUNT_ID);
    if let Some(account) = account {
        match (current, &legacy) {
            (Some(current), _) => {
                // La relecture a pu s'arrêter avant ce jeton (autre secret illisible).
                if account["token"] == "" {
                    account["token"] = Value::String(current);
                }
            }
            (None, Some(token)) => {
                let written = secrets.set(&new_key, token).is_ok();
                // Utilisable dès cette session, même si l'écriture est à refaire.
                account["token"] = Value::String(token.clone());
                if !written {
                    return;
                }
            }
            (None, None) => return,
        }
    }
    if legacy.is_some() && secrets.delete(&legacy_key).is_err() {
        return;
    }
    if let Err(e) = store.set_setting(GOOGLE_LEGACY_TOKEN_PENDING, &Value::Bool(false)) {
        eprintln!("réglages de Google Agenda : fin de la reprise du jeton non enregistrée ({e})");
    }
}

/// Enregistre la configuration d'un connecteur : secrets au trousseau (ceux qui ont disparu
/// sont effacés), le reste en base.
///
/// Dans cet ordre :
/// 1. les champs vidés sont effacés. Si le trousseau refuse (secrets que la session n'a pas pu
///    lire, vides en mémoire : `GuardedStore`), l'enregistrement s'arrête avant d'avoir rien écrit ;
/// 2. les secrets présents sont écrits ;
/// 3. les clés que les réglages ne citent plus sont effacées, en dernier : un secret qui change
///    de clé (identifiant d'un élément, forme des réglages) est écrit sous la nouvelle avant
///    d'être effacé de l'ancienne.
pub fn save_connector_config(store: &SqliteStore, id: &str, config: &Value, secrets: &dyn SecretStore) -> Result<()> {
    let key = format!("{CONNECTOR_CONFIG_PREFIX}{id}");
    let previous = store.get_setting(&key)?;
    let current = secret_entries(id, config);
    for (name, secret) in &current {
        if secret.is_none() {
            secrets.delete(name)?;
        }
    }
    for (name, secret) in &current {
        if let Some(secret) = secret {
            secrets.set(name, secret)?;
        }
    }
    if let Some(previous) = &previous {
        for (name, _) in secret_entries(id, previous) {
            if !current.iter().any(|(n, _)| *n == name) {
                secrets.delete(&name)?;
            }
        }
    }
    let mut stripped = config.clone();
    strip_secrets(&mut stripped);
    store.set_setting(&key, &stripped)?;
    Ok(())
}

/// Déplace au trousseau les secrets encore en clair dans la base (versions précédentes).
/// Renvoie `true` si la base a changé.
pub fn migrate(store: &SqliteStore, secrets: &dyn SecretStore) -> Result<bool> {
    let mut rewrites: Vec<(String, Value)> = Vec::new();

    if let Some(Value::Object(mut config)) = store.get_setting(AI_PROVIDER_KEY)? {
        if let Some(key) = config.remove("apiKey") {
            if let (Some(provider), Some(key)) = (provider_of(&config), non_empty(Some(&key))) {
                secrets.set(&ai_key(provider), key)?;
            }
            rewrites.push((AI_PROVIDER_KEY.into(), Value::Object(config)));
        }
    }

    for key in store.setting_keys(CONNECTOR_CONFIG_PREFIX)? {
        let Some(config) = store.get_setting(&key)? else {
            continue;
        };
        let id = &key[CONNECTOR_CONFIG_PREFIX.len()..];
        let found = secret_entries(id, &config);
        if found.iter().all(|(_, secret)| secret.is_none()) {
            continue;
        }
        for (name, secret) in &found {
            if let Some(secret) = secret {
                secrets.set(name, secret)?;
            }
        }
        let mut stripped = config;
        strip_secrets(&mut stripped);
        rewrites.push((key, stripped));
    }

    if rewrites.is_empty() {
        return Ok(false);
    }
    // Le trousseau a tout reçu : la base peut oublier les secrets, d'un seul coup.
    store.transaction(|s| rewrites.iter().try_for_each(|(key, value)| s.set_setting(key, value)))?;
    store.purge_deleted_data()?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Installation d'avant le renommage (#75) : ses secrets, sous « Notylus », sont retrouvés et
    /// passent sous « Inkoi » à leur première lecture ; écrire ou effacer vide l'ancien service.
    #[test]
    fn secrets_de_l_ancien_service_repris() {
        use bestiaire_secrets::MemoryStore;
        let legacy = MemoryStore::default();
        legacy.set("ai:anthropic", "sk-ancienne").unwrap();
        legacy.set("jira:site", "jeton").unwrap();
        let store = RenamedStore::new(MemoryStore::default(), legacy);
        assert_eq!(store.get("ai:anthropic").unwrap().as_deref(), Some("sk-ancienne"));
        assert_eq!(
            store.current.get("ai:anthropic").unwrap().as_deref(),
            Some("sk-ancienne")
        );
        assert_eq!(store.legacy.get("ai:anthropic").unwrap(), None);
        // Une nouvelle valeur remplace l'ancienne partout.
        store.set("jira:site", "nouveau").unwrap();
        assert_eq!(store.legacy.get("jira:site").unwrap(), None);
        assert_eq!(store.get("jira:site").unwrap().as_deref(), Some("nouveau"));
        store.delete("jira:site").unwrap();
        assert_eq!(store.get("jira:site").unwrap(), None);
        assert_eq!(store.get("absent").unwrap(), None);
    }
    use std::sync::{Arc, Mutex};

    use bestiaire_secrets::{MemoryStore, UnavailableStore};
    use serde_json::json;

    use crate::error::ErrorCode;

    /// Service IA sur un trousseau de test.
    fn ai(secrets: Arc<dyn SecretStore>) -> Ai {
        crate::ai::service(secrets).unwrap()
    }

    fn jira(token: &str) -> Value {
        json!({ "sites": [
            { "id": "acme-0", "name": "Acme", "baseUrl": "https://acme.atlassian.net", "deployment": "cloud",
              "auth": { "type": "basic", "username": "moi@acme.fr", "token": token } },
            { "id": "public-1", "name": "Apache", "baseUrl": "https://issues.apache.org/jira",
              "deployment": "server", "auth": { "type": "none" } }
        ]})
    }

    /// Clé au trousseau du jeton du site « Acme » de [`jira`].
    const ACME: &str = "connector:jira:sites/acme-0/auth/token";

    #[test]
    fn la_cle_d_ia_va_au_trousseau_et_jamais_en_base_ni_a_l_interface() {
        let secrets = Arc::new(MemoryStore::default());
        let ai = ai(secrets.clone());
        let kept = save_ai(
            json!({ "provider": "anthropic", "model": "m", "apiKey": "sk-ant-secret", "hasKey": false }),
            &ai,
        )
        .unwrap();
        assert_eq!(kept, json!({ "provider": "anthropic", "model": "m" }));
        assert_eq!(secrets.get("ai:anthropic").unwrap().as_deref(), Some("sk-ant-secret"));
        let shown = ai_for_ui(kept.clone(), &ai);
        assert_eq!(shown, json!({ "provider": "anthropic", "model": "m", "hasKey": true }));
    }

    #[test]
    fn une_cle_par_fournisseur() {
        let secrets = Arc::new(MemoryStore::default());
        let ai = ai(secrets.clone());
        save_ai(json!({ "provider": "anthropic", "apiKey": "cle-claude" }), &ai).unwrap();
        let local = save_ai(
            json!({ "provider": "local", "endpoint": "http://localhost:1234/v1", "model": "m", "apiKey": "x" }),
            &ai,
        )
        .unwrap();
        // La clé de Claude ne compte pas pour un autre service, et le modèle local n'en a pas.
        assert_eq!(ai_for_ui(local, &ai)["hasKey"], json!(false));
        assert_eq!(secrets.keys(), ["ai:anthropic"]);
        // Et on la retrouve en revenant à Claude.
        let back = save_ai(json!({ "provider": "anthropic", "model": "m", "hasKey": true }), &ai).unwrap();
        assert_eq!(ai_for_ui(back, &ai)["hasKey"], json!(true));
        assert_eq!(secrets.get("ai:anthropic").unwrap().as_deref(), Some("cle-claude"));
    }

    #[test]
    fn une_cle_vide_efface() {
        let secrets = Arc::new(MemoryStore::default());
        let ai = ai(secrets.clone());
        save_ai(json!({ "provider": "anthropic", "apiKey": "x" }), &ai).unwrap();
        let kept = save_ai(json!({ "provider": "anthropic", "apiKey": "" }), &ai).unwrap();
        assert!(secrets.keys().is_empty());
        assert_eq!(ai_for_ui(kept, &ai)["hasKey"], json!(false));
    }

    #[test]
    fn ia_desactivee() {
        let ai = ai(Arc::new(MemoryStore::default()));
        assert_eq!(save_ai(Value::Null, &ai).unwrap(), Value::Null);
        assert_eq!(ai_for_ui(Value::Null, &ai), Value::Null);
    }

    #[test]
    fn trousseau_indisponible_rien_n_est_ecrit_ailleurs() {
        let ai = ai(Arc::new(UnavailableStore));
        let err = save_ai(json!({ "provider": "anthropic", "apiKey": "x" }), &ai).unwrap_err();
        assert_eq!(err.code, crate::error::ErrorCode::KeyringUnavailable);
    }

    #[test]
    fn jetons_des_connecteurs_par_identifiant() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        save_connector_config(&store, "jira", &jira("jeton-acme"), &secrets).unwrap();
        assert_eq!(secrets.keys(), ["connector:jira:sites/acme-0/auth/token"]);
        let raw = store.get_setting("connectors.config.jira").unwrap().unwrap();
        assert!(!raw.to_string().contains("jeton-acme"));
        assert_eq!(raw["sites"][0]["auth"]["token"], json!(""));
        // Relu au lancement : le jeton revient, au bon site.
        let loaded = connector_config(&store, "jira", &secrets).unwrap();
        assert_eq!(loaded, jira("jeton-acme"));
    }

    #[test]
    fn jetons_github_au_trousseau_par_compte() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        let github = json!({ "accounts": [
            { "id": "github.com-moi", "name": "Moi", "host": "github.com",
              "auth": { "type": "oauth", "token": "gho_secret", "scopes": ["repo"] } },
            { "id": "ghes-0", "name": "Travail", "host": "ghes.interne", "auth": { "type": "pat", "token": "ghp_x" } }
        ] });
        save_connector_config(&store, "github", &github, &secrets).unwrap();
        assert_eq!(
            secrets.keys(),
            [
                "connector:github:accounts/ghes-0/auth/token",
                "connector:github:accounts/github.com-moi/auth/token"
            ]
        );
        let raw = store.get_setting("connectors.config.github").unwrap().unwrap();
        assert!(!raw.to_string().contains("gho_secret") && !raw.to_string().contains("ghp_x"));
        assert_eq!(connector_config(&store, "github", &secrets).unwrap(), github);
    }

    const GOOGLE: &str = "connectors.config.google-calendar";
    const GOOGLE_OLD_KEY: &str = "connector:google-calendar:account/token";
    const GOOGLE_NEW_KEY: &str = "connector:google-calendar:accounts/account-1/token";
    const GOOGLE_CLIENT_KEY: &str = "connector:google-calendar:client/secret";

    #[test]
    fn secrets_de_google_agenda_au_trousseau() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        let config = json!({
            "client": { "id": "42-x.apps.googleusercontent.com", "secret": "GOCSPX-x" },
            "accounts": [
                { "id": "account-1", "email": "moi@gmail.com", "token": "1//refresh", "calendars": [] },
                { "id": "account-2", "email": "travail@gmail.com", "token": "1//travail", "calendars": [] }
            ],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "https://calendar.google.com/calendar/ical/x/private-y/basic.ics" }]
        });
        save_connector_config(&store, "google-calendar", &config, &secrets).unwrap();
        // Un jeton par compte, sous l'identifiant du compte.
        assert_eq!(
            secrets.keys(),
            [
                GOOGLE_NEW_KEY,
                "connector:google-calendar:accounts/account-2/token",
                GOOGLE_CLIENT_KEY,
                "connector:google-calendar:feeds/feed-1/secret",
            ]
        );
        let raw = store.get_setting(GOOGLE).unwrap().unwrap().to_string();
        for secret in ["GOCSPX-x", "1//refresh", "1//travail", "private-y"] {
            assert!(!raw.contains(secret), "{secret}");
        }
        assert_eq!(connector_config(&store, "google-calendar", &secrets).unwrap(), config);
        // Déconnexion du premier compte : son jeton part, celui de l'autre reste à sa place.
        let mut disconnected = config.clone();
        disconnected["accounts"].as_array_mut().unwrap().remove(0);
        save_connector_config(&store, "google-calendar", &disconnected, &secrets).unwrap();
        assert!(secrets.get(GOOGLE_NEW_KEY).unwrap().is_none());
        assert_eq!(
            secrets
                .get("connector:google-calendar:accounts/account-2/token")
                .unwrap()
                .as_deref(),
            Some("1//travail")
        );
        // Accès retiré chez Google : le compte reste, sans jeton au trousseau.
        let mut revoked = disconnected.clone();
        revoked["accounts"][0]["token"] = json!("");
        save_connector_config(&store, "google-calendar", &revoked, &secrets).unwrap();
        assert_eq!(
            secrets.keys(),
            [GOOGLE_CLIENT_KEY, "connector:google-calendar:feeds/feed-1/secret"]
        );
        assert_eq!(connector_config(&store, "google-calendar", &secrets).unwrap(), revoked);
    }

    /// Trousseau qui peut tomber puis revenir : indisponible en entier (verrouillé), seulement
    /// en écriture, pour une seule entrée (accès refusé, puis accordé après une mise à jour), ou
    /// qui répond « absent » au lieu d'une erreur.
    #[derive(Default)]
    struct Flaky {
        inner: MemoryStore,
        down: std::sync::atomic::AtomicBool,
        read_only: std::sync::atomic::AtomicBool,
        /// Toute lecture répond « absent », sans erreur ; les entrées sont pourtant là.
        hidden: std::sync::atomic::AtomicBool,
        /// Entrée qui ne se lit pas (elle s'écrit et s'efface : le pire cas pour la garde).
        unreadable: Mutex<Option<String>>,
        /// Entrée qui ne s'écrit pas.
        unwritable: Mutex<Option<String>>,
    }

    impl Flaky {
        fn set_down(&self, down: bool) {
            self.down.store(down, std::sync::atomic::Ordering::SeqCst);
        }
        fn set_read_only(&self, read_only: bool) {
            self.read_only.store(read_only, std::sync::atomic::Ordering::SeqCst);
        }
        fn set_hidden(&self, hidden: bool) {
            self.hidden.store(hidden, std::sync::atomic::Ordering::SeqCst);
        }
        fn set_unreadable(&self, key: Option<&str>) {
            *self.unreadable.lock().unwrap() = key.map(str::to_owned);
        }
        fn set_unwritable(&self, key: Option<&str>) {
            *self.unwritable.lock().unwrap() = key.map(str::to_owned);
        }
        /// Panne du trousseau entier (`write` : écriture ou effacement).
        fn check(&self, write: bool) -> bestiaire_secrets::Result<()> {
            let order = std::sync::atomic::Ordering::SeqCst;
            if self.down.load(order) || (write && self.read_only.load(order)) {
                return Err(SecretError::Unavailable("test".into()));
            }
            Ok(())
        }
        /// Refus propre à une entrée (`refused` : celle qui ne se lit pas, ou ne s'écrit pas).
        fn check_entry(refused: &Mutex<Option<String>>, key: &str) -> bestiaire_secrets::Result<()> {
            if refused.lock().unwrap().as_deref() == Some(key) {
                return Err(SecretError::Unavailable("test".into()));
            }
            Ok(())
        }
    }

    impl SecretStore for Flaky {
        fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
            self.check(false)?;
            Self::check_entry(&self.unreadable, key)?;
            if self.hidden.load(std::sync::atomic::Ordering::SeqCst) {
                return Ok(None);
            }
            self.inner.get(key)
        }
        fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
            self.check(true)?;
            Self::check_entry(&self.unwritable, key)?;
            self.inner.set(key, value)
        }
        fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
            self.check(true)?;
            self.inner.delete(key)
        }
    }

    /// Par référence : le test garde la main sur le trousseau (le faire tomber, regarder ce qu'il
    /// contient) pendant que des sessions successives s'en servent (`session_store`).
    impl SecretStore for &Flaky {
        fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
            (**self).get(key)
        }
        fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
            (**self).set(key, value)
        }
        fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
            (**self).delete(key)
        }
    }

    /// Installation d'une version à un seul compte, telle qu'elle est en base et au trousseau.
    fn google_single_account(store: &SqliteStore, secrets: &dyn SecretStore) {
        let legacy = json!({
            "client": { "id": "42-x.apps.googleusercontent.com", "secret": "" },
            "account": { "email": "moi@gmail.com", "token": "" },
            "calendars": [
                { "id": "moi@gmail.com", "name": "Moi", "color": "#9fe1e7", "selected": true, "primary": true },
                { "id": "famille@group.calendar.google.com", "name": "Famille", "color": null, "selected": false, "primary": false }
            ],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "" }]
        });
        store.set_setting(GOOGLE, &legacy).unwrap();
        secrets.set(GOOGLE_OLD_KEY, "1//refresh").unwrap();
        secrets.set(GOOGLE_CLIENT_KEY, "GOCSPX-x").unwrap();
        secrets
            .set(
                "connector:google-calendar:feeds/feed-1/secret",
                "https://calendar.google.com/calendar/ical/x/private-y/basic.ics",
            )
            .unwrap();
    }

    fn google_pending(store: &SqliteStore) -> bool {
        store.get_setting(GOOGLE_LEGACY_TOKEN_PENDING).unwrap() == Some(json!(true))
    }

    #[test]
    fn google_agenda_passe_a_plusieurs_comptes_sans_reconnexion() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        google_single_account(&store, &secrets);

        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        // Le compte est le premier de la liste, avec son jeton et ses agendas cochés.
        assert!(loaded.get("account").is_none() && loaded.get("calendars").is_none());
        let account = &loaded["accounts"][0];
        assert_eq!(account["id"], "account-1");
        assert_eq!(account["email"], "moi@gmail.com");
        assert_eq!(account["token"], "1//refresh");
        assert_eq!(account["calendars"][0]["selected"], true);
        assert_eq!(account["calendars"][1]["selected"], false);
        assert_eq!(loaded["client"]["secret"], "GOCSPX-x");
        assert!(loaded["feeds"][0]["secret"].as_str().unwrap().contains("private-y"));
        // Le jeton a changé de clé ; les autres secrets n'ont pas bougé.
        assert_eq!(secrets.get(GOOGLE_NEW_KEY).unwrap().as_deref(), Some("1//refresh"));
        assert_eq!(
            secrets.keys(),
            [
                GOOGLE_NEW_KEY,
                GOOGLE_CLIENT_KEY,
                "connector:google-calendar:feeds/feed-1/secret"
            ]
        );
        // La base a la nouvelle forme, toujours sans secret, et la reprise est finie.
        let raw = store.get_setting(GOOGLE).unwrap().unwrap();
        assert_eq!(raw["accounts"][0]["id"], "account-1");
        assert_eq!(raw["accounts"][0]["token"], "");
        assert!(raw.get("account").is_none());
        assert!(!raw.to_string().contains("1//refresh"));
        assert!(!google_pending(&store));
        // Le connecteur relit ces réglages : le compte est connecté.
        let restored = google_calendar::GoogleCalendarConfig::restore(loaded.clone()).unwrap();
        assert!(restored.connected());

        // Lancements suivants (déjà à plusieurs comptes) : rien ne change, nulle part.
        let keys = secrets.keys();
        assert_eq!(connector_config(&store, "google-calendar", &secrets).unwrap(), loaded);
        assert_eq!(store.get_setting(GOOGLE).unwrap().unwrap(), raw);
        assert_eq!(secrets.keys(), keys);
        // Et un enregistrement ordinaire garde le jeton à sa nouvelle place.
        save_connector_config(&store, "google-calendar", &loaded, &secrets).unwrap();
        assert_eq!(secrets.keys(), keys);
    }

    #[test]
    fn google_agenda_trousseau_indisponible_a_la_bascule_rien_n_est_perdu() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = Flaky::default();
        google_single_account(&store, &secrets);
        let before = secrets.inner.keys();

        // Lancement avec le trousseau verrouillé : le compte arrive sans jeton, rien n'est
        // écrit ni effacé au trousseau, et la reprise reste à faire.
        secrets.set_down(true);
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"][0]["id"], "account-1");
        assert_eq!(loaded["accounts"][0]["token"], "");
        assert_eq!(loaded["accounts"][0]["calendars"][0]["selected"], true);
        assert_eq!(secrets.inner.keys(), before);
        assert!(google_pending(&store));
        let restored = google_calendar::GoogleCalendarConfig::restore(loaded.clone()).unwrap();
        assert_eq!(
            restored.accounts.len(),
            1,
            "le compte reste dans la liste, à reconnecter"
        );
        assert!(!restored.connected());

        // Le trousseau revient en cours de session et l'utilisateur change un réglage (une
        // case décochée) : l'ancienne clé, que la base ne cite plus, n'est pas effacée. (Ce
        // test est sur le trousseau nu : les secrets que la base cite et que la session n'a pas
        // pu lire sont protégés par le trousseau de la session, `GuardedStore`, test suivant.)
        secrets.set_down(false);
        let mut edited = serde_json::to_value(&restored).unwrap();
        edited["accounts"][0]["calendars"][0]["selected"] = json!(false);
        save_connector_config(&store, "google-calendar", &edited, &secrets).unwrap();
        assert_eq!(secrets.get(GOOGLE_OLD_KEY).unwrap().as_deref(), Some("1//refresh"));
        assert!(google_pending(&store));

        // Lancement suivant : la bascule se refait, sans reconnexion, case décochée gardée.
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(loaded["accounts"][0]["calendars"][0]["selected"], false);
        assert_eq!(secrets.get(GOOGLE_NEW_KEY).unwrap().as_deref(), Some("1//refresh"));
        assert!(secrets.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    /// Même bascule sur le trousseau de la session : l'enregistrement fait après le retour du
    /// trousseau est refusé au lieu d'effacer les secrets que le lancement n'a pas pu lire (code
    /// secret du client, adresse iCal), et la bascule se termine au lancement suivant.
    #[test]
    fn google_agenda_bascule_sans_trousseau_l_enregistrement_ne_detruit_rien() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        google_single_account(&store, &keyring);
        let before = keyring.inner.keys();

        keyring.set_down(true);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        keyring.set_down(false);
        let mut edited = loaded.clone();
        edited["accounts"][0]["calendars"][0]["selected"] = json!(false);
        let refused = save_connector_config(&store, "google-calendar", &edited, &session).unwrap_err();
        assert_eq!(refused.code, ErrorCode::KeyringUnavailable);
        assert_eq!(keyring.inner.keys(), before);

        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(loaded["client"]["secret"], "GOCSPX-x");
        assert!(loaded["feeds"][0]["secret"].as_str().unwrap().contains("private-y"));
        assert!(!google_pending(&store));
    }

    /// Bascule dans une session où une autre lecture a échoué : le jeton sert sous sa nouvelle
    /// clé, mais l'ancienne n'est pas effacée (la garde refuse) ; elle l'est au lancement suivant.
    #[test]
    fn google_agenda_bascule_apres_une_lecture_en_echec_l_ancienne_cle_attend() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        google_single_account(&store, &keyring);
        save_connector_config(&store, "jira", &jira("jeton-acme"), &keyring).unwrap();

        keyring.set_unreadable(Some(ACME));
        let session = session_store(&keyring, &legacy);
        connector_config(&store, "jira", &session).unwrap();
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(
            keyring.inner.get(GOOGLE_NEW_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert_eq!(
            keyring.inner.get(GOOGLE_OLD_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(google_pending(&store));

        keyring.set_unreadable(None);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert!(keyring.inner.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    /// Plusieurs comptes, une seule entrée illisible au lancement, quelle qu'elle soit : la
    /// relecture s'arrête là, les secrets suivants ne sont pas lus non plus. Aucun enregistrement
    /// fait une fois le trousseau revenu (réglages tels quels, case décochée, adresse iCal
    /// ajoutée, compte retiré) n'efface un jeton, le code secret du client ou une adresse iCal.
    #[test]
    fn google_agenda_une_entree_illisible_la_connexion_n_est_pas_effacee() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        let feed = "https://calendar.google.com/calendar/ical/x/private-y/basic.ics";
        let calendar =
            json!({ "id": "moi@gmail.com", "name": "Moi", "color": null, "selected": true, "primary": true });
        let config = json!({
            "client": { "id": "42-x.apps.googleusercontent.com", "secret": "GOCSPX-x" },
            "accounts": [
                { "id": "account-1", "email": "moi@gmail.com", "token": "1//refresh", "calendars": [calendar] },
                { "id": "account-2", "email": "travail@gmail.com", "token": "1//travail", "calendars": [] }
            ],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": feed }]
        });
        save_connector_config(&store, "google-calendar", &config, &keyring).unwrap();
        let before = keyring.inner.keys();
        assert_eq!(before.len(), 4);
        let in_base = store.get_setting(GOOGLE).unwrap();

        for unreadable in &before {
            keyring.set_unreadable(Some(unreadable));
            let session = session_store(&keyring, &legacy);
            let loaded = connector_config(&store, "google-calendar", &session).unwrap();
            keyring.set_unreadable(None);

            let mut unchecked = loaded.clone();
            unchecked["accounts"][0]["calendars"][0]["selected"] = json!(false);
            let mut with_feed = loaded.clone();
            with_feed["feeds"].as_array_mut().unwrap().push(json!({
                "id": "feed-2", "name": "Sport",
                "secret": "https://calendar.google.com/calendar/ical/z/private-w/basic.ics"
            }));
            let mut without_account = loaded.clone();
            without_account["accounts"].as_array_mut().unwrap().remove(1);
            for edited in [&loaded, &unchecked, &with_feed, &without_account] {
                let refused = save_connector_config(&store, "google-calendar", edited, &session).unwrap_err();
                assert_eq!(refused.code, ErrorCode::KeyringUnavailable, "{unreadable}");
                assert_eq!(keyring.inner.keys(), before, "{unreadable}");
                assert_eq!(store.get_setting(GOOGLE).unwrap(), in_base, "{unreadable}");
            }
        }

        // Lancement suivant, tout se lit : la connexion est entière.
        let session = session_store(&keyring, &legacy);
        assert_eq!(connector_config(&store, "google-calendar", &session).unwrap(), config);
    }

    /// Compte reconnecté avant la fin de la reprise, puis sa nouvelle clé illisible à un
    /// lancement où l'ancienne se lit : un jeton vide en mémoire n'est pas un jeton absent, le
    /// nouveau jeton n'est pas remplacé par l'ancien.
    #[test]
    fn google_agenda_nouvelle_cle_illisible_le_nouveau_jeton_n_est_pas_remplace() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        google_single_account(&store, &keyring);
        // Trousseau lisible mais pas inscriptible : la reprise reste à faire.
        keyring.set_read_only(true);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        keyring.set_read_only(false);
        // Le compte reçoit un nouveau jeton dans la session, sous sa nouvelle clé.
        let mut reconnected = loaded.clone();
        reconnected["accounts"][0]["token"] = json!("1//nouveau");
        save_connector_config(&store, "google-calendar", &reconnected, &session).unwrap();
        assert_eq!(
            keyring.inner.get(GOOGLE_OLD_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(google_pending(&store));

        keyring.set_unreadable(Some(GOOGLE_NEW_KEY));
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(
            keyring.inner.get(GOOGLE_NEW_KEY).unwrap().as_deref(),
            Some("1//nouveau"),
            "nouveau jeton remplacé par l'ancien"
        );
        assert_eq!(loaded["accounts"][0]["token"], "");
        assert_eq!(
            keyring.inner.get(GOOGLE_OLD_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(google_pending(&store));

        // Lancement suivant, tout se lit : le nouveau jeton sert, l'ancien est effacé.
        keyring.set_unreadable(None);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//nouveau");
        assert!(keyring.inner.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    /// Trousseau qui répond « absent » au lieu d'une erreur : la marque de reprise n'est pas
    /// levée tant que le compte attend son jeton, et la reprise se fait quand il répond juste.
    #[test]
    fn google_agenda_trousseau_qui_repond_absent_la_reprise_reste_a_faire() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        google_single_account(&store, &keyring);

        keyring.set_hidden(true);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "");
        assert!(google_pending(&store), "marque de reprise levée");
        // Encore « absent » au lancement suivant : toujours à faire.
        let session = session_store(&keyring, &legacy);
        connector_config(&store, "google-calendar", &session).unwrap();
        assert!(google_pending(&store), "marque de reprise levée");

        keyring.set_hidden(false);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(
            keyring.inner.get(GOOGLE_NEW_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(keyring.inner.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    /// Compte en attente de son jeton, puis déconnecté ou reconnecté : la marque est levée.
    #[test]
    fn google_agenda_reprise_close_quand_le_compte_n_attend_plus() {
        for reconnect in [false, true] {
            let store = SqliteStore::open_in_memory().unwrap();
            let (keyring, legacy) = (Flaky::default(), Flaky::default());
            google_single_account(&store, &keyring);
            keyring.inner.delete(GOOGLE_OLD_KEY).unwrap();
            let session = session_store(&keyring, &legacy);
            let mut loaded = connector_config(&store, "google-calendar", &session).unwrap();
            assert!(google_pending(&store));

            if reconnect {
                loaded["accounts"][0]["token"] = json!("1//nouveau");
            } else {
                loaded["accounts"] = json!([]);
            }
            save_connector_config(&store, "google-calendar", &loaded, &session).unwrap();
            let session = session_store(&keyring, &legacy);
            assert_eq!(connector_config(&store, "google-calendar", &session).unwrap(), loaded);
            assert!(!google_pending(&store), "reconnecté : {reconnect}");
        }
    }

    /// Double panne au lancement : la nouvelle forme ne s'enregistre pas (base en lecture seule)
    /// et le trousseau est indisponible. La base cite encore `account/token` : l'enregistrement
    /// fait une fois les deux revenus est refusé, la clé n'est pas effacée, et tout recommence
    /// au lancement suivant.
    #[test]
    fn google_agenda_forme_non_enregistree_et_trousseau_indisponible_rien_n_est_efface() {
        let dir = std::env::temp_dir().join(format!("inkoi-secrets-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notylus.db");
        let store = SqliteStore::open(&path).unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        google_single_account(&store, &keyring);
        let in_base = store.get_setting(GOOGLE).unwrap();
        let before = keyring.inner.keys();

        keyring.set_down(true);
        let session = session_store(&keyring, &legacy);
        let loaded = {
            let read_only = SqliteStore::open_reader(&path).unwrap();
            connector_config(&read_only, "google-calendar", &session).unwrap()
        };
        assert_eq!(loaded["accounts"][0]["id"], "account-1");
        assert_eq!(store.get_setting(GOOGLE).unwrap(), in_base);
        assert!(!google_pending(&store));

        keyring.set_down(false);
        let refused = save_connector_config(&store, "google-calendar", &loaded, &session).unwrap_err();
        assert_eq!(refused.code, ErrorCode::KeyringUnavailable);
        assert_eq!(keyring.inner.keys(), before);
        assert_eq!(store.get_setting(GOOGLE).unwrap(), in_base);

        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "google-calendar", &session).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(
            keyring.inner.get(GOOGLE_NEW_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(keyring.inner.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
        drop(store);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn google_agenda_l_ancienne_cle_n_est_effacee_qu_apres_la_nouvelle() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = Flaky::default();
        google_single_account(&store, &secrets);

        // Trousseau lisible mais pas inscriptible : le jeton sert pour la session, l'ancienne
        // clé reste (la nouvelle n'a pas pu être écrite), la reprise reste à faire.
        secrets.set_read_only(true);
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(
            secrets.inner.get(GOOGLE_OLD_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(secrets.inner.get(GOOGLE_NEW_KEY).unwrap().is_none());
        assert!(google_pending(&store));

        secrets.set_read_only(false);
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//refresh");
        assert_eq!(
            secrets.inner.get(GOOGLE_NEW_KEY).unwrap().as_deref(),
            Some("1//refresh")
        );
        assert!(secrets.inner.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    #[test]
    fn google_agenda_compte_reconnecte_avant_la_reprise_du_jeton() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = Flaky::default();
        google_single_account(&store, &secrets);
        secrets.set_down(true);
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        secrets.set_down(false);

        // L'utilisateur reconnecte le compte dans la session : nouveau jeton, nouvelle clé.
        let mut reconnected = loaded.clone();
        reconnected["accounts"][0]["token"] = json!("1//nouveau");
        save_connector_config(&store, "google-calendar", &reconnected, &secrets).unwrap();
        // Lancement suivant : le nouveau jeton n'est pas écrasé par l'ancien, qui est effacé.
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"][0]["token"], "1//nouveau");
        assert_eq!(secrets.get(GOOGLE_NEW_KEY).unwrap().as_deref(), Some("1//nouveau"));
        assert!(secrets.get(GOOGLE_OLD_KEY).unwrap().is_none());
        assert!(!google_pending(&store));
    }

    #[test]
    fn google_agenda_sans_compte_ou_jamais_regle() {
        // Jamais réglé : rien à relire, rien d'écrit.
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        assert!(connector_config(&store, "google-calendar", &secrets).is_none());
        assert!(store.get_setting(GOOGLE).unwrap().is_none());
        assert!(store.get_setting(GOOGLE_LEGACY_TOKEN_PENDING).unwrap().is_none());

        // Version à un seul compte, sans compte connecté (adresses iCal seulement).
        let legacy = json!({
            "client": { "id": "", "secret": "" }, "account": null, "calendars": [],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "" }]
        });
        store.set_setting(GOOGLE, &legacy).unwrap();
        secrets
            .set(
                "connector:google-calendar:feeds/feed-1/secret",
                "https://calendar.google.com/calendar/ical/x/private-y/basic.ics",
            )
            .unwrap();
        let loaded = connector_config(&store, "google-calendar", &secrets).unwrap();
        assert_eq!(loaded["accounts"], json!([]));
        assert!(loaded.get("account").is_none());
        assert!(loaded["feeds"][0]["secret"].as_str().unwrap().contains("private-y"));
        assert_eq!(secrets.keys(), ["connector:google-calendar:feeds/feed-1/secret"]);
        // Aucun jeton à reprendre.
        assert!(store.get_setting(GOOGLE_LEGACY_TOKEN_PENDING).unwrap().is_none());
        assert_eq!(store.get_setting(GOOGLE).unwrap().unwrap()["accounts"], json!([]));

        // Les autres connecteurs ne sont pas concernés.
        save_connector_config(&store, "jira", &jira("jeton"), &secrets).unwrap();
        assert_eq!(connector_config(&store, "jira", &secrets).unwrap(), jira("jeton"));
    }

    #[test]
    fn un_site_retire_efface_son_jeton() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        save_connector_config(&store, "jira", &jira("jeton-acme"), &secrets).unwrap();
        save_connector_config(&store, "jira", &json!({ "sites": [] }), &secrets).unwrap();
        assert!(secrets.keys().is_empty());
    }

    /// La garde seule : sans lecture en échec, elle laisse tout passer ; après, elle n'efface
    /// plus aucun secret présent, même celui qu'elle avait pu lire, et dit quelle lecture a échoué.
    #[test]
    fn apres_une_lecture_en_echec_plus_aucun_secret_present_n_est_efface() {
        let keyring = Flaky::default();
        let guarded = GuardedStore::new(&keyring);
        guarded.set("a", "1").unwrap();
        guarded.set("b", "2").unwrap();
        guarded.delete("a").unwrap();
        assert_eq!(keyring.inner.keys(), ["b"]);

        guarded.set("a", "1").unwrap();
        keyring.set_unreadable(Some("b"));
        assert!(guarded.get("b").is_err());
        keyring.set_unreadable(None);
        // Le trousseau répond de nouveau, mais la session ne sait pas ce qu'elle a manqué.
        assert_eq!(guarded.get("b").unwrap().as_deref(), Some("2"));
        for key in ["a", "b"] {
            let SecretError::Unavailable(detail) = guarded.delete(key).unwrap_err();
            assert_eq!(detail, "b : test");
        }
        assert_eq!(keyring.inner.keys(), ["a", "b"]);
        // Écrire reste permis, effacer une entrée absente aussi.
        guarded.set("b", "3").unwrap();
        guarded.delete("absent").unwrap();
        assert_eq!(keyring.inner.get("b").unwrap().as_deref(), Some("3"));
        // Trousseau retombé : l'effacement échoue comme n'importe quel accès.
        keyring.set_down(true);
        assert!(guarded.delete("absent").is_err());
    }

    const BETA: &str = "connector:jira:sites/beta-1/auth/token";

    fn site(id: &str, token: &str) -> Value {
        json!({ "id": id, "name": id, "baseUrl": format!("https://{id}.atlassian.net"), "deployment": "cloud",
                "auth": { "type": "basic", "username": "moi@acme.fr", "token": token } })
    }

    /// Le défaut d'origine : trousseau en panne au lancement, revenu ensuite. Enregistrer les
    /// réglages relus sans leur jeton l'effaçait du trousseau.
    #[test]
    fn un_jeton_illisible_au_lancement_n_est_pas_efface_ensuite() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        save_connector_config(&store, "jira", &jira("jeton-acme"), &session_store(&keyring, &legacy)).unwrap();

        // Lancement suivant, trousseau verrouillé : Jira démarre sans son jeton.
        keyring.set_down(true);
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "jira", &session).unwrap();
        assert_eq!(loaded, jira(""));

        // Le trousseau revient en cours de session, puis les réglages sont enregistrés tels
        // qu'ils ont été relus (`connectors_set_config`, `invoke_connector`).
        keyring.set_down(false);
        let saved = save_connector_config(&store, "jira", &loaded, &session);
        assert_eq!(
            keyring.inner.get(ACME).unwrap().as_deref(),
            Some("jeton-acme"),
            "jeton effacé"
        );
        assert_eq!(saved.unwrap_err().code, ErrorCode::KeyringUnavailable);

        // Au lancement suivant, le jeton est retrouvé.
        let session = session_store(&keyring, &legacy);
        assert_eq!(connector_config(&store, "jira", &session).unwrap(), jira("jeton-acme"));
    }

    /// Une seule entrée refusée : `fill_secrets` s'arrête à la première lecture en échec, les
    /// secrets suivants ne sont donc pas lus non plus. Aucun n'est effacé, et un enregistrement
    /// refusé n'écrit rien, ni au trousseau ni en base.
    #[test]
    fn un_enregistrement_refuse_ne_change_rien() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        let config = json!({ "sites": [site("acme-0", "jeton-acme"), site("beta-1", "jeton-beta")] });
        save_connector_config(&store, "jira", &config, &session_store(&keyring, &legacy)).unwrap();
        let in_base = store.get_setting("connectors.config.jira").unwrap();

        keyring.set_unreadable(Some(ACME));
        let session = session_store(&keyring, &legacy);
        let loaded = connector_config(&store, "jira", &session).unwrap();
        keyring.set_unreadable(None);

        // Réglages relus, plus un site ajouté avec son jeton.
        let mut edited = loaded.clone();
        edited["sites"]
            .as_array_mut()
            .unwrap()
            .push(site("gamma-2", "jeton-gamma"));
        // Puis tous les sites retirés.
        for config in [&loaded, &edited, &json!({ "sites": [] })] {
            let refused = save_connector_config(&store, "jira", config, &session).unwrap_err();
            assert_eq!(refused.code, ErrorCode::KeyringUnavailable);
            assert_eq!(keyring.inner.keys(), [ACME, BETA]);
            assert_eq!(keyring.inner.get(BETA).unwrap().as_deref(), Some("jeton-beta"));
            assert_eq!(store.get_setting("connectors.config.jira").unwrap(), in_base);
        }
    }

    /// Un secret qui change de clé (identifiant d'un élément, forme des réglages) est écrit sous
    /// la nouvelle avant d'être effacé de l'ancienne : une écriture en échec ne le perd pas.
    #[test]
    fn un_secret_qui_change_de_cle_est_ecrit_avant_d_etre_efface() {
        let store = SqliteStore::open_in_memory().unwrap();
        let keyring = Flaky::default();
        let config = json!({ "sites": [site("acme-0", "jeton-acme")] });
        save_connector_config(&store, "jira", &config, &keyring).unwrap();

        let moved = json!({ "sites": [site("beta-1", "jeton-acme")] });
        keyring.set_unwritable(Some(BETA));
        assert!(save_connector_config(&store, "jira", &moved, &keyring).is_err());
        assert_eq!(keyring.inner.get(ACME).unwrap().as_deref(), Some("jeton-acme"));
        assert_eq!(connector_config(&store, "jira", &keyring).unwrap(), config);

        keyring.set_unwritable(None);
        save_connector_config(&store, "jira", &moved, &keyring).unwrap();
        assert_eq!(keyring.inner.keys(), [BETA]);
    }

    /// Dans une session où le trousseau a toujours répondu, vider un jeton ou retirer un site
    /// efface toujours le secret.
    #[test]
    fn un_effacement_voulu_marche_quand_le_trousseau_a_toujours_repondu() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        save_connector_config(&store, "jira", &jira("jeton-acme"), &session_store(&keyring, &legacy)).unwrap();

        let session = session_store(&keyring, &legacy);
        assert_eq!(connector_config(&store, "jira", &session).unwrap(), jira("jeton-acme"));
        // Jeton vidé par l'utilisateur.
        save_connector_config(&store, "jira", &jira(""), &session).unwrap();
        assert!(keyring.inner.keys().is_empty());
        // Site retiré.
        save_connector_config(&store, "jira", &jira("autre-jeton"), &session).unwrap();
        assert_eq!(keyring.inner.keys(), [ACME]);
        save_connector_config(&store, "jira", &json!({ "sites": [] }), &session).unwrap();
        assert!(keyring.inner.keys().is_empty());
    }

    /// Après une lecture en échec, seul l'effacement d'un secret présent est refusé : des
    /// réglages dont les champs vides n'ont rien au trousseau s'enregistrent toujours.
    #[test]
    fn apres_une_panne_des_reglages_sans_secret_a_perdre_s_enregistrent() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        save_connector_config(&store, "jira", &jira("jeton-acme"), &session_store(&keyring, &legacy)).unwrap();
        keyring.set_down(true);
        let session = session_store(&keyring, &legacy);
        connector_config(&store, "jira", &session).unwrap();
        keyring.set_down(false);

        // Google Agenda par adresse iCal seulement : ni compte ni code secret du client.
        let feed = "https://calendar.google.com/calendar/ical/x/private-y/basic.ics";
        let config = json!({
            "client": { "id": "", "secret": "" },
            "accounts": [],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": feed }]
        });
        save_connector_config(&store, "google-calendar", &config, &session).unwrap();
        assert_eq!(
            keyring.inner.keys(),
            ["connector:google-calendar:feeds/feed-1/secret", ACME]
        );
        assert_eq!(connector_config(&store, "google-calendar", &session).unwrap(), config);
    }

    /// Ancien service (« Notylus ») illisible au lancement : son secret n'est pas « absent »,
    /// et il n'est pas effacé quand le trousseau revient.
    #[test]
    fn ancien_service_illisible_son_secret_n_est_pas_efface() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (keyring, legacy) = (Flaky::default(), Flaky::default());
        store.set_setting("connectors.config.jira", &jira("")).unwrap();
        legacy.inner.set(ACME, "jeton-notylus").unwrap();

        legacy.set_down(true);
        let session = session_store(&keyring, &legacy);
        assert!(session.get(ACME).is_err());
        let loaded = connector_config(&store, "jira", &session).unwrap();
        assert_eq!(loaded, jira(""));
        legacy.set_down(false);
        let refused = save_connector_config(&store, "jira", &loaded, &session).unwrap_err();
        assert_eq!(refused.code, ErrorCode::KeyringUnavailable);

        // Au lancement suivant, le jeton est retrouvé et passe sous le nouveau nom.
        let session = session_store(&keyring, &legacy);
        assert_eq!(
            connector_config(&store, "jira", &session).unwrap(),
            jira("jeton-notylus")
        );
        assert_eq!(keyring.inner.keys(), [ACME]);
        assert!(legacy.inner.keys().is_empty());
    }

    #[test]
    fn migration_des_secrets_en_clair() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "anthropic", "model": "m", "apiKey": "sk-ant-v01" }),
            )
            .unwrap();
        store.set_setting("connectors.config.jira", &jira("jeton-v01")).unwrap();
        store
            .set_setting("ui.theme", &json!({ "palette": "lanterne-sombre" }))
            .unwrap();

        assert!(migrate(&store, &secrets).unwrap());
        assert_eq!(
            store.get_setting(AI_PROVIDER_KEY).unwrap(),
            Some(json!({ "provider": "anthropic", "model": "m" }))
        );
        assert_eq!(secrets.get("ai:anthropic").unwrap().as_deref(), Some("sk-ant-v01"));
        assert_eq!(connector_config(&store, "jira", &secrets).unwrap(), jira("jeton-v01"));
        // Le reste est intact, et une deuxième migration ne fait rien.
        assert_eq!(
            store.get_setting("ui.theme").unwrap(),
            Some(json!({ "palette": "lanterne-sombre" }))
        );
        assert!(!migrate(&store, &secrets).unwrap());
    }

    #[test]
    fn migration_sans_trousseau_ne_perd_rien() {
        let store = SqliteStore::open_in_memory().unwrap();
        let config = json!({ "provider": "anthropic", "apiKey": "sk-ant-v01" });
        store.set_setting(AI_PROVIDER_KEY, &config).unwrap();
        store.set_setting("connectors.config.jira", &jira("jeton-v01")).unwrap();
        assert!(migrate(&store, &UnavailableStore).is_err());
        assert_eq!(store.get_setting(AI_PROVIDER_KEY).unwrap(), Some(config.clone()));
        assert_eq!(
            store.get_setting("connectors.config.jira").unwrap(),
            Some(jira("jeton-v01"))
        );
        // L'application continue de fonctionner avec les anciennes valeurs.
        assert_eq!(
            ai_for_ui(config, &ai(Arc::new(UnavailableStore)))["hasKey"],
            json!(true)
        );
    }

    #[test]
    fn plus_aucun_secret_dans_le_fichier_apres_migration() {
        let dir = std::env::temp_dir().join(format!("notylus-secrets-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let store = SqliteStore::open(dir.join("notylus.db")).unwrap();
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "anthropic", "apiKey": "sk-ant-FICHIER-42" }),
            )
            .unwrap();
        store
            .set_setting("connectors.config.jira", &jira("JETON-FICHIER-42"))
            .unwrap();
        migrate(&store, &MemoryStore::default()).unwrap();
        for entry in std::fs::read_dir(&dir).unwrap() {
            let bytes = std::fs::read(entry.unwrap().path()).unwrap();
            for secret in [&b"sk-ant-FICHIER-42"[..], &b"JETON-FICHIER-42"[..]] {
                assert!(!bytes.windows(secret.len()).any(|w| w == secret));
            }
        }
        drop(store);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
