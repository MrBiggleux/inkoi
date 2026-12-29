//! Place prise sur le disque et compactage de la base à la demande (M2.1).
//!
//! SQLite ne rend jamais seul la place qu'une suppression libère : les pages libres restent dans
//! le fichier, réutilisées par les écritures suivantes. Le compactage reconstruit la base sans
//! elles. L'application ne le lance que sur demande (Réglages › Données).
//!
//! **Déroulé** (`SqliteStore::compact`), écrivain tenu de bout en bout :
//! 1. contrôle d'intégrité de la base : abîmée, elle n'est pas touchée ;
//! 2. place libre vérifiée, journal d'écriture vidé ; une connexion témoin note la version de la
//!    base (`PRAGMA data_version`) ;
//! 3. `VACUUM INTO` : la base reconstruite s'écrit dans une copie voisine (`notylus.db-compact`) ;
//! 4. contrôle d'intégrité de cette copie : la base n'a pas encore changé, un échec la laisse
//!    telle quelle ;
//! 5. la base est verrouillée en écriture (premier pas de l'API de sauvegarde de SQLite, qui ne
//!    copie encore rien) ; si la connexion témoin dit qu'une autre connexion a écrit depuis le 2,
//!    la copie est périmée et la recopie est abandonnée (`Busy`), l'écriture reste. Verrouillée,
//!    la base ne reçoit plus aucune autre écriture : il n'y a pas de moment entre le contrôle et
//!    la recopie où une écriture passerait sans être vue ;
//! 6. la copie remplace le contenu de la base, en une seule transaction d'écriture, à travers
//!    l'écrivain : aucune connexion n'est fermée, aucun fichier n'est échangé ;
//! 7. copie retirée ; point de contrôle complet (`TRUNCATE`) : le journal est recopié dans le
//!    fichier, qui est ramené à sa nouvelle taille, puis vidé (en échec ou retenu par une
//!    lecture : `pending`, la base est compactée quand même) ; contrôle rapide de la base. À ce
//!    stade la base est déjà remplacée : une anomalie relevée par le contrôle est
//!    `DamagedAfterCompaction`, qui ne dit pas « rien n'a été modifié » ; une erreur qui empêche
//!    le contrôle (interruption, entrée-sortie) ne dit rien de la base, elle est rendue dans le
//!    compte rendu (`unchecked`).
//!
//! Aujourd'hui aucun autre processus n'écrit dans la base (`inkoi --mcp` l'ouvre en lecture
//! seule, une seule instance de l'application) : le 5 protège d'un changement futur, il ne
//! corrige pas un défaut constaté.
//!
//! Un `VACUUM` en place serait atomique lui aussi, mais son résultat ne se contrôle qu'une fois
//! validé : un contrôle en échec ne pourrait plus rendre la base d'avant. Échanger les fichiers
//! demanderait de fermer toutes les connexions, celles d'un autre processus comprises
//! (`inkoi --mcp` lit la même base) : c'est le chemin connu vers une base abîmée.
//!
//! **Arrêt brutal** : jusqu'au 6, la base n'a pas changé ; le 6 est une transaction (ses pages
//! dans le journal ne comptent qu'une fois validées) ; le 7 se rejoue à l'ouverture. Une copie
//! laissée par un arrêt est retirée à l'ouverture suivante (essai `tests/compact_kill.rs`).
//!
//! **Pas de sauvegarde avant.** Les sauvegardes de `store.rs` protègent d'une migration, qui
//! transforme les données avec notre code. Le compactage ne lit ni ne transforme aucun contenu :
//! SQLite recopie les enregistrements tels quels, et la base n'est remplacée que par une copie
//! contrôlée, en une transaction. Une sauvegarde de plus ajouterait une troisième fois la taille
//! de la base au moment précis où l'on manque de place, sans rien garantir de plus.
//!
//! **Disque plein** pendant la reconstruction ou la recopie : `DiskSpace`, comme le refus du 2, la
//! base reste comme elle était. La place libre lue est celle que donne le système (`statvfs`
//! sous macOS et Linux) : sous APFS, elle ne compte pas la place « purgeable » que le Finder
//! ajoute à la place disponible.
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
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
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
    /// Index dérivés dont le rattrapage a échoué à l'ouverture (`pending_catch_ups`) : refaits au
    /// lancement suivant. Vide d'ordinaire.
    pub pending_indexes: Vec<String>,
}

