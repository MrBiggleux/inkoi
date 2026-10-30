//! Lecture d'un agenda au format iCalendar (RFC 5545), pour l'adresse iCal secrète de Google
//! Agenda : repli sans OAuth, en lecture seule.
//!
//! Ce qui est compris : `VEVENT` (titre, lieu, début, fin ou durée, statut), rappels
//! `VALARM` relatifs au début, récurrences `RRULE` courantes (`FREQ` quotidienne à annuelle,
//! `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY` avec ou sans rang, `BYMONTHDAY`), `EXDATE` et
//! occurrences modifiées (`RECURRENCE-ID`). Limite : une heure avec `TZID` est lue dans le
//! fuseau de l'ordinateur (pas de base des fuseaux embarquée) ; les heures UTC (`…Z`), les plus
//! courantes dans les exports de Google, sont exactes.

use std::collections::{HashMap, HashSet};

use chrono::{
    DateTime, Datelike, Duration, Local, Months, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc, Weekday,
};

use super::events::CachedEvent;

/// Garde-fou : périodes d'une récurrence parcourues au plus.
const MAX_PERIODS: u32 = 5_000;

/// Moment d'un évènement : date seule, heure UTC ou heure locale (flottante ou `TZID`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
enum When {
    Date(NaiveDate),
    Utc(NaiveDateTime),
    Local(NaiveDateTime),
}

impl When {
    fn naive(self) -> NaiveDateTime {
        match self {
            When::Date(d) => d.and_time(NaiveTime::MIN),
            When::Utc(t) | When::Local(t) => t,
        }
    }

    fn with_naive(self, t: NaiveDateTime) -> When {
        match self {
            When::Date(_) => When::Date(t.date()),
            When::Utc(_) => When::Utc(t),
            When::Local(_) => When::Local(t),
        }
    }

    fn instant(self) -> DateTime<Utc> {
        match self {
            When::Utc(t) => Utc.from_utc_datetime(&t),
            other => Local
                .from_local_datetime(&other.naive())
                .earliest()
                .map(|t| t.with_timezone(&Utc))
                .unwrap_or_else(|| Utc.from_utc_datetime(&other.naive())),
        }
    }

    fn format(self) -> String {
        match self {
            When::Date(d) => d.format("%Y-%m-%d").to_string(),
            When::Utc(t) => format!("{}Z", t.format("%Y-%m-%dT%H:%M:%S")),
            When::Local(t) => Local
                .from_local_datetime(&t)
                .earliest()
                .map(|t| t.to_rfc3339())
                .unwrap_or_else(|| format!("{}Z", t.format("%Y-%m-%dT%H:%M:%S"))),
        }
    }
}

/// Propriété d'un contenu iCalendar : nom, paramètres, valeur.
struct Property<'a> {
    name: String,
    params: Vec<(String, String)>,
    value: &'a str,
}

impl Property<'_> {
    fn param(&self, name: &str) -> Option<&str> {
        self.params.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

/// Lignes repliées (RFC 5545 §3.1) rassemblées.
fn unfold(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        match line.strip_prefix([' ', '\t']) {
            Some(rest) if !lines.is_empty() => lines.last_mut().unwrap().push_str(rest),
            _ => lines.push(line.to_owned()),
        }
    }
    lines
}

fn property(line: &str) -> Option<Property<'_>> {
    // Le premier « : » hors guillemets sépare le nom et ses paramètres de la valeur.
    let mut quoted = false;
    let colon = line.char_indices().find_map(|(i, c)| match c {
        '"' => {
            quoted = !quoted;
            None
        }
        ':' if !quoted => Some(i),
        _ => None,
    })?;
    let (head, value) = (&line[..colon], &line[colon + 1..]);
    let mut parts = head.split(';');
    let name = parts.next()?.trim().to_ascii_uppercase();
    let params = parts
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| (k.trim().to_ascii_uppercase(), v.trim_matches('"').to_owned()))
        .collect();
    Some(Property { name, params, value })
}

fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n' | 'N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out.trim().to_owned()
}

