//! Place prise sur le disque et compactage de la base à la demande (M2.1).
//!
//! SQLite ne rend jamais seul la place qu'une suppression libère : les pages libres restent dans
//! le fichier, réutilisées par les écritures suivantes. Le compactage reconstruit la base sans
//! elles. L'application ne le lance que sur demande (Réglages › Données).
//!
//! **Déroulé** (`SqliteStore::compact`), écrivain tenu de bout en bout :
//! 1. contrôle d'intégrité de la base : abîmée, elle n'est pas touchée ;
//! 2. place libre vérifiée, journal d'écriture vidé ;
//! 3. `VACUUM INTO` : la base reconstruite s'écrit dans une copie voisine (`notylus.db-compact`) ;
//! 4. contrôle d'intégrité de cette copie : la base n'a pas encore changé, un échec la laisse
//!    telle quelle ;
//! 5. la copie remplace le contenu de la base par l'API de sauvegarde de SQLite, en une seule
//!    transaction d'écriture, à travers l'écrivain : aucune connexion n'est fermée, aucun fichier
//!    n'est échangé ;
//! 6. point de contrôle complet (`TRUNCATE`) : le journal est recopié dans le fichier, qui est
//!    ramené à sa nouvelle taille, puis vidé ; contrôle rapide de la base ; copie retirée.
//!
//! Un `VACUUM` en place serait atomique lui aussi, mais son résultat ne se contrôle qu'une fois
//! validé : un contrôle en échec ne pourrait plus rendre la base d'avant. Échanger les fichiers
//! demanderait de fermer toutes les connexions, celles d'un autre processus comprises
//! (`inkoi --mcp` lit la même base) : c'est le chemin connu vers une base abîmée.
//!
//! **Arrêt brutal** : jusqu'au 5, la base n'a pas changé ; le 5 est une transaction (ses pages
//! dans le journal ne comptent qu'une fois validées) ; le 6 se rejoue à l'ouverture. Une copie
//! laissée par un arrêt est retirée à l'ouverture suivante (essai `tests/compact_kill.rs`).
//!
//! **Pas de sauvegarde avant.** Les sauvegardes de `store.rs` protègent d'une migration, qui
//! transforme les données avec notre code. Le compactage ne lit ni ne transforme aucun contenu :
//! SQLite recopie les enregistrements tels quels, et la base n'est remplacée que par une copie
//! contrôlée, en une transaction. Une sauvegarde de plus ajouterait une troisième fois la taille
//! de la base au moment précis où l'on manque de place, sans rien garantir de plus.
//!
//! **Lecteurs et journal.** Les lecteurs du pool continuent de lire pendant le compactage (WAL :
//! chacun garde l'état qu'il a commencé à lire) ; les écritures attendent l'écrivain. Le fichier
//! ne maigrit qu'au point de contrôle, qui a besoin d'un instant sans lecture en cours sur
//! l'ancien état. Si une longue lecture (un export) le retient, le compte rendu le dit
//! (`pending`) : la base est compactée, la place sera rendue par le point de contrôle suivant.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::backup::{Backup, StepResult};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;

use crate::error::{CoreError, Result};
use crate::pool::Database;
use crate::store::SqliteStore;

/// Ce que les données prennent sur le disque, en octets, pour Réglages › Données.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct StorageUsage {
    /// Fichier de la base et son journal d'écriture (`-wal`).
    #[cfg_attr(test, ts(type = "number"))]
    pub database: u64,
    /// Dont les versions des pages (ADR 0018), telles qu'elles sont gardées (compressées).
    #[cfg_attr(test, ts(type = "number"))]
    pub versions: u64,
    /// Dossier des pièces jointes.
    #[cfg_attr(test, ts(type = "number"))]
    pub attachments: u64,
    /// Nombre de fichiers dans ce dossier.
    #[cfg_attr(test, ts(type = "number"))]
    pub attachment_files: u64,
}

/// Compte rendu d'un compactage : taille de la base (journal compris) avant et après.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Compaction {
    #[cfg_attr(test, ts(type = "number"))]
    pub before: u64,
    #[cfg_attr(test, ts(type = "number"))]
    pub after: u64,
    /// La base est compactée, mais une lecture en cours retient encore l'ancien fichier : la
    /// place n'est pas encore rendue au disque (`after` compte l'ancien fichier et le journal).
    pub pending: bool,
}

