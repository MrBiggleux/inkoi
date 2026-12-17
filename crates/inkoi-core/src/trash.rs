//! Corbeille (`trash`, issue 81) : une page supprimée part avec ses sous-pages et leurs
//! métadonnées dans une seule ligne, colonnes brutes comprises (un contenu illisible y reste tel
//! quel). Elle se restaure à l'identique, ou part pour de bon : à la main, ou après le délai de
//! conservation (`trash.retentionDays`, 30 jours par défaut, 0 : jamais).

use std::collections::HashSet;

use chrono::{DateTime, Duration, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{CoreError, Result};
use crate::model::{PageKind, TrashEntry};
use crate::store::{SqliteStore, PAGE_COLUMNS};

/// Réglage du délai de conservation, en jours (0 : jamais vidée automatiquement).
pub const RETENTION_KEY: &str = "trash.retentionDays";
pub const DEFAULT_RETENTION_DAYS: i64 = 30;

/// Ligne de `pages` telle qu'elle était, sans rien relire ni réécrire.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPage {
    id: String,
    parent_id: Option<String>,
    title: String,
    icon: Option<String>,
    kind: String,
    content: String,
    position: f64,
    created_at: String,
    updated_at: String,
    cover: Option<String>,
    /// Absent des corbeilles écrites avant #94 : schéma 1.
    #[serde(default = "crate::content::first_schema")]
    content_schema: u16,
    /// Lignes d'une base rangées dans `db_rows` (#97), JSON brut ; absentes avant.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    rows: Vec<String>,
    /// Pages d'un carnet rangées dans `notebook_pages` (#2), tracés compris ; absentes avant.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    notebook_pages: Vec<serde_json::Value>,
    /// Régions d'un tableau blanc rangées dans `whiteboard_regions` (ADR 0023) ; absentes avant.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    whiteboard_regions: Vec<crate::whiteboard::RawRegion>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMeta {
    page_id: String,
    pinned: bool,
    tags: String,
    appearance: Option<String>,
    /// Description (#287) ; absente des entrées mises à la corbeille avant.
    #[serde(default)]
    description: Option<String>,
}

/// Contenu d'une ligne de la corbeille : pages de la branche, parents d'abord.
#[derive(Debug, Serialize, Deserialize)]
struct Payload {
    pages: Vec<RawPage>,
    meta: Vec<RawMeta>,
}

impl SqliteStore {
    /// Met une page et toutes ses sous-pages à la corbeille, en une transaction.
    pub fn trash_page(&self, id: &str) -> Result<TrashEntry> {
        self.transaction(|s| s.trash_page_inner(id))
    }

