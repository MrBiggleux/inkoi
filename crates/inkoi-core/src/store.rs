//! Stockage local SQLite (un fichier par espace de travail).
//!
//! Les données restent sur l'appareil : aucun compte, aucun abonnement.
//! La synchronisation entre appareils (`inkoi-sync`) garde ici son état :
//! version connue de chaque page et fichiers distants déjà lus.

use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageKind, PagePatch, PageSummary, SyncRow};

/// Migrations appliquées dans l'ordre ; l'index + 1 est stocké dans
/// `PRAGMA user_version`. Ne jamais modifier une migration déjà publiée.
pub(crate) const MIGRATIONS: &[&str] = &[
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
    // Contenus illisibles mis de côté tels quels (issue 80) : jamais remplacés, jamais effacés
    // par l'application.
    r#"
    CREATE TABLE pages_quarantine (
        id              INTEGER PRIMARY KEY,
        page_id         TEXT NOT NULL,
        content         TEXT NOT NULL,
        error           TEXT NOT NULL,
        quarantined_at  TEXT NOT NULL,
        UNIQUE (page_id, content)
    );
"#,
    // Métadonnées de page et corbeille (issue 81, ADR 0003).
    r#"
    CREATE TABLE page_meta (
        page_id     TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
        pinned      INTEGER NOT NULL DEFAULT 0,
        tags        TEXT NOT NULL DEFAULT '[]',
        appearance  TEXT
    );
    CREATE INDEX page_meta_pinned ON page_meta(pinned) WHERE pinned = 1;
    CREATE TABLE trash (
        page_id     TEXT PRIMARY KEY,
        parent_id   TEXT,
        title       TEXT NOT NULL,
        icon        TEXT,
        kind        TEXT NOT NULL,
        pages       INTEGER NOT NULL,
        deleted_at  TEXT NOT NULL,
        payload     TEXT NOT NULL
    );
    CREATE INDEX trash_deleted ON trash(deleted_at);
"#,
    // Schéma du contenu de chaque page (issue 94, ADR 0003 §1) : 1 pour tout ce qui existe.
    r#"
    ALTER TABLE pages ADD COLUMN content_schema INTEGER NOT NULL DEFAULT 1;
"#,
    // Relations indexées (issue 96) : table `links` et rattrapage des documents existants.
    crate::links::MIGRATION,
    // Lignes des bases dans une table dédiée (issue 97).
    crate::db_rows::MIGRATION,
    // Tâches matérialisées et rappels envoyés (issue 98).
    crate::tasks::MIGRATION,
    // Recherche plein texte (issue 5) : index FTS5 par bloc.
    crate::search::MIGRATION,
    // État Yjs des documents (issue 101, ADR 0005).
    crate::ydoc::MIGRATION,
    // Contenu riche des lignes des bases (issue 163).
    crate::db_rows::MIGRATION_CONTENT,
    // Carnets de plusieurs pages (issue 2) : une ligne par page, carnets rangés à l'ouverture.
    crate::notebook_pages::MIGRATION,
    // Description des pages (issue 287).
    crate::meta::MIGRATION_DESCRIPTION,
    // Journal verrouillable (issue 111, ADR 0012) : enveloppes de la clé.
    crate::journal::MIGRATION,
    // Date de mise à jour des enveloppes du journal (issue 111, synchronisation).
    crate::journal::MIGRATION_UPDATED,
    // Mots écrits par jour (L1.8, ADR 0016 §5), non synchronisés.
    crate::writing::MIGRATION,
    // Espaces (E1.3, ADR 0017) : table `spaces`, `pages.space_id` (« Personnel » pour tout).
    crate::spaces::MIGRATION,
    // Détails des tâches (cases à cocher) : priorité, indicateur, répétition, rappel à un moment.
    crate::tasks::MIGRATION_DETAILS,
    // Connecteurs hors ligne (C3.2) : réponses gardées et modifications en attente, locales.
    crate::offline::MIGRATION,
    // Historique des versions des pages (V1.1, ADR 0018) : versions et morceaux dédupliqués.
    crate::versions::MIGRATION,
    // Suivi des pages importées (réimport) : empreinte de ce que l'import a écrit.
    crate::import::reimport::MIGRATION,
    // Liens à la précision de la ligne (R1.3, ADR 0021 §5) : table `row_links`, rien d'autre.
    crate::links::MIGRATION_ROWS,
    // Index des identifiants des lignes (relecture de la PR 508) : une ligne sans parcourir sa base.
    crate::db_rows::MIGRATION_ROW_IDS,
    // Réparation unique de ce que le rattrapage de la n° 23 laissait (relecture de la PR 508).
    crate::links::MIGRATION_ROWS_REPAIR,
    // Tâches du contenu des lignes (R1.4, ADR 0021 §5) : la ligne qui porte chaque tâche.
    crate::tasks::MIGRATION_ROWS,
    // Titres des lignes et leur index plein texte, pour « [[ » (relecture de la PR 510).
    crate::search::MIGRATION_ROW_TITLES,
    // Nettoyage des pièces jointes (M2.3, ADR 0020) : mises de côté, retraits, retraits reçus.
    crate::citations::cleanup::MIGRATION,
    // Recherche sans caractères spéciaux (issue 520) : index plein texte repliés (« œ » → « oe »).
    crate::search::MIGRATION_FOLD,
    // Clients Yjs de cet appareil (#592) : pour reporter ses frappes dans un bloc déplacé ailleurs.
    crate::ydoc::MIGRATION_CLIENTS,
    // Pages touchées par #635 (#638) : repérées une fois, réparées au passage de synchronisation.
    crate::ygaps::MIGRATION,
    // Tableaux blancs (ADR 0023) : régions et index des objets.
    crate::whiteboard::MIGRATION,
    // Pages citées par les tableaux blancs (issue 703) : un rattrapage, aucune table ne change.
    crate::links::MIGRATION_BOARDS,
];

/// Requêtes préparées gardées par la connexion d'écriture (voir `init`).
const STATEMENT_CACHE: usize = 128;

/// Rattrapages des index dérivés (`init`) : nom montré dans Réglages › Données, et drapeau que
/// pose leur migration et que retire le rattrapage réussi.
const CATCH_UPS: [(&str, &str); 7] = [
    ("rowLinks", crate::links::ROW_LINKS_KEY),
    ("rowLinksRepair", crate::links::ROW_LINKS_REPAIR_KEY),
    ("tasks", crate::tasks::REINDEX_KEY),
    ("rowTasks", crate::tasks::ROW_TASKS_KEY),
    ("search", crate::search::REINDEX_KEY),
    ("rowTitles", crate::search::ROW_TITLES_KEY),
    ("boardLinks", crate::links::BOARD_LINKS_KEY),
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
pub(crate) fn migrate(conn: &mut Connection, migrations: &[&str], backups: Option<&Path>) -> Result<Option<PathBuf>> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let target = migrations.len() as i64;
    if version >= target {
        return Ok(None);
    }
    // Fonction SQL dont se sert la migration du repli de l'index (issue 520) ; rien d'autre ne
    // l'appelle, et une base migrée s'écrit sans elle.
    crate::fold::register(conn)?;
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
    backup_into(conn, dir, &format!("v{version}"))
}

/// Copie cohérente de la base dans `dir`, nommée `notylus-<date>-<n°>-<étiquette>.db`, avec la même
/// rotation que les sauvegardes d'avant migration.
fn backup_into(conn: &Connection, dir: &Path, tag: &str) -> Result<PathBuf> {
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
    let target = dir.join(format!("{prefix}{:03}-{tag}.db", last + 1));
    let utf8 = target
        .to_str()
        .ok_or_else(|| CoreError::Backup(std::io::Error::other("chemin de sauvegarde non UTF-8")))?;
    if let Err(error) = conn.execute("VACUUM INTO ?1", [utf8]) {
        // Copie interrompue (disque plein) : un fichier incomplet ne doit ni passer pour une
        // sauvegarde, ni compter dans la rotation à la place d'une vraie.
        let _ = std::fs::remove_file(&target);
        return Err(error.into());
    }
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
    pub(crate) conn: Connection,
    /// Connexion de lecture du pool (`Database`, #95) : n'écrit rien, pas même la quarantaine,
    /// que l'écrivain refait en relisant la page.
    read_only: bool,
    /// Clés ouvertes du journal (#111), partagées par toutes les connexions de la base.
    pub(crate) journal: std::sync::Arc<crate::journal::JournalVault>,
    /// Versions automatiques (V1.2, ADR 0018 §2) : activées par l'application sur l'écrivain,
    /// coupées ailleurs (tests, outils, imports en lot).
    pub(crate) auto_versions: std::sync::atomic::AtomicBool,
    /// Dossier des sauvegardes de la base (`backups/` à côté d'elle) : une réparation que personne
    /// n'a demandée en fait une avant d'écrire (#638). Absent : base en mémoire, lecteur du pool.
    pub(crate) backups: Option<PathBuf>,
}

