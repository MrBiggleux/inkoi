//! Stockage local SQLite (un fichier par espace de travail).
//!
//! Les données restent sur l'appareil : aucun compte, aucun abonnement.
//! La synchronisation entre appareils viendra plus tard (CRDT), sans changer
//! cette API.

use std::path::Path;

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageKind, PagePatch, PageSummary};

/// Migrations appliquées dans l'ordre ; l'index + 1 est stocké dans
/// `PRAGMA user_version`. Ne jamais modifier une migration déjà publiée.
const MIGRATIONS: &[&str] = &[
    r#"
    CREATE TABLE pages (
        id          TEXT PRIMARY KEY,
        parent_id   TEXT REFERENCES pages(id) ON DELETE CASCADE,
        title       TEXT NOT NULL DEFAULT '',
        icon        TEXT,
        kind        TEXT NOT NULL,
        content     TEXT NOT NULL,
        position    REAL NOT NULL,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
    );
    CREATE INDEX pages_parent ON pages(parent_id, position);
    CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
"#,
    r#"
    ALTER TABLE pages ADD COLUMN cover TEXT;
"#,
];

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    fn init(conn: Connection) -> Result<Self> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        for (index, sql) in (1i64..).zip(MIGRATIONS).skip(version as usize) {
            conn.execute_batch(sql)?;
            conn.pragma_update(None, "user_version", index)?;
        }
        Ok(Self { conn })
    }

    pub fn list_pages(&self) -> Result<Vec<PageSummary>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, title, icon, kind, position, updated_at
             FROM pages ORDER BY position",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(PageSummary {
                id: row.get(0)?,
                parent_id: row.get(1)?,
                title: row.get(2)?,
                icon: row.get(3)?,
                kind: PageKind::parse(&row.get::<_, String>(4)?),
                position: row.get(5)?,
                updated_at: parse_date(row, 6)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn get_page(&self, id: &str) -> Result<Page> {
        self.conn
            .query_row(
                "SELECT id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover
                 FROM pages WHERE id = ?1",
                [id],
                |row| {
                    let content: String = row.get(5)?;
                    let cover: Option<String> = row.get(9)?;
                    Ok(Page {
                        id: row.get(0)?,
                        parent_id: row.get(1)?,
                        title: row.get(2)?,
                        icon: row.get(3)?,
                        cover: cover.and_then(|c| serde_json::from_str(&c).ok()),
                        kind: PageKind::parse(&row.get::<_, String>(4)?),
                        content: serde_json::from_str(&content).unwrap_or_default(),
                        position: row.get(6)?,
                        created_at: parse_date(row, 7)?,
                        updated_at: parse_date(row, 8)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))
    }

    pub fn create_page(&self, new: NewPage) -> Result<Page> {
        if let Some(parent) = &new.parent_id {
            self.get_page(parent)?;
        }
        let position: f64 = self.conn.query_row(
            "SELECT COALESCE(MAX(position), 0) + 1 FROM pages WHERE parent_id IS ?1",
            [&new.parent_id],
            |r| r.get(0),
        )?;
        let now = Utc::now();
        let page = Page {
            id: Uuid::new_v4().to_string(),
            parent_id: new.parent_id,
            title: new.title,
            icon: new.icon,
            cover: None,
            kind: new.kind,
            content: serde_json::Value::Null,
            position,
            created_at: now,
            updated_at: now,
        };
        self.conn.execute(
            "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                page.id,
                page.parent_id,
                page.title,
                page.icon,
                page.kind.as_str(),
                page.content.to_string(),
                page.position,
                page.created_at.to_rfc3339(),
                page.updated_at.to_rfc3339(),
            ],
        )?;
        Ok(page)
    }

    pub fn update_page(&self, id: &str, patch: PagePatch) -> Result<Page> {
        let mut page = self.get_page(id)?;
        if let Some(title) = patch.title {
            page.title = title;
        }
        if let Some(icon) = patch.icon {
            page.icon = icon;
        }
        if let Some(parent_id) = patch.parent_id {
            if let Some(parent) = &parent_id {
                self.ensure_not_descendant(id, parent)?;
            }
            page.parent_id = parent_id;
        }
        if let Some(content) = patch.content {
            page.content = content;
        }
        if let Some(position) = patch.position {
            page.position = position;
        }
        if let Some(cover) = patch.cover {
            page.cover = cover;
        }
        page.updated_at = Utc::now();
        self.conn.execute(
            "UPDATE pages SET parent_id = ?2, title = ?3, icon = ?4, content = ?5,
                              position = ?6, updated_at = ?7, cover = ?8
             WHERE id = ?1",
            params![
                page.id,
                page.parent_id,
                page.title,
                page.icon,
                page.content.to_string(),
                page.position,
                page.updated_at.to_rfc3339(),
                page.cover.as_ref().map(|c| c.to_string()),
            ],
        )?;
        Ok(page)
    }

    /// Refuse de placer `id` sous `parent` si `parent` est `id` ou l'une de ses descendantes.
    fn ensure_not_descendant(&self, id: &str, parent: &str) -> Result<()> {
        let mut current = Some(parent.to_owned());
        while let Some(ancestor) = current {
            if ancestor == id {
                return Err(CoreError::InvalidParent);
            }
            current = self.get_page(&ancestor)?.parent_id;
        }
        Ok(())
    }

    /// Supprime la page et, par cascade, toutes ses sous-pages.
    pub fn delete_page(&self, id: &str) -> Result<()> {
        match self.conn.execute("DELETE FROM pages WHERE id = ?1", [id])? {
            0 => Err(CoreError::PageNotFound(id.to_owned())),
            _ => Ok(()),
        }
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<serde_json::Value>> {
        let raw: Option<String> = self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()?;
        Ok(raw.map(|v| serde_json::from_str(&v)).transpose()?)
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> Result<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value.to_string()],
        )?;
        Ok(())
    }
}

