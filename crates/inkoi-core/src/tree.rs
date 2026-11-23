//! Place d'une page dans l'arbre (issue 4) : parent et rang parmi ses sœurs. Le cœur est seul à
//! calculer les positions (ADR 0006) ; l'interface dit seulement « sous tel parent, avant telle
//! sœur » ou « à la fin ».
//!
//! `position` est un `REAL` : insérer entre deux pages prend la moyenne de leurs positions, sans
//! renuméroter. Quand l'écart devient trop petit pour un `f64`, les sœurs sont renumérotées
//! (1, 2, 3…) dans la même transaction.

use rusqlite::{params, OptionalExtension};

use crate::error::{CoreError, Result};
use crate::model::{PagePatch, PageSummary};
use crate::store::SqliteStore;

/// Écart sous lequel les sœurs sont renumérotées avant d'insérer entre deux d'entre elles.
const MIN_GAP: f64 = 1e-6;

impl SqliteStore {
    /// Range `id` sous `parent_id` (`None` : à la racine), juste avant la sœur `before`, ou à la
    /// fin si `before` est absent. Refuse un parent qui est la page ou l'une de ses descendantes,
    /// et une sœur `before` qui n'est pas sous ce parent. Tout se fait en une transaction.
    pub fn move_page(&self, id: &str, parent_id: Option<&str>, before: Option<&str>) -> Result<PageSummary> {
        self.transaction(|s| {
            let position = match before {
                Some(before) if before == id => return s.page_summary(id),
                Some(before) => s.position_before(id, parent_id, before)?,
                None => s.position_after_last(id, parent_id)?,
            };
            // Seuls le parent et la position changent : le contenu n'est ni lu ni réécrit.
            s.update_page_fields(
                id,
                PagePatch {
                    parent_id: Some(parent_id.map(Into::into)),
                    position: Some(position),
                    ..PagePatch::default()
                },
            )
        })
    }

