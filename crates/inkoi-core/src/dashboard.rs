//! Tableaux de bord (C6.1, `docs/formats/dashboard.md`) : chaque widget porte sa requête et son
//! rendu ; le cœur exécute les requêtes (ADR 0006), l'interface ne fait qu'afficher.
//!
//! Requête d'un widget : les lignes d'une base, éventuellement d'une de ses vues (ses filtres),
//! et des filtres propres au widget (C6.1) ; puis, au choix, un agrégat, un regroupement et les
//! premières lignes triées (C6.2). Les widgets d'une même base sont calculés ensemble : ses
//! lignes ne sont lues qu'une fois ([`SqliteStore::summarize_rows`]).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::database::{
    Aggregate, FilterGroup, FilterItem, FilterMode, GroupBy, RowQuery, RowSummary, RowsSpec, Sort, SummaryColumn,
    SummaryGroup, SummaryRow,
};
use crate::error::{CoreError, Result};
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Requête d'un widget : les lignes d'une base (`source: "database"`).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetQuery {
    #[serde(default)]
    pub source: String,
    #[serde(default)]
    pub page_id: String,
    /// Vue de la base dont les filtres s'appliquent ; aucune : toutes les lignes.
    #[serde(default)]
    pub view_id: Option<String>,
    /// Filtres propres au widget, ajoutés à ceux de la vue.
    #[serde(default)]
    pub filters: Vec<FilterItem>,
    #[serde(default)]
    pub filter_mode: FilterMode,
    /// Tris des lignes rendues (liste, frise) ; la vue n'impose pas les siens.
    #[serde(default)]
    pub sorts: Vec<Sort>,
    #[serde(default)]
    pub aggregate: Option<Aggregate>,
    #[serde(default)]
    pub group_by: Option<GroupBy>,
    #[serde(default)]
    pub rows: Option<RowsSpec>,
}

/// Résultat d'un widget : nombre de lignes retenues et total de la base, agrégat, groupes et
/// lignes demandés, ou un code d'erreur (`pageNotFound`, `notDatabase`, `viewNotFound`,
/// `propertyNotFound`, `unsupportedQuery`, `unknownSource`).
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WidgetResult {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "number"))]
    pub count: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional, type = "number"))]
    pub total: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub value: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub groups: Option<Vec<SummaryGroup>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub rows: Option<Vec<SummaryRow>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub columns: Option<Vec<SummaryColumn>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub aggregated: Option<SummaryColumn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub grouped: Option<SummaryColumn>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub error: Option<String>,
}

impl WidgetResult {
    fn failed(id: &str, code: &str) -> Self {
        WidgetResult {
            id: id.to_owned(),
            error: Some(code.to_owned()),
            ..Self::default()
        }
    }
}

/// Code d'une erreur de requête, pour l'interface (traduit par `dashboard.errors.*`).
fn code(error: &CoreError) -> &'static str {
    match error {
        CoreError::PageNotFound(_) => "pageNotFound",
        CoreError::UnsupportedQuery(reason) if reason.contains("pas une base") => "notDatabase",
        CoreError::UnsupportedQuery(reason) if reason.contains("propriété introuvable") => "propertyNotFound",
        CoreError::UnsupportedQuery(_) => "unsupportedQuery",
        _ => "failed",
    }
}

/// Filtres d'une vue d'une base : `None` si la vue n'existe plus.
fn view_filters(views: &[Value], view_id: &str) -> Option<FilterGroup> {
    let view = views
        .iter()
        .find(|v| v.get("id").and_then(Value::as_str) == Some(view_id))?;
    let query: RowQuery = serde_json::from_value(view.clone()).unwrap_or_default();
    Some(FilterGroup {
        mode: query.filter_mode,
        filters: query.filters,
    })
}

impl SqliteStore {
    /// Exécute les requêtes des widgets d'un tableau de bord, groupées par base. `today` : jour de
    /// référence des dates relatives (`AAAA-MM-JJ`), le jour local sinon.
    pub fn dashboard_run(&self, page_id: &str, today: Option<&str>) -> Result<Vec<WidgetResult>> {
        let (kind, content) = self.dashboard_content(page_id)?;
        if kind != PageKind::Dashboard {
            return Err(CoreError::UnsupportedQuery(
                "cette page n'est pas un tableau de bord".into(),
            ));
        }
        let widgets = content
            .get("widgets")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        self.run_widgets(&widgets, today)
    }

