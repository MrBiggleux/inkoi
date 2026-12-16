//! Relier un appareil à un dossier du coffre qu'il n'a pas copié lui-même (M2.5, suite de #514).
//!
//! L'état de synchronisation d'un appareil décrit le dossier où il a synchronisé : ce qu'il y a
//! lu (empreintes des fichiers, curseurs des journaux) et ce qu'il y a publié (dernière version
//! échangée de chaque page, part de chaque document que « le coffre a déjà »). Relié à un autre
//! dossier du même coffre (copie plus ancienne, copie complétée, dossier déplacé à la main), cet
//! état peut mentir dans les deux sens : tenir pour lu ce que le dossier range autrement, et
//! pour publié ce que le dossier n'a pas. Sans correction, une modification faite après la copie
//! n'atteindrait plus jamais les autres appareils.
//!
//! [`plan`] relit donc le nouveau dossier, sans rien écrire, et [`Adoption::apply`] réaligne
//! l'état, dans la transaction qui change le dossier :
//! - ce qui a été **lu** est oublié (empreintes des versions de pages, curseurs des journaux) et
//!   relu une fois au passage suivant, ce qui ne publie rien : appliquer deux fois une version
//!   de page ou une mise à jour ne change rien. Les empreintes des versions nommées sont
//!   gardées : relire leur fichier ferait revenir une version supprimée ici ;
//! - ce qui a été **publié** est comparé au dossier : une page dont le dossier n'a pas la
//!   dernière version connue ici est marquée à publier, et chaque document repart de ce que les
//!   journaux du dossier contiennent vraiment.
//!
//! Dossier complet (déplacé tel quel par l'outil de synchronisation) : rien n'est à publier.
//! L'appareil garde son identifiant et son compteur de versions : une page republiée l'est dans
//! une version qui prolonge celle que tous connaissent, sans conflit. Les versions nommées, les
//! espaces, les clés du journal et la liste des retraits se comparent déjà à leur fichier à
//! chaque passage, et les pièces jointes se complètent par l'union des dossiers.
//!
//! **Versions de pages non téléchargées** (#662, [`crate::placeholder`]) : quand le dossier ne
//! montre pas la dernière version connue ici d'une page, mais qu'un autre appareil y a une version
//! de cette page que l'outil de synchronisation n'a pas encore téléchargée, rien ne dit ce que le
//! dossier a vraiment. Republier tout de suite écrirait une version rivale de celle qui n'est pas
//! arrivée (un conflit, si elle est plus récente) ; ne jamais republier laisserait le dossier
//! sans la version d'ici, si elle est plus ancienne. La page **attend** donc
//! ([`Adoption::pending`]) : chaque passage regarde si ses versions sont arrivées
//! ([`settle_pending`]), et la marque alors à publier si le dossier ne l'a toujours pas. La
//! version de **cet** appareil faite de zéros reste traitée comme un fichier abîmé : elle ne
//! compte pas, et la page est republiée.

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;

use inkoi_core::SqliteStore;
use serde::{Deserialize, Serialize};

use crate::crypto::Vault;
use crate::engine::{is_device_id, SyncOptions, DEVICES_DIR, PAGES_DIR};
use crate::error::{Result, SyncError};
use crate::journal::{merge as merge_updates, Cursors, Healing, Journal};
use crate::record::open_json;
use crate::relocate::verify_vault;
use crate::vv::{compare, merge, Causality, VersionVector};

/// Ce qu'il faut changer à l'état de l'appareil pour le relier à un dossier.
#[derive(Debug, Default)]
pub struct Adoption {
    /// Pages dont le dossier n'a pas la dernière version connue ici.
    pages: Vec<String>,
    /// Documents tenus en Yjs : ce que les journaux du dossier en contiennent (`None` : rien).
    docs: Vec<(String, Option<Vec<u8>>)>,
    /// Pages qui attendent (#662) : le dossier ne montre pas leur dernière version connue ici,
    /// mais un autre appareil y a une version de la page qui n'est pas encore téléchargée.
    pending: Vec<String>,
    /// Identifiant du coffre : les pages en attente ne valent que pour lui.
    vault: String,
}

/// Réglage où sont gardées les pages en attente de leurs versions non téléchargées.
const PENDING_KEY: &str = "sync.adoptPending";

/// Pages en attente, telles qu'elles sont gardées en base.
#[derive(Debug, Default, Serialize, Deserialize)]
struct Pending {
    vault: String,
    pages: Vec<String>,
}

/// Ce que le passage suivant publiera dans le nouveau dossier, parce qu'il ne l'avait pas.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adopted {
    pub pages: u64,
    pub docs: u64,
}

