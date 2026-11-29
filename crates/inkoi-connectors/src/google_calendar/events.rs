//! Évènements gardés en cache local et lus dans une fenêtre de dates.
//!
//! Google renvoie les évènements dans `events.list` (`singleEvents=true` : chaque occurrence
//! d'un évènement récurrent est un évènement). Le cache garde par agenda le `nextSyncToken`,
//! les évènements et le compte qui les a lus ; une synchronisation incrémentale n'apporte que
//! les changements, dont les suppressions (`status: "cancelled"`). Un agenda visible depuis
//! plusieurs comptes n'a qu'une entrée : il n'est lu et affiché qu'une fois.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, Local, NaiveDate, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Évènement tel que gardé en cache (sans secret, lisible hors ligne).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedEvent {
    pub id: String,
    /// Évènement récurrent dont c'est une occurrence (`recurringEventId`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub series: Option<String>,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub location: Option<String>,
    /// Lien vers l'évènement dans Google Agenda.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// RFC 3339 (`2026-11-02T09:00:00+01:00`) ou date seule pour la journée entière.
    pub start: String,
    /// Fin exclusive, même format (journée entière : le lendemain du dernier jour).
    pub end: String,
    #[serde(default)]
    pub all_day: bool,
    /// Rappels « popup » de l'évènement, en minutes avant le début ; `None` : ceux de l'agenda.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminders: Option<Vec<u32>>,
    #[serde(default)]
    pub tentative: bool,
}

fn legacy_account() -> String {
    super::config::LEGACY_ACCOUNT_ID.to_owned()
}

/// Cache d'un agenda, lu par l'un des comptes qui l'affichent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarCache {
    /// Compte qui a lu ces évènements : le `syncToken` n'est rejoué qu'avec lui. Un cache
    /// d'une version à un seul compte ne le dit pas : c'est le compte repris de cette version.
    #[serde(default = "legacy_account")]
    pub account: String,
    #[serde(default)]
    pub sync_token: Option<String>,
    /// Rappels par défaut de l'agenda (`defaultReminders`, méthode `popup`).
    #[serde(default)]
    pub default_reminders: Vec<u32>,
    #[serde(default)]
    pub events: Vec<CachedEvent>,
}

impl CalendarCache {
    /// Cache vide, à remplir par une synchronisation complète depuis ce compte.
    pub fn empty(account: &str) -> Self {
        Self {
            account: account.to_owned(),
            sync_token: None,
            default_reminders: Vec::new(),
            events: Vec::new(),
        }
    }

    /// Le compte qui a lu ce cache n'existe plus : les évènements restent lisibles, mais plus
    /// aucun compte ne peut reprendre ce cache à son nom ni rejouer son `syncToken`.
    pub fn forget_reader(&mut self) {
        self.account.clear();
        self.sync_token = None;
    }

    /// Rappels d'un évènement de ce cache : les siens, sinon ceux de l'agenda.
    pub fn reminders_of(&self, event: &CachedEvent) -> Vec<u32> {
        event
            .reminders
            .clone()
            .unwrap_or_else(|| self.default_reminders.clone())
    }
}

/// Un agenda vient d'être relu par un autre compte que celui qui tenait son cache. Les rappels
/// sont propres à chaque compte (ceux de l'évènement comme ceux par défaut de l'agenda) : les
/// minutes peuvent donc changer d'un lecteur à l'autre, et avec elles la clé d'un rappel côté
/// interface (`google:<évènement>:<début>:<minutes>`). Sans précaution, un évènement dont le
/// rappel a déjà sonné ressonnerait.
///
/// Pour chaque évènement connu des deux lectures dont les rappels diffèrent : si l'un d'eux
/// (ancien ou nouveau) est déjà échu, l'évènement garde les rappels de l'ancien lecteur, tels
/// qu'ils étaient avant le changement. Les évènements dont aucun rappel n'est encore échu
/// prennent ceux du nouveau lecteur : rien n'a sonné, rien ne peut ressonner.
pub fn keep_due_reminders(entry: &mut CalendarCache, previous: &CalendarCache, now: DateTime<Utc>) {
    let before: std::collections::HashMap<&str, &CachedEvent> =
        previous.events.iter().map(|e| (e.id.as_str(), e)).collect();
    let defaults = entry.default_reminders.clone();
    for event in &mut entry.events {
        let Some(old) = before.get(event.id.as_str()) else {
            continue;
        };
        let kept = previous.reminders_of(old);
        let read = event.reminders.clone().unwrap_or_else(|| defaults.clone());
        if kept == read {
            continue;
        }
        let Some(start) = instant(&event.start) else {
            continue;
        };
        let due = |minutes: &u32| start - Duration::minutes(i64::from(*minutes)) <= now;
        if kept.iter().chain(&read).any(due) {
            event.reminders = Some(kept);
        }
    }
}