/// Temps laissé à l'écrivain pour se libérer : au-delà, une longue écriture le tient (import,
/// synchronisation, page que l'on allège) et le compactage est refusé.
const WRITER_PATIENCE: Duration = Duration::from_secs(2);
/// Temps laissé aux lectures en cours pour finir avant le point de contrôle qui rend la place.
const CHECKPOINT_PATIENCE: Duration = Duration::from_secs(5);
/// Délai d'attente ordinaire des connexions (`store.rs`), remis après le point de contrôle.
const BUSY_TIMEOUT: Duration = Duration::from_millis(5000);
/// Marge ajoutée à la place nécessaire : en-têtes du journal, autres écritures du système.
const SPACE_MARGIN: u64 = 1024 * 1024;

/// Réglages d'un compactage : ceux de l'application par défaut, d'autres dans les essais.
pub struct CompactOptions<'a> {
    pub writer_patience: Duration,
    pub checkpoint_patience: Duration,
    /// Place libre du volume qui porte ce dossier, en octets.
    pub free_space: &'a dyn Fn(&Path) -> std::io::Result<u64>,
    /// Appelée juste avant la reconstruction, tous les contrôles passés (essais d'interruption).
    pub before_copy: Option<&'a dyn Fn(&Connection)>,
    /// Appelée avec la copie reconstruite, avant qu'elle ne soit contrôlée (essais).
    pub after_copy: Option<&'a dyn Fn(&Path)>,
}

impl Default for CompactOptions<'_> {
    fn default() -> Self {
        Self {
            writer_patience: WRITER_PATIENCE,
            checkpoint_patience: CHECKPOINT_PATIENCE,
            free_space: &|dir| fs4::available_space(dir),
            before_copy: None,
            after_copy: None,
        }
    }
}

impl Database {
    /// Place prise sur le disque. Aucune page n'est lue : taille des fichiers de la base, somme
    /// des tailles des versions (les deux tables des versions, sans leur contenu) et parcours du
    /// dossier des pièces jointes.
    pub fn storage_usage(&self, attachments: &Path) -> Result<StorageUsage> {
        let database = match self.path() {
            Some(path) => database_size(path),
            None => self.read(|s| s.allocated_size())?,
        };
        let (bytes, files) = folder_size(attachments);
        Ok(StorageUsage {
            database,
            versions: self.read(|s| s.versions_size())?,
            attachments: bytes,
            attachment_files: files,
        })
    }

    /// Compacte la base (voir le module). Refusé, sans rien écrire, si l'écrivain est tenu par
    /// une longue écriture (`Busy`), si la base est abîmée (`Damaged`) ou si la place libre
    /// manque (`DiskSpace`). Une erreur ou un contrôle en échec laisse la base comme elle était.
    pub fn compact(&self) -> Result<Compaction> {
        self.compact_with(&CompactOptions::default())
    }

    pub fn compact_with(&self, options: &CompactOptions) -> Result<Compaction> {
        let mut store = self.writer_within(options.writer_patience)?.ok_or(CoreError::Busy)?;
        store.compact(self.path(), options)
    }
}

/// Copie reconstruite d'une base, à côté d'elle (même volume, même dossier).
pub fn compact_copy(database: &Path) -> PathBuf {
    let mut copy = database.as_os_str().to_owned();
    copy.push("-compact");
    PathBuf::from(copy)
}

/// Retire la copie laissée par un compactage interrompu (arrêt brutal), à l'ouverture.
pub(crate) fn remove_leftover_copy(database: &Path) {
    let _ = std::fs::remove_file(compact_copy(database));
}

impl SqliteStore {
    /// Taille de la base d'après son nombre de pages (base en mémoire, sans fichier).
    fn allocated_size(&self) -> Result<u64> {
        let (pages, _, page_size) = page_counts(&self.conn)?;
        Ok(pages * page_size)
    }

