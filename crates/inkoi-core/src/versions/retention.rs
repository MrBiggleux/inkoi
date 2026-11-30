//! Versions automatiques et conservation (V1.2, ADR 0018 §2 et §3).
//!
//! - **Au fil de l'édition** : avant une écriture (contenu, titre, icône, saisie de l'éditeur,
//!   contenu d'une ligne), une version de l'état d'avant si la page n'en a aucune depuis
//!   [`AUTO_EVERY_MINUTES`] minutes : la première écriture d'une séance est rattrapable, puis au
//!   plus une version toutes les 10 minutes tant que l'on écrit. Jamais une par frappe.
//! - **Avant une opération risquée** : import par-dessus une page, mise à jour reçue d'un autre
//!   appareil qui retire beaucoup de contenu ([`SHRINK`]) ou une image tenue dans le contenu
//!   (page allégée ailleurs, ADR 0020 §5) ; l'interface demande les siennes
//!   (« Mettre en forme », « Traduire la page », relecture acceptée en bloc).
//! - **Éclaircissement** (`thin_versions`), page par page, en tâche de fond : tout sur 24 h, une
//!   par heure sur 7 jours, une par jour sur 30 jours, une par semaine ensuite, jusqu'à la durée
//!   choisie ; les versions nommées ne partent jamais seules.
//! - **Budget de place** (`trim_versions_to_budget`) : au-delà, les versions « avant une
//!   conversion » (« Alléger les pages », ADR 0020) partent d'abord, les plus anciennes en
//!   premier ; l'historique des autres pages n'est touché qu'ensuite, par ses versions non
//!   nommées les plus anciennes (décision de l'auteur du 30 novembre 2026). La date en est gardée
//!   pour Réglages › Données.
//!
//! Tout cela ne touche que l'écrivain de l'application, qui l'active
//! ([`SqliteStore::set_auto_versions`]) : tests, outils et lecteurs n'en créent pas.

use std::collections::HashSet;
use std::sync::atomic::Ordering;

use chrono::{DateTime, Datelike, Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::VersionOrigin;
use crate::error::{CoreError, Result};
use crate::store::SqliteStore;

/// Une version automatique au plus par page dans cet intervalle (minutes).
pub const AUTO_EVERY_MINUTES: i64 = 10;

/// Mise à jour reçue qui « retire beaucoup » : le contenu perd plus de 40 % de sa taille, et il
/// en avait au moins [`SHRINK_FROM`] octets (une page presque vide n'en a pas besoin).
const SHRINK: f64 = 0.6;
const SHRINK_FROM: u64 = 2_048;

/// Début d'une image tenue dans le contenu d'une page, tel qu'il s'écrit dans son JSON.
const EMBEDDED_IMAGE: &str = crate::lighten::EMBEDDED_SRC;

/// Réglage de conservation (`versions.retention`), par appareil.
pub const POLICY_KEY: &str = "versions.retention";
/// Dernière fois que le budget de place a obligé à retirer des versions.
const BUDGET_REACHED_KEY: &str = "versions.budgetReachedAt";

/// Durée de conservation des versions automatiques et budget de place.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct VersionPolicy {
    /// Au-delà, plus aucune version automatique (jours ; 0 : toujours gardées).
    pub horizon_days: u32,
    /// Place prise au plus par les versions (Mo).
    pub budget_mb: u32,
}

impl Default for VersionPolicy {
    fn default() -> Self {
        // ADR 0018, décisions prises à l'acceptation : un an, 1 Go.
        VersionPolicy {
            horizon_days: 365,
            budget_mb: 1_024,
        }
    }
}

/// Place prise par les versions, pour Réglages › Données.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct VersionsUsage {
    #[cfg_attr(test, ts(type = "number"))]
    pub bytes: u64,
    #[cfg_attr(test, ts(type = "number"))]
    pub versions: u64,
    pub policy: VersionPolicy,
    /// Dernière fois que le budget a obligé à retirer des versions (ISO 8601).
    pub budget_reached_at: Option<String>,
}

/// Ce que le budget a retiré, et s'il reste dépassé (versions nommées trop lourdes).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TrimReport {
    pub removed: usize,
    /// Dont versions « avant une conversion », parties les premières.
    pub before_convert: usize,
    pub over_budget: bool,
}

