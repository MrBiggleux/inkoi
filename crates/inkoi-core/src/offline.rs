//! Connecteurs hors ligne (C3.2) : ce qu'un connecteur a lu, pour le relire sans réseau, et ce
//! que l'utilisateur a modifié sans réseau, pour l'envoyer à son retour.
//!
//! - `connector_cache` : dernière réponse de chaque lecture (liste d'issues, détail, étiquettes
//!   et personnes, tableau…), par connecteur, compte et clé de la demande (calculée par le
//!   connecteur, ex. `inkoi_connectors::github_offline::cache_key`). Données dérivées : un
//!   compte garde au plus [`CACHE_LIMIT`] réponses, les plus anciennes partent.
//! - `connector_outbox` : modifications en attente, dans l'ordre où elles ont été faites. Une
//!   modification n'est retirée qu'une fois envoyée, ou abandonnée par l'utilisateur : jamais
//!   perdue (un compte retiré laisse ses modifications visibles, en échec).
//!
//! Les deux tables restent sur l'appareil : ni synchronisées, ni archivées. Aucun secret n'y
//! entre (les jetons sont au trousseau).

use chrono::{DateTime, Utc};
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::Result;
use crate::store::SqliteStore;

pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE connector_cache (
        connector   TEXT NOT NULL,
        account     TEXT NOT NULL,
        key         TEXT NOT NULL,
        value       TEXT NOT NULL,
        fetched_at  TEXT NOT NULL,
        PRIMARY KEY (connector, account, key)
    ) WITHOUT ROWID;
    CREATE INDEX connector_cache_age ON connector_cache(connector, account, fetched_at);
    CREATE TABLE connector_outbox (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        connector   TEXT NOT NULL,
        account     TEXT NOT NULL,
        action      TEXT NOT NULL,
        input       TEXT NOT NULL,
        base        TEXT,
        status      TEXT NOT NULL DEFAULT 'pending',
        attempts    INTEGER NOT NULL DEFAULT 0,
        error       TEXT,
        server      TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
    );
    CREATE INDEX connector_outbox_queue ON connector_outbox(connector, id);
"#;

/// Réponses gardées par compte d'un connecteur.
pub const CACHE_LIMIT: usize = 2_000;

/// Réponse gardée et sa date.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CachedValue {
    #[cfg_attr(test, ts(type = "unknown"))]
    pub value: Value,
    pub fetched_at: DateTime<Utc>,
}

/// État d'une modification en attente.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum OutboxStatus {
    /// À envoyer au retour du réseau.
    Pending,
    /// Le serveur a changé les mêmes champs entre-temps : l'utilisateur choisit.
    Conflict,
    /// Refusée par le serveur (droits, issue supprimée, compte retiré…) : l'utilisateur choisit.
    Failed,
}

impl OutboxStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Conflict => "conflict",
            Self::Failed => "failed",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "conflict" => Self::Conflict,
            "failed" => Self::Failed,
            _ => Self::Pending,
        }
    }
}

/// Modification faite hors ligne.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct OutboxItem {
    #[cfg_attr(test, ts(type = "number"))]
    pub id: i64,
    pub connector: String,
    pub account: String,
    /// Action du connecteur (`update_issue`, `comment_issue`…).
    pub action: String,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub input: Value,
    /// Valeurs du serveur que l'utilisateur avait sous les yeux en modifiant : un champ que le
    /// serveur a changé depuis est en conflit.
    #[cfg_attr(test, ts(type = "unknown"))]
    pub base: Option<Value>,
    pub status: OutboxStatus,
    pub attempts: u32,
    /// Erreur structurée du dernier envoi (`{ code, subject?, detail? }`).
    #[cfg_attr(test, ts(type = "unknown"))]
    pub error: Option<Value>,
    /// Valeurs du serveur au moment du conflit.
    #[cfg_attr(test, ts(type = "unknown"))]
    pub server: Option<Value>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

fn json(text: Option<String>) -> Option<Value> {
    text.and_then(|t| serde_json::from_str(&t).ok())
}

fn date(text: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(text).map_or_else(|_| Utc::now(), |d| d.with_timezone(&Utc))
}

