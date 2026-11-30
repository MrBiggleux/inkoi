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
//!   l'import et au retour de la corbeille.
//!
//! Le schéma d'une page est **posé par ce module**, à chaque écriture de contenu
//! ([`schema_after`]) : aucun appelant ne le choisit. Un document ou une base passe au schéma 2
//! dès que son contenu cite une image en pièce jointe (ADR 0020 §7), et n'en redescend pas ; les
//! autres types sont en 1, les carnets en 2.
//!
//! Les champs non typés sont gardés (`rest`) : relire puis réécrire une vue ne perd rien.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::model::PageKind;

/// Schéma d'un contenu écrit avant le versionnage, et de tout contenu qui ne demande rien de plus.
pub const FIRST_SCHEMA: u16 = 1;

/// Schéma d'un document ou d'une base qui cite une image en pièce jointe (ADR 0020 §7) : le nœud
/// `image` y porte un attribut `attachment`, qu'une version d'avant retire en réécrivant la page.
pub const ATTACHMENT_IMAGE_SCHEMA: u16 = 2;

/// Dernier schéma que cette version sait lire et écrire, par type de page.
pub fn current_schema(kind: &PageKind) -> Option<u16> {
    match kind {
        // Carnets de plusieurs pages (#2).
        PageKind::Notebook => Some(crate::notebook_pages::NOTEBOOK_SCHEMA),
        // Images en pièces jointes (ADR 0020).
        PageKind::Document | PageKind::Database => Some(known_attachment_image_schema()),
        kind => kind.is_known().then_some(FIRST_SCHEMA),
    }
}

/// Schéma d'une page neuve, sans contenu : celui que [`schema_after`] fait ensuite monter.
pub fn empty_schema(kind: &PageKind) -> Option<u16> {
    match kind {
        PageKind::Notebook => Some(crate::notebook_pages::NOTEBOOK_SCHEMA),
        kind => kind.is_known().then_some(FIRST_SCHEMA),
    }
}

/// Le contenu de cette page peut-il être réécrit par cette version ?
pub fn is_writable(kind: &PageKind, schema: u16) -> bool {
    current_schema(kind).is_some_and(|current| schema <= current)
}

#[cfg(not(test))]
fn known_attachment_image_schema() -> u16 {
    ATTACHMENT_IMAGE_SCHEMA
}

#[cfg(test)]
thread_local! {
    /// Tests : schéma des documents et des bases que la version simulée connaît.
    static KNOWN_SCHEMA: std::cell::Cell<u16> = const { std::cell::Cell::new(ATTACHMENT_IMAGE_SCHEMA) };
}

#[cfg(test)]
fn known_attachment_image_schema() -> u16 {
    KNOWN_SCHEMA.get()
}

/// Tests : exécute `f` comme une version d'Inkoi qui ne connaît, pour les documents et les bases,
/// que le schéma `known` (1 : une version d'avant les images en pièces jointes).
#[cfg(test)]
pub(crate) fn as_version_knowing<T>(known: u16, f: impl FnOnce() -> T) -> T {
    struct Restore(u16);
    impl Drop for Restore {
        fn drop(&mut self) {
            KNOWN_SCHEMA.set(self.0);
        }
    }
    let _restore = Restore(KNOWN_SCHEMA.replace(known));
    f()
}

/// Le document cite-t-il une image en pièce jointe ? Un nœud `image` dont l'attribut
/// `attachment` est un texte non vide, où qu'il soit dans l'arbre (colonnes, encadrés, listes).
/// Un identifiant qui n'en a pas la forme compte aussi : il est gardé dans le document.
fn cites_attachment_image(document: &Value) -> bool {
    // Parcours sans récursion, arrêté à la première image trouvée.
    let mut pending = vec![document];
    while let Some(node) = pending.pop() {
        let Some(node) = node.as_object() else { continue };
        if node.get("type").and_then(Value::as_str) == Some("image")
            && node
                .get("attrs")
                .and_then(|attrs| attrs.get("attachment"))
                .and_then(Value::as_str)
                .is_some_and(|id| !id.is_empty())
        {
            return true;
        }
        if let Some(Value::Array(children)) = node.get("content") {
            pending.extend(children);
        }
    }
    false
}

