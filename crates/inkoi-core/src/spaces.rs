//! Espaces (E1.3, ADR 0017) : plusieurs arborescences dans une même base. L'espace est un
//! attribut de chaque page (`pages.space_id`, sous-pages comprises) : liens, recherche, tâches et
//! synchronisation restent communs, l'interface filtre par un index.
//!
//! Le cœur tient seul la règle (ADR 0006) : **une sous-page a l'espace de son parent**. Toute
//! écriture qui peut changer le parent d'une page (création, déplacement, import, archive,
//! synchronisation, corbeille) appelle [`SqliteStore::settle_space`], qui ne parcourt la branche
//! que si son espace change vraiment.
//!
//! La migration crée l'espace « Personnel » (`personal`, nom vide : l'interface affiche le nom
//! traduit) et lui donne toutes les pages existantes. Le dernier espace ne se supprime pas ; un
//! espace qui contient des pages non plus.

use std::collections::{BTreeMap, HashMap};

use chrono::{DateTime, Utc};
use rusqlite::{params, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{CoreError, Result};
use crate::store::SqliteStore;

/// Tombes des espaces supprimés (E1.5), dans `settings` : identifiant → date de suppression.
const TOMBSTONES_KEY: &str = "spaces.deleted";

/// État d'un espace publié dans le coffre (E1.5, `devices/<appareil>/spaces.enc`) : ses champs et
/// sa date, ou sa suppression.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceState {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub position: f64,
    pub updated_at: DateTime<Utc>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub deleted: bool,
}

/// Identifiant de l'espace créé par la migration.
pub const PERSONAL_SPACE: &str = "personal";

/// Longueurs gardées : un nom tient sur une ligne, une couleur est un nom de teinte de la palette.
const NAME_MAX: usize = 80;
const COLOR_MAX: usize = 32;

pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE spaces (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        icon        TEXT,
        color       TEXT,
        position    REAL NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
    );
    INSERT INTO spaces (id, name, position, created_at, updated_at)
    VALUES ('personal', '', 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
    ALTER TABLE pages ADD COLUMN space_id TEXT NOT NULL DEFAULT 'personal';
    CREATE INDEX pages_space ON pages(space_id, parent_id);
    ALTER TABLE trash ADD COLUMN space_id TEXT;
"#;

/// Un espace et son nombre de pages (sous-pages comprises).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Space {
    pub id: String,
    /// Vide pour l'espace « Personnel » d'origine tant qu'il n'est pas renommé : l'interface
    /// affiche alors le nom traduit.
    pub name: String,
    pub icon: Option<String>,
    /// Nom d'une teinte de la palette (jamais une couleur en dur), lu par l'interface.
    pub color: Option<String>,
    pub position: f64,
    #[cfg_attr(test, ts(type = "number"))]
    pub pages: u64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Nouvel espace.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct NewSpace {
    pub name: String,
    #[cfg_attr(test, ts(optional = nullable))]
    pub icon: Option<String>,
    #[cfg_attr(test, ts(optional = nullable))]
    pub color: Option<String>,
}

/// Changement d'un espace : seuls les champs présents changent ; `Some(None)` retire l'icône ou
/// la couleur.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SpacePatch {
    #[cfg_attr(test, ts(optional))]
    pub name: Option<String>,
    #[serde(default, with = "crate::model::double_option")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub icon: Option<Option<String>>,
    #[serde(default, with = "crate::model::double_option")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub color: Option<Option<String>>,
}

fn clean(value: Option<String>, max: usize) -> Option<String> {
    value
        .map(|v| v.trim().chars().take(max).collect::<String>())
        .filter(|v| !v.is_empty())
}

fn date(row: &Row, index: usize) -> rusqlite::Result<DateTime<Utc>> {
    let raw: String = row.get(index)?;
    Ok(DateTime::parse_from_rfc3339(&raw)
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or_default())
}

const SPACE_COLUMNS: &str = "s.id, s.name, s.icon, s.color, s.position, s.created_at, s.updated_at,
     (SELECT COUNT(*) FROM pages p WHERE p.space_id = s.id)";

fn space_row(row: &Row) -> rusqlite::Result<Space> {
    Ok(Space {
        id: row.get(0)?,
        name: row.get(1)?,
        icon: row.get(2)?,
        color: row.get(3)?,
        position: row.get(4)?,
        created_at: date(row, 5)?,
        updated_at: date(row, 6)?,
        pages: row.get::<_, i64>(7)?.max(0) as u64,
    })
}