fn item(row: &Row<'_>) -> rusqlite::Result<OutboxItem> {
    Ok(OutboxItem {
        id: row.get(0)?,
        connector: row.get(1)?,
        account: row.get(2)?,
        action: row.get(3)?,
        input: json(row.get(4)?).unwrap_or(Value::Null),
        base: json(row.get(5)?),
        status: OutboxStatus::parse(&row.get::<_, String>(6)?),
        attempts: row.get(7)?,
        error: json(row.get(8)?),
        server: json(row.get(9)?),
        created_at: date(&row.get::<_, String>(10)?),
        updated_at: date(&row.get::<_, String>(11)?),
    })
}

const ITEM_COLUMNS: &str =
    "id, connector, account, action, input, base, status, attempts, error, server, created_at, updated_at";

impl SqliteStore {
    /// Garde la réponse d'une lecture ; au-delà de [`CACHE_LIMIT`] pour ce compte, les plus
    /// anciennes partent.
    pub fn cache_put(
        &self,
        connector: &str,
        account: &str,
        key: &str,
        value: &Value,
        now: DateTime<Utc>,
    ) -> Result<()> {
        self.conn
            .prepare_cached(
                "INSERT INTO connector_cache (connector, account, key, value, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT (connector, account, key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at",
            )?
            .execute(params![connector, account, key, value.to_string(), now.to_rfc3339()])?;
        self.conn
            .prepare_cached(
                "DELETE FROM connector_cache WHERE connector = ?1 AND account = ?2 AND key IN (
                     SELECT key FROM connector_cache WHERE connector = ?1 AND account = ?2
                     ORDER BY fetched_at DESC LIMIT -1 OFFSET ?3)",
            )?
            .execute(params![connector, account, CACHE_LIMIT as i64])?;
        Ok(())
    }

    /// Dernière réponse gardée pour cette demande.
    pub fn cache_get(&self, connector: &str, account: &str, key: &str) -> Result<Option<CachedValue>> {
        let found = self
            .conn
            .prepare_cached(
                "SELECT value, fetched_at FROM connector_cache WHERE connector = ?1 AND account = ?2 AND key = ?3",
            )?
            .query_row(params![connector, account, key], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .optional()?;
        Ok(found.and_then(|(value, at)| {
            serde_json::from_str(&value).ok().map(|value| CachedValue {
                value,
                fetched_at: date(&at),
            })
        }))
    }

    /// Oublie les réponses d'un connecteur : d'un compte (retiré), ou de tous.
    pub fn cache_forget(&self, connector: &str, account: Option<&str>) -> Result<usize> {
        Ok(self.conn.execute(
            "DELETE FROM connector_cache WHERE connector = ?1 AND (?2 IS NULL OR account = ?2)",
            params![connector, account],
        )?)
    }

    /// Comptes qui ont des réponses gardées.
    pub fn cache_accounts(&self, connector: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT DISTINCT account FROM connector_cache WHERE connector = ?1")?;
        let rows = stmt.query_map([connector], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Met une modification en attente, à la suite des autres.
    pub fn outbox_push(
        &self,
        connector: &str,
        account: &str,
        action: &str,
        input: &Value,
        base: Option<&Value>,
        now: DateTime<Utc>,
    ) -> Result<OutboxItem> {
        let at = now.to_rfc3339();
        self.conn.execute(
            "INSERT INTO connector_outbox (connector, account, action, input, base, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                connector,
                account,
                action,
                input.to_string(),
                base.map(Value::to_string),
                at
            ],
        )?;
        let id = self.conn.last_insert_rowid();
        Ok(self.outbox_get(id)?.expect("modification tout juste enregistrée"))
    }

    pub fn outbox_get(&self, id: i64) -> Result<Option<OutboxItem>> {
        Ok(self
            .conn
            .prepare_cached(&format!("SELECT {ITEM_COLUMNS} FROM connector_outbox WHERE id = ?1"))?
            .query_row([id], item)
            .optional()?)
    }

    /// Modifications en attente d'un connecteur, dans l'ordre où elles ont été faites.
    pub fn outbox_list(&self, connector: &str) -> Result<Vec<OutboxItem>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT {ITEM_COLUMNS} FROM connector_outbox WHERE connector = ?1 ORDER BY id"
        ))?;
        let rows = stmt.query_map([connector], item)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Résultat d'un essai d'envoi : nouvel état, erreur et valeurs du serveur (conflit).
    pub fn outbox_mark(
        &self,
        id: i64,
        status: OutboxStatus,
        error: Option<&Value>,
        server: Option<&Value>,
        now: DateTime<Utc>,
    ) -> Result<()> {
        self.conn.execute(
            "UPDATE connector_outbox SET status = ?2, attempts = attempts + 1, error = ?3, server = ?4,
                 updated_at = ?5 WHERE id = ?1",
            params![
                id,
                status.as_str(),
                error.map(Value::to_string),
                server.map(Value::to_string),
                now.to_rfc3339()
            ],
        )?;
        Ok(())
    }

    /// Remplace ce qui reste à envoyer (une partie a pu l'être) ; la modification redevient en
    /// attente.
    pub fn outbox_replace(&self, id: i64, input: &Value, base: Option<&Value>, now: DateTime<Utc>) -> Result<()> {
        self.conn.execute(
            "UPDATE connector_outbox SET input = ?2, base = ?3, status = 'pending', error = NULL, server = NULL,
                 updated_at = ?4 WHERE id = ?1",
            params![id, input.to_string(), base.map(Value::to_string), now.to_rfc3339()],
        )?;
        Ok(())
    }

    /// Retire une modification envoyée, ou abandonnée par l'utilisateur.
    pub fn outbox_remove(&self, id: i64) -> Result<bool> {
        Ok(self.conn.execute("DELETE FROM connector_outbox WHERE id = ?1", [id])? > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;
    use serde_json::json;

    #[test]
    fn reponses_gardees_par_compte_les_plus_anciennes_partent() {
        let store = SqliteStore::open_in_memory().unwrap();
        let t0 = Utc::now();
        store.cache_put("github", "moi", "issues:a", &json!([1]), t0).unwrap();
        store
            .cache_put("github", "moi", "issues:a", &json!([1, 2]), t0)
            .unwrap();
        store.cache_put("github", "autre", "issues:a", &json!([9]), t0).unwrap();
        assert_eq!(
            store.cache_get("github", "moi", "issues:a").unwrap().unwrap().value,
            json!([1, 2])
        );
        assert!(store.cache_get("github", "moi", "absent").unwrap().is_none());
        for i in 0..CACHE_LIMIT {
            store
                .cache_put(
                    "github",
                    "moi",
                    &format!("k{i}"),
                    &json!(i),
                    t0 + Duration::seconds(i as i64 + 1),
                )
                .unwrap();
        }
        // La plus ancienne est partie ; l'autre compte n'est pas touché.
        assert!(store.cache_get("github", "moi", "issues:a").unwrap().is_none());
        assert!(store.cache_get("github", "moi", "k0").unwrap().is_some());
        assert!(store.cache_get("github", "autre", "issues:a").unwrap().is_some());
        assert_eq!(store.cache_forget("github", Some("autre")).unwrap(), 1);
        assert_eq!(store.cache_accounts("github").unwrap(), ["moi"]);
    }

    #[test]
    fn file_des_modifications_dans_l_ordre_jamais_perdue() {
        let store = SqliteStore::open_in_memory().unwrap();
        let now = Utc::now();
        let a = store
            .outbox_push(
                "github",
                "moi",
                "update_issue",
                &json!({ "repo": "o/r", "number": 1, "title": "Nouveau" }),
                Some(&json!({ "title": "Ancien" })),
                now,
            )
            .unwrap();
        let b = store
            .outbox_push("github", "moi", "comment_issue", &json!({ "body": "Vu" }), None, now)
            .unwrap();
        assert_eq!(a.status, OutboxStatus::Pending);
        assert_eq!(
            store
                .outbox_list("github")
                .unwrap()
                .iter()
                .map(|i| i.id)
                .collect::<Vec<_>>(),
            [a.id, b.id]
        );
        assert!(store.outbox_list("jira").unwrap().is_empty());

        store
            .outbox_mark(
                a.id,
                OutboxStatus::Conflict,
                None,
                Some(&json!({ "title": "Autre" })),
                now,
            )
            .unwrap();
        let conflict = store.outbox_get(a.id).unwrap().unwrap();
        assert_eq!((conflict.status, conflict.attempts), (OutboxStatus::Conflict, 1));
        assert_eq!(conflict.server, Some(json!({ "title": "Autre" })));

        store
            .outbox_replace(
                a.id,
                &json!({ "repo": "o/r", "number": 1, "state": "closed" }),
                None,
                now,
            )
            .unwrap();
        let replaced = store.outbox_get(a.id).unwrap().unwrap();
        assert_eq!(
            (replaced.status, replaced.server, replaced.base),
            (OutboxStatus::Pending, None, None)
        );
        assert!(store.outbox_remove(b.id).unwrap());
        assert!(!store.outbox_remove(b.id).unwrap());
    }
}