    /// Range plusieurs pages sous `parent_id`, dans l'ordre donné, juste avant `before` (ou à la
    /// fin) : regrouper des chapitres dans une partie se fait en une seule transaction. Une page
    /// dont un ancêtre est aussi dans la liste reste sous lui (elle le suit). Tout ou rien : un
    /// cycle ou une sœur étrangère annule l'ensemble.
    pub fn move_pages(
        &self,
        ids: &[String],
        parent_id: Option<&str>,
        before: Option<&str>,
    ) -> Result<Vec<PageSummary>> {
        self.transaction(|s| {
            let moved: std::collections::HashSet<&str> = ids.iter().map(String::as_str).collect();
            // Un ancêtre déplacé emporte la page avec lui (remontée par le parent, sans lire l'arbre).
            let carried = |id: &str| -> Result<bool> {
                let mut stmt = s.conn.prepare_cached("SELECT parent_id FROM pages WHERE id = ?1")?;
                let mut current: Option<String> = stmt
                    .query_row(params![id], |r| r.get(0))
                    .optional()?
                    .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))?;
                let mut seen = std::collections::HashSet::new();
                while let Some(parent) = current {
                    if moved.contains(parent.as_str()) {
                        return Ok(true);
                    }
                    if !seen.insert(parent.clone()) {
                        break;
                    }
                    current = stmt.query_row(params![parent], |r| r.get(0)).optional()?.flatten();
                }
                Ok(false)
            };
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                if carried(id)? {
                    continue;
                }
                out.push(s.move_page(id, parent_id, before.filter(|b| !moved.contains(b)))?);
            }
            Ok(out)
        })
    }

    /// Positions des sœurs sous `parent_id`, `id` exclue, dans l'ordre de l'arbre.
    fn sibling_positions(&self, id: &str, parent_id: Option<&str>) -> Result<Vec<(String, f64)>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, position FROM pages
             WHERE parent_id IS ?1 AND id <> ?2
             ORDER BY position, id",
        )?;
        let rows = stmt
            .query_map(params![parent_id, id], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    fn position_after_last(&self, id: &str, parent_id: Option<&str>) -> Result<f64> {
        let siblings = self.sibling_positions(id, parent_id)?;
        Ok(siblings.last().map_or(1.0, |(_, p)| p.floor() + 1.0))
    }

    fn position_before(&self, id: &str, parent_id: Option<&str>, before: &str) -> Result<f64> {
        let mut siblings = self.sibling_positions(id, parent_id)?;
        let mut index = siblings
            .iter()
            .position(|(sibling, _)| sibling == before)
            .ok_or_else(|| CoreError::PageNotFound(before.to_owned()))?;
        let gap = |siblings: &[(String, f64)], index: usize| {
            let next = siblings[index].1;
            let previous = if index == 0 { next - 1.0 } else { siblings[index - 1].1 };
            (previous, next)
        };
        let (mut previous, mut next) = gap(&siblings, index);
        if next - previous < MIN_GAP {
            self.renumber(&siblings)?;
            siblings = self.sibling_positions(id, parent_id)?;
            index = siblings.iter().position(|(sibling, _)| sibling == before).unwrap_or(0);
            (previous, next) = gap(&siblings, index);
        }
        Ok((previous + next) / 2.0)
    }

    /// Positions entières 1, 2, 3… dans l'ordre actuel (sans changer `updated_at`).
    fn renumber(&self, siblings: &[(String, f64)]) -> Result<()> {
        let mut stmt = self.conn.prepare("UPDATE pages SET position = ?2 WHERE id = ?1")?;
        for (rank, (sibling, _)) in siblings.iter().enumerate() {
            stmt.execute(params![sibling, (rank + 1) as f64])?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageKind};

    fn create(store: &SqliteStore, parent: Option<&str>, title: &str) -> String {
        store
            .create_page(NewPage {
                parent_id: parent.map(Into::into),
                title: title.into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    /// Titres des enfants de `parent`, dans l'ordre de l'arbre.
    fn order(store: &SqliteStore, parent: Option<&str>) -> Vec<String> {
        let mut pages: Vec<_> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.as_deref() == parent)
            .collect();
        pages.sort_by(|a, b| a.position.total_cmp(&b.position));
        pages.into_iter().map(|p| p.title).collect()
    }

    #[test]
    fn reorders_among_siblings() {
        let store = SqliteStore::open_in_memory().unwrap();
        let a = create(&store, None, "A");
        let b = create(&store, None, "B");
        let c = create(&store, None, "C");
        store.move_page(&c, None, Some(&a)).unwrap();
        assert_eq!(order(&store, None), ["C", "A", "B"]);
        store.move_page(&c, None, Some(&b)).unwrap();
        assert_eq!(order(&store, None), ["A", "C", "B"]);
        store.move_page(&a, None, None).unwrap();
        assert_eq!(order(&store, None), ["C", "B", "A"]);
        // Avant elle-même : rien ne change.
        store.move_page(&b, None, Some(&b)).unwrap();
        assert_eq!(order(&store, None), ["C", "B", "A"]);
    }

    #[test]
    fn moves_into_another_parent_before_a_sibling() {
        let store = SqliteStore::open_in_memory().unwrap();
        let folder = create(&store, None, "Dossier");
        let x = create(&store, Some(&folder), "X");
        let page = create(&store, None, "Page");
        store.move_page(&page, Some(&folder), Some(&x)).unwrap();
        assert_eq!(order(&store, Some(&folder)), ["Page", "X"]);
        assert_eq!(order(&store, None), ["Dossier"]);
    }

    #[test]
    fn refuses_a_cycle_and_a_foreign_sibling() {
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = create(&store, None, "Parent");
        let child = create(&store, Some(&parent), "Enfant");
        let other = create(&store, None, "Autre");
        assert!(matches!(
            store.move_page(&parent, Some(&child), None),
            Err(CoreError::InvalidParent)
        ));
        // `child` n'est pas à la racine : on ne peut pas se placer avant elle à la racine.
        assert!(matches!(
            store.move_page(&other, None, Some(&child)),
            Err(CoreError::PageNotFound(_))
        ));
        assert_eq!(order(&store, None), ["Parent", "Autre"]);
    }

    #[test]
    fn moves_several_pages_into_a_new_parent_in_order() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = create(&store, None, "Livre");
        let ids: Vec<String> = (1..=5).map(|i| create(&store, Some(&book), &format!("A{i}"))).collect();
        let sub = create(&store, Some(&ids[1]), "A2.1");
        let part = create(&store, Some(&book), "Partie");
        store.move_page(&part, Some(&book), Some(&ids[1])).unwrap();
        // A2 (avec sa sous-page), A4 et A3 dans la partie, dans l'ordre donné ; A2.1 suit A2.
        let moved = store
            .move_pages(
                &[ids[1].clone(), sub.clone(), ids[3].clone(), ids[2].clone()],
                Some(&part),
                None,
            )
            .unwrap();
        assert_eq!(moved.len(), 3);
        assert_eq!(order(&store, Some(&book)), ["A1", "Partie", "A5"]);
        assert_eq!(order(&store, Some(&part)), ["A2", "A4", "A3"]);
        assert_eq!(order(&store, Some(&ids[1])), ["A2.1"]);
        // Avant une sœur : regroupées juste avant elle.
        store
            .move_pages(&[ids[0].clone(), ids[4].clone()], Some(&part), Some(&ids[3]))
            .unwrap();
        assert_eq!(order(&store, Some(&part)), ["A2", "A1", "A5", "A4", "A3"]);
        // Un cycle annule tout : rien n'a bougé.
        assert!(store
            .move_pages(&[ids[2].clone(), part.clone()], Some(&ids[2]), None)
            .is_err());
        assert_eq!(order(&store, Some(&part)), ["A2", "A1", "A5", "A4", "A3"]);
    }

    #[test]
    fn renumbers_when_positions_get_too_close() {
        let store = SqliteStore::open_in_memory().unwrap();
        let first = create(&store, None, "Premier");
        let last = create(&store, None, "Dernier");
        // Chaque insertion avant « Dernier » coupe l'écart en deux : il finit par s'épuiser.
        let mut titles = vec!["Premier".to_owned()];
        for i in 0..80 {
            let id = create(&store, None, &format!("P{i}"));
            store.move_page(&id, None, Some(&last)).unwrap();
            titles.push(format!("P{i}"));
        }
        titles.push("Dernier".into());
        assert_eq!(order(&store, None), titles);
        store.move_page(&first, None, None).unwrap();
        assert_eq!(order(&store, None).last().unwrap(), "Premier");
    }

    #[test]
    fn moving_a_database_keeps_its_rows() {
        let store = SqliteStore::open_in_memory().unwrap();
        let folder = create(&store, None, "Dossier");
        let base = store
            .create_page(NewPage {
                parent_id: None,
                title: "Base".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id;
        let rows: Vec<_> = (0..3)
            .map(|i| serde_json::json!({"id": format!("r{i}"), "cells": {}}))
            .collect();
        store
            .update_page(
                &base,
                PagePatch {
                    content: Some(serde_json::json!({"properties": [], "rows": rows, "views": []})),
                    ..Default::default()
                },
            )
            .unwrap();
        let before = store.stored_rows(&base).unwrap();
        assert_eq!(before.len(), 3);
        let moved = store.move_page(&base, Some(&folder), None).unwrap();
        assert_eq!(moved.parent_id.as_deref(), Some(folder.as_str()));
        assert_eq!(store.stored_rows(&base).unwrap(), before);
    }
}