    /// Exécute les requêtes de widgets donnés (ceux affichés, même pas encore enregistrés),
    /// groupées par base : les lignes de chaque base ne sont lues qu'une fois.
    pub fn run_widgets(&self, widgets: &[Value], today: Option<&str>) -> Result<Vec<WidgetResult>> {
        let mut results: Vec<Option<WidgetResult>> = vec![None; widgets.len()];
        // Base → (rang du widget, requête) ; les vues de chaque base lues une fois.
        let mut by_base: BTreeMap<String, Vec<(usize, RowSummary)>> = BTreeMap::new();
        let mut views: BTreeMap<String, Result<Vec<Value>>> = BTreeMap::new();
        for (i, widget) in widgets.iter().enumerate() {
            let id = widget.get("id").and_then(Value::as_str).unwrap_or_default();
            let Some(raw) = widget.get("query").filter(|q| !q.is_null()) else {
                continue;
            };
            let query: WidgetQuery = match serde_json::from_value(raw.clone()) {
                Ok(query) => query,
                Err(_) => {
                    results[i] = Some(WidgetResult::failed(id, "unsupportedQuery"));
                    continue;
                }
            };
            if query.source != "database" {
                results[i] = Some(WidgetResult::failed(id, "unknownSource"));
                continue;
            }
            let mut groups = Vec::new();
            if let Some(view_id) = query.view_id.as_deref().filter(|v| !v.is_empty()) {
                let base_views = views
                    .entry(query.page_id.clone())
                    .or_insert_with(|| self.database_views(&query.page_id));
                let found = match base_views {
                    Ok(list) => view_filters(list, view_id),
                    Err(error) => {
                        results[i] = Some(WidgetResult::failed(id, code(error)));
                        continue;
                    }
                };
                match found {
                    Some(group) => groups.push(FilterItem::Group(group)),
                    None => {
                        results[i] = Some(WidgetResult::failed(id, "viewNotFound"));
                        continue;
                    }
                }
            }
            if !query.filters.is_empty() {
                groups.push(FilterItem::Group(FilterGroup {
                    mode: query.filter_mode,
                    filters: query.filters,
                }));
            }
            by_base.entry(query.page_id).or_default().push((
                i,
                RowSummary {
                    query: RowQuery {
                        filters: groups,
                        filter_mode: FilterMode::And,
                        sorts: query.sorts,
                        today: today.map(str::to_owned),
                    },
                    aggregate: query.aggregate,
                    group_by: query.group_by,
                    rows: query.rows,
                },
            ));
        }

        for (base, items) in by_base {
            // Le total de la base : un résumé sans filtre, calculé avec les autres.
            let mut queries: Vec<RowSummary> = items.iter().map(|(_, q)| q.clone()).collect();
            queries.push(RowSummary {
                query: RowQuery {
                    today: today.map(str::to_owned),
                    ..RowQuery::default()
                },
                ..RowSummary::default()
            });
            // Une demande fautive (propriété disparue…) ne doit pas priver les autres widgets de
            // la base de leur résultat : on retombe alors sur un calcul widget par widget.
            let summaries = self
                .summarize_rows(&base, &queries)
                .map(Some)
                .or_else(|error| match error {
                    CoreError::UnsupportedQuery(_) => Ok(None),
                    other => Err(other),
                });
            let total = |s: &[crate::database::Summary]| s.last().map(|t| t.count as u64);
            for (k, (i, item)) in items.iter().enumerate() {
                let id = widgets[*i].get("id").and_then(Value::as_str).unwrap_or_default();
                let single;
                let (summary, total) = match &summaries {
                    Ok(Some(all)) => (Ok(all[k].clone()), total(all)),
                    Ok(None) => {
                        single =
                            self.summarize_rows(&base, &[item.clone(), queries.last().cloned().unwrap_or_default()]);
                        match &single {
                            Ok(pair) => (Ok(pair[0].clone()), total(pair)),
                            Err(error) => (Err(code(error)), None),
                        }
                    }
                    Err(error) => (Err(code(error)), None),
                };
                results[*i] = Some(match summary {
                    Ok(summary) => WidgetResult {
                        id: id.to_owned(),
                        count: Some(summary.count as u64),
                        total,
                        value: summary.value,
                        groups: summary.groups,
                        rows: summary.rows,
                        columns: summary.columns,
                        aggregated: summary.aggregated,
                        grouped: summary.grouped,
                        error: None,
                    },
                    Err(code) => WidgetResult::failed(id, code),
                });
            }
        }
        // Widgets sans requête (note…) : rien à calculer, ils ne figurent pas dans le résultat.
        Ok(results.into_iter().flatten().collect())
    }

