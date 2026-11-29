//! Enregistrement de ce qu'un connecteur a changé de lui-même pendant une action (compte tout
//! juste connecté, accès retiré, cache), et réserve de ce qui n'a pas pu l'être.
//!
//! Un connecteur ne signale ses changements qu'une fois (`Connector::take_updates`). Si
//! l'enregistrement échoue alors (trousseau indisponible : le jeton d'un compte ne peut pas y
//! être rangé), les nouveaux réglages ne vivraient plus qu'en mémoire : le compte marcherait
//! jusqu'à la fermeture, puis disparaîtrait sans un mot. Ils sont donc gardés ici et réessayés
//! avec l'enregistrement suivant du même connecteur.
//!
//! - L'échec est rendu à l'action qui a produit les réglages : l'utilisateur est prévenu.
//! - Un nouvel essai qui échoue encore reste silencieux : il ne fait pas échouer une action
//!   qui n'y est pour rien. Il n'a lieu qu'avec un enregistrement déjà prévu (jamais à chaque
//!   lecture), pour ne pas solliciter un trousseau qui refuse.
//! - Des réglages plus récents remplacent ceux en attente.

use std::collections::HashMap;
use std::sync::Mutex;

use bestiaire_secrets::SecretStore;
use inkoi_connectors::ConnectorUpdates;
use inkoi_core::SqliteStore;
use serde_json::Value;

use crate::commands::CONNECTOR_CACHE_PREFIX;
use crate::error::Result;
use crate::secrets;

/// Réglages de connecteurs en attente d'enregistrement, par identifiant de connecteur. Ils
/// portent leurs secrets, comme ceux que rend `take_updates` : ils ne quittent pas la mémoire.
#[derive(Default)]
pub struct UnsavedConfigs(Mutex<HashMap<String, Value>>);

impl UnsavedConfigs {
    fn take(&self, id: &str) -> Option<Value> {
        self.0.lock().ok()?.remove(id)
    }

    fn keep(&self, id: &str, config: Value) {
        if let Ok(mut unsaved) = self.0.lock() {
            unsaved.insert(id.to_owned(), config);
        }
    }

    /// Des réglages attendent encore pour ce connecteur.
    #[cfg(test)]
    fn pending(&self, id: &str) -> bool {
        self.0.lock().is_ok_and(|unsaved| unsaved.contains_key(id))
    }

    /// Enregistre les changements d'un connecteur : réglages (secrets au trousseau, le reste en
    /// base), puis cache. Sans réglages nouveaux, ceux restés en attente sont réessayés.
    ///
    /// Le cache est enregistré même si les réglages ne le sont pas : il ne passe pas par le
    /// trousseau, et un cache en avance sur les réglages est écarté à la relecture.
    pub fn save(
        &self,
        store: &SqliteStore,
        id: &str,
        updates: ConnectorUpdates,
        secrets: &dyn SecretStore,
    ) -> Result<()> {
        let fresh = updates.config.is_some();
        // Des réglages nouveaux contiennent tout : ceux en attente sont dépassés.
        let waiting = self.take(id);
        let mut failure = None;
        if let Some(config) = updates.config.or(waiting) {
            if let Err(error) = secrets::save_connector_config(store, id, &config, secrets) {
                self.keep(id, config);
                // Nouvel essai d'anciens réglages : l'action en cours n'y est pour rien.
                if fresh {
                    failure = Some(error);
                }
            }
        }
        if let Some(cache) = &updates.cache {
            store.set_setting(&format!("{CONNECTOR_CACHE_PREFIX}{id}"), cache)?;
        }
        failure.map_or(Ok(()), Err)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};

    use bestiaire_secrets::{MemoryStore, SecretError};
    use serde_json::json;

    use super::*;
    use crate::error::ErrorCode;

    const GOOGLE: &str = "google-calendar";
    const TOKEN_KEY: &str = "connector:google-calendar:accounts/account-2/token";

    /// Trousseau qui peut tomber puis revenir.
    #[derive(Default)]
    struct Flaky {
        inner: MemoryStore,
        down: AtomicBool,
    }

    impl Flaky {
        fn check(&self) -> bestiaire_secrets::Result<()> {
            match self.down.load(Ordering::SeqCst) {
                true => Err(SecretError::Unavailable("test".into())),
                false => Ok(()),
            }
        }
    }

    impl SecretStore for Flaky {
        fn get(&self, key: &str) -> bestiaire_secrets::Result<Option<String>> {
            self.check()?;
            self.inner.get(key)
        }
        fn set(&self, key: &str, value: &str) -> bestiaire_secrets::Result<()> {
            self.check()?;
            self.inner.set(key, value)
        }
        fn delete(&self, key: &str) -> bestiaire_secrets::Result<()> {
            self.check()?;
            self.inner.delete(key)
        }
    }

