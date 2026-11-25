//! Contenu de page typé et versionné (ADR 0003 §1, issue 94).
//!
//! Le contenu reste stocké tel que l'interface l'écrit (`pages.content`, JSON) ; ce module en
//! donne une **vue typée** par type de page, avec le numéro de schéma de la page
//! (`pages.content_schema`). Il sert à valider une écriture et à protéger ce que cette version ne
//! comprend pas :
//!
//! - un type de page inconnu (`PageKind::Unknown`, version plus récente) donne
//!   `PageContent::Unknown`, conservé tel quel et jamais réécrit ;
//! - un schéma plus récent que celui que cette version connaît pour son type donne aussi un
//!   contenu en lecture seule ;
//! - un schéma ancien se migre : carnets 1 → 2 (`notebook_pages`, #2) à l'ouverture de la base, à
//!   l'import et au retour de la corbeille ; tous les autres types sont en 1.
//!
//! Les champs non typés sont gardés (`rest`) : relire puis réécrire une vue ne perd rien.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::model::PageKind;

/// Schéma d'un contenu écrit avant le versionnage (et de tous les contenus de cette version).
pub const FIRST_SCHEMA: u16 = 1;

/// Dernier schéma que cette version sait lire et écrire, par type de page.
pub fn current_schema(kind: &PageKind) -> Option<u16> {
    match kind {
        // Carnets de plusieurs pages (#2).
        PageKind::Notebook => Some(crate::notebook_pages::NOTEBOOK_SCHEMA),
        kind => kind.is_known().then_some(FIRST_SCHEMA),
    }
}

/// Le contenu de cette page peut-il être réécrit par cette version ?
pub fn is_writable(kind: &PageKind, schema: u16) -> bool {
    current_schema(kind).is_some_and(|current| schema <= current)
}

/// Valeur par défaut de `Page.schema` (serde).
pub(crate) fn first_schema() -> u16 {
    FIRST_SCHEMA
}

