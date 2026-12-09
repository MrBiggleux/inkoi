//! Versions nommées d'un appareil à l'autre (V1.6, ADR 0018 §6, étape 2).
//!
//! Une version nommée part telle qu'elle est rangée : sa ligne `page_versions` et ses morceaux
//! (`version_chunks`, déjà compressés), sans être réassemblée. L'appareil qui la reçoit range les
//! morceaux qu'il n'a pas déjà pour cette page, puis la ligne, avec le même identifiant et la
//! même date : une version reçue deux fois n'est rangée qu'une fois. Chaque morceau est vérifié
//! (empreinte BLAKE3 de son texte) ; un enregistrement abîmé est refusé sans rien écrire.
//!
//! Les versions d'une entrée scellée du journal ne partent pas : elles restent sur l'appareil.

use base64::Engine as _;
use chrono::{DateTime, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::{digest, hex, manifest_of, unpack, version_from_row, Hash, Manifest, VERSION_COLUMNS};
use crate::error::{CoreError, Result};
use crate::store::SqliteStore;

/// Suivi local des versions nommées publiées et reçues par la synchronisation (jamais synchronisé).
pub const VERSIONS_SYNC_KEY: &str = "sync.versions";

/// Versions nommées supprimées sur cet appareil (identifiants) : la synchronisation ne les
/// réimporte pas quand elle relit leur fichier (dossier du coffre changé, date du fichier arrondie
/// par le support). Réglage local, jamais synchronisé ni exporté, oublié avec l'état de
/// synchronisation.
pub const VERSIONS_DELETED_KEY: &str = "sync.versionsDeleted";

/// Plus grand format de [`VersionRecord`] que cette version lit ; un appareil plus ancien laisse
/// de côté un format plus récent. Le format 2 porte une version de tableau blanc découpée par
/// régions (ADR 0023 §4) ; toute autre version part encore au format 1.
pub const VERSION_RECORD_FORMAT: u8 = 2;

/// Une version nommée prête à partir (scellée par le coffre, nature `version`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionRecord {
    pub format: u8,
    pub id: String,
    pub page_id: String,
    pub created_at: DateTime<Utc>,
    pub origin: String,
    pub label: String,
    pub kind: String,
    pub schema: u16,
    pub title: String,
    pub icon: Option<String>,
    /// Couverture, espace et métadonnées de la page à ce moment (JSON, tel qu'il est rangé).
    pub meta: String,
    /// Manifeste binaire, en base64.
    pub manifest: String,
    pub hash: String,
    pub bytes: u64,
    /// Morceaux du manifeste : empreinte (hexadécimal) et données rangées (base64).
    pub chunks: Vec<(String, String)>,
}

/// Version nommée de cet appareil : de quoi décider s'il faut (re)publier son fichier.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamedVersion {
    pub id: String,
    pub page_id: String,
    pub label: String,
}

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

fn unhex(text: &str) -> Option<Hash> {
    if text.len() != 32 {
        return None;
    }
    let mut hash = [0u8; 16];
    for (i, byte) in hash.iter_mut().enumerate() {
        *byte = u8::from_str_radix(text.get(2 * i..2 * i + 2)?, 16).ok()?;
    }
    Some(hash)
}

