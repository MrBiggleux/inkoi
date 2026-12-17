//! Historique des versions des pages (V1.1, ADR 0018).
//!
//! Une version est un **instantané complet** de la page telle qu'elle est stockée, découpé en
//! **morceaux** rangés par leur empreinte (BLAKE3, 16 octets) et compressés (deflate). Deux
//! versions qui partagent un bloc, une ligne ou une page de carnet ne le stockent qu'une fois.
//! Pas de chaîne de différences : chaque version se relit seule.
//!
//! Découpage (`layout` du manifeste) :
//!
//! | Page                                 | Coquille                      | Morceaux                         |
//! | ------------------------------------ | ----------------------------- | -------------------------------- |
//! | Document (`content` en liste)        | contenu sans ses blocs        | un bloc de premier niveau chacun |
//! | Base aux lignes rangées (`db_rows`)  | contenu (`rows: []`)          | une ligne et son contenu riche   |
//! | Carnet de schéma 2                   | contenu (`pages: []`)         | une page et ses tracés           |
//! | Tableau blanc rangé par régions      | enveloppe (cadres, connecteurs) | les objets d'une région chacun |
//! | Entrée scellée du journal, le reste  | contenu entier                | aucun                            |
//!
//! **Journal** : on versionne la forme stockée. Une entrée scellée l'est donc dans sa version
//! (contenu, titre et métadonnées chiffrés avec la clé du journal) ; sa liste se lit (dates), son
//! contenu ne s'ouvre que journal déverrouillé (`JournalLocked` sinon).
//!
//! **Jamais indexé** : ni la recherche, ni les tâches, ni les liens, ni l'IA, ni le serveur MCP ne
//! lisent ces tables ; seule la page courante compte.
//!
//! **Morceaux** : rangés par page (`page_id`, `hash`) plutôt que comptés (`refs` de l'ADR) : créer
//! une version n'écrit que ses morceaux nouveaux, sans toucher aux autres ; supprimer une version
//! retire ceux qu'aucune autre version de la page n'utilise. Une page supprimée pour de bon (hors
//! de la corbeille) emporte ses versions ([`SqliteStore::drop_orphan_versions`]) ; mise à la
//! corbeille, elle les garde.

use std::collections::HashSet;
use std::io::{Read, Write};

use chrono::{DateTime, SecondsFormat, Utc};
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

mod restore;
mod retention;
mod transfer;
pub use retention::{VersionPolicy, VersionsUsage, AUTO_EVERY_MINUTES};
pub use transfer::{NamedVersion, VersionRecord, VERSIONS_DELETED_KEY, VERSIONS_SYNC_KEY, VERSION_RECORD_FORMAT};

use crate::error::{CoreError, Result};
use crate::model::{Page, PageKind, PageMeta};
use crate::store::SqliteStore;

/// Migration : les versions et leurs morceaux. Pas de clé étrangère vers `pages` : une page mise
/// à la corbeille sort de `pages` mais garde ses versions.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE page_versions (
        id          TEXT PRIMARY KEY,
        page_id     TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        origin      TEXT NOT NULL,
        label       TEXT,
        pinned      INTEGER NOT NULL DEFAULT 0,
        kind        TEXT NOT NULL,
        schema      INTEGER NOT NULL,
        title       TEXT NOT NULL,
        icon        TEXT,
        meta        TEXT NOT NULL,
        manifest    BLOB NOT NULL,
        bytes       INTEGER NOT NULL,
        hash        TEXT NOT NULL,
        sealed      INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX page_versions_page ON page_versions(page_id, created_at);
    CREATE TABLE version_chunks (
        page_id  TEXT NOT NULL,
        hash     BLOB NOT NULL,
        data     BLOB NOT NULL,
        PRIMARY KEY (page_id, hash)
    ) WITHOUT ROWID;
"#;

/// Pourquoi une version a été créée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum VersionOrigin {
    /// Au fil de l'édition (V1.2).
    Auto,
    /// « Enregistrer une version… ».
    Manual,
    BeforeRestore,
    BeforeAi,
    BeforeImport,
    BeforeSync,
    BeforeConvert,
    /// Avant la réparation d'une page touchée par #635 (#638).
    BeforeRepair,
    /// Contenu d'une page importée d'une archive, quand la page a rejoint son état Yjs resté ici
    /// (#647). Une version d'Inkoi qui ne la connaît pas la montre comme automatique.
    FromArchive,
}

impl VersionOrigin {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Manual => "manual",
            Self::BeforeRestore => "before-restore",
            Self::BeforeAi => "before-ai",
            Self::BeforeImport => "before-import",
            Self::BeforeSync => "before-sync",
            Self::BeforeConvert => "before-convert",
            Self::BeforeRepair => "before-repair",
            Self::FromArchive => "from-archive",
        }
    }

    fn parse(text: &str) -> Self {
        match text {
            "manual" => Self::Manual,
            "before-restore" => Self::BeforeRestore,
            "before-ai" => Self::BeforeAi,
            "before-import" => Self::BeforeImport,
            "before-sync" => Self::BeforeSync,
            "before-convert" => Self::BeforeConvert,
            "before-repair" => Self::BeforeRepair,
            "from-archive" => Self::FromArchive,
            _ => Self::Auto,
        }
    }
}

/// Une version dans la liste d'une page (sans son contenu).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct VersionSummary {
    pub id: String,
    pub page_id: String,
    #[cfg_attr(test, ts(type = "string"))]
    pub created_at: DateTime<Utc>,
    pub origin: VersionOrigin,
    /// Nom donné par l'utilisateur ; une version nommée est épinglée.
    pub label: Option<String>,
    pub pinned: bool,
    pub kind: PageKind,
    /// Titre stocké (vide pour une entrée scellée du journal : il est chiffré dans la version).
    pub title: String,
    pub icon: Option<String>,
    /// Taille du contenu de la version, non compressé (octets).
    #[cfg_attr(test, ts(type = "number"))]
    pub bytes: u64,
    /// Entrée du journal : ne s'ouvre que journal déverrouillé.
    pub sealed: bool,
    /// Nombre de morceaux : blocs de premier niveau (document), lignes (base), pages (carnet) ;
    /// 0 pour un contenu gardé entier.
    pub parts: u32,
}