    fn trash_page_inner(&self, id: &str) -> Result<TrashEntry> {
        // Branche entière, parents d'abord (index `pages_parent`).
        let mut stmt = self.conn.prepare(&format!(
            "WITH RECURSIVE branch(id, depth) AS (
                 SELECT id, 0 FROM pages WHERE id = ?1
                 UNION ALL
                 SELECT p.id, b.depth + 1 FROM pages p JOIN branch b ON p.parent_id = b.id
             )
             SELECT {} FROM pages JOIN branch USING (id) ORDER BY branch.depth, pages.position",
            PAGE_COLUMNS
                .split(", ")
                .map(|c| format!("pages.{c}"))
                .collect::<Vec<_>>()
                .join(", ")
        ))?;
        let mut pages: Vec<RawPage> = stmt
            .query_map([id], |r| {
                Ok(RawPage {
                    id: r.get(0)?,
                    parent_id: r.get(1)?,
                    title: r.get(2)?,
                    icon: r.get(3)?,
                    kind: r.get(4)?,
                    content: r.get(5)?,
                    position: r.get(6)?,
                    created_at: r.get(7)?,
                    updated_at: r.get(8)?,
                    cover: r.get(9)?,
                    content_schema: r.get(10)?,
                    rows: Vec::new(),
                    notebook_pages: Vec::new(),
                    whiteboard_regions: Vec::new(),
                })
            })?
            .collect::<std::result::Result<_, _>>()?;
        // Lignes des bases : la cascade les efface avec la page, la corbeille les garde.
        for page in &mut pages {
            page.rows = self.stored_rows_full(&page.id)?;
            page.notebook_pages = self.stored_notebook_pages(&page.id)?;
            page.whiteboard_regions = self.stored_whiteboard_regions(&page.id)?;
        }
        let Some(root) = pages.first() else {
            return Err(CoreError::PageNotFound(id.to_owned()));
        };
        let mut meta = Vec::new();
        {
            let mut stmt = self
                .conn
                .prepare("SELECT page_id, pinned, tags, appearance, description FROM page_meta WHERE page_id = ?1")?;
            for page in &pages {
                if let Some(m) = stmt
                    .query_row([&page.id], |r| {
                        Ok(RawMeta {
                            page_id: r.get(0)?,
                            pinned: r.get(1)?,
                            tags: r.get(2)?,
                            appearance: r.get(3)?,
                            description: r.get(4)?,
                        })
                    })
                    .optional()?
                {
                    meta.push(m);
                }
            }
        }
        let entry = TrashEntry {
            page_id: root.id.clone(),
            parent_id: root.parent_id.clone(),
            title: root.title.clone(),
            icon: root.icon.clone(),
            kind: PageKind::parse(&root.kind),
            pages: pages.len(),
            deleted_at: Utc::now(),
        };
        let payload = serde_json::to_string(&Payload { pages, meta })?;
        // Une page déjà passée par la corbeille puis restaurée : l'ancienne ligne n'existe plus ;
        // si elle existait encore, la nouvelle la remplace (même branche, plus récente).
        self.conn.execute(
            "INSERT OR REPLACE INTO trash (page_id, parent_id, title, icon, kind, pages, deleted_at, payload, space_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, (SELECT space_id FROM pages WHERE id = ?1))",
            params![
                entry.page_id,
                entry.parent_id,
                entry.title,
                entry.icon,
                entry.kind.as_str(),
                entry.pages as i64,
                entry.deleted_at.to_rfc3339(),
                payload,
            ],
        )?;
        // Cascade : sous-pages et métadonnées partent avec la page.
        self.conn
            .prepare_cached("DELETE FROM pages WHERE id = ?1")?
            .execute([id])?;
        Ok(entry)
    }

    /// Contenu de la corbeille, du plus récent au plus ancien.
    pub fn trash_list(&self) -> Result<Vec<TrashEntry>> {
        let mut stmt = self.conn.prepare(
            "SELECT page_id, parent_id, title, icon, kind, pages, deleted_at FROM trash ORDER BY deleted_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            let deleted_at: String = r.get(6)?;
            Ok(TrashEntry {
                page_id: r.get(0)?,
                parent_id: r.get(1)?,
                title: r.get(2)?,
                icon: r.get(3)?,
                kind: PageKind::parse(&r.get::<_, String>(4)?),
                pages: r.get::<_, i64>(5)? as usize,
                deleted_at: DateTime::parse_from_rfc3339(&deleted_at)
                    .map(|d| d.with_timezone(&Utc))
                    .unwrap_or_default(),
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Restaure une page et ses sous-pages à l'identique. Si son parent n'existe plus, elle
    /// revient à la racine de son espace (E1.3), ou de `fallback_space` (l'espace courant de
    /// l'interface) si le sien n'existe plus. Une sous-page revenue entre-temps
    /// (synchronisation) garde sa version actuelle, lignes d'une base et pages d'un carnet
    /// comprises. Une page tenue en Yjs revient au niveau de ses états, jamais derrière
    /// (`catch_up_with_states`). Renvoie l'identifiant de la page restaurée.
    pub fn trash_restore(&self, id: &str, fallback_space: Option<&str>) -> Result<String> {
        self.transaction(|s| {
            let (payload, space): (String, Option<String>) = s
                .conn
                .query_row("SELECT payload, space_id FROM trash WHERE page_id = ?1", [id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?
                .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))?;
            let payload: Payload = serde_json::from_str(&payload)?;
            if s.page_exists(id)? {
                return Err(CoreError::AlreadyExists(id.to_owned()));
            }
            // Pages que cette restauration remet : une sous-page revenue entre-temps n'en est pas.
            let mut returned: HashSet<&str> = HashSet::new();
            for (index, page) in payload.pages.iter().enumerate() {
                let parent = match &page.parent_id {
                    Some(parent) if index == 0 && !s.page_exists(parent)? => None,
                    other => other.clone(),
                };
                let inserted = s.conn
.prepare_cached("INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover,
                                        content_schema)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                     ON CONFLICT(id) DO NOTHING")?
.execute(params![
                        page.id,
                        parent,
                        page.title,
                        page.icon,
                        page.kind,
                        page.content,
                        page.position,
                        page.created_at,
                        page.updated_at,
                        page.cover,
                        page.content_schema,
                    ])?;
                if inserted > 0 {
                    returned.insert(&page.id);
                }
            }
            // Espace (E1.3) : sous un parent existant, la branche prend le sien ; à la racine,
            // celui d'où elle vient s'il existe encore, sinon celui demandé, sinon le premier.
            let at_root: bool = s
                .conn
                .query_row("SELECT parent_id IS NULL FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
            if at_root {
                let mut target = None;
                for candidate in [space.as_deref(), fallback_space].into_iter().flatten() {
                    if s.space_exists(candidate)? {
                        target = Some(candidate.to_owned());
                        break;
                    }
                }
                let target = match target {
                    Some(space) => space,
                    None => s.default_space()?,
                };
                s.spread_space(id, &target)?;
            } else {
                s.settle_space(id)?;
            }
            for meta in &payload.meta {
                s.conn.execute(
                    "INSERT INTO page_meta (page_id, pinned, tags, appearance, description) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(page_id) DO NOTHING",
                    params![meta.page_id, meta.pinned, meta.tags, meta.appearance, meta.description],
                )?;
            }
            // Lignes d'une base, pages d'un carnet et régions d'un tableau blanc : celles des pages
            // remises seulement. Une sous-page revenue entre-temps garde les siennes, comme le
            // reste de sa version.
            for page in payload.pages.iter().filter(|page| returned.contains(page.id.as_str())) {
                s.restore_rows(&page.id, &page.rows)?;
                s.restore_notebook_pages(&page.id, &page.notebook_pages)?;
                s.restore_whiteboard_regions(&page.id, &page.whiteboard_regions)?;
            }
            // Carnet d'une page mis à la corbeille avant #2 : il devient un carnet de pages.
            s.upgrade_notebooks()?;
            // Carnet gardé entier par une version qui ne savait pas le ranger (ADR 0022 §4) : ses
            // pages vont dans la table.
            for page in &payload.pages {
                s.settle_inline_notebook_at(&page.id)?;
            }
            // Tableau blanc mis à la corbeille par une version qui ne connaissait pas ce type
            // (ADR 0023 §4) : ses objets vont dans la table des régions.
            for page in &payload.pages {
                s.settle_inline_whiteboard_at(&page.id)?;
            }
            // Schéma (ADR 0020 §7) : une page revient avec celui que son contenu demande, même
            // mise à la corbeille par une version qui ne le posait pas.
            for page in &payload.pages {
                s.settle_schema(&page.id)?;
            }
            // Liens des pages restaurées (#96) : recalculés depuis leur contenu.
            for page in &payload.pages {
                // Entrée du journal restaurée, journal ouvert (#111) : son titre revient aussitôt.
                if crate::journal::is_sealed_raw(&page.content) {
                    if let Ok(content) = serde_json::from_str(&page.content) {
                        s.journal_refresh_head(&page.id, page.content_schema, &content)?;
                    }
                }
                // Page tenue en Yjs : elle revient au niveau de ses états, qui ont pu avancer
                // pendant qu'elle était ici (journal des autres appareils).
                s.catch_up_with_states(&page.id, None)?;
                s.reindex_links(&page.id)?;
                s.reindex_tasks(&page.id)?;
                s.reindex_search(&page.id)?;
            }
            s.conn.execute("DELETE FROM trash WHERE page_id = ?1", [id])?;
            Ok(id.to_owned())
        })
    }

    /// Ce qui part avec les pages supprimées pour de bon (ni dans l'arbre, ni à la corbeille) :
    /// leurs versions (ADR 0018 §3) et, tant qu'aucun coffre n'a pu le voir, leur état Yjs
    /// ([`SqliteStore::drop_unsynced_orphan_states`]).
    pub(crate) fn drop_deleted_pages_data(&self) -> Result<()> {
        self.drop_orphan_versions()?;
        self.drop_unsynced_orphan_states()?;
        Ok(())
    }

    /// Supprime pour de bon une entrée de la corbeille.
    pub fn trash_delete(&self, id: &str) -> Result<()> {
        self.transaction(
            |s| match s.conn.execute("DELETE FROM trash WHERE page_id = ?1", [id])? {
                0 => Err(CoreError::PageNotFound(id.to_owned())),
                // Supprimée pour de bon : ses versions partent avec elle (ADR 0018 §3).
                _ => s.drop_deleted_pages_data(),
            },
        )
    }

    /// Vide la corbeille ; renvoie le nombre d'entrées supprimées.
    pub fn trash_empty(&self) -> Result<usize> {
        self.transaction(|s| {
            let removed = s.conn.execute("DELETE FROM trash", [])?;
            s.drop_deleted_pages_data()?;
            Ok(removed)
        })
    }

    /// Délai de conservation choisi (jours ; 0 : jamais vidée automatiquement).
    pub fn trash_retention_days(&self) -> Result<i64> {
        Ok(self
            .get_setting(RETENTION_KEY)?
            .and_then(|v| v.as_i64())
            .filter(|days| *days >= 0)
            .unwrap_or(DEFAULT_RETENTION_DAYS))
    }

    /// Supprime les entrées plus anciennes que le délai de conservation. Renvoie leur nombre.
    pub fn trash_purge_expired(&self, now: DateTime<Utc>) -> Result<usize> {
        let days = self.trash_retention_days()?;
        if days == 0 {
            return Ok(0);
        }
        let limit = (now - Duration::days(days)).to_rfc3339();
        self.transaction(|s| {
            let removed = s.conn.execute("DELETE FROM trash WHERE deleted_at < ?1", [&limit])?;
            if removed > 0 {
                s.drop_deleted_pages_data()?;
            }
            Ok(removed)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageMetaPatch, PagePatch};
    use serde_json::json;

    fn create(store: &SqliteStore, parent: Option<&str>, title: &str) -> String {
        store
            .create_page(NewPage {
                parent_id: parent.map(Into::into),
                title: title.into(),
                icon: Some("📁".into()),
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    #[test]
    fn deleted_page_is_restored_with_its_subpages() {
        let store = SqliteStore::open_in_memory().unwrap();
        let root = create(&store, None, "Racine");
        let page = create(&store, Some(&root), "Projet");
        let child = create(&store, Some(&page), "Notes");
        let grandchild = create(&store, Some(&child), "Détail");
        store
            .update_page(
                &child,
                PagePatch {
                    content: Some(json!({ "type": "doc", "content": [] })),
                    cover: Some(Some(json!({ "type": "color", "value": "teal" }))),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .update_page_meta(
                &child,
                PageMetaPatch {
                    pinned: Some(true),
                    tags: Some(vec!["important".into()]),
                    ..Default::default()
                },
            )
            .unwrap();
        // Contenu illisible : il voyage brut, sans être relu.
        store.corrupt_content_for_tests(&grandchild);
        let before: Vec<_> = [&page, &child].iter().map(|id| store.get_page(id).unwrap()).collect();

        let entry = store.trash_page(&page).unwrap();
        assert_eq!((entry.pages, entry.title.as_str()), (3, "Projet"));
        assert_eq!(entry.parent_id.as_deref(), Some(root.as_str()));
        assert_eq!(store.list_pages().unwrap().len(), 1);
        assert!(store.all_page_meta().unwrap().is_empty());
        assert_eq!(store.trash_list().unwrap(), [entry]);

        assert_eq!(store.trash_restore(&page, None).unwrap(), page);
        assert!(store.trash_list().unwrap().is_empty());
        for original in &before {
            assert_eq!(&store.get_page(&original.id).unwrap(), original);
        }
        let meta = store.page_meta(&child).unwrap();
        assert!(meta.pinned);
        assert_eq!(meta.tags, ["important"]);
        // Le contenu illisible revient tel quel, toujours refusé à la lecture.
        assert!(matches!(store.get_page(&grandchild), Err(CoreError::CorruptContent(_))));
        assert_eq!(store.get_page(&page).unwrap().parent_id.as_deref(), Some(root.as_str()));
    }

    fn paragraphs(texts: &[&str]) -> serde_json::Value {
        let blocks: Vec<_> = texts
            .iter()
            .map(|text| json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] }))
            .collect();
        json!({ "type": "doc", "content": blocks })
    }

    /// Ce qu'une page garde : contenu tel qu'enregistré, date d'écriture.
    fn kept(store: &SqliteStore, id: &str) -> (String, String) {
        store
            .conn
            .query_row("SELECT content, updated_at FROM pages WHERE id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
    }

    // Page tenue en Yjs : son retour au niveau de ses états est essayé par de vrais passages de
    // synchronisation (`inkoi-sync`, `tests/trash_restore_states.rs`). Ici, ce que la
    // restauration ne doit pas toucher.

    #[test]
    fn a_document_returns_with_what_its_state_received_while_it_was_away() {
        let (store, id) = crate::ydoc::tests::store_with_doc(paragraphs(&["Intro"]));
        let state = store.doc_state(&id).unwrap().state;
        store.trash_page(&id).unwrap();
        let (update, _) = crate::ydoc::replace_update(&[&state], &paragraphs(&["Intro", "Ajouté ailleurs"]), None, 77)
            .unwrap()
            .unwrap();
        // Journal d'un autre appareil : l'état avance, sans page où ranger le résultat.
        assert!(!store.apply_remote_doc(&id, &update).unwrap());
        store.trash_restore(&id, None).unwrap();
        assert_eq!(
            store.get_page(&id).unwrap().content,
            paragraphs(&["Intro", "Ajouté ailleurs"])
        );
        assert_eq!(store.search("Ajouté", 10).unwrap().len(), 1);
    }

    #[test]
    fn a_document_that_loses_much_on_its_return_keeps_a_version_of_before() {
        let long = "Une phrase assez longue pour peser. ".repeat(100);
        let (store, id) = crate::ydoc::tests::store_with_doc(paragraphs(&[&long, "Fin"]));
        store.set_auto_versions(true);
        let state = store.doc_state(&id).unwrap().state;
        store.trash_page(&id).unwrap();
        let (update, _) = crate::ydoc::replace_update(&[&state], &paragraphs(&["Fin"]), None, 77)
            .unwrap()
            .unwrap();
        store.apply_remote_doc(&id, &update).unwrap();
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.get_page(&id).unwrap().content, paragraphs(&["Fin"]));
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), 1);
        assert_eq!(versions[0].origin, crate::versions::VersionOrigin::BeforeSync);
        assert_eq!(
            store.get_version(&versions[0].id).unwrap().page.content,
            paragraphs(&[&long, "Fin"])
        );
    }

    #[test]
    fn a_page_awaiting_its_journal_returns_as_it_left() {
        let (store, id) = crate::ydoc::tests::store_with_doc(paragraphs(&["Reçue sans son journal"]));
        store.await_doc_state(&id).unwrap();
        let before = kept(&store, &id);
        store.trash_page(&id).unwrap();
        store.trash_restore(&id, None).unwrap();
        // Son état est encore vide : la page ne le rejoint qu'à l'arrivée du journal.
        assert_eq!(kept(&store, &id), before);
        assert_eq!(store.doc_awaiting(&id).unwrap(), Some(true));
    }

    #[test]
    fn a_sealed_journal_entry_returns_sealed_even_with_a_state_received_meanwhile() {
        let store = SqliteStore::open_in_memory().unwrap();
        store.journal_enable("phrase secrète du journal", "fr").unwrap();
        let id = create(&store, None, "Jeudi");
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(paragraphs(&["Cher journal"])),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    appearance: Some(Some(json!({ "journal": { "date": "2026-11-29" } }))),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store.journal_is_sealed_id(&id).unwrap());
        let before = kept(&store, &id);
        store.trash_page(&id).unwrap();
        // Un journal Yjs reçu pour elle (appareil d'avant #111) : une entrée scellée n'en suit aucun.
        let update = crate::ydoc::seed(&paragraphs(&["Texte en clair venu d'ailleurs"]), 77);
        store.apply_remote_doc(&id, &update).unwrap();
        store.journal_lock().unwrap();
        store.trash_restore(&id, None).unwrap();
        assert_eq!(kept(&store, &id), before);
        assert!(store.journal_is_sealed_id(&id).unwrap());
    }

    #[test]
    fn restored_page_goes_to_root_when_parent_is_gone() {
        let store = SqliteStore::open_in_memory().unwrap();
        let root = create(&store, None, "Racine");
        let page = create(&store, Some(&root), "Projet");
        store.trash_page(&page).unwrap();
        store.trash_page(&root).unwrap();
        store.trash_delete(&root).unwrap();
        store.trash_restore(&page, None).unwrap();
        assert_eq!(store.get_page(&page).unwrap().parent_id, None);
        // Restaurer deux fois, ou une page inconnue : refusé.
        assert!(matches!(
            store.trash_restore(&page, None),
            Err(CoreError::PageNotFound(_))
        ));
    }

    #[test]
    fn restoring_over_an_existing_page_is_refused() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = create(&store, None, "Projet");
        let saved = store.get_page(&page).unwrap();
        store.trash_page(&page).unwrap();
        // Revenue entre-temps (synchronisation, archive) : la corbeille garde sa copie.
        store.import_page(&saved).unwrap();
        assert!(matches!(
            store.trash_restore(&page, None),
            Err(CoreError::AlreadyExists(_))
        ));
        assert_eq!(store.trash_list().unwrap().len(), 1);
    }

    #[test]
    fn expired_entries_are_purged() {
        let store = SqliteStore::open_in_memory().unwrap();
        let old = create(&store, None, "Ancienne");
        let recent = create(&store, None, "Récente");
        store.trash_page(&old).unwrap();
        store.trash_page(&recent).unwrap();
        store
            .conn
            .execute(
                "UPDATE trash SET deleted_at = ?1 WHERE page_id = ?2",
                params![(Utc::now() - Duration::days(31)).to_rfc3339(), old],
            )
            .unwrap();
        assert_eq!(store.trash_retention_days().unwrap(), 30);
        assert_eq!(store.trash_purge_expired(Utc::now()).unwrap(), 1);
        assert_eq!(store.trash_list().unwrap()[0].page_id, recent);

        // 0 : jamais vidée ; 7 jours : la récente reste.
        store.set_setting(RETENTION_KEY, &json!(0)).unwrap();
        assert_eq!(store.trash_purge_expired(Utc::now() + Duration::days(400)).unwrap(), 0);
        store.set_setting(RETENTION_KEY, &json!(7)).unwrap();
        assert_eq!(store.trash_purge_expired(Utc::now()).unwrap(), 0);
        assert_eq!(store.trash_empty().unwrap(), 1);
        assert!(store.trash_list().unwrap().is_empty());
    }
}