fn parse_date(row: &Row<'_>, index: usize) -> rusqlite::Result<DateTime<Utc>> {
    let raw: String = row.get(index)?;
    DateTime::parse_from_rfc3339(&raw)
        .map(|d| d.with_timezone(&Utc))
        .map_err(|e| rusqlite::Error::FromSqlConversionFailure(index, rusqlite::types::Type::Text, Box::new(e)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn new_page(parent_id: Option<String>, title: &str) -> NewPage {
        NewPage {
            parent_id,
            title: title.into(),
            icon: None,
            kind: PageKind::Document,
        }
    }

    #[test]
    fn create_update_and_list() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store.create_page(new_page(None, "Accueil")).unwrap();
        let patch = PagePatch {
            title: Some("Bienvenue".into()),
            content: Some(json!({"type": "doc"})),
            ..Default::default()
        };
        let updated = store.update_page(&page.id, patch).unwrap();
        assert_eq!(updated.title, "Bienvenue");
        assert_eq!(store.get_page(&page.id).unwrap().content, json!({"type": "doc"}));
        assert_eq!(store.list_pages().unwrap().len(), 1);
    }

    #[test]
    fn cover_is_set_and_removed() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store.create_page(new_page(None, "Voyage")).unwrap();
        assert_eq!(page.cover, None);
        let cover = json!({"type": "gradient", "value": "aurore", "y": 40});
        let patch: PagePatch = serde_json::from_value(json!({ "cover": cover })).unwrap();
        store.update_page(&page.id, patch).unwrap();
        assert_eq!(store.get_page(&page.id).unwrap().cover, Some(cover));
        // Un patch sans `cover` la conserve, `cover: null` la retire.
        store
            .update_page(&page.id, serde_json::from_value(json!({ "title": "Japon" })).unwrap())
            .unwrap();
        assert!(store.get_page(&page.id).unwrap().cover.is_some());
        store
            .update_page(&page.id, serde_json::from_value(json!({ "cover": null })).unwrap())
            .unwrap();
        assert_eq!(store.get_page(&page.id).unwrap().cover, None);
    }

    #[test]
    fn positions_increase_per_parent() {
        let store = SqliteStore::open_in_memory().unwrap();
        let a = store.create_page(new_page(None, "A")).unwrap();
        let b = store.create_page(new_page(None, "B")).unwrap();
        let child = store.create_page(new_page(Some(a.id.clone()), "A.1")).unwrap();
        assert!(b.position > a.position);
        assert_eq!(child.position, 1.0);
    }

    #[test]
    fn delete_cascades_to_children() {
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = store.create_page(new_page(None, "Parent")).unwrap();
        store.create_page(new_page(Some(parent.id.clone()), "Enfant")).unwrap();
        store.delete_page(&parent.id).unwrap();
        assert!(store.list_pages().unwrap().is_empty());
    }

    #[test]
    fn page_cannot_be_its_own_parent() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store.create_page(new_page(None, "Boucle")).unwrap();
        let patch = PagePatch {
            parent_id: Some(Some(page.id.clone())),
            ..Default::default()
        };
        assert!(matches!(
            store.update_page(&page.id, patch),
            Err(CoreError::InvalidParent)
        ));
    }

    #[test]
    fn page_cannot_move_into_its_descendant() {
        let store = SqliteStore::open_in_memory().unwrap();
        let folder = store.create_page(new_page(None, "Dossier")).unwrap();
        let child = store.create_page(new_page(Some(folder.id.clone()), "Enfant")).unwrap();
        let patch = PagePatch {
            parent_id: Some(Some(child.id.clone())),
            ..Default::default()
        };
        assert!(matches!(
            store.update_page(&folder.id, patch),
            Err(CoreError::InvalidParent)
        ));

        let other = store.create_page(new_page(None, "Autre")).unwrap();
        let patch = PagePatch {
            parent_id: Some(Some(folder.id.clone())),
            ..Default::default()
        };
        assert_eq!(store.update_page(&other.id, patch).unwrap().parent_id, Some(folder.id));
    }

    #[test]
    fn settings_roundtrip() {
        let store = SqliteStore::open_in_memory().unwrap();
        assert_eq!(store.get_setting("theme").unwrap(), None);
        store.set_setting("theme", &json!({"id": "paper"})).unwrap();
        store.set_setting("theme", &json!({"id": "graphite"})).unwrap();
        assert_eq!(store.get_setting("theme").unwrap(), Some(json!({"id": "graphite"})));
    }
}