/// Page écrite, ancien contenu s'il a changé, pages touchées d'un carnet (#109).
type PageWritten = (
    Page,
    Option<serde_json::Value>,
    Option<std::collections::HashSet<String>>,
);

impl SqliteStore {
    /// Ouvre (ou crée) la base. Une base d'une version précédente est sauvegardée dans le
    /// dossier `backups/` voisin avant d'être migrée.
    pub fn open(path: impl AsRef<Path>) -> Result<Self> {
        let path = path.as_ref();
        let backups = path.parent().map(|dir| dir.join("backups"));
        Self::init(Connection::open(path)?, MIGRATIONS, backups.as_deref())
    }

    /// Rattrapages d'index dérivés encore à faire (leur drapeau est resté : un échec à l'ouverture,
    /// retenté au lancement suivant), par nom, pour Réglages › Données. Vide d'ordinaire.
    pub fn pending_catch_ups(&self) -> Result<Vec<String>> {
        let mut pending = Vec::new();
        for (name, key) in CATCH_UPS {
            if self.get_setting(key)?.is_some() {
                pending.push(name.to_owned());
            }
        }
        Ok(pending)
    }

    /// Base ouverte par un cœur qui ne connaît que les `migrations` données, rattrapages compris :
    /// une vraie base laissée à un schéma d'avant (tests).
    #[cfg(test)]
    pub(crate) fn open_with_migrations(path: impl AsRef<Path>, migrations: &[&str]) -> Result<Self> {
        Self::init(Connection::open(path)?, migrations, None)
    }