/// Compte rendu d'un compactage : taille de la base (journal compris) avant et après.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Compaction {
    #[cfg_attr(test, ts(type = "number"))]
    pub before: u64,
    #[cfg_attr(test, ts(type = "number"))]
    pub after: u64,
    /// La base est compactée, mais l'ancien fichier n'est pas encore rendu au disque : une
    /// lecture en cours le retient, ou le point de contrôle a échoué (`after` compte l'ancien
    /// fichier et le journal).
    pub pending: bool,
    /// La base est compactée, mais son contrôle rapide n'a pas pu se faire (erreur passagère, qui
    /// ne dit rien de la base) : ce qui l'en a empêché.
    pub unchecked: Option<String>,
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

/// Accroche d'essai qui peut faire échouer l'étape où elle est appelée.
pub type FallibleHook<'a> = dyn Fn(&Path) -> rusqlite::Result<()> + 'a;

/// Réglages d'un compactage : ceux de l'application par défaut, d'autres dans les essais.
pub struct CompactOptions<'a> {
    pub writer_patience: Duration,
    pub checkpoint_patience: Duration,
    /// Place libre du volume qui porte ce dossier, en octets.
    pub free_space: &'a dyn Fn(&Path) -> std::io::Result<u64>,
    /// Appelée juste avant la reconstruction, tous les contrôles passés (essais d'interruption).
    pub before_copy: Option<&'a dyn Fn(&mut Connection)>,
    /// Appelée avec la copie reconstruite, avant qu'elle ne soit contrôlée (essais).
    pub after_copy: Option<&'a dyn Fn(&Path)>,
    /// Appelée juste avant que la base ne soit verrouillée pour la recopie ; une erreur rendue
    /// est celle de la recopie (essais).
    pub before_lock: Option<&'a FallibleHook<'a>>,
    /// Appelée une fois la base verrouillée, avant la recopie (essais).
    pub locked: Option<&'a dyn Fn(&Path)>,
    /// Appelée au moment où `data_version` est relu, dans le même bloc (essais).
    pub checking: Option<&'a dyn Fn(&Path)>,
    /// Appelée sur l'écrivain une fois la recopie validée, avant le point de contrôle (essais).
    pub after_replace: Option<&'a dyn Fn(&mut Connection)>,
}