/// Document à blocs : JSON ProseMirror (`{ "type": "doc", "content": [...], "attrs"?: {...} }`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DocumentContent {
    #[serde(rename = "type")]
    pub node_type: String,
    #[serde(default)]
    pub content: Vec<Value>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Carnet manuscrit : papier, tracés et décorations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotebookContent {
    #[serde(default)]
    pub paper: Option<String>,
    #[serde(default)]
    pub paper_color: Option<String>,
    #[serde(default)]
    pub strokes: Vec<Value>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Base de données : propriétés, lignes et vues (les lignes sortiront dans `db_rows`, B2).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DatabaseContent {
    #[serde(default)]
    pub properties: Vec<Value>,
    #[serde(default)]
    pub rows: Vec<Value>,
    #[serde(default)]
    pub views: Vec<Value>,
    #[serde(flatten)]
    pub rest: Map<String, Value>,
}

/// Contenu dont la forme appartient encore à l'interface (tableur, diagramme, portfolio,
/// dossier) : un objet, gardé entier.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpaqueContent(pub Map<String, Value>);

/// Vue typée du contenu d'une page.
#[derive(Debug, Clone, PartialEq)]
pub enum PageContent {
    /// Page vierge (contenu `null`), quel que soit son type.
    Empty,
    Document(DocumentContent),
    Notebook(NotebookContent),
    Database(DatabaseContent),
    Spreadsheet(OpaqueContent),
    Folder(OpaqueContent),
    Diagram(OpaqueContent),
    Portfolio(OpaqueContent),
    /// Projet (C2.1) : forme vérifiée par [`validate`], liens indexés (`links.rs`).
    Project(OpaqueContent),
    /// Tableau de bord (C6.1) : forme vérifiée par [`validate`], requêtes exécutées par
    /// `dashboard.rs`.
    Dashboard(OpaqueContent),
    /// Mise en page d'un livre (ADR 0016), validée par le cœur.
    Book(Box<crate::book::BookContent>),
    /// Type ou schéma inconnu de cette version : conservé tel quel, jamais réécrit.
    Unknown {
        kind: String,
        schema: u16,
        raw: Value,
    },
}

/// Pourquoi un contenu n'a pas la forme attendue pour son type.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ContentShapeError(pub String);

/// Vérifie la forme d'un contenu sans le copier (enregistrement : chemin chaud, ADR 0007). Mêmes
/// règles que [`PageContent::read`] pour un type et un schéma que cette version sait écrire.
pub fn validate(kind: &PageKind, value: &Value) -> Result<(), ContentShapeError> {
    if value.is_null() {
        return Ok(());
    }
    let Some(object) = value.as_object() else {
        return Err(ContentShapeError("objet attendu".into()));
    };
    let array = |key: &str| match object.get(key) {
        None | Some(Value::Array(_)) => Ok(()),
        Some(_) => Err(ContentShapeError(format!("« {key} » doit être une liste"))),
    };
    let text = |key: &str| match object.get(key) {
        None | Some(Value::Null | Value::String(_)) => Ok(()),
        Some(_) => Err(ContentShapeError(format!("« {key} » doit être un texte"))),
    };
    match kind {
        PageKind::Document => {
            match object.get("type") {
                Some(Value::String(t)) if t == "doc" => {}
                Some(Value::String(t)) => {
                    return Err(ContentShapeError(format!("nœud racine « {t} » au lieu de « doc »")));
                }
                _ => return Err(ContentShapeError("nœud racine « doc » attendu".into())),
            }
            array("content")
        }
        PageKind::Notebook => {
            text("paper")?;
            text("paperColor")?;
            array("strokes")?;
            array("pages")
        }
        PageKind::Database => {
            array("properties")?;
            array("rows")?;
            array("views")
        }
        PageKind::Book => crate::book::BookContent::from_value(value).map(|_| ()),
        PageKind::Project => {
            text("status")?;
            text("description")?;
            text("start")?;
            text("target")?;
            array("milestones")?;
            array("links")
        }
        PageKind::Dashboard => {
            array("widgets")?;
            // Chaque widget : un objet avec un identifiant ; ses champs inconnus sont gardés.
            for widget in object.get("widgets").and_then(Value::as_array).into_iter().flatten() {
                match widget.get("id") {
                    Some(Value::String(id)) if !id.is_empty() => {}
                    _ => return Err(ContentShapeError("widget sans identifiant".into())),
                }
            }
            Ok(())
        }
        _ => Ok(()),
    }
}

impl PageContent {
    /// Vue d'un contenu, selon le type de la page et son schéma.
    pub fn read(kind: &PageKind, schema: u16, value: &Value) -> Result<Self, ContentShapeError> {
        if !is_writable(kind, schema) {
            return Ok(PageContent::Unknown {
                kind: kind.as_str().to_owned(),
                schema,
                raw: value.clone(),
            });
        }
        if value.is_null() {
            return Ok(PageContent::Empty);
        }
        let shape = |e: serde_json::Error| ContentShapeError(e.to_string());
        let object = || -> Result<Map<String, Value>, ContentShapeError> {
            value
                .as_object()
                .cloned()
                .ok_or_else(|| ContentShapeError("objet attendu".into()))
        };
        Ok(match kind {
            PageKind::Document => {
                let doc: DocumentContent = serde_json::from_value(value.clone()).map_err(shape)?;
                if doc.node_type != "doc" {
                    return Err(ContentShapeError(format!(
                        "nœud racine « {} » au lieu de « doc »",
                        doc.node_type
                    )));
                }
                PageContent::Document(doc)
            }
            PageKind::Notebook => PageContent::Notebook(serde_json::from_value(value.clone()).map_err(shape)?),
            PageKind::Database => PageContent::Database(serde_json::from_value(value.clone()).map_err(shape)?),
            PageKind::Spreadsheet => PageContent::Spreadsheet(OpaqueContent(object()?)),
            PageKind::Folder => PageContent::Folder(OpaqueContent(object()?)),
            PageKind::Diagram => PageContent::Diagram(OpaqueContent(object()?)),
            PageKind::Portfolio => PageContent::Portfolio(OpaqueContent(object()?)),
            PageKind::Project => {
                validate(kind, value)?;
                PageContent::Project(OpaqueContent(object()?))
            }
            PageKind::Dashboard => {
                validate(kind, value)?;
                PageContent::Dashboard(OpaqueContent(object()?))
            }
            PageKind::Book => PageContent::Book(Box::new(crate::book::BookContent::from_value(value)?)),
            PageKind::Unknown(_) => unreachable!("type inconnu traité plus haut"),
        })
    }

    /// Contenu en lecture seule pour cette version.
    pub fn is_read_only(&self) -> bool {
        matches!(self, PageContent::Unknown { .. })
    }

    /// JSON de la vue (ce qui a été lu, champs non typés compris).
    pub fn to_value(&self) -> Value {
        // Ces structures ne contiennent que des `Value` et des chaînes : la sérialisation n'échoue pas.
        let to = |v: serde_json::Result<Value>| v.unwrap_or(Value::Null);
        match self {
            PageContent::Empty => Value::Null,
            PageContent::Document(c) => to(serde_json::to_value(c)),
            PageContent::Notebook(c) => to(serde_json::to_value(c)),
            PageContent::Database(c) => to(serde_json::to_value(c)),
            PageContent::Book(c) => to(serde_json::to_value(c)),
            PageContent::Spreadsheet(c)
            | PageContent::Folder(c)
            | PageContent::Diagram(c)
            | PageContent::Portfolio(c)
            | PageContent::Project(c)
            | PageContent::Dashboard(c) => Value::Object(c.0.clone()),
            PageContent::Unknown { raw, .. } => raw.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn project_shape_is_checked() {
        let project = json!({
            "status": "active",
            "description": "Refonte",
            "start": "2026-11-01",
            "target": null,
            "milestones": [{ "id": "m1", "title": "Bêta", "done": false }],
            "links": [{ "pageId": "p1", "role": "diagram" }],
            "futur": 1,
        });
        let read = PageContent::read(&PageKind::Project, 1, &project).unwrap();
        assert!(matches!(read, PageContent::Project(_)));
        assert_eq!(read.to_value(), project);
        assert!(validate(&PageKind::Project, &json!({})).is_ok());
        for bad in [
            json!([]),
            json!({ "milestones": {} }),
            json!({ "links": "p1" }),
            json!({ "status": 3 }),
            json!({ "target": [] }),
        ] {
            assert!(validate(&PageKind::Project, &bad).is_err(), "{bad}");
            assert!(PageContent::read(&PageKind::Project, 1, &bad).is_err(), "{bad}");
        }
        // Schéma plus récent : lecture seule.
        assert!(PageContent::read(&PageKind::Project, 2, &project)
            .unwrap()
            .is_read_only());
    }

    #[test]
    fn dashboard_shape_is_checked() {
        let dashboard = json!({
            "widgets": [{ "id": "w1", "title": "Ouverts", "x": 0, "y": 0, "w": 3, "h": 2,
                "view": { "type": "count" }, "futur": true }],
        });
        let read = PageContent::read(&PageKind::Dashboard, 1, &dashboard).unwrap();
        assert!(matches!(read, PageContent::Dashboard(_)));
        assert_eq!(read.to_value(), dashboard);
        assert!(validate(&PageKind::Dashboard, &json!({})).is_ok());
        for bad in [
            json!([]),
            json!({ "widgets": {} }),
            json!({ "widgets": [{ "title": "sans id" }] }),
            json!({ "widgets": [{ "id": "" }] }),
        ] {
            assert!(validate(&PageKind::Dashboard, &bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn typed_views_keep_every_field() {
        let doc = json!({ "type": "doc", "content": [{ "type": "paragraph" }], "attrs": { "decorations": [1] } });
        let read = PageContent::read(&PageKind::Document, 1, &doc).unwrap();
        assert!(matches!(read, PageContent::Document(_)));
        assert_eq!(read.to_value(), doc);

        let notebook =
            json!({ "paper": "dotted", "paperColor": "cream", "strokes": [{ "id": "s" }], "decorations": [] });
        assert_eq!(
            PageContent::read(&PageKind::Notebook, 1, &notebook).unwrap().to_value(),
            notebook
        );
        let db = json!({ "properties": [], "rows": [{ "id": "r" }], "views": [], "activeViewId": "v" });
        assert_eq!(PageContent::read(&PageKind::Database, 1, &db).unwrap().to_value(), db);
        let sheet = json!({ "version": 2, "cells": {} });
        assert_eq!(
            PageContent::read(&PageKind::Spreadsheet, 1, &sheet).unwrap().to_value(),
            sheet
        );
        assert_eq!(
            PageContent::read(&PageKind::Diagram, 1, &Value::Null).unwrap(),
            PageContent::Empty
        );
    }

    #[test]
    fn validate_agrees_with_read() {
        let samples = [
            json!(null),
            json!({ "type": "doc", "content": [] }),
            json!({ "type": "doc" }),
            json!({ "type": "paragraph" }),
            json!({ "type": "doc", "content": "x" }),
            json!([1, 2]),
            json!("texte"),
            json!({ "paper": "dotted", "strokes": [] }),
            json!({ "paper": 3 }),
            json!({ "strokes": "beaucoup" }),
            json!({ "rows": [], "views": {} }),
            json!({ "cells": {} }),
        ];
        for kind in PageKind::KNOWN {
            for value in &samples {
                assert_eq!(
                    validate(&kind, value).is_ok(),
                    PageContent::read(&kind, 1, value).is_ok(),
                    "{kind:?} {value}"
                );
            }
        }
    }

    #[test]
    fn wrong_shapes_are_refused() {
        assert!(PageContent::read(&PageKind::Document, 1, &json!({ "type": "paragraph" })).is_err());
        assert!(PageContent::read(&PageKind::Document, 1, &json!([1, 2])).is_err());
        assert!(PageContent::read(&PageKind::Notebook, 1, &json!({ "strokes": "beaucoup" })).is_err());
        assert!(PageContent::read(&PageKind::Diagram, 1, &json!("texte")).is_err());
    }

    #[test]
    fn unknown_kinds_and_newer_schemas_are_read_only() {
        let raw = json!({ "milestones": [1, 2, 3] });
        let project = PageContent::read(&PageKind::Unknown("slides".into()), 1, &raw).unwrap();
        assert!(project.is_read_only());
        assert_eq!(project.to_value(), raw);
        // Un schéma plus récent que celui connu : même règle, même pour un type connu.
        let doc = json!({ "type": "doc", "content": [] });
        assert!(PageContent::read(&PageKind::Document, 2, &doc).unwrap().is_read_only());
        // Même un contenu de forme inattendue est gardé (il n'est pas à nous de juger).
        assert!(PageContent::read(&PageKind::Unknown("x".into()), 1, &json!("texte"))
            .unwrap()
            .is_read_only());
        assert!(is_writable(&PageKind::Notebook, 1));
        assert!(!is_writable(&PageKind::Unknown("journal".into()), 1));
    }
}