impl SqliteStore {
    /// Versions nommées (épinglées) qui peuvent partir : toutes sauf celles du journal scellé.
    pub fn named_versions(&self) -> Result<Vec<NamedVersion>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT id, page_id, label FROM page_versions
             WHERE pinned = 1 AND label IS NOT NULL AND sealed = 0 ORDER BY rowid",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(NamedVersion {
                id: r.get(0)?,
                page_id: r.get(1)?,
                label: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Enregistrement d'une version nommée, morceaux compris.
    pub fn version_record(&self, version_id: &str) -> Result<VersionRecord> {
        let row = self.version_row(version_id)?;
        let manifest = manifest_of(&row)?;
        let mut chunk = self
            .conn
            .prepare_cached("SELECT data FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
        let mut chunks = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for hash in manifest.hashes() {
            if !seen.insert(*hash) {
                continue;
            }
            let data: Vec<u8> = chunk
                .query_row(params![row.summary.page_id, &hash[..]], |r| r.get(0))
                .optional()?
                .ok_or_else(|| CoreError::VersionCorrupt(format!("morceau manquant : {}", hex(hash))))?;
            chunks.push((hex(hash), b64().encode(data)));
        }
        let summary = row.summary;
        Ok(VersionRecord {
            format: manifest.record_format(),
            id: summary.id,
            page_id: summary.page_id,
            created_at: summary.created_at,
            origin: summary.origin.as_str().to_owned(),
            label: summary.label.unwrap_or_default(),
            kind: summary.kind.as_str().to_owned(),
            schema: row.schema,
            title: summary.title,
            icon: summary.icon,
            meta: row.meta,
            manifest: b64().encode(&row.manifest),
            hash: row.hash,
            bytes: summary.bytes,
            chunks,
        })
    }

    /// Retient qu'une version nommée a été supprimée ici (appelé par `delete_version`).
    pub(crate) fn remember_deleted_version(&self, version_id: &str) -> Result<()> {
        let mut deleted: std::collections::BTreeSet<String> = self
            .get_setting(VERSIONS_DELETED_KEY)?
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default();
        if deleted.insert(version_id.to_owned()) {
            self.set_setting(VERSIONS_DELETED_KEY, &serde_json::to_value(&deleted)?)?;
        }
        Ok(())
    }

    /// Cette version nommée a-t-elle été supprimée sur cet appareil ? Elle ne doit alors pas y
    /// revenir par la synchronisation, même si son fichier est relu.
    pub fn version_deleted_here(&self, version_id: &str) -> Result<bool> {
        Ok(self
            .get_setting(VERSIONS_DELETED_KEY)?
            .and_then(|value| serde_json::from_value::<std::collections::BTreeSet<String>>(value).ok())
            .is_some_and(|deleted| deleted.contains(version_id)))
    }

    /// Range une version reçue d'un autre appareil. `false` : sa page n'est pas (encore) ici, à
    /// reprendre au passage suivant. Déjà rangée : seul son nom suit celui de l'enregistrement.
    pub fn import_version_record(&self, record: &VersionRecord) -> Result<bool> {
        let corrupt = |what: &str| CoreError::VersionCorrupt(format!("{what} de la version {}", record.id));
        if record.format > VERSION_RECORD_FORMAT {
            return Err(corrupt("format"));
        }
        let label = record.label.trim();
        if label.is_empty() {
            return Err(corrupt("nom"));
        }
        self.transaction(|s| {
            if !s.page_exists(&record.page_id)? {
                return Ok(false);
            }
            let existing: Option<String> = s
                .conn
                .query_row("SELECT page_id FROM page_versions WHERE id = ?1", [&record.id], |r| {
                    r.get(0)
                })
                .optional()?;
            if let Some(page) = existing {
                if page != record.page_id {
                    return Err(corrupt("page"));
                }
                s.conn.execute(
                    "UPDATE page_versions SET label = ?2, pinned = 1 WHERE id = ?1",
                    params![record.id, label],
                )?;
                return Ok(true);
            }
            let manifest_bytes = b64().decode(&record.manifest).map_err(|_| corrupt("manifeste"))?;
            let manifest = Manifest::decode(&manifest_bytes)?;
            // Chaque morceau reçu est vérifié avant d'être rangé ; ceux que la page a déjà sont gardés.
            let mut have = s
                .conn
                .prepare_cached("SELECT 1 FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
            let mut insert = s
                .conn
                .prepare_cached("INSERT OR IGNORE INTO version_chunks (page_id, hash, data) VALUES (?1, ?2, ?3)")?;
            let mut given = std::collections::HashMap::new();
            for (hash, data) in &record.chunks {
                let hash = unhex(hash).ok_or_else(|| corrupt("empreinte"))?;
                let data = b64().decode(data).map_err(|_| corrupt("morceau"))?;
                if digest(unpack(&data)?.as_bytes()) != hash {
                    return Err(corrupt("morceau"));
                }
                given.insert(hash, data);
            }
            for hash in manifest.hashes() {
                let known = have.exists(params![record.page_id, &hash[..]])?;
                match given.get(hash) {
                    Some(data) if !known => {
                        insert.execute(params![record.page_id, &hash[..], data])?;
                    }
                    None if !known => return Err(corrupt("morceau manquant")),
                    _ => {}
                }
            }
            s.conn.execute(
                "INSERT INTO page_versions (id, page_id, created_at, origin, label, pinned, kind, schema, title, icon,
                                            meta, manifest, bytes, hash, sealed)
                 VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0)",
                params![
                    record.id,
                    record.page_id,
                    record.created_at.to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                    record.origin,
                    label,
                    record.kind,
                    record.schema,
                    record.title,
                    record.icon,
                    record.meta,
                    manifest_bytes,
                    record.bytes as i64,
                    record.hash,
                ],
            )?;
            Ok(true)
        })
    }