fn parse_when(value: &str, params: &Property<'_>) -> Option<When> {
    let value = value.trim();
    if params.param("VALUE") == Some("DATE") || value.len() == 8 {
        return NaiveDate::parse_from_str(value, "%Y%m%d").ok().map(When::Date);
    }
    let (text, utc) = match value.strip_suffix('Z') {
        Some(rest) => (rest, true),
        None => (value, false),
    };
    let time = NaiveDateTime::parse_from_str(text, "%Y%m%dT%H%M%S").ok()?;
    Some(if utc { When::Utc(time) } else { When::Local(time) })
}

/// Durée iCalendar (`PT15M`, `-P1DT2H`, `P1W`) en secondes.
fn parse_duration(value: &str) -> Option<i64> {
    let value = value.trim();
    let (sign, rest) = match value.strip_prefix('-') {
        Some(rest) => (-1, rest),
        None => (1, value.strip_prefix('+').unwrap_or(value)),
    };
    let rest = rest.strip_prefix('P')?;
    let (mut total, mut number, mut in_time) = (0i64, String::new(), false);
    for c in rest.chars() {
        match c {
            '0'..='9' => number.push(c),
            'T' => in_time = true,
            unit => {
                let n: i64 = number.parse().ok()?;
                number.clear();
                total += n * match (unit, in_time) {
                    ('W', _) => 7 * 86_400,
                    ('D', _) => 86_400,
                    ('H', true) => 3_600,
                    ('M', true) => 60,
                    ('S', true) => 1,
                    _ => return None,
                };
            }
        }
    }
    Some(sign * total)
}

#[derive(Debug, Default)]
struct Rule {
    freq: String,
    interval: u32,
    count: Option<u32>,
    until: Option<When>,
    /// Jours (`MO`…), avec un rang facultatif (`2MO`, `-1FR`).
    by_day: Vec<(Option<i32>, Weekday)>,
    by_month_day: Vec<i32>,
}

fn weekday(code: &str) -> Option<Weekday> {
    Some(match code {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return None,
    })
}

fn parse_rule(value: &str, property: &Property<'_>) -> Option<Rule> {
    let mut rule = Rule {
        interval: 1,
        ..Rule::default()
    };
    for part in value.split(';') {
        let (key, val) = part.split_once('=')?;
        match key.to_ascii_uppercase().as_str() {
            "FREQ" => rule.freq = val.to_ascii_uppercase(),
            "INTERVAL" => rule.interval = val.parse().ok().filter(|n| *n > 0)?,
            "COUNT" => rule.count = val.parse().ok(),
            "UNTIL" => rule.until = parse_when(val, property),
            "BYDAY" => {
                for day in val.split(',') {
                    let day = day.trim().to_ascii_uppercase();
                    let (rank, code) = day.split_at(day.len().saturating_sub(2));
                    rule.by_day.push((rank.parse().ok(), weekday(code)?));
                }
            }
            "BYMONTHDAY" => rule.by_month_day = val.split(',').filter_map(|d| d.trim().parse().ok()).collect(),
            _ => {}
        }
    }
    matches!(rule.freq.as_str(), "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY").then_some(rule)
}

/// Jours d'un mois correspondant à `BYDAY` / `BYMONTHDAY` (ou au jour du début).
fn month_days(year: i32, month: u32, rule: &Rule, start: NaiveDate) -> Vec<NaiveDate> {
    let Some(first) = NaiveDate::from_ymd_opt(year, month, 1) else {
        return Vec::new();
    };
    let last = first
        .checked_add_months(Months::new(1))
        .and_then(|d| d.pred_opt())
        .unwrap_or(first);
    let days: Vec<NaiveDate> = first.iter_days().take_while(|d| *d <= last).collect();
    let mut out = Vec::new();
    for (rank, wd) in &rule.by_day {
        let matching: Vec<_> = days.iter().filter(|d| d.weekday() == *wd).copied().collect();
        match rank {
            Some(n) if *n > 0 => out.extend(matching.get(*n as usize - 1)),
            Some(n) if *n < 0 => out.extend(
                matching
                    .len()
                    .checked_sub(n.unsigned_abs() as usize)
                    .map(|i| matching[i]),
            ),
            _ => out.extend(matching),
        }
    }
    for day in &rule.by_month_day {
        let index = if *day > 0 {
            *day as usize - 1
        } else {
            match days.len().checked_sub(day.unsigned_abs() as usize) {
                Some(i) => i,
                None => continue,
            }
        };
        out.extend(days.get(index));
    }
    if rule.by_day.is_empty() && rule.by_month_day.is_empty() {
        out.extend(NaiveDate::from_ymd_opt(year, month, start.day()));
    }
    out.sort_unstable();
    out.dedup();
    out
}