/// Période dans laquelle une version ne garde qu'une représentante (la plus récente).
fn bucket(created: DateTime<Utc>, now: DateTime<Utc>, horizon_days: u32) -> Option<String> {
    let age = now - created;
    if age <= Duration::hours(24) {
        // Tout ce qui a moins d'un jour reste : une période par version.
        return Some(format!("all:{}", created.timestamp_millis()));
    }
    if horizon_days > 0 && age > Duration::days(i64::from(horizon_days)) {
        return None;
    }
    Some(if age <= Duration::days(7) {
        created.format("h:%Y-%m-%dT%H").to_string()
    } else if age <= Duration::days(30) {
        created.format("d:%Y-%m-%d").to_string()
    } else {
        let week = created.iso_week();
        format!("w:{}-{}", week.year(), week.week())
    })
}

impl SqliteStore {
    /// Active (application) ou coupe (défaut) les versions automatiques de cette connexion.
    pub fn set_auto_versions(&self, on: bool) {
        self.auto_versions.store(on, Ordering::Relaxed);
    }

    pub(crate) fn auto_versions_on(&self) -> bool {
        !self.is_reader() && self.auto_versions.load(Ordering::Relaxed)
    }

    /// Version de l'état d'avant une écriture, si la page n'en a pas depuis 10 minutes. Une page
    /// jamais écrite depuis sa création n'en a pas besoin (rien à rattraper).
    pub(crate) fn auto_version(&self, page_id: &str) -> Result<()> {
        if !self.auto_versions_on() {
            return Ok(());
        }
        let page: Option<(String, String)> = self
            .conn
            .query_row(
                "SELECT created_at, updated_at FROM pages WHERE id = ?1",
                [page_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((created, updated)) = page else {
            return Ok(());
        };
        if created == updated {
            return Ok(());
        }
        let last: Option<String> = self
            .conn
            .query_row(
                "SELECT created_at FROM page_versions WHERE page_id = ?1 ORDER BY created_at DESC LIMIT 1",
                [page_id],
                |r| r.get(0),
            )
            .optional()?;
        let recent = last
            .and_then(|l| DateTime::parse_from_rfc3339(&l).ok())
            .is_some_and(|l| Utc::now() - l.with_timezone(&Utc) < Duration::minutes(AUTO_EVERY_MINUTES));
        if recent {
            return Ok(());
        }
        self.create_version(page_id, VersionOrigin::Auto, None).map(|_| ())
    }

    /// Version d'avant une opération risquée (import par-dessus une page…), si les versions
    /// automatiques sont actives. Page absente : rien.
    pub fn version_before(&self, page_id: &str, origin: VersionOrigin) -> Result<()> {
        if !self.auto_versions_on() {
            return Ok(());
        }
        match self.create_version(page_id, origin, None) {
            Ok(_) | Err(CoreError::PageNotFound(_)) => Ok(()),
            Err(e) => Err(e),
        }
    }

    /// Version d'avant une mise à jour reçue qui retire beaucoup de contenu, ou une image tenue
    /// dans le contenu (`incoming` : le nouveau contenu, en JSON).
    pub(crate) fn version_before_shrink(&self, page_id: &str, incoming: &str, origin: VersionOrigin) -> Result<()> {
        if !self.auto_versions_on() {
            return Ok(());
        }
        let current: Option<(i64, bool)> = self
            .conn
            .query_row(
                "SELECT length(content)
                      + (SELECT coalesce(sum(length(data) + coalesce(length(content), 0)), 0)
                         FROM db_rows WHERE page_id = ?1)
                      + (SELECT coalesce(sum(length(meta) + length(strokes)), 0)
                         FROM notebook_pages WHERE notebook_id = ?1),
                        instr(content, ?2) > 0
                        OR EXISTS (SELECT 1 FROM db_rows WHERE page_id = ?1 AND instr(content, ?2) > 0)
                 FROM pages WHERE id = ?1",
                params![page_id, EMBEDDED_IMAGE],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((current, embedded)) = current.map(|(size, embedded)| (size.max(0) as u64, embedded)) else {
            return Ok(());
        };
        let shrinks = current >= SHRINK_FROM && (incoming.len() as f64) < current as f64 * SHRINK;
        if shrinks || (embedded && self.drops_embedded_image(page_id, incoming)?) {
            self.version_before(page_id, origin)?;
        }
        Ok(())
    }

    /// La mise à jour reçue retire-t-elle une image que la page tient dans son contenu ? C'est ce
    /// que fait « Alléger les pages » sur un autre appareil (ADR 0020 §5) : l'image devient un
    /// fichier, qui arrive à part. Appelée seulement pour une page qui en porte une ; les textes
    /// enregistrés (page, puis lignes d'une base qui en portent) sont comptés tels quels, sans
    /// être décodés.
    fn drops_embedded_image(&self, page_id: &str, incoming: &str) -> Result<bool> {
        let count = |text: &str| text.matches(EMBEDDED_IMAGE).count();
        let page: Option<String> = self
            .conn
            .query_row(
                "SELECT content FROM pages WHERE id = ?1 AND instr(content, ?2) > 0",
                params![page_id, EMBEDDED_IMAGE],
                |r| r.get(0),
            )
            .optional()?;
        let mut current = page.as_deref().map_or(0, count);
        let mut stmt = self
            .conn
            .prepare_cached("SELECT content FROM db_rows WHERE page_id = ?1 AND instr(content, ?2) > 0")?;
        let rows = stmt.query_map(params![page_id, EMBEDDED_IMAGE], |r| r.get::<_, String>(0))?;
        for row in rows {
            current += count(&row?);
        }
        Ok(count(incoming) < current)
    }

    /// Réglage de conservation, valeurs ramenées dans des bornes raisonnables.
    pub fn version_policy(&self) -> Result<VersionPolicy> {
        let mut policy: VersionPolicy = self
            .get_setting(POLICY_KEY)?
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        policy.budget_mb = policy.budget_mb.clamp(1, 100_000);
        Ok(policy)
    }

    /// Pages qui ont des versions (tâche de fond : une page à la fois).
    pub fn pages_with_versions(&self) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare("SELECT DISTINCT page_id FROM page_versions")?;
        let rows = stmt.query_map([], |r| r.get(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Éclaircit les versions d'une page selon la conservation ; rend le nombre retiré.
    pub fn thin_versions(&self, page_id: &str, now: DateTime<Utc>) -> Result<usize> {
        let policy = self.version_policy()?;
        let versions: Vec<(String, String, bool)> = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT id, created_at, pinned FROM page_versions WHERE page_id = ?1 ORDER BY created_at DESC",
            )?;
            let rows = stmt.query_map([page_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut seen = HashSet::new();
        let mut removed = 0;
        for (id, created, pinned) in versions {
            if pinned {
                continue;
            }
            let Ok(created) = DateTime::parse_from_rfc3339(&created) else {
                continue;
            };
            // La plus récente de chaque période reste ; les autres partent.
            let keep = bucket(created.with_timezone(&Utc), now, policy.horizon_days).is_some_and(|b| seen.insert(b));
            if !keep {
                self.delete_version(&id)?;
                removed += 1;
            }
        }
        Ok(removed)
    }

    /// Retire des versions non nommées tant que le budget est dépassé, au plus `max` à la fois (la
    /// tâche de fond rappelle tant qu'il en reste à retirer).
    ///
    /// Ordre (ADR 0018 §3, décision du 30 novembre 2026) : d'abord les versions « avant une
    /// conversion », les plus anciennes en premier ; ensuite seulement les autres, les plus
    /// anciennes en premier. Alléger des pages lourdes ne coûte donc leur historique aux autres
    /// pages que si cet historique dépassait déjà le budget à lui seul.
    pub fn trim_versions_to_budget(&self, now: DateTime<Utc>, max: usize) -> Result<TrimReport> {
        self.trim_versions(now, max, false)
    }

    /// Le même, borné aux versions « avant une conversion » : appelé par « Alléger les pages »
    /// après chaque page, pour dire dans son compte rendu combien ont dû partir. Les autres
    /// versions restent à l'entretien.
    pub(crate) fn trim_before_convert_to_budget(&self, now: DateTime<Utc>) -> Result<usize> {
        Ok(self.trim_versions(now, usize::MAX, true)?.before_convert)
    }

    fn trim_versions(&self, now: DateTime<Utc>, max: usize, before_convert_only: bool) -> Result<TrimReport> {
        let budget = u64::from(self.version_policy()?.budget_mb) * 1_000_000;
        let before_convert = VersionOrigin::BeforeConvert.as_str();
        let mut report = TrimReport::default();
        while self.versions_size()? > budget {
            if report.removed >= max {
                return Ok(report);
            }
            let next: Option<(String, String)> = self
                .conn
                .query_row(
                    "SELECT id, origin FROM page_versions
                     WHERE pinned = 0 AND (?2 = 0 OR origin = ?1)
                     ORDER BY origin <> ?1, created_at LIMIT 1",
                    params![before_convert, before_convert_only],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;
            let Some((id, origin)) = next else {
                // Plus rien à retirer ici ; l'entretien dira si le budget reste dépassé.
                report.over_budget = !before_convert_only;
                break;
            };
            self.delete_version(&id)?;
            report.removed += 1;
            if origin == before_convert {
                report.before_convert += 1;
            }
        }
        if report.removed > 0 || report.over_budget {
            self.set_setting(BUDGET_REACHED_KEY, &json!(now.to_rfc3339()))?;
        }
        Ok(report)
    }

    /// Place encore libre dans le budget des versions, en octets.
    pub(crate) fn versions_budget_left(&self) -> Result<u64> {
        let budget = u64::from(self.version_policy()?.budget_mb) * 1_000_000;
        Ok(budget.saturating_sub(self.versions_size()?))
    }

    /// Place prise, nombre de versions et réglage, pour Réglages › Données.
    pub fn versions_usage(&self) -> Result<VersionsUsage> {
        let versions: i64 = self
            .conn
            .query_row("SELECT count(*) FROM page_versions", [], |r| r.get(0))?;
        Ok(VersionsUsage {
            bytes: self.versions_size()?,
            versions: versions.max(0) as u64,
            policy: self.version_policy()?,
            budget_reached_at: self
                .get_setting(BUDGET_REACHED_KEY)?
                .and_then(|v| v.as_str().map(str::to_owned)),
        })
    }

    /// Date de création d'une version (tests de l'éclaircissement).
    #[cfg(test)]
    pub(crate) fn backdate_version(&self, id: &str, created: DateTime<Utc>) -> Result<()> {
        self.conn.execute(
            "UPDATE page_versions SET created_at = ?2 WHERE id = ?1",
            rusqlite::params![id, created.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, Page, PageKind, PagePatch};
    use serde_json::{json, Value};

    fn doc(text: &str) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
    }

    fn page(store: &SqliteStore) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Notes".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    fn write(store: &SqliteStore, id: &str, text: &str) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(doc(text)),
                    ..PagePatch::default()
                },
            )
            .unwrap();
    }

    #[test]
    fn automatic_versions_come_before_a_session_then_every_ten_minutes_at_most() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = page(&store);
        // Coupées par défaut (tests, outils).
        write(&store, &id, "un");
        write(&store, &id, "deux");
        assert!(store.list_versions(&id).unwrap().is_empty());

        store.set_auto_versions(true);
        write(&store, &id, "trois");
        // L'état d'avant la séance est gardé, une seule fois même à chaque écriture.
        write(&store, &id, "quatre");
        write(&store, &id, "cinq");
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].origin, VersionOrigin::Auto);
        assert_eq!(store.get_version(&versions[0].id).unwrap().page.content, doc("deux"));

        // Dix minutes plus tard (ou une nouvelle séance) : une de plus.
        store
            .backdate_version(&versions[0].id, Utc::now() - Duration::minutes(11))
            .unwrap();
        write(&store, &id, "six");
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), 2);
        assert_eq!(store.get_version(&versions[0].id).unwrap().page.content, doc("cinq"));

        // Une page neuve, jamais écrite : rien à rattraper.
        let fresh = page(&store);
        write(&store, &fresh, "premier texte");
        assert!(store.list_versions(&fresh).unwrap().is_empty());
    }

