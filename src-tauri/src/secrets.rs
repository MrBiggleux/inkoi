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

use bestiaire_ai::{Ai, Provider};
use bestiaire_secrets::SecretStore;
use inkoi_connectors::credentials::{fill_secrets, secret_entries, strip_secrets};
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

/// Configuration d'un connecteur relue au lancement, secrets compris.
pub fn connector_config(store: &SqliteStore, id: &str, secrets: &dyn SecretStore) -> Option<Value> {
    let mut value = store
        .get_setting(&format!("{CONNECTOR_CONFIG_PREFIX}{id}"))
        .ok()
        .flatten()?;
    // Trousseau indisponible : la configuration reste utilisable sans ses secrets.
    let _ = fill_secrets(id, &mut value, secrets);
    Some(value)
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

    #[test]
    fn secrets_de_google_agenda_au_trousseau() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = MemoryStore::default();
        let config = json!({
            "client": { "id": "42-x.apps.googleusercontent.com", "secret": "GOCSPX-x" },
            "account": { "email": "moi@gmail.com", "token": "1//refresh" },
            "calendars": [],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "https://calendar.google.com/calendar/ical/x/private-y/basic.ics" }]
        });
        save_connector_config(&store, "google-calendar", &config, &secrets).unwrap();
        assert_eq!(
            secrets.keys(),
            [
                "connector:google-calendar:account/token",
                "connector:google-calendar:client/secret",
                "connector:google-calendar:feeds/feed-1/secret",
            ]
        );
        let raw = store
            .get_setting("connectors.config.google-calendar")
            .unwrap()
            .unwrap()
            .to_string();
        for secret in ["GOCSPX-x", "1//refresh", "private-y"] {
            assert!(!raw.contains(secret), "{secret}");
        }
        assert_eq!(connector_config(&store, "google-calendar", &secrets).unwrap(), config);
        // Déconnexion : le compte disparaît, son jeton aussi.
        let mut disconnected = config.clone();
        disconnected["account"] = Value::Null;
        save_connector_config(&store, "google-calendar", &disconnected, &secrets).unwrap();
        assert!(secrets
            .get("connector:google-calendar:account/token")
            .unwrap()
            .is_none());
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