/// Cache d'une adresse iCal : le fichier est relu en entier, sauf s'il n'a pas changé (ETag).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedCache {
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub events: Vec<CachedEvent>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cache {
    #[serde(default)]
    pub calendars: BTreeMap<String, CalendarCache>,
    #[serde(default)]
    pub feeds: BTreeMap<String, FeedCache>,
    /// Dernière synchronisation réussie (RFC 3339).
    #[serde(default)]
    pub last_sync: Option<String>,
}

/// Évènement présenté à l'interface : agenda, couleur et rappels résolus.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEvent {
    /// Unique entre agendas : `google:<agenda>:<évènement>` ou `ical:<adresse>:<évènement>`.
    /// Le compte n'y figure pas : l'identifiant, donc la clé des rappels, reste le même quel
    /// que soit le compte qui lit l'agenda.
    pub id: String,
    pub source: &'static str,
    /// Compte qui affiche l'agenda (identifiant et adresse), pour l'affichage ; `None` pour
    /// une adresse iCal.
    pub account_id: Option<String>,
    pub account_email: Option<String>,
    pub calendar_id: String,
    pub calendar_name: String,
    pub color: Option<String>,
    pub title: String,
    pub location: Option<String>,
    pub url: Option<String>,
    pub start: String,
    pub end: String,
    pub all_day: bool,
    /// Minutes avant le début, du plus tôt au plus tard.
    pub reminders: Vec<u32>,
    pub tentative: bool,
}

/// Instant d'une date de l'API : RFC 3339, ou minuit local pour une date seule.
pub fn instant(value: &str) -> Option<DateTime<Utc>> {
    if let Ok(time) = DateTime::parse_from_rfc3339(value) {
        return Some(time.with_timezone(&Utc));
    }
    let date = NaiveDate::parse_from_str(value, "%Y-%m-%d").ok()?;
    Local
        .from_local_datetime(&date.and_hms_opt(0, 0, 0)?)
        .earliest()
        .map(|t| t.with_timezone(&Utc))
}

/// Minutes des rappels « popup » d'une liste Google (`overrides`, `defaultReminders`).
pub fn popup_minutes(list: &Value) -> Vec<u32> {
    let mut minutes: Vec<u32> = list
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["method"].as_str() == Some("popup"))
        .filter_map(|r| r["minutes"].as_u64())
        .map(|m| m.min(40_320) as u32)
        .collect();
    minutes.sort_unstable_by(|a, b| b.cmp(a));
    minutes.dedup();
    minutes
}

/// Changement apporté par un élément de `events.list`.
#[derive(Debug, PartialEq)]
pub enum Change {
    Upsert(CachedEvent),
    /// Suppression : l'évènement, ou une série entière (et toutes ses occurrences).
    Remove(String),
}