/// Débuts des occurrences d'une récurrence jusqu'à `until` (inclus).
fn occurrences(start: When, rule: &Rule, until: DateTime<Utc>) -> Vec<When> {
    let base = start.naive();
    let time = base.time();
    let mut out = Vec::new();
    let mut count = 0u32;
    for k in 0..MAX_PERIODS {
        let step = k * rule.interval;
        let dates: Vec<NaiveDate> = match rule.freq.as_str() {
            "DAILY" => vec![base.date() + Duration::days(step as i64)],
            "WEEKLY" => {
                let monday = base.date() - Duration::days(base.date().weekday().num_days_from_monday() as i64)
                    + Duration::weeks(step as i64);
                if rule.by_day.is_empty() {
                    vec![base.date() + Duration::weeks(step as i64)]
                } else {
                    let mut days: Vec<_> = rule
                        .by_day
                        .iter()
                        .map(|(_, wd)| monday + Duration::days(wd.num_days_from_monday() as i64))
                        .collect();
                    days.sort_unstable();
                    days
                }
            }
            "MONTHLY" => {
                let Some(month) = base
                    .date()
                    .with_day(1)
                    .and_then(|d| d.checked_add_months(Months::new(step)))
                else {
                    break;
                };
                month_days(month.year(), month.month(), rule, base.date())
            }
            _ => {
                let year = base.date().year() + step as i32;
                NaiveDate::from_ymd_opt(year, base.date().month(), base.date().day())
                    .into_iter()
                    .collect()
            }
        };
        for date in dates {
            let at = start.with_naive(date.and_time(time));
            if at.naive() < base {
                continue;
            }
            if rule.until.is_some_and(|u| at.instant() > u.instant()) || at.instant() > until {
                return out;
            }
            out.push(at);
            count += 1;
            if rule.count.is_some_and(|c| count >= c) {
                return out;
            }
        }
    }
    out
}

#[derive(Default)]
struct RawEvent {
    uid: String,
    summary: Option<String>,
    location: Option<String>,
    url: Option<String>,
    start: Option<When>,
    end: Option<When>,
    duration: Option<i64>,
    rule: Option<Rule>,
    exdates: HashSet<DateTime<Utc>>,
    recurrence_id: Option<When>,
    cancelled: bool,
    tentative: bool,
    alarms: Vec<u32>,
}

