//! Résumés des lignes d'une base pour les widgets des tableaux de bord (C6.2,
//! `docs/formats/dashboard.md`) : nombre de lignes, agrégat d'une propriété numérique
//! (somme, moyenne, minimum, maximum), regroupement par valeur ou par période, et premières
//! lignes triées (liste, frise). Plusieurs résumés d'une même base lisent ses lignes une seule
//! fois ; l'interface ne fait qu'afficher (ADR 0006).

use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{
    cell_number, compare_natural, compile, computed, is_empty, normalize, reference_day, slot, sort_order, unsupported,
    Compiled, Day, Direction, Property, RowQuery,
};
use crate::error::Result;
use crate::store::SqliteStore;

/// Lignes rendues au plus par un résumé (liste, frise).
pub const MAX_ROWS: usize = 200;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AggregateOp {
    /// Nombre de lignes (aucune propriété).
    #[default]
    Count,
    Sum,
    Avg,
    Min,
    Max,
}

/// Agrégat calculé sur les lignes retenues (ou sur celles de chaque groupe).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Aggregate {
    #[serde(default)]
    pub op: AggregateOp,
    /// Propriété numérique (`number`) ; ignorée pour `count`.
    #[serde(default)]
    pub property_id: Option<String>,
}

/// Période d'un regroupement par date (semaine : du lundi, comme les filtres).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Bucket {
    Day,
    Week,
    Month,
    Year,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupBy {
    pub property_id: String,
    /// Dates seulement ; le jour sinon.
    #[serde(default)]
    pub bucket: Option<Bucket>,
    /// Nombre de groupes gardés (0 : tous). Au-delà, les derniers sont réunis dans un groupe
    /// « autres » ; pour des dates, seules les périodes les plus récentes sont gardées.
    #[serde(default)]
    pub limit: usize,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowsSpec {
    #[serde(default = "default_limit")]
    pub limit: usize,
    /// Colonnes rendues (texte affiché) ; une propriété disparue ou calculée est ignorée.
    #[serde(default)]
    pub property_ids: Vec<String>,
}

fn default_limit() -> usize {
    10
}

/// Ce qu'un widget demande d'une base : les lignes retenues par `query` (filtres, tris, jour de
/// référence) et, au choix, un agrégat, un regroupement et les premières lignes.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RowSummary {
    pub query: RowQuery,
    pub aggregate: Option<Aggregate>,
    pub group_by: Option<GroupBy>,
    pub rows: Option<RowsSpec>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub groups: Option<Vec<SummaryGroup>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rows: Option<Vec<SummaryRow>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub columns: Option<Vec<SummaryColumn>>,
    /// Propriété agrégée et propriété de regroupement (légendes, mise en forme des groupes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub aggregated: Option<SummaryColumn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grouped: Option<SummaryColumn>,
}

/// Un groupe : sa clé (identifiant d'option, jour ou période ISO, `true` / `false`, texte
/// normalisé ; vide pour les lignes sans valeur), son libellé, ses lignes et son agrégat.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SummaryGroup {
    pub key: String,
    pub label: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub count: u64,
    /// Agrégat du groupe ; absent quand aucune valeur numérique ne s'y trouve (moyenne…).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub value: Option<f64>,
    /// Groupe « autres » : ceux au-delà de la limite, réunis.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(test, ts(type = "true", optional = nullable))]
    pub other: bool,
}

/// Une ligne rendue : son titre et le texte affiché des colonnes demandées (dates en ISO).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SummaryRow {
    pub id: String,
    pub title: String,
    pub cells: BTreeMap<String, String>,
}

/// Colonne rendue : nom et type de la propriété, pour l'affichage (dates, nombres).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SummaryColumn {
    pub id: String,
    pub name: String,
    pub kind: String,
}

/// Résumé prêt à calculer : propriétés désignées par leur rang dans `used`.
struct Plan<'q> {
    filter: Compiled<'q>,
    today: Day,
    sorts: Vec<(usize, Direction)>,
    aggregate: Option<(AggregateOp, Option<usize>)>,
    group: Option<(usize, Option<Bucket>, usize)>,
    rows: Option<(usize, Vec<usize>, Option<usize>)>,
}