/// Ce que dit le fichier d'une version de page rangé chez `device_id` sous le nom opaque `stem`.
enum VersionFile {
    /// Il se lit et il est à sa place : la page, et son vecteur (une version d'un format plus
    /// récent compte : son vecteur se lit).
    Version(String, VersionVector),
    /// Il n'est pas téléchargé sur cet appareil (#662), vu sur les octets déjà lus.
    NotDownloaded,
    /// Absent, illisible, ou pas à sa place : il ne compte pas.
    Other,
}

fn read_version(path: &Path, vault: &Vault, device_id: &str, stem: &str) -> VersionFile {
    let read = std::fs::read(path);
    let record = read
        .as_ref()
        .ok()
        .and_then(|data| open_json::<serde_json::Value>(vault, "page", data).ok());
    let Some(record) = record else {
        return match crate::placeholder::not_downloaded(path, &read) {
            true => VersionFile::NotDownloaded,
            false => VersionFile::Other,
        };
    };
    let (Some(id), Some(author)) = (record["id"].as_str(), record["device"].as_str()) else {
        return VersionFile::Other;
    };
    let Ok(vv) = serde_json::from_value::<VersionVector>(record["vv"].clone()) else {
        return VersionFile::Other;
    };
    if author != device_id || vault.file_name("page", id) != stem {
        return VersionFile::Other;
    }
    VersionFile::Version(id.to_owned(), vv)
}

/// Dossiers des appareils de `root` : identifiant, chemin.
fn device_dirs(root: &Path) -> Vec<(String, std::path::PathBuf)> {
    let Ok(devices) = std::fs::read_dir(root.join(DEVICES_DIR)) else {
        return Vec::new();
    };
    devices
        .flatten()
        .filter_map(|device| {
            let name = device.file_name();
            let id = name.to_str().filter(|n| is_device_id(n))?;
            Some((id.to_owned(), device.path()))
        })
        .collect()
}

/// Versions de pages rangées dans le dossier.
#[derive(Default)]
struct Published {
    /// Pour chaque page, le plus petit vecteur qui succède à toutes ses versions, tous appareils
    /// confondus. Un fichier illisible, ou qui n'est pas à sa place, ne compte pas.
    present: HashMap<String, VersionVector>,
    /// Noms opaques des pages dont une version d'un **autre** appareil n'est pas téléchargée.
    awaited: HashSet<String>,
}

fn published_versions(root: &Path, vault: &Vault, me: &str) -> Published {
    let mut published = Published::default();
    for (device_id, dir) in device_dirs(root) {
        let Ok(files) = std::fs::read_dir(dir.join(PAGES_DIR)) else {
            continue;
        };
        for file in files.flatten() {
            let file_name = file.file_name();
            let Some(stem) = file_name
                .to_str()
                .and_then(|n| n.strip_suffix(".enc"))
                .filter(|n| !n.starts_with('.'))
            else {
                continue;
            };
            match read_version(&file.path(), vault, &device_id, stem) {
                VersionFile::Version(id, vv) => {
                    published
                        .present
                        .entry(id)
                        .and_modify(|known| *known = merge(known, &vv))
                        .or_insert(vv);
                }
                // Celle de cet appareil reste traitée comme un fichier abîmé : la page est republiée.
                VersionFile::NotDownloaded if device_id != me => {
                    published.awaited.insert(stem.to_owned());
                }
                VersionFile::NotDownloaded | VersionFile::Other => {}
            }
        }
    }
    published
}

/// La version `known` d'une page est-elle dans le dossier, seule ou réunie par plusieurs fichiers ?
fn has_version(present: Option<&VersionVector>, known: &VersionVector) -> bool {
    present.is_some_and(|there| matches!(compare(known, there), Causality::Equal | Causality::Before))
}

