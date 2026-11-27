//! Relations indexées entre pages (#96, ADR 0003) : table `links`, remplie à l'écriture.
//!
//! Chaque enregistrement d'un document remplace ses lignes, dans la même transaction que le
//! contenu : les rétroliens d'une page se lisent alors par l'index `links_target`, sans relire un
//! seul document. Une page supprimée emporte ses liens (`ON DELETE CASCADE`) ; les liens qui la
//! visent restent, pour revenir avec elle si elle est restaurée.

use std::collections::BTreeSet;

use rusqlite::params;
use serde_json::Value;

use crate::error::Result;
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Nœuds d'un document qui citent une page : mention en ligne (`[[`), bloc « page », et citation
/// de bloc ou bloc synchronisé (`blockRef`, #21 : la page citée affiche alors ses rétroliens).
pub const LINK_NODES: [&str; 3] = ["pageMention", "pageLink", "blockRef"];

/// Liens d'un contenu : (page citée, type de nœud), sans doublon. Les documents en ont, les
/// bases dans le contenu riche de leurs lignes (#163) : la base cite alors la page, et les
/// projets par leurs pages rattachées.
pub fn extract(kind: &PageKind, content: &Value) -> BTreeSet<(String, &'static str)> {
    let mut links = BTreeSet::new();
    match kind {
        PageKind::Document => visit(content, &mut links, ISSUE_LINK),
        PageKind::Database => {
            // Relations (#128) : la base cite chaque base liée (une seule ligne par base).
            for property in content
                .get("properties")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if property.get("type").and_then(Value::as_str) != Some("relation") {
                    continue;
                }
                let target = property
                    .get("relation")
                    .and_then(|r| r.get("databaseId"))
                    .and_then(Value::as_str);
                if let Some(target) = target.filter(|t| !t.is_empty()) {
                    links.insert((target.to_owned(), RELATION_LINK));
                }
            }
            for row in content.get("rows").and_then(Value::as_array).into_iter().flatten() {
                if let Some(row_content) = row.get("content") {
                    visit(row_content, &mut links, ROADMAP_LINK);
                }
            }
        }
        // Projet (C2.1) : chaque page rattachée est citée, et le projet apparaît dans ses rétroliens.
        PageKind::Project => {
            for link in content.get("links").and_then(Value::as_array).into_iter().flatten() {
                if let Some(target) = link.get("pageId").and_then(Value::as_str) {
                    links.insert((target.to_owned(), PROJECT_LINK));
                }
            }
        }
        _ => {}
    }
    links
}

/// Genre de lien d'une base vers une base liée par une propriété Relation (`links.kind`, #128).
pub const RELATION_LINK: &str = "relation";

/// Genre de lien d'une page rattachée à un projet (`links.kind`).
pub const PROJECT_LINK: &str = "projectLink";

/// Genre de lien d'un document vers une issue GitHub (bloc `githubIssue`, C3.6).
pub const ISSUE_LINK: &str = "issue";

/// Genre de lien d'un élément de roadmap (ligne d'une base, dans son contenu) vers une issue.
pub const ROADMAP_LINK: &str = "roadmap-item";

/// Cible d'une issue dans `links` : `github:owner/repo#n`, en minuscules (GitHub ne distingue pas
/// la casse des propriétaires ni des dépôts). `None` si la référence n'a pas cette forme.
pub fn issue_target(reference: &str) -> Option<String> {
    let (repo, number) = reference.trim().rsplit_once('#')?;
    let (owner, name) = repo.split_once('/')?;
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if !valid(owner) || !valid(name) || number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let number: u64 = number.parse().ok().filter(|n| *n > 0)?;
    Some(format!(
        "github:{}/{}#{number}",
        owner.to_lowercase(),
        name.to_lowercase()
    ))
}

