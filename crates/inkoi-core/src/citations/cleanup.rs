//! Nettoyage des pièces jointes orphelines (M2.3, amendement de l'ADR 0020).
//!
//! **Deux temps.** Une pièce jointe que l'inventaire ([`super`]) dit orpheline peut être mise de
//! côté : elle est seulement notée, le fichier ne bouge pas, reste lisible et se synchronise. Au
//! bout de [`ASIDE_DAYS`] jours, l'inventaire est recalculé : de nouveau citée ou gardée, elle
//! quitte la liste ; encore orpheline, elle est retirée du disque pour de bon ; inconnue (une
//! source n'a pas été lue), elle attend. Rien d'autre que ce calcul ne décide : la liste montrée
//! par l'interface n'est qu'une demande, revue par le cœur sur l'écrivain (ADR 0006).
//!
//! **Synchronisation.** Un retrait est noté ([`RemovedAttachment`]) : la synchronisation le publie
//! dans le dossier de l'appareil, efface la copie du coffre une fois, et les autres appareils
//! l'appliquent chacun une fois (`attachments_removals_seen`) selon ce qui cite le fichier chez
//! eux (`inkoi-sync`, `docs/SYNC-FORMAT.md` § 6).

use std::collections::{HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::Path;

use chrono::{DateTime, Duration, Utc};
use rusqlite::params;
use serde::{Deserialize, Serialize};

use super::{AttachmentStatus, Finder, Found};
use crate::error::Result;
use crate::store::SqliteStore;

/// Délai entre la mise de côté et le retrait (décision de l'auteur du 1er décembre 2026).
pub const ASIDE_DAYS: i64 = 30;

/// Durée pendant laquelle un retrait reste publié dans le coffre. Passé ce délai, un appareil
/// qui revient avec le fichier le republie, et il redevient une orpheline à nettoyer.
pub const REMOVALS_KEPT_DAYS: i64 = 180;

/// Mises de côté, retraits de cet appareil, retraits reçus déjà appliqués. Aucune ne cite de
/// pièce jointe (`IGNORED`).
pub const MIGRATION: &str = r#"
    CREATE TABLE attachments_aside (
        id        TEXT PRIMARY KEY,
        aside_at  TEXT NOT NULL,
        received  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE attachments_removed (
        id             TEXT PRIMARY KEY,
        removed_at     TEXT NOT NULL,
        vault_cleared  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE attachments_removals_seen (
        id       TEXT PRIMARY KEY,
        seen_at  TEXT NOT NULL
    );
"#;

/// Une pièce jointe mise de côté.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Aside {
    pub at: DateTime<Utc>,
    /// Échéance : retirée à partir de cette date si elle est encore orpheline.
    pub until: DateTime<Utc>,
    /// Mise de côté par un retrait reçu d'un autre appareil, pas par un choix fait ici.
    pub received: bool,
}

/// Ce qu'une mise de côté a fait.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AsideReport {
    /// Mises de côté.
    pub ids: Vec<String>,
    /// Leur poids : la place rendue à l'échéance.
    #[cfg_attr(test, ts(type = "number"))]
    pub bytes: u64,
    pub until: DateTime<Utc>,
    /// Demandées, mais plus orphelines (citées depuis l'affichage de la vue, absentes…).
    pub refused: Vec<String>,
}

/// Ce qu'un retrait à l'échéance a fait.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PurgeReport {
    /// Retirées du disque (ou déjà absentes).
    pub removed: Vec<String>,
    pub bytes: u64,
    /// De nouveau citées ou gardées : elles quittent la liste et restent.
    pub kept: Vec<String>,
    /// Inconnues ou récentes : elles attendent le prochain retrait.
    pub waiting: Vec<String>,
}

/// Un retrait publié par un appareil.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedAttachment {
    pub id: String,
    pub removed_at: DateTime<Utc>,
}

/// Ce qui tient des pièces jointes données par leur identifiant, présentes ou non sur le disque.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Holds {
    /// Citées ou gardées (page, ligne, réglage, espace, brouillon, version, corbeille,
    /// quarantaine, état Yjs détaché).
    pub held: HashSet<String>,
    /// Une source n'a pas été lue (journal verrouillé, source abîmée) : les autres sont inconnues.
    pub unread: bool,
}

impl Holds {
    /// Ce que l'on peut dire de `id` : tenue, inconnue (`None`), ou libre.
    pub fn of(&self, id: &str) -> Option<bool> {
        if self.held.contains(id) {
            Some(true)
        } else if self.unread {
            None
        } else {
            Some(false)
        }
    }
}

/// Le fichier est-il toujours plus ancien que `settled` ? Une date illisible ou un fichier qui ne
/// se lit plus ne le sont pas : rien n'est effacé sur un doute.
fn settled_file(path: &Path, settled: DateTime<Utc>) -> bool {
    std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .is_ok_and(|at| DateTime::<Utc>::from(at) <= settled)
}

