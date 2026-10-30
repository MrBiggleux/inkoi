//! Secrets de Notylus au trousseau du système (crate `bestiaire-secrets`) : clé d'API de
//! chaque fournisseur d'IA et jetons des connecteurs. La base ne garde que la configuration
//! sans eux ; l'interface ne reçoit que des booléens (`hasKey`, `hasToken`).
//!
//! - **IA** : une clé par fournisseur (`ai:<fournisseur>`), retrouvée quand on y revient.
//! - **Connecteurs** : tout champ secret (`token`, `apiKey`, `password`, `secret`) de leur
//!   configuration, rangé sous `connector:<id>:<chemin>` ; dans une liste, le chemin prend
//!   l'identifiant de l'élément (`sites/acme-0/auth/token`), pas sa position.
//! - **Migration** des versions précédentes, qui gardaient ces secrets en clair dans
//!   `settings` : copie au trousseau d'abord, puis réécriture de la base en transaction, puis
//!   purge du fichier. Si le trousseau est indisponible, rien n'est effacé : l'application
//!   continue de lire les anciennes valeurs et réessaie au lancement suivant.

use bestiaire_secrets::SecretStore;
use notylus_core::SqliteStore;
use serde_json::{Map, Value};

use crate::error::Result;
use crate::settings_access::AI_PROVIDER_KEY;

/// Service du trousseau, commun à la synchronisation (`sync.rs`).
pub const SERVICE: &str = "Notylus";

const CONNECTOR_CONFIG_PREFIX: &str = "connectors.config.";

/// Noms des champs secrets dans la configuration d'un connecteur.
const SECRET_FIELDS: &[&str] = &["token", "apiKey", "password", "secret"];

pub fn ai_key(provider: &str) -> String {
    format!("ai:{provider}")
}

fn provider_of(config: &Map<String, Value>) -> Option<&str> {
    config.get("provider").and_then(Value::as_str)
}

fn non_empty(value: Option<&Value>) -> Option<&str> {
    value.and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// Configuration de l'IA pour l'interface : jamais de clé, seulement `hasKey`.
pub fn ai_for_ui(stored: Value, secrets: &dyn SecretStore) -> Value {
    let Value::Object(mut config) = stored else {
        return stored;
    };
    // Une clé encore en base (migration pas encore faite) compte comme enregistrée.
    let legacy = non_empty(config.remove("apiKey").as_ref()).is_some();
    let in_keychain = provider_of(&config)
        .and_then(|p| secrets.get(&ai_key(p)).ok().flatten())
        .is_some_and(|k| !k.is_empty());
    config.insert("hasKey".into(), Value::Bool(legacy || in_keychain));
    Value::Object(config)
}

/// Enregistre la clé reçue de l'interface au trousseau et renvoie la configuration à garder
/// en base, sans clé :
/// - `apiKey` absente ou `null` : la clé du fournisseur reste celle du trousseau ;
/// - `apiKey` vide : la clé du fournisseur est effacée ;
/// - `hasKey` (champ d'affichage) n'est jamais enregistré.
pub fn save_ai(incoming: Value, secrets: &dyn SecretStore) -> Result<Value> {
    let Value::Object(mut config) = incoming else {
        return Ok(incoming);
    };
    config.remove("hasKey");
    let key = config.remove("apiKey");
    if let (Some(provider), Some(Value::String(key))) = (provider_of(&config), key) {
        if key.is_empty() {
            secrets.delete(&ai_key(provider))?;
        } else {
            secrets.set(&ai_key(provider), &key)?;
        }
    }
    Ok(Value::Object(config))
}

/// Champs secrets d'une configuration de connecteur, avec leur clé au trousseau.
fn connector_secrets(id: &str, value: &Value) -> Vec<(String, Option<String>)> {
    fn walk(value: &Value, path: &str, out: &mut Vec<(String, Option<String>)>) {
        match value {
            Value::Object(map) => {
                for (name, child) in map {
                    let child_path = if path.is_empty() {
                        name.clone()
                    } else {
                        format!("{path}/{name}")
                    };
                    match child {
                        Value::String(s) if SECRET_FIELDS.contains(&name.as_str()) => {
                            out.push((child_path, Some(s.clone()).filter(|s| !s.is_empty())));
                        }
                        Value::Null if SECRET_FIELDS.contains(&name.as_str()) => out.push((child_path, None)),
                        _ => walk(child, &child_path, out),
                    }
                }
            }
            Value::Array(items) => {
                for (index, item) in items.iter().enumerate() {
                    let segment = item
                        .get("id")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .unwrap_or_else(|| index.to_string());
                    walk(item, &format!("{path}/{segment}"), out);
                }
            }
            _ => {}
        }
    }
    let mut out = Vec::new();
    walk(value, "", &mut out);
    out.into_iter()
        .map(|(path, secret)| (format!("connector:{id}:{path}"), secret))
        .collect()
}

/// Remplace chaque secret par une chaîne vide (forme gardée en base).
fn strip_secrets(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (name, child) in map.iter_mut() {
                if SECRET_FIELDS.contains(&name.as_str()) && child.is_string() {
                    *child = Value::String(String::new());
                } else {
                    strip_secrets(child);
                }
            }
        }
        Value::Array(items) => items.iter_mut().for_each(strip_secrets),
        _ => {}
    }
}