#[derive(Default, Clone, Copy)]
struct Acc {
    count: u64,
    sum: f64,
    numbers: u64,
    min: f64,
    max: f64,
}

impl Acc {
    fn add(&mut self, number: Option<f64>) {
        self.count += 1;
        if let Some(n) = number {
            if self.numbers == 0 {
                (self.min, self.max) = (n, n);
            } else {
                self.min = self.min.min(n);
                self.max = self.max.max(n);
            }
            self.numbers += 1;
            self.sum += n;
        }
    }

    fn merge(&mut self, other: &Acc) {
        if other.numbers > 0 {
            if self.numbers == 0 {
                (self.min, self.max) = (other.min, other.max);
            } else {
                self.min = self.min.min(other.min);
                self.max = self.max.max(other.max);
            }
        }
        self.count += other.count;
        self.numbers += other.numbers;
        self.sum += other.sum;
    }

    fn value(&self, op: AggregateOp) -> Option<f64> {
        match op {
            AggregateOp::Count => Some(self.count as f64),
            AggregateOp::Sum => Some(self.sum),
            _ if self.numbers == 0 => None,
            AggregateOp::Avg => Some(self.sum / self.numbers as f64),
            AggregateOp::Min => Some(self.min),
            AggregateOp::Max => Some(self.max),
        }
    }
}

fn missing(id: &str) -> crate::error::CoreError {
    unsupported(format!("propriété introuvable « {id} »"))
}

/// Valeur numérique d'une cellule pour un agrégat : les cellules vides ne comptent pas.
fn number(raw: &Value) -> Option<f64> {
    if is_empty(raw) {
        None
    } else {
        cell_number(raw)
    }
}

/// Clés et libellés des groupes d'une cellule (plusieurs pour une sélection multiple).
fn group_keys(property: &Property, raw: &Value, bucket: Option<Bucket>) -> Vec<(String, String)> {
    use chrono::Datelike;
    let none = || vec![(String::new(), String::new())];
    if property.kind != "checkbox" && is_empty(raw) {
        return none();
    }
    match property.kind.as_str() {
        "checkbox" => {
            let on = *raw == Value::Bool(true);
            vec![(on.to_string(), on.to_string())]
        }
        "select" => {
            let id = super::js_string(raw);
            let label = property.option_name(&id).to_owned();
            vec![(id, label)]
        }
        "multiSelect" => match raw {
            Value::Array(ids) if !ids.is_empty() => ids
                .iter()
                .map(|id| {
                    let id = super::js_string(id);
                    let label = property.option_name(&id).to_owned();
                    (id, label)
                })
                .collect(),
            _ => none(),
        },
        "date" => {
            let Some(day) = raw.as_str().and_then(Day::parse) else {
                return none();
            };
            let key = match bucket.unwrap_or(Bucket::Day) {
                Bucket::Day => day.iso(),
                Bucket::Week => day
                    .add_days(-(day.date().weekday().num_days_from_monday() as i64))
                    .iso(),
                Bucket::Month => format!("{:04}-{:02}", day.year, day.month),
                Bucket::Year => format!("{:04}", day.year),
            };
            vec![(key.clone(), key)]
        }
        _ => {
            let label = property.text(raw);
            if label.trim().is_empty() {
                return none();
            }
            vec![(normalize(label.trim()), label.trim().to_owned())]
        }
    }
}