#[cfg(test)]
pub(super) fn tests_settled_file(path: &Path, settled: DateTime<Utc>) -> bool {
    settled_file(path, settled)
}

fn parse_time(text: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(text).ok().map(|at| at.with_timezone(&Utc))
}

impl SqliteStore {
    /// Les mises de côté, par identifiant.
    pub(crate) fn attachments_aside_map(&self) -> Result<HashMap<String, Aside>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, aside_at, received FROM attachments_aside")?;
        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, bool>(2)?,
            ))
        })?;
        let mut map = HashMap::new();
        for row in rows {
            let (id, at, received) = row?;
            // Une date illisible compte comme aujourd'hui : jamais un retrait plus tôt que prévu.
            let at = parse_time(&at).unwrap_or_else(Utc::now);
            map.insert(
                id,
                Aside {
                    at,
                    until: at + Duration::days(ASIDE_DAYS),
                    received,
                },
            );
        }
        Ok(map)
    }

    /// Ce qui tient les pièces jointes `ids` : mêmes sources, même lecture que l'inventaire, sans
    /// lire le dossier (un identifiant peut manquer sur le disque, ou n'être qu'au coffre).
    pub fn attachment_holds(&self, ids: &[String]) -> Result<Holds> {
        if ids.is_empty() {
            return Ok(Holds::default());
        }
        let finder = Finder::new(ids.to_vec())?;
        let mut found = Found::default();
        let tx = self.conn.unchecked_transaction()?;
        self.scan_all(&finder, &mut found)?;
        drop(tx);
        Ok(Holds {
            held: found.by_file.keys().map(|index| ids[*index].clone()).collect(),
            unread: found.unread > 0 || !found.unreadable.is_empty(),
        })
    }

    /// Met de côté celles de `ids` qui sont orphelines (M2.3).
    pub fn attachments_set_aside(&self, dir: &Path, ids: &[String]) -> Result<AsideReport> {
        self.attachments_set_aside_at(dir, ids, Utc::now())
    }

    /// [`SqliteStore::attachments_set_aside`] à la date `now`. L'inventaire est recalculé ici : à
    /// appeler sur l'écrivain, qui ne laisse aucune écriture passer entre le calcul et la note.
    pub fn attachments_set_aside_at(&self, dir: &Path, ids: &[String], now: DateTime<Utc>) -> Result<AsideReport> {
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let inventory = self.attachment_inventory_at(dir, now)?;
        let mut accepted = Vec::new();
        let mut already = HashSet::new();
        let mut bytes = 0;
        for file in inventory.files.iter().filter(|f| wanted.contains(f.id.as_str())) {
            if file.status != AttachmentStatus::Orphan {
                continue;
            }
            if file.aside.is_some() {
                // Déjà mise de côté : rien à refaire, rien de refusé.
                already.insert(file.id.as_str());
            } else {
                accepted.push(file.id.clone());
                bytes += file.size;
            }
        }
        let taken: HashSet<&str> = accepted.iter().map(String::as_str).collect();
        let mut refused: Vec<String> = ids
            .iter()
            .filter(|id| !taken.contains(id.as_str()) && !already.contains(id.as_str()))
            .cloned()
            .collect();
        refused.sort();
        refused.dedup();
        let at = now.to_rfc3339();
        self.transaction(|store| {
            let mut stmt = store
                .conn
                .prepare("INSERT OR IGNORE INTO attachments_aside (id, aside_at, received) VALUES (?1, ?2, 0)")?;
            for id in &accepted {
                stmt.execute(params![id, at])?;
            }
            Ok(())
        })?;
        Ok(AsideReport {
            ids: accepted,
            bytes,
            until: now + Duration::days(ASIDE_DAYS),
            refused,
        })
    }

    /// Annule la mise de côté de `ids` (« Remettre »). Un retrait reçu reste noté comme appliqué :
    /// le passage suivant ne remet pas le fichier de côté.
    pub fn attachments_restore(&self, ids: &[String]) -> Result<u32> {
        self.transaction(|store| {
            let mut stmt = store.conn.prepare("DELETE FROM attachments_aside WHERE id = ?1")?;
            let mut count = 0;
            for id in ids {
                count += stmt.execute([id])? as u32;
            }
            Ok(count)
        })
    }

    /// Retire ce qui est mis de côté depuis [`ASIDE_DAYS`] jours et toujours orphelin.
    pub fn attachments_purge_due(&self, dir: &Path) -> Result<PurgeReport> {
        self.attachments_purge_due_at(dir, Utc::now())
    }

    /// [`SqliteStore::attachments_purge_due`] à la date `now`. Sans échéance passée, rien n'est
    /// calculé : aucun parcours de la base. À appeler sur l'écrivain.
    pub fn attachments_purge_due_at(&self, dir: &Path, now: DateTime<Utc>) -> Result<PurgeReport> {
        // Une date illisible n'est jamais échue : elle est reposée à `now`, et le délai part de là.
        let mut due = Vec::new();
        let mut unreadable = Vec::new();
        {
            let mut stmt = self.conn.prepare("SELECT id, aside_at FROM attachments_aside")?;
            let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
            for row in rows {
                let (id, at) = row?;
                match parse_time(&at) {
                    Some(at) if at + Duration::days(ASIDE_DAYS) <= now => due.push(id),
                    Some(_) => {}
                    None => unreadable.push(id),
                }
            }
        }
        if !unreadable.is_empty() {
            let at = now.to_rfc3339();
            self.transaction(|store| {
                let mut stmt = store
                    .conn
                    .prepare("UPDATE attachments_aside SET aside_at = ?2 WHERE id = ?1")?;
                for id in &unreadable {
                    stmt.execute(params![id, at])?;
                }
                Ok(())
            })?;
        }
        let mut report = PurgeReport::default();
        if due.is_empty() {
            return Ok(report);
        }
        let inventory = self.attachment_inventory_at(dir, now)?;
        let files: HashMap<&str, _> = inventory.files.iter().map(|f| (f.id.as_str(), f)).collect();
        // Absentes du disque (fichier effacé à la main, dossier vidé ou introuvable) : l'inventaire,
        // qui part des fichiers, ne dit rien d'elles. Ce qui les cite est lu à part : une page qui
        // en cite une encore ne la voit pas notée retirée, ce qui effacerait la copie du coffre.
        let missing: Vec<String> = due
            .iter()
            .filter(|id| !files.contains_key(id.as_str()) && !dir.join(id).exists())
            .cloned()
            .collect();
        let holds = self.attachment_holds(&missing)?;
        let settled = now - Duration::days(super::ORPHAN_AFTER_DAYS);
        for id in due {
            match files.get(id.as_str()) {
                // Hors de l'inventaire mais sur le disque : un nom qui n'est pas celui d'une pièce
                // jointe. Il n'est jamais retiré, et quitte la liste.
                None if dir.join(&id).exists() => report.kept.push(id),
                None => match holds.of(&id) {
                    Some(true) => report.kept.push(id),
                    None => report.waiting.push(id),
                    Some(false) => report.removed.push(id),
                },
                Some(file) => match file.status {
                    AttachmentStatus::Cited | AttachmentStatus::Kept => report.kept.push(id),
                    AttachmentStatus::Unknown | AttachmentStatus::Recent => report.waiting.push(id),
                    // Relu juste avant d'effacer : un import a pu le reprendre depuis l'inventaire
                    // (`copy_attachment` lui redonne une date récente).
                    AttachmentStatus::Orphan if !settled_file(&dir.join(&id), settled) => report.waiting.push(id),
                    AttachmentStatus::Orphan => match std::fs::remove_file(dir.join(&id)) {
                        Ok(()) => {
                            report.bytes += file.size;
                            report.removed.push(id);
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => report.removed.push(id),
                        // Fichier tenu ailleurs, droits : il reste mis de côté, et l'essai reprend.
                        Err(_) => report.waiting.push(id),
                    },
                },
            }
        }
        let at = now.to_rfc3339();
        self.transaction(|store| {
            let mut lift = store.conn.prepare("DELETE FROM attachments_aside WHERE id = ?1")?;
            let mut note = store.conn.prepare(
                "INSERT INTO attachments_removed (id, removed_at, vault_cleared) VALUES (?1, ?2, 0)
                 ON CONFLICT (id) DO UPDATE SET removed_at = excluded.removed_at, vault_cleared = 0",
            )?;
            for id in &report.kept {
                lift.execute([id])?;
            }
            for id in &report.removed {
                lift.execute([id])?;
                note.execute(params![id, at])?;
            }
            Ok(())
        })?;
        report.removed.sort();
        report.kept.sort();
        report.waiting.sort();
        Ok(report)
    }

    /// Retraits de cet appareil à publier, triés ; ceux de plus de [`REMOVALS_KEPT_DAYS`] jours
    /// sont oubliés, et les retraits reçus appliqués depuis deux fois ce délai aussi.
    pub fn attachments_removed_published(&self, now: DateTime<Utc>) -> Result<Vec<RemovedAttachment>> {
        let limit = (now - Duration::days(REMOVALS_KEPT_DAYS)).to_rfc3339();
        let seen_limit = (now - Duration::days(2 * REMOVALS_KEPT_DAYS)).to_rfc3339();
        self.conn
            .execute("DELETE FROM attachments_removed WHERE removed_at < ?1", [&limit])?;
        self.conn.execute(
            "DELETE FROM attachments_removals_seen WHERE seen_at < ?1",
            [&seen_limit],
        )?;
        let mut stmt = self
            .conn
            .prepare("SELECT id, removed_at FROM attachments_removed ORDER BY id")?;
        let rows = stmt.query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        let mut list = Vec::new();
        for row in rows {
            let (id, at) = row?;
            list.push(RemovedAttachment {
                id,
                removed_at: parse_time(&at).unwrap_or(now),
            });
        }
        Ok(list)
    }

    /// Identifiants retirés par cet appareil (encore publiés), sans rien oublier ni écrire.
    pub fn attachments_removed_ids(&self) -> Result<HashSet<String>> {
        let mut stmt = self.conn.prepare("SELECT id FROM attachments_removed")?;
        let ids = stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    /// Retraits de cet appareil dont la copie du coffre n'a pas encore été effacée.
    pub fn attachments_vault_pending(&self) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT id FROM attachments_removed WHERE vault_cleared = 0 ORDER BY id")?;
        let ids = stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    /// La copie du coffre de ces retraits est effacée : elle ne l'est qu'une fois, et un fichier
    /// qu'un autre appareil y remet ensuite (il le cite encore) y reste.
    pub fn attachments_vault_cleared(&self, ids: &[String]) -> Result<()> {
        self.transaction(|store| {
            let mut stmt = store
                .conn
                .prepare("UPDATE attachments_removed SET vault_cleared = 1 WHERE id = ?1")?;
            for id in ids {
                stmt.execute([id])?;
            }
            Ok(())
        })
    }

    /// Retraits reçus déjà appliqués ici.
    pub fn attachments_removals_seen(&self) -> Result<HashSet<String>> {
        let mut stmt = self.conn.prepare("SELECT id FROM attachments_removals_seen")?;
        let ids = stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    /// Applique des retraits reçus à des fichiers présents ici (`ids`, pas encore appliqués),
    /// d'après `holds` : tenu, il reste ; inconnu, il attend (rien n'est noté) ; libre, il est mis
    /// de côté (`received`). Le retrait est noté comme appliqué dans les deux premiers cas
    /// tranchés. Rend ceux qui ont été mis de côté.
    pub fn attachments_apply_removals(&self, ids: &[String], holds: &Holds, now: DateTime<Utc>) -> Result<Vec<String>> {
        let at = now.to_rfc3339();
        self.transaction(|store| {
            let mut seen = store
                .conn
                .prepare("INSERT OR REPLACE INTO attachments_removals_seen (id, seen_at) VALUES (?1, ?2)")?;
            let mut aside = store
                .conn
                .prepare("INSERT OR IGNORE INTO attachments_aside (id, aside_at, received) VALUES (?1, ?2, 1)")?;
            let mut put = Vec::new();
            for id in ids {
                match holds.of(id) {
                    None => continue,
                    Some(true) => {}
                    Some(false) => {
                        aside.execute(params![id, at])?;
                        put.push(id.clone());
                    }
                }
                seen.execute(params![id, at])?;
            }
            Ok(put)
        })
    }

    /// Empreinte des retraits en attente `pending` et des clés du journal ouvertes : la
    /// synchronisation y ajoute ce que son passage a changé (pages, documents, versions, espaces
    /// reçus ou envoyés) et l'heure du dernier calcul pour décider de le refaire
    /// (`inkoi-sync`, `removals::settle`). Aucune écriture : elle se garde en mémoire.
    pub fn attachment_holds_stamp(&self, pending: &[String]) -> Result<String> {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        pending.hash(&mut hasher);
        let mut open = self.journal_open_ids();
        open.sort();
        open.hash(&mut hasher);
        Ok(format!("{:016x}", hasher.finish()))
    }

    /// Retire de la liste publiée des retraits que quelque chose cite de nouveau ici (une page
    /// reçue, une version restaurée) : leur copie du coffre n'est pas effacée, et l'union des
    /// dossiers la fait redescendre, puisque le fichier manque ici.
    pub fn attachments_withdraw_removals(&self, ids: &[String]) -> Result<()> {
        self.transaction(|store| {
            let mut stmt = store.conn.prepare("DELETE FROM attachments_removed WHERE id = ?1")?;
            for id in ids {
                stmt.execute([id])?;
            }
            Ok(())
        })
    }

    /// Une copie du coffre n'a pas pu être effacée : elle le sera au passage suivant.
    pub fn attachments_vault_not_cleared(&self, ids: &[String]) -> Result<()> {
        self.transaction(|store| {
            let mut stmt = store
                .conn
                .prepare("UPDATE attachments_removed SET vault_cleared = 0 WHERE id = ?1")?;
            for id in ids {
                stmt.execute([id])?;
            }
            Ok(())
        })
    }
}