    /// Connexion de lecture seule sur une base déjà ouverte (et migrée) par un écrivain. En WAL,
    /// elle lit pendant qu'une écriture est en cours, sans l'attendre.
    pub fn open_reader(path: impl AsRef<Path>) -> Result<Self> {
        use rusqlite::OpenFlags;
        let conn = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_URI,
        )?;
        conn.execute_batch("PRAGMA query_only = ON; PRAGMA busy_timeout = 5000;")?;
        Ok(Self {
            conn,
            read_only: true,
            journal: crate::journal::JournalVault::new(),
            auto_versions: Default::default(),
            backups: None,
        })
    }

    /// Partage les clés ouvertes du journal d'une autre connexion de la même base (pool).
    pub fn share_journal(&mut self, other: &SqliteStore) {
        self.journal = other.journal.clone();
    }

    /// Connexion de lecture seule.
    pub fn is_reader(&self) -> bool {
        self.read_only
    }

    pub fn open_in_memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?, MIGRATIONS, None)
    }

    fn init(mut conn: Connection, migrations: &[&str], backups: Option<&Path>) -> Result<Self> {
        conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;")?;
        // Requêtes gardées prêtes (`prepare_cached`) : 16 par défaut, moins que n'en demande un
        // enregistrement. Celles qui indexent du texte coûtent cher à préparer (issue 520,
        // `fold_sql!`) : elles ne doivent pas sortir du cache entre deux écritures.
        conn.set_prepared_statement_cache_capacity(STATEMENT_CACHE);
        // Sauvegardée ici même avant une migration : cette copie vaut pour toute l'ouverture.
        let saved = migrate(&mut conn, migrations, backups)?.is_some();
        let store = Self {
            conn,
            read_only: false,
            journal: crate::journal::JournalVault::new(),
            auto_versions: Default::default(),
            backups: backups.map(Path::to_path_buf),
        };
        // Journal verrouillable (#111) : une page supprimée ou réécrite est effacée du fichier.
        if store.journal_enabled()? {
            store.conn.execute_batch("PRAGMA secure_delete = ON;")?;
        }
        // Notes des lignes devenues un contenu riche (#163), avant les index qui le lisent.
        store.convert_row_notes_if_needed()?;
        // Bases gardées entières par une version d'avant (schéma qu'elle ne connaissait pas) :
        // leurs lignes sont rangées, après une sauvegarde. Une erreur à cette étape (sauvegarde
        // impossible, base que le rangement refuse) ne ferme pas la base à son utilisateur : les
        // lignes restent dans le JSON de la page, lues comme avant, et l'essai reprend au
        // lancement suivant.
        let settled = store.settle_inline_rows(crate::db_rows::RowsBackup::before_settling(backups, saved));
        // Carnets à reprendre, trouvés en un seul parcours de `pages`.
        let notebooks = store.notebooks_to_settle()?;
        // Carnets d'une page (schéma 1) devenus des carnets de plusieurs pages (#2).
        store.upgrade_notebooks_found(&notebooks.v1)?;
        // Carnets gardés entiers par une version d'avant (schéma 3, ADR 0022 §4) : leurs pages
        // sont rangées, après une sauvegarde, avec la même prudence que les lignes d'une base.
        // Une copie faite plus haut à cette ouverture (migration, rangement des lignes) est déjà
        // celle d'avant ce rangement.
        let saved = saved || matches!(settled, Ok(Some(_)));
        let backup = crate::db_rows::RowsBackup::before_settling(backups, saved);
        let settled = store.settle_inline_notebooks(&notebooks.inline, backup);
        // Tableaux blancs gardés entiers par une version qui ne connaissait pas ce type
        // (ADR 0023 §4) : leurs objets sont rangés par régions, avec la même prudence.
        let saved = saved || matches!(settled, Ok(Some(_)));
        let backup = crate::db_rows::RowsBackup::before_settling(backups, saved);
        let _ = store.settle_inline_whiteboards(&notebooks.whiteboards, backup);
        // Index dérivés à recalculer après une migration : liens par ligne des bases existantes
        // (ADR 0021 §5), après le rangement de leurs lignes, puis les documents qui citent une
        // ligne et les relations effacées par le passé ; tâches (#98), puis celles du contenu des
        // lignes ; texte cherché ; titres des lignes. Chacun dans sa transaction : un échec ne
        // ferme pas la base à son utilisateur (ce ne sont que des index), son drapeau reste, et
        // l'essai reprend au lancement suivant.
        // Index dérivés, rattrapés une fois après leur migration. Un échec n'empêche pas d'ouvrir
        // la base : il est tracé, le drapeau reste et le rattrapage repart au lancement suivant ;
        // Réglages › Données le montre (`pending_catch_ups`).
        let catch_ups = [
            ("rowLinks", store.reindex_row_links_if_needed()),
            ("rowLinksRepair", store.repair_row_links_if_needed()),
            ("tasks", store.reindex_tasks_if_needed()),
            ("rowTasks", store.reindex_row_tasks_if_needed()),
            ("search", store.reindex_search_if_needed()),
            ("rowTitles", store.reindex_row_titles_if_needed()),
            ("boardLinks", store.reindex_board_links_if_needed()),
        ];
        for (name, result) in catch_ups {
            if let Err(error) = result {
                eprintln!("rattrapage de l'index « {name} » en échec, retenté au prochain lancement : {error}");
            }
        }
        Ok(store)
    }

    /// Version du schéma de la base ouverte (`PRAGMA user_version`).
    pub fn schema_version(&self) -> Result<i64> {
        Ok(self.conn.query_row("PRAGMA user_version", [], |r| r.get(0))?)
    }

    pub fn list_pages(&self) -> Result<Vec<PageSummary>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, parent_id, title, icon, kind, position, updated_at, space_id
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
                space_id: row.get(7)?,
            })
        })?;
        let mut pages: Vec<PageSummary> = rows.collect::<std::result::Result<_, _>>()?;
        // Entrées du journal ouvertes (#111) : leur titre vient de la mémoire, jamais de la base.
        for page in &mut pages {
            self.journal_apply_head(page);
        }
        Ok(pages)
    }

    /// Résumé d'une page (barre latérale), sans lire son contenu.
    pub fn page_summary(&self, id: &str) -> Result<PageSummary> {
        self.conn
            .query_row(
                "SELECT id, parent_id, title, icon, kind, position, updated_at, space_id FROM pages WHERE id = ?1",
                [id],
                |row| {
                    Ok(PageSummary {
                        id: row.get(0)?,
                        parent_id: row.get(1)?,
                        title: row.get(2)?,
                        icon: row.get(3)?,
                        kind: PageKind::parse(&row.get::<_, String>(4)?),
                        position: row.get(5)?,
                        updated_at: parse_date(row, 6)?,
                        space_id: row.get(7)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))
            .map(|mut summary| {
                self.journal_apply_head(&mut summary);
                summary
            })
    }

    /// Type et schéma du contenu d'une page, sans lire le contenu.
    pub(crate) fn kind_and_schema(&self, id: &str) -> Result<(PageKind, u16)> {
        self.conn
            .query_row("SELECT kind, content_schema FROM pages WHERE id = ?1", [id], |row| {
                Ok((PageKind::parse(&row.get::<_, String>(0)?), row.get(1)?))
            })
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))
    }

    /// La page `id` est-elle un tableau blanc présent ici ? Sans lire son contenu.
    pub(crate) fn is_whiteboard(&self, id: &str) -> Result<bool> {
        match self.kind_and_schema(id) {
            Ok((kind, _)) => Ok(kind == PageKind::Whiteboard),
            Err(CoreError::PageNotFound(_)) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Repose le schéma d'une page d'après le contenu qu'elle a en base (ADR 0020 §7), pour une
    /// écriture qui ne passe ni par `update_page` ni par `import_page` : le retour de la
    /// corbeille. Une entrée scellée du journal garde le sien, scellé avec son contenu.
    pub(crate) fn settle_schema(&self, id: &str) -> Result<()> {
        let (kind, schema) = self.kind_and_schema(id)?;
        if !content::can_rise(&kind, schema) {
            return Ok(());
        }
        let stored = self.load(id)?;
        if stored.content_error.is_some() || crate::journal::is_sealed(&stored.page.content) {
            return Ok(());
        }
        let mut page = stored.page;
        self.assemble_rows(&mut page)?;
        self.assemble_notebook(&mut page)?;
        let after = content::schema_after(&kind, schema, content::schema_sources(&kind, &page.content));
        if after != schema {
            self.write_schema(id, after)?;
        }
        Ok(())
    }

    /// Fait monter le schéma d'une page lue si son contenu le demande, sans la relire : pour ce
    /// qui publie un contenu déjà en base sans le réécrire (amorce de l'état Yjs).
    pub(crate) fn raise_schema(&self, page: &Page) -> Result<()> {
        let after = content::schema_after(
            &page.kind,
            page.schema,
            content::schema_sources(&page.kind, &page.content),
        );
        if after != page.schema {
            self.write_schema(&page.id, after)?;
        }
        Ok(())
    }

    /// Écrit le schéma d'une page que son contenu vient de faire monter.
    fn write_schema(&self, id: &str, schema: u16) -> Result<()> {
        self.conn.execute(
            "UPDATE pages SET content_schema = ?2 WHERE id = ?1",
            params![id, schema],
        )?;
        Ok(())
    }

    /// Change les champs d'une page sans toucher à son contenu (titre, icône, couverture, parent,
    /// position) : ni lecture ni réassemblage du contenu (une base de 20 000 lignes, un carnet
    /// de 200 pages restent où ils sont). Un `patch.content` est refusé (`update_page`).
    pub fn update_page_fields(&self, id: &str, patch: PagePatch) -> Result<PageSummary> {
        if patch.content.is_some() {
            return Err(CoreError::InvalidContent {
                page: id.to_owned(),
                reason: "le contenu s'écrit par update_page".into(),
            });
        }
        // Entrée scellée du journal (#111) : son titre ne s'écrit jamais en clair.
        if self.journal_is_sealed_id(id)? {
            return self.transaction(|s| {
                let moved = patch.parent_id.is_some();
                s.update_page_inner(id, patch, Written::Asked)?;
                if moved {
                    s.settle_space(id)?;
                }
                s.page_summary(id)
            });
        }
        self.transaction(|s| {
            let mut page = s.page_summary(id)?;
            let moved = patch.parent_id.is_some();
            if let Some(title) = patch.title {
                page.title = title;
            }
            if let Some(icon) = patch.icon {
                page.icon = icon;
            }
            if let Some(parent_id) = patch.parent_id {
                if let Some(parent) = &parent_id {
                    s.ensure_not_descendant(id, parent)?;
                }
                page.parent_id = parent_id;
            }
            if let Some(position) = patch.position {
                page.position = position;
            }
            page.updated_at = Utc::now();
            s.conn
                .prepare_cached(
                    "UPDATE pages SET parent_id = ?2, title = ?3, icon = ?4, position = ?5, updated_at = ?6
                 WHERE id = ?1",
                )?
                .execute(params![
                    page.id,
                    page.parent_id,
                    page.title,
                    page.icon,
                    page.position,
                    page.updated_at.to_rfc3339()
                ])?;
            if let Some(cover) = patch.cover {
                s.conn.execute(
                    "UPDATE pages SET cover = ?2 WHERE id = ?1",
                    params![page.id, cover.map(|c| c.to_string())],
                )?;
            }
            if moved {
                // Espace (E1.3) : la page et sa branche prennent celui de leur nouveau parent.
                s.settle_space(id)?;
                page.space_id = s.page_space(id)?;
            }
            Ok(page)
        })
    }

    /// Une page et son contenu. Un contenu illisible n'est jamais remplacé : il est copié dans
    /// `pages_quarantine` et la lecture échoue (`CorruptContent`), pour qu'aucun éditeur ne
    /// l'ouvre ni ne l'écrase.
    pub fn get_page(&self, id: &str) -> Result<Page> {
        let stored = self.load(id)?;
        self.readable(stored)
    }

    /// Une page telle qu'elle est stockée : une entrée du journal reste scellée (#111). Pour la
    /// synchronisation et les copies brutes, jamais pour l'affichage.
    pub fn get_page_stored(&self, id: &str) -> Result<Page> {
        let stored = self.load(id)?;
        self.readable_sealed(stored)
    }

    /// Toutes les pages lisibles avec leur contenu, parents d'abord à position égale (export
    /// complet : opération rare, jamais sur un chemin courant). Les pages au contenu illisible
    /// sont mises en quarantaine et laissées de côté (`quarantined` les donne).
    pub fn all_pages(&self) -> Result<Vec<Page>> {
        let mut stmt = self
            .conn
            .prepare(&format!("SELECT {PAGE_COLUMNS} FROM pages ORDER BY position"))?;
        let rows = stmt.query_map([], stored_from_row)?;
        let mut pages = Vec::new();
        for stored in rows {
            // Entrées du journal (#111) : telles qu'elles sont stockées, scellées (archive complète
            // même verrouillée, jamais le texte en clair).
            match self.readable_sealed(stored?) {
                Ok(page) => pages.push(page),
                // Un lecteur ne peut pas mettre en quarantaine : l'écrivain refera la lecture.
                Err(CoreError::CorruptContent(_)) if !self.read_only => {}
                Err(e) => return Err(e),
            }
        }
        Ok(pages)
    }

    /// Ligne brute d'une page, contenu illisible compris.
    pub(crate) fn load_stored(&self, id: &str) -> Result<StoredPage> {
        self.load(id)
    }

    /// Ligne brute d'une page, contenu illisible compris.
    fn load(&self, id: &str) -> Result<StoredPage> {
        self.conn
            .query_row(
                &format!("SELECT {PAGE_COLUMNS} FROM pages WHERE id = ?1"),
                [id],
                stored_from_row,
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(id.to_owned()))
    }

    fn readable(&self, stored: StoredPage) -> Result<Page> {
        let mut page = self.readable_without_assembly(stored)?;
        self.assemble_rows(&mut page)?;
        self.assemble_notebook(&mut page)?;
        self.assemble_whiteboard(&mut page)?;
        Ok(page)
    }

    /// Comme [`readable`], une entrée du journal restant scellée.
    fn readable_sealed(&self, stored: StoredPage) -> Result<Page> {
        let mut page = self.checked(stored)?;
        self.assemble_rows(&mut page)?;
        self.assemble_notebook(&mut page)?;
        self.assemble_whiteboard(&mut page)?;
        Ok(page)
    }

    /// Page lisible, sans ses lignes de base ni ses pages de carnet (page légère, #2). Une
    /// entrée du journal est ouverte (`JournalLocked` s'il est verrouillé, #111).
    pub(crate) fn readable_without_assembly(&self, stored: StoredPage) -> Result<Page> {
        let mut page = self.checked(stored)?;
        if crate::journal::is_sealed(&page.content) {
            self.journal_unseal_into(&mut page)?;
        }
        Ok(page)
    }

    /// Contenu lisible, ou mis en quarantaine.
    fn checked(&self, stored: StoredPage) -> Result<Page> {
        match stored.content_error {
            None => Ok(stored.page),
            Some(error) => {
                self.quarantine(&stored.page.id, &stored.content_raw, &error)?;
                Err(CoreError::CorruptContent(stored.page.id))
            }
        }
    }

    /// Met un contenu illisible de côté, une seule fois par contenu distinct.
    fn quarantine(&self, page_id: &str, content: &str, error: &str) -> Result<()> {
        if self.read_only {
            return Ok(());
        }
        self.conn.execute(
            "INSERT OR IGNORE INTO pages_quarantine (page_id, content, error, quarantined_at)
             VALUES (?1, ?2, ?3, ?4)",
            params![page_id, content, error, Utc::now().to_rfc3339()],
        )?;
        Ok(())
    }

    /// Contenus mis en quarantaine, du plus ancien au plus récent (export, diagnostic).
    pub fn quarantined(&self) -> Result<Vec<QuarantinedContent>> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, content, error, quarantined_at FROM pages_quarantine ORDER BY id")?;
        let rows = stmt.query_map([], |r| {
            Ok(QuarantinedContent {
                page_id: r.get(0)?,
                content: r.get(1)?,
                error: r.get(2)?,
                quarantined_at: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Abîme le contenu d'une page, comme une écriture interrompue hors de l'application (tests).
    #[cfg(test)]
    pub(crate) fn corrupt_content_for_tests(&self, id: &str) {
        self.conn
            .execute("UPDATE pages SET content = '{\"type\": \"doc\"' WHERE id = ?1", [id])
            .unwrap();
    }

    /// La page existe, même si son contenu est illisible.
    pub fn page_exists(&self, id: &str) -> Result<bool> {
        Ok(self
            .conn
            .query_row("SELECT 1 FROM pages WHERE id = ?1", [id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    pub fn create_page(&self, new: NewPage) -> Result<Page> {
        self.create_page_in_space(new, None)
    }

    /// Crée une page ; à la racine, dans l'espace `space_id` (l'espace par défaut sans lui). Une
    /// sous-page prend toujours l'espace de son parent (E1.3, ADR 0017).
    pub fn create_page_in_space(&self, new: NewPage, space_id: Option<&str>) -> Result<Page> {
        // Une version ne crée que ce qu'elle sait éditer ; une page neuve part du schéma de son
        // type, que son contenu fera monter (`content::schema_after`).
        let Some(schema) = content::empty_schema(&new.kind) else {
            return Err(CoreError::UnknownKind(new.kind.as_str().to_owned()));
        };
        if let Some(parent) = &new.parent_id {
            if !self.page_exists(parent)? {
                return Err(CoreError::PageNotFound(parent.clone()));
            }
        }
        let space = match (&new.parent_id, space_id) {
            (Some(parent), _) => self.page_space(parent)?,
            (None, Some(space)) if self.space_exists(space)? => space.to_owned(),
            (None, Some(space)) => return Err(CoreError::SpaceNotFound(space.to_owned())),
            (None, None) => self.default_space()?,
        };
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
            schema,
            position,
            created_at: now,
            updated_at: now,
        };
        let insert = |s: &Self| -> Result<()> {
            s.conn
                .prepare_cached(
                    "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at,
                                    content_schema, space_id)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                )?
                .execute(params![
                    page.id,
                    page.parent_id,
                    page.title,
                    page.icon,
                    page.kind.as_str(),
                    page.content.to_string(),
                    page.position,
                    page.created_at.to_rfc3339(),
                    page.updated_at.to_rfc3339(),
                    page.schema,
                    space,
                ])?;
            Ok(())
        };
        if page.kind == PageKind::Whiteboard {
            // Tableau blanc : tenu en Yjs dès sa création (ADR 0023 §4, amendement du 9 décembre
            // 2026). Dans la transaction de la page : un tableau créé ici n'existe jamais sans
            // l'état de son enveloppe, et un tableau sans cet état n'a pas été créé ici.
            self.transaction(|s| {
                insert(s)?;
                s.hold_new_whiteboard(&page.id)
            })?;
        } else {
            insert(self)?;
        }
        Ok(page)
    }

    /// Seuls les champs présents changent. Sur une page au contenu illisible, le contenu brut
    /// reste tel quel tant que `patch.content` est absent (renommer, déplacer) ; un nouveau
    /// contenu le remplace, l'original restant en quarantaine. La couverture suit la même règle.
    ///
    /// Le contenu d'un type ou d'un schéma inconnu de cette version n'est jamais réécrit
    /// (`ReadOnlyContent`) ; un nouveau contenu doit avoir la forme de son type (`InvalidContent`).
    pub fn update_page(&self, id: &str, patch: PagePatch) -> Result<Page> {
        // Contenu et liens (`links`, #96) : tout est écrit, ou rien.
        self.transaction(|s| {
            // Version automatique d'avant l'écriture (V1.2) : contenu, titre ou icône changent.
            if patch.content.is_some() || patch.title.is_some() || patch.icon.is_some() {
                s.auto_version(id)?;
            }
            let (page, previous, touched) = s.update_page_inner(id, patch, Written::Asked)?;
            // Document tenu en Yjs (#101) : son état suit un contenu écrit hors de l'éditeur
            // (agenda, modèles, IA…), sinon l'éditeur rechargerait l'ancien. Carnet (#109) :
            // seules ses pages touchées sont relues.
            if let Some(previous) = previous {
                s.reconcile_doc(&page, Some(&previous), touched.as_ref(), true)?;
            }
            Ok(page)
        })
    }

    /// [`update_page`] sans toucher à l'état Yjs : le contenu en vient (éditeur, journal).
    pub(crate) fn update_page_from_doc(&self, id: &str, patch: PagePatch) -> Result<Page> {
        self.transaction(|s| {
            s.update_page_inner(id, patch, Written::FromState)
                .map(|(page, ..)| page)
        })
    }

    /// Renvoie aussi l'ancien contenu quand le contenu change, et les pages touchées d'un carnet.
    fn update_page_inner(&self, id: &str, patch: PagePatch, origin: Written) -> Result<PageWritten> {
        let stored = self.load(id)?;
        if crate::journal::is_sealed_raw(&stored.content_raw) {
            return self.update_sealed_page(stored, patch);
        }
        if let Some(content) = &patch.content {
            let page = &stored.page;
            if !content::is_writable(&page.kind, page.schema) {
                return Err(CoreError::ReadOnlyContent(id.to_owned()));
            }
            // Page reçue d'un autre appareil avant son journal Yjs (#646) : elle se lit, et ne
            // s'écrit qu'une fois le journal arrivé. Écrite maintenant, l'écriture serait
            // remplacée à son arrivée, ou alignerait l'état sur un contenu qui ne l'a pas absorbé.
            // Une écriture tirée de l'état (`Written::FromState`) est refusée de même : aucun
            // chemin n'en fait sur une page qui attend (la réception lève l'attente d'abord ;
            // corbeille, « Alléger », déplacement d'image et éditeur la gardent), et l'état
            // attendu est vide : le contenu qu'on en tirerait effacerait la page.
            if self.doc_awaiting(id)? == Some(true) {
                return Err(CoreError::AwaitingJournal(id.to_owned()));
            }
            let invalid = |e: content::ContentShapeError| CoreError::InvalidContent {
                page: id.to_owned(),
                reason: e.0,
            };
            content::validate_shape(&page.kind, content).map_err(invalid)?;
            // Carnet resté entier dans son JSON : rangé avant d'écrire, pour qu'une page envoyée
            // sans ses tracés garde bien les siens. Et avant de valider les tailles : celle
            // qu'une page porte déjà se lit dans la table. Un refus, plus bas, annule ce
            // rangement avec le reste de la transaction.
            self.settle_inline_notebook(&stored.page)?;
            // Tableau blanc resté entier dans son JSON : rangé avant d'écrire, pour qu'une page
            // légère (enveloppe seule) ne laisse pas ses objets sans région.
            self.settle_inline_whiteboard(&stored.page)?;
            if origin == Written::Asked && page.kind == PageKind::Whiteboard {
                // Tableau dont une région attend son journal (l'enveloppe, plus haut) : rien ne s'y
                // écrit, l'état reçu remplacerait ce qui vient d'être écrit (#646). De même pour
                // un tableau sans état d'enveloppe, qui n'a pas été créé ici (#653).
                if self.whiteboard_awaiting(id)? {
                    return Err(CoreError::AwaitingJournal(id.to_owned()));
                }
                crate::whiteboard::validate_light(content).map_err(invalid)?;
                crate::whiteboard::check_light_bounds(id, &stored.page.content, content)?;
            }
            // Taille propre des pages d'un carnet (ADR 0022 §1) : refusée ici si elle est mal
            // formée ou hors bornes, pour ce qu'on demande d'écrire. Un contenu tiré de l'état
            // Yjs (fusion reçue d'un autre appareil) n'est jamais refusé : le refuser arrêterait
            // chaque passage de synchronisation sur ce carnet, sans rien protéger.
            if origin == Written::Asked && page.kind == PageKind::Notebook {
                content::validate_page_sizes(
                    content,
                    |page_id, size| matches!(self.stored_page_size(id, page_id), Ok(Some(stored)) if stored == *size),
                )
                .map_err(invalid)?;
            }
        }
        if let Some(error) = &stored.content_error {
            self.quarantine(id, &stored.content_raw, error)?;
        }
        // Schéma du contenu écrit (ADR 0020 §7) : décidé ici, jamais par l'appelant. Une base
        // lit ses lignes une seule fois, en les rangeant (`store_rows`, plus bas).
        let schema = match &patch.content {
            Some(content) if stored.page.kind != PageKind::Database => content::schema_after(
                &stored.page.kind,
                stored.page.schema,
                content::schema_sources(&stored.page.kind, content),
            ),
            _ => stored.page.schema,
        };
        // Bases (#97) : les lignes vont dans `db_rows`, le contenu garde le reste.
        let content_sql = match &patch.content {
            Some(content) => crate::db_rows::content_to_store(&stored.page.kind, schema, content),
            None => stored.content_raw,
        };
        let cover_sql = match &patch.cover {
            Some(cover) => cover.as_ref().map(|c| c.to_string()),
            None => stored.cover_raw,
        };
        let mut page = stored.page;
        page.schema = schema;
        let moved = patch.parent_id.is_some();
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
        let content_changed = patch.content.is_some();
        // Propriétés d'une base avant l'écriture : si elles ne changent pas, le texte cherché des
        // lignes inchangées non plus (#5).
        let previous_properties = page.content.get("properties").cloned();
        let previous = patch
            .content
            .map(|content| std::mem::replace(&mut page.content, content));
        if let Some(position) = patch.position {
            page.position = position;
        }
        if let Some(cover) = patch.cover {
            page.cover = cover;
        }
        page.updated_at = Utc::now();
        self.conn
            .prepare_cached(
                "UPDATE pages SET parent_id = ?2, title = ?3, icon = ?4, content = ?5,
                              position = ?6, updated_at = ?7, cover = ?8, content_schema = ?9
             WHERE id = ?1",
            )?
            .execute(params![
                page.id,
                page.parent_id,
                page.title,
                page.icon,
                content_sql,
                page.position,
                page.updated_at.to_rfc3339(),
                cover_sql,
                page.schema,
            ])?;
        if moved {
            // Espace (E1.3) : la page et sa branche prennent celui de leur nouveau parent.
            self.settle_space(&page.id)?;
        }
        let mut touched = None;
        if content_changed {
            // Carnets (#2) : chaque page dans `notebook_pages`, tracés seulement s'ils sont fournis.
            touched = self.store_notebook_pages(&page.id, &page.kind, page.schema, &page.content)?;
            // Tableaux blancs (ADR 0023) : chaque objet dans sa région, sauf pour une page légère.
            if let Some(regions) = self.store_whiteboard(&page.id, &page.kind, page.schema, &page.content)? {
                touched = Some(regions);
            }
            let diff = self.store_rows(&page.id, &page.kind, page.schema, &mut page.content)?;
            if page.kind == PageKind::Database {
                // Schéma que demandent les contenus de lignes écrits ; des lignes laissées dans
                // le JSON (inhabituelles) sont relues ici.
                let after = match &diff {
                    Some(diff) => diff.schema,
                    None => content::schema_after(
                        &page.kind,
                        page.schema,
                        content::schema_sources(&page.kind, &page.content),
                    ),
                };
                if after != page.schema {
                    self.write_schema(&page.id, after)?;
                    page.schema = after;
                }
            }
            // Page légère d'un tableau blanc : les liens sont dans le texte des objets des régions,
            // que ce contenu n'a pas ; ils restent (`index_board_links` les tient).
            let light_board =
                page.kind == PageKind::Whiteboard && page.content.get(crate::whiteboard::LIGHT_KEY).is_some();
            if !light_board {
                self.index_links(&page.id, &page.kind, &page.content)?;
            }
            self.index_tasks(&page.id, &page.kind, &page.content)?;
            // Base aux propriétés inchangées : seules ses lignes changées sont réindexées.
            match diff {
                Some(diff) if !diff.full && previous_properties.as_ref() == page.content.get("properties") => {
                    self.index_search_rows(&page.id, &page.content, &diff)?
                }
                // Page légère d'un tableau blanc : seuls les objets de l'enveloppe sont écrits,
                // le texte cherché des régions reste.
                _ if light_board => self.index_search_envelope(&page.id, previous.as_ref(), &page.content)?,
                _ => self.index_search(&page.id, &page.kind, &page.content)?,
            }
        } else {
            self.assemble_rows(&mut page)?;
        }
        Ok((page, previous, touched))
    }

    /// Écrit une entrée scellée du journal (#111) : déplacée sans la clé, modifiée seulement
    /// ouverte, toujours rescellée. Ni index ni état Yjs.
    fn update_sealed_page(&self, stored: StoredPage, patch: PagePatch) -> Result<PageWritten> {
        let mut page = stored.page;
        let id = page.id.clone();
        if let Some(Some(parent)) = &patch.parent_id {
            self.ensure_not_descendant(&id, parent)?;
        }
        let moves_only =
            patch.title.is_none() && patch.icon.is_none() && patch.cover.is_none() && patch.content.is_none();
        if moves_only {
            if let Some(parent_id) = patch.parent_id {
                page.parent_id = parent_id;
            }
            if let Some(position) = patch.position {
                page.position = position;
            }
            page.updated_at = Utc::now();
            self.conn.execute(
                "UPDATE pages SET parent_id = ?2, position = ?3, updated_at = ?4 WHERE id = ?1",
                params![id, page.parent_id, page.position, page.updated_at.to_rfc3339()],
            )?;
            self.settle_space(&id)?;
            // Ouverte si possible, sinon rendue scellée (déplacer ne demande pas la clé).
            let _ = self.journal_unseal_into(&mut page);
            return Ok((page, None, None));
        }
        self.journal_unseal_into(&mut page)?;
        if let Some(content) = patch.content {
            // Même règle que pour une page en clair : jamais réécrite par une version d'avant.
            if !content::is_writable(&page.kind, page.schema) {
                return Err(CoreError::ReadOnlyContent(id));
            }
            content::validate(&page.kind, &content).map_err(|e| CoreError::InvalidContent {
                page: id.clone(),
                reason: e.0,
            })?;
            // Le contenu en clair décide du schéma, avant d'être scellé avec lui.
            page.schema = content::schema_after(&page.kind, page.schema, content::schema_sources(&page.kind, &content));
            page.content = content;
        }
        if let Some(title) = patch.title {
            page.title = title;
        }
        if let Some(icon) = patch.icon {
            page.icon = icon;
        }
        if let Some(cover) = patch.cover {
            page.cover = cover;
        }
        if let Some(parent_id) = patch.parent_id {
            page.parent_id = parent_id;
        }
        if let Some(position) = patch.position {
            page.position = position;
        }
        page.updated_at = Utc::now();
        let meta = self.journal_sealed_meta(&id)?;
        self.journal_write_sealed(&page, meta)?;
        self.settle_space(&id)?;
        Ok((page, None, None))
    }

    /// Refuse de placer `id` sous `parent` si `parent` est `id` ou l'une de ses descendantes.
    fn ensure_not_descendant(&self, id: &str, parent: &str) -> Result<()> {
        let mut current = Some(parent.to_owned());
        while let Some(ancestor) = current {
            if ancestor == id {
                return Err(CoreError::InvalidParent);
            }
            current = self
                .conn
                .query_row("SELECT parent_id FROM pages WHERE id = ?1", [&ancestor], |r| r.get(0))
                .optional()?
                .ok_or_else(|| CoreError::PageNotFound(ancestor.clone()))?;
        }
        Ok(())
    }

    /// Supprime la page et, par cascade, toutes ses sous-pages.
    pub fn delete_page(&self, id: &str) -> Result<()> {
        self.transaction(|s| {
            match s
                .conn
                .prepare_cached("DELETE FROM pages WHERE id = ?1")?
                .execute([id])?
            {
                0 => Err(CoreError::PageNotFound(id.to_owned())),
                // Supprimée pour de bon, sous-pages comprises : leurs versions partent avec elles.
                _ => s.drop_deleted_pages_data(),
            }
        })
    }

    /// Exécute `f` dans une transaction : tout est enregistré, ou rien.
    pub fn transaction<T>(&self, f: impl FnOnce(&Self) -> Result<T>) -> Result<T> {
        // Déjà dans une transaction (appel imbriqué) : elle englobe celle-ci.
        if !self.conn.is_autocommit() {
            return f(self);
        }
        let tx = self.conn.unchecked_transaction()?;
        let value = f(self)?;
        tx.commit()?;
        Ok(value)
    }

    /// Écrit une page reçue d'un autre appareil telle quelle (identifiant et dates compris).
    ///
    /// Un parent absent, ou qui ferait de la page sa propre descendante, est remplacé par la racine.
    pub fn import_page(&self, page: &Page) -> Result<()> {
        self.import_page_stored(page).map(|_| ())
    }

    /// [`import_page`], qui rend le schéma écrit. Il peut dépasser celui de la page reçue : la
    /// synchronisation réexamine alors la page, pour publier ce qui est vraiment en base.
    pub fn import_page_stored(&self, page: &Page) -> Result<u16> {
        self.import_page_with(page, true)
    }

    /// [`Self::import_page_stored`] ; `align` : l'état Yjs d'ici, s'il y en a un, suit le contenu
    /// écrit. Faux quand la page doit ensuite rejoindre cet état, qui en sait plus qu'elle : page
    /// d'une archive écrite par-dessus des états restés en base (#647).
    pub(crate) fn import_page_with(&self, page: &Page, align: bool) -> Result<u16> {
        // Carnet d'une page reçu d'une version d'avant (#2) : il devient un carnet de pages.
        let upgraded;
        let page = if page.kind == PageKind::Notebook && page.schema < crate::notebook_pages::NOTEBOOK_SCHEMA {
            let mut copy = page.clone();
            crate::notebook_pages::upgrade_v1(&mut copy.content);
            copy.schema = crate::notebook_pages::NOTEBOOK_SCHEMA;
            upgraded = copy;
            &upgraded
        } else {
            page
        };
        // Schéma (ADR 0020 §7) : celui de la page reçue, ou plus si son contenu le demande (page
        // écrite par une version d'avant, archive, importeur). Jamais moins que celui déjà en
        // base pour cette page et ce type : il ne redescend par aucun chemin. Une version
        // concurrente écrite au schéma 1 peut gagner à l'horloge, alors que les fiches d'une base
        // (gardées quand la ligne reçue n'a pas de `content`) citent encore une image.
        // Une entrée scellée du journal garde le sien, scellé avec son contenu.
        // Les autres types gardent celui de la page reçue (`content::schema_merges`).
        // Un carnet n'en change qu'entre deux schémas rangés que cette version connaît.
        let floor = if !content::schema_merges(&page.kind, page.schema) || crate::journal::is_sealed(&page.content) {
            page.schema
        } else {
            match self.kind_and_schema(&page.id) {
                Ok((kind, stored)) if kind == page.kind && content::schema_merges(&kind, stored) => {
                    page.schema.max(stored)
                }
                Ok(_) | Err(CoreError::PageNotFound(_)) => page.schema,
                Err(e) => return Err(e),
            }
        };
        let schema = content::schema_after(&page.kind, floor, content::schema_sources(&page.kind, &page.content));
        self.transaction(|s| {
            // Une page reçue qui retire beaucoup de contenu : version d'avant (ADR 0018 §2).
            let incoming = page.content.to_string();
            s.version_before_shrink(&page.id, &incoming, crate::versions::VersionOrigin::BeforeSync)?;
            s.import_page_inner(page, schema)?;
            // Entrée scellée reçue telle quelle (#111) : pas d'état Yjs, rien à indexer.
            if crate::journal::is_sealed(&page.content) {
                s.conn
                    .execute("DELETE FROM doc_pending WHERE page_id = ?1", [&page.id])?;
                s.conn
                    .execute("DELETE FROM doc_states WHERE page_id = ?1", [&page.id])?;
                s.journal_refresh_head(&page.id, schema, &page.content)?;
            }
            s.store_notebook_pages(&page.id, &page.kind, schema, &page.content)?;
            s.store_whiteboard(&page.id, &page.kind, schema, &page.content)?;
            // L'état Yjs d'un document suit le contenu importé (#101).
            if align {
                s.reconcile_doc(page, None, None, false)?;
            }
            // Base : ses lignes reçoivent leur contenu riche (#163), lu ensuite par les index.
            let content = if page.kind == PageKind::Database {
                let mut content = page.content.clone();
                let _ = s.store_rows(&page.id, &page.kind, schema, &mut content)?;
                std::borrow::Cow::Owned(content)
            } else {
                let _ = s.store_rows(&page.id, &page.kind, schema, &mut serde_json::Value::Null)?;
                std::borrow::Cow::Borrowed(&page.content)
            };
            s.index_links(&page.id, &page.kind, &content)?;
            s.index_tasks(&page.id, &page.kind, &content)?;
            s.index_search(&page.id, &page.kind, &content)?;
            // Entrée du journal reçue en clair alors qu'il est activé et ouvert : scellée (#111).
            s.journal_seal_pending()?;
            Ok(schema)
        })
    }

    fn import_page_inner(&self, page: &Page, schema: u16) -> Result<()> {
        let parent_id = page
            .parent_id
            .as_deref()
            .filter(|parent| self.ensure_not_descendant(&page.id, parent).is_ok());
        // Remplacer une page au contenu illisible (synchronisation, archive) : l'original part
        // d'abord en quarantaine.
        let current: Option<String> = self
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [&page.id], |r| r.get(0))
            .optional()?;
        if let Some(raw) = current {
            if let Err(e) = serde_json::from_str::<serde_json::Value>(&raw) {
                self.quarantine(&page.id, &raw, &e.to_string())?;
            }
        }
        self.conn
            .prepare_cached(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover,
                                content_schema)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
                parent_id = excluded.parent_id, title = excluded.title, icon = excluded.icon,
                kind = excluded.kind, content = excluded.content, position = excluded.position,
                created_at = excluded.created_at, updated_at = excluded.updated_at, cover = excluded.cover,
                content_schema = excluded.content_schema",
            )?
            .execute(params![
                page.id,
                parent_id,
                page.title,
                page.icon,
                page.kind.as_str(),
                crate::db_rows::content_to_store(&page.kind, schema, &page.content),
                page.position,
                page.created_at.to_rfc3339(),
                page.updated_at.to_rfc3339(),
                page.cover.as_ref().map(|c| c.to_string()),
                schema,
            ])?;
        // Espace (E1.3) : une page reçue prend celui de son parent ; à la racine, elle garde le
        // sien (une nouvelle va dans l'espace par défaut).
        self.settle_space(&page.id)?;
        Ok(())
    }

    /// Écrit les seules métadonnées d'une page reçue (titre, icône, place, apparence, dates) :
    /// son contenu, ses tables et ses états ne sont ni relus ni réécrits. Rend le schéma du
    /// contenu en base, que ce chemin ne change pas : le schéma décrit le contenu, et il ne
    /// redescend par aucun chemin (ADR 0020 § 7). `None`, sans rien écrire, si la page n'est pas
    /// ici ou si son contenu est illisible (il doit alors être remplacé).
    ///
    /// Le type n'est pas comparé : le seul appelant (`import_whiteboard_received`) reçoit un
    /// tableau, et une page garde le type sous lequel elle a été créée (aucune commande ne le
    /// change ; seul l'import d'une page reçue écrit `kind`, et il porte ce même type). Une page
    /// d'un autre type sous le même identifiant demanderait deux pages créées avec le même UUID.
    pub(crate) fn import_page_metadata(&self, page: &Page) -> Result<Option<u16>> {
        let stored: Option<(String, u16)> = self
            .conn
            .prepare_cached("SELECT content, content_schema FROM pages WHERE id = ?1")?
            .query_row([&page.id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let schema = match stored {
            Some((raw, schema)) if serde_json::from_str::<serde_json::Value>(&raw).is_ok() => schema,
            _ => return Ok(None),
        };
        let parent_id = page
            .parent_id
            .as_deref()
            .filter(|parent| self.ensure_not_descendant(&page.id, parent).is_ok());
        self.conn
            .prepare_cached(
                "UPDATE pages SET parent_id = ?2, title = ?3, icon = ?4, position = ?5, created_at = ?6,
                                  updated_at = ?7, cover = ?8
                 WHERE id = ?1",
            )?
            .execute(params![
                page.id,
                parent_id,
                page.title,
                page.icon,
                page.position,
                page.created_at.to_rfc3339(),
                page.updated_at.to_rfc3339(),
                page.cover.as_ref().map(|c| c.to_string()),
            ])?;
        // Espace (E1.3) : celui du nouveau parent, comme pour toute page reçue.
        self.settle_space(&page.id)?;
        Ok(Some(schema))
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
        self.conn
            .prepare_cached("DELETE FROM pages WHERE id = ?1")?
            .execute([id])?;
        // Supprimée sur un autre appareil : ses versions locales partent avec elle (ADR 0018).
        self.drop_page_versions(id)?;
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

    /// Empreinte (date, taille) d'un seul fichier du coffre déjà lu.
    pub fn sync_file_stamp(&self, path: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT stamp FROM sync_files WHERE path = ?1", [path], |r| r.get(0))
            .optional()?)
    }

    pub fn put_sync_file_stamp(&self, path: &str, stamp: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO sync_files (path, stamp) VALUES (?1, ?2)
             ON CONFLICT(path) DO UPDATE SET stamp = excluded.stamp",
            params![path, stamp],
        )?;
        Ok(())
    }

    /// Oublie les empreintes des **versions de pages** déjà lues chez les autres appareils : elles
    /// ne valent que pour le dossier où elles ont été lues. L'appareil relié à un autre dossier
    /// du même coffre (M2.5) y relit ces fichiers une fois ; rien n'est republié pour autant.
    ///
    /// Celles des versions nommées sont gardées : relire le fichier d'une version nommée la
    /// réimporte, donc ferait revenir une version supprimée ici et reprendrait le nom donné par
    /// son auteur. Un fichier copié garde sa date : il n'est pas relu.
    pub fn clear_page_file_stamps(&self) -> Result<()> {
        self.conn
            .execute("DELETE FROM sync_files WHERE path LIKE 'devices/%/pages/%'", [])?;
        Ok(())
    }

    /// La dernière version échangée de cette page n'est pas dans le coffre (dossier changé pour
    /// une copie plus ancienne, M2.5) : le passage suivant la publie de nouveau, telle qu'elle
    /// est ici, dans une version qui prolonge celle que l'appareil connaît. Une page supprimée
    /// repart comme une suppression. `false` si la page n'a jamais été échangée.
    pub fn mark_page_unpublished(&self, page_id: &str) -> Result<bool> {
        let changed = self.conn.execute(
            "UPDATE sync_pages SET hash = '', updated_at = '', deleted = 0 WHERE page_id = ?1",
            [page_id],
        )?;
        Ok(changed > 0)
    }

    /// Oublie tout l'état de synchronisation (appareil déconnecté de son dossier).
    /// Sauvegarde de la base avant une opération risquée (rejoindre un coffre en reprenant son
    /// contenu, #171) : même dossier et même rotation que celles d'avant migration.
    pub fn backup(&self, dir: &Path, tag: &str) -> Result<PathBuf> {
        backup_into(&self.conn, dir, tag)
    }

    pub fn clear_sync_state(&self) -> Result<()> {
        self.conn
            .execute_batch("DELETE FROM sync_pages; DELETE FROM sync_files;")?;
        // Versions nommées (V1.6) : republiées dans le prochain coffre ; celles supprimées ici
        // sont oubliées avec lui (un appareil qui reprend un coffre le reprend en entier).
        for key in [
            crate::versions::VERSIONS_SYNC_KEY,
            crate::versions::VERSIONS_DELETED_KEY,
        ] {
            self.conn.execute("DELETE FROM settings WHERE key = ?1", [key])?;
        }
        // Documents en Yjs (#101) : tout sera republié dans le prochain coffre.
        self.clear_doc_sync_state()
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

pub(crate) const PAGE_COLUMNS: &str =
    "id, parent_id, title, icon, kind, content, position, created_at, updated_at, cover, content_schema";

/// Contenu mis de côté parce qu'illisible (`pages_quarantine`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct QuarantinedContent {
    pub page_id: String,
    /// Texte brut, tel qu'il était en base.
    pub content: String,
    /// Raison de l'échec de lecture.
    pub error: String,
    pub quarantined_at: String,
}

/// D'où vient le contenu d'une écriture ([`SqliteStore::update_page_inner`]).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Written {
    /// Demandé à cet appareil : interface, commande, outil, restauration d'une version.
    Asked,
    /// Tiré de l'état Yjs de la page : il a déjà été accepté, ici ou sur un autre appareil.
    FromState,
}

/// Ligne de `pages` avec ses colonnes JSON brutes : une écriture garde ce qu'elle ne change pas,
/// même illisible.
pub(crate) struct StoredPage {
    /// Contenu `null` et couverture absente s'ils sont illisibles.
    pub(crate) page: Page,
    content_raw: String,
    pub(crate) content_error: Option<String>,
    cover_raw: Option<String>,
}

fn stored_from_row(row: &Row<'_>) -> rusqlite::Result<StoredPage> {
    let content_raw: String = row.get(5)?;
    let cover_raw: Option<String> = row.get(9)?;
    let (content, content_error) = match serde_json::from_str(&content_raw) {
        Ok(value) => (value, None),
        Err(e) => (serde_json::Value::Null, Some(e.to_string())),
    };
    Ok(StoredPage {
        page: Page {
            id: row.get(0)?,
            parent_id: row.get(1)?,
            title: row.get(2)?,
            icon: row.get(3)?,
            // Couverture illisible : affichée sans couverture, gardée en base (voir `update_page`).
            cover: cover_raw.as_deref().and_then(|c| serde_json::from_str(c).ok()),
            kind: PageKind::parse(&row.get::<_, String>(4)?),
            content,
            schema: row.get(10)?,
            position: row.get(6)?,
            created_at: parse_date(row, 7)?,
            updated_at: parse_date(row, 8)?,
        },
        content_raw,
        content_error,
        cover_raw,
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

    /// Page dont le contenu (et la couverture) ont été abîmés hors de l'application.
    fn corrupt(store: &SqliteStore) -> Page {
        let page = store.create_page(new_page(None, "Abîmée")).unwrap();
        store
            .conn
            .execute(
                "UPDATE pages SET content = '{\"type\": \"doc\", tronqué', cover = 'pas du json' WHERE id = ?1",
                [&page.id],
            )
            .unwrap();
        page
    }

    fn raw_content(store: &SqliteStore, id: &str) -> (String, Option<String>) {
        store
            .conn
            .query_row("SELECT content, cover FROM pages WHERE id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
    }

    #[test]
    fn corrupt_content_is_quarantined_never_replaced() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = corrupt(&store);
        let original = raw_content(&store, &page.id);

        let error = store.get_page(&page.id).unwrap_err();
        assert!(
            matches!(&error, CoreError::CorruptContent(id) if *id == page.id),
            "{error}"
        );
        // Lu deux fois : une seule entrée.
        assert!(store.get_page(&page.id).is_err());
        let quarantined = store.quarantined().unwrap();
        assert_eq!(quarantined.len(), 1);
        assert_eq!(quarantined[0].page_id, page.id);
        assert_eq!(quarantined[0].content, original.0);
        assert!(!quarantined[0].error.is_empty());

        // Renommer, déplacer : le contenu et la couverture bruts restent tels quels.
        let child = store.create_page(new_page(Some(page.id.clone()), "Enfant")).unwrap();
        assert_eq!(child.parent_id.as_deref(), Some(page.id.as_str()));
        store
            .update_page(
                &page.id,
                PagePatch {
                    title: Some("Renommée".into()),
                    position: Some(9.0),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(raw_content(&store, &page.id), original);
        assert_eq!(
            store
                .list_pages()
                .unwrap()
                .iter()
                .filter(|p| p.title == "Renommée")
                .count(),
            1
        );

        // L'export laisse la page de côté sans échouer.
        assert!(store.all_pages().unwrap().iter().all(|p| p.id != page.id));

        // Repartir d'un contenu neuf : remplacé, l'original reste en quarantaine.
        let repaired = store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(json!({"type": "doc"})),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(repaired.content, json!({"type": "doc"}));
        assert_eq!(store.get_page(&page.id).unwrap().content, json!({"type": "doc"}));
        assert_eq!(store.quarantined().unwrap()[0].content, original.0);
        // Couverture illisible gardée tant qu'on n'en choisit pas une autre.
        assert_eq!(raw_content(&store, &page.id).1, original.1);
    }

    #[test]
    fn import_over_corrupt_content_quarantines_it_first() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = corrupt(&store);
        let original = raw_content(&store, &page.id).0;
        let mut incoming = page.clone();
        incoming.content = json!({"type": "doc", "content": []});
        store.import_page(&incoming).unwrap();
        assert_eq!(store.get_page(&page.id).unwrap().content, incoming.content);
        assert_eq!(store.quarantined().unwrap()[0].content, original);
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

    /// Dossier du coffre changé (M2.5) : seules les empreintes des versions de pages sont
    /// oubliées ; celles des versions nommées restent (les relire les réimporterait). Une page
    /// marquée « non publiée » repart, supprimée ou non.
    #[test]
    fn changing_folder_forgets_page_stamps_only() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (device, name) = ("a".repeat(32), "b".repeat(32));
        let page = format!("devices/{device}/pages/{name}.enc");
        let version = format!("devices/{device}/versions/{name}/{name}.enc");
        store.put_sync_file_stamp(&page, "1:2").unwrap();
        store.put_sync_file_stamp(&version, "3:4").unwrap();
        store.clear_page_file_stamps().unwrap();
        let stamps = store.sync_file_stamps().unwrap();
        assert_eq!(stamps.keys().collect::<Vec<_>>(), [&version]);

        for (id, deleted) in [("vivante", false), ("supprimée", true)] {
            store
                .put_sync_row(&SyncRow {
                    page_id: id.into(),
                    vv: r#"{"a":3}"#.into(),
                    hash: "empreinte".into(),
                    updated_at: "2026-12-01T10:00:00+00:00".into(),
                    deleted,
                })
                .unwrap();
            assert!(store.mark_page_unpublished(id).unwrap());
        }
        assert!(!store.mark_page_unpublished("inconnue").unwrap());
        for row in store.sync_rows().unwrap() {
            // Le vecteur reste : la version republiée prolonge celle que tous connaissent.
            assert_eq!(
                (row.vv.as_str(), row.hash.as_str(), row.updated_at.as_str(), row.deleted),
                (r#"{"a":3}"#, "", "", false),
                "{}",
                row.page_id
            );
        }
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

    /// Page écrite par une version plus récente, telle qu'elle arrive (synchronisation, archive).
    fn future_page(store: &SqliteStore, id: &str, kind: &str, schema: u16) -> String {
        let content = r#"{"milestones":[{"id":"m1","due":"2027-01-04"}],"zeta":1,"alpha":[3,2,1]}"#;
        store
            .conn
            .execute(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at,
                                    content_schema)
                 VALUES (?1, NULL, 'Venue du futur', NULL, ?2, ?3, 1, ?4, ?4, ?5)",
                params![id, kind, content, Utc::now().to_rfc3339(), schema],
            )
            .unwrap();
        content.to_owned()
    }

    #[test]
    fn unknown_kind_is_never_rewritten() {
        let store = SqliteStore::open_in_memory().unwrap();
        let raw = future_page(&store, "projet", "slides", 1);
        let folder = store.create_page(new_page(None, "Dossier")).unwrap();

        // Listée, ouverte, avec son type d'origine.
        let summary = store
            .list_pages()
            .unwrap()
            .into_iter()
            .find(|p| p.id == "projet")
            .unwrap();
        assert_eq!(summary.kind, PageKind::Unknown("slides".into()));
        assert_eq!(store.get_page("projet").unwrap().kind.as_str(), "slides");

        // Renommer, déplacer : permis, contenu identique à l'octet.
        store
            .update_page(
                "projet",
                PagePatch {
                    title: Some("Renommée".into()),
                    parent_id: Some(Some(folder.id.clone())),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(raw_content(&store, "projet").0, raw);

        // Réécrire le contenu : refusé, rien ne change.
        let error = store
            .update_page(
                "projet",
                PagePatch {
                    content: Some(json!({ "type": "doc", "content": [] })),
                    ..Default::default()
                },
            )
            .unwrap_err();
        assert!(
            matches!(&error, CoreError::ReadOnlyContent(id) if id == "projet"),
            "{error}"
        );
        assert_eq!(raw_content(&store, "projet").0, raw);
        let page = store.get_page("projet").unwrap();
        assert_eq!(page.title, "Renommée");

        // Corbeille aller-retour : type, schéma et contenu gardés.
        store.trash_page("projet").unwrap();
        store.trash_restore("projet", None).unwrap();
        assert_eq!(raw_content(&store, "projet").0, raw);
        assert_eq!(store.get_page("projet").unwrap().kind.as_str(), "slides");

        // Réécrite telle quelle par la synchronisation : le type survit.
        store.import_page(&page).unwrap();
        assert_eq!(store.get_page("projet").unwrap().kind.as_str(), "slides");

        // Cette version ne crée pas de page d'un type qu'elle ne connaît pas.
        let error = store
            .create_page(NewPage {
                kind: PageKind::Unknown("slides".into()),
                ..new_page(None, "x")
            })
            .unwrap_err();
        assert!(
            matches!(&error, CoreError::UnknownKind(kind) if kind == "slides"),
            "{error}"
        );
    }

    #[test]
    fn newer_schema_is_read_only_and_kept_on_import() {
        let store = SqliteStore::open_in_memory().unwrap();
        let raw = future_page(&store, "doc-v3", "document", 3);
        let page = store.get_page("doc-v3").unwrap();
        assert_eq!((page.kind.clone(), page.schema), (PageKind::Document, 3));
        let error = store
            .update_page(
                "doc-v3",
                PagePatch {
                    content: Some(json!({ "type": "doc", "content": [] })),
                    ..Default::default()
                },
            )
            .unwrap_err();
        assert!(matches!(error, CoreError::ReadOnlyContent(_)));
        assert_eq!(raw_content(&store, "doc-v3").0, raw);
        // Réimportée (archive, synchronisation) : le schéma suit la page.
        store
            .import_page(&Page {
                id: "copie".into(),
                ..page
            })
            .unwrap();
        assert_eq!(store.get_page("copie").unwrap().schema, 3);
    }

    #[test]
    fn content_must_match_its_kind() {
        let store = SqliteStore::open_in_memory().unwrap();
        let doc = store.create_page(new_page(None, "Doc")).unwrap();
        assert_eq!(doc.schema, 1);
        let error = store
            .update_page(
                &doc.id,
                PagePatch {
                    content: Some(json!({ "paper": "dotted", "strokes": [] })),
                    ..Default::default()
                },
            )
            .unwrap_err();
        assert!(
            matches!(&error, CoreError::InvalidContent { page, .. } if *page == doc.id),
            "{error}"
        );
        // `null` reste permis : page vierge (après une quarantaine, par exemple).
        store
            .update_page(
                &doc.id,
                PagePatch {
                    content: Some(serde_json::Value::Null),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    #[test]
    fn update_page_fields_leaves_content_alone() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store.create_page(new_page(None, "Page")).unwrap();
        let content = json!({"type": "doc", "content": [{"type": "paragraph"}]});
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        let child = store.create_page(new_page(Some(page.id.clone()), "Enfant")).unwrap();

        let summary = store
            .update_page_fields(
                &page.id,
                PagePatch {
                    title: Some("Renommée".into()),
                    icon: Some(Some("📘".into())),
                    position: Some(4.0),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(summary.title, "Renommée");
        assert_eq!(summary.icon.as_deref(), Some("📘"));
        assert_eq!(summary.position, 4.0);
        let stored = store.get_page(&page.id).unwrap();
        assert_eq!(stored.title, "Renommée");
        assert_eq!(stored.content, content);

        // Le contenu passe par update_page ; un cycle est refusé comme ailleurs.
        let refused = store.update_page_fields(
            &page.id,
            PagePatch {
                content: Some(json!({"type": "doc"})),
                ..Default::default()
            },
        );
        assert!(matches!(refused, Err(CoreError::InvalidContent { .. })));
        let cycle = store.update_page_fields(
            &page.id,
            PagePatch {
                parent_id: Some(Some(child.id.clone())),
                ..Default::default()
            },
        );
        assert!(cycle.is_err());
        assert_eq!(store.get_page(&page.id).unwrap().content, content);
    }
}