/// Une version complète : la page telle qu'elle était (contenu assemblé) et ses métadonnées.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PageVersion {
    pub summary: VersionSummary,
    pub page: Page,
    /// Épinglage, étiquettes, apparence et description de la page à ce moment.
    pub meta: Option<PageMeta>,
    /// Espace de la page à ce moment.
    pub space_id: Option<String>,
}

/// Découpage d'une version.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Layout {
    Whole,
    Blocks,
    Rows,
    Pages,
    /// Tableau blanc (ADR 0023 §4) : un morceau par région, la liste de ses objets.
    Regions,
}

/// Empreinte d'un morceau : BLAKE3 tronqué à 16 octets.
type Hash = [u8; 16];

/// Liste des morceaux d'une version, en binaire (pas de JSON à relire pour 20 000 lignes) :
/// format (1), découpage, empreinte de la coquille, puis celle de chaque morceau.
#[derive(Debug)]
struct Manifest {
    layout: Layout,
    shell: Hash,
    parts: Vec<Hash>,
}

impl Manifest {
    fn encode(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(2 + 16 * (1 + self.parts.len()));
        bytes.push(1);
        bytes.push(match self.layout {
            Layout::Whole => 0,
            Layout::Blocks => 1,
            Layout::Rows => 2,
            Layout::Pages => 3,
            Layout::Regions => 4,
        });
        bytes.extend_from_slice(&self.shell);
        for part in &self.parts {
            bytes.extend_from_slice(part);
        }
        bytes
    }

    fn decode(bytes: &[u8]) -> Result<Manifest> {
        let corrupt = || CoreError::VersionCorrupt("manifeste".into());
        if bytes.len() < 18 || bytes[0] != 1 || !(bytes.len() - 2).is_multiple_of(16) {
            return Err(corrupt());
        }
        let layout = match bytes[1] {
            0 => Layout::Whole,
            1 => Layout::Blocks,
            2 => Layout::Rows,
            3 => Layout::Pages,
            4 => Layout::Regions,
            _ => return Err(corrupt()),
        };
        let mut hashes = bytes[2..].as_chunks::<16>().0.iter().copied();
        let shell = hashes.next().ok_or_else(corrupt)?;
        Ok(Manifest {
            layout,
            shell,
            parts: hashes.collect(),
        })
    }

    fn hashes(&self) -> impl Iterator<Item = &Hash> {
        std::iter::once(&self.shell).chain(&self.parts)
    }

    /// Format de l'enregistrement qui porte ce manifeste d'un appareil à l'autre
    /// ([`VersionRecord`]). Le découpage par régions est le format 2 : une version d'Inkoi qui ne
    /// le connaît pas le laisse de côté comme « plus récent », au lieu de le compter illisible à
    /// chaque passage (essai sur le code d'avant, ADR 0023). Les autres découpages gardent le
    /// format 1, qu'elle lit.
    fn record_format(&self) -> u8 {
        match self.layout {
            Layout::Regions => 2,
            _ => 1,
        }
    }
}

/// Instantané avant rangement : textes de la coquille et des morceaux.
struct Snapshot {
    layout: Layout,
    shell: String,
    parts: Vec<Part>,
}

/// Morceau d'un instantané : un texte, ou une paire de JSON en base (ligne et contenu riche, page
/// et tracés) hachée sans être recopiée ; son texte `[a,b]` n'est construit que s'il est nouveau.
enum Part {
    Text(String),
    Pair(String, Option<String>),
}

impl Part {
    fn len(&self) -> usize {
        match self {
            Part::Text(text) => text.len(),
            Part::Pair(a, b) => a.len() + b.as_deref().map_or(4, str::len) + 3,
        }
    }

    fn hash(&self) -> Hash {
        match self {
            Part::Text(text) => digest(text.as_bytes()),
            // Même empreinte que le texte `[a,b]` : le format rangé ne dépend pas du chemin.
            Part::Pair(a, b) => {
                let mut h = blake3::Hasher::new();
                h.update(b"[");
                h.update(a.as_bytes());
                h.update(b",");
                h.update(b.as_deref().unwrap_or("null").as_bytes());
                h.update(b"]");
                let mut short = [0; 16];
                short.copy_from_slice(&h.finalize().as_bytes()[..16]);
                short
            }
        }
    }

    fn text(&self) -> String {
        match self {
            Part::Text(text) => text.clone(),
            Part::Pair(a, b) => pair(a, b.as_deref()),
        }
    }
}

fn digest(bytes: &[u8]) -> Hash {
    let hash = blake3::hash(bytes);
    let mut short = [0; 16];
    short.copy_from_slice(&hash.as_bytes()[..16]);
    short
}

fn hex(hash: &[u8]) -> String {
    hash.iter().map(|b| format!("{b:02x}")).collect()
}

/// En dessous, un morceau est rangé tel quel : deflate coûterait plus qu'il ne gagne.
const COMPRESS_FROM: usize = 512;

/// Morceau rangé : un octet de format (0 : tel quel, 1 : deflate), puis les données.
fn pack(text: &[u8]) -> Result<Vec<u8>> {
    if text.len() < COMPRESS_FROM {
        let mut bytes = Vec::with_capacity(text.len() + 1);
        bytes.push(0);
        bytes.extend_from_slice(text);
        return Ok(bytes);
    }
    // L'octet de format précède le flux compressé : le codeur écrit à la suite.
    let mut head = Vec::with_capacity(text.len() / 3 + 16);
    head.push(1);
    let mut encoder = DeflateEncoder::new(head, Compression::fast());
    encoder.write_all(text).map_err(io)?;
    encoder.finish().map_err(io)
}