    fn compact(&mut self, path: Option<&Path>, options: &CompactOptions) -> Result<Compaction> {
        let size = |store: &Self| match path {
            Some(path) => Ok(database_size(path)),
            None => store.allocated_size(),
        };
        let before = size(self)?;
        // Jusqu'à la recopie dans la base, rien n'y est écrit : un refus ou une erreur la laisse
        // telle quelle (le point de contrôle du 2 ne change pas son contenu).
        check_integrity(&self.conn)?;
        let Some(path) = path else {
            // Base en mémoire (essais) : ni fichier, ni journal, ni place à vérifier.
            self.conn.execute_batch("VACUUM").map_err(damaged)?;
            return Ok(Compaction {
                before,
                after: self.allocated_size()?,
                pending: false,
            });
        };
        let copy = compact_copy(path);
        let (pages, free, page_size) = page_counts(&self.conn)?;
        check_room(path, (pages - free.min(pages)) * page_size, options.free_space)?;
        // Le journal vidé d'abord : la recopie le remplit depuis son début, sans s'ajouter à ce
        // qu'il portait. Retenu par une lecture en cours, il le sera après.
        let _ = checkpoint(&self.conn, Duration::ZERO);
        let replaced = self.replace_with_copy(&copy, options);
        let _ = std::fs::remove_file(&copy);
        replaced?;
        // La base compactée est dans le journal : ce point de contrôle la recopie dans le
        // fichier, le ramène à sa nouvelle taille et vide le journal.
        let pending = !checkpoint(&self.conn, options.checkpoint_patience)?;
        quick_check(&self.conn)?;
        Ok(Compaction {
            before,
            after: size(self)?,
            pending,
        })
    }

    /// Reconstruit la base dans `copy`, la contrôle, puis en recopie le contenu dans la base, en
    /// une transaction. Rien n'est écrit dans la base avant que la copie n'ait passé son contrôle.
    fn replace_with_copy(&mut self, copy: &Path, options: &CompactOptions) -> Result<()> {
        let _ = std::fs::remove_file(copy);
        let target = copy
            .to_str()
            .ok_or_else(|| CoreError::Damaged("chemin de la base non UTF-8".into()))?;
        // Une autre connexion qui écrirait pendant la reconstruction rendrait la copie périmée :
        // l'écrivain est tenu, mais un autre processus pourrait écrire (`data_version` le dit).
        let version = data_version(&self.conn)?;
        if let Some(hook) = options.before_copy {
            hook(&self.conn);
        }
        self.conn.execute("VACUUM INTO ?1", [target]).map_err(damaged)?;
        if let Some(hook) = options.after_copy {
            hook(copy);
        }
        let source = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        check_integrity(&source)?;
        if data_version(&self.conn)? != version {
            return Err(CoreError::Busy);
        }
        // Toutes les pages en un pas : une seule transaction d'écriture sur la base, que les
        // lecteurs ne voient qu'une fois validée. Une base tenue par un autre processus : refus.
        let backup = Backup::new(&source, &mut self.conn)?;
        match backup.step(-1)? {
            StepResult::Done => Ok(()),
            _ => Err(CoreError::Busy),
        }
    }
}

/// Nombre de pages du fichier, dont pages libres, et taille d'une page.
fn page_counts(conn: &Connection) -> Result<(u64, u64, u64)> {
    let pragma = |name: &str| -> Result<u64> {
        let value: i64 = conn.query_row(&format!("PRAGMA {name}"), [], |r| r.get(0))?;
        Ok(value.max(0) as u64)
    };
    Ok((pragma("page_count")?, pragma("freelist_count")?, pragma("page_size")?))
}

/// Change quand une autre connexion valide une écriture dans la base.
fn data_version(conn: &Connection) -> Result<i64> {
    Ok(conn.query_row("PRAGMA data_version", [], |r| r.get(0))?)
}

/// Point de contrôle complet (`TRUNCATE` : journal recopié dans le fichier, puis vidé), en
/// laissant `patience` aux lectures en cours pour finir. `false` si l'une d'elles le retient.
fn checkpoint(conn: &Connection, patience: Duration) -> Result<bool> {
    conn.busy_timeout(patience)?;
    let busy = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get::<_, i64>(0));
    conn.busy_timeout(BUSY_TIMEOUT)?;
    match busy {
        Ok(busy) => Ok(busy == 0),
        Err(rusqlite::Error::SqliteFailure(error, _))
            if matches!(
                error.code,
                rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked
            ) =>
        {
            Ok(false)
        }
        Err(error) => Err(error.into()),
    }
}