pub fn change_of(item: &Value) -> Option<Change> {
    let id = item["id"].as_str()?.to_owned();
    if item["status"].as_str() == Some("cancelled") {
        return Some(Change::Remove(id));
    }
    let when = |field: &str| {
        let value = &item[field];
        value["dateTime"]
            .as_str()
            .map(|t| (t.to_owned(), false))
            .or_else(|| value["date"].as_str().map(|d| (d.to_owned(), true)))
    };
    let (start, all_day) = when("start")?;
    let end = when("end").map(|(e, _)| e).unwrap_or_else(|| start.clone());
    let text = |field: &str| {
        item[field]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let reminders = &item["reminders"];
    let reminders = if reminders["useDefault"].as_bool().unwrap_or(true) {
        None
    } else {
        Some(popup_minutes(&reminders["overrides"]))
    };
    Some(Change::Upsert(CachedEvent {
        id,
        series: text("recurringEventId"),
        title: text("summary").unwrap_or_else(|| "(Sans titre)".into()),
        location: text("location"),
        url: text("htmlLink"),
        start,
        end,
        all_day,
        reminders,
        tentative: item["status"].as_str() == Some("tentative"),
    }))
}

/// Applique une page de `events.list` au cache ; renvoie `true` si quelque chose a changé.
pub fn apply(events: &mut Vec<CachedEvent>, items: &[Value]) -> bool {
    let mut changed = false;
    for change in items.iter().filter_map(change_of) {
        match change {
            Change::Remove(id) => {
                let before = events.len();
                events.retain(|e| e.id != id && e.series.as_deref() != Some(id.as_str()));
                changed |= events.len() != before;
            }
            Change::Upsert(event) => match events.iter_mut().find(|e| e.id == event.id) {
                Some(existing) if *existing == event => {}
                Some(existing) => {
                    *existing = event;
                    changed = true;
                }
                None => {
                    events.push(event);
                    changed = true;
                }
            },
        }
    }
    changed
}

/// Oublie les évènements terminés depuis longtemps ; renvoie `true` si le cache a changé.
pub fn prune(events: &mut Vec<CachedEvent>, before: DateTime<Utc>) -> bool {
    let count = events.len();
    events.retain(|e| !matches!(instant(&e.end), Some(end) if end < before));
    events.len() != count
}

/// L'évènement chevauche la fenêtre `[from, to)`.
pub fn overlaps(event: &CachedEvent, from: DateTime<Utc>, to: DateTime<Utc>) -> bool {
    match (instant(&event.start), instant(&event.end)) {
        (Some(start), Some(end)) => start < to && (end > from || (end == start && start >= from)),
        _ => false,
    }
}

/// Début de la fenêtre de la première synchronisation : un mois en arrière.
pub fn initial_window(now: DateTime<Utc>) -> DateTime<Utc> {
    now - Duration::days(30)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn item(id: &str, start: &str, end: &str) -> Value {
        json!({ "id": id, "status": "confirmed", "summary": "Réunion", "htmlLink": "https://www.google.com/calendar/event?eid=x",
                "start": { "dateTime": start }, "end": { "dateTime": end } })
    }

    #[test]
    fn rappels_de_l_evenement_sinon_de_l_agenda() {
        let mut own = item("a", "2026-11-02T09:00:00+01:00", "2026-11-02T10:00:00+01:00");
        own["reminders"] = json!({ "useDefault": false, "overrides": [
            { "method": "email", "minutes": 1440 }, { "method": "popup", "minutes": 10 }, { "method": "popup", "minutes": 30 }
        ]});
        let Some(Change::Upsert(event)) = change_of(&own) else {
            panic!()
        };
        assert_eq!(event.reminders, Some(vec![30, 10]));

        let default = item("b", "2026-11-02T09:00:00+01:00", "2026-11-02T10:00:00+01:00");
        let Some(Change::Upsert(event)) = change_of(&default) else {
            panic!()
        };
        assert_eq!(event.reminders, None);

        // Aucun rappel propre : liste vide, et non ceux de l'agenda.
        let mut none = default.clone();
        none["reminders"] = json!({ "useDefault": false });
        let Some(Change::Upsert(event)) = change_of(&none) else {
            panic!()
        };
        assert_eq!(event.reminders, Some(vec![]));
    }

    #[test]
    fn journee_entiere_et_sans_titre() {
        let all_day = json!({ "id": "c", "start": { "date": "2026-11-11" }, "end": { "date": "2026-11-12" } });
        let Some(Change::Upsert(event)) = change_of(&all_day) else {
            panic!()
        };
        assert!(event.all_day);
        assert_eq!(event.title, "(Sans titre)");
        assert_eq!((event.start.as_str(), event.end.as_str()), ("2026-11-11", "2026-11-12"));
    }

    #[test]
    fn modifications_et_suppressions() {
        let mut events = Vec::new();
        let mut weekly = item("serie_20261102", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z");
        weekly["recurringEventId"] = json!("serie");
        let mut next = item("serie_20261109", "2026-11-09T09:00:00Z", "2026-11-09T10:00:00Z");
        next["recurringEventId"] = json!("serie");
        let single = item("seul", "2026-11-03T14:00:00Z", "2026-11-03T15:00:00Z");
        assert!(apply(&mut events, &[weekly.clone(), next, single.clone()]));
        assert_eq!(events.len(), 3);
        // La même page relue ne change rien.
        assert!(!apply(&mut events, &[weekly, single]));
        // Suppression d'une série : toutes ses occurrences partent.
        assert!(apply(&mut events, &[json!({ "id": "serie", "status": "cancelled" })]));
        assert_eq!(events.iter().map(|e| e.id.as_str()).collect::<Vec<_>>(), ["seul"]);
        assert!(apply(&mut events, &[json!({ "id": "seul", "status": "cancelled" })]));
        assert!(events.is_empty());
    }

    #[test]
    fn fenetre_et_menage() {
        let Some(Change::Upsert(event)) = change_of(&item("a", "2026-11-02T09:00:00Z", "2026-11-02T10:00:00Z")) else {
            panic!()
        };
        let at = |s: &str| DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc);
        assert!(overlaps(&event, at("2026-11-02T00:00:00Z"), at("2026-11-03T00:00:00Z")));
        assert!(overlaps(&event, at("2026-11-02T09:30:00Z"), at("2026-11-02T09:45:00Z")));
        assert!(!overlaps(
            &event,
            at("2026-11-02T10:00:00Z"),
            at("2026-11-03T00:00:00Z")
        ));
        let mut events = vec![event];
        assert!(!prune(&mut events, at("2026-11-01T00:00:00Z")));
        assert!(prune(&mut events, at("2026-12-01T00:00:00Z")));
    }
}