impl Default for CompactOptions<'_> {
    fn default() -> Self {
        Self {
            writer_patience: WRITER_PATIENCE,
            checkpoint_patience: CHECKPOINT_PATIENCE,
            free_space: &|dir| fs4::available_space(dir),
            before_copy: None,
            after_copy: None,
            before_lock: None,
            locked: None,
            checking: None,
            after_replace: None,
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
            pending_indexes: self.read(|s| s.pending_catch_ups())?,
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
                unchecked: None,
            });
        };
        let copy = compact_copy(path);
        let (pages, free, page_size) = page_counts(&self.conn)?;
        let needed = room_needed((pages - free.min(pages)) * page_size);
        check_room(path, needed, options.free_space)?;
        // Le journal vidé d'abord : la recopie le remplit depuis son début, sans s'ajouter à ce
        // qu'il portait. Retenu par une lecture en cours, il le sera après.
        let _ = checkpoint(&self.conn, Duration::ZERO);
        // Un disque plein se dit avec la place libre lue tant que la copie est là : après son
        // retrait, il y en aurait davantage que ce qui manquait.
        let replaced = self
            .replace_with_copy(path, &copy, options)
            .map_err(|error| match error {
                CoreError::Database(error) => storage_error(error, needed, path, options.free_space),
                other => other,
            });
        let _ = std::fs::remove_file(&copy);
        replaced?;
        // Ici la base est remplacée : plus rien ne peut la rendre telle qu'avant, et une erreur
        // ne peut plus dire « rien n'a été modifié ».
        if let Some(hook) = options.after_replace {
            hook(&mut self.conn);
        }
        // La base compactée est dans le journal : ce point de contrôle la recopie dans le
        // fichier, le ramène à sa nouvelle taille et vide le journal. S'il échoue, la base est
        // compactée quand même, et la place sera rendue par un point de contrôle suivant.
        let pending = !checkpoint(&self.conn, options.checkpoint_patience).unwrap_or(false);
        // Seule une anomalie relevée par le contrôle est `DamagedAfterCompaction` ; une erreur qui
        // l'empêche de se faire (interruption, entrée-sortie passagère) ne dit rien de la base :
        // le compte rendu la nomme, et le compactage suivant contrôlera la base d'abord.
        let unchecked = match quick_check(&self.conn) {
            Ok(()) => None,
            Err(CoreError::Damaged(found)) => return Err(CoreError::DamagedAfterCompaction(found)),
            Err(other) => Some(other.to_string()),
        };
        Ok(Compaction {
            before,
            after: size(self)?,
            pending,
            unchecked,
        })
    }

    /// Reconstruit la base dans `copy`, la contrôle, puis en recopie le contenu dans la base, en
    /// une transaction. Rien n'est écrit dans la base avant que la copie n'ait passé son contrôle.
    ///
    /// Une autre connexion qui écrirait pendant la reconstruction rendrait la copie périmée :
    /// l'écrivain est tenu, mais un autre processus pourrait écrire. La base est donc d'abord
    /// verrouillée en écriture (premier pas de la recopie, qui ne copie encore rien), et c'est
    /// alors seulement qu'une connexion témoin, ouverte avant la reconstruction, dit si quelqu'un
    /// a écrit depuis (`data_version`). Une fois la base verrouillée, plus personne ne peut y
    /// écrire : toute écriture validée avant est vue, et la recopie est abandonnée.
    fn replace_with_copy(&mut self, path: &Path, copy: &Path, options: &CompactOptions) -> Result<()> {
        let _ = std::fs::remove_file(copy);
        let target = copy
            .to_str()
            .ok_or_else(|| CoreError::Damaged("chemin de la base non UTF-8".into()))?;
        let watch = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let version = data_version(&watch)?;
        if let Some(hook) = options.before_copy {
            hook(&mut self.conn);
        }
        self.conn.execute("VACUUM INTO ?1", [target]).map_err(damaged)?;
        if let Some(hook) = options.after_copy {
            hook(copy);
        }
        let source = Connection::open_with_flags(copy, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        check_integrity(&source)?;
        if let Some(hook) = options.before_lock {
            hook(copy)?;
        }
        // Abandonnée sans avoir fini (`Backup` lâché), la recopie annule sa transaction : la base
        // reste comme elle était.
        let backup = Backup::new(&source, &mut self.conn)?;
        match backup.step(0)? {
            StepResult::More => {}
            // Un autre processus tient la base : refus.
            _ => return Err(CoreError::Busy),
        }
        if let Some(hook) = options.locked {
            hook(copy);
        }
        let changed = {
            if let Some(hook) = options.checking {
                hook(copy);
            }
            data_version(&watch)? != version
        };
        if changed {
            return Err(CoreError::Busy);
        }
        // Toutes les pages en un pas : une seule transaction d'écriture, que les lecteurs ne
        // voient qu'une fois validée.
        match backup.step(-1)? {
            StepResult::Done => Ok(()),
            _ => Err(CoreError::Busy),
        }
    }
}