pub(crate) fn unpack(bytes: &[u8]) -> Result<String> {
    match bytes.split_first() {
        Some((0, raw)) => String::from_utf8(raw.to_vec()).map_err(|e| CoreError::VersionCorrupt(e.to_string())),
        Some((1, packed)) => {
            let mut text = String::new();
            DeflateDecoder::new(packed).read_to_string(&mut text).map_err(io)?;
            Ok(text)
        }
        _ => Err(CoreError::VersionCorrupt("morceau".into())),
    }
}

fn io(error: std::io::Error) -> CoreError {
    CoreError::VersionCorrupt(error.to_string())
}

/// `[a, b]` en JSON sans réécrire `a` ni `b` (déjà des JSON compacts en base) : morceau d'une
/// ligne de base (données, contenu riche) ou d'une page de carnet (page, tracés).
fn pair(first: &str, second: Option<&str>) -> String {
    let second = second.unwrap_or("null");
    let mut text = String::with_capacity(first.len() + second.len() + 3);
    text.push('[');
    text.push_str(first);
    text.push(',');
    text.push_str(second);
    text.push(']');
    text
}

/// Document découpé en blocs de premier niveau ; un contenu d'une autre forme reste entier.
fn split_document(content: String) -> Snapshot {
    let Ok(Value::Object(mut doc)) = serde_json::from_str::<Value>(&content) else {
        return Snapshot {
            layout: Layout::Whole,
            shell: content,
            parts: Vec::new(),
        };
    };
    let Some(Value::Array(blocks)) = doc.get_mut("content").map(std::mem::take) else {
        return Snapshot {
            layout: Layout::Whole,
            shell: content,
            parts: Vec::new(),
        };
    };
    doc.insert("content".into(), Value::Array(Vec::new()));
    Snapshot {
        layout: Layout::Blocks,
        shell: Value::Object(doc).to_string(),
        parts: blocks.iter().map(|b| Part::Text(b.to_string())).collect(),
    }
}

/// Empreinte d'une version entière : deux versions identiques de suite ne sont pas créées.
fn version_hash(manifest: &[u8], title: &str, icon: Option<&str>, meta: &str, kind: &PageKind, schema: u16) -> String {
    let mut h = blake3::Hasher::new();
    h.update(manifest);
    for field in [title, icon.unwrap_or(""), meta, kind.as_str(), &schema.to_string()] {
        h.update(&[0]);
        h.update(field.as_bytes());
    }
    hex(&h.finalize().as_bytes()[..16])
}

/// Ligne `page_versions` lue.
struct Row {
    summary: VersionSummary,
    schema: u16,
    meta: String,
    manifest: Vec<u8>,
    hash: String,
}

const VERSION_COLUMNS: &str =
    "id, page_id, created_at, origin, label, pinned, kind, title, icon, bytes, sealed, schema, meta, manifest, hash";

fn version_from_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Row> {
    let created: String = row.get(2)?;
    Ok(Row {
        summary: VersionSummary {
            id: row.get(0)?,
            page_id: row.get(1)?,
            created_at: DateTime::parse_from_rfc3339(&created)
                .map(|d| d.with_timezone(&Utc))
                .unwrap_or_default(),
            origin: VersionOrigin::parse(&row.get::<_, String>(3)?),
            label: row.get(4)?,
            pinned: row.get(5)?,
            kind: PageKind::parse(&row.get::<_, String>(6)?),
            title: row.get(7)?,
            icon: row.get(8)?,
            bytes: row.get::<_, i64>(9)?.max(0) as u64,
            sealed: row.get(10)?,
            parts: 0,
        },
        schema: row.get(11)?,
        meta: row.get(12)?,
        manifest: row.get(13)?,
        hash: row.get(14)?,
    })
    .map(|mut row: Row| {
        row.summary.parts = parts_of(&row.manifest);
        row
    })
}

/// Nombre de morceaux d'un manifeste, lu sans le décoder (format 1 : 2 octets, coquille, morceaux).
fn parts_of(manifest: &[u8]) -> u32 {
    match manifest {
        [1, 1..=4, ..] if manifest.len() >= 18 => ((manifest.len() - 18) / 16) as u32,
        _ => 0,
    }
}

fn manifest_of(row: &Row) -> Result<Manifest> {
    Manifest::decode(&row.manifest)
}

impl SqliteStore {
    /// Crée une version de l'état actuel d'une page. Si la dernière version est identique, rien
    /// n'est créé et elle est rendue (nommée et épinglée si `label` est donné).
    pub fn create_version(&self, page_id: &str, origin: VersionOrigin, label: Option<&str>) -> Result<VersionSummary> {
        let label = label.map(str::trim).filter(|l| !l.is_empty());
        self.transaction(|s| s.create_version_inner(page_id, origin, label))
    }

