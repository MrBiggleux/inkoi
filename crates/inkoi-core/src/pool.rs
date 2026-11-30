//! Pool de connexions SQLite (#95) : un écrivain, plusieurs lecteurs.
//!
//! En WAL, une lecture ne bloque pas une écriture et réciproquement. Les écritures passent par une
//! seule connexion (SQLite n'en accepte qu'une à la fois de toute façon), derrière un verrou ; les
//! lectures prennent un lecteur libre. Ouvrir un document pendant qu'une synchronisation applique
//! ses pages n'attend donc plus la fin de celle-ci.
//!
//! Une lecture qui tombe sur un contenu illisible est refaite par l'écrivain, seul à pouvoir le
//! mettre en quarantaine (`SqliteStore::get_page`).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, MutexGuard, TryLockError};
use std::time::{Duration, Instant};

use crate::error::{CoreError, Result};
use crate::store::SqliteStore;

/// Nombre de lecteurs par défaut : assez pour l'interface, la synchronisation et un export.
pub const DEFAULT_READERS: usize = 4;

pub struct Database {
    writer: Mutex<SqliteStore>,
    readers: Vec<Mutex<SqliteStore>>,
    next: AtomicUsize,
    path: Option<PathBuf>,
}

impl Database {
    /// Ouvre la base (l'écrivain la migre d'abord), puis `readers` connexions de lecture.
    pub fn open(path: impl AsRef<Path>, readers: usize) -> Result<Self> {
        let path = path.as_ref();
        // Copie laissée par un compactage interrompu (`storage.rs`) : la base n'en dépend pas.
        crate::storage::remove_leftover_copy(path);
        let writer = SqliteStore::open(path)?;
        // Les lecteurs voient les clés du journal ouvertes par l'écrivain (#111).
        let readers = (0..readers)
            .map(|_| {
                let mut reader = SqliteStore::open_reader(path)?;
                reader.share_journal(&writer);
                Ok(Mutex::new(reader))
            })
            .collect::<Result<_>>()?;
        Ok(Self {
            writer: Mutex::new(writer),
            readers,
            next: AtomicUsize::new(0),
            path: Some(path.to_owned()),
        })
    }

    /// Base en mémoire (tests) : sans lecteur, tout passe par l'écrivain.
    pub fn open_in_memory() -> Result<Self> {
        Ok(Self::from_store(SqliteStore::open_in_memory()?))
    }

    /// Enveloppe une connexion déjà ouverte, sans lecteur.
    pub fn from_store(store: SqliteStore) -> Self {
        Self {
            writer: Mutex::new(store),
            readers: Vec::new(),
            next: AtomicUsize::new(0),
            path: None,
        }
    }

    /// Fichier de la base (`None` en mémoire).
    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Nombre de connexions de lecture.
    pub fn readers(&self) -> usize {
        self.readers.len()
    }

    /// La connexion d'écriture, pour ce qui gère son verrou lui-même (synchronisation).
    pub fn writer(&self) -> &Mutex<SqliteStore> {
        &self.writer
    }

