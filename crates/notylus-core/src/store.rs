//! Stockage local SQLite (un fichier par espace de travail).
//!
//! Les données restent sur l'appareil : aucun compte, aucun abonnement.
//! La synchronisation entre appareils (`notylus-sync`) garde ici son état :
//! version connue de chaque page et fichiers distants déjà lus.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageKind, PagePatch, PageSummary, SyncRow};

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
    r#"
    CREATE TABLE sync_pages (
        page_id     TEXT PRIMARY KEY,
        vv          TEXT NOT NULL,
        hash        TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted     INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE sync_files (
        path   TEXT PRIMARY KEY,
        stamp  TEXT NOT NULL
    );
"#,
];

/// Nombre de sauvegardes d'avant migration gardées dans `backups/` ; les plus anciennes partent.
pub const BACKUPS_KEPT: usize = 5;

/// Version du schéma que cette version de l'application sait lire et écrire.
pub const SCHEMA_VERSION: i64 = MIGRATIONS.len() as i64;

/// Applique les migrations manquantes. Avant la première, si la base contient déjà des données
/// (`user_version` > 0) et qu'un dossier est donné, une copie complète est faite par
/// `VACUUM INTO` : sans elle, rien n'est migré. Chaque migration et son `user_version` sont
/// dans une même transaction : une coupure laisse la base à la dernière version complète.
///
/// Une migration ne doit donc contenir ni `BEGIN` / `COMMIT`, ni `PRAGMA foreign_keys` (sans
/// effet dans une transaction) : une reconstruction de table s'écrit avec
/// `PRAGMA defer_foreign_keys = ON`.
fn migrate(conn: &mut Connection, migrations: &[&str], backups: Option<&Path>) -> Result<Option<PathBuf>> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let target = migrations.len() as i64;
    if version >= target {
        return Ok(None);
    }
    let backup = match backups {
        Some(dir) if version > 0 => Some(backup_before_migration(conn, dir, version)?),
        _ => None,
    };
    for (index, sql) in (1i64..).zip(migrations).skip(version as usize) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", index)?;
        tx.commit()?;
    }
    Ok(backup)
}

/// Copie cohérente de la base (`VACUUM INTO`, journal WAL compris) dans `dir`, nommée
/// `notylus-<date>-<n°>-v<version>.db` pour que l'ordre alphabétique soit l'ordre chronologique.
/// Garde les `BACKUPS_KEPT` plus récentes.
fn backup_before_migration(conn: &Connection, dir: &Path, version: i64) -> Result<PathBuf> {
    std::fs::create_dir_all(dir).map_err(CoreError::Backup)?;
    let stamp = Utc::now().format("%Y%m%dT%H%M%S");
    // Numéro d'ordre dans la seconde (relance immédiate, tests), sur trois chiffres pour le tri.
    // Le plus grand déjà pris + 1 : un numéro libéré par la rotation n'est jamais repris.
    let prefix = format!("notylus-{stamp}-");
    let last = std::fs::read_dir(dir)
        .map_err(CoreError::Backup)?
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter_map(|name| name.strip_prefix(&prefix)?.get(..3)?.parse::<u32>().ok())
        .max()
        .unwrap_or(0);
    let target = dir.join(format!("{prefix}{:03}-v{version}.db", last + 1));
    let utf8 = target
        .to_str()
        .ok_or_else(|| CoreError::Backup(std::io::Error::other("chemin de sauvegarde non UTF-8")))?;
    conn.execute("VACUUM INTO ?1", [utf8])?;
    prune_backups(dir, BACKUPS_KEPT).map_err(CoreError::Backup)?;
    Ok(target)
}

/// Supprime les sauvegardes d'avant migration au-delà des `keep` plus récentes. Seuls les
/// fichiers `notylus-*.db` du dossier sont concernés.
fn prune_backups(dir: &Path, keep: usize) -> std::io::Result<()> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("notylus-") && n.ends_with(".db"))
        })
        .collect();
    files.sort();
    let excess = files.len().saturating_sub(keep);
    for old in &files[..excess] {
        std::fs::remove_file(old)?;
    }
    Ok(())
}

pub struct SqliteStore {
    conn: Connection,
}