    /// Ce que le connecteur Google Agenda signale après une connexion : le nouveau compte,
    /// avec son jeton d'actualisation.
    fn connected(token: &str) -> Value {
        json!({
            "client": { "id": "42-x.apps.googleusercontent.com", "secret": "" },
            "accounts": [
                { "id": "account-1", "email": "moi@gmail.com", "token": "", "calendars": [] },
                { "id": "account-2", "email": "travail@gmail.com", "token": token, "calendars": [] }
            ],
            "accountSeq": 2,
            "feeds": []
        })
    }

    fn with_config(config: Value) -> ConnectorUpdates {
        ConnectorUpdates {
            config: Some(config),
            cache: None,
        }
    }

    fn with_cache(last_sync: &str) -> ConnectorUpdates {
        ConnectorUpdates {
            config: None,
            cache: Some(json!({ "calendars": {}, "feeds": {}, "lastSync": last_sync })),
        }
    }

    fn saved_accounts(store: &SqliteStore) -> usize {
        store
            .get_setting("connectors.config.google-calendar")
            .unwrap()
            .map_or(0, |c| c["accounts"].as_array().map_or(0, Vec::len))
    }

    #[test]
    fn un_compte_connecte_sans_trousseau_est_enregistre_des_qu_il_revient() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = Flaky::default();
        let unsaved = UnsavedConfigs::default();

        // Connexion réussie chez Google, trousseau indisponible : l'action échoue, et dit
        // pourquoi ; rien n'est écrit en base, mais les réglages ne sont pas perdus.
        secrets.down.store(true, Ordering::SeqCst);
        let error = unsaved
            .save(&store, GOOGLE, with_config(connected("1//travail")), &secrets)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::KeyringUnavailable);
        assert_eq!(saved_accounts(&store), 0);
        assert!(unsaved.pending(GOOGLE));

        // Une synchronisation plus tard, trousseau toujours indisponible : son cache est
        // enregistré, elle n'échoue pas pour autant, et le compte attend encore.
        unsaved
            .save(&store, GOOGLE, with_cache("2026-11-02T08:00:00Z"), &secrets)
            .unwrap();
        assert_eq!(
            store.get_setting("connectors.cache.google-calendar").unwrap().unwrap()["lastSync"],
            "2026-11-02T08:00:00Z"
        );
        assert_eq!(saved_accounts(&store), 0);
        assert!(unsaved.pending(GOOGLE));

        // Le trousseau revient : l'enregistrement suivant range le compte et son jeton.
        secrets.down.store(false, Ordering::SeqCst);
        unsaved
            .save(&store, GOOGLE, with_cache("2026-11-02T08:15:00Z"), &secrets)
            .unwrap();
        assert_eq!(saved_accounts(&store), 2);
        assert_eq!(secrets.inner.get(TOKEN_KEY).unwrap().as_deref(), Some("1//travail"));
        let raw = store.get_setting("connectors.config.google-calendar").unwrap().unwrap();
        assert!(!raw.to_string().contains("1//travail"), "jamais de jeton en base");
        assert!(!unsaved.pending(GOOGLE));
        // Relu au lancement suivant : le compte est là, avec son jeton.
        let loaded = secrets::connector_config(&store, GOOGLE, &secrets).unwrap();
        assert_eq!(loaded["accounts"][1]["token"], "1//travail");
    }

    #[test]
    fn des_reglages_plus_recents_remplacent_ceux_en_attente() {
        let store = SqliteStore::open_in_memory().unwrap();
        let secrets = Flaky::default();
        let unsaved = UnsavedConfigs::default();
        secrets.down.store(true, Ordering::SeqCst);
        assert!(unsaved
            .save(&store, GOOGLE, with_config(connected("1//ancien")), &secrets)
            .is_err());

        // Le compte est reconnecté entre-temps : seul le dernier jeton est enregistré, et les
        // réglages d'un autre connecteur ne sont pas mêlés à ceux-là.
        secrets.down.store(false, Ordering::SeqCst);
        unsaved
            .save(&store, "jira", with_cache("2026-11-02T08:00:00Z"), &secrets)
            .unwrap();
        assert!(unsaved.pending(GOOGLE));
        unsaved
            .save(&store, GOOGLE, with_config(connected("1//nouveau")), &secrets)
            .unwrap();
        assert_eq!(secrets.inner.get(TOKEN_KEY).unwrap().as_deref(), Some("1//nouveau"));
        assert!(!unsaved.pending(GOOGLE));
        // Plus rien n'attend : un enregistrement de cache ne réécrit pas d'anciens réglages.
        unsaved
            .save(&store, GOOGLE, with_cache("2026-11-02T08:30:00Z"), &secrets)
            .unwrap();
        assert_eq!(secrets.inner.get(TOKEN_KEY).unwrap().as_deref(), Some("1//nouveau"));
    }
}