    /// L'écrivain s'il se libère avant `patience`, `None` sinon : pour une opération qui ne doit
    /// pas attendre derrière une longue écriture (compactage, `storage.rs`). Un enregistrement
    /// ordinaire rend l'écrivain en quelques millisecondes ; un import ou une page que l'on allège
    /// le gardent bien plus longtemps.
    pub fn writer_within(&self, patience: Duration) -> Result<Option<MutexGuard<'_, SqliteStore>>> {
        let deadline = Instant::now() + patience;
        loop {
            match self.writer.try_lock() {
                Ok(guard) => return Ok(Some(guard)),
                Err(TryLockError::Poisoned(_)) => return Err(CoreError::Unavailable),
                Err(TryLockError::WouldBlock) if Instant::now() >= deadline => return Ok(None),
                Err(TryLockError::WouldBlock) => std::thread::sleep(Duration::from_millis(10)),
            }
        }
    }

    /// Exécute une écriture (ou une lecture qui doit voir l'état le plus récent, ou écrire en passant).
    pub fn write<T>(&self, f: impl FnOnce(&SqliteStore) -> Result<T>) -> Result<T> {
        let store = self.writer.lock().map_err(|_| CoreError::Unavailable)?;
        f(&store)
    }

    /// Exécute une lecture sur un lecteur libre (sans lecteur : sur l'écrivain). Un contenu
    /// illisible fait refaire la lecture par l'écrivain, qui le met en quarantaine.
    pub fn read<T>(&self, f: impl Fn(&SqliteStore) -> Result<T>) -> Result<T> {
        self.read_or_retry(f, |e| matches!(e, CoreError::CorruptContent(_)))
    }

    /// Comme [`Database::read`], pour une fonction à l'erreur propre : `retry` dit quand la
    /// refaire sur l'écrivain.
    pub fn read_or_retry<T, E: From<CoreError>>(
        &self,
        f: impl Fn(&SqliteStore) -> std::result::Result<T, E>,
        retry: impl Fn(&E) -> bool,
    ) -> std::result::Result<T, E> {
        let on_writer = || -> std::result::Result<T, E> {
            let store = self.writer.lock().map_err(|_| CoreError::Unavailable)?;
            f(&store)
        };
        let Some(reader) = self.reader()? else {
            return on_writer();
        };
        match f(&reader) {
            Err(e) if retry(&e) => {
                drop(reader);
                on_writer()
            }
            other => other,
        }
    }

    /// Un lecteur libre, sinon le suivant dans l'ordre (attente).
    fn reader(&self) -> Result<Option<MutexGuard<'_, SqliteStore>>> {
        let count = self.readers.len();
        if count == 0 {
            return Ok(None);
        }
        let start = self.next.fetch_add(1, Ordering::Relaxed);
        for offset in 0..count {
            match self.readers[(start + offset) % count].try_lock() {
                Ok(guard) => return Ok(Some(guard)),
                Err(TryLockError::WouldBlock) => continue,
                Err(TryLockError::Poisoned(_)) => continue,
            }
        }
        self.readers[start % count]
            .lock()
            .map(Some)
            .map_err(|_| CoreError::Unavailable)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageKind, PagePatch};
    use serde_json::json;
    use std::sync::{mpsc, Arc};

    fn new_page(title: &str) -> NewPage {
        NewPage {
            parent_id: None,
            title: title.into(),
            icon: None,
            kind: PageKind::Document,
        }
    }

    #[test]
    fn readers_see_committed_writes_and_cannot_write() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().join("notylus.db"), 2).unwrap();
        let page = db.write(|s| s.create_page(new_page("Lue"))).unwrap();
        assert_eq!(db.read(|s| s.get_page(&page.id)).unwrap().title, "Lue");
        assert!(db.read(|s| Ok(s.is_reader())).unwrap());
        let error = db.read(|s| s.create_page(new_page("Refusée"))).unwrap_err();
        assert!(matches!(error, CoreError::Database(_)), "{error}");
        assert_eq!(db.read(|s| s.list_pages()).unwrap().len(), 1);
    }

    #[test]
    fn reads_do_not_wait_for_a_long_write() {
        let dir = tempfile::tempdir().unwrap();
        let db = Arc::new(Database::open(dir.path().join("notylus.db"), 2).unwrap());
        let page = db.write(|s| s.create_page(new_page("Pendant"))).unwrap();

        // Une écriture garde le verrou de l'écrivain, transaction ouverte, 300 ms.
        let (started, ready) = mpsc::channel();
        let writer = {
            let db = db.clone();
            let id = page.id.clone();
            std::thread::spawn(move || {
                db.write(|s| {
                    s.transaction(|s| {
                        s.update_page(
                            &id,
                            PagePatch {
                                title: Some("Après".into()),
                                ..Default::default()
                            },
                        )?;
                        started.send(()).unwrap();
                        std::thread::sleep(Duration::from_millis(300));
                        Ok(())
                    })
                })
                .unwrap();
            })
        };
        ready.recv().unwrap();
        let begin = Instant::now();
        // Le lecteur voit l'état d'avant la transaction, tout de suite.
        assert_eq!(db.read(|s| s.get_page(&page.id)).unwrap().title, "Pendant");
        assert!(begin.elapsed() < Duration::from_millis(150), "{:?}", begin.elapsed());
        writer.join().unwrap();
        assert_eq!(db.read(|s| s.get_page(&page.id)).unwrap().title, "Après");
    }

    #[test]
    fn corrupt_content_is_quarantined_by_the_writer() {
        let dir = tempfile::tempdir().unwrap();
        let db = Database::open(dir.path().join("notylus.db"), 1).unwrap();
        let page = db
            .write(|s| {
                let page = s.create_page(new_page("Abîmée"))?;
                s.update_page(
                    &page.id,
                    PagePatch {
                        content: Some(json!({ "type": "doc" })),
                        ..Default::default()
                    },
                )?;
                s.corrupt_content_for_tests(&page.id);
                Ok(page)
            })
            .unwrap();
        let error = db.read(|s| s.get_page(&page.id)).unwrap_err();
        assert!(matches!(error, CoreError::CorruptContent(_)));
        assert_eq!(db.read(|s| s.quarantined()).unwrap().len(), 1);
    }

    #[test]
    fn in_memory_database_reads_through_the_writer() {
        let db = Database::open_in_memory().unwrap();
        assert_eq!(db.readers(), 0);
        let page = db.write(|s| s.create_page(new_page("Mémoire"))).unwrap();
        assert_eq!(db.read(|s| s.get_page(&page.id)).unwrap().title, "Mémoire");
        assert!(!db.read(|s| Ok(s.is_reader())).unwrap());
    }
}