impl SqliteStore {
    /// Espaces dans leur ordre, avec leur nombre de pages (index `pages_space`).
    pub fn list_spaces(&self) -> Result<Vec<Space>> {
        let mut stmt = self.conn.prepare(&format!(
            "SELECT {SPACE_COLUMNS} FROM spaces s ORDER BY s.position, s.created_at"
        ))?;
        let rows = stmt.query_map([], space_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn get_space(&self, id: &str) -> Result<Space> {
        self.conn
            .query_row(
                &format!("SELECT {SPACE_COLUMNS} FROM spaces s WHERE s.id = ?1"),
                [id],
                space_row,
            )
            .optional()?
            .ok_or_else(|| CoreError::SpaceNotFound(id.to_owned()))
    }

    pub(crate) fn space_exists(&self, id: &str) -> Result<bool> {
        Ok(self
            .conn
            .prepare_cached("SELECT 1 FROM spaces WHERE id = ?1")?
            .query_row([id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    /// Espace des pages créées sans espace : le premier dans l'ordre. Recréé (« Personnel ») si la
    /// table est vide, ce que l'application ne permet pas mais qu'une base abîmée pourrait être.
    pub fn default_space(&self) -> Result<String> {
        let first: Option<String> = self
            .conn
            .prepare_cached("SELECT id FROM spaces ORDER BY position, created_at LIMIT 1")?
            .query_row([], |r| r.get(0))
            .optional()?;
        if let Some(id) = first {
            return Ok(id);
        }
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO spaces (id, name, position, created_at, updated_at) VALUES (?1, '', 1, ?2, ?2)",
            params![PERSONAL_SPACE, now],
        )?;
        Ok(PERSONAL_SPACE.to_owned())
    }

    /// Espace d'une page.
    pub fn page_space(&self, page_id: &str) -> Result<String> {
        self.conn
            .prepare_cached("SELECT space_id FROM pages WHERE id = ?1")?
            .query_row([page_id], |r| r.get(0))
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(page_id.to_owned()))
    }

    pub fn create_space(&self, new: NewSpace) -> Result<Space> {
        let name = clean(Some(new.name), NAME_MAX).unwrap_or_default();
        let position: f64 = self
            .conn
            .query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM spaces", [], |r| r.get(0))?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO spaces (id, name, icon, color, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                id,
                name,
                clean(new.icon, NAME_MAX),
                clean(new.color, COLOR_MAX),
                position,
                now
            ],
        )?;
        self.get_space(&id)
    }

    /// Espace venu d'une archive (même identifiant) : créé s'il manque, à la fin ; un espace déjà
    /// présent est laissé tel quel.
    pub(crate) fn import_space(&self, id: &str, name: &str, icon: Option<&str>, color: Option<&str>) -> Result<()> {
        if self.space_exists(id)? {
            return Ok(());
        }
        let mut tombs = self.space_tombstones()?;
        if tombs.remove(id).is_some() {
            self.save_space_tombstones(&tombs)?;
        }
        let position: f64 = self
            .conn
            .query_row("SELECT COALESCE(MAX(position), 0) + 1 FROM spaces", [], |r| r.get(0))?;
        let now = Utc::now().to_rfc3339();
        self.conn.execute(
            "INSERT INTO spaces (id, name, icon, color, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
            params![
                id,
                clean(Some(name.to_owned()), NAME_MAX).unwrap_or_default(),
                clean(icon.map(str::to_owned), NAME_MAX),
                clean(color.map(str::to_owned), COLOR_MAX),
                position,
                now
            ],
        )?;
        Ok(())
    }

    pub fn update_space(&self, id: &str, patch: SpacePatch) -> Result<Space> {
        self.transaction(|s| {
            let mut space = s.get_space(id)?;
            if let Some(name) = patch.name {
                space.name = clean(Some(name), NAME_MAX).unwrap_or_default();
            }
            if let Some(icon) = patch.icon {
                space.icon = clean(icon, NAME_MAX);
            }
            if let Some(color) = patch.color {
                space.color = clean(color, COLOR_MAX);
            }
            space.updated_at = Utc::now();
            s.conn.execute(
                "UPDATE spaces SET name = ?2, icon = ?3, color = ?4, updated_at = ?5 WHERE id = ?1",
                params![id, space.name, space.icon, space.color, space.updated_at.to_rfc3339()],
            )?;
            Ok(space)
        })
    }

    /// Range les espaces dans l'ordre donné ; ceux qui manquent à la liste suivent, dans leur
    /// ordre actuel. Un identifiant inconnu annule tout.
    pub fn reorder_spaces(&self, ids: &[String]) -> Result<Vec<Space>> {
        self.transaction(|s| {
            let current = s.list_spaces()?;
            for id in ids {
                if !current.iter().any(|space| &space.id == id) {
                    return Err(CoreError::SpaceNotFound(id.clone()));
                }
            }
            let order = ids
                .iter()
                .map(String::as_str)
                .chain(
                    current
                        .iter()
                        .map(|space| space.id.as_str())
                        .filter(|id| !ids.iter().any(|given| given == id)),
                )
                .collect::<Vec<_>>();
            let mut seen = std::collections::HashSet::new();
            let mut position = 0.0;
            // Datée (E1.5) : le nouvel ordre l'emporte sur les autres appareils, espace par espace.
            let now = Utc::now().to_rfc3339();
            let mut stmt = s
                .conn
                .prepare("UPDATE spaces SET position = ?2, updated_at = ?3 WHERE id = ?1 AND position <> ?2")?;
            for id in order {
                if seen.insert(id) {
                    position += 1.0;
                    stmt.execute(params![id, position, now])?;
                }
            }
            s.list_spaces()
        })
    }

    /// Supprime un espace vide. Refuse un espace qui contient des pages et le dernier espace.
    /// Les entrées de la corbeille qui en venaient reviendront dans l'espace choisi à leur
    /// restauration.
    pub fn delete_space(&self, id: &str) -> Result<()> {
        self.transaction(|s| {
            let space = s.get_space(id)?;
            if space.pages > 0 {
                return Err(CoreError::SpaceNotEmpty(id.to_owned()));
            }
            let count: i64 = s.conn.query_row("SELECT COUNT(*) FROM spaces", [], |r| r.get(0))?;
            if count <= 1 {
                return Err(CoreError::LastSpace);
            }
            s.conn.execute("DELETE FROM spaces WHERE id = ?1", [id])?;
            // Tombe (E1.5) : la suppression gagne les autres appareils où l'espace est vide.
            let mut tombs = s.space_tombstones()?;
            tombs.insert(id.to_owned(), Utc::now());
            s.save_space_tombstones(&tombs)?;
            Ok(())
        })
    }

    /// Tombes des espaces supprimés ici ou reçus supprimés : identifiant → date de suppression.
    fn space_tombstones(&self) -> Result<BTreeMap<String, DateTime<Utc>>> {
        Ok(self
            .get_setting(TOMBSTONES_KEY)?
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default())
    }

    fn save_space_tombstones(&self, tombs: &BTreeMap<String, DateTime<Utc>>) -> Result<()> {
        self.set_setting(TOMBSTONES_KEY, &serde_json::to_value(tombs)?)
    }

    /// État des espaces à publier dans le coffre (E1.5) : chaque espace, et les suppressions.
    pub fn space_states(&self) -> Result<Vec<SpaceState>> {
        // Lu à chaque passage de synchronisation : sans compter les pages de chaque espace.
        let mut stmt = self
            .conn
            .prepare_cached("SELECT id, name, icon, color, position, updated_at FROM spaces")?;
        let mut states: Vec<SpaceState> = stmt
            .query_map([], |r| {
                Ok(SpaceState {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    icon: r.get(2)?,
                    color: r.get(3)?,
                    position: r.get(4)?,
                    updated_at: date(r, 5)?,
                    deleted: false,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        for (id, at) in self.space_tombstones()? {
            if !states.iter().any(|s| s.id == id) {
                states.push(SpaceState {
                    id,
                    name: String::new(),
                    icon: None,
                    color: None,
                    position: 0.0,
                    updated_at: at,
                    deleted: true,
                });
            }
        }
        states.sort_by(|a, b| a.id.cmp(&b.id));
        Ok(states)
    }

    /// Avant de rejoindre un coffre en reprenant son contenu (#171) : les espaces de cet appareil
    /// cèdent la place à ceux du coffre. Les espaces vides partent sans tombe (leur suppression ne
    /// gagne pas les autres appareils) ; ceux qui restent (au moins un, l'espace par défaut) sont
    /// datés de l'origine des temps, si bien que la version du coffre l'emporte à la première
    /// fusion. Les tombes locales sont oubliées : elles ne viennent pas supprimer un espace du
    /// coffre. À appeler une fois les pages mises à la corbeille.
    pub fn yield_spaces_to_vault(&self) -> Result<()> {
        self.transaction(|s| {
            let keep = s.default_space()?;
            s.conn.execute(
                "DELETE FROM spaces WHERE id <> ?1
                 AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.space_id = spaces.id)",
                [&keep],
            )?;
            s.conn.execute(
                "UPDATE spaces SET updated_at = ?1",
                [DateTime::<Utc>::UNIX_EPOCH.to_rfc3339()],
            )?;
            s.save_space_tombstones(&BTreeMap::new())
        })
    }

    /// Fusionne les espaces reçus des autres appareils (E1.5) : pour chaque espace, la
    /// modification la plus récente l'emporte (à égalité, l'espace existant plutôt que sa
    /// suppression). Une suppression reçue n'efface qu'un espace vide, jamais le dernier : sinon
    /// l'espace est redaté, et sa nouvelle version le fait revenir ailleurs. Renvoie `true` si un
    /// espace a changé ici.
    pub fn merge_spaces(&self, received: &[SpaceState]) -> Result<bool> {
        if received.is_empty() {
            return Ok(false);
        }
        self.transaction(|s| {
            let mut local: HashMap<String, SpaceState> =
                s.space_states()?.into_iter().map(|st| (st.id.clone(), st)).collect();
            let mut tombs = s.space_tombstones()?;
            let mut changed = false;
            let mut tombs_changed = false;
            for remote in received {
                if remote.id.is_empty() || remote.id.len() > 64 {
                    continue;
                }
                let newer = local
                    .get(&remote.id)
                    .is_none_or(|known| (remote.updated_at, !remote.deleted) > (known.updated_at, !known.deleted));
                if !newer {
                    continue;
                }
                let exists = s.space_exists(&remote.id)?;
                if remote.deleted {
                    if exists {
                        let pages: i64 =
                            s.conn
                                .query_row("SELECT COUNT(*) FROM pages WHERE space_id = ?1", [&remote.id], |r| {
                                    r.get(0)
                                })?;
                        let count: i64 = s.conn.query_row("SELECT COUNT(*) FROM spaces", [], |r| r.get(0))?;
                        if pages > 0 || count <= 1 {
                            // Encore utile ici : redaté, il l'emporte sur la suppression partout.
                            let now = Utc::now().max(remote.updated_at + chrono::Duration::milliseconds(1));
                            s.conn.execute(
                                "UPDATE spaces SET updated_at = ?2 WHERE id = ?1",
                                params![remote.id, now.to_rfc3339()],
                            )?;
                            continue;
                        }
                        s.conn.execute("DELETE FROM spaces WHERE id = ?1", [&remote.id])?;
                        changed = true;
                    }
                    tombs.insert(remote.id.clone(), remote.updated_at);
                    tombs_changed = true;
                } else {
                    let name = clean(Some(remote.name.clone()), NAME_MAX).unwrap_or_default();
                    let icon = clean(remote.icon.clone(), NAME_MAX);
                    let color = clean(remote.color.clone(), COLOR_MAX);
                    let at = remote.updated_at.to_rfc3339();
                    let position = if remote.position.is_finite() {
                        remote.position
                    } else {
                        0.0
                    };
                    if exists {
                        s.conn.execute(
                            "UPDATE spaces SET name = ?2, icon = ?3, color = ?4, position = ?5, updated_at = ?6
                             WHERE id = ?1",
                            params![remote.id, name, icon, color, position, at],
                        )?;
                    } else {
                        s.conn.execute(
                            "INSERT INTO spaces (id, name, icon, color, position, created_at, updated_at)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                            params![remote.id, name, icon, color, position, at],
                        )?;
                    }
                    tombs_changed |= tombs.remove(&remote.id).is_some();
                    changed = true;
                }
                local.insert(remote.id.clone(), remote.clone());
            }
            // Rien de reçu de neuf : aucune écriture (la fusion a lieu à chaque passage).
            if tombs_changed {
                s.save_space_tombstones(&tombs)?;
            }
            Ok(changed)
        })
    }

    /// Espace reçu avec la version d'une page racine (E1.5) : la page et sa branche y passent, si
    /// l'espace existe ici et si la page est bien à la racine. Rien d'autre ne change (ni place
    /// ni date). Renvoie `true` si l'espace a changé.
    pub fn assign_root_space(&self, page_id: &str, space_id: &str) -> Result<bool> {
        if !self.space_exists(space_id)? {
            return Ok(false);
        }
        let found: Option<(Option<String>, String)> = self
            .conn
            .prepare_cached("SELECT parent_id, space_id FROM pages WHERE id = ?1")?
            .query_row([page_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        match found {
            Some((None, current)) if current != space_id => {
                self.spread_space(page_id, space_id)?;
                Ok(true)
            }
            _ => Ok(false),
        }
    }

    /// Range une page (et sa branche) à la racine de l'espace `space_id`, à la fin. Dans le même
    /// espace, elle remonte simplement à la racine.
    pub fn move_page_to_space(&self, page_id: &str, space_id: &str) -> Result<crate::model::PageSummary> {
        self.transaction(|s| {
            if !s.space_exists(space_id)? {
                return Err(CoreError::SpaceNotFound(space_id.to_owned()));
            }
            let position: f64 = s.conn.query_row(
                "SELECT COALESCE(MAX(position), 0) + 1 FROM pages WHERE parent_id IS NULL AND space_id = ?1",
                [space_id],
                |r| r.get(0),
            )?;
            let changed = s.conn.execute(
                "UPDATE pages SET parent_id = NULL, position = ?2, space_id = ?3, updated_at = ?4 WHERE id = ?1",
                params![page_id, position, space_id, Utc::now().to_rfc3339()],
            )?;
            if changed == 0 {
                return Err(CoreError::PageNotFound(page_id.to_owned()));
            }
            s.spread_space(page_id, space_id)?;
            s.page_summary(page_id)
        })
    }

    /// Remet une page dans l'espace qui lui revient : celui de son parent, ou, à la racine, le
    /// sien s'il existe encore (sinon l'espace par défaut). Ses sous-pages suivent. Ne parcourt
    /// la branche que si l'espace change : avant l'écriture, la branche était cohérente.
    pub(crate) fn settle_space(&self, page_id: &str) -> Result<()> {
        let found: Option<(Option<String>, String, Option<String>)> = self
            .conn
            .prepare_cached(
                "SELECT p.parent_id, p.space_id, parent.space_id
                 FROM pages p LEFT JOIN pages parent ON parent.id = p.parent_id
                 WHERE p.id = ?1",
            )?
            .query_row([page_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        let Some((parent, own, parent_space)) = found else {
            return Ok(());
        };
        let target = match (parent, parent_space) {
            (Some(_), Some(space)) => space,
            _ if self.space_exists(&own)? => own.clone(),
            _ => self.default_space()?,
        };
        if target != own {
            self.spread_space(page_id, &target)?;
        }
        Ok(())
    }

    /// Donne l'espace `space_id` à la page et à toutes ses sous-pages (une requête récursive).
    pub(crate) fn spread_space(&self, page_id: &str, space_id: &str) -> Result<()> {
        self.conn
            .prepare_cached(
                "WITH RECURSIVE branch(id) AS (
                     SELECT ?1
                     UNION ALL
                     SELECT p.id FROM pages p JOIN branch b ON p.parent_id = b.id
                 )
                 UPDATE pages SET space_id = ?2 WHERE id IN (SELECT id FROM branch) AND space_id <> ?2",
            )?
            .execute(params![page_id, space_id])?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageKind, PagePatch};

    fn page(store: &SqliteStore, parent: Option<&str>, title: &str) -> String {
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

    fn space_of(store: &SqliteStore, id: &str) -> String {
        store.page_space(id).unwrap()
    }

    #[test]
    fn a_new_base_has_one_personal_space_with_every_page() {
        let store = SqliteStore::open_in_memory().unwrap();
        let root = page(&store, None, "Racine");
        let child = page(&store, Some(&root), "Enfant");
        let spaces = store.list_spaces().unwrap();
        assert_eq!(spaces.len(), 1);
        assert_eq!((spaces[0].id.as_str(), spaces[0].name.as_str()), (PERSONAL_SPACE, ""));
        assert_eq!(spaces[0].pages, 2);
        assert_eq!(space_of(&store, &child), PERSONAL_SPACE);
        let summary = store.list_pages().unwrap();
        assert!(summary.iter().all(|p| p.space_id == PERSONAL_SPACE));
    }

    #[test]
    fn subpages_follow_their_parent_across_spaces() {
        let store = SqliteStore::open_in_memory().unwrap();
        let work = store
            .create_space(NewSpace {
                name: "  Travail  ".into(),
                icon: Some("💼".into()),
                color: Some("blue".into()),
            })
            .unwrap();
        assert_eq!(work.name, "Travail");
        let root = page(&store, None, "Projet");
        let child = page(&store, Some(&root), "Tâches");
        let grandchild = page(&store, Some(&child), "Détail");
        // Création à la racine d'un espace choisi ; une sous-page y naît aussi.
        let elsewhere = store
            .create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "Réunion".into(),
                    icon: None,
                    kind: PageKind::Document,
                },
                Some(&work.id),
            )
            .unwrap();
        assert_eq!(space_of(&store, &elsewhere.id), work.id);
        assert_eq!(space_of(&store, &page(&store, Some(&elsewhere.id), "Notes")), work.id);

        // Déplacer la branche à la racine de « Travail » : toutes ses pages suivent.
        let moved = store.move_page_to_space(&root, &work.id).unwrap();
        assert_eq!((moved.parent_id, moved.space_id.as_str()), (None, work.id.as_str()));
        for id in [&root, &child, &grandchild] {
            assert_eq!(&space_of(&store, id), &work.id);
        }
        // Déplacer une sous-page sous une page de « Personnel » : elle et sa branche reviennent.
        let personal = page(&store, None, "Perso");
        store.move_page(&child, Some(&personal), None).unwrap();
        assert_eq!(space_of(&store, &child), PERSONAL_SPACE);
        assert_eq!(space_of(&store, &grandchild), PERSONAL_SPACE);
        // Remonter à la racine garde l'espace.
        store.move_page(&child, None, None).unwrap();
        assert_eq!(space_of(&store, &child), PERSONAL_SPACE);
        // Même chose par un patch de champs (déplacement depuis l'interface).
        store
            .update_page_fields(
                &child,
                PagePatch {
                    parent_id: Some(Some(root.clone())),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert_eq!(space_of(&store, &grandchild), work.id);
        assert!(matches!(
            store.create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "x".into(),
                    icon: None,
                    kind: PageKind::Document
                },
                Some("inconnu")
            ),
            Err(CoreError::SpaceNotFound(_))
        ));
    }

    #[test]
    fn only_an_empty_space_that_is_not_the_last_is_deleted() {
        let store = SqliteStore::open_in_memory().unwrap();
        assert!(matches!(store.delete_space(PERSONAL_SPACE), Err(CoreError::LastSpace)));
        let book = store
            .create_space(NewSpace {
                name: "Livre".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let id = store
            .create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "Chapitre".into(),
                    icon: None,
                    kind: PageKind::Document,
                },
                Some(&book.id),
            )
            .unwrap()
            .id;
        assert!(matches!(store.delete_space(&book.id), Err(CoreError::SpaceNotEmpty(_))));
        store.move_page_to_space(&id, PERSONAL_SPACE).unwrap();
        store.delete_space(&book.id).unwrap();
        // L'espace d'origine peut partir s'il est vide et qu'un autre reste.
        let other = store
            .create_space(NewSpace {
                name: "Autre".into(),
                ..NewSpace::default()
            })
            .unwrap();
        store.move_page_to_space(&id, &other.id).unwrap();
        store.delete_space(PERSONAL_SPACE).unwrap();
        assert_eq!(store.default_space().unwrap(), other.id);
        // Une page racine créée sans espace va dans le premier.
        assert_eq!(space_of(&store, &page(&store, None, "Nouvelle")), other.id);
    }

    #[test]
    fn spaces_are_renamed_and_reordered() {
        let store = SqliteStore::open_in_memory().unwrap();
        let a = store
            .create_space(NewSpace {
                name: "A".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let b = store
            .create_space(NewSpace {
                name: "B".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let renamed = store
            .update_space(
                PERSONAL_SPACE,
                SpacePatch {
                    name: Some("Maison".into()),
                    color: Some(Some("green".into())),
                    ..SpacePatch::default()
                },
            )
            .unwrap();
        assert_eq!(
            (renamed.name.as_str(), renamed.color.as_deref()),
            ("Maison", Some("green"))
        );
        let cleared = store
            .update_space(
                PERSONAL_SPACE,
                SpacePatch {
                    color: Some(None),
                    ..SpacePatch::default()
                },
            )
            .unwrap();
        assert_eq!((cleared.name.as_str(), cleared.color), ("Maison", None));
        let order: Vec<String> = store
            .reorder_spaces(&[b.id.clone(), a.id.clone()])
            .unwrap()
            .into_iter()
            .map(|s| s.id)
            .collect();
        assert_eq!(order, [b.id.clone(), a.id.clone(), PERSONAL_SPACE.to_owned()]);
        assert!(matches!(
            store.reorder_spaces(&["inconnu".into()]),
            Err(CoreError::SpaceNotFound(_))
        ));
    }

    #[test]
    fn a_trashed_branch_comes_back_to_its_space() {
        let store = SqliteStore::open_in_memory().unwrap();
        let work = store
            .create_space(NewSpace {
                name: "Travail".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let root = store
            .create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "Projet".into(),
                    icon: None,
                    kind: PageKind::Document,
                },
                Some(&work.id),
            )
            .unwrap()
            .id;
        let child = page(&store, Some(&root), "Tâches");
        store.trash_page(&root).unwrap();
        store.trash_restore(&root, None).unwrap();
        assert_eq!(space_of(&store, &root), work.id);
        assert_eq!(space_of(&store, &child), work.id);
        // Espace supprimé entre-temps : la branche revient dans l'espace demandé.
        store.trash_page(&root).unwrap();
        store.delete_space(&work.id).unwrap();
        let other = store
            .create_space(NewSpace {
                name: "Autre".into(),
                ..NewSpace::default()
            })
            .unwrap();
        store.trash_restore(&root, Some(&other.id)).unwrap();
        assert_eq!(space_of(&store, &child), other.id);
    }

    #[test]
    fn search_tells_the_space_and_can_stay_in_one() {
        let store = SqliteStore::open_in_memory().unwrap();
        let work = store
            .create_space(NewSpace {
                name: "Travail".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let write = |id: &str, text: &str| {
            store
                .update_page(
                    id,
                    PagePatch {
                        content: Some(serde_json::json!({ "type": "doc", "content": [
                            { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
                        ]})),
                        ..PagePatch::default()
                    },
                )
                .unwrap();
        };
        let home = page(&store, None, "Maison");
        write(&home, "Le phare de la côte");
        let office = page(&store, None, "Bureau");
        store.move_page_to_space(&office, &work.id).unwrap();
        write(&office, "Réunion au phare");
        let everywhere = store.search_in("phare", 10, None).unwrap();
        assert_eq!(everywhere.len(), 2);
        let found = store.search_in("phare", 10, Some(&work.id)).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(
            (found[0].page_id.as_str(), found[0].space_id.as_str()),
            (office.as_str(), work.id.as_str())
        );
    }

    fn state(id: &str, name: &str, at: &str, deleted: bool) -> SpaceState {
        SpaceState {
            id: id.into(),
            name: name.into(),
            icon: None,
            color: None,
            position: 2.0,
            updated_at: at.parse().unwrap(),
            deleted,
        }
    }

    #[test]
    fn spaces_merge_by_most_recent_change() {
        let store = SqliteStore::open_in_memory().unwrap();
        // Espace venu d'un autre appareil : créé ici avec son identifiant.
        assert!(store
            .merge_spaces(&[state("travail", "Travail", "2020-01-01T10:00:00Z", false)])
            .unwrap());
        assert_eq!(store.get_space("travail").unwrap().name, "Travail");
        // Plus ancien : ignoré ; plus récent : appliqué.
        assert!(!store
            .merge_spaces(&[state("travail", "Bureau", "2019-01-01T10:00:00Z", false)])
            .unwrap());
        store
            .merge_spaces(&[state("travail", "Bureau", "2020-01-02T10:00:00Z", false)])
            .unwrap();
        assert_eq!(store.get_space("travail").unwrap().name, "Bureau");
        // Réordonner date les espaces déplacés : le nouvel ordre gagnera ailleurs.
        let before = store.get_space("travail").unwrap().updated_at;
        store.reorder_spaces(&["travail".into()]).unwrap();
        assert!(store.get_space("travail").unwrap().updated_at > before);
    }

    #[test]
    fn a_received_deletion_only_removes_an_empty_space() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .merge_spaces(&[
                state("vide", "Vide", "2030-01-01T10:00:00Z", false),
                state("plein", "Plein", "2030-01-01T10:00:00Z", false),
            ])
            .unwrap();
        let id = page(&store, None, "Projet");
        store.move_page_to_space(&id, "plein").unwrap();
        store
            .merge_spaces(&[
                state("vide", "", "2030-01-02T10:00:00Z", true),
                state("plein", "", "2030-01-02T10:00:00Z", true),
            ])
            .unwrap();
        // L'espace vide part, avec sa tombe ; celui qui a des pages reste, redaté.
        assert!(matches!(store.get_space("vide"), Err(CoreError::SpaceNotFound(_))));
        let kept = store.get_space("plein").unwrap();
        assert!(kept.updated_at > "2030-01-02T10:00:00Z".parse::<DateTime<Utc>>().unwrap());
        let states = store.space_states().unwrap();
        assert!(states.iter().any(|s| s.id == "vide" && s.deleted));
        assert!(states.iter().any(|s| s.id == "plein" && !s.deleted));
        // Une version plus ancienne de l'espace supprimé ne le fait pas revenir.
        store
            .merge_spaces(&[state("vide", "Vide", "2030-01-01T12:00:00Z", false)])
            .unwrap();
        assert!(!store.space_exists("vide").unwrap());
        // Une suppression locale se publie aussi.
        let other = store
            .create_space(NewSpace {
                name: "Autre".into(),
                ..NewSpace::default()
            })
            .unwrap();
        store.delete_space(&other.id).unwrap();
        assert!(store
            .space_states()
            .unwrap()
            .iter()
            .any(|s| s.id == other.id && s.deleted));
    }

    #[test]
    fn a_received_root_page_joins_its_space() {
        let store = SqliteStore::open_in_memory().unwrap();
        let root = page(&store, None, "Racine");
        let child = page(&store, Some(&root), "Enfant");
        assert!(!store.assign_root_space(&root, "inconnu").unwrap());
        assert!(!store.assign_root_space(&child, PERSONAL_SPACE).unwrap());
        store
            .merge_spaces(&[state("travail", "Travail", "2030-01-01T10:00:00Z", false)])
            .unwrap();
        let stamp = store.page_summary(&root).unwrap().updated_at;
        assert!(store.assign_root_space(&root, "travail").unwrap());
        assert_eq!(space_of(&store, &child), "travail");
        // Ni place ni date ne changent : la synchronisation ne la renverra pas pour rien.
        assert_eq!(store.page_summary(&root).unwrap().updated_at, stamp);
        // Une sous-page n'a pas d'espace propre.
        assert!(!store.assign_root_space(&child, PERSONAL_SPACE).unwrap());
    }

    #[test]
    fn an_imported_page_takes_its_parent_space() {
        let store = SqliteStore::open_in_memory().unwrap();
        let work = store
            .create_space(NewSpace {
                name: "Travail".into(),
                ..NewSpace::default()
            })
            .unwrap();
        let parent = page(&store, None, "Parent");
        store.move_page_to_space(&parent, &work.id).unwrap();
        let mut imported = store.get_page(&page(&store, None, "Venue d'ailleurs")).unwrap();
        imported.parent_id = Some(parent.clone());
        store.import_page(&imported).unwrap();
        assert_eq!(space_of(&store, &imported.id), work.id);
        // Mise à jour d'une page racine reçue : elle garde son espace.
        let mut root = store.get_page(&parent).unwrap();
        root.title = "Renommée".into();
        store.import_page(&root).unwrap();
        assert_eq!(space_of(&store, &parent), work.id);
    }

    /// Rejoindre un coffre en reprenant son contenu (#171) : les espaces vides de cet appareil
    /// partent sans tombe, l'espace gardé cède devant la version du coffre, même plus ancienne.
    #[test]
    fn les_espaces_cedent_la_place_a_ceux_du_coffre() {
        let store = SqliteStore::open_in_memory().unwrap();
        let mine = store
            .create_space(NewSpace {
                name: "Mac".into(),
                ..Default::default()
            })
            .unwrap();
        let other = store
            .create_space(NewSpace {
                name: "Vide".into(),
                ..Default::default()
            })
            .unwrap();
        store.delete_space(&other.id).unwrap();
        store
            .update_space(
                PERSONAL_SPACE,
                SpacePatch {
                    name: Some("Perso du Mac".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let root = page(&store, None, "Page du Mac");
        store.trash_page(&root).unwrap();

        store.yield_spaces_to_vault().unwrap();
        let states = store.space_states().unwrap();
        assert_eq!(states.len(), 1, "ni l'espace vide ni la tombe ne sont publiés");
        assert_eq!(states[0].id, PERSONAL_SPACE);
        assert!(!states.iter().any(|s| s.id == mine.id));

        // Version du coffre, écrite il y a longtemps : elle l'emporte quand même.
        store
            .merge_spaces(&[state(PERSONAL_SPACE, "Perso du PC", "2020-01-01T10:00:00Z", false)])
            .unwrap();
        assert_eq!(store.get_space(PERSONAL_SPACE).unwrap().name, "Perso du PC");
        // La corbeille se restaure dans un espace existant.
        store.trash_restore(&root, None).unwrap();
        assert_eq!(space_of(&store, &root), PERSONAL_SPACE);
    }
}