    /// Type et contenu d'une page, sans ses lignes ni ses pages de carnet.
    fn dashboard_content(&self, page_id: &str) -> Result<(PageKind, Value)> {
        use rusqlite::OptionalExtension;
        let (kind, content): (String, Option<String>) = self
            .conn
            .query_row(
                "SELECT kind, CASE WHEN json_valid(content) THEN content END FROM pages WHERE id = ?1",
                [page_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(page_id.to_owned()))?;
        let content = content
            .and_then(|c| serde_json::from_str(&c).ok())
            .unwrap_or(Value::Null);
        Ok((PageKind::parse(&kind), content))
    }

    /// Vues d'une base (leurs filtres), sans lire ses lignes.
    fn database_views(&self, page_id: &str) -> Result<Vec<Value>> {
        use rusqlite::OptionalExtension;
        let (kind, views): (String, Option<String>) = self
            .conn
            .query_row(
                "SELECT kind, CASE WHEN json_valid(content) THEN content -> '$.views' END
                 FROM pages WHERE id = ?1",
                [page_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(page_id.to_owned()))?;
        if PageKind::parse(&kind) != PageKind::Database {
            return Err(CoreError::UnsupportedQuery("cette page n'est pas une base".into()));
        }
        Ok(views.and_then(|v| serde_json::from_str(&v).ok()).unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    fn create(store: &SqliteStore, kind: PageKind, title: &str, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        id
    }

    fn base(store: &SqliteStore) -> String {
        let rows: Vec<Value> = (0..10)
            .map(|i| {
                json!({ "id": format!("r{i}"), "cells": {
                    "title": format!("Tâche {i}"),
                    "statut": if i < 3 { "Terminé" } else { "En cours" },
                    "prix": i * 10,
                } })
            })
            .collect();
        create(
            store,
            PageKind::Database,
            "Tâches",
            json!({
                "properties": [
                    { "id": "title", "name": "Nom", "type": "title" },
                    { "id": "statut", "name": "Statut", "type": "select", "options": [
                        { "id": "Terminé", "name": "Terminé" }, { "id": "En cours", "name": "En cours" }
                    ] },
                    { "id": "prix", "name": "Prix", "type": "number" }
                ],
                "rows": rows,
                "views": [
                    { "id": "v-all", "type": "table", "name": "Tout" },
                    { "id": "v-open", "type": "table", "name": "Ouverts", "filters": [
                        { "propertyId": "statut", "operator": "notEquals", "value": "Terminé" }
                    ] }
                ]
            }),
        )
    }

    #[test]
    fn widgets_are_counted_per_base_with_view_and_own_filters() {
        let store = SqliteStore::open_in_memory().unwrap();
        let db = base(&store);
        let note = create(
            &store,
            PageKind::Document,
            "Note",
            json!({ "type": "doc", "content": [] }),
        );
        let dashboard = create(
            &store,
            PageKind::Dashboard,
            "Suivi",
            json!({ "widgets": [
                { "id": "all", "query": { "source": "database", "pageId": db } },
                { "id": "open", "query": { "source": "database", "pageId": db, "viewId": "v-open" } },
                { "id": "cheap", "query": { "source": "database", "pageId": db, "viewId": "v-open",
                    "filters": [{ "propertyId": "prix", "operator": "less", "value": "60" }] } },
                { "id": "text", "view": { "type": "note", "text": "Bonjour" } },
                { "id": "gone-view", "query": { "source": "database", "pageId": db, "viewId": "v-x" } },
                { "id": "gone-base", "query": { "source": "database", "pageId": "nope" } },
                { "id": "doc", "query": { "source": "database", "pageId": note } },
                { "id": "github", "query": { "source": "github" } }
            ] }),
        );
        let results = store.dashboard_run(&dashboard, None).unwrap();
        let by_id = |id: &str| results.iter().find(|r| r.id == id).cloned().unwrap();
        assert_eq!((by_id("all").count, by_id("all").total), (Some(10), Some(10)));
        assert_eq!(by_id("open").count, Some(7));
        // Vue « Ouverts » (3 à 9) et prix < 60 (0 à 5) : 3, 4, 5.
        assert_eq!(by_id("cheap").count, Some(3));
        assert!(results.iter().all(|r| r.id != "text"));
        assert_eq!(by_id("gone-view").error.as_deref(), Some("viewNotFound"));
        assert_eq!(by_id("gone-base").error.as_deref(), Some("pageNotFound"));
        assert_eq!(by_id("doc").error.as_deref(), Some("notDatabase"));
        assert_eq!(by_id("github").error.as_deref(), Some("unknownSource"));
        // Une autre page n'est pas un tableau de bord.
        assert!(store.dashboard_run(&db, None).is_err());
    }

    #[test]
    fn grouped_counts_match_one_query_at_a_time() {
        let store = SqliteStore::open_in_memory().unwrap();
        let db = base(&store);
        let queries: Vec<RowQuery> = [
            json!({}),
            json!({ "filters": [{ "propertyId": "statut", "operator": "equals", "value": "Terminé" }] }),
            json!({ "filterMode": "or", "filters": [
                { "propertyId": "prix", "operator": "greater", "value": "70" },
                { "propertyId": "title", "operator": "contains", "value": "tache 1" }
            ] }),
        ]
        .into_iter()
        .map(|q| serde_json::from_value(q).unwrap())
        .collect();
        let grouped = store.count_rows(&db, &queries).unwrap();
        let alone: Vec<usize> = queries
            .iter()
            .map(|q| store.query_rows(&db, q).unwrap().len())
            .collect();
        assert_eq!(grouped, alone);
        assert_eq!(grouped, [10, 3, 3]);
        assert_eq!(store.count_rows(&db, &[]).unwrap(), Vec::<usize>::new());
    }

    /// Nombres en `f64` des deux côtés : `6` (lu) et `6.0` (calculé) sont égaux.
    fn numbers_as_f64(value: Value) -> Value {
        match value {
            Value::Number(n) => json!(n.as_f64().unwrap()),
            Value::Array(items) => Value::Array(items.into_iter().map(numbers_as_f64).collect()),
            Value::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, numbers_as_f64(v))).collect()),
            other => other,
        }
    }

    #[test]
    fn shared_summary_cases() {
        let suite: Value = serde_json::from_str(include_str!("../tests/fixtures/dashboard_summaries.json")).unwrap();
        let store = SqliteStore::open_in_memory().unwrap();
        let db = create(&store, PageKind::Database, "Ventes", suite["database"].clone());
        let today = suite["today"].as_str();
        let mut widgets = Vec::new();
        let mut cases = Vec::new();
        for (list, failing) in [("cases", false), ("errors", true)] {
            for case in suite[list].as_array().unwrap() {
                let mut query = case["summary"].clone();
                query["source"] = json!("database");
                query["pageId"] = json!(db);
                widgets.push(json!({ "id": format!("w{}", widgets.len()), "query": query }));
                cases.push((case, failing));
            }
        }
        // Tous dans un même appel : une demande fautive ne prive pas les autres de résultat.
        let results = store.run_widgets(&widgets, today).unwrap();
        assert_eq!(results.len(), cases.len());
        for (result, (case, failing)) in results.into_iter().zip(cases) {
            let name = case["name"].as_str().unwrap();
            if failing {
                assert_eq!(result.error.as_deref(), case["code"].as_str(), "{name}");
                continue;
            }
            assert_eq!(result.total, Some(6), "{name}");
            let mut got = serde_json::to_value(&result).unwrap();
            let object = got.as_object_mut().unwrap();
            object.remove("id");
            object.remove("total");
            assert_eq!(numbers_as_f64(got), numbers_as_f64(case["expected"].clone()), "{name}");
        }
    }
}