    /// Version rangée ici, lue telle quelle (tests de la synchronisation).
    pub fn has_version(&self, version_id: &str) -> Result<bool> {
        Ok(self
            .conn
            .query_row(
                &format!("SELECT {VERSION_COLUMNS} FROM page_versions WHERE id = ?1"),
                [version_id],
                version_from_row,
            )
            .optional()?
            .is_some())
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::model::{NewPage, PageKind, PagePatch};
    use crate::versions::VersionOrigin;

    fn doc(texts: &[&str]) -> Value {
        json!({ "type": "doc", "content": texts.iter().map(|t| json!({
            "type": "paragraph", "content": [{ "type": "text", "text": t }]
        })).collect::<Vec<_>>() })
    }

    /// Une même page sur deux bases (même identifiant), comme après une synchronisation.
    fn twin(a: &SqliteStore, b: &SqliteStore, content: Value) -> String {
        let page = a
            .create_page(NewPage {
                parent_id: None,
                title: "Rapport".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        a.update_page(
            &page.id,
            PagePatch {
                content: Some(content),
                ..Default::default()
            },
        )
        .unwrap();
        b.import_page(&a.get_page(&page.id).unwrap()).unwrap();
        page.id
    }

    #[test]
    fn a_named_version_travels_with_its_chunks_and_is_stored_once() {
        let (a, b) = (
            SqliteStore::open_in_memory().unwrap(),
            SqliteStore::open_in_memory().unwrap(),
        );
        let id = twin(&a, &b, doc(&["un", "deux"]));
        let named = a.create_version(&id, VersionOrigin::Manual, Some("Relu")).unwrap();
        a.create_version(&id, VersionOrigin::Auto, None).unwrap();
        // Seule la version nommée part.
        assert_eq!(
            a.named_versions().unwrap(),
            [NamedVersion {
                id: named.id.clone(),
                page_id: id.clone(),
                label: "Relu".into()
            }]
        );
        let record = a.version_record(&named.id).unwrap();
        assert!(b.import_version_record(&record).unwrap());
        assert!(b.import_version_record(&record).unwrap());
        let list = b.list_versions(&id).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(
            (
                list[0].id.as_str(),
                list[0].label.as_deref(),
                list[0].pinned,
                list[0].created_at
            ),
            (named.id.as_str(), Some("Relu"), true, record.created_at)
        );
        assert_eq!(b.get_version(&named.id).unwrap().page.content, doc(&["un", "deux"]));

        // Renommée là-bas : le nom suit.
        let mut renamed = record.clone();
        renamed.label = "Relu deux fois".into();
        b.import_version_record(&renamed).unwrap();
        assert_eq!(
            b.list_versions(&id).unwrap()[0].label.as_deref(),
            Some("Relu deux fois")
        );
    }

    /// Une version nommée supprimée ici est retenue (la synchronisation ne la réimporte pas en
    /// relisant son fichier) ; une version sans nom ne l'est pas, elle ne voyage pas. Quitter le
    /// coffre oublie la liste : l'appareil qui en reprend un le reprend en entier.
    #[test]
    fn une_version_nommee_supprimee_ici_est_retenue() {
        let (a, b) = (
            SqliteStore::open_in_memory().unwrap(),
            SqliteStore::open_in_memory().unwrap(),
        );
        let id = twin(&a, &b, doc(&["un"]));
        let named = a.create_version(&id, VersionOrigin::Manual, Some("Relu")).unwrap();
        let record = a.version_record(&named.id).unwrap();
        a.update_page(
            &id,
            PagePatch {
                content: Some(doc(&["un", "deux"])),
                ..Default::default()
            },
        )
        .unwrap();
        let plain = a.create_version(&id, VersionOrigin::Auto, None).unwrap();
        assert_ne!(plain.id, named.id);
        assert!(b.import_version_record(&record).unwrap());
        assert!(!b.version_deleted_here(&named.id).unwrap());

        // Supprimée sur l'appareil qui l'a reçue comme sur celui qui l'a créée.
        b.delete_version(&named.id).unwrap();
        assert!(b.version_deleted_here(&named.id).unwrap());
        a.delete_version(&named.id).unwrap();
        assert!(a.version_deleted_here(&named.id).unwrap());
        a.delete_version(&plain.id).unwrap();
        assert!(!a.version_deleted_here(&plain.id).unwrap());
        assert_eq!(
            a.get_setting(VERSIONS_DELETED_KEY).unwrap(),
            Some(json!([named.id])),
            "seules les versions nommées sont retenues"
        );

        b.clear_sync_state().unwrap();
        assert!(!b.version_deleted_here(&named.id).unwrap());
        assert_eq!(b.get_setting(VERSIONS_DELETED_KEY).unwrap(), None);
    }

    #[test]
    fn a_damaged_record_or_a_missing_page_writes_nothing() {
        let (a, b) = (
            SqliteStore::open_in_memory().unwrap(),
            SqliteStore::open_in_memory().unwrap(),
        );
        let id = twin(&a, &b, doc(&["un"]));
        let named = a.create_version(&id, VersionOrigin::Manual, Some("V1")).unwrap();
        let record = a.version_record(&named.id).unwrap();

        let mut damaged = record.clone();
        damaged.chunks[0].1 = b64().encode(b"\0faux");
        assert!(matches!(
            b.import_version_record(&damaged),
            Err(CoreError::VersionCorrupt(_))
        ));
        let mut missing = record.clone();
        missing.chunks.clear();
        assert!(b.import_version_record(&missing).is_err());
        assert!(!b.has_version(&named.id).unwrap());

        // Page pas encore arrivée : rien n'est rangé, à reprendre plus tard.
        let c = SqliteStore::open_in_memory().unwrap();
        assert!(!c.import_version_record(&record).unwrap());
        assert!(!c.has_version(&named.id).unwrap());
    }
}