/// Remet les secrets du trousseau dans les champs vides d'une configuration lue en base.
fn fill_secrets(id: &str, value: &mut Value, secrets: &dyn SecretStore) -> Result<()> {
    fn walk(value: &mut Value, path: &str, id: &str, secrets: &dyn SecretStore) -> Result<()> {
        match value {
            Value::Object(map) => {
                for (name, child) in map.iter_mut() {
                    let child_path = if path.is_empty() {
                        name.clone()
                    } else {
                        format!("{path}/{name}")
                    };
                    if SECRET_FIELDS.contains(&name.as_str()) && child.as_str() == Some("") {
                        if let Some(secret) = secrets.get(&format!("connector:{id}:{child_path}"))? {
                            *child = Value::String(secret);
                        }
                    } else {
                        walk(child, &child_path, id, secrets)?;
                    }
                }
            }
            Value::Array(items) => {
                for (index, item) in items.iter_mut().enumerate() {
                    let segment = item
                        .get("id")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                        .map(str::to_owned)
                        .unwrap_or_else(|| index.to_string());
                    walk(item, &format!("{path}/{segment}"), id, secrets)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    walk(value, "", id, secrets)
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
    let current = connector_secrets(id, config);
    for (name, secret) in &current {
        match secret {
            Some(secret) => secrets.set(name, secret)?,
            None => secrets.delete(name)?,
        }
    }
    if let Some(previous) = &previous {
        for (name, _) in connector_secrets(id, previous) {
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

/// Hôte d'une adresse, en minuscules (`None` si l'adresse est invalide).
fn host_of(url: &str) -> Option<String> {
    reqwest::Url::parse(url).ok()?.host_str().map(str::to_ascii_lowercase)
}

/// Reprise du jeton d'un site d'un autre connecteur (Confluence ← Jira : même compte
/// Atlassian). Un site qui porte `tokenFrom: "<siteId>"` et un jeton vide reçoit, du trousseau,
/// celui du site `source` de même identifiant, **seulement si les deux adresses ont le même
/// hôte** : une interface compromise ne peut pas envoyer le jeton Jira à une autre adresse. Le
/// champ `tokenFrom` est toujours retiré ; l'interface n'a jamais vu le jeton.
pub fn borrow_tokens(
    config: &mut Value,
    source: &str,
    source_config: Option<&Value>,
    secrets: &dyn SecretStore,
) -> Result<()> {
    let Some(sites) = config.get_mut("sites").and_then(Value::as_array_mut) else {
        return Ok(());
    };
    for site in sites.iter_mut().filter_map(Value::as_object_mut) {
        let Some(from) = site.remove("tokenFrom") else {
            continue;
        };
        let from = from.as_str().unwrap_or_default();
        let source_site = source_config
            .and_then(|c| c["sites"].as_array())
            .into_iter()
            .flatten()
            .find(|s| s["id"].as_str() == Some(from));
        let same_host = source_site.is_some_and(|s| {
            let theirs = s["baseUrl"].as_str().and_then(host_of);
            theirs.is_some() && theirs == site.get("baseUrl").and_then(Value::as_str).and_then(host_of)
        });
        if !same_host {
            return Err(err!(InvalidInput).detail("le site Jira repris n'a pas la même adresse que ce site"));
        }
        let Some(auth) = site.get_mut("auth").and_then(Value::as_object_mut) else {
            continue;
        };
        if auth.get("token").and_then(Value::as_str).is_some_and(|t| !t.is_empty()) {
            continue;
        }
        if let Some(token) = secrets.get(&format!("connector:{source}:sites/{from}/auth/token"))? {
            auth.insert("token".into(), Value::String(token));
        }
    }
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
        let found = connector_secrets(id, &config);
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
    use bestiaire_secrets::{MemoryStore, UnavailableStore};
    use serde_json::json;

    fn jira(token: &str) -> Value {
        json!({ "sites": [
            { "id": "acme-0", "name": "Acme", "baseUrl": "https://acme.atlassian.net", "deployment": "cloud",
              "auth": { "type": "basic", "username": "moi@acme.fr", "token": token } },
            { "id": "public-1", "name": "Apache", "baseUrl": "https://issues.apache.org/jira",
              "deployment": "server", "auth": { "type": "none" } }
        ]})
    }

    #[test]
    fn un_site_confluence_reprend_le_jeton_jira_du_meme_hote() {
        let secrets = MemoryStore::default();
        secrets
            .set("connector:jira:sites/acme-0/auth/token", "jeton-jira")
            .unwrap();
        let jira = jira("");
        let mut config = json!({ "sites": [{
            "id": "acme", "baseUrl": "https://ACME.atlassian.net/wiki", "tokenFrom": "acme-0",
            "auth": { "type": "basic", "username": "moi@acme.fr", "token": "" }
        }]});
        borrow_tokens(&mut config, "jira", Some(&jira), &secrets).unwrap();
        assert_eq!(config["sites"][0]["auth"]["token"], "jeton-jira");
        assert!(config["sites"][0].get("tokenFrom").is_none());

        // Une autre adresse ne reçoit jamais le jeton.
        let mut elsewhere = json!({ "sites": [{
            "id": "x", "baseUrl": "https://pirate.example", "tokenFrom": "acme-0",
            "auth": { "type": "basic", "username": "moi@acme.fr", "token": "" }
        }]});
        assert!(borrow_tokens(&mut elsewhere, "jira", Some(&jira), &secrets).is_err());
        assert_eq!(elsewhere["sites"][0]["auth"]["token"], "");
    }

    #[test]
    fn la_cle_d_ia_va_au_trousseau_et_jamais_en_base_ni_a_l_interface() {
        let secrets = MemoryStore::default();
        let kept = save_ai(
            json!({ "provider": "anthropic", "model": "m", "apiKey": "sk-ant-secret", "hasKey": false }),
            &secrets,
        )
        .unwrap();
        assert_eq!(kept, json!({ "provider": "anthropic", "model": "m" }));
        assert_eq!(secrets.get("ai:anthropic").unwrap().as_deref(), Some("sk-ant-secret"));
        let shown = ai_for_ui(kept.clone(), &secrets);
        assert_eq!(shown, json!({ "provider": "anthropic", "model": "m", "hasKey": true }));
    }

    #[test]
    fn une_cle_par_fournisseur() {
        let secrets = MemoryStore::default();
        save_ai(json!({ "provider": "anthropic", "apiKey": "cle-claude" }), &secrets).unwrap();
        let local = save_ai(
            json!({ "provider": "local", "endpoint": "http://localhost:1234/v1", "model": "m" }),
            &secrets,
        )
        .unwrap();
        // La clé de Claude ne compte pas pour un autre service.
        assert_eq!(ai_for_ui(local, &secrets)["hasKey"], json!(false));
        // Et on la retrouve en revenant à Claude.
        let back = save_ai(
            json!({ "provider": "anthropic", "model": "m", "hasKey": true }),
            &secrets,
        )
        .unwrap();
        assert_eq!(ai_for_ui(back, &secrets)["hasKey"], json!(true));
        assert_eq!(secrets.get("ai:anthropic").unwrap().as_deref(), Some("cle-claude"));
    }

    #[test]
    fn une_cle_vide_efface() {
        let secrets = MemoryStore::default();
        save_ai(json!({ "provider": "anthropic", "apiKey": "x" }), &secrets).unwrap();
        let kept = save_ai(json!({ "provider": "anthropic", "apiKey": "" }), &secrets).unwrap();
        assert!(secrets.keys().is_empty());
        assert_eq!(ai_for_ui(kept, &secrets)["hasKey"], json!(false));
    }

    #[test]
    fn ia_desactivee() {
        let secrets = MemoryStore::default();
        assert_eq!(save_ai(Value::Null, &secrets).unwrap(), Value::Null);
        assert_eq!(ai_for_ui(Value::Null, &secrets), Value::Null);
    }

    #[test]
    fn trousseau_indisponible_rien_n_est_ecrit_ailleurs() {
        let err = save_ai(json!({ "provider": "anthropic", "apiKey": "x" }), &UnavailableStore).unwrap_err();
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
        assert_eq!(ai_for_ui(config, &UnavailableStore)["hasKey"], json!(true));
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