/// Groupes dans leur ordre d'affichage, limités.
fn ordered_groups(
    property: &Property,
    groups: HashMap<String, (String, Acc)>,
    limit: usize,
    op: AggregateOp,
) -> Vec<SummaryGroup> {
    let mut list: Vec<(String, String, Acc)> = groups.into_iter().map(|(k, (l, a))| (k, l, a)).collect();
    let chronological = property.kind == "date";
    match property.kind.as_str() {
        // Options dans leur ordre, valeurs inconnues ensuite ; lignes sans valeur à la fin.
        "select" | "multiSelect" => {
            let rank = |key: &str| {
                if key.is_empty() {
                    usize::MAX
                } else {
                    property
                        .options
                        .iter()
                        .position(|o| o.id == key)
                        .unwrap_or(usize::MAX - 1)
                }
            };
            list.sort_by(|a, b| rank(&a.0).cmp(&rank(&b.0)).then_with(|| compare_natural(&a.0, &b.0)));
        }
        "checkbox" => list.sort_by(|a, b| b.0.cmp(&a.0)),
        "date" => list.sort_by(|a, b| match (a.0.is_empty(), b.0.is_empty()) {
            (true, false) => std::cmp::Ordering::Greater,
            (false, true) => std::cmp::Ordering::Less,
            _ => a.0.cmp(&b.0),
        }),
        // Valeurs libres : les plus nombreuses d'abord.
        _ => list.sort_by(|a, b| {
            (a.0.is_empty(), std::cmp::Reverse(a.2.count))
                .cmp(&(b.0.is_empty(), std::cmp::Reverse(b.2.count)))
                .then_with(|| compare_natural(&a.0, &b.0))
        }),
    }
    if limit > 0 && list.len() > limit {
        if chronological {
            // Périodes les plus récentes (les lignes sans date d'abord retirées).
            list.retain(|g| !g.0.is_empty());
            let skip = list.len().saturating_sub(limit);
            list.drain(..skip);
        } else {
            let rest = list.split_off(limit.saturating_sub(1));
            let mut acc = Acc::default();
            for (_, _, a) in &rest {
                acc.merge(a);
            }
            let mut groups: Vec<SummaryGroup> = list.into_iter().map(|(k, l, a)| group(k, l, &a, op, false)).collect();
            groups.push(group(String::new(), String::new(), &acc, op, true));
            return groups;
        }
    }
    list.into_iter().map(|(k, l, a)| group(k, l, &a, op, false)).collect()
}

fn group(key: String, label: String, acc: &Acc, op: AggregateOp, other: bool) -> SummaryGroup {
    SummaryGroup {
        key,
        label,
        count: acc.count,
        value: acc.value(op),
        other,
    }
}

/// Texte affiché d'une cellule dans une liste : dates en ISO (mises en forme par l'interface).
fn cell_text(property: &Property, raw: &Value) -> String {
    match property.kind.as_str() {
        "date" if raw.is_string() => super::js_string(raw),
        _ => property.text(raw),
    }
}

fn column(property: &Property) -> SummaryColumn {
    SummaryColumn {
        id: property.id.clone(),
        name: property.name.clone(),
        kind: property.kind.clone(),
    }
}