/// Documents ProseMirror que porte le contenu d'une page : le contenu d'un document, le contenu
/// riche de chaque ligne d'une base (#163). Aucun pour les autres types.
pub fn documents<'a>(kind: &PageKind, content: &'a Value) -> impl Iterator<Item = &'a Value> + 'a {
    let whole = (*kind == PageKind::Document).then_some(content);
    let rows = (*kind == PageKind::Database)
        .then(|| content.get("rows").and_then(Value::as_array))
        .flatten();
    whole
        .into_iter()
        .chain(rows.into_iter().flatten().filter_map(|row| row.get("content")))
}

/// Schéma d'une page après l'écriture de `written`, les documents qu'elle reçoit ([`documents`],
/// ou le contenu d'une seule ligne) : **la seule fonction qui en décide** (ADR 0006, ADR 0020 §7).
///
/// - un document ou une base passe à [`ATTACHMENT_IMAGE_SCHEMA`] dès qu'un document écrit cite
///   une image en pièce jointe ;
/// - le schéma ne redescend pas : une version de la page peut encore citer l'image, le journal
///   Yjs d'un document passé au format 2 y reste (`inkoi-sync`), et savoir qu'aucune ligne d'une
///   base n'en cite plus demanderait de toutes les relire à chaque enregistrement d'une fiche ;
/// - tout autre cas garde `previous` : un schéma que cette version ne connaît pas, un autre
///   type, une entrée scellée du journal (son contenu en clair passe ici avant d'être scellé).
///
/// Une page déjà au schéma 2 ne relit rien : `written` n'est parcouru que tant qu'elle est en 1.
pub fn schema_after<'a>(kind: &PageKind, previous: u16, written: impl IntoIterator<Item = &'a Value>) -> u16 {
    if can_rise(kind, previous) && written.into_iter().any(cites_attachment_image) {
        ATTACHMENT_IMAGE_SCHEMA
    } else {
        previous
    }
}

/// Un contenu peut-il encore faire monter le schéma de cette page ? Faux : inutile de le lire.
pub(crate) fn can_rise(kind: &PageKind, schema: u16) -> bool {
    schema_merges(kind) && schema < ATTACHMENT_IMAGE_SCHEMA
}