    #[test]
    fn an_update_that_removes_much_is_preceded_by_a_version() {
        let store = SqliteStore::open_in_memory().unwrap();
        store.set_auto_versions(true);
        let id = page(&store);
        let long = "Une phrase assez longue pour peser. ".repeat(100);
        write(&store, &id, &long);
        let mut received: Page = store.get_page(&id).unwrap();
        // Une petite modification reçue : aucune version de plus.
        let count = store.list_versions(&id).unwrap().len();
        received.content = doc(&format!("{long}!"));
        store.import_page(&received).unwrap();
        assert_eq!(store.list_versions(&id).unwrap().len(), count);
        // La page vidée sur un autre appareil : l'état d'avant est gardé.
        received.content = doc("presque rien");
        store.import_page(&received).unwrap();
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions[0].origin, VersionOrigin::BeforeSync);
        assert!(store
            .get_version(&versions[0].id)
            .unwrap()
            .page
            .content
            .to_string()
            .contains("assez longue"));
    }

    #[test]
    fn thinning_keeps_one_version_per_period_and_named_ones() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = page(&store);
        // Instant fixe : deux versions d'un même test ne tombent pas de part et d'autre d'une heure.
        let now = DateTime::parse_from_rfc3339("2026-11-25T12:30:00Z")
            .unwrap()
            .with_timezone(&Utc);
        let ages = [
            // Dernières 24 h : toutes gardées.
            Duration::hours(1),
            Duration::hours(2),
            Duration::hours(3),
            // Il y a deux jours, dans la même heure : une seule.
            Duration::days(2),
            Duration::days(2) + Duration::minutes(5),
            // Il y a dix jours, le même jour : une seule.
            Duration::days(10),
            Duration::days(10) + Duration::minutes(30),
            // Il y a deux mois, la même semaine : une seule.
            Duration::days(60),
            Duration::days(60) + Duration::minutes(10),
            // Au-delà d'un an : partie.
            Duration::days(400),
        ];
        let mut ids = Vec::new();
        for (i, age) in ages.iter().enumerate() {
            write(&store, &id, &format!("état {i}"));
            let version = store.create_version(&id, VersionOrigin::Auto, None).unwrap();
            store.backdate_version(&version.id, now - *age).unwrap();
            ids.push(version.id);
        }
        // Nommée, très ancienne : jamais retirée seule.
        write(&store, &id, "nommée");
        let named = store
            .create_version(&id, VersionOrigin::Manual, Some("Avant le départ"))
            .unwrap();
        store.backdate_version(&named.id, now - Duration::days(500)).unwrap();

        assert_eq!(store.thin_versions(&id, now).unwrap(), 4);
        let kept: Vec<String> = store.list_versions(&id).unwrap().into_iter().map(|v| v.id).collect();
        // La plus récente de chaque période reste.
        for i in [0, 1, 2, 3, 5, 7] {
            assert!(kept.contains(&ids[i]), "version {i} gardée");
        }
        for i in [4, 6, 8, 9] {
            assert!(!kept.contains(&ids[i]), "version {i} retirée");
        }
        assert!(kept.contains(&named.id));
        // Plus rien à retirer la fois suivante.
        assert_eq!(store.thin_versions(&id, now).unwrap(), 0);

        // « Toujours » : rien ne part à cause de l'âge.
        store
            .set_setting(POLICY_KEY, &json!({ "horizonDays": 0, "budgetMb": 1024 }))
            .unwrap();
        write(&store, &id, "très vieille");
        let old = store.create_version(&id, VersionOrigin::Auto, None).unwrap();
        store.backdate_version(&old.id, now - Duration::days(900)).unwrap();
        assert_eq!(store.thin_versions(&id, now).unwrap(), 0);
    }

    #[test]
    fn the_budget_removes_the_oldest_unnamed_versions_first() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .set_setting(POLICY_KEY, &json!({ "horizonDays": 365, "budgetMb": 1 }))
            .unwrap();
        let id = page(&store);
        let now = Utc::now();
        // Texte peu compressible, environ 600 ko par version.
        let noise = |seed: u64| -> String {
            let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            (0..600_000)
                .map(|_| {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                    char::from(b'!' + ((x >> 33) % 90) as u8)
                })
                .collect()
        };
        let mut ids = Vec::new();
        for i in 0..3u64 {
            write(&store, &id, &noise(i));
            let version = store.create_version(&id, VersionOrigin::Auto, None).unwrap();
            store
                .backdate_version(&version.id, now - Duration::hours(3 - i as i64))
                .unwrap();
            ids.push(version.id);
        }
        store.label_version(&ids[0], Some("Gardée")).unwrap();
        assert!(store.versions_size().unwrap() > 1_000_000);
        let report = store.trim_versions_to_budget(now, 100).unwrap();
        // Les non nommées partent, la plus ancienne d'abord ; la nommée reste.
        assert_eq!(
            report,
            TrimReport {
                removed: 2,
                before_convert: 0,
                over_budget: false
            }
        );
        let kept: Vec<String> = store.list_versions(&id).unwrap().into_iter().map(|v| v.id).collect();
        assert_eq!(kept, [ids[0].clone()]);
        let usage = store.versions_usage().unwrap();
        assert_eq!(usage.versions, 1);
        assert_eq!(usage.policy.budget_mb, 1);
        assert!(usage.budget_reached_at.is_some());
    }

    /// Budget dépassé après un allègement (ADR 0018 §3, décision du 30 novembre 2026) : les
    /// versions « avant une conversion » partent d'abord, les plus anciennes en premier, même
    /// plus récentes que le reste ; l'historique des autres pages reste entier. Il n'est touché
    /// qu'ensuite, par ses versions les plus anciennes. Une version nommée ne part jamais.
    #[test]
    fn the_budget_removes_versions_kept_before_a_conversion_before_any_other() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .set_setting(POLICY_KEY, &json!({ "horizonDays": 365, "budgetMb": 1 }))
            .unwrap();
        let now = Utc::now();
        // Texte peu compressible. Une version pèse entre 0,37 et 0,46 Mo selon la bibliothèque de
        // compression de la compilation : deux tiennent dans 1 Mo, trois non, dans tous les cas.
        let noise = |seed: u64, len: usize| -> String {
            let mut x = seed.wrapping_mul(6364136223846793005).wrapping_add(1);
            (0..len)
                .map(|_| {
                    x = x.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                    char::from(b'!' + ((x >> 33) % 90) as u8)
                })
                .collect()
        };
        let version = |seed: u64, len: usize, origin: VersionOrigin, hours_ago: i64| {
            let id = page(&store);
            write(&store, &id, &noise(seed, len));
            let version = store.create_version(&id, origin, None).unwrap();
            store
                .backdate_version(&version.id, now - Duration::hours(hours_ago))
                .unwrap();
            version.id
        };
        let heavy = 440_000;
        // Une page ordinaire, dont la version est la plus ancienne de toutes.
        let ordinary = version(1, heavy, VersionOrigin::Auto, 90);
        // Deux pages allégées ensuite, et une version d'avant nommée (légère : elle ne pèse rien
        // dans le compte).
        let older = version(10, heavy, VersionOrigin::BeforeConvert, 9);
        let newer = version(11, heavy, VersionOrigin::BeforeConvert, 8);
        let named = version(20, 100, VersionOrigin::BeforeConvert, 10);
        store.label_version(&named, Some("À garder")).unwrap();
        let left = |ids: &[&String]| -> Vec<bool> { ids.iter().map(|id| store.get_version(id).is_ok()).collect() };
        let single = store.versions_size().unwrap() / 3;
        assert!((340_000..500_000).contains(&single), "{single} octets par version");

        // Passage borné aux versions d'avant (celui de l'action) : la plus ancienne des deux part,
        // bien que la version de la page ordinaire soit plus ancienne encore.
        assert_eq!(store.trim_before_convert_to_budget(now).unwrap(), 1);
        assert_eq!(left(&[&ordinary, &older, &newer, &named]), [true, false, true, true]);
        assert!(store.versions_usage().unwrap().budget_reached_at.is_some());
        // L'entretien n'a plus rien à retirer : le budget tient.
        assert_eq!(store.trim_versions_to_budget(now, 100).unwrap(), TrimReport::default());

        // Deux autres pages ordinaires : le budget est de nouveau dépassé. La version d'avant qui
        // restait part la première, bien qu'elle soit la plus récente de toutes ; ensuite
        // seulement l'historique des autres pages, la plus ancienne d'abord.
        let second = version(2, heavy, VersionOrigin::Auto, 70);
        let third = version(3, heavy, VersionOrigin::Auto, 60);
        let report = store.trim_versions_to_budget(now, 100).unwrap();
        assert_eq!(
            report,
            TrimReport {
                removed: 2,
                before_convert: 1,
                over_budget: false
            }
        );
        assert_eq!(
            left(&[&ordinary, &newer, &second, &third, &named]),
            [false, false, true, true, true]
        );
        // Borné aux versions d'avant, un passage ne touche jamais aux autres.
        let fourth = version(4, heavy, VersionOrigin::Auto, 50);
        assert_eq!(store.trim_before_convert_to_budget(now).unwrap(), 0);
        assert_eq!(left(&[&second, &third, &fourth, &named]), [true; 4]);
    }
}
