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

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use inkoi_core::SqliteStore;
use serde::Serialize;

use crate::crypto::Vault;
use crate::engine::{is_device_id, DEVICES_DIR, PAGES_DIR};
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
}

/// Ce que le passage suivant publiera dans le nouveau dossier, parce qu'il ne l'avait pas.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adopted {
    pub pages: u64,
    pub docs: u64,
}

/// Versions de pages rangées dans le dossier, tous appareils confondus : pour chaque page, le
/// plus petit vecteur qui succède à toutes. Un fichier illisible, ou qui n'est pas à sa place,
/// ne compte pas ; une version d'un format plus récent compte (son vecteur se lit).
fn published_versions(root: &Path, vault: &Vault) -> HashMap<String, VersionVector> {
    let mut present: HashMap<String, VersionVector> = HashMap::new();
    let Ok(devices) = std::fs::read_dir(root.join(DEVICES_DIR)) else {
        return present;
    };
    for device in devices.flatten() {
        let name = device.file_name();
        let Some(device_id) = name.to_str().filter(|n| is_device_id(n)) else {
            continue;
        };
        let Ok(files) = std::fs::read_dir(device.path().join(PAGES_DIR)) else {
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
            let Ok(record) = std::fs::read(file.path())
                .map_err(SyncError::from)
                .and_then(|data| open_json::<serde_json::Value>(vault, "page", &data))
            else {
                continue;
            };
            let (Some(id), Some(author)) = (record["id"].as_str(), record["device"].as_str()) else {
                continue;
            };
            let Ok(vv) = serde_json::from_value::<VersionVector>(record["vv"].clone()) else {
                continue;
            };
            if author != device_id || vault.file_name("page", id) != stem {
                continue;
            }
            present
                .entry(id.to_owned())
                .and_modify(|known| *known = merge(known, &vv))
                .or_insert(vv);
        }
    }
    present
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
    // fichiers (deux versions parallèles au même contenu se fusionnent sans rien écrire).
    let present = published_versions(root, vault);
    let pages = rows
        .into_iter()
        .filter(|row| {
            let known: VersionVector = serde_json::from_str(&row.vv).unwrap_or_default();
            !present
                .get(&row.page_id)
                .is_some_and(|there| matches!(compare(&known, there), Causality::Equal | Causality::Before))
        })
        .map(|row| row.page_id)
        .collect();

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
    Ok(Adoption { pages, docs })
}

impl Adoption {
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
        Ok(adopted)
    }
}
