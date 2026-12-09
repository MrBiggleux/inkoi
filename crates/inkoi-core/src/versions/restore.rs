//! Restaurer une version sans perte (V1.4, ADR 0018 §4).
//!
//! Restaurer est une **modification ordinaire** : l'état courant est d'abord gardé
//! (`before-restore`), puis la version est écrite par le chemin d'écriture habituel
//! ([`SqliteStore::update_page`]). Celui-ci fait déjà ce que demande l'ADR :
//!
//! - documents, carnets, diagrammes : l'état Yjs suit le nouveau contenu, bloc par bloc (seuls
//!   les blocs qui diffèrent sont remplacés) ; les autres appareils reçoivent une mise à jour Yjs
//!   et la fusionnent comme une saisie, sans copie en conflit ;
//! - bases : les lignes sont écrites ligne à ligne par leur identifiant (relations et contenus
//!   riches gardés) ;
//! - index (recherche, tâches, liens) mis à jour comme pour toute écriture ;
//! - entrée du journal : rescellée à l'écriture (le journal doit être ouvert pour lire la version).
//!
//! « Restaurer comme copie » crée une nouvelle page juste après l'originale, sans la toucher.

use rusqlite::OptionalExtension;

use super::{PageVersion, VersionOrigin};
use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageMetaPatch, PagePatch};
use crate::store::SqliteStore;

impl SqliteStore {
    /// Remet la page dans l'état de la version `version_id`, après avoir gardé l'état courant :
    /// la restauration se défait en restaurant la version `before-restore`.
    pub fn restore_version(&self, version_id: &str) -> Result<Page> {
        self.transaction(|s| {
            let version = s.get_version(version_id)?;
            let page_id = version.summary.page_id.clone();
            let current = s.get_page(&page_id)?;
            // Page convertie depuis (autre type) : sa version ne se remet pas en place, elle se copie.
            if current.kind != version.page.kind {
                return Err(CoreError::VersionKindChanged(page_id));
            }
            if !content::is_writable(&version.page.kind, version.page.schema) {
                return Err(CoreError::ReadOnlyContent(page_id));
            }
            s.create_version(&page_id, VersionOrigin::BeforeRestore, None)?;
            let PageVersion { page, meta, .. } = version;
            let restored = s.update_page(
                &page_id,
                PagePatch {
                    title: Some(page.title),
                    icon: Some(page.icon),
                    cover: Some(page.cover),
                    content: Some(page.content),
                    ..PagePatch::default()
                },
            )?;
            // Étiquettes, apparence et description d'alors ; l'épinglage reste celui d'aujourd'hui.
            if let Some(meta) = meta {
                s.update_page_meta(
                    &page_id,
                    PageMetaPatch {
                        pinned: None,
                        tags: Some(meta.tags),
                        appearance: Some(meta.appearance),
                        description: Some(meta.description),
                    },
                )?;
            }
            Ok(restored)
        })
    }

    /// Crée une nouvelle page avec le contenu de la version, juste après l'originale (même
    /// parent, même espace). `title` : son titre (celui de la version sans lui). Une entrée du
    /// journal ne se copie pas : la copie sortirait du journal, en clair.
    pub fn restore_version_as_copy(&self, version_id: &str, title: Option<&str>) -> Result<Page> {
        self.transaction(|s| {
            let version = s.get_version(version_id)?;
            let page_id = version.summary.page_id.clone();
            if version.summary.sealed {
                return Err(CoreError::VersionSealed(page_id));
            }
            if !content::is_writable(&version.page.kind, version.page.schema) {
                return Err(CoreError::ReadOnlyContent(page_id));
            }
            // L'originale peut être partie à la corbeille : la copie va alors à la racine de son espace.
            let original = s.get_page(&page_id).ok();
            let parent_id = original.as_ref().and_then(|p| p.parent_id.clone());
            let space = match &original {
                Some(_) => Some(s.page_space(&page_id)?),
                None => version
                    .space_id
                    .clone()
                    .filter(|id| s.space_exists(id).unwrap_or(false)),
            };
            let PageVersion { page, meta, .. } = version;
            let created = s.create_page_in_space(
                NewPage {
                    parent_id: parent_id.clone(),
                    title: title.map(str::to_owned).unwrap_or(page.title),
                    icon: page.icon,
                    kind: page.kind,
                },
                space.as_deref(),
            )?;
            let position = match &original {
                Some(original) => Some(s.position_after(parent_id.as_deref(), original.position)?),
                None => None,
            };
            let copy = s.update_page(
                &created.id,
                PagePatch {
                    content: Some(page.content),
                    cover: Some(page.cover),
                    position,
                    ..PagePatch::default()
                },
            )?;
            if let Some(meta) = meta {
                s.update_page_meta(
                    &copy.id,
                    PageMetaPatch {
                        pinned: None,
                        tags: Some(meta.tags),
                        appearance: Some(meta.appearance),
                        description: Some(meta.description),
                    },
                )?;
            }
            Ok(copy)
        })
    }