/// Contrôle d'intégrité complet de SQLite (structure des tables et des index, pages libres,
/// index cohérents avec leurs tables). `Damaged` avec les premières anomalies relevées.
fn check_integrity(conn: &Connection) -> Result<()> {
    run_check(conn, "PRAGMA integrity_check(5)")
}

/// Contrôle rapide (structure seulement, sans la cohérence des index) : la base compactée, qui
/// est la copie déjà contrôlée en entier, une fois recopiée.
fn quick_check(conn: &Connection) -> Result<()> {
    run_check(conn, "PRAGMA quick_check(5)")
}

fn run_check(conn: &Connection, pragma: &str) -> Result<()> {
    let found = (|| -> rusqlite::Result<Vec<String>> {
        let mut statement = conn.prepare(pragma)?;
        let rows = statement.query_map([], |r| r.get::<_, String>(0))?;
        rows.collect()
    })()
    .map_err(damaged)?;
    if found.len() == 1 && found[0] == "ok" {
        return Ok(());
    }
    Err(CoreError::Damaged(found.join(" ; ")))
}

/// Une erreur de SQLite qui dit que le fichier est abîmé devient `Damaged`.
fn damaged(error: rusqlite::Error) -> CoreError {
    match &error {
        rusqlite::Error::SqliteFailure(failure, _)
            if matches!(
                failure.code,
                rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase
            ) =>
        {
            CoreError::Damaged(error.to_string())
        }
        _ => CoreError::Database(error),
    }
}

/// Vérifie la place libre avant de reconstruire une base dont `live` octets sont occupés.
///
/// Avant de rendre quoi que ce soit, le compactage écrit la base reconstruite deux fois, dans le
/// dossier de la base : la copie, puis sa recopie dans le journal d'écriture. Une place libre que
/// le système ne sait pas dire ne bloque pas : SQLite échoue alors proprement si elle manque, et
/// la base reste comme elle était.
fn check_room(database: &Path, live: u64, free_space: &dyn Fn(&Path) -> std::io::Result<u64>) -> Result<()> {
    let needed = 2 * (live + live / 10) + SPACE_MARGIN;
    let dir = database.parent().filter(|dir| !dir.as_os_str().is_empty());
    match free_space(dir.unwrap_or(Path::new("."))) {
        Ok(available) if available < needed => Err(CoreError::DiskSpace { needed, available }),
        _ => Ok(()),
    }
}

/// Fichier de la base et son journal d'écriture (`-wal`), en octets.
fn database_size(path: &Path) -> u64 {
    let mut wal = path.as_os_str().to_owned();
    wal.push("-wal");
    file_size(path) + file_size(Path::new(&wal))
}

