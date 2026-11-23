//! Métadonnées de page (`page_meta`, issue 81) : épinglée, étiquettes, apparence propre.
//!
//! Une page sans ligne a les valeurs par défaut (non épinglée, sans étiquette). La ligne part
//! avec la page (`ON DELETE CASCADE`) ; la corbeille la garde avec elle.

use rusqlite::{params, OptionalExtension, Row};

use crate::error::{CoreError, Result};
use crate::model::{PageDescription, PageMeta, PageMetaPatch};
use crate::store::SqliteStore;

/// Longueur maximale d'une étiquette, en caractères.
pub const TAG_MAX_CHARS: usize = 60;
/// Longueur maximale d'une description, en caractères.
pub const DESCRIPTION_MAX_CHARS: usize = 4000;

/// Description de page (#287) : colonne ajoutée à `page_meta`.
pub(crate) const MIGRATION_DESCRIPTION: &str = "ALTER TABLE page_meta ADD COLUMN description TEXT;";

/// Description nettoyée : bornée ; vide, elle disparaît.
pub fn normalize_description(description: Option<PageDescription>) -> Option<PageDescription> {
    description
        .map(|d| PageDescription {
            text: d.text.trim_end().chars().take(DESCRIPTION_MAX_CHARS).collect(),
            hidden: d.hidden,
        })
        .filter(|d| !d.text.trim().is_empty())
}

/// Étiquettes nettoyées : espaces rognés, vides retirées, longueur bornée, doublons (casse
/// ignorée) retirés en gardant la première écriture.
pub fn normalize_tags(tags: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    tags.into_iter()
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .map(|t| t.chars().take(TAG_MAX_CHARS).collect::<String>())
        .filter(|t| !t.is_empty() && seen.insert(t.to_lowercase()))
        .collect()
}

/// Métadonnées d'une page qui n'en a pas : non épinglée, sans étiquette ni apparence propre.
pub fn default_meta(page_id: &str) -> PageMeta {
    PageMeta {
        page_id: page_id.to_owned(),
        pinned: false,
        tags: Vec::new(),
        appearance: None,
        description: None,
    }
}

fn meta_from_row(row: &Row<'_>) -> rusqlite::Result<PageMeta> {
    let tags: String = row.get(2)?;
    let appearance: Option<String> = row.get(3)?;
    let description: Option<String> = row.get(4)?;
    Ok(PageMeta {
        page_id: row.get(0)?,
        pinned: row.get(1)?,
        // Colonnes écrites par le cœur seulement ; illisibles, elles valent leur défaut.
        tags: serde_json::from_str(&tags).unwrap_or_default(),
        appearance: appearance.and_then(|a| serde_json::from_str(&a).ok()),
        description: description.and_then(|d| serde_json::from_str(&d).ok()),
    })
}

impl SqliteStore {
    /// Métadonnées d'une page (valeurs par défaut si elle n'en a pas). Entrée du journal ouverte
    /// (#111) : complètes ; fermée, seulement ce qui reste en clair (épingle, date).
    pub fn page_meta(&self, page_id: &str) -> Result<PageMeta> {
        let mut meta = self.page_meta_raw(page_id)?;
        self.journal_apply_meta(&mut meta);
        Ok(meta)
    }

    /// Ligne de `page_meta` telle qu'elle est en base.
    pub(crate) fn page_meta_raw(&self, page_id: &str) -> Result<PageMeta> {
        if !self.page_exists(page_id)? {
            return Err(CoreError::PageNotFound(page_id.to_owned()));
        }
        Ok(self
            .conn
            .query_row(
                "SELECT page_id, pinned, tags, appearance, description FROM page_meta WHERE page_id = ?1",
                [page_id],
                meta_from_row,
            )
            .optional()?
            .unwrap_or_else(|| default_meta(page_id)))
    }