/// `issue_kind` : genre des liens vers une issue (document ou ligne de base).
fn visit(value: &Value, links: &mut BTreeSet<(String, &'static str)>, issue_kind: &'static str) {
    match value {
        Value::Object(node) => {
            let kind = node
                .get("type")
                .and_then(Value::as_str)
                .and_then(|t| LINK_NODES.iter().find(|k| **k == t));
            if let Some(kind) = kind {
                if let Some(target) = node.get("attrs").and_then(|a| a.get("pageId")).and_then(Value::as_str) {
                    links.insert((target.to_owned(), *kind));
                }
            }
            // Bloc d'issue GitHub (C3.4) : la page, ou l'élément de roadmap, cite l'issue.
            if node.get("type").and_then(Value::as_str) == Some("githubIssue") {
                let reference = node
                    .get("attrs")
                    .and_then(|a| a.get("reference"))
                    .and_then(Value::as_str);
                if let Some(target) = reference.and_then(issue_target) {
                    links.insert((target, issue_kind));
                }
            }
            // Une mention ne contient rien d'autre ; seul `content` porte des enfants.
            if let Some(children) = node.get("content") {
                visit(children, links, issue_kind);
            }
            // Note de bas de page (L1.1) : ses mentions sont dans son attribut `content`.
            if node.get("type").and_then(Value::as_str) == Some("footnote") {
                if let Some(content) = node.get("attrs").and_then(|a| a.get("content")) {
                    visit(content, links, issue_kind);
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| visit(item, links, issue_kind)),
        _ => {}
    }
}

/// Rattrapage de la migration n° 7 : les mêmes liens que [`extract`], calculés par SQLite pour les
/// documents existants (seulement ceux qui contiennent une mention ou un bloc « page »).
macro_rules! backfill_sql {
    () => {
        r#"
    INSERT OR IGNORE INTO links (source, target, kind)
    SELECT p.id, json_extract(j.value, '$.attrs.pageId'), json_extract(j.value, '$.type')
    FROM pages p, json_tree(p.content) j
    WHERE p.kind = 'document'
      AND (instr(p.content, '"pageMention"') > 0 OR instr(p.content, '"pageLink"') > 0)
      AND json_valid(p.content)
      AND j.type = 'object'
      AND json_extract(j.value, '$.type') IN ('pageMention', 'pageLink')
      AND json_type(j.value, '$.attrs.pageId') = 'text';
"#
    };
}

#[cfg(test)]
const BACKFILL: &str = backfill_sql!();

/// Migration n° 7 : la table, son index par cible, puis le rattrapage des documents existants.
pub(crate) const MIGRATION: &str = concat!(
    r#"
    CREATE TABLE links (
        source  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        target  TEXT NOT NULL,
        kind    TEXT NOT NULL,
        PRIMARY KEY (source, target, kind)
    ) WITHOUT ROWID;
    CREATE INDEX links_target ON links(target);
"#,
    backfill_sql!()
);

impl SqliteStore {
    /// Remplace les liens de `source` par ceux de son contenu. À appeler dans la transaction qui
    /// écrit ce contenu.
    pub(crate) fn index_links(&self, source: &str, kind: &PageKind, content: &Value) -> Result<()> {
        let wanted = extract(kind, content);
        // Le plus souvent (saisie de texte), les liens ne changent pas : rien n'est réécrit.
        let current: BTreeSet<(String, String)> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT target, kind FROM links WHERE source = ?1")?;
            let rows = stmt.query_map([source], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        let wanted_rows: BTreeSet<(String, String)> =
            wanted.iter().map(|(t, k)| (t.clone(), (*k).to_owned())).collect();
        if current == wanted_rows {
            return Ok(());
        }
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM links WHERE source = ?1 AND target = ?2 AND kind = ?3")?;
        for (target, kind) in current.difference(&wanted_rows) {
            delete.execute(params![source, target, kind])?;
        }
        let mut insert = self
            .conn
            .prepare_cached("INSERT OR IGNORE INTO links (source, target, kind) VALUES (?1, ?2, ?3)")?;
        for (target, kind) in wanted_rows.difference(&current) {
            insert.execute(params![source, target, kind])?;
        }
        Ok(())
    }

    /// Recalcule les liens d'une page à partir de son contenu enregistré (restauration). Un contenu
    /// illisible n'a pas de liens.
    pub(crate) fn reindex_links(&self, source: &str) -> Result<()> {
        let (kind, raw): (String, String) =
            self.conn
                .query_row("SELECT kind, content FROM pages WHERE id = ?1", [source], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
        let kind = PageKind::parse(&kind);
        // Base : ses lignes (et leur contenu riche, #163) sont dans `db_rows`.
        let content = match kind {
            PageKind::Database => self.get_page(source).map(|p| p.content).unwrap_or(Value::Null),
            _ => serde_json::from_str(&raw).unwrap_or(Value::Null),
        };
        self.index_links(source, &kind, &content)
    }

    /// Pages qui citent `target` (mention ou bloc « page »), elle-même exclue, dans l'ordre de
    /// l'arborescence. Lu par l'index : ne dépend pas du nombre de pages.
    pub fn backlinks(&self, target: &str) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT p.id FROM pages p
             WHERE p.id IN (SELECT source FROM links WHERE target = ?1) AND p.id <> ?1
             ORDER BY p.position, p.id",
        )?;
        let rows = stmt.query_map([target], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Pages citées par `source` (tests, diagnostic).
    pub fn outgoing_links(&self, source: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT DISTINCT target FROM links WHERE source = ?1 ORDER BY target")?;
        let rows = stmt.query_map([source], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    fn mention(id: &str) -> Value {
        json!({ "type": "pageMention", "attrs": { "pageId": id, "title": "x" } })
    }

    fn doc(nodes: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": nodes }] })
    }

    fn page(store: &SqliteStore, title: &str) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    fn write(store: &SqliteStore, id: &str, content: Value) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    #[test]
    fn extract_finds_mentions_and_page_blocks_once() {
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [mention("a"), mention("a"), { "type": "text", "text": "b" }] },
            { "type": "pageLink", "attrs": { "pageId": "b" } },
            { "type": "columns", "content": [{ "type": "column", "content": [
                { "type": "paragraph", "content": [mention("c")] }
            ]}]},
            { "type": "pageMention", "attrs": { "pageId": 3 } },
        ]});
        let links: Vec<_> = extract(&PageKind::Document, &content).into_iter().collect();
        assert_eq!(
            links,
            [
                ("a".to_owned(), "pageMention"),
                ("b".to_owned(), "pageLink"),
                ("c".to_owned(), "pageMention")
            ]
        );
        assert!(extract(&PageKind::Notebook, &content).is_empty());
    }

    #[test]
    fn extract_counts_block_quotes_as_links() {
        let content = json!({ "type": "doc", "content": [
            { "type": "blockRef", "attrs": { "pageId": "a", "blockId": "x1y2z3", "mode": "quote" } },
            { "type": "blockRef", "attrs": { "pageId": "a", "blockId": "q9w8e7", "mode": "synced" } },
            // Citation pas encore choisie : aucune page.
            { "type": "blockRef", "attrs": { "pageId": null, "blockId": null } },
        ]});
        let links: Vec<_> = extract(&PageKind::Document, &content).into_iter().collect();
        assert_eq!(links, [("a".to_owned(), "blockRef")]);
    }

    #[test]
    fn extract_reads_mentions_inside_footnotes() {
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Voir" },
                { "type": "footnote", "attrs": { "content": [{ "type": "text", "text": "Source " }, mention("annexe")] } }
            ] }
        ] });
        assert_eq!(
            extract(&PageKind::Document, &content),
            BTreeSet::from([("annexe".to_owned(), "pageMention")])
        );
    }

    #[test]
    fn database_relations_are_indexed() {
        let content = |targets: &[&str]| {
            json!({
                "properties": targets
                    .iter()
                    .map(|t| json!({ "id": t, "type": "relation", "relation": { "databaseId": t } }))
                    .chain([json!({ "id": "x", "type": "relation" }), json!({ "id": "n", "type": "number" })])
                    .collect::<Vec<_>>(),
                "rows": [],
                "views": [],
            })
        };
        assert_eq!(
            extract(&PageKind::Database, &content(&["taches", "taches", "equipe"])),
            BTreeSet::from([
                ("equipe".to_owned(), RELATION_LINK),
                ("taches".to_owned(), RELATION_LINK)
            ])
        );
        // Base enregistrée : la base liée la voit dans ses rétroliens, et plus quand la relation part.
        let store = SqliteStore::open_in_memory().unwrap();
        let new = |title: &str| {
            store
                .create_page(NewPage {
                    parent_id: None,
                    title: title.into(),
                    icon: None,
                    kind: PageKind::Database,
                })
                .unwrap()
                .id
        };
        let (projects, tasks) = (new("Projets"), new("Tâches"));
        write(&store, &projects, content(&[&tasks]));
        assert_eq!(store.backlinks(&tasks).unwrap(), std::slice::from_ref(&projects));
        write(&store, &projects, content(&[]));
        assert!(store.backlinks(&tasks).unwrap().is_empty());
    }

    #[test]
    fn github_issues_are_linked_from_documents_and_roadmap_items() {
        assert_eq!(
            issue_target(" Acme/API.rs#42 ").as_deref(),
            Some("github:acme/api.rs#42")
        );
        for bad in ["acme/api", "acme#4", "acme/api#0", "acme/api#x", "a b/c#1", "/api#1"] {
            assert_eq!(issue_target(bad), None, "{bad}");
        }
        let issue = |reference: &str| json!({ "type": "githubIssue", "attrs": { "reference": reference } });
        let document = json!({ "type": "doc", "content": [issue("acme/api#42"), issue("Acme/Api#42"), issue("")] });
        assert_eq!(
            extract(&PageKind::Document, &document),
            BTreeSet::from([("github:acme/api#42".to_owned(), ISSUE_LINK)])
        );
        let roadmap = json!({
            "properties": [],
            "rows": [
                { "id": "r1", "cells": {}, "content": { "type": "doc", "content": [issue("acme/api#7")] } },
                { "id": "r2", "cells": {} }
            ],
            "views": [],
        });
        assert_eq!(
            extract(&PageKind::Database, &roadmap),
            BTreeSet::from([("github:acme/api#7".to_owned(), ROADMAP_LINK)])
        );
        // Enregistrées : l'issue retrouve la page et la roadmap qui la citent, par l'index.
        let store = SqliteStore::open_in_memory().unwrap();
        let notes = page(&store, "Notes");
        write(
            &store,
            &notes,
            json!({ "type": "doc", "content": [issue("acme/api#7")] }),
        );
        let base = store
            .create_page(NewPage {
                parent_id: None,
                title: "Roadmap".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id;
        write(&store, &base, roadmap);
        let mut found = store.backlinks("github:acme/api#7").unwrap();
        found.sort();
        let mut expected = vec![notes.clone(), base.clone()];
        expected.sort();
        assert_eq!(found, expected);
        write(&store, &notes, doc(vec![]));
        assert_eq!(store.backlinks("github:acme/api#7").unwrap(), vec![base]);
    }

    #[test]
    fn project_pages_are_linked_and_see_the_project() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (idea, plan) = (page(&store, "Idées"), page(&store, "Plan"));
        let project = store
            .create_page(NewPage {
                parent_id: None,
                title: "Projet".into(),
                icon: None,
                kind: PageKind::Project,
            })
            .unwrap()
            .id;
        let content = |ids: &[&str]| {
            json!({
                "status": "active",
                "milestones": [],
                "links": ids.iter().map(|id| json!({ "pageId": id, "role": "document" })).collect::<Vec<_>>(),
            })
        };
        write(&store, &project, content(&[&idea, &plan, &plan]));
        assert_eq!(
            extract(&PageKind::Project, &content(&[&idea])),
            BTreeSet::from([(idea.clone(), PROJECT_LINK)])
        );
        assert_eq!(store.backlinks(&idea).unwrap(), std::slice::from_ref(&project));
        assert_eq!(store.backlinks(&plan).unwrap(), std::slice::from_ref(&project));
        // Page détachée : le projet ne la cite plus.
        write(&store, &project, content(&[&plan]));
        assert!(store.backlinks(&idea).unwrap().is_empty());
        // Contenu mal formé : refusé, rien ne change.
        let bad = store.update_page(
            &project,
            PagePatch {
                content: Some(json!({ "links": "pas une liste" })),
                ..Default::default()
            },
        );
        assert!(bad.is_err());
        assert_eq!(store.backlinks(&plan).unwrap(), std::slice::from_ref(&project));
    }

    #[test]
    fn backlinks_follow_every_write() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let (a, b) = (page(&store, "A"), page(&store, "B"));
        write(&store, &a, doc(vec![mention(&target)]));
        write(&store, &b, doc(vec![mention(&target), mention(&b)]));
        assert_eq!(store.backlinks(&target).unwrap(), [a.clone(), b.clone()]);
        // Une page qui se cite elle-même n'est pas son propre rétrolien.
        assert!(store.backlinks(&b).unwrap().is_empty());

        // Mention retirée : le lien part avec elle.
        write(&store, &a, doc(vec![]));
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&b));

        // Corbeille : la source part avec ses liens, et revient avec eux.
        store.trash_page(&b).unwrap();
        assert!(store.backlinks(&target).unwrap().is_empty());
        store.trash_restore(&b, None).unwrap();
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&b));

        // Page reçue d'un autre appareil (synchronisation, archive) : indexée aussi.
        let mut copy = store.get_page(&a).unwrap();
        copy.id = "venue-d-ailleurs".into();
        copy.content = doc(vec![mention(&target)]);
        store.import_page(&copy).unwrap();
        let mut sources = store.backlinks(&target).unwrap();
        sources.sort();
        let mut expected = vec![b.clone(), copy.id.clone()];
        expected.sort();
        assert_eq!(sources, expected);

        // Renommer ou déplacer ne touche pas aux liens.
        store
            .update_page(
                &b,
                PagePatch {
                    title: Some("B renommée".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let mut expected = vec![b.clone(), target.clone()];
        expected.sort();
        assert_eq!(store.outgoing_links(&b).unwrap(), expected);
    }

    #[test]
    fn backfill_matches_extract() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let source = page(&store, "Source");
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [mention(&target), mention("disparue")] },
            { "type": "pageLink", "attrs": { "pageId": &target } },
            { "type": "pageMention", "attrs": { "pageId": null } },
        ]});
        write(&store, &source, content.clone());
        let indexed: Vec<(String, String, String)> = rows(&store);
        store.conn.execute("DELETE FROM links", []).unwrap();
        store.conn.execute_batch(BACKFILL).unwrap();
        assert_eq!(rows(&store), indexed);
        assert_eq!(indexed.len(), extract(&PageKind::Document, &content).len());
    }

    /// Base d'avant #96 (schéma 6) avec des mentions : la migration n° 7 remplit `links`.
    #[test]
    fn migration_backfills_existing_documents() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..6], None).unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, ?2, ?3, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(insert, params!["cible", "document", r#"{"type":"doc"}"#])
                .unwrap();
            let cites = doc(vec![mention("cible")]).to_string();
            conn.execute(insert, params!["source", "document", cites]).unwrap();
            // Un carnet ne cite rien ; un contenu illisible est ignoré sans bloquer la migration.
            conn.execute(insert, params!["carnet", "notebook", cites]).unwrap();
            conn.execute(insert, params!["abimee", "document", r#"{"type":"pageMention""#])
                .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks("cible").unwrap(), ["source"]);
        assert!(store.outgoing_links("carnet").unwrap().is_empty());
        assert!(dir.path().join("backups").exists());
    }

    fn rows(store: &SqliteStore) -> Vec<(String, String, String)> {
        let mut stmt = store
            .conn
            .prepare("SELECT source, target, kind FROM links ORDER BY source, target, kind")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap()
    }
}