    fn create_version_inner(
        &self,
        page_id: &str,
        origin: VersionOrigin,
        label: Option<&str>,
    ) -> Result<VersionSummary> {
        let (kind, schema, title, icon, cover, content, space): (
            String,
            u16,
            String,
            Option<String>,
            Option<String>,
            String,
            Option<String>,
        ) = self
            .conn
            .query_row(
                "SELECT kind, content_schema, title, icon, cover, content, space_id FROM pages WHERE id = ?1",
                [page_id],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(page_id.to_owned()))?;
        let kind = PageKind::parse(&kind);
        let sealed = crate::journal::is_sealed_raw(&content);
        let snapshot = self.snapshot(page_id, &kind, schema, sealed, content)?;
        let meta = json!({
            "cover": cover.as_deref().and_then(|c| serde_json::from_str::<Value>(c).ok()),
            "spaceId": space,
            "meta": self.page_meta_raw(page_id)?,
        })
        .to_string();

        let manifest = Manifest {
            layout: snapshot.layout,
            shell: digest(snapshot.shell.as_bytes()),
            parts: snapshot.parts.iter().map(Part::hash).collect(),
        };
        let encoded = manifest.encode();
        let hash = version_hash(&encoded, &title, icon.as_deref(), &meta, &kind, schema);

        // Dernière version de la page : identique, on la garde ; sinon ses morceaux sont connus.
        let last = self
            .conn
            .query_row(
                &format!("SELECT {VERSION_COLUMNS} FROM page_versions WHERE page_id = ?1 ORDER BY rowid DESC LIMIT 1"),
                [page_id],
                version_from_row,
            )
            .optional()?;
        if let Some(last) = &last {
            if last.hash == hash {
                let mut summary = last.summary.clone();
                if let Some(label) = label {
                    self.conn.execute(
                        "UPDATE page_versions SET label = ?2, pinned = 1 WHERE id = ?1",
                        params![summary.id, label],
                    )?;
                    summary.label = Some(label.to_owned());
                    summary.pinned = true;
                }
                return Ok(summary);
            }
        }
        let mut known: HashSet<Hash> = match &last {
            Some(last) => manifest_of(last)?.hashes().copied().collect(),
            None => HashSet::new(),
        };

        let bytes = self.store_chunks(page_id, &snapshot, &manifest, &mut known)?;

        let summary = VersionSummary {
            id: uuid::Uuid::new_v4().to_string(),
            page_id: page_id.to_owned(),
            created_at: Utc::now(),
            origin,
            label: label.map(str::to_owned),
            pinned: label.is_some(),
            kind: kind.clone(),
            title,
            icon,
            bytes,
            sealed,
            parts: if manifest.layout == Layout::Whole {
                0
            } else {
                manifest.parts.len() as u32
            },
        };
        self.conn.execute(
            "INSERT INTO page_versions (id, page_id, created_at, origin, label, pinned, kind, schema, title, icon,
                                        meta, manifest, bytes, hash, sealed)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
            params![
                summary.id,
                page_id,
                summary.created_at.to_rfc3339_opts(SecondsFormat::Millis, true),
                origin.as_str(),
                summary.label,
                summary.pinned,
                kind.as_str(),
                schema,
                summary.title,
                summary.icon,
                meta,
                encoded,
                bytes as i64,
                hash,
                sealed,
            ],
        )?;
        Ok(summary)
    }

    /// Range les morceaux d'un instantané qui ne le sont pas déjà (`known` : déjà rangés) ; rend la
    /// taille non compressée de l'instantané.
    fn store_chunks(
        &self,
        page_id: &str,
        snapshot: &Snapshot,
        manifest: &Manifest,
        known: &mut HashSet<Hash>,
    ) -> Result<u64> {
        let mut exists = self
            .conn
            .prepare_cached("SELECT 1 FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
        let mut insert = self
            .conn
            .prepare_cached("INSERT INTO version_chunks (page_id, hash, data) VALUES (?1, ?2, ?3)")?;
        let mut bytes = 0u64;
        let shell = Part::Text(String::new());
        let parts = std::iter::once(&shell).chain(&snapshot.parts);
        for (index, (hash, part)) in manifest.hashes().zip(parts).enumerate() {
            bytes += if index == 0 { snapshot.shell.len() } else { part.len() } as u64;
            if !known.insert(*hash) {
                continue;
            }
            if exists
                .query_row(params![page_id, &hash[..]], |_| Ok(()))
                .optional()?
                .is_none()
            {
                let text = if index == 0 {
                    snapshot.shell.clone()
                } else {
                    part.text()
                };
                insert.execute(params![page_id, &hash[..], pack(text.as_bytes())?])?;
            }
        }
        Ok(bytes)
    }

    /// Réécrit une version existante avec un autre contenu (scellement, ouverture), puis retire
    /// les morceaux devenus inutiles.
    #[allow(clippy::too_many_arguments)]
    fn rewrite_version(
        &self,
        row: &Row,
        snapshot: Snapshot,
        title: &str,
        icon: Option<&str>,
        meta: &str,
        sealed: bool,
    ) -> Result<()> {
        let page_id = &row.summary.page_id;
        let manifest = Manifest {
            layout: snapshot.layout,
            shell: digest(snapshot.shell.as_bytes()),
            parts: snapshot.parts.iter().map(Part::hash).collect(),
        };
        let bytes = self.store_chunks(page_id, &snapshot, &manifest, &mut HashSet::new())?;
        let encoded = manifest.encode();
        let hash = version_hash(&encoded, title, icon, meta, &row.summary.kind, row.schema);
        self.conn.execute(
            "UPDATE page_versions SET title = ?2, icon = ?3, meta = ?4, manifest = ?5, bytes = ?6, hash = ?7,
                                      sealed = ?8
             WHERE id = ?1",
            params![row.summary.id, title, icon, meta, encoded, bytes as i64, hash, sealed],
        )?;
        self.prune_chunks(page_id)
    }

    /// Retire les morceaux d'une page qu'aucune de ses versions n'utilise plus.
    fn prune_chunks(&self, page_id: &str) -> Result<()> {
        let mut kept: HashSet<Hash> = HashSet::new();
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT {VERSION_COLUMNS} FROM page_versions WHERE page_id = ?1"
        ))?;
        for row in stmt.query_map([page_id], version_from_row)? {
            kept.extend(manifest_of(&row?)?.hashes());
        }
        let stored: Vec<Vec<u8>> = self
            .conn
            .prepare_cached("SELECT hash FROM version_chunks WHERE page_id = ?1")?
            .query_map([page_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
        for hash in stored {
            let known = <Hash>::try_from(hash.as_slice()).is_ok_and(|h| kept.contains(&h));
            if !known {
                delete.execute(params![page_id, hash])?;
            }
        }
        Ok(())
    }

    fn versions_of(&self, page_id: &str, sealed: bool) -> Result<Vec<Row>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT {VERSION_COLUMNS} FROM page_versions WHERE page_id = ?1 AND sealed = ?2"
        ))?;
        let rows = stmt.query_map(params![page_id, sealed], version_from_row)?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Une entrée du journal vient d'être scellée : ses versions en clair le sont aussi, avec la
    /// clé du journal (aucun texte ne reste lisible dans la base).
    pub(crate) fn seal_versions(&self, page_id: &str) -> Result<()> {
        for row in self.versions_of(page_id, false)? {
            let version = self.get_version(&row.summary.id)?;
            let plain = crate::journal::Plain {
                title: version.page.title,
                icon: version.page.icon,
                cover: version.page.cover,
                content: version.page.content,
                meta: crate::journal::SealedMeta {
                    appearance: version.meta.as_ref().and_then(|m| m.appearance.clone()),
                    tags: version.meta.as_ref().map(|m| m.tags.clone()).unwrap_or_default(),
                    description: version.meta.as_ref().and_then(|m| m.description.clone()),
                },
            };
            let sealed = self.journal_seal_plain(page_id, row.schema, &plain)?;
            let meta = json!({ "cover": null, "spaceId": version.space_id, "meta": null }).to_string();
            let snapshot = Snapshot {
                layout: Layout::Whole,
                shell: sealed.to_string(),
                parts: Vec::new(),
            };
            self.rewrite_version(&row, snapshot, "", None, &meta, true)?;
        }
        Ok(())
    }

    /// Une entrée revient en clair (sortie du journal, verrouillage retiré) : ses versions
    /// scellées aussi. `drop_unreadable` : une version d'une clé fermée est retirée (elle ne
    /// pourrait plus jamais s'ouvrir), sinon `JournalLocked`.
    pub(crate) fn unseal_versions(&self, page_id: &str, drop_unreadable: bool) -> Result<()> {
        for row in self.versions_of(page_id, true)? {
            let manifest = manifest_of(&row)?;
            let data: Vec<u8> = self.conn.query_row(
                "SELECT data FROM version_chunks WHERE page_id = ?1 AND hash = ?2",
                params![page_id, &manifest.shell[..]],
                |r| r.get(0),
            )?;
            let stored: Value = serde_json::from_str(&unpack(&data)?)?;
            let Some(plain) = self.journal_open_plain(row.schema, &stored)? else {
                if drop_unreadable {
                    self.delete_version(&row.summary.id)?;
                    continue;
                }
                return Err(CoreError::JournalLocked(page_id.to_owned()));
            };
            let old: Value = serde_json::from_str(&row.meta).unwrap_or(Value::Null);
            let meta = json!({
                "cover": plain.cover,
                "spaceId": old.get("spaceId").cloned().unwrap_or(Value::Null),
                "meta": PageMeta {
                    page_id: page_id.to_owned(),
                    pinned: false,
                    tags: plain.meta.tags,
                    appearance: plain.meta.appearance,
                    description: plain.meta.description,
                },
            })
            .to_string();
            let snapshot = split_document(plain.content.to_string());
            self.rewrite_version(&row, snapshot, &plain.title, plain.icon.as_deref(), &meta, false)?;
        }
        Ok(())
    }

    /// Découpe la forme stockée d'une page (voir le tableau du module).
    fn snapshot(&self, page_id: &str, kind: &PageKind, schema: u16, sealed: bool, content: String) -> Result<Snapshot> {
        let whole = |shell: String| Snapshot {
            layout: Layout::Whole,
            shell,
            parts: Vec::new(),
        };
        if sealed {
            return Ok(whole(content));
        }
        match kind {
            PageKind::Document => Ok(split_document(content)),
            PageKind::Database => {
                let rows = self.stored_rows_with_content(page_id)?;
                if rows.is_empty() {
                    return Ok(whole(content));
                }
                Ok(Snapshot {
                    layout: Layout::Rows,
                    shell: content,
                    parts: rows.into_iter().map(|(data, rich)| Part::Pair(data, rich)).collect(),
                })
            }
            PageKind::Notebook if crate::notebook_pages::is_stored_schema(schema) => {
                let mut stmt = self.conn.prepare_cached(
                    "SELECT meta, strokes FROM notebook_pages WHERE notebook_id = ?1 ORDER BY position",
                )?;
                let parts: Vec<Part> = stmt
                    .query_map([page_id], |r| Ok(Part::Pair(r.get(0)?, Some(r.get(1)?))))?
                    .collect::<rusqlite::Result<_>>()?;
                if parts.is_empty() {
                    return Ok(whole(content));
                }
                Ok(Snapshot {
                    layout: Layout::Pages,
                    shell: content,
                    parts,
                })
            }
            PageKind::Whiteboard if crate::content::is_writable(kind, schema) => {
                // Un tableau resté entier dans son JSON (pas encore rangé) n'a pas de région :
                // il est gardé entier.
                let parts: Vec<Part> = self
                    .stored_whiteboard_regions(page_id)?
                    .into_iter()
                    .map(|region| Part::Text(region.items))
                    .collect();
                if parts.is_empty() {
                    return Ok(whole(content));
                }
                Ok(Snapshot {
                    layout: Layout::Regions,
                    shell: content,
                    parts,
                })
            }
            _ => Ok(whole(content)),
        }
    }

    /// Versions d'une page, la plus récente d'abord (page à la corbeille comprise).
    pub fn list_versions(&self, page_id: &str) -> Result<Vec<VersionSummary>> {
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT {VERSION_COLUMNS} FROM page_versions WHERE page_id = ?1 ORDER BY rowid DESC"
        ))?;
        let rows = stmt.query_map([page_id], version_from_row)?;
        Ok(rows.map(|r| r.map(|r| r.summary)).collect::<rusqlite::Result<_>>()?)
    }

    fn version_row(&self, version_id: &str) -> Result<Row> {
        self.conn
            .query_row(
                &format!("SELECT {VERSION_COLUMNS} FROM page_versions WHERE id = ?1"),
                [version_id],
                version_from_row,
            )
            .optional()?
            .ok_or_else(|| CoreError::VersionNotFound(version_id.to_owned()))
    }

    /// Une version complète, contenu réassemblé. Entrée scellée : ouverte seulement si le journal
    /// est déverrouillé (`JournalLocked` sinon).
    pub fn get_version(&self, version_id: &str) -> Result<PageVersion> {
        let row = self.version_row(version_id)?;
        let manifest = manifest_of(&row)?;
        let page_id = row.summary.page_id.clone();
        let mut chunk = self
            .conn
            .prepare_cached("SELECT data FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
        let mut read = |hash: &Hash| -> Result<String> {
            let data: Vec<u8> = chunk
                .query_row(params![page_id, &hash[..]], |r| r.get(0))
                .optional()?
                .ok_or_else(|| CoreError::VersionCorrupt(format!("morceau manquant : {}", hex(hash))))?;
            unpack(&data)
        };
        let shell = read(&manifest.shell)?;
        let mut content: Value = serde_json::from_str(&shell)?;
        let parts = manifest
            .parts
            .iter()
            .map(|h| read(h).and_then(|t| Ok(serde_json::from_str::<Value>(&t)?)))
            .collect::<Result<Vec<Value>>>()?;
        match manifest.layout {
            Layout::Whole => {}
            Layout::Blocks => content["content"] = Value::Array(parts),
            Layout::Rows => {
                content["rows"] = Value::Array(
                    parts
                        .into_iter()
                        .map(|part| match part {
                            Value::Array(mut pair) if pair.len() == 2 => {
                                let rich = pair.pop().unwrap_or(Value::Null);
                                let mut row = pair.pop().unwrap_or(Value::Null);
                                if let (false, Some(object)) = (rich.is_null(), row.as_object_mut()) {
                                    object.insert("content".into(), rich);
                                }
                                row
                            }
                            other => other,
                        })
                        .collect(),
                )
            }
            Layout::Pages => {
                content["pages"] = Value::Array(
                    parts
                        .into_iter()
                        .map(|part| match part {
                            Value::Array(mut pair) if pair.len() == 2 => {
                                let strokes = pair.pop().unwrap_or(Value::Null);
                                let mut page = pair.pop().unwrap_or(Value::Null);
                                page["strokes"] = strokes;
                                page
                            }
                            other => other,
                        })
                        .collect(),
                )
            }
            Layout::Regions => {
                // La forme d'échange : les objets de l'enveloppe, puis ceux de chaque région.
                let mut items = match content.get_mut("items").map(Value::take) {
                    Some(Value::Array(items)) => items,
                    _ => Vec::new(),
                };
                for part in parts {
                    match part {
                        Value::Array(region) => items.extend(region),
                        other => items.push(other),
                    }
                }
                content["items"] = Value::Array(items);
            }
        }
        let meta: Value = serde_json::from_str(&row.meta).unwrap_or(Value::Null);
        let mut page = Page {
            id: page_id,
            parent_id: None,
            title: row.summary.title.clone(),
            icon: row.summary.icon.clone(),
            cover: meta.get("cover").filter(|c| !c.is_null()).cloned(),
            kind: row.summary.kind.clone(),
            content,
            schema: row.schema,
            position: 0.0,
            created_at: row.summary.created_at,
            updated_at: row.summary.created_at,
        };
        if row.summary.sealed {
            self.journal_unseal_into(&mut page)?;
        }
        Ok(PageVersion {
            summary: row.summary,
            page,
            meta: meta.get("meta").and_then(|m| serde_json::from_value(m.clone()).ok()),
            space_id: meta.get("spaceId").and_then(Value::as_str).map(str::to_owned),
        })
    }

    /// Nomme une version (et l'épingle), ou retire son nom (`None` : plus épinglée).
    pub fn label_version(&self, version_id: &str, label: Option<&str>) -> Result<VersionSummary> {
        let label = label.map(str::trim).filter(|l| !l.is_empty());
        match self.conn.execute(
            "UPDATE page_versions SET label = ?2, pinned = ?3 WHERE id = ?1",
            params![version_id, label, label.is_some()],
        )? {
            0 => Err(CoreError::VersionNotFound(version_id.to_owned())),
            _ => Ok(self.version_row(version_id)?.summary),
        }
    }

    /// Supprime une version et ses morceaux qu'aucune autre version de la page n'utilise.
    pub fn delete_version(&self, version_id: &str) -> Result<()> {
        self.transaction(|s| {
            let row = s.version_row(version_id)?;
            let manifest = manifest_of(&row)?;
            // Version nommée : elle a pu partir dans le coffre, ou en venir. Supprimée ici, elle
            // n'y revient pas quand la synchronisation relit son fichier.
            if row
                .summary
                .label
                .as_deref()
                .is_some_and(|label| !label.trim().is_empty())
            {
                s.remember_deleted_version(version_id)?;
            }
            s.conn
                .execute("DELETE FROM page_versions WHERE id = ?1", [version_id])?;
            let mut kept: HashSet<Hash> = HashSet::new();
            let mut stmt = s.conn.prepare_cached(&format!(
                "SELECT {VERSION_COLUMNS} FROM page_versions WHERE page_id = ?1"
            ))?;
            for other in stmt.query_map([&row.summary.page_id], version_from_row)? {
                kept.extend(manifest_of(&other?)?.hashes());
            }
            let mut delete = s
                .conn
                .prepare_cached("DELETE FROM version_chunks WHERE page_id = ?1 AND hash = ?2")?;
            for hash in manifest.hashes() {
                if !kept.contains(hash) {
                    delete.execute(params![row.summary.page_id, &hash[..]])?;
                }
            }
            Ok(())
        })
    }

    /// Place prise par toutes les versions (morceaux et manifestes compressés), en octets : budget
    /// de place (ADR 0018 §3).
    pub fn versions_size(&self) -> Result<u64> {
        let size: i64 = self.conn.query_row(
            "SELECT (SELECT coalesce(sum(length(data)), 0) FROM version_chunks)
                  + (SELECT coalesce(sum(length(manifest)), 0) FROM page_versions)",
            [],
            |r| r.get(0),
        )?;
        Ok(size.max(0) as u64)
    }

    /// Retire toutes les versions d'une page supprimée pour de bon, et leurs morceaux.
    pub(crate) fn drop_page_versions(&self, page_id: &str) -> Result<()> {
        self.conn
            .execute("DELETE FROM page_versions WHERE page_id = ?1", [page_id])?;
        self.conn
            .execute("DELETE FROM version_chunks WHERE page_id = ?1", [page_id])?;
        Ok(())
    }

    /// Retire les versions des pages supprimées pour de bon : ni dans l'arbre, ni à la corbeille
    /// (sous-pages d'une branche comprises). Opération rare (après une suppression définitive).
    pub fn drop_orphan_versions(&self) -> Result<usize> {
        // Le suivi de son import part aussi (`page_imports`).
        self.drop_orphan_imports()?;
        let removed = self.conn.execute(
            "DELETE FROM page_versions
             WHERE page_id NOT IN (SELECT id FROM pages)
               AND page_id NOT IN (
                   SELECT json_extract(p.value, '$.id')
                   FROM trash, json_each(CASE WHEN json_valid(trash.payload) THEN trash.payload ELSE '{}' END, '$.pages') p
               )",
            [],
        )?;
        if removed > 0 {
            self.conn.execute(
                "DELETE FROM version_chunks WHERE page_id NOT IN (SELECT page_id FROM page_versions)",
                [],
            )?;
        }
        Ok(removed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};

    fn create(store: &SqliteStore, kind: PageKind, title: &str, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        set(store, &id, content);
        id
    }

    fn set(store: &SqliteStore, id: &str, content: Value) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )
            .unwrap();
    }

    fn para(text: &str) -> Value {
        json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
    }

    fn doc(texts: &[&str]) -> Value {
        json!({ "type": "doc", "content": texts.iter().map(|t| para(t)).collect::<Vec<_>>() })
    }

    fn chunks(store: &SqliteStore, page_id: &str) -> usize {
        store
            .conn
            .query_row(
                "SELECT count(*) FROM version_chunks WHERE page_id = ?1",
                [page_id],
                |r| r.get::<_, i64>(0),
            )
            .unwrap() as usize
    }

    #[test]
    fn a_document_version_reads_back_exactly_and_shares_its_unchanged_blocks() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Rapport", doc(&["un", "deux", "trois"]));
        let first = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        assert_eq!(
            (first.kind.clone(), first.title.as_str(), first.pinned),
            (PageKind::Document, "Rapport", false)
        );
        // Coquille + 3 blocs.
        assert_eq!(chunks(&store, &id), 4);

        // Identique : rien de nouveau ; nommée : la même, épinglée.
        assert_eq!(
            store.create_version(&id, VersionOrigin::Auto, None).unwrap().id,
            first.id
        );
        let named = store
            .create_version(&id, VersionOrigin::Manual, Some("  Relu  "))
            .unwrap();
        assert_eq!(named.id, first.id);
        assert_eq!((named.label.as_deref(), named.pinned), (Some("Relu"), true));
        assert_eq!(store.list_versions(&id).unwrap().len(), 1);

        // Un bloc modifié : un seul morceau nouveau.
        set(&store, &id, doc(&["un", "DEUX", "trois"]));
        let second = store.create_version(&id, VersionOrigin::BeforeAi, None).unwrap();
        assert_eq!(chunks(&store, &id), 5);
        let list = store.list_versions(&id).unwrap();
        assert_eq!(
            list.iter().map(|v| v.id.as_str()).collect::<Vec<_>>(),
            [&second.id, &first.id]
        );
        assert_eq!(list[0].origin, VersionOrigin::BeforeAi);

        let old = store.get_version(&first.id).unwrap();
        assert_eq!(old.page.content, doc(&["un", "deux", "trois"]));
        assert_eq!(old.page.title, "Rapport");
        assert_eq!(
            store.get_version(&second.id).unwrap().page.content,
            doc(&["un", "DEUX", "trois"])
        );
        // Un titre changé suffit à faire une version.
        store
            .update_page(
                &id,
                PagePatch {
                    title: Some("Rapport final".into()),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        let third = store.create_version(&id, VersionOrigin::Auto, None).unwrap();
        assert_ne!(third.id, second.id);
        assert_eq!(chunks(&store, &id), 5);
    }

    #[test]
    fn deleting_a_version_frees_its_orphan_chunks_and_those_only() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Notes", doc(&["a", "b"]));
        let first = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        set(&store, &id, doc(&["a", "c"]));
        let second = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        // Coquille, a, b, c.
        assert_eq!(chunks(&store, &id), 4);
        store.delete_version(&first.id).unwrap();
        // « b » n'était qu'à la première : parti ; le reste sert encore.
        assert_eq!(chunks(&store, &id), 3);
        assert_eq!(store.get_version(&second.id).unwrap().page.content, doc(&["a", "c"]));
        assert!(matches!(
            store.get_version(&first.id),
            Err(CoreError::VersionNotFound(_))
        ));
        assert!(matches!(
            store.delete_version(&first.id),
            Err(CoreError::VersionNotFound(_))
        ));
        store.delete_version(&second.id).unwrap();
        assert_eq!(chunks(&store, &id), 0);
    }

    #[test]
    fn a_database_version_keeps_rows_and_their_rich_content() {
        let store = SqliteStore::open_in_memory().unwrap();
        let rows: Vec<Value> = (0..50)
            .map(|i| json!({ "id": format!("r{i}"), "cells": { "title": format!("Ligne {i}"), "n": i } }))
            .collect();
        let content = json!({
            "properties": [{ "id": "title", "name": "Nom", "type": "title" }, { "id": "n", "name": "N", "type": "number" }],
            "rows": rows,
            "views": [{ "id": "v", "type": "table", "name": "Tout" }]
        });
        let id = create(&store, PageKind::Database, "Base", content);
        store.set_row_content(&id, "r3", Some(doc(&["fiche"]))).unwrap();
        let before = store.get_page(&id).unwrap().content;
        let first = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        // Coquille + 50 lignes.
        assert_eq!(chunks(&store, &id), 51);
        assert_eq!(first.parts, 50);
        assert_eq!(store.list_versions(&id).unwrap()[0].parts, 50);

        let mut edited = before.clone();
        edited["rows"][10]["cells"]["n"] = json!(1000);
        set(&store, &id, edited.clone());
        let second = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        // Une seule ligne nouvelle.
        assert_eq!(chunks(&store, &id), 52);
        assert_eq!(store.get_version(&first.id).unwrap().page.content, before);
        let now = store.get_version(&second.id).unwrap().page.content;
        assert_eq!(now["rows"][10]["cells"]["n"], 1000);
        assert_eq!(now["rows"][3]["content"], doc(&["fiche"]));
    }

    #[test]
    fn a_notebook_version_keeps_each_page_and_its_strokes() {
        let store = SqliteStore::open_in_memory().unwrap();
        let content = json!({ "paper": "dots", "pages": [
            { "id": "p1", "strokes": [{ "id": "s1", "points": [[0, 0], [1, 1]] }] },
            { "id": "p2", "paper": "lines", "strokes": [] }
        ] });
        let id = create(&store, PageKind::Notebook, "Carnet", content);
        let stored = store.get_page(&id).unwrap().content;
        let version = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        assert_eq!(chunks(&store, &id), 3);
        assert_eq!((version.parts, store.list_versions(&id).unwrap()[0].parts), (2, 2));
        assert_eq!(store.get_version(&version.id).unwrap().page.content, stored);
    }

    #[test]
    fn other_pages_are_kept_whole_with_their_meta() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(
            &store,
            PageKind::Dashboard,
            "Suivi",
            json!({ "widgets": [{ "id": "w" }] }),
        );
        store
            .update_page_meta(
                &id,
                crate::model::PageMetaPatch {
                    tags: Some(vec!["travail".into()]),
                    ..Default::default()
                },
            )
            .unwrap();
        let version = store.create_version(&id, VersionOrigin::BeforeImport, None).unwrap();
        assert_eq!(chunks(&store, &id), 1);
        assert_eq!(version.parts, 0);
        let read = store.get_version(&version.id).unwrap();
        assert_eq!(read.page.content, json!({ "widgets": [{ "id": "w" }] }));
        assert_eq!(read.meta.unwrap().tags, ["travail"]);
        assert!(read.space_id.is_some());
    }

    #[test]
    fn versions_stay_out_of_the_search_and_follow_the_trash() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = create(&store, PageKind::Document, "Idées", doc(&["zanzibar"]));
        let version = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        set(&store, &id, doc(&["autre chose"]));
        // Le texte d'une version n'est jamais cherché : seule la page courante compte.
        assert!(store.search("zanzibar", 10).unwrap().is_empty());

        // À la corbeille, la page garde ses versions ; restaurée, elle les retrouve.
        store.trash_page(&id).unwrap();
        store.drop_orphan_versions().unwrap();
        assert_eq!(store.list_versions(&id).unwrap().len(), 1);
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.get_version(&version.id).unwrap().page.content, doc(&["zanzibar"]));

        // Supprimée pour de bon : ses versions et leurs morceaux partent.
        store.trash_page(&id).unwrap();
        store.trash_delete(&id).unwrap();
        assert!(store.list_versions(&id).unwrap().is_empty());
        assert_eq!(chunks(&store, &id), 0);

        let other = create(&store, PageKind::Document, "Brouillon", doc(&["x"]));
        store.create_version(&other, VersionOrigin::Manual, None).unwrap();
        store.delete_page(&other).unwrap();
        assert!(store.list_versions(&other).unwrap().is_empty());
        assert_eq!(chunks(&store, &other), 0);
    }

    #[test]
    fn unknown_pages_and_versions_are_errors() {
        let store = SqliteStore::open_in_memory().unwrap();
        assert!(matches!(
            store.create_version("nope", VersionOrigin::Manual, None),
            Err(CoreError::PageNotFound(_))
        ));
        assert!(matches!(store.get_version("nope"), Err(CoreError::VersionNotFound(_))));
        assert!(matches!(
            store.label_version("nope", Some("x")),
            Err(CoreError::VersionNotFound(_))
        ));
        let id = create(&store, PageKind::Document, "Page", doc(&["a"]));
        let version = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
        let named = store.label_version(&version.id, Some("Avant la relecture")).unwrap();
        assert!(named.pinned);
        let unnamed = store.label_version(&version.id, Some("  ")).unwrap();
        assert!(!unnamed.pinned && unnamed.label.is_none());
    }
}