/// Une erreur de SQLite pendant la reconstruction ou la recopie : un disque plein est la place
/// qui manque (`DiskSpace`, avec la place libre lue à ce moment), une base abîmée `Damaged`.
fn storage_error(
    error: rusqlite::Error,
    needed: u64,
    database: &Path,
    free_space: &dyn Fn(&Path) -> std::io::Result<u64>,
) -> CoreError {
    match &error {
        rusqlite::Error::SqliteFailure(failure, _) if failure.code == rusqlite::ErrorCode::DiskFull => {
            let available = free_space(folder_of(database)).unwrap_or(0);
            CoreError::DiskSpace { needed, available }
        }
        _ => damaged(error),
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
    let mut statement = conn.prepare(pragma).map_err(damaged)?;
    let rows = statement.query_map([], |r| r.get::<_, String>(0)).map_err(damaged)?;
    let mut found = Vec::new();
    for row in rows {
        match row.map_err(damaged) {
            Ok(line) => found.push(line),
            // SQLite peut nommer une anomalie, puis buter sur elle : ce qu'il a déjà dit est gardé,
            // plus précis que « database disk image is malformed ».
            Err(CoreError::Damaged(error)) => {
                found.push(error);
                break;
            }
            Err(error) => return Err(error),
        }
    }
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

/// Vérifie qu'il reste `needed` octets libres (`room_needed`) dans le dossier de la base.
///
/// Avant de rendre quoi que ce soit, le compactage écrit la base reconstruite deux fois, dans le
/// dossier de la base : la copie, puis sa recopie dans le journal d'écriture. Une place libre que
/// le système ne sait pas dire ne bloque pas : SQLite échoue alors proprement si elle manque, et
/// la base reste comme elle était.
fn check_room(database: &Path, needed: u64, free_space: &dyn Fn(&Path) -> std::io::Result<u64>) -> Result<()> {
    match free_space(folder_of(database)) {
        Ok(available) if available < needed => Err(CoreError::DiskSpace { needed, available }),
        _ => Ok(()),
    }
}

/// Place à prévoir pour une base dont `live` octets sont occupés : la copie, puis sa recopie
/// dans le journal, chacune avec 10 % de marge, plus 1 Mio.
fn room_needed(live: u64) -> u64 {
    2 * (live + live / 10) + SPACE_MARGIN
}

/// Dossier de la base (`.` pour un chemin sans dossier).
fn folder_of(database: &Path) -> &Path {
    database
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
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

    /// Interrompt les instructions de cette connexion tant que `when` répond vrai, depuis SQLite
    /// lui-même : son gestionnaire de progression, appelé à chaque pas de sa machine, rend la
    /// même erreur (`SQLITE_INTERRUPT`) qu'un appel à `interrupt()`.
    ///
    /// Un fil qui appelle `interrupt()` en boucle est une course : SQLite oublie l'interruption
    /// à chaque instruction qu'il commence, elle ne compte que si elle tombe pendant
    /// l'instruction visée, et sur une machine chargée le fil peut ne pas avoir la main à ce
    /// moment-là.
    fn interrupt_while(conn: &mut Connection, when: impl FnMut() -> bool + Send + 'static) {
        conn.progress_handler(1, Some(when)).unwrap();
    }

    fn stop_interrupting(db: &Database) {
        let mut writer = db.writer().lock().unwrap();
        writer.conn.progress_handler(0, None::<fn() -> bool>).unwrap();
    }

    fn interrupted(error: &CoreError) -> bool {
        matches!(
            error,
            CoreError::Database(rusqlite::Error::SqliteFailure(failure, _))
                if failure.code == rusqlite::ErrorCode::OperationInterrupted
        )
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
        let before_vacuum = |_: &mut Connection| journal.set(file_size(&wal));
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
        assert!(!compact_copy(&dir.path().join("notylus.db")).exists(), "copie retirée");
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
        let live = db
            .write(|s| page_counts(&s.conn))
            .map(|(pages, free, size)| (pages - free) * size)
            .unwrap();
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
        // La copie, puis sa recopie dans le journal : deux fois les données, 10 % de marge chaque
        // fois, plus 1 Mio.
        assert_eq!(needed, 2 * (live + live / 10) + 1024 * 1024);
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
        let copy = compact_copy(&dir.path().join("notylus.db"));
        // Interrompue dès que la copie existe : `VACUUM` a commencé, il s'arrête en cours de route.
        let before_vacuum = |conn: &mut Connection| {
            let copy = copy.clone();
            interrupt_while(conn, move || copy.exists());
        };
        let options = CompactOptions {
            before_copy: Some(&before_vacuum),
            ..CompactOptions::default()
        };
        let error = db.compact_with(&options).unwrap_err();
        stop_interrupting(&db);
        assert!(interrupted(&error), "{error}");
        assert!(!copy.exists());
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

    /// Une écriture validée par une autre connexion juste avant le verrouillage de la base : la
    /// copie, périmée, ne la recouvre pas (relecture de la PR 509).
    #[test]
    fn a_write_just_before_the_lock_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        let other = |_: &Path| {
            let conn = Connection::open(&path).unwrap();
            conn.execute("INSERT INTO settings (key, value) VALUES ('course', '\"gardée\"')", [])
                .map(|_| ())
        };
        let options = CompactOptions {
            before_lock: Some(&other),
            ..CompactOptions::default()
        };
        assert!(matches!(db.compact_with(&options), Err(CoreError::Busy)));
        assert_eq!(db.read(|s| s.get_setting("course")).unwrap(), Some(json!("gardée")));
        assert!(!compact_copy(&path).exists());
        db.write(|s| check_integrity(&s.conn)).unwrap();
    }

    /// La base est verrouillée **avant** que `data_version` ne soit relu : au moment du contrôle,
    /// aucune autre connexion ne peut plus écrire. Dans l'ordre inverse, une écriture validée
    /// entre le contrôle et le verrou serait recouverte par la recopie, sans erreur (relecture de
    /// la PR 513).
    #[test]
    fn the_base_is_locked_before_the_version_is_checked() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        let events = std::cell::RefCell::new(Vec::new());
        let locked = |_: &Path| events.borrow_mut().push("verrou");
        let checking = |_: &Path| {
            events.borrow_mut().push("contrôle");
            let conn = Connection::open(&path).unwrap();
            conn.busy_timeout(Duration::ZERO).unwrap();
            let tried = conn.execute("INSERT INTO settings (key, value) VALUES ('tard', '1')", []);
            events.borrow_mut().push(match tried {
                Err(rusqlite::Error::SqliteFailure(ref e, _)) if e.code == rusqlite::ErrorCode::DatabaseBusy => {
                    "écriture refusée"
                }
                _ => "écriture passée",
            });
        };
        let options = CompactOptions {
            locked: Some(&locked),
            checking: Some(&checking),
            ..CompactOptions::default()
        };
        let done = db.compact_with(&options);
        assert_eq!(*events.borrow(), ["verrou", "contrôle", "écriture refusée"]);
        assert!(done.unwrap().after > 0);
        assert_eq!(db.read(|s| s.get_setting("tard")).unwrap(), None);
    }

    /// Disque plein pendant la recopie, dans le vrai déroulé : `DiskSpace`, avec la place libre
    /// lue tant que la copie est encore là (après son retrait, le message dirait plus de place
    /// qu'il n'y en avait), copie retirée, base telle qu'avant.
    #[test]
    fn a_full_disk_during_the_replacement_is_missing_room() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let untouched = std::fs::read(&path).unwrap();
        let copy = compact_copy(&path);
        let free_space = |_: &Path| Ok(if copy.exists() { 1000 } else { u64::MAX / 4 });
        let full = |_: &Path| {
            Err(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
                Some("database or disk is full".into()),
            ))
        };
        let options = CompactOptions {
            free_space: &free_space,
            before_lock: Some(&full),
            ..CompactOptions::default()
        };
        let result = db.compact_with(&options);
        assert!(
            matches!(result, Err(CoreError::DiskSpace { available: 1000, .. })),
            "{result:?}"
        );
        assert!(!copy.exists());
        assert!(std::fs::read(&path).unwrap() == untouched);
    }

    /// Après la recopie, une erreur passagère (ici une interruption) empêche le point de contrôle
    /// et le contrôle rapide : la base est compactée, le compte rendu le dit (`pending`,
    /// `unchecked`) au lieu d'annoncer une anomalie que rien n'a relevée.
    #[test]
    fn a_transient_error_after_the_replacement_is_not_an_anomaly() {
        let dir = tempfile::tempdir().unwrap();
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        let interrupt = |conn: &mut Connection| interrupt_while(conn, || true);
        let options = CompactOptions {
            after_replace: Some(&interrupt),
            ..CompactOptions::default()
        };
        let done = db.compact_with(&options);
        stop_interrupting(&db);
        let done = done.unwrap();
        assert!(done.pending, "{done:?}");
        assert!(
            done.unchecked.as_deref().is_some_and(|why| why.contains("interrupt")),
            "{done:?}"
        );
        // Le compactage suivant contrôle d'abord la base, puis rend la place.
        let again = db.compact().unwrap();
        assert!(!again.pending && again.unchecked.is_none(), "{again:?}");
        db.write(|s| check_integrity(&s.conn)).unwrap();
    }

    /// Le contrôle rapide de la base compactée échoue : la base est déjà remplacée, l'erreur le
    /// dit (elle ne dit pas « rien n'a été modifié »), avec les tailles d'avant et d'après.
    #[test]
    fn a_failed_check_after_the_replacement_says_the_base_was_compacted() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let (db, ids) = heavy_base(dir.path());
        db.write(|s| s.delete_page(&ids[0])).unwrap();
        settle(&db);
        let size = main_file(dir.path());
        let damage = |conn: &mut Connection| {
            // Base recopiée dans le fichier, journal vide : une page du fichier est écrasée, puis
            // l'écrivain oublie les pages qu'il gardait en mémoire et doit relire le fichier.
            assert!(checkpoint(conn, BUSY_TIMEOUT).unwrap());
            let mut bytes = std::fs::read(&path).unwrap();
            let middle = bytes.len() / 2 / 4096 * 4096;
            bytes[middle..middle + 4096].fill(0x5A);
            std::fs::write(&path, bytes).unwrap();
            conn.execute_batch("PRAGMA shrink_memory").unwrap();
        };
        let options = CompactOptions {
            after_replace: Some(&damage),
            ..CompactOptions::default()
        };
        let Err(CoreError::DamagedAfterCompaction(found)) = db.compact_with(&options) else {
            panic!("le contrôle de la base compactée devait échouer");
        };
        assert!(found.contains("invalid page number"), "{found}");
        assert!(main_file(dir.path()) < size, "la base a bien été remplacée");
        assert!(!compact_copy(&path).exists());
    }

    /// Disque plein pendant la reconstruction ou la recopie : c'est la place qui manque, dite
    /// comme telle, pas une erreur de base de données.
    #[test]
    fn a_full_disk_while_writing_is_reported_as_missing_room() {
        let full = rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_FULL),
            Some("database or disk is full".into()),
        );
        let error = storage_error(full, 10_000_000, Path::new("."), &|_| Ok(1234));
        assert!(
            matches!(
                error,
                CoreError::DiskSpace {
                    needed: 10_000_000,
                    available: 1234
                }
            ),
            "{error}"
        );
        let other = rusqlite::Error::SqliteFailure(rusqlite::ffi::Error::new(rusqlite::ffi::SQLITE_IOERR), None);
        assert!(matches!(
            storage_error(other, 1, Path::new("."), &|_| Ok(0)),
            CoreError::Database(_)
        ));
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