    /// Position entre `after` et la page sœur suivante (ou un cran plus loin s'il n'y en a pas).
    pub(crate) fn position_after(&self, parent_id: Option<&str>, after: f64) -> Result<f64> {
        let next: Option<f64> = self
            .conn
            .query_row(
                "SELECT MIN(position) FROM pages WHERE parent_id IS ?1 AND position > ?2",
                rusqlite::params![parent_id, after],
                |r| r.get(0),
            )
            .optional()?
            .flatten();
        Ok(next.map_or(after + 1.0, |next| (after + next) / 2.0))
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::model::PageKind;

    fn doc(texts: &[&str]) -> Value {
        json!({ "type": "doc", "content": texts.iter().map(|t| json!({
            "type": "paragraph", "content": [{ "type": "text", "text": t }]
        })).collect::<Vec<_>>() })
    }

    fn create(store: &SqliteStore, kind: PageKind, title: &str, content: Value) -> String {
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    }

    fn set(store: &SqliteStore, id: &str, content: Value) {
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
    fn a_restore_is_undone_by_restoring_the_version_kept_before_it() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Rapport", doc(&["un", "deux"]));
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    tags: Some(vec!["brouillon".into()]),
                    ..Default::default()
                },
            )
            .unwrap();
        let old = store.create_version(&id, VersionOrigin::Manual, Some("Avant")).unwrap();
        set(&store, &id, doc(&["un", "deux", "trois"]));
        store
            .update_page(
                &id,
                PagePatch {
                    title: Some("Rapport final".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    tags: Some(vec!["fini".into()]),
                    pinned: Some(true),
                    ..Default::default()
                },
            )
            .unwrap();

        let restored = store.restore_version(&old.id).unwrap();
        assert_eq!(
            (restored.title.as_str(), &restored.content),
            ("Rapport", &doc(&["un", "deux"]))
        );
        let meta = store.page_meta(&id).unwrap();
        assert_eq!((meta.tags, meta.pinned), (vec!["brouillon".to_owned()], true));

        // La version d'avant la restauration est là et se restaure à son tour.
        let list = store.list_versions(&id).unwrap();
        let before = list.iter().find(|v| v.origin == VersionOrigin::BeforeRestore).unwrap();
        let back = store.restore_version(&before.id).unwrap();
        assert_eq!(
            (back.title.as_str(), &back.content),
            ("Rapport final", &doc(&["un", "deux", "trois"]))
        );
        // Et la recherche suit la page restaurée.
        assert!(!store.search("trois", 10).unwrap().is_empty());
    }