impl SqliteStore {
    /// Ouvre (ou crée) la base. Une base d'une version précédente est sauvegardée dans le
    /// dossier `backups/` voisin avant d'être migrée.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        let backups = path.parent().map(|dir| dir.join("backups"));
        Self::init(Connection::open(path)?, backups.as_deref())
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?, None)
    }

    fn init(mut conn: Connection, backups: Option<&Path>) -> Result<Self> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;")?;
        migrate(&mut conn, MIGRATIONS, backups)?;
        Ok(Self { conn })
    }

    /// Version du schéma de la base ouverte (`PRAGMA user_version`).
    pub fn schema_version(&self) -> Result<i64> {
        Ok(self.conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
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
                page_from_row,
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))
    }

    /// Toutes les pages avec leur contenu, parents d'abord à position égale (export complet :
    /// opération rare, jamais sur un chemin courant).
    pub fn all_pages(&self) -> Result<Vec<Page>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover
             FROM pages ORDER BY position",
        )?;
        let rows = stmt.query_map([], page_from_row)?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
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

    /// Exécute `f` dans une transaction : tout est enregistré, ou rien.
    pub fn transaction<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        let tx = self.conn.unchecked_transaction()?;
        let value = f(self)?;
        tx.commit()?;
        Ok(value)
    }

    /// Écrit une page reçue d'un autre appareil telle quelle (identifiant et dates compris).
    ///
    /// Un parent absent, ou qui ferait de la page sa propre descendante, est remplacé par la racine.
    pub fn import_page(&self, page: &Page) -> Result<()> {
        let parent_id = page
            .parent_id
            .as_deref()
            .filter(|parent| self.ensure_not_descendant(&page.id, parent).is_ok());
        self.conn.execute(
            "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                parent_id = excluded.parent_id, title = excluded.title, icon = excluded.icon,
                kind = excluded.kind, content = excluded.content, position = excluded.position,
                created_at = excluded.created_at, updated_at = excluded.updated_at, cover = excluded.cover",
            params![
                page.id,
                parent_id,
                page.title,
                page.icon,
                page.kind.as_str(),
                page.content.to_string(),
                page.position,
                page.created_at.to_rfc3339(),
                page.updated_at.to_rfc3339(),
                page.cover.as_ref().map(|c| c.to_string()),
            ],
        )?;
        Ok(())
    }

    /// Supprime une page sans ses sous-pages, remontées d'un niveau (suppression reçue d'un
    /// autre appareil : chaque sous-page supprimée là-bas arrive avec sa propre suppression).
    /// Renvoie les sous-pages déplacées.
    pub fn remove_page_keep_children(&self, id: &str) -> Result<Vec<String>> {
        let parent: Option<Option<String>> = self
            .conn
            .query_row("SELECT parent_id FROM pages WHERE id = ?1", [id], |r| r.get(0))
            .optional()?;
        let Some(parent) = parent else {
            return Ok(Vec::new());
        };
        let mut stmt = self.conn.prepare("SELECT id FROM pages WHERE parent_id = ?1")?;
        let children = stmt
            .query_map([id], |r| r.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        self.conn.execute(
            "UPDATE pages SET parent_id = ?2, updated_at = ?3 WHERE parent_id = ?1",
            params![id, parent, Utc::now().to_rfc3339()],
        )?;
        self.conn.execute("DELETE FROM pages WHERE id = ?1", [id])?;
        Ok(children)
    }

    /// État de synchronisation de chaque page connue (supprimées comprises).
    pub fn sync_rows(&self) -> Result<Vec<SyncRow>> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, vv, hash, updated_at, deleted FROM sync_pages")?;
        let rows = stmt.query_map([], |row| {
            Ok(SyncRow {
                page_id: row.get(0)?,
                vv: row.get(1)?,
                hash: row.get(2)?,
                updated_at: row.get(3)?,
                deleted: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn put_sync_row(&self, row: &SyncRow) -> Result<()> {
        self.conn.execute(
            "INSERT INTO sync_pages (page_id, vv, hash, updated_at, deleted) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(page_id) DO UPDATE SET
                vv = excluded.vv, hash = excluded.hash, updated_at = excluded.updated_at, deleted = excluded.deleted",
            params![row.page_id, row.vv, row.hash, row.updated_at, row.deleted],
        )?;
        Ok(())
    }

    /// Empreintes (date, taille) des fichiers distants déjà lus, par chemin relatif.
    pub fn sync_file_stamps(&self) -> Result<std::collections::HashMap<String, String>> {
        let mut stmt = self.conn.prepare("SELECT path, stamp FROM sync_files")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn put_sync_file_stamp(&self, path: &str, stamp: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO sync_files (path, stamp) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp",
            params![path, stamp],
        )?;
        Ok(())
    }

    /// Oublie tout l'état de synchronisation (appareil déconnecté de son dossier).
    pub fn clear_sync_state(&self) -> Result<()> {
        self.conn
            .execute_batch("DELETE FROM sync_pages; DELETE FROM sync_files;")?;
        Ok(())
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

    /// Clés des réglages qui commencent par `prefix` (par exemple `connectors.config.`).
    pub fn setting_keys(&self, prefix: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key FROM settings WHERE substr(key, 1, length(?1)) = ?1 ORDER BY key")?;
        let keys = stmt
            .query_map([prefix], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(keys)
    }

    /// Efface pour de bon les données supprimées ou remplacées : reconstruit le fichier
    /// (`VACUUM`) et vide le journal WAL. À appeler après avoir retiré un secret de la base,
    /// pour qu'il ne reste lisible ni dans les pages libres ni dans le journal.
    pub fn purge_deleted_data(&self) -> Result<()> {
        self.conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE); VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }
}

fn page_from_row(row: &Row<'_>) -> rusqlite::Result<Page> {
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

    /// Schéma de test : deux tables, puis une migration qui échoue à sa seconde instruction.
    const GOOD: &[&str] = &["CREATE TABLE a (x TEXT); INSERT INTO a VALUES ('donnée');"];
    const INTERRUPTED: &[&str] = &[
        "CREATE TABLE a (x TEXT); INSERT INTO a VALUES ('donnée');",
        "CREATE TABLE b (y TEXT); ALTER TABLE a ADD COLUMN z TEXT; INSERT INTO absente VALUES (1);",
    ];

    fn version(conn: &Connection) -> i64 {
        conn.query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap()
    }

    fn tables(conn: &Connection) -> Vec<String> {
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    #[test]
    fn interrupted_migration_leaves_database_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let backups = dir.path().join("backups");
        let mut conn = Connection::open(&path).unwrap();
        conn.execute_batch("PRAGMA journal_mode = WAL;").unwrap();
        migrate(&mut conn, GOOD, Some(&backups)).unwrap();
        assert_eq!(version(&conn), 1);
        // Base neuve : rien à sauvegarder.
        assert!(!backups.exists());

        let error = migrate(&mut conn, INTERRUPTED, Some(&backups)).unwrap_err();
        assert!(matches!(error, CoreError::Database(_)), "{error}");
        // Ni la table `b`, ni la colonne `z` : la migration 2 est annulée en entier.
        assert_eq!(version(&conn), 1);
        assert_eq!(tables(&conn), ["a"]);
        let columns: i64 = conn
            .query_row("SELECT COUNT(*) FROM pragma_table_info('a')", [], |r| r.get(0))
            .unwrap();
        assert_eq!(columns, 1);
        let kept: String = conn.query_row("SELECT x FROM a", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, "donnée");
        drop(conn);

        // La sauvegarde faite avant la tentative est une base complète, à la version 1.
        let saved: Vec<_> = std::fs::read_dir(&backups)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        assert_eq!(saved.len(), 1);
        let name = saved[0].file_name().unwrap().to_str().unwrap();
        assert!(name.starts_with("notylus-") && name.ends_with("-v1.db"), "{name}");
        let copy = Connection::open(&saved[0]).unwrap();
        assert_eq!(version(&copy), 1);
        assert_eq!(tables(&copy), ["a"]);

        // Rouverte avec la même migration fautive : même refus, même état.
        let mut conn = Connection::open(&path).unwrap();
        assert!(migrate(&mut conn, INTERRUPTED, Some(&backups)).is_err());
        assert_eq!((version(&conn), tables(&conn)), (1, vec!["a".to_owned()]));
    }

    #[test]
    fn backups_are_rotated() {
        let dir = tempfile::tempdir().unwrap();
        let backups = dir.path().join("backups");
        std::fs::create_dir_all(&backups).unwrap();
        // Un fichier étranger au dossier n'est jamais supprimé.
        std::fs::write(backups.join("notes.txt"), "à garder").unwrap();
        let conn = Connection::open(dir.path().join("notylus.db")).unwrap();
        conn.execute_batch("CREATE TABLE a (x TEXT); PRAGMA user_version = 1;")
            .unwrap();
        let made: Vec<_> = (0..BACKUPS_KEPT + 2)
            .map(|_| backup_before_migration(&conn, &backups, 1).unwrap())
            .collect();
        let mut left: Vec<_> = std::fs::read_dir(&backups)
            .unwrap()
            .map(|e| e.unwrap().path())
            .collect();
        left.sort();
        assert_eq!(left.len(), BACKUPS_KEPT + 1);
        assert!(left.contains(&backups.join("notes.txt")));
        // Les deux plus anciennes sont parties, la dernière est là.
        assert!(!made[0].exists() && !made[1].exists());
        assert!(made.last().unwrap().exists());
    }

    #[test]
    fn current_database_is_not_backed_up() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        SqliteStore::open(&path).unwrap();
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
        assert!(!dir.path().join("backups").exists());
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
    fn import_keeps_ids_and_falls_back_to_root() {
        let store = SqliteStore::open_in_memory().unwrap();
        let mut page = store.create_page(new_page(None, "Ailleurs")).unwrap();
        store.delete_page(&page.id).unwrap();
        page.parent_id = Some("absente".into());
        page.title = "Reçue".into();
        store.import_page(&page).unwrap();
        let imported = store.get_page(&page.id).unwrap();
        assert_eq!(imported.title, "Reçue");
        assert_eq!(imported.parent_id, None);
        assert_eq!(imported.updated_at, page.updated_at);

        // Une boucle (A sous B reçu alors que B est sous A) est évitée.
        let child = store.create_page(new_page(Some(page.id.clone()), "Enfant")).unwrap();
        page.parent_id = Some(child.id.clone());
        store.import_page(&page).unwrap();
        assert_eq!(store.get_page(&page.id).unwrap().parent_id, None);
    }

    #[test]
    fn remote_delete_keeps_children() {
        let store = SqliteStore::open_in_memory().unwrap();
        let root = store.create_page(new_page(None, "Racine")).unwrap();
        let folder = store.create_page(new_page(Some(root.id.clone()), "Dossier")).unwrap();
        let child = store.create_page(new_page(Some(folder.id.clone()), "Enfant")).unwrap();
        assert_eq!(
            store.remove_page_keep_children(&folder.id).unwrap(),
            vec![child.id.clone()]
        );
        assert_eq!(store.get_page(&child.id).unwrap().parent_id, Some(root.id));
        assert!(store.remove_page_keep_children("inconnue").unwrap().is_empty());
    }

    #[test]
    fn sync_state_roundtrip() {
        let store = SqliteStore::open_in_memory().unwrap();
        let row = SyncRow {
            page_id: "p".into(),
            vv: r#"{"a":1}"#.into(),
            hash: "h".into(),
            updated_at: "t".into(),
            deleted: false,
        };
        store.put_sync_row(&row).unwrap();
        store
            .put_sync_row(&SyncRow {
                deleted: true,
                ..row.clone()
            })
            .unwrap();
        assert_eq!(store.sync_rows().unwrap(), vec![SyncRow { deleted: true, ..row }]);
        store.put_sync_file_stamp("devices/a/p.enc", "1:2").unwrap();
        assert_eq!(store.sync_file_stamps().unwrap().len(), 1);
        store.clear_sync_state().unwrap();
        assert!(store.sync_rows().unwrap().is_empty());
        assert!(store.sync_file_stamps().unwrap().is_empty());
    }

    #[test]
    fn settings_roundtrip() {
        let store = SqliteStore::open_in_memory().unwrap();
        assert_eq!(store.get_setting("theme").unwrap(), None);
        store.set_setting("theme", &json!({"id": "paper"})).unwrap();
        store.set_setting("theme", &json!({"id": "graphite"})).unwrap();
        assert_eq!(store.get_setting("theme").unwrap(), Some(json!({"id": "graphite"})));
    }

    #[test]
    fn setting_keys_by_prefix() {
        let store = SqliteStore::open_in_memory().unwrap();
        for key in [
            "connectors.config.jira",
            "connectors.config.webhook",
            "connectors.enabled",
            "ui.theme",
        ] {
            store.set_setting(key, &json!(1)).unwrap();
        }
        assert_eq!(
            store.setting_keys("connectors.config.").unwrap(),
            ["connectors.config.jira", "connectors.config.webhook"]
        );
        // `_` et `%` ne sont pas des jokers.
        assert!(store.setting_keys("connectors_").unwrap().is_empty());
    }

    #[test]
    fn purged_values_leave_no_trace_in_the_files() {
        let dir = std::env::temp_dir().join(format!("notylus-purge-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("notylus.db");
        let store = SqliteStore::open(&path).unwrap();
        store
            .set_setting("ai.provider", &json!({ "apiKey": "sk-ant-TRACE-1234" }))
            .unwrap();
        store
            .set_setting("ai.provider", &json!({ "provider": "anthropic" }))
            .unwrap();
        store.purge_deleted_data().unwrap();
        for entry in std::fs::read_dir(&dir).unwrap() {
            let bytes = std::fs::read(entry.unwrap().path()).unwrap();
            assert!(!bytes.windows(14).any(|w| w == b"sk-ant-TRACE-1"));
        }
        drop(store);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