/// Types dont le schéma ne redescend pas et se fusionne au plus grand entre deux versions d'une
/// page (ADR 0020 §7) : documents et bases, dont la forme ne change pas d'un schéma à l'autre (le
/// schéma 2 dit seulement qu'un nœud image peut porter un attribut de plus). Un carnet, lui,
/// change de forme entre ses schémas 1 et 2 : son schéma suit toujours son contenu, et une
/// version reçue au schéma 1 est convertie, jamais étiquetée 2.
pub fn schema_merges(kind: &PageKind) -> bool {
    matches!(kind, PageKind::Document | PageKind::Database)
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
/// règles que [`PageContent::read`] pour un type et un schéma que cette version sait écrire, plus,
/// pour une base, la forme du contenu riche de chaque ligne envoyé avec elle : la lecture ne le
/// vérifie pas (une ligne abîmée ne doit pas rendre toute la base illisible), l'écriture si.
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
            array("views")?;
            // Contenu riche d'une ligne envoyé avec la base (copie d'une ligne, #163) : un document,
            // comme celui qu'écrit sa fiche (`set_row_content`). `null` l'efface ; une ligne sans
            // `content` garde le sien. Seule l'écriture le vérifie : une base reçue (import,
            // synchronisation, archive, corbeille) n'est jamais refusée pour une ligne.
            for row in object.get("rows").and_then(Value::as_array).into_iter().flatten() {
                let Some(content) = row.get("content").filter(|c| !c.is_null()) else {
                    continue;
                };
                validate(&PageKind::Document, content).map_err(|e| {
                    let id = row.get("id").and_then(Value::as_str).unwrap_or("?");
                    ContentShapeError(format!("ligne « {id} » : {}", e.0))
                })?;
            }
            Ok(())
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

    /// Contenu riche d'une ligne envoyé avec sa base : vérifié à l'écriture comme celui qu'écrit sa
    /// fiche, jamais à la lecture (une ligne abîmée ne rend pas la base illisible).
    #[test]
    fn a_row_content_written_with_its_base_is_a_document() {
        let base = |row: Value| json!({ "properties": [], "rows": [{ "id": "a" }, row], "views": [] });
        for good in [
            json!({ "id": "r" }),
            json!({ "id": "r", "content": null }),
            json!({ "id": "r", "content": { "type": "doc", "content": [] } }),
        ] {
            assert!(validate(&PageKind::Database, &base(good.clone())).is_ok(), "{good}");
        }
        for bad in [
            json!({ "id": "r", "content": "texte" }),
            json!({ "id": "r", "content": {} }),
            json!({ "id": "r", "content": { "type": "paragraph" } }),
            json!({ "id": "r", "content": { "type": "doc", "content": "x" } }),
        ] {
            let error = validate(&PageKind::Database, &base(bad.clone())).unwrap_err();
            assert!(error.0.starts_with("ligne « r » : "), "{bad} : {}", error.0);
            // La lecture, elle, l'accepte : rien n'est mis en quarantaine pour une ligne.
            assert!(
                PageContent::read(&PageKind::Database, 1, &base(bad.clone())).is_ok(),
                "{bad}"
            );
        }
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
        assert!(!PageContent::read(&PageKind::Document, 2, &doc).unwrap().is_read_only());
        assert!(PageContent::read(&PageKind::Document, 3, &doc).unwrap().is_read_only());
        assert!(PageContent::read(&PageKind::Diagram, 2, &json!({}))
            .unwrap()
            .is_read_only());
        // Même un contenu de forme inattendue est gardé (il n'est pas à nous de juger).
        assert!(PageContent::read(&PageKind::Unknown("x".into()), 1, &json!("texte"))
            .unwrap()
            .is_read_only());
        assert!(is_writable(&PageKind::Notebook, 1));
        assert!(!is_writable(&PageKind::Unknown("journal".into()), 1));
    }

    fn image(attrs: Value) -> Value {
        json!({ "type": "image", "attrs": attrs })
    }

    fn doc_of(blocks: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": blocks })
    }

    const FILE: &str = "0f8fad5b-d9cb-469f-a165-70867728950e.png";

    /// ADR 0020 §7 : la règle, pour un document.
    #[test]
    fn a_document_asks_for_schema_2_when_it_cites_an_attachment_image() {
        let after = |content: &Value| schema_after(&PageKind::Document, 1, documents(&PageKind::Document, content));
        let text = json!({ "type": "paragraph", "content": [{ "type": "text", "text": "attachment" }] });
        // Rien qui demande plus que le schéma 1.
        for content in [
            Value::Null,
            doc_of(vec![]),
            doc_of(vec![text.clone()]),
            doc_of(vec![image(json!({ "src": "https://exemple.fr/a.png" }))]),
            doc_of(vec![image(
                json!({ "src": "data:image/png;base64,AAAA", "attachment": null }),
            )]),
            doc_of(vec![image(json!({ "attachment": "" }))]),
            doc_of(vec![json!({ "type": "image" })]),
            // Pièce jointe ordinaire (fichier) : un autre nœud, connu de toutes les versions.
            doc_of(vec![
                json!({ "type": "attachment", "attrs": { "id": FILE, "attachment": FILE } }),
            ]),
        ] {
            assert_eq!(after(&content), 1, "{content}");
        }
        // Une image en pièce jointe, où qu'elle soit dans l'arbre.
        let cited = image(json!({ "attachment": FILE, "caption": "Vue" }));
        let nested = |node: Value| {
            doc_of(vec![
                text.clone(),
                json!({ "type": "columns", "content": [
                    { "type": "column", "content": [{ "type": "callout", "content": [
                        { "type": "bulletList", "content": [{ "type": "listItem", "content": [node] }] }
                    ] }] },
                    { "type": "column", "content": [text.clone()] },
                ] }),
            ])
        };
        for content in [
            doc_of(vec![cited.clone()]),
            doc_of(vec![text.clone(), cited.clone()]),
            nested(cited.clone()),
            // Les deux à la fois, ou un identifiant qui n'en a pas la forme : gardés dans le document.
            doc_of(vec![image(
                json!({ "src": "https://exemple.fr/a.png", "attachment": FILE }),
            )]),
            doc_of(vec![image(json!({ "attachment": "../ailleurs" }))]),
        ] {
            assert_eq!(after(&content), ATTACHMENT_IMAGE_SCHEMA, "{content}");
        }
        assert_eq!(after(&nested(text.clone())), 1);
    }

    /// La règle pour une base : le contenu riche de ses lignes ; et ce qui ne bouge jamais.
    #[test]
    fn a_database_follows_its_rows_and_the_schema_never_goes_down() {
        let after =
            |kind: &PageKind, previous: u16, content: &Value| schema_after(kind, previous, documents(kind, content));
        let cited = doc_of(vec![image(json!({ "attachment": FILE }))]);
        let plain = doc_of(vec![json!({ "type": "paragraph" })]);
        let base = |rows: Value| json!({ "properties": [], "rows": rows, "views": [] });
        assert_eq!(after(&PageKind::Database, 1, &base(json!([]))), 1);
        assert_eq!(
            after(
                &PageKind::Database,
                1,
                &base(json!([{ "id": "r1" }, { "id": "r2", "content": plain }]))
            ),
            1
        );
        assert_eq!(
            after(
                &PageKind::Database,
                1,
                &base(json!([{ "id": "r1" }, { "id": "r2", "content": cited }]))
            ),
            ATTACHMENT_IMAGE_SCHEMA
        );
        // Le contenu d'une seule ligne, écrit à part (`set_row_content`).
        assert_eq!(
            schema_after(&PageKind::Database, 1, Some(&cited)),
            ATTACHMENT_IMAGE_SCHEMA
        );
        assert_eq!(schema_after(&PageKind::Database, 1, Some(&plain)), 1);
        assert_eq!(schema_after(&PageKind::Database, 1, None), 1);

        // Il ne redescend pas, et un schéma inconnu de cette version n'est jamais touché.
        assert_eq!(after(&PageKind::Document, 2, &plain), 2);
        assert_eq!(after(&PageKind::Document, 7, &cited), 7);
        assert_eq!(after(&PageKind::Database, 2, &base(json!([]))), 2);
        // Les autres types gardent le leur, même avec un contenu qui ressemble à un document.
        for kind in PageKind::KNOWN {
            if matches!(kind, PageKind::Document | PageKind::Database) {
                continue;
            }
            let own = empty_schema(&kind).unwrap();
            assert_eq!(after(&kind, own, &cited), own, "{kind:?}");
            assert_eq!(schema_after(&kind, own, Some(&cited)), own, "{kind:?}");
        }
        assert_eq!(after(&PageKind::Unknown("slides".into()), 4, &cited), 4);
    }

    /// Suite de cas partagée avec le moteur de démonstration (`demoSchema.test.ts`) : les deux
    /// posent le même schéma.
    #[test]
    fn shared_schema_cases() {
        let fixture: Value = serde_json::from_str(include_str!("../tests/fixtures/content_schema_cases.json")).unwrap();
        let cases = fixture["cases"].as_array().unwrap();
        assert!(cases.len() >= 15);
        for case in cases {
            let kind = PageKind::parse(case["kind"].as_str().unwrap());
            let previous = case["previous"].as_u64().unwrap() as u16;
            assert_eq!(
                u64::from(schema_after(&kind, previous, documents(&kind, &case["content"]))),
                case["schema"].as_u64().unwrap(),
                "{}",
                case["name"]
            );
        }
    }

    /// Ce que cette version connaît, et d'où part une page neuve.
    #[test]
    fn known_and_empty_schemas() {
        for kind in PageKind::KNOWN {
            let (known, empty) = (current_schema(&kind).unwrap(), empty_schema(&kind).unwrap());
            let expected = match kind {
                PageKind::Document | PageKind::Database => (2, 1),
                PageKind::Notebook => (2, 2),
                _ => (1, 1),
            };
            assert_eq!((known, empty), expected, "{kind:?}");
            assert!(is_writable(&kind, empty));
        }
        assert_eq!(empty_schema(&PageKind::Unknown("slides".into())), None);
        // Une version d'avant les images en pièces jointes : schéma 1 seul connu.
        as_version_knowing(1, || {
            assert!(is_writable(&PageKind::Document, 1) && is_writable(&PageKind::Database, 1));
            assert!(!is_writable(&PageKind::Document, 2) && !is_writable(&PageKind::Database, 2));
            assert!(is_writable(&PageKind::Notebook, 2));
        });
        assert!(is_writable(&PageKind::Document, 2));
    }
}