    #[test]
    fn a_restored_document_reaches_its_yjs_state() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Doc", doc(&["a", "b", "c"]));
        assert!(store.seed_document(&id).unwrap());
        let old = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        set(&store, &id, doc(&["a", "x"]));
        store.restore_version(&old.id).unwrap();
        // L'état Yjs, celui que l'éditeur et les autres appareils lisent, a suivi.
        assert_eq!(store.doc_content(&id).unwrap(), Some(doc(&["a", "b", "c"])));
    }

    #[test]
    fn a_restored_version_keeps_superscript_and_subscript() {
        // Exposant et indice (barre de la sélection) : rendus tels quels par la version, dans le
        // contenu comme dans l'état Yjs que relit l'éditeur.
        let text = |t: &str, marks: Value| json!({ "type": "text", "text": t, "marks": marks });
        let marked = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": "E = mc" },
            text("2", json!([{ "type": "superscript" }])),
            { "type": "text", "text": ", H" },
            text("2", json!([{ "type": "bold" }, { "type": "subscript" }])),
            { "type": "text", "text": "O" },
        ] }] });
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Formules", marked.clone());
        assert!(store.seed_document(&id).unwrap());
        let old = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        set(&store, &id, doc(&["effacé"]));
        let restored = store.restore_version(&old.id).unwrap();
        assert_eq!(restored.content, marked);
        assert_eq!(store.doc_content(&id).unwrap(), Some(marked));
    }

    #[test]
    fn a_database_restore_keeps_row_ids_and_rich_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        let rows: Vec<Value> = (0..5)
            .map(|i| json!({ "id": format!("r{i}"), "cells": { "title": format!("Ligne {i}") } }))
            .collect();
        let base = json!({
            "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
            "rows": rows,
            "views": [{ "id": "v", "type": "table", "name": "Tout" }]
        });
        let id = create(&store, PageKind::Database, "Base", base);
        store.set_row_content(&id, "r2", Some(doc(&["fiche"]))).unwrap();
        let old = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        let mut edited = store.get_page(&id).unwrap().content;
        edited["rows"].as_array_mut().unwrap().remove(4);
        edited["rows"][0]["cells"]["title"] = json!("Changée");
        set(&store, &id, edited);

        let restored = store.restore_version(&old.id).unwrap();
        let ids: Vec<&str> = restored.content["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["r0", "r1", "r2", "r3", "r4"]);
        assert_eq!(restored.content["rows"][0]["cells"]["title"], "Ligne 0");
        assert_eq!(restored.content["rows"][2]["content"], doc(&["fiche"]));
    }

    #[test]
    fn a_copy_lands_next_to_the_original_and_leaves_it_alone() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Note", doc(&["v1"]));
        let next = create(&store, PageKind::Document, "Suivante", doc(&["z"]));
        let old = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        set(&store, &id, doc(&["v2"]));

        let copy = store.restore_version_as_copy(&old.id, Some("Note (copie)")).unwrap();
        assert_ne!(copy.id, id);
        assert_eq!((copy.title.as_str(), &copy.content), ("Note (copie)", &doc(&["v1"])));
        assert_eq!(store.get_page(&id).unwrap().content, doc(&["v2"]));
        let (original, following) = (store.get_page(&id).unwrap(), store.get_page(&next).unwrap());
        assert!(original.position < copy.position && copy.position < following.position);
        // Rien de gardé « avant restauration » pour l'originale : elle n'a pas changé.
        assert!(store
            .list_versions(&id)
            .unwrap()
            .iter()
            .all(|v| v.origin != VersionOrigin::BeforeRestore));
    }

    #[test]
    fn a_version_of_another_kind_is_copied_not_restored() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Doc", doc(&["a"]));
        let old = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        // Page convertie depuis : son type change (ce que fait une conversion).
        store
            .conn
            .execute("UPDATE pages SET kind = 'diagram', content = '{}' WHERE id = ?1", [&id])
            .unwrap();
        assert!(matches!(
            store.restore_version(&old.id),
            Err(CoreError::VersionKindChanged(_))
        ));
        let copy = store.restore_version_as_copy(&old.id, None).unwrap();
        assert_eq!((copy.kind, copy.content), (PageKind::Document, doc(&["a"])));
        assert!(matches!(store.restore_version("x"), Err(CoreError::VersionNotFound(_))));
    }
}