    /// Métadonnées de toutes les pages qui en ont (accueil, filtres) : une requête, pas une par
    /// page.
    pub fn all_page_meta(&self) -> Result<Vec<PageMeta>> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, pinned, tags, appearance, description FROM page_meta ORDER BY page_id")?;
        let rows = stmt.query_map([], meta_from_row)?;
        let mut metas: Vec<PageMeta> = rows.collect::<std::result::Result<_, _>>()?;
        for meta in &mut metas {
            self.journal_apply_meta(meta);
        }
        Ok(metas)
    }

    /// Lignes de `page_meta` telles qu'elles sont en base (synchronisation : une entrée du
    /// journal n'y voyage qu'avec sa partie en clair, #111).
    pub fn all_page_meta_stored(&self) -> Result<Vec<PageMeta>> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, pinned, tags, appearance, description FROM page_meta ORDER BY page_id")?;
        let rows = stmt.query_map([], meta_from_row)?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn update_page_meta(&self, page_id: &str, patch: PageMetaPatch) -> Result<PageMeta> {
        self.transaction(|s| s.update_page_meta_inner(page_id, patch))
    }

    fn update_page_meta_inner(&self, page_id: &str, patch: PageMetaPatch) -> Result<PageMeta> {
        let sealed = self.journal_is_sealed_id(page_id)?;
        let mut meta = self.page_meta(page_id)?;
        // Entrée fermée : seule l'épingle (en clair) peut changer.
        let only_pin = patch.tags.is_none() && patch.appearance.is_none() && patch.description.is_none();
        if sealed && !only_pin && !self.journal_is_open(page_id) {
            return Err(CoreError::JournalLocked(page_id.to_owned()));
        }
        if let Some(pinned) = patch.pinned {
            meta.pinned = pinned;
        }
        if let Some(tags) = patch.tags {
            meta.tags = normalize_tags(tags);
        }
        if let Some(appearance) = patch.appearance {
            meta.appearance = appearance;
        }
        if let Some(description) = patch.description {
            meta.description = normalize_description(description);
        }
        if sealed && !only_pin {
            self.journal_update_meta(&meta)?;
        } else if sealed {
            let mut raw = self.page_meta_raw(page_id)?;
            raw.pinned = meta.pinned;
            self.put_page_meta(&raw)?;
        } else {
            // Nouvelle entrée du journal verrouillable : scellée tout de suite (refusée fermé).
            self.journal_check_new_entry(page_id, meta.appearance.as_ref())?;
            self.put_page_meta(&meta)?;
            self.journal_seal_pending()?;
        }
        // Les métadonnées voyagent avec la page (#86) : la date de la page ne bouge pas, la
        // synchronisation doit donc la réexaminer au prochain passage.
        self.conn
            .execute("UPDATE sync_pages SET updated_at = '' WHERE page_id = ?1", [page_id])?;
        Ok(meta)
    }

    /// Renomme une étiquette sur toutes les pages qui la portent (sans tenir compte de la casse),
    /// ou la retire quand `to` est vide ou absent, en une transaction. Renommer vers une étiquette
    /// déjà posée les fusionne (`normalize_tags`). Une entrée du journal fermée n'est pas touchée :
    /// ses étiquettes sont scellées. Rend les métadonnées modifiées.
    pub fn rename_tag(&self, from: &str, to: Option<&str>) -> Result<Vec<PageMeta>> {
        let from = normalize_tags([from.to_owned()])
            .pop()
            .unwrap_or_default()
            .to_lowercase();
        let to = to.and_then(|t| normalize_tags([t.to_owned()]).pop());
        if from.is_empty() {
            return Ok(Vec::new());
        }
        self.transaction(|s| {
            // Seules les lignes qui portent des étiquettes (la table des métadonnées, pas les
            // pages), plus les entrées du journal ouvertes : leurs étiquettes sont scellées, en
            // clair seulement en mémoire. Une entrée fermée n'est pas touchée.
            let mut ids: Vec<String> = s
                .conn
                .prepare("SELECT page_id FROM page_meta WHERE tags <> '[]' ORDER BY page_id")?
                .query_map([], |row| row.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            ids.extend(s.journal_open_ids());
            ids.sort();
            ids.dedup();
            let mut changed = Vec::new();
            for id in ids {
                let tags = s.page_meta(&id)?.tags;
                if !tags.iter().any(|t| t.to_lowercase() == from) {
                    continue;
                }
                let tags = tags
                    .into_iter()
                    .filter_map(|t| if t.to_lowercase() == from { to.clone() } else { Some(t) })
                    .collect();
                let patch = PageMetaPatch {
                    tags: Some(tags),
                    ..Default::default()
                };
                changed.push(s.update_page_meta_inner(&id, patch)?);
            }
            Ok(changed)
        })
    }

    /// Remplace les métadonnées par celles reçues d'un autre appareil (synchronisation) : étiquettes
    /// renettoyées, page inconnue refusée.
    pub fn replace_page_meta(&self, meta: &PageMeta) -> Result<()> {
        if !self.page_exists(&meta.page_id)? {
            return Err(CoreError::PageNotFound(meta.page_id.clone()));
        }
        self.put_page_meta(&PageMeta {
            tags: normalize_tags(meta.tags.iter().cloned()),
            description: normalize_description(meta.description.clone()),
            ..meta.clone()
        })
    }

    /// Écrit les métadonnées telles quelles ; une ligne aux valeurs par défaut est supprimée. Le
    /// jour d'un registre quotidien changé (#114), les tâches de la page sont recalculées : ses
    /// puces sans date en prennent le jour (#116).
    pub(crate) fn put_page_meta(&self, meta: &PageMeta) -> Result<()> {
        let day_before = self.log_day_of(&meta.page_id)?;
        self.write_page_meta(meta)?;
        let day_after = meta.appearance.as_ref().and_then(crate::tasks::log_day);
        if day_before != day_after && self.page_exists(&meta.page_id)? {
            self.reindex_tasks(&meta.page_id)?;
        }
        Ok(())
    }

    fn write_page_meta(&self, meta: &PageMeta) -> Result<()> {
        if !meta.pinned && meta.tags.is_empty() && meta.appearance.is_none() && meta.description.is_none() {
            self.conn
                .execute("DELETE FROM page_meta WHERE page_id = ?1", [&meta.page_id])?;
        } else {
            self.conn.execute(
                "INSERT INTO page_meta (page_id, pinned, tags, appearance, description)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(page_id) DO UPDATE SET
                    pinned = excluded.pinned, tags = excluded.tags, appearance = excluded.appearance,
                    description = excluded.description",
                params![
                    meta.page_id,
                    meta.pinned,
                    serde_json::to_string(&meta.tags)?,
                    meta.appearance.as_ref().map(|a| a.to_string()),
                    meta.description.as_ref().map(serde_json::to_string).transpose()?,
                ],
            )?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageKind};
    use serde_json::json;

    fn page(store: &SqliteStore) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Page".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    #[test]
    fn tags_are_normalized() {
        let tags =
            normalize_tags(["  Travail ", "travail", "", "  ", "Projet   Atlas", &"x".repeat(80)].map(String::from));
        assert_eq!(tags, ["Travail", "Projet Atlas", &"x".repeat(TAG_MAX_CHARS)]);
    }

    #[test]
    fn meta_defaults_update_and_cleanup() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = page(&store);
        let meta = store.page_meta(&id).unwrap();
        assert!(!meta.pinned && meta.tags.is_empty() && meta.appearance.is_none());
        assert!(store.all_page_meta().unwrap().is_empty());

        let meta = store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    pinned: Some(true),
                    tags: Some(vec!["Idées".into(), "idées".into()]),
                    appearance: Some(Some(json!({ "paper": "grid" }))),
                    description: Some(Some(PageDescription {
                        text: "  Une *page*  ".into(),
                        hidden: true,
                    })),
                },
            )
            .unwrap();
        assert_eq!(meta.tags, ["Idées"]);
        // Description rognée et gardée masquée.
        assert_eq!(
            meta.description,
            Some(PageDescription {
                text: "  Une *page*".into(),
                hidden: true
            })
        );
        assert_eq!(store.page_meta(&id).unwrap(), meta);
        assert_eq!(store.all_page_meta().unwrap(), [meta]);

        // Rien que les étiquettes : le reste ne bouge pas.
        let meta = store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    tags: Some(vec![]),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(meta.pinned && meta.appearance.is_some());

        // Revenue aux valeurs par défaut : plus de ligne.
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    pinned: Some(false),
                    appearance: Some(None),
                    // Une description vide disparaît.
                    description: Some(Some(PageDescription {
                        text: "   ".into(),
                        hidden: false,
                    })),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store.all_page_meta().unwrap().is_empty());
        assert!(matches!(store.page_meta("inconnue"), Err(CoreError::PageNotFound(_))));
    }

    #[test]
    fn user_changes_are_seen_by_sync_but_replacements_are_not() {
        use crate::model::SyncRow;
        let store = SqliteStore::open_in_memory().unwrap();
        let id = page(&store);
        let row = SyncRow {
            page_id: id.clone(),
            vv: "{}".into(),
            hash: "h".into(),
            updated_at: "2026-11-17T10:00:00+00:00".into(),
            deleted: false,
        };
        store.put_sync_row(&row).unwrap();

        // Reçue d'un autre appareil : l'état de synchronisation est gardé.
        store
            .replace_page_meta(&PageMeta {
                page_id: id.clone(),
                pinned: true,
                tags: vec!["A".into(), "a".into()],
                appearance: None,
                description: None,
            })
            .unwrap();
        assert_eq!(store.page_meta(&id).unwrap().tags, ["A"]);
        assert_eq!(store.sync_rows().unwrap(), [row]);

        // Changée ici : la page est à réexaminer.
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    pinned: Some(false),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(store.sync_rows().unwrap()[0].updated_at, "");
        assert!(matches!(
            store.replace_page_meta(&default_meta("inconnue")),
            Err(CoreError::PageNotFound(_))
        ));
    }

    #[test]
    fn rename_and_delete_tag_everywhere() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (a, b, c) = (page(&store), page(&store), page(&store));
        let tag = |id: &str, tags: &[&str]| {
            store
                .update_page_meta(
                    id,
                    PageMetaPatch {
                        tags: Some(tags.iter().map(|t| t.to_string()).collect()),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        tag(&a, &["Travail", "Urgent"]);
        tag(&b, &["travail"]);
        tag(&c, &["Perso"]);

        // Renommer sans tenir compte de la casse ; vers une étiquette déjà posée : fusion.
        let changed = store.rename_tag(" TRAVAIL ", Some("Urgent")).unwrap();
        assert_eq!(changed.len(), 2);
        assert_eq!(store.page_meta(&a).unwrap().tags, ["Urgent"]);
        assert_eq!(store.page_meta(&b).unwrap().tags, ["Urgent"]);
        assert_eq!(store.page_meta(&c).unwrap().tags, ["Perso"]);

        // Retirer : une page sans autre métadonnée perd sa ligne.
        let changed = store.rename_tag("urgent", None).unwrap();
        assert_eq!(changed.len(), 2);
        assert!(store.page_meta(&a).unwrap().tags.is_empty());
        assert_eq!(store.all_page_meta().unwrap().len(), 1);
        // Étiquette inconnue ou vide : rien ne change.
        assert!(store.rename_tag("absente", Some("x")).unwrap().is_empty());
        assert!(store.rename_tag("  ", None).unwrap().is_empty());
    }
}
