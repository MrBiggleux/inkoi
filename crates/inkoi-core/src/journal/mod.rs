//! Journal verrouillable (#111, ADR 0012).
//!
//! - **Clé des données** : 32 octets aléatoires, jamais écrits en clair. Ils sont gardés dans
//!   `journal_keys` sous deux enveloppes : l'une scellée par une clé dérivée de la phrase secrète
//!   (Argon2id), l'autre par la clé de secours (24 mots, [`recovery`]). Changer de phrase ne
//!   rescelle que l'enveloppe.
//! - **Entrée scellée** : un document marqué comme entrée du journal (`page_meta.appearance.journal.date`)
//!   garde en clair son identifiant, son type, sa place dans l'arbre, ses dates et la date de
//!   l'entrée. Son titre, son icône, sa couverture, son contenu et ses métadonnées (humeur, météo,
//!   étiquettes, description) sont scellés ensemble (XChaCha20-Poly1305, lié à l'identifiant et
//!   au schéma de la page) dans la colonne `content` : `{"$sealed": {...}, "type": "doc", "content": []}`.
//!   La corbeille, l'archive et la synchronisation recopient donc la ligne telle quelle, sans
//!   jamais voir le texte.
//! - **Jamais indexé** : une entrée scellée n'a ni texte cherché, ni rétrolien, ni tâche, ni état
//!   Yjs, déverrouillée ou non (choix de l'auteur, #111).
//! - **Verrouillé** : la lecture d'une entrée échoue (`JournalLocked`). **Déverrouillé** : la clé
//!   ne vit que dans ce processus (`Zeroizing`), partagée par l'écrivain et les lecteurs du pool.

pub mod crypto;
pub mod recovery;

use std::collections::HashMap;
use std::sync::{Arc, RwLock, RwLockReadGuard, RwLockWriteGuard};

use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use zeroize::Zeroizing;

use self::crypto::{b64, derive, open, random_key, seal, unb64, KdfParams, Key};
use crate::error::{CoreError, Result};
use crate::model::{Page, PageDescription, PageKind, PageMeta, PageSummary};
use crate::store::SqliteStore;

/// Enveloppes de la clé du journal (une par clé : deux appareils qui ont verrouillé chacun de
/// leur côté avant de se synchroniser en ont deux).
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE journal_keys (
        key_id         TEXT PRIMARY KEY,
        kdf            TEXT NOT NULL,
        by_passphrase  BLOB NOT NULL,
        by_recovery    BLOB NOT NULL,
        created_at     TEXT NOT NULL
    );
"#;

/// Date de mise à jour des enveloppes (#111, synchronisation) : une nouvelle phrase secrète
/// gagne sur l'ancienne d'un appareil à l'autre.
pub(crate) const MIGRATION_UPDATED: &str = r#"
    ALTER TABLE journal_keys ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
    UPDATE journal_keys SET updated_at = created_at;
"#;

/// Enveloppe de la clé du journal telle qu'elle voyage dans le coffre de synchronisation : rien
/// qui ouvre le journal sans la phrase ou la clé de secours.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalEnvelope {
    pub key_id: String,
    /// Paramètres de dérivation (JSON).
    pub kdf: String,
    /// Clé scellée par la phrase, en base64.
    pub by_passphrase: String,
    /// Clé scellée par la clé de secours, en base64.
    pub by_recovery: String,
    pub created_at: String,
    pub updated_at: String,
}

/// Champ qui marque un contenu scellé.
pub const SEALED_FIELD: &str = "$sealed";
/// Début du texte d'un contenu scellé en base (le champ `$sealed` vient en premier).
const SEALED_PREFIX: &str = "{\"$sealed\":";
/// `LIKE` qui repère un contenu scellé sans le lire.
const SEALED_LIKE: &str = "{\"$sealed\":%";
/// Version du format scellé.
const FORMAT: u32 = 1;

/// Le contenu est celui d'une entrée scellée.
pub fn is_sealed(content: &Value) -> bool {
    content.get(SEALED_FIELD).is_some()
}

