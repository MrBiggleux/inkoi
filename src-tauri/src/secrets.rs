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

use bestiaire_ai::{Ai, Provider};
use bestiaire_secrets::SecretStore;
use inkoi_connectors::credentials::{fill_secrets, secret_entries, secret_key, strip_secrets};
use inkoi_connectors::google_calendar;
use inkoi_core::SqliteStore;
use serde_json::{Map, Value};

use crate::error::Result;
use crate::settings_access::AI_PROVIDER_KEY;

/// Service du trousseau, commun à la synchronisation (`sync.rs`).
pub const SERVICE: &str = "Inkoi";
/// Service des versions d'avant le renommage (#75, ADR 0015) : encore lu, jamais écrit.
pub const LEGACY_SERVICE: &str = "Notylus";

/// Trousseau après le renommage (#75) : les secrets enregistrés sous l'ancien nom (`Notylus`)
/// sont encore trouvés, puis recopiés sous le nouveau (`Inkoi`) et effacés de l'ancien à leur
/// première lecture. On ne peut pas lister le trousseau : chaque secret passe donc au nouveau
/// service quand il est lu, sans rien perdre s'il ne l'est jamais.
pub struct RenamedStore<C, L> {
    current: C,
    legacy: L,
}

impl<C: SecretStore, L: SecretStore> RenamedStore<C, L> {
    pub fn new(current: C, legacy: L) -> Self {
        Self { current, legacy }
    }
}

impl<C: SecretStore, L: SecretStore> SecretStore for RenamedStore<C, L> {
    fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
        if let Some(value) = self.current.get(key)? {
            return Ok(Some(value));
        }
        let Some(value) = self.legacy.get(key).ok().flatten() else {
            return Ok(None);
        };
        // Recopié d'abord : l'ancien n'est effacé que si le nouveau l'a bien reçu.
        if self.current.set(key, &value).is_ok() {
            let _ = self.legacy.delete(key);
        }
        Ok(Some(value))
    }

    fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
        self.current.set(key, value)?;
        // Une ancienne valeur ne doit pas revenir après un effacement.
        let _ = self.legacy.delete(key);
        Ok(())
    }

    fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
        self.current.delete(key)?;
        let _ = self.legacy.delete(key);
        Ok(())
    }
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
    // Trousseau indisponible : la configuration reste utilisable sans ses secrets.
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
        // La base garde l'ancienne forme : tout recommence au lancement suivant.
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
/// Si le compte a entre-temps été reconnecté (il a un jeton sous sa nouvelle clé) ou
/// déconnecté, l'ancien jeton ne sert plus : sa clé est seulement effacée.
fn adopt_google_legacy_token(store: &SqliteStore, config: &mut Value, secrets: &dyn SecretStore, reshaped: bool) {
    let pending = reshaped || store.get_setting(GOOGLE_LEGACY_TOKEN_PENDING).ok().flatten() == Some(Value::Bool(true));
    if !pending {
        return;
    }
    let id = google_calendar::ID;
    let legacy_key = secret_key(id, GOOGLE_LEGACY_TOKEN);
    let Ok(legacy) = secrets.get(&legacy_key) else {
        return;
    };
    if let Some(token) = legacy {
        let account = config["accounts"]
            .as_array_mut()
            .into_iter()
            .flatten()
            .find(|a| a["id"] == google_calendar::LEGACY_ACCOUNT_ID && a["token"] == "");
        if let Some(account) = account {
            let new_key = secret_key(id, &format!("accounts/{}/token", google_calendar::LEGACY_ACCOUNT_ID));
            let written = secrets.set(&new_key, &token).is_ok();
            // Utilisable dès cette session, même si l'écriture est à refaire.
            account["token"] = Value::String(token);
            if !written {
                return;
            }
        }
        if secrets.delete(&legacy_key).is_err() {
            return;
        }
    }
    if let Err(e) = store.set_setting(GOOGLE_LEGACY_TOKEN_PENDING, &Value::Bool(false)) {
        eprintln!("réglages de Google Agenda : fin de la reprise du jeton non enregistrée ({e})");
    }
}

/// Enregistre la configuration d'un connecteur : secrets au trousseau (ceux qui ont disparu
/// sont effacés), le reste en base.
pub fn save_connector_config(store: &SqliteStore, id: &str, config: &Value, secrets: &dyn SecretStore) -> Result<()> {
    let key = format!("{CONNECTOR_CONFIG_PREFIX}{id}");
    let previous = store.get_setting(&key)?;
    let current = secret_entries(id, config);
    for (name, secret) in &current {
        match secret {
            Some(secret) => secrets.set(name, secret)?,
            None => secrets.delete(name)?,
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
    use std::sync::Arc;

    use bestiaire_secrets::{MemoryStore, UnavailableStore};
    use serde_json::json;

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

    /// Trousseau qui peut tomber : indisponible en entier, ou seulement en écriture.
    #[derive(Default)]
    struct Flaky {
        inner: MemoryStore,
        down: std::sync::atomic::AtomicBool,
        read_only: std::sync::atomic::AtomicBool,
    }

    impl Flaky {
        fn set_down(&self, down: bool) {
            self.down.store(down, std::sync::atomic::Ordering::SeqCst);
        }
        fn set_read_only(&self, read_only: bool) {
            self.read_only.store(read_only, std::sync::atomic::Ordering::SeqCst);
        }
        fn check(&self, write: bool) -> bestiaire_secrets::Result<()> {
            let order = std::sync::atomic::Ordering::SeqCst;
            if self.down.load(order) || (write && self.read_only.load(order)) {
                return Err(bestiaire_secrets::SecretError::Unavailable("test".into()));
            }
            Ok(())
        }
    }

    impl SecretStore for Flaky {
        fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
            self.check(false)?;
            self.inner.get(key)
        }
        fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
            self.check(true)?;
            self.inner.set(key, value)
        }
        fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
            self.check(true)?;
            self.inner.delete(key)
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
        // case décochée) : l'ancienne clé, que la base ne cite plus, n'est pas effacée. (Les
        // secrets que la base cite et que la session n'a pas pu lire suivent la règle commune à
        // tous les connecteurs, « un secret vide est effacé » : ce test ne la couvre pas.)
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
