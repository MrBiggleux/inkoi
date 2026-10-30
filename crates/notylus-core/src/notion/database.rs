//! Base Notion exportée en CSV → base de Notylus (`features/database/model.ts`).
//!
//! Le CSV ne dit pas le type des colonnes : il est déduit des valeurs, au plus prudent. Une
//! colonne dont une seule valeur ne correspond pas au type reste en texte : aucune valeur n'est
//! jamais transformée au point de se perdre (une plage de dates, par exemple, garde ses deux
//! bornes en texte).

use std::collections::{BTreeSet, HashMap};

use chrono::{NaiveDate, NaiveTime};
use serde_json::{json, Map, Value};

const TAG_COLORS: [&str; 9] = [
    "gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red",
];

/// Identifiant court, comme `uid()` de l'interface.
pub fn uid() -> String {
    uuid::Uuid::new_v4().simple().to_string()[..12].to_owned()
}

/// Tableau lu dans le CSV : en-têtes et lignes de même largeur.
#[derive(Debug, Clone, PartialEq)]
pub struct Table {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

pub fn read_csv(text: &str) -> Result<Table, csv::Error> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut reader = csv::ReaderBuilder::new().flexible(true).from_reader(text.as_bytes());
    let headers: Vec<String> = reader.headers()?.iter().map(|h| h.trim().to_owned()).collect();
    let mut rows = Vec::new();
    for record in reader.records() {
        let mut row: Vec<String> = record?.iter().map(str::to_owned).collect();
        row.resize(headers.len().max(row.len()), String::new());
        rows.push(row);
    }
    // Colonnes en trop dans une ligne : en-têtes ajoutés plutôt que valeurs perdues.
    let width = rows.iter().map(Vec::len).max().unwrap_or(0).max(headers.len());
    let mut headers = headers;
    for index in headers.len()..width {
        headers.push(format!("Colonne {}", index + 1));
    }
    for row in &mut rows {
        row.resize(width, String::new());
    }
    Ok(Table { headers, rows })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Type {
    Text,
    Number { percent: bool },
    Checkbox,
    Date { time: bool },
    Url,
    Email,
    Select,
    MultiSelect,
}

fn checkbox(value: &str) -> Option<bool> {
    match value.trim().to_lowercase().as_str() {
        "yes" | "oui" | "true" | "vrai" => Some(true),
        "no" | "non" | "false" | "faux" => Some(false),
        _ => None,
    }
}

/// Nombre tel que Notion l'écrit (`1,234.5`, `12%`, `$40.00`) ; `percent` s'il finit par `%`.
fn number(value: &str) -> Option<(f64, bool)> {
    let value = value.trim();
    let percent = value.ends_with('%');
    let cleaned: String = value
        .chars()
        .filter(|c| !matches!(c, ',' | ' ' | '\u{a0}' | '%' | '$' | '€' | '£' | '¥'))
        .collect();
    if cleaned.is_empty() || !cleaned.chars().any(|c| c.is_ascii_digit()) {
        return None;
    }
    let parsed: f64 = cleaned.parse().ok()?;
    parsed
        .is_finite()
        .then_some((if percent { parsed / 100.0 } else { parsed }, percent))
}

const MONTHS: [(&str, u32); 36] = [
    ("january", 1),
    ("february", 2),
    ("march", 3),
    ("april", 4),
    ("may", 5),
    ("june", 6),
    ("july", 7),
    ("august", 8),
    ("september", 9),
    ("october", 10),
    ("november", 11),
    ("december", 12),
    ("janvier", 1),
    ("février", 2),
    ("mars", 3),
    ("avril", 4),
    ("mai", 5),
    ("juin", 6),
    ("juillet", 7),
    ("août", 8),
    ("septembre", 9),
    ("octobre", 10),
    ("novembre", 11),
    ("décembre", 12),
    ("jan", 1),
    ("feb", 2),
    ("mar", 3),
    ("apr", 4),
    ("jun", 6),
    ("jul", 7),
    ("aug", 8),
    ("sep", 9),
    ("sept", 9),
    ("oct", 10),
    ("nov", 11),
    ("dec", 12),
];

fn month(word: &str) -> Option<u32> {
    let word = word.trim_end_matches('.').to_lowercase();
    MONTHS.iter().find(|(name, _)| *name == word).map(|(_, n)| *n)
}

fn time(words: &[&str]) -> Option<Option<NaiveTime>> {
    match words {
        [] => Some(None),
        [clock] => NaiveTime::parse_from_str(clock, "%H:%M").ok().map(Some),
        [clock, meridiem] => {
            let text = format!("{clock} {}", meridiem.to_uppercase());
            NaiveTime::parse_from_str(&text, "%I:%M %p").ok().map(Some)
        }
        _ => None,
    }
}

/// Date telle que Notion l'écrit selon le réglage de l'espace (`October 30, 2026 3:00 PM`,
/// `30 octobre 2026`, `2026/10/30`, `10/30/2026`, ISO). Une plage (`… → …`) n'est pas une date.
fn date(value: &str) -> Option<(NaiveDate, Option<NaiveTime>)> {
    let value = value.trim();
    if value.contains('→') || value.is_empty() {
        return None;
    }
    if let Ok(date) = NaiveDate::parse_from_str(value, "%Y-%m-%d") {
        return Some((date, None));
    }
    if let Some((day, clock)) = value.split_once('T') {
        let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").ok()?;
        let clock = NaiveTime::parse_from_str(clock.get(..5)?, "%H:%M").ok()?;
        return Some((date, Some(clock)));
    }
    let words: Vec<&str> = value.split_whitespace().collect();
    // `2026/10/30`, `10/30/2026`, `30/10/2026`
    if let Some(first) = words.first().filter(|w| w.contains('/')) {
        let parts: Vec<u32> = first.split('/').map(|p| p.parse().ok()).collect::<Option<_>>()?;
        let date = match parts.as_slice() {
            [y, m, d] if *y > 31 => NaiveDate::from_ymd_opt(*y as i32, *m, *d),
            [a, b, y] if *a > 12 => NaiveDate::from_ymd_opt(*y as i32, *b, *a),
            [a, b, y] => NaiveDate::from_ymd_opt(*y as i32, *a, *b),
            _ => None,
        }?;
        return Some((date, time(&words[1..])?));
    }
    // `October 30, 2026 [3:00 PM]`
    if let (Some(m), Some(day), Some(year)) = (
        words.first().and_then(|w| month(w)),
        words.get(1).and_then(|d| d.trim_end_matches(',').parse::<u32>().ok()),
        words.get(2).and_then(|y| y.parse::<i32>().ok()),
    ) {
        return Some((NaiveDate::from_ymd_opt(year, m, day)?, time(&words[3..])?));
    }
    // `30 octobre 2026 [15:00]`
    if let (Some(day), Some(m), Some(year)) = (
        words.first().and_then(|d| d.parse::<u32>().ok()),
        words.get(1).and_then(|w| month(w)),
        words.get(2).and_then(|y| y.parse::<i32>().ok()),
    ) {
        return Some((NaiveDate::from_ymd_opt(year, m, day)?, time(&words[3..])?));
    }
    None
}

fn date_value(value: &str) -> Option<String> {
    let (day, clock) = date(value)?;
    Some(match clock {
        Some(clock) => format!("{}T{}", day.format("%Y-%m-%d"), clock.format("%H:%M")),
        None => day.format("%Y-%m-%d").to_string(),
    })
}

fn is_email(value: &str) -> bool {
    let value = value.trim();
    value
        .split_once('@')
        .is_some_and(|(user, host)| !user.is_empty() && host.contains('.') && !value.contains(char::is_whitespace))
}

fn tokens(value: &str) -> impl Iterator<Item = &str> {
    value.split(", ").map(str::trim).filter(|t| !t.is_empty())
}

/// Une étiquette : courte, sans lien ni chemin (une relation `Page (Page%20id.md)` reste du texte).
fn is_tag(value: &str) -> bool {
    value.chars().count() <= 40 && !value.contains(".md") && !value.contains("://") && !value.contains('\n')
}

fn infer(values: &[&str]) -> Type {
    let filled: Vec<&str> = values.iter().map(|v| v.trim()).filter(|v| !v.is_empty()).collect();
    if filled.is_empty() {
        return Type::Text;
    }
    if filled.iter().all(|v| checkbox(v).is_some()) {
        return Type::Checkbox;
    }
    if filled.iter().all(|v| number(v).is_some()) {
        return Type::Number {
            percent: filled.iter().all(|v| v.ends_with('%')),
        };
    }
    if filled.iter().all(|v| date(v).is_some()) {
        return Type::Date {
            time: filled.iter().any(|v| date(v).is_some_and(|(_, t)| t.is_some())),
        };
    }
    let lower = |v: &&str| v.to_ascii_lowercase();
    if filled
        .iter()
        .map(lower)
        .all(|v| v.starts_with("http://") || v.starts_with("https://"))
    {
        return Type::Url;
    }
    if filled.iter().all(|v| is_email(v)) {
        return Type::Email;
    }
    if filled.iter().all(|v| is_tag(v)) {
        let distinct: BTreeSet<&str> = filled.iter().copied().collect();
        // Valeurs qui se répètent : une sélection plutôt que du texte libre.
        if distinct.len() <= 30 && distinct.len() < filled.len() && !filled.iter().any(|v| v.contains(", ")) {
            return Type::Select;
        }
    }
    let all_tokens: Vec<&str> = filled.iter().flat_map(|v| tokens(v)).collect();
    if filled.iter().any(|v| v.contains(", ")) && all_tokens.iter().all(|t| is_tag(t)) {
        let distinct: BTreeSet<&str> = all_tokens.iter().copied().collect();
        if distinct.len() <= 30 && distinct.len() < all_tokens.len() {
            return Type::MultiSelect;
        }
    }
    Type::Text
}

fn is_done(name: &str) -> bool {
    matches!(
        name.to_lowercase().as_str(),
        "done" | "complete" | "completed" | "terminé" | "terminée" | "fait" | "fini"
    )
}

/// Contenu JSON de la base et titre de chaque ligne (pour retrouver la page de chaque ligne).
pub fn database(table: &Table, now: &str) -> Value {
    let mut properties = Vec::new();
    // (id de propriété, type, nom de l'option → id)
    let mut columns: Vec<(String, Type, HashMap<String, String>)> = Vec::new();
    for (index, name) in table.headers.iter().enumerate() {
        let id = uid();
        let values: Vec<&str> = table.rows.iter().map(|r| r[index].as_str()).collect();
        let kind = if index == 0 { Type::Text } else { infer(&values) };
        let name = if name.is_empty() {
            format!("Colonne {}", index + 1)
        } else {
            name.clone()
        };
        let mut property = Map::new();
        property.insert("id".into(), id.clone().into());
        property.insert("name".into(), name.into());
        let mut options = HashMap::new();
        let type_name = match kind {
            _ if index == 0 => "title",
            Type::Text => "text",
            Type::Number { percent } => {
                property.insert("numberFormat".into(), if percent { "percent" } else { "number" }.into());
                "number"
            }
            Type::Checkbox => "checkbox",
            Type::Date { time } => {
                if time {
                    property.insert("withTime".into(), true.into());
                }
                property.insert("reminder".into(), "none".into());
                "date"
            }
            Type::Url => "url",
            Type::Email => "email",
            Type::Select | Type::MultiSelect => {
                let mut names: Vec<&str> = Vec::new();
                for value in &values {
                    let parts: Vec<&str> = if kind == Type::Select {
                        vec![value.trim()]
                    } else {
                        tokens(value).collect()
                    };
                    for part in parts.into_iter().filter(|p| !p.is_empty()) {
                        if !names.contains(&part) {
                            names.push(part);
                        }
                    }
                }
                let list: Vec<Value> = names
                    .iter()
                    .enumerate()
                    .map(|(n, name)| {
                        let option_id = uid();
                        options.insert((*name).to_owned(), option_id.clone());
                        let mut option =
                            json!({ "id": option_id, "name": name, "color": TAG_COLORS[n % TAG_COLORS.len()] });
                        if is_done(name) {
                            option["done"] = true.into();
                        }
                        option
                    })
                    .collect();
                property.insert("options".into(), list.into());
                if kind == Type::Select {
                    "select"
                } else {
                    "multiSelect"
                }
            }
        };
        property.insert("type".into(), type_name.into());
        properties.push(Value::Object(property));
        columns.push((id, if index == 0 { Type::Text } else { kind }, options));
    }

    let rows: Vec<Value> = table
        .rows
        .iter()
        .map(|row| {
            let mut cells = Map::new();
            for ((id, kind, options), value) in columns.iter().zip(row) {
                let trimmed = value.trim();
                if trimmed.is_empty() {
                    continue;
                }
                let cell = match kind {
                    Type::Text | Type::Url | Type::Email => Value::from(value.as_str()),
                    Type::Number { .. } => number(trimmed).map(|(n, _)| Value::from(n)).unwrap_or(Value::Null),
                    Type::Checkbox => Value::from(checkbox(trimmed).unwrap_or(false)),
                    Type::Date { .. } => date_value(trimmed).map(Value::from).unwrap_or(Value::Null),
                    Type::Select => options.get(trimmed).cloned().map(Value::from).unwrap_or(Value::Null),
                    Type::MultiSelect => tokens(trimmed)
                        .filter_map(|t| options.get(t).cloned())
                        .collect::<Vec<_>>()
                        .into(),
                };
                cells.insert(id.clone(), cell);
            }
            json!({ "id": uid(), "cells": cells, "createdAt": now, "updatedAt": now })
        })
        .collect();

    let mut views = vec![json!({ "id": uid(), "name": "Tableau", "type": "table" })];
    let select = columns
        .iter()
        .zip(&table.headers)
        .filter(|((_, kind, _), _)| *kind == Type::Select)
        .max_by_key(|(_, name)| matches!(name.to_lowercase().as_str(), "status" | "statut" | "état" | "etat") as u8);
    if let Some(((id, ..), _)) = select {
        views.push(json!({ "id": uid(), "name": "Kanban", "type": "board", "groupBy": id }));
    }
    if let Some((id, ..)) = columns.iter().find(|(_, kind, _)| matches!(kind, Type::Date { .. })) {
        views.push(json!({ "id": uid(), "name": "Calendrier", "type": "calendar", "dateProperty": id }));
    }
    let active = views[0]["id"].clone();
    json!({ "properties": properties, "rows": rows, "views": views, "activeViewId": active })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_de_notion() {
        assert_eq!(date_value("October 30, 2026").as_deref(), Some("2026-10-30"));
        assert_eq!(
            date_value("October 30, 2026 3:05 PM").as_deref(),
            Some("2026-10-30T15:05")
        );
        assert_eq!(date_value("30 octobre 2026 09:30").as_deref(), Some("2026-10-30T09:30"));
        assert_eq!(date_value("2026/10/30").as_deref(), Some("2026-10-30"));
        assert_eq!(date_value("10/30/2026").as_deref(), Some("2026-10-30"));
        assert_eq!(date_value("30/10/2026").as_deref(), Some("2026-10-30"));
        assert_eq!(
            date_value("2026-10-30T08:15:00.000Z").as_deref(),
            Some("2026-10-30T08:15")
        );
        assert_eq!(date_value("October 30, 2026 → November 2, 2026"), None);
        assert_eq!(date_value("Bientôt"), None);
    }

    #[test]
    fn types_deduits_au_plus_prudent() {
        let csv = "\u{feff}Nom,Statut,Étiquettes,Fait,Prix,Échéance,Site,Contact,Plage,Notes,Relation\n\
            Tâche 1,À faire,\"urgent, client\",Yes,\"1,200.50\",\"October 30, 2026\",https://a.org,a@b.fr,\"October 1, 2026 → October 3, 2026\",\"Bonjour, ça va\",\"P (P%20abc.md)\"\n\
            Tâche 2,Done,urgent,No,3,\"November 2, 2026\",https://b.org,c@d.fr,,Texte,\n\
            Tâche 3,À faire,client,No,,,,,,Autre,\n";
        let table = read_csv(csv).unwrap();
        let db = database(&table, "2026-10-30T00:00:00Z");
        let types: Vec<&str> = db["properties"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["type"].as_str().unwrap())
            .collect();
        assert_eq!(
            types,
            [
                "title",
                "select",
                "multiSelect",
                "checkbox",
                "number",
                "date",
                "url",
                "email",
                "text",
                "text",
                "text"
            ]
        );
        let props = db["properties"].as_array().unwrap();
        let row = &db["rows"][0]["cells"];
        let status_option = &props[1]["options"][0];
        assert_eq!(row[props[1]["id"].as_str().unwrap()], status_option["id"]);
        assert_eq!(props[1]["options"][1]["done"], true);
        assert_eq!(row[props[2]["id"].as_str().unwrap()].as_array().unwrap().len(), 2);
        assert_eq!(row[props[3]["id"].as_str().unwrap()], true);
        assert_eq!(row[props[4]["id"].as_str().unwrap()], 1200.5);
        assert_eq!(row[props[5]["id"].as_str().unwrap()], "2026-10-30");
        // Rien ne se perd : la plage et la relation restent en texte, à l'identique.
        assert_eq!(
            row[props[8]["id"].as_str().unwrap()],
            "October 1, 2026 → October 3, 2026"
        );
        assert_eq!(row[props[10]["id"].as_str().unwrap()], "P (P%20abc.md)");
        let views: Vec<&str> = db["views"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v["type"].as_str().unwrap())
            .collect();
        assert_eq!(views, ["table", "board", "calendar"]);
        assert_eq!(db["views"][1]["groupBy"], props[1]["id"]);
    }

    #[test]
    fn lignes_irregulieres() {
        let table = read_csv("A,B\n1\n2,3,4\n").unwrap();
        assert_eq!(table.headers, ["A", "B", "Colonne 3"]);
        assert_eq!(table.rows, [vec!["1", "", ""], vec!["2", "3", "4"]]);
    }
}