/// Même question sur le texte brut de la colonne `content`.
pub(crate) fn is_sealed_raw(raw: &str) -> bool {
    raw.starts_with(SEALED_PREFIX)
}

/// État du journal pour l'interface : jamais la clé, seulement des booléens.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct JournalStatus {
    /// Le verrouillage est activé (une clé existe).
    pub enabled: bool,
    /// La clé est ouverte dans ce processus.
    pub unlocked: bool,
    /// Entrées scellées, verrouillées ou non (compte sans rien déchiffrer).
    pub sealed: usize,
}

/// Métadonnées scellées avec l'entrée : tout ce que `page_meta` aurait gardé en clair, sauf
/// l'épingle et la date.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SealedMeta {
    #[serde(default)]
    pub appearance: Option<Value>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub description: Option<PageDescription>,
}

/// Ce qui est scellé dans une entrée.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plain {
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub cover: Option<Value>,
    pub content: Value,
    #[serde(default)]
    pub meta: SealedMeta,
}

/// En-tête d'une entrée ouverte, gardé en mémoire pour l'arbre et les métadonnées.
#[derive(Debug, Clone)]
struct Head {
    title: String,
    icon: Option<String>,
    meta: SealedMeta,
}

/// Clés ouvertes et en-têtes des entrées : partagés par toutes les connexions d'une base.
#[derive(Default)]
pub struct JournalVault {
    open: RwLock<Opened>,
}

#[derive(Default)]
struct Opened {
    keys: HashMap<String, Key>,
    /// Clé des nouveaux scellements : la plus ancienne des clés ouvertes.
    primary: Option<String>,
    heads: HashMap<String, Head>,
}

impl JournalVault {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    fn read(&self) -> RwLockReadGuard<'_, Opened> {
        self.open.read().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self) -> RwLockWriteGuard<'_, Opened> {
        self.open.write().unwrap_or_else(|e| e.into_inner())
    }

    /// Oublie les clés et les en-têtes (verrouillage).
    fn forget(&self) {
        *self.write() = Opened::default();
    }
}

/// Lien d'un scellement avec son entrée (identifiant de la page qui l'a scellée, gardé en clair
/// dans l'en-tête : une copie en conflit, sous un autre identifiant, reste lisible) et avec le
/// schéma de son contenu.
fn page_aad(entry: &str, schema: u16) -> Vec<u8> {
    format!("inkoi-journal/entry/{entry}/{schema}").into_bytes()
}

fn envelope_aad(kind: &str, key_id: &str) -> Vec<u8> {
    format!("inkoi-journal/{kind}/{key_id}").into_bytes()
}

/// Ligne de `journal_keys`.
struct Envelope {
    key_id: String,
    kdf: KdfParams,
    by_passphrase: Vec<u8>,
    by_recovery: Vec<u8>,
}

/// Contenu stocké d'une entrée scellée.
fn placeholder(key_id: &str, entry: &str, data: &[u8]) -> Value {
    json!({
        SEALED_FIELD: { "v": FORMAT, "key": key_id, "entry": entry, "data": b64(data) },
        "type": "doc",
        "content": []
    })
}

/// Clé, entrée et données d'un contenu scellé.
fn sealed_parts(content: &Value) -> Result<(String, String, Vec<u8>)> {
    let sealed = content.get(SEALED_FIELD).ok_or(CoreError::JournalCorrupt)?;
    if sealed.get("v").and_then(Value::as_u64) != Some(u64::from(FORMAT)) {
        return Err(CoreError::JournalCorrupt);
    }
    let text = |field: &str| {
        sealed
            .get(field)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or(CoreError::JournalCorrupt)
    };
    Ok((text("key")?, text("entry")?, unb64(&text("data")?)?))
}

/// Date de journal d'une apparence (`journal.date`), si c'est une entrée.
fn journal_date(appearance: Option<&Value>) -> Option<&str> {
    appearance?.get("journal")?.get("date")?.as_str()
}