/// Les pages en attente (#662) dont les versions sont arrivées : marque à publier celles dont le
/// dossier n'a toujours pas la dernière version connue ici, et cesse d'attendre les autres. En
/// tête d'un passage, avant la lecture des versions distantes : la page marquée part dans ce
/// passage. Sans page en attente (presque toujours), une seule lecture d'un réglage ; avec, les
/// fichiers de ces seules pages sont lus (un par appareil).
pub(crate) fn settle_pending(store: &Mutex<SqliteStore>, options: &SyncOptions) -> Result<()> {
    let lock = || store.lock().map_err(|_| SyncError::Poisoned);
    let Some(value) = lock()?.get_setting(PENDING_KEY)? else {
        return Ok(());
    };
    let pending: Pending = serde_json::from_value(value).unwrap_or_default();
    if pending.pages.is_empty() {
        return Ok(());
    }
    let (vault, me) = (options.vault, options.device);
    let devices = device_dirs(options.root);
    let mut waiting = Vec::new();
    let mut arrived: Vec<(String, Option<VersionVector>)> = Vec::new();
    // Relié à un autre coffre depuis : ces pages n'attendent plus rien.
    for id in pending.pages.into_iter().filter(|_| pending.vault == vault.id()) {
        let stem = vault.file_name("page", &id);
        let mut present: Option<VersionVector> = None;
        let mut awaited = false;
        for (device_id, dir) in &devices {
            let path = dir.join(PAGES_DIR).join(format!("{stem}.enc"));
            match read_version(&path, vault, device_id, &stem) {
                VersionFile::Version(found, vv) if found == id => {
                    present = Some(present.map_or(vv.clone(), |known| merge(&known, &vv)));
                }
                VersionFile::NotDownloaded if device_id != me => awaited = true,
                _ => {}
            }
        }
        match awaited {
            true => waiting.push(id),
            false => arrived.push((id, present)),
        }
    }
    if arrived.is_empty() && pending.vault == vault.id() {
        return Ok(());
    }
    let store = lock()?;
    let known: HashMap<String, VersionVector> = store
        .sync_rows()?
        .into_iter()
        .map(|row| (row.page_id, serde_json::from_str(&row.vv).unwrap_or_default()))
        .collect();
    store.transaction(|store| {
        for (id, present) in &arrived {
            // Une page qui n'est plus suivie ici (appareil déconnecté depuis) n'attend plus rien.
            if known.get(id).is_some_and(|known| !has_version(present.as_ref(), known)) {
                store.mark_page_unpublished(id)?;
            }
        }
        let left = Pending {
            vault: vault.id().to_owned(),
            pages: waiting,
        };
        store.set_setting(PENDING_KEY, &serde_json::json!(left))
    })?;
    Ok(())
}

/// Avant d'adopter `root` : pour chaque document dont le journal de cet appareil ne s'y lit pas
/// d'un bout à l'autre (fichier abîmé, trou laissé par une complétion interrompue ou un fichier
/// laissé de côté), pose un instantané de tout l'état du document au numéro suivant
/// ([`Journal::heal`]). Sans lui, un lecteur s'arrêterait avant, et ce que l'appareil y
/// écrit ensuite ne serait lu de personne. Rien n'est remplacé. Rend le nombre d'instantanés
/// posés. `changed` reçoit, dès qu'elles sont enregistrées, les pages dont le contenu a changé ici
/// (base en retard sur son propre journal), même si une étape suivante échoue. `root` doit être ce
/// coffre, relu avec la clé. Un passage ordinaire fait de même pour les journaux qu'il vient
/// d'écrire et, de loin en loin, pour tous (`engine::heal_journals`).
pub fn heal_own_journals(
    store: &Mutex<SqliteStore>,
    root: &Path,
    vault: &Vault,
    device: &str,
    changed: &dyn Fn(&[String]),
) -> Result<u64> {
    if !is_device_id(device) {
        return Err(SyncError::Corrupt(format!(
            "identifiant d'appareil invalide : {device}"
        )));
    }
    verify_vault(root, vault)?;
    let journal = Journal::new(root, vault, device);
    let mut ids: Vec<String> = store
        .lock()
        .map_err(|_| SyncError::Poisoned)?
        .doc_state_ids()?
        .into_iter()
        .collect();
    ids.sort();
    let mut sealed = 0;
    for id in ids {
        let (healing, caught_up) = heal_doc(store, &journal, &id);
        if caught_up {
            changed(std::slice::from_ref(&id));
        }
        if let Healing::Sealed(_) = healing? {
            sealed += 1;
        }
    }
    Ok(sealed)
}

/// Répare le journal de cet appareil pour le document `id` s'il ne se lit pas d'un bout à
/// l'autre, par un instantané de l'état local réuni à ce qui se lit encore du journal
/// ([`Journal::heal`]). Ce qui se lit du journal est d'abord appliqué à la base : un état local en
/// retard (base restaurée) rattrape ce que l'appareil avait publié. Le verrou de la base n'est pris
/// que pour cela, s'il le faut. Un état en attente de son journal, ou d'une page absente, n'est pas
/// posé. Rend aussi, **même en cas d'échec** (instantané qui ne s'écrit pas après que la base a
/// rattrapé son journal), vrai si le contenu de la page a changé ici : l'interface la recharge, et
/// le passage suivant ne le verrait plus changer.
pub(crate) fn heal_doc(store: &Mutex<SqliteStore>, journal: &Journal, id: &str) -> (Result<Healing>, bool) {
    let mut changed = false;
    let healing = journal.heal(id, |salvaged| {
        let store = store.lock().map_err(|_| SyncError::Poisoned)?;
        if store.doc_snapshot_source(id)?.is_none() {
            return Ok(None);
        }
        if let Some(salvaged) = salvaged {
            changed = store.apply_remote_doc(id, salvaged)?;
        }
        Ok(store.doc_snapshot_source(id)?)
    });
    (healing, changed)
}