impl SqliteStore {
    /// Résumés des lignes d'une base, dans l'ordre des demandes ; ses lignes ne sont lues qu'une
    /// fois. Erreurs : page introuvable, pas une base, propriété introuvable ou non numérique,
    /// propriété calculée par l'interface (formule, relation, cumul).
    pub fn summarize_rows(&self, page_id: &str, items: &[RowSummary]) -> Result<Vec<Summary>> {
        if items.is_empty() {
            return Ok(Vec::new());
        }
        let properties = self.get_page_kind_and_properties(page_id)?;
        let find = |id: &str| properties.iter().find(|p| p.id == id);
        let title = properties.iter().find(|p| p.kind == "title");
        let mut used: Vec<&Property> = Vec::new();
        let mut plans = Vec::with_capacity(items.len());
        for item in items {
            let filter = Compiled::Group(item.query.filter_mode, compile(&item.query.filters, &find, &mut used)?);
            let mut sorts = Vec::new();
            for sort in &item.query.sorts {
                let Some(property) = find(&sort.property_id) else {
                    continue;
                };
                if let Some(reason) = computed(property) {
                    return Err(unsupported(format!("tri sur {reason}")));
                }
                sorts.push((slot(property, &mut used), sort.direction));
            }
            let aggregate = match &item.aggregate {
                None => None,
                Some(Aggregate {
                    op: AggregateOp::Count, ..
                }) => Some((AggregateOp::Count, None)),
                Some(Aggregate { op, property_id }) => {
                    let id = property_id.as_deref().unwrap_or_default();
                    let property = find(id).ok_or_else(|| missing(id))?;
                    if let Some(reason) = computed(property) {
                        return Err(unsupported(format!("agrégat sur {reason}")));
                    }
                    if property.kind != "number" {
                        return Err(unsupported(format!("agrégat d'une propriété « {} »", property.kind)));
                    }
                    Some((*op, Some(slot(property, &mut used))))
                }
            };
            let group = match &item.group_by {
                None => None,
                Some(g) => {
                    let property = find(&g.property_id).ok_or_else(|| missing(&g.property_id))?;
                    if let Some(reason) = computed(property) {
                        return Err(unsupported(format!("regroupement sur {reason}")));
                    }
                    Some((slot(property, &mut used), g.bucket, g.limit))
                }
            };
            let rows = item.rows.as_ref().map(|spec| {
                let columns: Vec<usize> = spec
                    .property_ids
                    .iter()
                    .filter_map(|id| find(id))
                    .filter(|p| computed(p).is_none() && p.kind != "title")
                    .map(|p| slot(p, &mut used))
                    .collect();
                (
                    spec.limit.clamp(1, MAX_ROWS),
                    columns,
                    title.map(|p| slot(p, &mut used)),
                )
            });
            plans.push(Plan {
                filter,
                today: reference_day(&item.query)?,
                sorts,
                aggregate,
                group,
                rows,
            });
        }

        let candidates = self.candidates(page_id, &used)?;
        Ok(plans
            .iter()
            .map(|plan| {
                let kept: Vec<&super::Candidate> = candidates
                    .iter()
                    .filter(|row| plan.filter.test(&used, &row.cells, &plan.today))
                    .collect();
                let op = plan.aggregate.map_or(AggregateOp::Count, |(op, _)| op);
                let numeric =
                    |row: &super::Candidate| plan.aggregate.and_then(|(_, i)| i).and_then(|i| number(&row.cells[i]));
                let value = plan.aggregate.map(|_| {
                    let mut acc = Acc::default();
                    for row in &kept {
                        acc.add(numeric(row));
                    }
                    acc.value(op)
                });
                let groups = plan.group.map(|(i, bucket, limit)| {
                    let mut groups: HashMap<String, (String, Acc)> = HashMap::new();
                    for row in &kept {
                        let n = numeric(row);
                        for (key, label) in group_keys(used[i], &row.cells[i], bucket) {
                            groups.entry(key).or_insert_with(|| (label, Acc::default())).1.add(n);
                        }
                    }
                    ordered_groups(used[i], groups, limit, op)
                });
                let (rows, columns) = match &plan.rows {
                    None => (None, None),
                    Some((limit, columns, title)) => {
                        let order: Vec<usize> = if plan.sorts.is_empty() {
                            (0..kept.len()).collect()
                        } else {
                            let cells: Vec<&[Value]> = kept.iter().map(|r| r.cells.as_slice()).collect();
                            sort_order(&used, &plan.sorts, &cells)
                        };
                        let rows = order
                            .into_iter()
                            .take(*limit)
                            .map(|k| {
                                let row = kept[k];
                                SummaryRow {
                                    id: row.id.clone(),
                                    title: title.map(|t| used[t].text(&row.cells[t])).unwrap_or_default(),
                                    cells: columns
                                        .iter()
                                        .map(|&c| (used[c].id.clone(), cell_text(used[c], &row.cells[c])))
                                        .collect(),
                                }
                            })
                            .collect();
                        let columns = columns.iter().map(|&c| column(used[c])).collect();
                        (Some(rows), Some(columns))
                    }
                };
                Summary {
                    count: kept.len(),
                    value: value.flatten(),
                    groups,
                    rows,
                    columns,
                    aggregated: plan.aggregate.and_then(|(_, i)| i).map(|i| column(used[i])),
                    grouped: plan.group.map(|(i, _, _)| column(used[i])),
                }
            })
            .collect())
    }
}