/// Évènements d'un fichier iCalendar qui chevauchent `[from, to)`, récurrences développées.
pub fn parse(text: &str, from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<CachedEvent> {
    let mut raw: Vec<RawEvent> = Vec::new();
    let mut current: Option<RawEvent> = None;
    let mut in_alarm = false;
    let mut alarm: (bool, Option<i64>) = (false, None);
    for line in unfold(text) {
        let Some(prop) = property(&line) else {
            continue;
        };
        let upper = prop.value.trim().to_ascii_uppercase();
        match (prop.name.as_str(), upper.as_str()) {
            ("BEGIN", "VEVENT") => current = Some(RawEvent::default()),
            ("END", "VEVENT") => raw.extend(current.take()),
            ("BEGIN", "VALARM") => {
                in_alarm = true;
                alarm = (false, None);
            }
            ("END", "VALARM") => {
                in_alarm = false;
                if let (true, Some(seconds), Some(event)) = (alarm.0, alarm.1, current.as_mut()) {
                    if seconds <= 0 {
                        event.alarms.push(((-seconds) / 60).min(40_320) as u32);
                    }
                }
            }
            _ => {
                let Some(event) = current.as_mut() else {
                    continue;
                };
                if in_alarm {
                    match prop.name.as_str() {
                        "ACTION" => alarm.0 = upper == "DISPLAY" || upper == "AUDIO",
                        // Seuls les rappels relatifs au début de l'évènement sont repris.
                        "TRIGGER"
                            if prop.param("VALUE") != Some("DATE-TIME") && prop.param("RELATED") != Some("END") =>
                        {
                            alarm.1 = parse_duration(prop.value)
                        }
                        _ => {}
                    }
                    continue;
                }
                match prop.name.as_str() {
                    "UID" => event.uid = prop.value.trim().to_owned(),
                    "SUMMARY" => event.summary = Some(unescape(prop.value)).filter(|s| !s.is_empty()),
                    "LOCATION" => event.location = Some(unescape(prop.value)).filter(|s| !s.is_empty()),
                    "URL" => event.url = Some(prop.value.trim().to_owned()).filter(|u| u.starts_with("https://")),
                    "DTSTART" => event.start = parse_when(prop.value, &prop),
                    "DTEND" => event.end = parse_when(prop.value, &prop),
                    "DURATION" => event.duration = parse_duration(prop.value),
                    "RRULE" => event.rule = parse_rule(prop.value, &prop),
                    "EXDATE" => event.exdates.extend(
                        prop.value
                            .split(',')
                            .filter_map(|v| parse_when(v, &prop))
                            .map(When::instant),
                    ),
                    "RECURRENCE-ID" => event.recurrence_id = parse_when(prop.value, &prop),
                    "STATUS" => {
                        event.cancelled = upper == "CANCELLED";
                        event.tentative = upper == "TENTATIVE";
                    }
                    _ => {}
                }
            }
        }
    }

    // Occurrences modifiées ou annulées d'une série : elles remplacent l'occurrence prévue.
    let mut overridden: HashMap<&str, HashSet<DateTime<Utc>>> = HashMap::new();
    for event in raw.iter().filter(|e| e.recurrence_id.is_some()) {
        overridden
            .entry(event.uid.as_str())
            .or_default()
            .insert(event.recurrence_id.unwrap().instant());
    }

    let mut out = Vec::new();
    for event in &raw {
        let Some(start) = event.start else {
            continue;
        };
        if event.cancelled {
            continue;
        }
        let all_day = matches!(start, When::Date(_));
        let length = match (event.end, event.duration) {
            (Some(end), _) => end.naive() - start.naive(),
            (None, Some(seconds)) => Duration::seconds(seconds),
            (None, None) if all_day => Duration::days(1),
            _ => Duration::zero(),
        };
        let starts = match (&event.rule, event.recurrence_id) {
            (Some(rule), None) => occurrences(start, rule, to),
            _ => vec![start],
        };
        let skipped = overridden.get(event.uid.as_str());
        let recurring = event.rule.is_some() && event.recurrence_id.is_none();
        for at in starts {
            let instant = at.instant();
            if recurring && (event.exdates.contains(&instant) || skipped.is_some_and(|s| s.contains(&instant))) {
                continue;
            }
            let end = at.with_naive(at.naive() + length);
            let ends = end.instant();
            if instant >= to || (ends <= from && !(ends == instant && instant >= from)) {
                continue;
            }
            let id = if recurring || event.recurrence_id.is_some() {
                format!("{}/{}", event.uid, instant.format("%Y%m%dT%H%M%SZ"))
            } else {
                event.uid.clone()
            };
            let mut reminders = event.alarms.clone();
            reminders.sort_unstable_by(|a, b| b.cmp(a));
            reminders.dedup();
            out.push(CachedEvent {
                id,
                series: None,
                title: event.summary.clone().unwrap_or_else(|| "(Sans titre)".into()),
                location: event.location.clone(),
                url: event.url.clone(),
                start: at.format(),
                end: end.format(),
                all_day,
                reminders: Some(reminders),
                tentative: event.tentative,
            });
        }
    }
    out.sort_by(|a, b| a.start.cmp(&b.start).then_with(|| a.id.cmp(&b.id)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(s: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(s).unwrap().with_timezone(&Utc)
    }

    const FEED: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Google Inc//Google Calendar 70.9054//EN\r\n\
BEGIN:VEVENT\r\nDTSTART:20261102T080000Z\r\nDTEND:20261102T090000Z\r\nUID:hebdo@google.com\r\n\
RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO,WE\r\nEXDATE:20261104T080000Z\r\nSUMMARY:Point d\\, équipe\r\n\
LOCATION:Salle\r\n  Rivoli\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT10M\r\nEND:VALARM\r\n\
BEGIN:VALARM\r\nACTION:EMAIL\r\nTRIGGER:-P1D\r\nEND:VALARM\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART:20261109T100000Z\r\nDTEND:20261109T110000Z\r\nRECURRENCE-ID:20261109T080000Z\r\n\
UID:hebdo@google.com\r\nSUMMARY:Point déplacé\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261111\r\nDTEND;VALUE=DATE:20261112\r\nUID:ferie@google.com\r\n\
SUMMARY:Armistice\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART:20261103T120000Z\r\nDURATION:PT30M\r\nUID:annule@google.com\r\nSTATUS:CANCELLED\r\n\
SUMMARY:Annulé\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn recurrence_exceptions_et_rappels() {
        let events = parse(FEED, at("2026-11-01T00:00:00Z"), at("2026-12-01T00:00:00Z"));
        let summary: Vec<_> = events.iter().map(|e| (e.start.as_str(), e.title.as_str())).collect();
        assert_eq!(
            summary,
            [
                ("2026-11-02T08:00:00Z", "Point d, équipe"),
                ("2026-11-09T10:00:00Z", "Point déplacé"),
                ("2026-11-11", "Armistice"),
                ("2026-11-11T08:00:00Z", "Point d, équipe"),
            ]
        );
        assert_eq!(events[0].location.as_deref(), Some("Salle Rivoli"));
        assert_eq!(events[0].reminders, Some(vec![10]));
        assert_eq!(events[0].end, "2026-11-02T09:00:00Z");
        assert!(events[2].all_day);
        assert_eq!(events[2].end, "2026-11-12");
        // Identifiants stables d'une lecture à l'autre (rappels sans doublon).
        assert_eq!(events[0].id, "hebdo@google.com/20261102T080000Z");
        let again = parse(FEED, at("2026-11-01T00:00:00Z"), at("2026-12-01T00:00:00Z"));
        assert_eq!(events, again);
    }

    #[test]
    fn fenetre_bornee() {
        let events = parse(FEED, at("2026-11-10T00:00:00Z"), at("2026-11-11T00:00:00Z"));
        assert!(events.is_empty(), "{events:?}");
    }

    #[test]
    fn mensuel_par_rang_et_annuel() {
        let text = "BEGIN:VEVENT\nUID:m\nDTSTART:20260112T170000Z\nDTEND:20260112T180000Z\n\
RRULE:FREQ=MONTHLY;BYDAY=2MO;UNTIL=20260430T000000Z\nSUMMARY:Club\nEND:VEVENT\n\
BEGIN:VEVENT\nUID:y\nDTSTART;VALUE=DATE:20250315\nRRULE:FREQ=YEARLY\nSUMMARY:Anniversaire\nEND:VEVENT\n\
BEGIN:VEVENT\nUID:d\nDTSTART:20260301T060000Z\nRRULE:FREQ=DAILY;INTERVAL=10;COUNT=3\nSUMMARY:Arrosage\nEND:VEVENT\n";
        let events = parse(text, at("2026-01-01T00:00:00Z"), at("2027-01-01T00:00:00Z"));
        let starts = |title: &str| {
            events
                .iter()
                .filter(|e| e.title == title)
                .map(|e| e.start.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            starts("Club"),
            [
                "2026-01-12T17:00:00Z",
                "2026-02-09T17:00:00Z",
                "2026-03-09T17:00:00Z",
                "2026-04-13T17:00:00Z"
            ]
        );
        assert_eq!(starts("Anniversaire"), ["2026-03-15"]);
        assert_eq!(
            starts("Arrosage"),
            ["2026-03-01T06:00:00Z", "2026-03-11T06:00:00Z", "2026-03-21T06:00:00Z"]
        );
    }

    #[test]
    fn durees() {
        assert_eq!(parse_duration("-PT15M"), Some(-900));
        assert_eq!(parse_duration("P1DT2H"), Some(93_600));
        assert_eq!(parse_duration("-P1W"), Some(-604_800));
        assert_eq!(parse_duration("PT"), Some(0));
        assert_eq!(parse_duration("15M"), None);
    }
}