/// Ce que `page_meta` garde en clair d'une entrée scellée.
fn clear_meta(page_id: &str, pinned: bool, date: &str) -> PageMeta {
    PageMeta {
        page_id: page_id.to_owned(),
        pinned,
        tags: Vec::new(),
        appearance: Some(json!({ "journal": { "date": date, "locked": true } })),
        description: None,
    }
}

impl SqliteStore {
    /// État du journal.
    pub fn journal_status(&self) -> Result<JournalStatus> {
        let enabled = self.journal_enabled()?;
        let sealed: i64 =
            self.conn
                .query_row("SELECT count(*) FROM pages WHERE content LIKE ?1", [SEALED_LIKE], |r| {
                    r.get(0)
                })?;
        Ok(JournalStatus {
            enabled,
            unlocked: enabled && self.journal.read().primary.is_some(),
            sealed: sealed as usize,
        })
    }

    pub(crate) fn journal_enabled(&self) -> Result<bool> {
        Ok(self
            .conn
            .query_row("SELECT 1 FROM journal_keys LIMIT 1", [], |_| Ok(()))
            .optional()?
            .is_some())
    }

    fn envelopes(&self) -> Result<Vec<Envelope>> {
        let mut stmt = self
            .conn
            .prepare("SELECT key_id, kdf, by_passphrase, by_recovery FROM journal_keys ORDER BY created_at, key_id")?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
                r.get::<_, Vec<u8>>(3)?,
            ))
        })?;
        let mut out = Vec::new();
        for row in rows {
            let (key_id, kdf, by_passphrase, by_recovery) = row?;
            out.push(Envelope {
                key_id,
                kdf: serde_json::from_str(&kdf).map_err(|_| CoreError::JournalCorrupt)?,
                by_passphrase,
                by_recovery,
            });
        }
        Ok(out)
    }

    /// Active le verrouillage : crée la clé du journal, la scelle par la phrase et par une clé
    /// de secours, scelle toutes les entrées, puis efface de la base ce qui y restait en clair.
    /// Renvoie la clé de secours (24 mots dans la langue `language`), montrée une seule fois.
    pub fn journal_enable(&self, passphrase: &str, language: &str) -> Result<Zeroizing<String>> {
        if passphrase.trim().is_empty() {
            return Err(CoreError::JournalWrongPassphrase);
        }
        let words = self.transaction(|s| {
            if s.journal_enabled()? {
                return Err(CoreError::JournalAlreadyEnabled);
            }
            let key_id = uuid::Uuid::new_v4().to_string();
            let data_key = random_key()?;
            let recovery_key = random_key()?;
            let kdf = KdfParams::recommended()?;
            let by_passphrase = seal(
                &*derive(passphrase, &kdf)?,
                &envelope_aad("passphrase", &key_id),
                &*data_key,
            )?;
            let by_recovery = seal(&recovery_key, &envelope_aad("recovery", &key_id), &*data_key)?;
            s.conn.execute(
                "INSERT INTO journal_keys (key_id, kdf, by_passphrase, by_recovery, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
                params![
                    key_id,
                    serde_json::to_string(&kdf)?,
                    by_passphrase,
                    by_recovery,
                    Utc::now().to_rfc3339()
                ],
            )?;
            s.journal_open_keys(HashMap::from([(key_id, data_key)]))?;
            s.journal_seal_pending()?;
            Ok(recovery::encode(&recovery_key, language))
        })?;
        // Les textes d'avant le scellement ne doivent rester ni dans les pages libres ni dans le
        // journal WAL ; les suivants sont effacés au fil de l'eau.
        self.conn.execute_batch("PRAGMA secure_delete = ON;")?;
        self.purge_deleted_data()?;
        Ok(words)
    }

    /// Ouvre le journal avec la phrase secrète.
    pub fn journal_unlock(&self, passphrase: &str) -> Result<()> {
        let mut keys = HashMap::new();
        for envelope in self.envelopes()? {
            let kek = derive(passphrase, &envelope.kdf)?;
            if let Some(key) = open(
                &kek,
                &envelope_aad("passphrase", &envelope.key_id),
                &envelope.by_passphrase,
            ) {
                keys.insert(envelope.key_id, to_key(&key)?);
            }
        }
        self.journal_unlock_with(keys, CoreError::JournalWrongPassphrase)
    }

    /// Ouvre le journal avec la clé de secours (24 mots).
    pub fn journal_unlock_with_recovery(&self, words: &str) -> Result<()> {
        let recovery_key = recovery::decode(words)?;
        let mut keys = HashMap::new();
        for envelope in self.envelopes()? {
            if let Some(key) = open(
                &recovery_key,
                &envelope_aad("recovery", &envelope.key_id),
                &envelope.by_recovery,
            ) {
                keys.insert(envelope.key_id, to_key(&key)?);
            }
        }
        self.journal_unlock_with(keys, CoreError::JournalWrongRecovery)
    }

    fn journal_unlock_with(&self, keys: HashMap<String, Key>, wrong: CoreError) -> Result<()> {
        if !self.journal_enabled()? {
            return Err(CoreError::JournalNotEnabled);
        }
        if keys.is_empty() {
            return Err(wrong);
        }
        self.journal_open_keys(keys)?;
        // Entrées écrites ici avant que la clé n'arrive (autre appareil) : scellées maintenant.
        if !self.is_reader() {
            self.transaction(|s| s.journal_seal_pending())?;
        }
        Ok(())
    }

    /// Ajoute des clés ouvertes et relit les en-têtes des entrées.
    fn journal_open_keys(&self, keys: HashMap<String, Key>) -> Result<()> {
        let order: Vec<String> = self.envelopes()?.into_iter().map(|e| e.key_id).collect();
        let mut opened = self.journal.write();
        opened.keys.extend(keys);
        opened.primary = order.into_iter().find(|id| opened.keys.contains_key(id));
        drop(opened);
        // En-têtes de toutes les entrées que ces clés ouvrent (arbre, métadonnées).
        let mut stmt = self
            .conn
            .prepare("SELECT id, content, content_schema FROM pages WHERE content LIKE ?1")?;
        let rows = stmt.query_map([SEALED_LIKE], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, u16>(2)?))
        })?;
        let mut heads = HashMap::new();
        for row in rows {
            let (id, raw, schema) = row?;
            let Ok(content) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            if let Ok(Some(plain)) = self.journal_open_plain(schema, &content) {
                heads.insert(
                    id,
                    Head {
                        title: plain.title,
                        icon: plain.icon,
                        meta: plain.meta,
                    },
                );
            }
        }
        self.journal.write().heads.extend(heads);
        Ok(())
    }

    /// Referme le journal : la clé et les textes quittent la mémoire. L'index de recherche est
    /// compacté et le journal WAL vidé, pour qu'aucune trace d'une entrée créée en clair (titre
    /// du modèle) ne reste lisible.
    pub fn journal_lock(&self) -> Result<()> {
        self.journal.forget();
        if !self.is_reader() && self.journal_enabled()? {
            self.conn
                .execute_batch("INSERT INTO search (search) VALUES ('optimize'); PRAGMA wal_checkpoint(TRUNCATE);")?;
        }
        Ok(())
    }

    /// Change la phrase secrète : seule l'enveloppe des clés ouvertes est rescellée.
    pub fn journal_change_passphrase(&self, passphrase: &str) -> Result<()> {
        if passphrase.trim().is_empty() {
            return Err(CoreError::JournalWrongPassphrase);
        }
        let keys: Vec<(String, Key)> = {
            let opened = self.journal.read();
            if opened.primary.is_none() {
                return Err(CoreError::JournalLocked(String::new()));
            }
            opened
                .keys
                .iter()
                .map(|(id, k)| (id.clone(), Zeroizing::new(**k)))
                .collect()
        };
        self.transaction(|s| {
            for (key_id, key) in &keys {
                let kdf = KdfParams::recommended()?;
                let by_passphrase = seal(&*derive(passphrase, &kdf)?, &envelope_aad("passphrase", key_id), &**key)?;
                s.conn.execute(
                    "UPDATE journal_keys SET kdf = ?2, by_passphrase = ?3, updated_at = ?4 WHERE key_id = ?1",
                    params![
                        key_id,
                        serde_json::to_string(&kdf)?,
                        by_passphrase,
                        Utc::now().to_rfc3339()
                    ],
                )?;
            }
            Ok(())
        })?;
        // L'ancienne enveloppe ne doit pas rester dans les pages libres.
        self.purge_deleted_data()
    }

    /// Retire le verrouillage : toutes les entrées sont rendues en clair (et de nouveau
    /// indexées), puis la clé est supprimée. Refusé tant qu'une entrée ne peut pas être ouverte.
    pub fn journal_disable(&self) -> Result<()> {
        self.transaction(|s| {
            if !s.journal_enabled()? {
                return Err(CoreError::JournalNotEnabled);
            }
            let ids: Vec<String> = {
                let mut stmt = s.conn.prepare("SELECT id FROM pages WHERE content LIKE ?1")?;
                let rows = stmt.query_map([SEALED_LIKE], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in &ids {
                s.journal_unseal_now(id)?;
            }
            // Versions scellées restantes (page sortie du journal, à la corbeille) : ouvertes tant
            // que les clés sont là ; celles d'une clé inconnue ne pourraient plus jamais l'être.
            let others: Vec<String> = {
                let mut stmt = s
                    .conn
                    .prepare("SELECT DISTINCT page_id FROM page_versions WHERE sealed = 1")?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in &others {
                s.unseal_versions(id, true)?;
            }
            s.conn.execute("DELETE FROM journal_keys", [])?;
            Ok(())
        })?;
        self.journal.forget();
        self.purge_deleted_data()
    }

    // -----------------------------------------------------------------------------------------
    // Lecture

    /// Ouvre un contenu scellé : `Ok(None)` si sa clé n'est pas ouverte.
    pub(crate) fn journal_open_plain(&self, schema: u16, content: &Value) -> Result<Option<Plain>> {
        let (key_id, entry, data) = sealed_parts(content)?;
        let opened = self.journal.read();
        let Some(key) = opened.keys.get(&key_id) else {
            return Ok(None);
        };
        let plain = open(key, &page_aad(&entry, schema), &data).ok_or(CoreError::JournalCorrupt)?;
        Ok(Some(serde_json::from_slice(&plain)?))
    }

    /// Remplace le contenu scellé d'une page lue par son texte (`JournalLocked` si fermé).
    pub(crate) fn journal_unseal_into(&self, page: &mut Page) -> Result<()> {
        let plain = self
            .journal_open_plain(page.schema, &page.content)?
            .ok_or_else(|| CoreError::JournalLocked(page.id.clone()))?;
        page.title = plain.title;
        page.icon = plain.icon;
        page.cover = plain.cover;
        page.content = plain.content;
        Ok(())
    }

    /// Titre et icône d'une entrée ouverte dans un résumé (arbre).
    /// Un titre en clair sur une entrée scellée n'est qu'une marque ajoutée après le vrai titre
    /// (copie en conflit de la synchronisation).
    pub(crate) fn journal_apply_head(&self, summary: &mut PageSummary) {
        let opened = self.journal.read();
        if let Some(head) = opened.heads.get(&summary.id) {
            summary.title = format!("{}{}", head.title, summary.title);
            summary.icon = head.icon.clone();
        }
    }

    /// Enveloppes de la clé du journal (synchronisation).
    pub fn journal_envelopes(&self) -> Result<Vec<JournalEnvelope>> {
        let mut stmt = self.conn.prepare(
            "SELECT key_id, kdf, by_passphrase, by_recovery, created_at, updated_at
             FROM journal_keys ORDER BY key_id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(JournalEnvelope {
                key_id: r.get(0)?,
                kdf: r.get(1)?,
                by_passphrase: b64(&r.get::<_, Vec<u8>>(2)?),
                by_recovery: b64(&r.get::<_, Vec<u8>>(3)?),
                created_at: r.get(4)?,
                updated_at: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Ajoute les enveloppes reçues d'un autre appareil : une clé inconnue est gardée, une
    /// enveloppe plus récente d'une clé connue (nouvelle phrase) remplace l'ancienne. Rien n'est
    /// jamais retiré. Une enveloppe illisible est ignorée. Vrai si quelque chose a changé.
    pub fn journal_merge_envelopes(&self, envelopes: &[JournalEnvelope]) -> Result<bool> {
        let local: HashMap<String, JournalEnvelope> = self
            .journal_envelopes()?
            .into_iter()
            .map(|e| (e.key_id.clone(), e))
            .collect();
        let mut changed = false;
        self.transaction(|s| {
            for envelope in envelopes {
                let (Ok(by_passphrase), Ok(by_recovery)) =
                    (unb64(&envelope.by_passphrase), unb64(&envelope.by_recovery))
                else {
                    continue;
                };
                if serde_json::from_str::<KdfParams>(&envelope.kdf).is_err() {
                    continue;
                }
                let newer = match local.get(&envelope.key_id) {
                    None => true,
                    Some(known) => {
                        (&envelope.updated_at, &envelope.by_passphrase) > (&known.updated_at, &known.by_passphrase)
                    }
                };
                if !newer {
                    continue;
                }
                s.conn.execute(
                    "INSERT INTO journal_keys (key_id, kdf, by_passphrase, by_recovery, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(key_id) DO UPDATE SET kdf = excluded.kdf, by_passphrase = excluded.by_passphrase,
                        by_recovery = excluded.by_recovery, updated_at = excluded.updated_at",
                    params![
                        envelope.key_id,
                        envelope.kdf,
                        by_passphrase,
                        by_recovery,
                        envelope.created_at,
                        envelope.updated_at
                    ],
                )?;
                changed = true;
            }
            Ok(())
        })?;
        if changed {
            self.conn.execute_batch("PRAGMA secure_delete = ON;")?;
        }
        Ok(changed)
    }

    /// En-tête d'une entrée scellée reçue (synchronisation, import) alors que le journal est
    /// ouvert : son titre s'affiche tout de suite.
    pub(crate) fn journal_refresh_head(&self, id: &str, schema: u16, content: &Value) -> Result<()> {
        if self.journal.read().keys.is_empty() {
            return Ok(());
        }
        if let Some(plain) = self.journal_open_plain(schema, content)? {
            self.journal.write().heads.insert(
                id.to_owned(),
                Head {
                    title: plain.title,
                    icon: plain.icon,
                    meta: plain.meta,
                },
            );
        }
        Ok(())
    }

    /// Métadonnées complètes d'une entrée ouverte (sinon celles gardées en clair).
    pub(crate) fn journal_apply_meta(&self, meta: &mut PageMeta) {
        let opened = self.journal.read();
        if let Some(head) = opened.heads.get(&meta.page_id) {
            meta.appearance = head.meta.appearance.clone();
            meta.tags = head.meta.tags.clone();
            meta.description = head.meta.description.clone();
        }
    }

    /// Entrées scellées ouvertes (leurs métadonnées sont en clair en mémoire seulement).
    pub(crate) fn journal_open_ids(&self) -> Vec<String> {
        self.journal.read().heads.keys().cloned().collect()
    }

    /// L'entrée scellée `id` est ouverte (sa clé est en mémoire).
    pub(crate) fn journal_is_open(&self, id: &str) -> bool {
        self.journal.read().heads.contains_key(id)
    }

    /// La page est une entrée scellée (sans lire son contenu entier).
    pub(crate) fn journal_is_sealed_id(&self, id: &str) -> Result<bool> {
        Ok(self
            .conn
            .query_row(
                "SELECT content LIKE ?2 FROM pages WHERE id = ?1",
                params![id, SEALED_LIKE],
                |r| r.get::<_, bool>(0),
            )
            .optional()?
            .unwrap_or(false))
    }

    // -----------------------------------------------------------------------------------------
    // Écriture

    /// Scelle `plain` pour la page `id` avec la clé principale.
    pub(crate) fn journal_seal_plain(&self, id: &str, schema: u16, plain: &Plain) -> Result<Value> {
        let opened = self.journal.read();
        let key_id = opened
            .primary
            .clone()
            .ok_or_else(|| CoreError::JournalLocked(id.to_owned()))?;
        let key = &opened.keys[&key_id];
        let text = Zeroizing::new(serde_json::to_vec(plain)?);
        let data = seal(key, &page_aad(id, schema), &text)?;
        Ok(placeholder(&key_id, id, &data))
    }

    /// Écrit une entrée scellée : colonnes en clair vidées, contenu scellé, index et état Yjs
    /// retirés ; l'en-tête en mémoire suit.
    pub(crate) fn journal_write_sealed(&self, page: &Page, meta: SealedMeta) -> Result<()> {
        let plain = Plain {
            title: page.title.clone(),
            icon: page.icon.clone(),
            cover: page.cover.clone(),
            content: page.content.clone(),
            meta,
        };
        let stored = self.journal_seal_plain(&page.id, page.schema, &plain)?;
        self.conn
            .prepare_cached(
                "UPDATE pages SET parent_id = ?2, title = '', icon = NULL, cover = NULL, content = ?3,
                              position = ?4, updated_at = ?5, content_schema = ?6
             WHERE id = ?1",
            )?
            .execute(params![
                page.id,
                page.parent_id,
                stored.to_string(),
                page.position,
                page.updated_at.to_rfc3339(),
                // Le schéma est scellé avec le contenu (`page_aad`) : il s'écrit avec lui.
                page.schema,
            ])?;
        // Rien du texte ne reste dans les index ni dans l'état Yjs.
        self.index_search(&page.id, &page.kind, &stored)?;
        self.index_links(&page.id, &page.kind, &stored)?;
        self.index_tasks(&page.id, &page.kind, &stored)?;
        self.conn
            .execute("DELETE FROM doc_pending WHERE page_id = ?1", [&page.id])?;
        self.conn
            .execute("DELETE FROM doc_states WHERE page_id = ?1", [&page.id])?;
        self.journal.write().heads.insert(
            page.id.clone(),
            Head {
                title: plain.title,
                icon: plain.icon,
                meta: plain.meta,
            },
        );
        Ok(())
    }

    /// Métadonnées scellées d'une entrée (en-tête ouvert), ou celles d'une page pas encore
    /// scellée (lues en clair).
    pub(crate) fn journal_sealed_meta(&self, id: &str) -> Result<SealedMeta> {
        if let Some(head) = self.journal.read().heads.get(id) {
            return Ok(head.meta.clone());
        }
        let meta = self.page_meta_raw(id)?;
        Ok(SealedMeta {
            appearance: meta.appearance,
            tags: meta.tags,
            description: meta.description,
        })
    }

    /// Scelle une page en clair qui est une entrée du journal, et réduit ses métadonnées à ce
    /// qui reste en clair.
    fn journal_seal_now(&self, id: &str) -> Result<()> {
        let page = self.get_page(id)?;
        let raw = self.page_meta_raw(id)?;
        let Some(date) = journal_date(raw.appearance.as_ref()).map(str::to_owned) else {
            return Ok(());
        };
        let meta = SealedMeta {
            appearance: raw.appearance.clone(),
            tags: raw.tags.clone(),
            description: raw.description.clone(),
        };
        self.journal_write_sealed(&page, meta)?;
        self.put_page_meta(&clear_meta(id, raw.pinned, &date))?;
        // Ses versions d'avant, en clair, sont scellées à leur tour (ADR 0018 §1).
        self.seal_versions(id)?;
        self.resync_page(id)?;
        Ok(())
    }

    /// Rend une entrée en clair (verrouillage retiré, ou page sortie du journal).
    pub(crate) fn journal_unseal_now(&self, id: &str) -> Result<()> {
        let page = self.get_page(id)?;
        let pinned = self.page_meta_raw(id)?.pinned;
        let meta = self.journal_sealed_meta(id)?;
        self.conn
            .prepare_cached("UPDATE pages SET title = ?2, icon = ?3, cover = ?4, content = ?5 WHERE id = ?1")?
            .execute(params![
                page.id,
                page.title,
                page.icon,
                page.cover.as_ref().map(Value::to_string),
                page.content.to_string()
            ])?;
        self.index_search(&page.id, &page.kind, &page.content)?;
        self.index_links(&page.id, &page.kind, &page.content)?;
        self.index_tasks(&page.id, &page.kind, &page.content)?;
        self.put_page_meta(&PageMeta {
            page_id: id.to_owned(),
            pinned,
            tags: meta.tags,
            appearance: meta.appearance,
            description: meta.description,
        })?;
        // Ses versions scellées reviennent en clair (ADR 0018 §1).
        self.unseal_versions(id, false)?;
        self.journal.write().heads.remove(id);
        self.resync_page(id)?;
        Ok(())
    }

    /// Scelle les entrées du journal encore en clair (activation, déverrouillage, nouvelle
    /// entrée, page importée). Sans effet si le journal n'est pas activé et ouvert.
    pub(crate) fn journal_seal_pending(&self) -> Result<usize> {
        if self.journal.read().primary.is_none() || !self.journal_enabled()? {
            return Ok(0);
        }
        let ids: Vec<String> = {
            let mut stmt = self.conn.prepare(
                "SELECT p.id FROM pages p JOIN page_meta m ON m.page_id = p.id
                 WHERE p.kind = 'document' AND p.content NOT LIKE ?1
                   AND json_extract(m.appearance, '$.journal.date') IS NOT NULL",
            )?;
            let rows = stmt.query_map([SEALED_LIKE], |r| r.get(0))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        for id in &ids {
            match self.journal_seal_now(id) {
                // Contenu illisible ou d'une version plus récente : laissé tel quel (quarantaine).
                Err(CoreError::CorruptContent(_) | CoreError::ReadOnlyContent(_)) => {}
                other => other?,
            }
        }
        Ok(ids.len())
    }

    /// Une page en clair devient-elle une entrée à sceller ? (date de journal posée sur un
    /// document alors que le verrouillage est activé). Fermé, la page n'est pas écrite.
    pub(crate) fn journal_check_new_entry(&self, id: &str, appearance: Option<&Value>) -> Result<()> {
        if journal_date(appearance).is_none() || !self.journal_enabled()? {
            return Ok(());
        }
        if self.kind_and_schema(id)?.0 != PageKind::Document {
            return Ok(());
        }
        if self.journal.read().primary.is_none() {
            return Err(CoreError::JournalLocked(id.to_owned()));
        }
        Ok(())
    }

    /// Change les métadonnées d'une entrée scellée : épingle en clair, le reste scellé avec elle.
    /// Une apparence sans date de journal sort la page du journal (elle redevient en clair).
    pub(crate) fn journal_update_meta(&self, meta: &PageMeta) -> Result<()> {
        let id = meta.page_id.as_str();
        let sealed = SealedMeta {
            appearance: meta.appearance.clone(),
            tags: meta.tags.clone(),
            description: meta.description.clone(),
        };
        match journal_date(meta.appearance.as_ref()).map(str::to_owned) {
            Some(date) => {
                let page = self.get_page(id)?;
                self.journal_write_sealed(&page, sealed)?;
                self.put_page_meta(&clear_meta(id, meta.pinned, &date))
            }
            None => {
                match self.journal.write().heads.get_mut(id) {
                    Some(head) => head.meta = sealed,
                    None => return Err(CoreError::JournalLocked(id.to_owned())),
                }
                self.put_page_meta(&PageMeta {
                    appearance: None,
                    tags: Vec::new(),
                    description: None,
                    ..meta.clone()
                })?;
                self.journal_unseal_now(id)
            }
        }
    }
}

fn to_key(bytes: &[u8]) -> Result<Key> {
    let array: [u8; 32] = bytes.try_into().map_err(|_| CoreError::JournalCorrupt)?;
    Ok(Zeroizing::new(array))
}