fn file_size(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// Taille et nombre des fichiers d'un dossier, sous-dossiers compris (liens non suivis). Un
/// dossier absent ou illisible compte pour rien.
fn folder_size(dir: &Path) -> (u64, u64) {
    let mut total = (0, 0);
    let mut pending = vec![dir.to_owned()];
    while let Some(dir) = pending.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            // `DirEntry::metadata` ne suit pas les liens : un lien ne compte ni ne se parcourt.
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                pending.push(entry.path());
            } else if meta.is_file() {
                total.0 += meta.len();
                total.1 += 1;
            }
        }
    }
    total
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;

    use base64::Engine;
    use serde_json::{json, Value};

    use super::*;
    use crate::model::{NewPage, PageKind, PagePatch};
    use crate::versions::VersionOrigin;

    /// Octets sans régularité (générateur à graine fixe) : ni SQLite ni les versions ne les
    /// compressent, la place qu'ils prennent est donc celle que l'on attend.
    fn noise(len: usize, seed: u64) -> Vec<u8> {
        let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
        (0..len)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 7;
                state ^= state << 17;
                (state >> 24) as u8
            })
            .collect()
    }

    /// Image PNG de bruit, de `side` pixels de côté (≈ 3 × `side`² octets), en `data:`.
    fn photo(side: u32, seed: u64) -> String {
        let pixels = noise((side * side * 3) as usize, seed);
        let image = image::RgbImage::from_raw(side, side, pixels).unwrap();
        let mut png = std::io::Cursor::new(Vec::new());
        image.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(png.into_inner());
        format!("data:image/png;base64,{encoded}")
    }

    fn document(store: &SqliteStore, title: &str, content: Value) -> String {
        let new = NewPage {
            parent_id: None,
            title: title.into(),
            icon: None,
            kind: PageKind::Document,
        };
        let id = store.create_page(new).unwrap().id;
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        store.update_page(&id, patch).unwrap();
        id
    }

    fn with_image(text: &str, src: &str) -> Value {
        json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": text }] },
            { "type": "image", "attrs": { "src": src, "alt": text, "title": null } },
        ] })
    }

    /// Tout ce que l'utilisateur peut relire : chaque page avec son contenu, et ses versions dans
    /// l'ordre de la liste, avec le contenu de chacune.
    fn everything(store: &SqliteStore) -> Vec<String> {
        let mut seen = Vec::new();
        for summary in store.list_pages().unwrap() {
            let page = store.get_page(&summary.id).unwrap();
            seen.push(format!("{} | {} | {}", page.id, page.title, page.content));
            for version in store.list_versions(&page.id).unwrap() {
                let read = store.get_version(&version.id).unwrap();
                seen.push(format!("{} > {} | {}", page.id, version.id, read.page.content));
            }
        }
        seen
    }

    fn main_file(dir: &Path) -> u64 {
        file_size(&dir.join("notylus.db"))
    }

    /// Base sur disque, deux lecteurs, six pages de ≈ 0,36 Mo chacune (une image incorporée).
    fn heavy_base(dir: &Path) -> (Database, Vec<String>) {
        let db = Database::open(dir.join("notylus.db"), 2).unwrap();
        let ids = db
            .write(|s| {
                Ok((0..6)
                    .map(|n| {
                        document(
                            s,
                            &format!("Page {n}"),
                            with_image(&format!("Texte {n}"), &photo(300, n)),
                        )
                    })
                    .collect())
            })
            .unwrap();
        settle(&db);
        (db, ids)
    }

    /// Journal recopié dans le fichier de la base : sa taille dit alors ce qu'elle occupe.
    fn settle(db: &Database) {
        assert!(db.write(|s| checkpoint(&s.conn, BUSY_TIMEOUT)).unwrap());
    }

    #[test]
    fn usage_counts_the_file_its_journal_the_versions_and_the_attachments() {
        let dir = tempfile::tempdir().unwrap();
        let files = dir.path().join("attachments");
        std::fs::create_dir_all(files.join("sous-dossier")).unwrap();
        std::fs::write(files.join("a.png"), [0u8; 1000]).unwrap();
        std::fs::write(files.join("sous-dossier").join("b.pdf"), [0u8; 234]).unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.create_version(&ids[0], VersionOrigin::Manual, None))
            .unwrap();
        db.write(|s| s.set_setting("essai", &json!("dans le journal"))).unwrap();

        let usage = db.storage_usage(&files).unwrap();
        let wal = file_size(&dir.path().join("notylus.db-wal"));
        assert!(wal > 0, "le journal d'écriture porte les dernières écritures");
        assert_eq!(usage.database, main_file(dir.path()) + wal);
        let versions = db.read(|s| s.versions_size()).unwrap();
        assert!(versions > 100_000, "{versions}");
        assert_eq!(usage.versions, versions);
        assert_eq!((usage.attachments, usage.attachment_files), (1234, 2));

        // Dossier des pièces jointes absent : rien, sans erreur.
        let none = db.storage_usage(&dir.path().join("absent")).unwrap();
        assert_eq!((none.attachments, none.attachment_files), (0, 0));
    }

    /// Le critère du ticket : après « Alléger les pages » puis le compactage, la taille baisse,
    /// et toutes les pages se relisent, comme leurs versions, par l'écrivain comme par un lecteur.
    #[test]
    fn lightening_then_compacting_shrinks_the_base_and_everything_reads_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let files = dir.path().join("attachments");
        std::fs::create_dir_all(&files).unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| {
            // Des versions, dont certaines retirées : les suivantes gardent leur ordre.
            for id in &ids {
                for label in ["un", "deux", "trois"] {
                    s.create_version(id, VersionOrigin::Manual, Some(label))?;
                    let patch = PagePatch {
                        title: Some(format!("Page après {label}")),
                        ..PagePatch::default()
                    };
                    s.update_page(id, patch)?;
                }
                let second = s.list_versions(id)?[1].id.clone();
                s.delete_version(&second)?;
            }
            for id in &ids {
                assert_eq!(s.lighten_page(id, &files)?.images, 1);
            }
            // Les versions d'avant gardent le contenu lourd : celles de quatre pages partent.
            for id in &ids[..4] {
                for version in s.list_versions(id)? {
                    s.delete_version(&version.id)?;
                }
            }
            Ok(())
        })
        .unwrap();
        let seen = db.write(|s| Ok(everything(s))).unwrap();
        assert!(seen.len() > ids.len(), "des versions restent : {}", seen.len());
        // Une écriture de plus, restée dans le journal : il est vidé avant la reconstruction,
        // qui ne s'ajoute donc pas à ce qu'il portait.
        settle(&db);
        let file = main_file(dir.path());
        db.write(|s| s.set_setting("essai", &json!("x".repeat(100_000))))
            .unwrap();
        let wal = dir.path().join("notylus.db-wal");
        assert!(file_size(&wal) > 100_000);
        let journal = std::cell::Cell::new(u64::MAX);
        let before_vacuum = |_: &Connection| journal.set(file_size(&wal));
        let options = CompactOptions {
            before_copy: Some(&before_vacuum),
            ..CompactOptions::default()
        };
        let before = db.storage_usage(&files).unwrap();

        let done = db.compact_with(&options).unwrap();

        let after = db.storage_usage(&files).unwrap();
        assert_eq!((done.before, done.after), (before.database, after.database));
        assert!(!done.pending);
        assert_eq!(journal.get(), 0);
        // Le fichier lui-même a maigri de plus de moitié, et le journal est vide : la place est
        // rendue au disque.
        assert_eq!(after.database, main_file(dir.path()));
        assert!(after.database * 2 < file, "{file} → {done:?}");
        assert_eq!(file_size(&wal), 0);
        assert_eq!(
            (after.attachments, after.attachment_files, after.versions),
            (before.attachments, 6, before.versions)
        );
        assert_eq!(db.write(|s| Ok(everything(s))).unwrap(), seen);
        assert_eq!(db.read(|s| Ok(everything(s))).unwrap(), seen);
        // Rouverte de zéro, elle se relit de même et passe le contrôle d'intégrité.
        drop(db);
        let db = Database::open(dir.path().join("notylus.db"), 1).unwrap();
        assert_eq!(db.read(|s| Ok(everything(s))).unwrap(), seen);
        db.write(|s| check_integrity(&s.conn)).unwrap();
    }

    #[test]
    fn a_base_held_by_a_long_write_refuses_the_compaction() {
        let dir = tempfile::tempdir().unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let size = main_file(dir.path());
        let db = std::sync::Arc::new(db);
        let (held, ready) = mpsc::channel();
        let (release, released) = mpsc::channel::<()>();
        let writer = {
            let db = db.clone();
            std::thread::spawn(move || {
                db.write(|_| {
                    held.send(()).unwrap();
                    released.recv().unwrap();
                    Ok(())
                })
                .unwrap();
            })
        };
        ready.recv().unwrap();
        let options = CompactOptions {
            writer_patience: Duration::from_millis(50),
            ..CompactOptions::default()
        };
        assert!(matches!(db.compact_with(&options), Err(CoreError::Busy)));
        assert_eq!(main_file(dir.path()), size);
        release.send(()).unwrap();
        writer.join().unwrap();
        // L'écrivain rendu, le compactage passe.
        assert!(db.compact_with(&options).unwrap().after < size);
    }

    #[test]
    fn missing_room_on_the_disk_refuses_before_anything_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        let files = || ["notylus.db", "notylus.db-wal"].map(|name| std::fs::read(dir.path().join(name)).unwrap());
        let untouched = files();
        let asked = std::cell::RefCell::new(Vec::new());
        let free_space = |dir: &Path| {
            asked.borrow_mut().push(dir.to_owned());
            Ok(3 * 1024 * 1024)
        };
        let options = CompactOptions {
            free_space: &free_space,
            ..CompactOptions::default()
        };
        // Cinq pages de 0,36 Mo restent : il en faut le double, plus la marge.
        let Err(CoreError::DiskSpace { needed, available }) = db.compact_with(&options) else {
            panic!("le compactage devait être refusé");
        };
        assert_eq!(available, 3 * 1024 * 1024);
        assert!(needed > 4_000_000 && needed < 8_000_000, "{needed}");
        assert_eq!(asked.borrow()[0], dir.path());
        assert!(files() == untouched, "aucun des deux fichiers n'a changé");
        // Avec la place qu'il faut, il passe.
        let roomy = |_: &Path| Ok(needed);
        let options = CompactOptions {
            free_space: &roomy,
            ..CompactOptions::default()
        };
        assert!(db.compact_with(&options).is_ok());
    }

    /// Une base abîmée n'est pas compactée : rien n'est écrit, et l'erreur dit ce qui ne va pas.
    #[test]
    fn a_damaged_base_is_refused_and_left_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let db = Database::open(&path, 0).unwrap();
            let blob = base64::engine::general_purpose::STANDARD.encode(noise(600_000, 7));
            db.write(|s| s.set_setting("essai.lourd", &json!(blob))).unwrap();
        }
        // Fermée, la base tient en un fichier. Une page du milieu du réglage est écrasée.
        let mut bytes = std::fs::read(&path).unwrap();
        let middle = bytes.len() / 2 / 4096 * 4096;
        bytes[middle..middle + 4096].fill(0xFF);
        std::fs::write(&path, &bytes).unwrap();

        let db = Database::open(&path, 0).unwrap();
        let error = db.compact().unwrap_err();
        assert!(matches!(error, CoreError::Damaged(_)), "{error}");
        drop(db);
        assert!(std::fs::read(&path).unwrap() == bytes, "le fichier n'a pas changé");
    }

    /// Reconstruction interrompue en cours de route : la base reste comme elle était.
    #[test]
    fn an_interrupted_compaction_leaves_the_base_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let seen = db.read(|s| Ok(everything(s))).unwrap();
        let size = main_file(dir.path());
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let interrupter = std::cell::RefCell::new(None);
        let before_vacuum = |conn: &Connection| {
            let handle = conn.get_interrupt_handle();
            let stop = stop.clone();
            let (started, running) = mpsc::channel();
            // Interrompt sans relâche : sans effet tant que rien ne s'exécute, l'appel arrête
            // `VACUUM` dès qu'il a commencé.
            *interrupter.borrow_mut() = Some(std::thread::spawn(move || {
                while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                    handle.interrupt();
                    let _ = started.send(());
                }
            }));
            running.recv().unwrap();
        };
        let options = CompactOptions {
            before_copy: Some(&before_vacuum),
            ..CompactOptions::default()
        };
        let error = db.compact_with(&options).unwrap_err();
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        interrupter.take().unwrap().join().unwrap();
        assert!(matches!(error, CoreError::Database(_)), "{error}");
        assert_eq!(main_file(dir.path()), size);
        assert_eq!(db.read(|s| Ok(everything(s))).unwrap(), seen);
        db.write(|s| check_integrity(&s.conn)).unwrap();
        // Relancé, il va au bout.
        let done = db.compact().unwrap();
        assert!(done.after < done.before);
        assert_eq!(db.read(|s| Ok(everything(s))).unwrap(), seen);
    }

    /// Une lecture en cours pendant le compactage garde l'état qu'elle lisait ; le fichier ne
    /// maigrit qu'une fois cette lecture finie, et le compte rendu le dit.
    #[test]
    fn a_read_in_progress_keeps_its_state_and_delays_the_room_given_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let size = main_file(dir.path());
        let reader = Connection::open(&path).unwrap();
        let pages = |conn: &Connection| -> (i64, i64) {
            conn.query_row("SELECT count(*), sum(length(content)) FROM pages", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap()
        };
        reader.execute_batch("BEGIN").unwrap();
        let read = pages(&reader);
        assert_eq!(read.0, 5);
        let options = CompactOptions {
            checkpoint_patience: Duration::from_millis(100),
            ..CompactOptions::default()
        };

        let done = db.compact_with(&options).unwrap();

        assert!(done.pending, "{done:?}");
        assert_eq!(main_file(dir.path()), size, "l'ancien fichier est encore entier");
        assert!(done.after > size, "le journal porte la base reconstruite : {done:?}");
        // Une page écrite après le compactage : la lecture en cours ne la voit pas, une autre si.
        db.write(|s| Ok(document(s, "Après", json!({ "type": "doc", "content": [] }))))
            .unwrap();
        assert_eq!(pages(&reader), read);
        assert_eq!(db.read(|s| Ok(s.list_pages()?.len())).unwrap(), 6);
        reader.execute_batch("COMMIT").unwrap();
        // La lecture finie, relancer rend la place.
        let done = db.compact_with(&options).unwrap();
        assert!(!done.pending && done.after < size, "{done:?}");
        assert_eq!(main_file(dir.path()), done.after);
    }

    /// La copie reconstruite ne passe pas son contrôle : la base n'a pas été touchée, la copie
    /// est retirée, l'erreur dit ce que SQLite a relevé.
    #[test]
    fn a_copy_that_fails_its_check_leaves_the_base_as_it_was() {
        let dir = tempfile::tempdir().unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let seen = db.read(|s| Ok(everything(s))).unwrap();
        let untouched = std::fs::read(dir.path().join("notylus.db")).unwrap();
        let damage = |copy: &Path| {
            // Une page de l'image de la deuxième page, écrasée dans la copie.
            let mut bytes = std::fs::read(copy).unwrap();
            let middle = bytes.len() / 3 / 4096 * 4096;
            bytes[middle..middle + 4096].fill(0xA5);
            std::fs::write(copy, bytes).unwrap();
        };
        let options = CompactOptions {
            after_copy: Some(&damage),
            ..CompactOptions::default()
        };
        let error = db.compact_with(&options).unwrap_err();
        assert!(matches!(error, CoreError::Damaged(_)), "{error}");
        assert!(std::fs::read(dir.path().join("notylus.db")).unwrap() == untouched);
        assert!(!compact_copy(&dir.path().join("notylus.db")).exists());
        assert_eq!(db.read(|s| Ok(everything(s))).unwrap(), seen);
        db.write(|s| check_integrity(&s.conn)).unwrap();
    }

    /// Un autre processus écrit pendant la reconstruction : la copie est périmée, elle ne remplace
    /// rien, et ce qu'il a écrit reste.
    #[test]
    fn a_write_from_another_process_during_the_copy_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        let other = |_: &Path| {
            let conn = Connection::open(&path).unwrap();
            conn.execute("INSERT INTO settings (key, value) VALUES ('autre', '\"écrit\"')", [])
                .unwrap();
        };
        let options = CompactOptions {
            after_copy: Some(&other),
            ..CompactOptions::default()
        };
        assert!(matches!(db.compact_with(&options), Err(CoreError::Busy)));
        assert_eq!(db.read(|s| s.get_setting("autre")).unwrap(), Some(json!("écrit")));
        assert!(!compact_copy(&path).exists());
        // Relancé, il compacte, et l'écriture est toujours là.
        db.compact().unwrap();
        assert_eq!(db.read(|s| s.get_setting("autre")).unwrap(), Some(json!("écrit")));
    }

    #[test]
    fn a_copy_left_by_a_stopped_compaction_is_removed_at_the_next_opening() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        drop(Database::open(&path, 0).unwrap());
        std::fs::write(compact_copy(&path), b"reste d'un compactage").unwrap();
        let _db = Database::open(&path, 0).unwrap();
        assert!(!compact_copy(&path).exists());
    }

    #[test]
    fn a_base_in_memory_compacts_without_a_file() {
        let db = Database::open_in_memory().unwrap();
        db.write(|s| s.set_setting("essai", &json!("x".repeat(200_000))))
            .unwrap();
        db.write(|s| s.set_setting("essai", &json!(null))).unwrap();
        let done = db.compact().unwrap();
        assert!(done.after < done.before && !done.pending, "{done:?}");
    }
}