/// Relit `root` et compare ce qu'il contient à l'état de l'appareil. Rien n'est écrit, ni dans
/// le dossier ni dans la base. `root` doit être ce coffre, relu avec la clé.
pub fn plan(store: &Mutex<SqliteStore>, root: &Path, vault: &Vault, device: &str) -> Result<Adoption> {
    if !is_device_id(device) {
        return Err(SyncError::Corrupt(format!(
            "identifiant d'appareil invalide : {device}"
        )));
    }
    verify_vault(root, vault)?;
    let (rows, doc_ids) = {
        let store = store.lock().map_err(|_| SyncError::Poisoned)?;
        (store.sync_rows()?, store.doc_state_ids()?)
    };

    // Pages : la version connue ici doit être dans le dossier, seule ou réunie par plusieurs
    // fichiers (deux versions parallèles au même contenu se fusionnent sans rien écrire). Si elle
    // n'y est pas mais qu'une version de la page, d'un autre appareil, n'est pas téléchargée, la
    // page attend au lieu d'être republiée (#662).
    let published = published_versions(root, vault, device);
    let (mut pages, mut pending) = (Vec::new(), Vec::new());
    for row in rows {
        let known: VersionVector = serde_json::from_str(&row.vv).unwrap_or_default();
        if has_version(published.present.get(&row.page_id), &known) {
            continue;
        }
        match published.awaited.contains(&vault.file_name("page", &row.page_id)) {
            true => pending.push(row.page_id),
            false => pages.push(row.page_id),
        }
    }

    // Documents : ce que les journaux du dossier contiennent, celui de cet appareil compris. Un
    // journal illisible ou troué compte pour ce qui s'en lit : le reste sera publié de nouveau.
    let journal = Journal::new(root, vault, device);
    let mut others: HashMap<String, Vec<u8>> = journal
        .read_remote(&mut Cursors::default())?
        .docs
        .into_iter()
        .map(|doc| (doc.doc_id, doc.update))
        .collect();
    let mut doc_ids: Vec<String> = doc_ids.into_iter().collect();
    doc_ids.sort();
    let docs = doc_ids
        .into_iter()
        .map(|id| {
            let own = journal.own_state(&id).ok().flatten();
            let known = match (own, others.remove(&id)) {
                (Some(own), Some(other)) => merge_updates(&[own, other]).ok(),
                (own, other) => own.or(other),
            };
            (id, known)
        })
        .collect();
    Ok(Adoption {
        pages,
        docs,
        pending,
        vault: vault.id().to_owned(),
    })
}

impl Adoption {
    /// Pages qui attendent leurs versions non téléchargées (#662) : ni republiées ni tenues pour
    /// publiées, elles sont réglées par le passage qui suit leur arrivée ([`settle_pending`]).
    pub fn pending(&self) -> u64 {
        self.pending.len() as u64
    }

    /// Réaligne l'état de l'appareil. À appeler dans la transaction qui enregistre le nouveau
    /// dossier : un arrêt avant elle ne change rien, après elle tout est en place.
    pub fn apply(&self, store: &SqliteStore) -> inkoi_core::Result<Adopted> {
        store.clear_page_file_stamps()?;
        store.reset_doc_cursors()?;
        let mut adopted = Adopted::default();
        for page in &self.pages {
            adopted.pages += u64::from(store.mark_page_unpublished(page)?);
        }
        for (doc, known) in &self.docs {
            let ahead = store.rebase_doc_shared(doc, known.as_deref())?;
            adopted.docs += u64::from(ahead);
        }
        // Les pages en attente remplacent celles d'un changement de dossier précédent.
        if !self.pending.is_empty() || store.get_setting(PENDING_KEY)?.is_some() {
            let pending = Pending {
                vault: self.vault.clone(),
                pages: self.pending.clone(),
            };
            store.set_setting(PENDING_KEY, &serde_json::json!(pending))?;
        }
        Ok(adopted)
    }
}
