//! « Alléger les pages » (ADR 0020 §4 et §5, lot M1.5) : les images qu'une page porte encore dans
//! son contenu, en `data:`, deviennent des pièces jointes citées par leur nœud.
//!
//! - **Une page à la fois, en transaction**, après une version « avant une conversion » (ADR 0018).
//!   Un échec laisse la page comme elle était, et les fichiers créés pour elle sont retirés ; une
//!   fois la page écrite, ses fichiers restent.
//! - **Une seule règle d'image**, celle des imports ([`prepare_image`], [`image_attachment_id`]) :
//!   fichier d'origine jusqu'à 5 Mio, réduit au-delà, sans ses métadonnées, identifiant tiré du
//!   contenu. Une page allégée retombe sur les mêmes fichiers qu'un import ; deux images
//!   identiques ne font qu'une pièce jointe, dans une page comme d'une page à l'autre.
//! - **Aucune perte** : une `data:` qui ne se décode pas, ou d'un type que tous les appareils
//!   n'affichent pas (TIFF, HEIC, icône), reste dans le contenu, et le compte rendu la nomme. Le
//!   nœud converti garde ses autres attributs (légende, largeur, texte de remplacement,
//!   identifiant de bloc) et ne garde pas de `src`.
//! - **Document tenu en Yjs** : c'est son état que l'éditeur affiche et que les autres appareils
//!   fusionnent, la conversion part donc de lui. Chaque élément image y est modifié **en place**
//!   ([`ydoc::edit_attrs_update`]) : aucun bloc n'est retiré ni réinséré. Une saisie faite
//!   ailleurs en même temps, même entre deux images, est gardée à la fusion ; deux appareils qui
//!   allègent la même page écrivent les mêmes valeurs (l'identifiant vient du contenu) et
//!   convergent sans rien dupliquer. Le JSON de la page est celui de l'état converti ; le
//!   schéma 2 de la page et le format 2 de son journal suivent d'eux-mêmes.
//! - **Document jamais ouvert** (pas d'état Yjs) : il reçoit l'état qu'il aurait eu à sa première
//!   ouverture (son amorce, la même sur tous les appareils), converti de la même façon. Un seul
//!   chemin pour les documents : un appareil qui n'a jamais ouvert la page et un autre qui la
//!   tient en Yjs écrivent la même chose, sans conflit.
//! - **Contenu d'une ligne de base** : le JSON est converti. Les lignes sont lues et écrites par
//!   leur position, seules celles qui portent une image, et la base n'est réindexée qu'une fois.
//! - **Page qui n'a plus rien à donner** : celle dont les seules images incorporées sont restées
//!   (illisibles, ou d'un type gardé) n'est plus proposée, ni par l'action ni par l'avertissement
//!   de poids, tant que ce nombre ne change pas ([`KEPT_KEY`]).
//! - **Les entrées du journal ne sont jamais touchées**, verrouillage activé ou non : leurs images
//!   restent dans leur contenu, scellé avec lui (ADR 0020 §2 et §4).
//!
//! - **Budget des versions** (ADR 0018 §3, décision du 30 novembre 2026) : la version d'avant de
//!   chaque page compte dans ce budget. [`SqliteStore::lighten_plan`] dit avant de commencer si la
//!   place manque ; après chaque page, les versions d'avant qui le font dépasser partent, les plus
//!   anciennes d'abord ([`LightenedPage::evicted`]), sans toucher à l'historique des autres pages.
//!
//! Rien n'est converti d'office : l'action se lance à la main, s'interrompt entre deux pages et
//! se reprend (une page déjà allégée n'a plus rien à convertir).

use std::io::Cursor;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::{GeneralPurpose, GeneralPurposeConfig};
use base64::engine::DecodePaddingMode;
use base64::Engine;
use rusqlite::{params, OptionalExtension};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::import::copy_attachment;
use crate::import::images::{image_attachment_id, prepare_image};
use crate::model::is_attachment_id;
use crate::versions::VersionOrigin;
use crate::ydoc::{self, AttrChange};
use crate::{content, CoreError, PageKind, PagePatch, Result, SqliteStore};

/// Poids du contenu au-delà duquel une page avertit, avec l'action d'allègement (ADR 0020 §5) :
/// « 2 Mo » tels que l'interface les affiche (`formatSize`, par 1 024).
pub const HEAVY_PAGE_BYTES: u64 = 2 * 1024 * 1024;

/// Début d'une image incorporée, tel qu'il s'écrit dans le JSON enregistré d'un contenu.
pub(crate) const EMBEDDED_SRC: &str = r#""src":"data:"#;
/// Le même, pour `LIKE` : sans égard à la casse (`DATA:`), utilisé par l'action seulement.
const EMBEDDED_LIKE: &str = r#"%"src":"data:%"#;

/// Base64 lu comme le navigateur : remplissage présent ou non, derniers bits quelconques.
const BASE64: GeneralPurpose = GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::Indifferent)
        .with_decode_allow_trailing_bits(true),
);

/// Réglage local : par page, le nombre d'images incorporées que le dernier passage a laissées
/// dans le contenu faute de pouvoir les convertir. Tant que la page en porte exactement autant,
/// elle n'a plus rien à donner et n'est plus proposée. Par appareil, jamais synchronisé ni
/// exporté ; à vider si la règle d'image apprend un jour à convertir ce qu'elle gardait.
pub const KEPT_KEY: &str = "lighten.kept";

/// Pourquoi une page n'a pas été allégée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum LightenSkip {
    /// Entrée du journal : ses images restent dans son contenu, scellé avec elle.
    Journal,
    /// Contenu que cette version ne peut pas réécrire (schéma plus récent, document qui attend
    /// son état de synchronisation).
    ReadOnly,
}

/// Ce que l'allègement a fait d'une page.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct LightenedPage {
    pub id: String,
    pub title: String,
    /// Images sorties du contenu.
    #[cfg_attr(test, ts(type = "number"))]
    pub images: usize,
    /// Fichiers créés : deux images identiques n'en font qu'un, un fichier déjà là n'est pas réécrit.
    #[cfg_attr(test, ts(type = "number"))]
    pub files: usize,
    /// Images gardées dans le contenu, faute de savoir lire leur `data:` ou d'en faire une image
    /// que tous les appareils affichent (texte de remplacement).
    pub kept: Vec<String>,
    /// Images dont le fichier garde ses métadonnées, faute de savoir les retirer sans risque.
    pub metadata_kept: Vec<String>,
    /// Poids du contenu converti, avant et après, en octets de JSON.
    #[cfg_attr(test, ts(type = "number"))]
    pub before: u64,
    #[cfg_attr(test, ts(type = "number"))]
    pub after: u64,
    /// Versions « avant une conversion » retirées juste après, pour tenir le budget des versions
    /// (ADR 0018 §3) : celles des pages allégées le plus anciennement, celle-ci comprise si la
    /// place manque.
    #[cfg_attr(test, ts(type = "number"))]
    pub evicted: usize,
    pub skipped: Option<LightenSkip>,
}

/// Ce que « Alléger les pages » s'apprête à faire, pour prévenir avant de commencer si la place
/// manque dans le budget des versions (ADR 0018 §3).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct LightenPlan {
    /// Pages à faire.
    pub pages: Vec<String>,
    /// Poids de leur contenu, en octets : ce que pèseront au plus leurs versions « avant une
    /// conversion » (elles sont compressées, et une base partage ses lignes d'une version à
    /// l'autre).
    #[cfg_attr(test, ts(type = "number"))]
    pub bytes: u64,
    /// Place encore libre dans le budget des versions, en octets.
    #[cfg_attr(test, ts(type = "number"))]
    pub budget_left: u64,
}

/// Poids d'une page, pour l'avertissement.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PageWeight {
    /// Octets du contenu enregistré.
    #[cfg_attr(test, ts(type = "number"))]
    pub bytes: u64,
    /// Au-delà de [`HEAVY_PAGE_BYTES`] : la page avertit.
    pub heavy: bool,
    /// La page porte des images que l'allègement peut sortir (jamais une entrée du journal).
    pub lightenable: bool,
}

/// Octets d'un texte encodé en pourcents (`data:image/svg+xml,%3Csvg…`) : un « % » qui n'ouvre pas
/// deux chiffres hexadécimaux reste un « % », comme le lit un navigateur.
fn percent_decode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let hex = |byte: u8| char::from(byte).to_digit(16).map(|digit| digit as u8);
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let pair = (bytes[i] == b'%')
            .then(|| Some((hex(*bytes.get(i + 1)?)?, hex(*bytes.get(i + 2)?)?)))
            .flatten();
        match pair {
            Some((high, low)) => {
                out.push(high * 16 + low);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    out
}

pub(crate) fn is_data_url(src: &str) -> bool {
    src.get(..5).is_some_and(|scheme| scheme.eq_ignore_ascii_case("data:"))
}

/// Type annoncé et octets d'une adresse `data:`, lue comme le navigateur qui l'affiche (mêmes
/// règles que `dataUrlBlob` de l'interface) : schéma, type et `;base64` sans égard à la casse, le
/// corps d'abord décodé des pourcents, puis du base64 s'il est annoncé, espaces, retours à la
/// ligne et remplissage manquant admis. `None` si elle ne se décode pas ou si elle est vide.
fn embedded_image(src: &str) -> Option<(String, Vec<u8>)> {
    let (head, body) = src.get(5..).filter(|_| is_data_url(src))?.split_once(',')?;
    let mime = head.split(';').next().unwrap_or_default().trim().to_ascii_lowercase();
    let base64 = head
        .rsplit_once(';')
        .is_some_and(|(_, last)| last.trim().eq_ignore_ascii_case("base64"));
    let mut bytes = percent_decode(body);
    if base64 {
        bytes.retain(|byte| !byte.is_ascii_whitespace());
        bytes = BASE64.decode(bytes).ok()?;
    }
    (!bytes.is_empty()).then_some((mime, bytes))
}

/// Images incorporées d'un contenu enregistré, comptées sur son texte sans le décoder, quelle
/// que soit la casse de `data:`.
fn embedded_count(text: &str) -> usize {
    const SRC: &str = r#""src":""#;
    text.match_indices(SRC)
        .filter(|(at, _)| text.get(at + SRC.len()..).is_some_and(is_data_url))
        .count()
}

/// Le fichier d'une pièce jointe citée s'affiche-t-il comme une image ? L'éditeur montre la pièce
/// jointe d'abord et retombe sur `src` quand elle ne se lit pas : un fichier vide, ou qui ne
/// commence pas comme une image, ne vaut pas la `data:` du nœud. (Un fichier coupé après son
/// en-tête n'est pas reconnu comme tel.)
fn shows(path: &Path, id: &str) -> bool {
    use std::io::Read;
    let mut head = [0u8; 64];
    let read = std::fs::File::open(path).and_then(|mut file| file.read(&mut head));
    match read {
        Ok(0) | Err(_) => false,
        Ok(_) if id.to_ascii_lowercase().ends_with(".svg") => true,
        Ok(len) => crate::import::images::recognized_mime(&head[..len]).is_some(),
    }
}

fn weight(content: &Value) -> u64 {
    serde_json::to_string(content).map_or(0, |text| text.len() as u64)
}

/// Retire les fichiers créés pour une écriture qui n'a pas abouti.
pub(crate) fn remove_created(created: &[PathBuf]) {
    for path in created {
        let _ = std::fs::remove_file(path);
    }
}

/// Sort en pièce jointe l'image `data:` de ces attributs de nœud image, par la règle de ce module
/// (celle des imports), pour un geste qui l'écrirait ailleurs ([`crate::row_image::lighten_gesture`]).
/// Rend ce qui change dans les attributs : rien (`Some` vide) sans image `data:`, `None` si elle ne
/// se convertit pas (illisible, type que tous les appareils n'affichent pas). Un fichier créé est
/// noté dans `created`, pour être retiré si l'écriture qui suit échoue.
pub(crate) fn attach_embedded(
    dir: &Path,
    attrs: &Map<String, Value>,
    created: &mut Vec<PathBuf>,
) -> std::io::Result<Option<Vec<AttrChange>>> {
    let mut work = Work {
        dir,
        images: 0,
        created: Vec::new(),
        kept: Vec::new(),
        metadata_kept: Vec::new(),
    };
    let changes = work.convert(attrs)?;
    created.append(&mut work.created);
    Ok(work.kept.is_empty().then_some(changes))
}

/// Ce qu'une conversion a produit avant l'écriture de la page.
struct Work<'a> {
    /// Dossier des pièces jointes.
    dir: &'a Path,
    images: usize,
    created: Vec<PathBuf>,
    kept: Vec<String>,
    metadata_kept: Vec<String>,
}

impl Work<'_> {
    /// Ce qui change dans les attributs d'un nœud image ; rien s'il ne porte pas d'image `data:`,
    /// ou si elle reste dans le contenu (elle est alors notée dans `kept`). L'image est préparée
    /// par la règle des imports et écrite dans le dossier des pièces jointes sans rien écraser.
    fn convert(&mut self, attrs: &Map<String, Value>) -> std::io::Result<Vec<AttrChange>> {
        let Some(src) = attrs.get("src").and_then(Value::as_str).filter(|src| is_data_url(src)) else {
            return Ok(Vec::new());
        };
        let alt = attrs.get("alt").and_then(Value::as_str).unwrap_or_default().to_owned();
        // Le nœud cite déjà une pièce jointe dont le fichier s'affiche : c'est elle que l'éditeur
        // montre (pièce jointe d'abord, `src` en secours). Elle reste, seule la `data:` part.
        let cited = attrs.get("attachment").and_then(Value::as_str);
        if cited.is_some_and(|id| is_attachment_id(id) && shows(&self.dir.join(id), id)) {
            self.images += 1;
            return Ok(vec![("src".into(), None)]);
        }
        let Some((mime, bytes)) = embedded_image(src) else {
            self.kept.push(alt);
            return Ok(Vec::new());
        };
        let prepared = prepare_image(&bytes, &mime);
        // Ni une image que le cœur reconnaît, ni un type que tous les appareils affichent : le
        // fichier n'aurait pas d'extension, et une pièce jointe sans extension ne s'affiche pas
        // comme une image. Elle reste dans le contenu, où elle s'affiche comme avant.
        if prepared.extension.is_none() {
            self.kept.push(alt);
            return Ok(Vec::new());
        }
        let id = image_attachment_id(&bytes, &prepared.file_name("image"));
        if copy_attachment(self.dir, &id, &mut Cursor::new(&prepared.data[..]))? {
            self.created.push(self.dir.join(&id));
        }
        if prepared.metadata_kept {
            self.metadata_kept.push(alt);
        }
        self.images += 1;
        // Un nœud converti ne garde pas de `src` : les règles de copie et de collage de
        // l'éditeur le supposent. Tout le reste est gardé (légende, largeur, repère).
        let mut changes: Vec<AttrChange> = vec![("src".into(), None), ("attachment".into(), Some(id.into()))];
        // Proportions connues (pas celles d'un SVG) : posées si le nœud n'en avait pas, écrites
        // comme l'éditeur les écrit (`1`, pas `1.0`).
        if let Some(ratio) = prepared.ratio.filter(|_| attrs.get("ratio").is_none_or(Value::is_null)) {
            changes.push(("ratio".into(), Some(ydoc::number(ratio))));
        }
        Ok(changes)
    }

    /// Convertit les images d'un contenu JSON (contenu d'une ligne de base), où qu'elles
    /// soient ; vrai si le contenu a changé.
    fn convert_json(&mut self, node: &mut Value) -> std::io::Result<bool> {
        let mut changed = false;
        if node["type"] == "image" {
            if let Some(attrs) = node.get_mut("attrs").and_then(Value::as_object_mut) {
                for (key, value) in self.convert(attrs)? {
                    match value {
                        Some(value) => attrs.insert(key, value),
                        None => attrs.remove(&key),
                    };
                    changed = true;
                }
            }
        }
        if let Some(children) = node.get_mut("content").and_then(Value::as_array_mut) {
            for child in children {
                changed |= self.convert_json(child)?;
            }
        }
        Ok(changed)
    }
}

impl SqliteStore {
    /// La page est-elle une entrée du journal, scellée ou non ? C'est le cœur qui le dit : ses
    /// métadonnées portent la date de l'entrée, en clair même quand le journal est verrouillé.
    pub(crate) fn is_journal_entry(&self, id: &str) -> Result<bool> {
        if self.journal_is_sealed_id(id)? {
            return Ok(true);
        }
        let appearance = self.page_meta(id)?.appearance;
        Ok(appearance.is_some_and(|a| a["journal"]["date"].is_string()))
    }

    /// Pages qui portent au moins une image `data:` dans leur contenu (documents) ou dans le
    /// contenu d'une de leurs lignes (bases), hors entrées du journal : ce que « Alléger les
    /// pages » a à faire. Un parcours de la base, lancé par l'action seulement.
    pub fn lighten_candidates(&self) -> Result<Vec<String>> {
        let mut statement = self.conn.prepare(
            // Documents, bases dont les lignes sont restées dans la page, et lignes rangées à part.
            "SELECT id FROM pages WHERE kind IN ('document', 'database') AND content LIKE ?1
             UNION
             SELECT DISTINCT page_id FROM db_rows WHERE content LIKE ?1",
        )?;
        let ids: Vec<String> = statement
            .query_map([EMBEDDED_LIKE], |row| row.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        let kept = self.kept_images()?;
        let mut candidates = Vec::new();
        for id in ids {
            if !self.is_journal_entry(&id)? && !self.only_kept_images(&id, &kept)? {
                candidates.push(id);
            }
        }
        Ok(candidates)
    }

    /// Ce que l'action a devant elle : les pages données, ou toutes celles qui ont quelque chose
    /// à donner (`None`, [`lighten_candidates`](Self::lighten_candidates)), le poids de leur
    /// contenu et la place qui reste dans le budget des versions. L'action prévient avant de
    /// commencer quand ce poids dépasse cette place : les versions d'avant des premières pages
    /// allégées partiront au fur et à mesure.
    pub fn lighten_plan(&self, ids: Option<&[String]>) -> Result<LightenPlan> {
        let pages = match ids {
            Some(ids) => ids.to_vec(),
            None => self.lighten_candidates()?,
        };
        let mut bytes = 0u64;
        for id in &pages {
            // Le contenu de la page et, pour une base, celui de ses lignes : ce que garde une
            // version. Une entrée du journal n'est pas allégée, elle ne pèse rien ici.
            let weight: Option<i64> = self
                .conn
                .query_row(
                    "SELECT length(CAST(content AS BLOB))
                          + (SELECT coalesce(sum(length(CAST(data AS BLOB))
                                               + coalesce(length(CAST(content AS BLOB)), 0)), 0)
                             FROM db_rows WHERE page_id = ?1)
                     FROM pages WHERE id = ?1 AND kind IN ('document', 'database')",
                    [id],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(weight) = weight.filter(|_| !self.is_journal_entry(id).unwrap_or(true)) {
                bytes += weight.max(0) as u64;
            }
        }
        Ok(LightenPlan {
            pages,
            bytes,
            budget_left: self.versions_budget_left()?,
        })
    }

    /// Images laissées dans le contenu par le dernier passage, par page ([`KEPT_KEY`]).
    fn kept_images(&self) -> Result<Map<String, Value>> {
        Ok(match self.get_setting(KEPT_KEY)? {
            Some(Value::Object(map)) => map,
            _ => Map::new(),
        })
    }

    /// La page ne porte-t-elle plus que les images que le dernier passage n'a pas pu convertir ?
    /// Le contenu enregistré n'est relu, sans être décodé, que pour une page notée dans `kept`.
    fn only_kept_images(&self, id: &str, kept: &Map<String, Value>) -> Result<bool> {
        let Some(left) = kept.get(id).and_then(Value::as_u64) else {
            return Ok(false);
        };
        let page: Option<String> = self
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [id], |row| row.get(0))
            .optional()?;
        let mut count = page.as_deref().map_or(0, embedded_count);
        let mut statement = self
            .conn
            .prepare_cached("SELECT content FROM db_rows WHERE page_id = ?1 AND content LIKE ?2")?;
        let rows = statement.query_map(params![id, EMBEDDED_LIKE], |row| row.get::<_, String>(0))?;
        for row in rows {
            count += embedded_count(&row?);
        }
        Ok(count as u64 == left)
    }

    /// Note ce que le passage a laissé dans la page (rien : la note est retirée). Au mieux : sans
    /// elle, la page serait seulement proposée de nouveau.
    fn remember_kept(&self, id: &str, left: usize) {
        let Ok(mut kept) = self.kept_images() else {
            return;
        };
        let before = kept.get(id).and_then(Value::as_u64);
        if before == (left > 0).then_some(left as u64) {
            return;
        }
        if left > 0 {
            kept.insert(id.to_owned(), left.into());
        } else {
            kept.remove(id);
        }
        let _ = self.set_setting(KEPT_KEY, &Value::Object(kept));
    }

    /// Poids du contenu d'une page, lu sans le décoder : pour avertir au-delà de
    /// [`HEAVY_PAGE_BYTES`] et proposer l'allègement quand il a quelque chose à sortir.
    ///
    /// Appelée à l'ouverture de chaque document : la recherche d'une image incorporée est exacte
    /// (`"src":"data:`, la forme qu'écrivent l'éditeur et les importeurs), pas sans égard à la
    /// casse comme celle de l'action. Une page qui ne porterait que des `DATA:` n'avertit pas ;
    /// l'action depuis les Réglages la trouve.
    pub fn page_weight(&self, id: &str) -> Result<PageWeight> {
        let row: Option<(i64, bool, String)> = self
            .conn
            .query_row(
                "SELECT length(CAST(content AS BLOB)), instr(content, ?2) > 0, kind FROM pages WHERE id = ?1",
                params![id, EMBEDDED_SRC],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()?;
        let Some((bytes, embedded, kind)) = row else {
            return Ok(PageWeight::default());
        };
        let bytes = bytes.max(0) as u64;
        let lightenable = embedded
            && kind == "document"
            && !self.is_journal_entry(id)?
            && !self.only_kept_images(id, &self.kept_images()?)?;
        Ok(PageWeight {
            bytes,
            heavy: bytes > HEAVY_PAGE_BYTES,
            lightenable,
        })
    }

    /// Allège une page : les images `data:` de son contenu (ou du contenu de ses lignes, pour une
    /// base) deviennent des pièces jointes. Une page qui n'en porte pas n'est pas réécrite.
    ///
    /// Écrite en une transaction, après une version « avant une conversion ». Si l'écriture
    /// échoue, la page reste comme elle était et les fichiers créés pour elle sont retirés.
    pub fn lighten_page(&self, id: &str, attachments_dir: &Path) -> Result<LightenedPage> {
        let (kind, schema) = self.kind_and_schema(id)?;
        let title: String = self
            .conn
            .query_row("SELECT title FROM pages WHERE id = ?1", [id], |row| row.get(0))?;
        let mut done = LightenedPage {
            id: id.to_owned(),
            title,
            ..LightenedPage::default()
        };
        if self.is_journal_entry(id)? {
            done.skipped = Some(LightenSkip::Journal);
            return Ok(done);
        }
        if !matches!(kind, PageKind::Document | PageKind::Database) {
            return Ok(done);
        }
        if !content::is_writable(&kind, schema) || self.doc_awaiting(id)? == Some(true) {
            done.skipped = Some(LightenSkip::ReadOnly);
            return Ok(done);
        }
        let mut work = Work {
            dir: attachments_dir,
            images: 0,
            created: Vec::new(),
            kept: Vec::new(),
            metadata_kept: Vec::new(),
        };
        let written = if kind == PageKind::Document {
            self.lighten_document(id, &mut work, &mut done)
        } else {
            self.lighten_rows(id, &kind, schema, &mut work, &mut done)
        };
        if let Err(error) = written {
            remove_created(&work.created);
            return Err(error);
        }
        done.images = work.images;
        done.files = work.created.len();
        done.kept = work.kept;
        done.metadata_kept = work.metadata_kept;
        // Ce qui reste dans la page ne peut plus en sortir : elle ne sera plus proposée.
        self.remember_kept(id, done.kept.len());
        // Budget des versions (ADR 0018 §3) : si la version d'avant le fait dépasser, les versions
        // d'avant les plus anciennes partent tout de suite, et le compte rendu le dit. Au mieux :
        // la page est écrite, l'entretien des versions y reviendra.
        if done.images > 0 {
            done.evicted = self.trim_before_convert_to_budget(chrono::Utc::now()).unwrap_or(0);
        }
        Ok(done)
    }

    /// Document : la conversion part de son état Yjs, celui que l'éditeur affiche et que les
    /// autres appareils fusionnent, et modifie chaque élément image en place. Un document jamais
    /// ouvert part de l'état qu'il aurait eu à sa première ouverture (son amorce), gardé avec la
    /// page s'il y a eu quelque chose à convertir. Le JSON de la page est celui de l'état.
    fn lighten_document(&self, id: &str, work: &mut Work, done: &mut LightenedPage) -> Result<()> {
        let (state, held) = match self.read_doc_state(id)? {
            Some(state) => (state.state, true),
            None => (ydoc::seed_state(id, &self.get_page(id)?.content)?, false),
        };
        let client = ydoc::random_client();
        let edited = ydoc::edit_attrs_update(&state, "image", client, |attrs| {
            work.convert(attrs).map_err(CoreError::Attachment)
        })?;
        let Some((state, content)) = edited else {
            return if held {
                self.realign_content(id, &state, work, done)
            } else {
                Ok(())
            };
        };
        done.before = self.page_weight(id)?.bytes;
        done.after = weight(&content);
        self.transaction(|s| {
            s.create_version(id, VersionOrigin::BeforeConvert, None)?;
            // Écriture de cet appareil : son client Yjs est retenu comme les autres (#592).
            s.note_doc_clients(&[client])?;
            if held {
                // L'état converti remplace l'ancien (à publier) : gardé avec une mise à jour à
                // sa suite, l'ancien porterait encore les images, relues à chaque ouverture.
                s.write_doc_state(id, &state)?;
            } else {
                s.insert_doc_state(id, &state)?;
            }
            let patch = PagePatch {
                content: Some(content),
                ..PagePatch::default()
            };
            s.update_page_from_doc(id, patch).map(|_| ())
        })
    }

    /// L'état Yjs n'a plus rien à convertir, mais le JSON de la page porte encore des images
    /// incorporées que l'état n'a plus : il est en retard sur lui (écrit par un éditeur dépassé,
    /// pendant qu'un allègement arrivait d'un autre appareil par exemple). Il se réaligne sur
    /// l'état, comme à chaque mise à jour reçue, après une version d'avant ; sans cela la page
    /// resterait lourde et proposée, pour une action sans effet.
    fn realign_content(&self, id: &str, state: &[u8], work: &mut Work, done: &mut LightenedPage) -> Result<()> {
        let stored: String = self
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [id], |row| row.get(0))?;
        let before = embedded_count(&stored);
        if before == 0 {
            return Ok(());
        }
        let content = ydoc::to_json(state)?;
        let derived = content.to_string();
        let after = embedded_count(&derived);
        if after >= before {
            return Ok(());
        }
        work.images += before - after;
        done.before = stored.len() as u64;
        done.after = derived.len() as u64;
        self.transaction(|s| {
            s.create_version(id, VersionOrigin::BeforeConvert, None)?;
            let patch = PagePatch {
                content: Some(content),
                ..PagePatch::default()
            };
            s.update_page_from_doc(id, patch).map(|_| ())
        })
    }

    /// Base : le contenu riche de ses lignes. Seules les lignes qui portent une image sont lues,
    /// et elles sont écrites par leur position (deux lignes au même identifiant, ou sans
    /// identifiant, sont converties chacune pour elle-même) ; la base n'est réindexée qu'une fois.
    fn lighten_rows(
        &self,
        id: &str,
        kind: &PageKind,
        schema: u16,
        work: &mut Work,
        done: &mut LightenedPage,
    ) -> Result<()> {
        // Lignes gardées dans le JSON de la base (lignes inhabituelles) : la base est réécrite.
        let inline: bool = self.conn.query_row(
            "SELECT content LIKE ?2 FROM pages WHERE id = ?1",
            params![id, EMBEDDED_LIKE],
            |row| row.get(0),
        )?;
        if inline {
            let mut content = self.get_page(id)?.content;
            done.before = weight(&content);
            let mut changed = false;
            for row in content
                .get_mut("rows")
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                if let Some(sheet) = row.get_mut("content").filter(|sheet| sheet.is_object()) {
                    changed |= work.convert_json(sheet).map_err(CoreError::Attachment)?;
                }
            }
            done.after = weight(&content);
            if !changed {
                return Ok(());
            }
            return self.transaction(|s| {
                s.create_version(id, VersionOrigin::BeforeConvert, None)?;
                let patch = PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                };
                s.update_page(id, patch).map(|_| ())
            });
        }
        let rows: Vec<(i64, String)> = {
            let mut statement = self.conn.prepare(
                "SELECT position, content FROM db_rows WHERE page_id = ?1 AND content LIKE ?2 ORDER BY position",
            )?;
            let rows = statement.query_map(params![id, EMBEDDED_LIKE], |row| Ok((row.get(0)?, row.get(1)?)))?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        let mut changed: Vec<(i64, Value, String)> = Vec::new();
        for (position, raw) in rows {
            // Contenu illisible : laissé tel quel, comme partout.
            let Ok(mut sheet) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            done.before += raw.len() as u64;
            if work.convert_json(&mut sheet).map_err(CoreError::Attachment)? {
                let text = sheet.to_string();
                done.after += text.len() as u64;
                changed.push((position, sheet, text));
            } else {
                done.after += raw.len() as u64;
            }
        }
        if changed.is_empty() {
            return Ok(());
        }
        self.transaction(|s| {
            s.create_version(id, VersionOrigin::BeforeConvert, None)?;
            let mut schema = schema;
            for (position, sheet, text) in &changed {
                s.conn.execute(
                    "UPDATE db_rows SET content = ?3 WHERE page_id = ?1 AND position = ?2",
                    params![id, position, text],
                )?;
                // Une image en pièce jointe dans une fiche fait passer la base au schéma 2 (§7).
                schema = content::schema_after(kind, schema, Some(sheet));
            }
            // La base a changé : à synchroniser, et son schéma suit.
            s.conn.execute(
                "UPDATE pages SET updated_at = ?2, content_schema = ?3 WHERE id = ?1",
                params![id, chrono::Utc::now().to_rfc3339(), schema],
            )?;
            // Recherche et liens des fiches : une fois pour toute la base.
            s.reindex_search(id)?;
            s.reindex_links(id)
        })
    }
}

#[cfg(test)]
mod tests {
    use base64::Engine;
    use serde_json::json;

    use super::*;
    use crate::import::images::check;
    use crate::model::{NewPage, PageMetaPatch};
    use crate::versions::VersionOrigin;
    use crate::ydoc;

    fn data(mime: &str, bytes: &[u8]) -> String {
        format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        )
    }

    fn paragraph(text: &str) -> Value {
        json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
    }

    fn image(src: &str, alt: &str) -> Value {
        json!({ "type": "image", "attrs": { "src": src, "alt": alt, "title": null, "caption": format!("Légende de {alt}"), "width": 60, "blockId": format!("b-{alt}") } })
    }

    fn page(store: &SqliteStore, kind: PageKind, title: &str, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        store.update_page(&id, patch).unwrap();
        id
    }

    fn images(content: &Value) -> Vec<&Value> {
        let mut found = Vec::new();
        let mut stack = vec![content];
        while let Some(node) = stack.pop() {
            if node["type"] == "image" {
                found.push(node);
            }
            stack.extend(node["content"].as_array().into_iter().flatten().rev());
        }
        found
    }

    fn files(dir: &Path) -> usize {
        std::fs::read_dir(dir).map_or(0, Iterator::count)
    }

    /// Document : images sorties du contenu par la règle des imports, attributs gardés, état Yjs
    /// d'accord, schéma 2 et journal au format 2, version « avant une conversion » ; relancée,
    /// l'action n'a plus rien à faire.
    #[test]
    fn document_allege_sans_perte() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let photo = data("image/jpeg", check::GPS_JPEG);
        let id = page(
            &store,
            PageKind::Document,
            "Vacances",
            json!({ "type": "doc", "content": [
                paragraph("Avant"),
                image(&photo, "Plage"),
                paragraph("Entre"),
                image(&data("image/png", check::GPS_PNG), "Carte"),
                image(&photo, "Encore"),
            ] }),
        );
        // Le document est tenu en Yjs, comme après avoir été ouvert dans l'éditeur.
        store.seed_document(&id).unwrap();
        assert_eq!(store.lighten_candidates().unwrap(), std::slice::from_ref(&id));
        let weight = store.page_weight(&id).unwrap();
        assert!(
            weight.lightenable && !weight.heavy && weight.bytes > 14_000,
            "{weight:?}"
        );

        let done = store.lighten_page(&id, dir.path()).unwrap();
        // Deux images identiques : une seule pièce jointe.
        assert_eq!((done.images, done.files, done.skipped), (3, 2, None));
        assert!(done.kept.is_empty() && done.metadata_kept.is_empty(), "{done:?}");
        assert!(done.after < done.before / 10, "{done:?}");

        let content = store.get_page(&id).unwrap().content;
        let found = images(&content);
        assert_eq!(found.len(), 3);
        let plage = check::attached(found[0]);
        check::cleaned(dir.path(), plage, check::CLEAN_JPEG);
        check::cleaned(dir.path(), check::attached(found[1]), check::CLEAN_PNG);
        assert_eq!(check::attached(found[2]), plage);
        // Légende, largeur, texte de remplacement et repère de bloc gardés ; proportions posées.
        // Le JSON est celui de l'état Yjs : un attribut nul (`title`) n'y figure pas.
        assert_eq!(
            found[0]["attrs"],
            json!({ "attachment": plage, "alt": "Plage", "caption": "Légende de Plage", "width": 60, "blockId": "b-Plage", "ratio": 1.5 })
        );
        assert!(!content.to_string().contains("data:"));
        assert_eq!(files(dir.path()), 2);
        // Schéma 2 et journal au format 2, posés par le cœur ; l'état Yjs dit la même chose.
        check::schema_2(&store, &id);
        // L'état gardé en base ne porte plus les images (quelques centaines d'octets, sans mise
        // à jour en attente), et il est à publier.
        let (kept, dirty): (i64, i64) = store
            .conn
            .query_row(
                "SELECT length(state), dirty FROM doc_states WHERE page_id = ?1",
                [&id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap();
        assert!(kept < 2_000 && dirty > 0, "état de {kept} octets, à publier : {dirty}");
        assert!(store.pending_updates(&id).unwrap().is_empty());
        let state = store.doc_state(&id).unwrap();
        assert_eq!(ydoc::to_json(&state.state).unwrap(), content);
        // Version d'avant, avec ses images incorporées.
        let versions = store.list_versions(&id).unwrap();
        let before = versions
            .iter()
            .find(|v| v.origin == VersionOrigin::BeforeConvert)
            .unwrap();
        assert!(store
            .get_version(&before.id)
            .unwrap()
            .page
            .content
            .to_string()
            .contains("data:image/jpeg"));
        assert!(store.lighten_candidates().unwrap().is_empty());
        assert!(!store.page_weight(&id).unwrap().lightenable);

        // Reprise : plus rien à convertir, la page n'est pas réécrite.
        let count = store.list_versions(&id).unwrap().len();
        let again = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((again.images, again.files), (0, 0));
        assert_eq!(store.list_versions(&id).unwrap().len(), count);
    }

    /// Critère du ticket : une page de 22 Mo passe sous 1 Mo sans perdre une image ni sa légende.
    #[test]
    fn page_de_22_mo_sous_1_mo() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let mut blocks = vec![paragraph("Voyage")];
        for n in 0..12u32 {
            // Photo de 2 000 × 1 500 px, un grain propre à chacune : entre 1,4 et 2 Mo.
            let mut seed = 0x9e37_79b9_u32.wrapping_mul(n + 1) | 1;
            let photo = image::RgbImage::from_fn(2000, 1500, |x, y| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                let grain = (seed >> 26) as u8;
                image::Rgb([
                    (x / 8) as u8 ^ grain,
                    (y / 6) as u8 ^ grain,
                    ((x + y) / 12) as u8 ^ grain,
                ])
            });
            let mut jpeg = Cursor::new(Vec::new());
            let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 88);
            photo.write_with_encoder(encoder).unwrap();
            blocks.push(image(&data("image/jpeg", &jpeg.into_inner()), &format!("Photo {n}")));
        }
        let id = page(
            &store,
            PageKind::Document,
            "Voyage",
            json!({ "type": "doc", "content": blocks }),
        );
        let heavy = store.page_weight(&id).unwrap();
        assert!(
            heavy.heavy && heavy.lightenable && heavy.bytes > 22_000_000,
            "{heavy:?}"
        );

        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.files), (12, 12));
        assert!(done.before > 22_000_000 && done.after < 1024 * 1024, "{done:?}");
        let page = store.get_page(&id).unwrap();
        let light = store.page_weight(&id).unwrap();
        assert!(
            !light.heavy && !light.lightenable && light.bytes < 1024 * 1024,
            "{light:?}"
        );
        let found = images(&page.content);
        assert_eq!(found.len(), 12);
        for (n, node) in found.iter().enumerate() {
            assert_eq!(node["attrs"]["caption"], format!("Légende de Photo {n}"));
            assert!(dir.path().join(check::attached(node)).exists());
        }
    }

    /// Base : le contenu riche d'une ligne suit la même règle, les autres lignes ne bougent pas.
    #[test]
    fn contenu_d_une_ligne_de_base() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let row = |id: &str, content: Value| json!({ "id": id, "cells": { "t": id }, "content": content });
        let sheet = json!({ "type": "doc", "content": [paragraph("Fiche"), image(&data("image/png", check::GPS_PNG), "Carte")] });
        let plain = json!({ "type": "doc", "content": [paragraph("Sans image")] });
        let id = page(
            &store,
            PageKind::Database,
            "Projets",
            json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": [row("r1", sheet), row("r2", plain.clone())], "views": [], "activeViewId": "v" }),
        );
        assert_eq!(store.lighten_candidates().unwrap(), std::slice::from_ref(&id));
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.files), (1, 1));
        let rows = store.row_contents(&id).unwrap();
        let carte = images(&rows["r1"])[0];
        check::cleaned(dir.path(), check::attached(carte), check::CLEAN_PNG);
        assert_eq!(carte["attrs"]["caption"], "Légende de Carte");
        assert_eq!(rows["r2"], plain);
        assert_eq!(store.get_page(&id).unwrap().schema, crate::ATTACHMENT_IMAGE_SCHEMA);
        assert!(store
            .list_versions(&id)
            .unwrap()
            .iter()
            .any(|v| v.origin == VersionOrigin::BeforeConvert));
        assert!(store.lighten_candidates().unwrap().is_empty());
    }

    /// Les entrées du journal ne sont jamais touchées, verrouillage activé ou non : c'est le cœur
    /// qui le dit, d'après la date de l'entrée.
    #[test]
    fn entree_du_journal_jamais_touchee() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let content = json!({ "type": "doc", "content": [paragraph("Cher journal"), image(&data("image/png", check::GPS_PNG), "Photo")] });
        let id = page(&store, PageKind::Document, "Lundi", content.clone());
        let journal = PageMetaPatch {
            appearance: Some(Some(json!({ "journal": { "date": "2026-11-30" } }))),
            ..PageMetaPatch::default()
        };
        store.update_page_meta(&id, journal).unwrap();
        assert!(store.lighten_candidates().unwrap().is_empty());
        assert!(!store.page_weight(&id).unwrap().lightenable);
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.skipped, done.images), (Some(LightenSkip::Journal), 0));
        assert_eq!(store.get_page(&id).unwrap().content, content);
        assert_eq!(files(dir.path()), 0);

        // Verrouillage activé : l'entrée est scellée, et toujours laissée telle quelle.
        store.journal_enable("une phrase longue et secrète", "fr").unwrap();
        assert!(store.lighten_candidates().unwrap().is_empty());
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!(done.skipped, Some(LightenSkip::Journal));
        assert_eq!(store.get_page(&id).unwrap().content, content);
        assert_eq!(files(dir.path()), 0);
    }

    /// Aucune perte : une `data:` illisible reste dans le contenu et le compte rendu la nomme ; une
    /// image écrite en clair (SVG encodé en pourcents) est convertie comme les autres.
    #[test]
    fn image_illisible_gardee_et_dite() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='100%25' height='8'/%3E";
        let id = page(
            &store,
            PageKind::Document,
            "Restes",
            json!({ "type": "doc", "content": [
                image("data:image/png;base64,@@@", "Cassée"),
                image(svg, "Dessin"),
                image("data:text/plain;base64,QUJD", "Pas une image"),
                image("https://exemple.org/a.png", "En ligne"),
            ] }),
        );
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.files), (1, 1));
        assert_eq!(done.kept, ["Cassée", "Pas une image"]);
        let content = store.get_page(&id).unwrap().content;
        let found = images(&content);
        assert_eq!(found[0]["attrs"]["src"], "data:image/png;base64,@@@");
        let drawing = check::attached(found[1]);
        assert!(drawing.ends_with(".svg"), "{drawing}");
        let written = std::fs::read_to_string(dir.path().join(drawing)).unwrap();
        assert_eq!(
            written,
            "<svg xmlns='http://www.w3.org/2000/svg' width='100%' height='8'/>"
        );
        assert_eq!(found[2]["attrs"]["src"], "data:text/plain;base64,QUJD");
        assert_eq!(found[3]["attrs"]["src"], "https://exemple.org/a.png");
        // Ce qui reste ne peut plus sortir : la page n'est plus proposée, ni par l'action ni par
        // l'avertissement de poids, et la relancer ne fait rien.
        assert!(store.lighten_candidates().unwrap().is_empty());
        assert!(!store.page_weight(&id).unwrap().lightenable);
        assert_eq!(store.lighten_page(&id, dir.path()).unwrap().images, 0);
        assert!(store.lighten_candidates().unwrap().is_empty());

        // Une image de plus dans son contenu : elle a de nouveau quelque chose à donner.
        let mut more = content.clone();
        let extra = image(&data("image/png", check::GPS_PNG), "Nouvelle");
        more["content"].as_array_mut().unwrap().push(extra);
        let patch = PagePatch {
            content: Some(more),
            ..PagePatch::default()
        };
        store.update_page(&id, patch).unwrap();
        assert_eq!(store.lighten_candidates().unwrap(), std::slice::from_ref(&id));
        assert!(store.page_weight(&id).unwrap().lightenable);
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.kept.len()), (1, 2));
        assert!(store.lighten_candidates().unwrap().is_empty());
    }

    /// Base dont une fiche ne garde qu'une image illisible : elle n'est plus proposée non plus.
    #[test]
    fn base_qui_n_a_plus_rien_a_donner() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let sheet = json!({ "type": "doc", "content": [
            image("data:image/png;base64,@@@", "Cassée"),
            image(&data("image/png", check::GPS_PNG), "Carte"),
        ] });
        let id = page(
            &store,
            PageKind::Database,
            "Restes",
            json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": [{ "id": "r1", "cells": { "t": "Un" }, "content": sheet }], "views": [], "activeViewId": "v" }),
        );
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.kept.len()), (1, 1));
        assert!(store.lighten_candidates().unwrap().is_empty());
    }

    /// Un échec laisse la page comme elle était, sans version de plus, et ne laisse aucun fichier.
    #[test]
    fn echec_laisse_la_page_comme_elle_etait() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let content = json!({ "type": "doc", "content": [
            image(&data("image/png", check::GPS_PNG), "Carte"),
            image(&data("image/jpeg", check::GPS_JPEG), "Plage"),
        ] });
        let id = page(&store, PageKind::Document, "Fragile", content.clone());
        let versions = store.list_versions(&id).unwrap().len();
        // Dossier des pièces jointes inutilisable : un fichier à sa place.
        let blocked = dir.path().join("pieces");
        std::fs::write(&blocked, b"pas un dossier").unwrap();
        assert!(matches!(
            store.lighten_page(&id, &blocked),
            Err(CoreError::Attachment(_))
        ));
        assert_eq!(store.get_page(&id).unwrap().content, content);
        assert_eq!(store.list_versions(&id).unwrap().len(), versions);

        // Écriture de la page refusée après la création des fichiers : ils sont retirés.
        let files_dir = dir.path().join("jointes");
        store
            .conn
            .execute_batch(
                "CREATE TRIGGER refuse BEFORE UPDATE OF content ON pages BEGIN SELECT RAISE(ABORT, 'refus'); END;",
            )
            .unwrap();
        assert!(store.lighten_page(&id, &files_dir).is_err());
        store.conn.execute_batch("DROP TRIGGER refuse;").unwrap();
        assert_eq!(files(&files_dir), 0);
        assert_eq!(store.get_page(&id).unwrap().content, content);
        assert_eq!(store.list_versions(&id).unwrap().len(), versions);
        // Reprise : la même page s'allège ensuite normalement.
        assert_eq!(store.lighten_page(&id, &files_dir).unwrap().images, 2);
    }

    /// PNG de `width` × `height`, différent pour chaque `seed`.
    fn png(seed: u8, width: u32, height: u32) -> Vec<u8> {
        let picture = image::RgbImage::from_fn(width, height, |x, y| {
            image::Rgb([seed, (x % 251) as u8 ^ seed, (y % 241) as u8])
        });
        let mut out = Cursor::new(Vec::new());
        picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    /// Le même base64 sans remplissage, les bits inutilisés de son dernier caractère mis à 1 :
    /// le navigateur l'affiche (ces bits ne codent rien).
    fn trailing_bits(encoded: &str) -> String {
        const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let unpadded = encoded.trim_end_matches('=');
        assert!(!unpadded.len().is_multiple_of(4), "il faut un dernier groupe incomplet");
        let unused = if unpadded.len() % 4 == 2 { 0b1111 } else { 0b11 };
        let (start, last) = unpadded.split_at(unpadded.len() - 1);
        let value = ALPHABET.iter().position(|c| *c == last.as_bytes()[0]).unwrap();
        format!("{start}{}", char::from(ALPHABET[value | unused]))
    }

    fn doc(blocks: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": blocks })
    }

    /// Ce que fait y-prosemirror quand on tape : du texte ajouté à la fin du paragraphe de rang
    /// `index`, au nom du client `client`. Rend la mise à jour.
    fn type_in(state: &[u8], index: u32, suffix: &str, client: u64) -> Vec<u8> {
        use yrs::updates::decoder::Decode;
        use yrs::{GetString, Text, Transact, XmlFragment};
        let doc = yrs::Doc::with_options(yrs::Options {
            client_id: yrs::block::ClientID::new(client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..yrs::Options::default()
        });
        doc.transact_mut()
            .apply_update(yrs::Update::decode_v1(state).unwrap())
            .unwrap();
        let fragment = doc.get_or_insert_xml_fragment(ydoc::FRAGMENT);
        let mut txn = doc.transact_mut();
        let Some(yrs::XmlOut::Element(paragraph)) = fragment.get(&txn, index) else {
            panic!("pas de paragraphe au rang {index}");
        };
        let Some(yrs::XmlOut::Text(text)) = paragraph.get(&txn, 0) else {
            panic!("paragraphe sans texte");
        };
        let len = text.get_string(&txn).encode_utf16().count() as u32;
        text.insert(&mut txn, len, suffix);
        txn.encode_update_v1()
    }

    /// Un mot par bloc : `P[texte]`, `IMG[alt att]`, `IMG[alt src]`.
    fn outline(content: &Value) -> Vec<String> {
        content["content"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|block| match block["type"].as_str() {
                Some("image") => format!(
                    "IMG[{}{}{}]",
                    block["attrs"]["alt"].as_str().unwrap_or("?"),
                    if block["attrs"]["attachment"].is_string() {
                        " att"
                    } else {
                        ""
                    },
                    if block["attrs"]["src"].is_string() { " src" } else { "" }
                ),
                _ => format!("P[{}]", block["content"][0]["text"].as_str().unwrap_or("")),
            })
            .collect()
    }

    fn six() -> Value {
        doc(vec![
            paragraph("Un"),
            image(&data("image/png", &png(1, 8, 8)), "A"),
            paragraph("Deux"),
            paragraph("Trois"),
            image(&data("image/png", &png(2, 8, 8)), "B"),
            paragraph("Quatre"),
        ])
    }

    /// Document tenu en Yjs : la conversion modifie les éléments image en place. Une saisie faite
    /// sur l'état d'avant, par un éditeur encore ouvert ou par un autre appareil, entre les deux
    /// images comme après, rejoint l'état converti sans rien perdre ni dupliquer.
    #[test]
    fn etat_yjs_converti_en_place() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let id = page(&store, PageKind::Document, "Ouverte", six());
        let opened = store.doc_state(&id).unwrap().state;
        let known = store.doc_clients();
        assert_eq!(store.lighten_page(&id, dir.path()).unwrap().images, 2);
        // Le client de la conversion est retenu comme l'un de ceux de cet appareil (#592).
        let noted = store.doc_clients().into_iter().filter(|client| !known.contains(client));
        assert_eq!(noted.count(), 1);
        let expected = ["P[Un]", "IMG[A att]", "P[Deux]", "P[Trois]", "IMG[B att]", "P[Quatre]"];
        assert_eq!(outline(&store.get_page(&id).unwrap().content), expected);

        // Deux saisies faites sur l'état d'avant la conversion.
        for (index, client) in [(2, 77), (5, 78)] {
            let update = type_in(&opened, index, ", complété", client);
            assert!(store.apply_remote_doc(&id, &update).unwrap());
        }
        let merged = store.get_page(&id).unwrap().content;
        assert_eq!(
            outline(&merged),
            [
                "P[Un]",
                "IMG[A att]",
                "P[Deux, complété]",
                "P[Trois]",
                "IMG[B att]",
                "P[Quatre, complété]"
            ]
        );
        assert_eq!(store.doc_content(&id).unwrap().unwrap(), merged);
        assert_eq!(merged["content"][1]["attrs"]["caption"], "Légende de A");
    }

    /// Deux appareils allègent la même page avant d'avoir échangé : ils écrivent les mêmes
    /// valeurs dans les mêmes éléments, et la fusion donne le résultat d'un seul allègement.
    #[test]
    fn deux_etats_alleges_convergent_sans_doublon() {
        let (a, b) = (
            SqliteStore::open_in_memory().unwrap(),
            SqliteStore::open_in_memory().unwrap(),
        );
        let (dir_a, dir_b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let id = page(&a, PageKind::Document, "Partagée", six());
        // La même page, au même état Yjs, sur l'autre appareil (amorce identique).
        b.import_page(&a.get_page(&id).unwrap()).unwrap();
        let shared = a.doc_state(&id).unwrap().state;
        assert_eq!(b.doc_state(&id).unwrap().state, shared);

        assert_eq!(a.lighten_page(&id, dir_a.path()).unwrap().images, 2);
        assert_eq!(b.lighten_page(&id, dir_b.path()).unwrap().images, 2);
        let (from_a, from_b) = (a.doc_state(&id).unwrap().state, b.doc_state(&id).unwrap().state);
        a.apply_remote_doc(&id, &ydoc::diff(&from_b, &shared).unwrap()).unwrap();
        b.apply_remote_doc(&id, &ydoc::diff(&from_a, &shared).unwrap()).unwrap();

        let (seen_a, seen_b) = (a.get_page(&id).unwrap().content, b.get_page(&id).unwrap().content);
        assert_eq!(seen_a, seen_b);
        assert_eq!(
            outline(&seen_a),
            ["P[Un]", "IMG[A att]", "P[Deux]", "P[Trois]", "IMG[B att]", "P[Quatre]"]
        );
        assert_eq!(a.doc_content(&id).unwrap(), b.doc_content(&id).unwrap());
        // Les mêmes fichiers des deux côtés : l'identifiant vient du contenu.
        let names = |dir: &Path| {
            let mut names: Vec<_> = std::fs::read_dir(dir)
                .unwrap()
                .map(|e| e.unwrap().file_name())
                .collect();
            names.sort();
            names
        };
        assert_eq!(names(dir_a.path()), names(dir_b.path()));
    }

    /// Document jamais ouvert (pas d'état Yjs) : il reçoit l'état qu'il aurait eu à sa première
    /// ouverture, converti en place, et devient tenu en Yjs. Un autre appareil qui l'avait ouvert
    /// sans avoir encore échangé écrit la même chose : les deux convergent sans doublon.
    #[test]
    fn document_jamais_ouvert_amorce_puis_converti() {
        let (a, b) = (
            SqliteStore::open_in_memory().unwrap(),
            SqliteStore::open_in_memory().unwrap(),
        );
        let (dir_a, dir_b) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let id = page(
            &a,
            PageKind::Document,
            "Jamais ouverte",
            doc(vec![
                paragraph("Avant"),
                image(&data("image/png", &png(1, 8, 8)), "Carrée"),
                image(&data("image/png", &png(2, 16, 8)), "Large"),
            ]),
        );
        b.import_page(&a.get_page(&id).unwrap()).unwrap();
        // B l'ouvre (amorce) ; A ne l'a jamais ouverte.
        let seed = b.doc_state(&id).unwrap().state;
        assert_eq!(a.doc_awaiting(&id).unwrap(), None);

        assert_eq!(a.lighten_page(&id, dir_a.path()).unwrap().images, 2);
        assert_eq!(b.lighten_page(&id, dir_b.path()).unwrap().images, 2);
        // A tient maintenant la page en Yjs, à publier ; son JSON est celui de son état.
        assert_eq!(a.doc_awaiting(&id).unwrap(), Some(false));
        let content = a.get_page(&id).unwrap().content;
        assert_eq!(a.doc_content(&id).unwrap().unwrap(), content);
        // `1`, pas `1.0` : la forme que l'éditeur et l'état Yjs donnent à un entier.
        assert_eq!(content["content"][1]["attrs"]["ratio"].to_string(), "1");
        assert_eq!(content["content"][2]["attrs"]["ratio"].to_string(), "0.5");
        assert!(a.doc_pushes().unwrap().iter().any(|push| push.page_id == id));

        // Échange : A n'a encore rien publié (tout son état part), B publie sa différence.
        let (from_a, from_b) = (a.doc_state(&id).unwrap().state, b.doc_state(&id).unwrap().state);
        b.apply_remote_doc(&id, &from_a).unwrap();
        a.apply_remote_doc(&id, &ydoc::diff(&from_b, &seed).unwrap()).unwrap();
        let (seen_a, seen_b) = (a.get_page(&id).unwrap().content, b.get_page(&id).unwrap().content);
        assert_eq!(seen_a, seen_b);
        assert_eq!(outline(&seen_a), ["P[Avant]", "IMG[Carrée att]", "IMG[Large att]"]);
    }

    /// Document jamais ouvert dont rien ne se convertit : il reste sans état Yjs, non réécrit.
    #[test]
    fn document_jamais_ouvert_sans_rien_a_convertir_reste_sans_etat() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let content = doc(vec![paragraph("Texte"), image("data:image/png;base64,@@@", "Cassée")]);
        let id = page(&store, PageKind::Document, "Rien", content.clone());
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.kept.len()), (0, 1));
        assert_eq!(store.doc_awaiting(&id).unwrap(), None);
        assert_eq!(store.get_page(&id).unwrap().content, content);
        assert!(store.list_versions(&id).unwrap().is_empty());
    }

    /// Le JSON d'un document tenu en Yjs peut être en retard sur son état (écrit par un éditeur
    /// dépassé) : c'est l'état, celui que l'éditeur affiche, qui est converti, et le JSON le suit.
    /// La version d'avant garde le JSON tel qu'il était.
    #[test]
    fn document_dont_le_json_est_en_retard_sur_son_etat() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let id = page(&store, PageKind::Document, "En retard", six());
        let state = store.doc_state(&id).unwrap().state;
        store
            .apply_remote_doc(&id, &type_in(&state, 0, " seul l'état le sait", 9))
            .unwrap();
        // Un éditeur dépassé réécrit son JSON d'avant par-dessus (sans la saisie reçue).
        let stale = PagePatch {
            content: Some(six()),
            ..PagePatch::default()
        };
        store.update_page_from_doc(&id, stale).unwrap();

        assert_eq!(store.lighten_page(&id, dir.path()).unwrap().images, 2);
        let content = store.get_page(&id).unwrap().content;
        assert_eq!(content, store.doc_content(&id).unwrap().unwrap());
        assert_eq!(outline(&content)[0], "P[Un seul l'état le sait]");
        assert!(!content.to_string().contains("data:"));
        let versions = store.list_versions(&id).unwrap();
        let before = versions
            .iter()
            .find(|v| v.origin == VersionOrigin::BeforeConvert)
            .unwrap();
        assert_eq!(store.get_version(&before.id).unwrap().page.content, six());
    }

    /// JSON lourd, état Yjs déjà allégé : la page a été allégée, puis un éditeur dépassé a
    /// enregistré son JSON d'avant par `save_doc`. L'action réaligne le JSON sur l'état, sinon la
    /// page resterait lourde et proposée pour une action sans effet.
    #[test]
    fn json_lourd_sur_un_etat_deja_allege() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let id = page(&store, PageKind::Document, "Dépassée", six());
        let opened = store.doc_state(&id).unwrap().state;
        store.lighten_page(&id, dir.path()).unwrap();
        let mut stale = six();
        stale["content"][0] = paragraph("Un x");
        store
            .save_doc(&id, &type_in(&opened, 0, " x", 77), stale.clone())
            .unwrap();
        assert!(store.get_page(&id).unwrap().content.to_string().contains("data:"));
        assert_eq!(store.lighten_candidates().unwrap(), std::slice::from_ref(&id));
        let versions = store.list_versions(&id).unwrap().len();

        let again = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((again.images, again.files), (2, 0), "{again:?}");
        assert!(again.after < again.before, "{again:?}");
        let content = store.get_page(&id).unwrap().content;
        assert_eq!(content, store.doc_content(&id).unwrap().unwrap());
        assert_eq!(
            outline(&content),
            [
                "P[Un x]",
                "IMG[A att]",
                "P[Deux]",
                "P[Trois]",
                "IMG[B att]",
                "P[Quatre]"
            ]
        );
        assert!(store.lighten_candidates().unwrap().is_empty());
        // La version d'avant garde le JSON tel qu'il était.
        let kept = store.list_versions(&id).unwrap();
        assert_eq!(kept.len(), versions + 1);
        let before = kept.iter().find(|v| v.origin == VersionOrigin::BeforeConvert).unwrap();
        assert_eq!(store.get_version(&before.id).unwrap().page.content, stale);
    }

    /// Une `data:` que le navigateur affiche se convertit ; ce qui ne ferait pas une image que
    /// tous les appareils affichent reste dans le contenu, sans fichier sans extension.
    #[test]
    fn formes_de_data() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let encoded = base64::engine::general_purpose::STANDARD.encode(png(5, 8, 8));
        let wrapped: Vec<&str> = encoded
            .as_bytes()
            .chunks(40)
            .map(|c| std::str::from_utf8(c).unwrap())
            .collect();
        let tiff = [0x49u8, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        let ico = [
            0u8, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0, 0x68, 4, 0, 0, 22, 0, 0, 0, 1, 2, 3, 4,
        ];
        let converted = [
            (
                format!("data:image/png;base64,{}", wrapped.join("\n")),
                "retours à la ligne",
            ),
            (
                format!("data:image/png;base64,{}", encoded.trim_end_matches('=')),
                "sans bourrage",
            ),
            (
                format!("data:image/png;base64,{}", encoded.replace('=', "%3D")),
                "bourrage en pourcents",
            ),
            (
                format!("data:image/png;base64,{}", trailing_bits(&encoded)),
                "bits de fin",
            ),
            (format!("DATA:image/png;base64,{encoded}"), "DATA"),
            (format!("data:IMAGE/PNG;base64,{encoded}"), "IMAGE/PNG"),
            (format!("data:image/png;BASE64,{encoded}"), "BASE64"),
            (format!("data:image/png;charset=utf-8;base64,{encoded}"), "charset"),
            // Type absent ou faux : c'est le fichier qui dit ce qu'il est, comme pour `<img>`.
            (format!("data:;base64,{encoded}"), "sans type"),
            (
                format!("data:application/octet-stream;base64,{encoded}"),
                "octet-stream",
            ),
        ];
        let kept = [
            (data("image/tiff", &tiff), "tiff"),
            (data("image/x-icon", &ico), "ico"),
            (data("image/heic", b"\0\0\0\x18ftypheic\0\0\0\0mif1heic"), "heic"),
            (
                format!("data:image/png;base64,{}", encoded.replace('+', "-").replace('/', "_")),
                "base64 d'URL",
            ),
            ("data:image/png;base64,".to_owned(), "vide"),
        ];
        let mut blocks: Vec<Value> = converted
            .iter()
            .chain(&kept)
            .map(|(src, alt)| image(src, alt))
            .collect();
        // Images dans une liste et dans un tableau : converties où qu'elles soient.
        blocks.push(
            json!({ "type": "bulletList", "content": [{ "type": "listItem", "content": [
            paragraph("dans une liste"), image(&data("image/png", &png(6, 8, 8)), "liste"),
        ] }] }),
        );
        blocks.push(
            json!({ "type": "table", "content": [{ "type": "tableRow", "content": [{ "type": "tableCell", "content": [
            image(&data("image/png", &png(7, 8, 8)), "tableau"),
        ] }] }] }),
        );
        let id = page(&store, PageKind::Document, "Formes", doc(blocks));
        store.seed_document(&id).unwrap();
        // Trouvée par l'action, quelle que soit la casse de `DATA:`.
        assert_eq!(store.lighten_candidates().unwrap(), std::slice::from_ref(&id));

        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!(done.images, converted.len() + 2, "{done:?}");
        // Les dix formes de la même image, plus les deux autres : trois fichiers.
        assert_eq!(done.files, 3, "{done:?}");
        assert_eq!(done.kept, kept.iter().map(|(_, alt)| *alt).collect::<Vec<_>>());
        let content = store.get_page(&id).unwrap().content;
        let found = images(&content);
        assert_eq!(found.len(), converted.len() + kept.len() + 2);
        for node in &found {
            let alt = node["attrs"]["alt"].as_str().unwrap();
            if kept.iter().any(|(_, name)| *name == alt) {
                assert!(
                    node["attrs"]["src"].is_string() && node["attrs"].get("attachment").is_none(),
                    "{alt}"
                );
            } else {
                assert!(check::attached(node).ends_with(".png"), "{alt}");
                assert!(node["attrs"].get("src").is_none(), "{alt}");
            }
        }
        // Aucun fichier sans extension dans le dossier des pièces jointes.
        for entry in std::fs::read_dir(dir.path()).unwrap() {
            let name = entry.unwrap().file_name().into_string().unwrap();
            assert!(name.ends_with(".png"), "{name}");
        }
        // Le JSON et l'état Yjs sont le même document, à l'octet près.
        assert_eq!(store.doc_content(&id).unwrap().unwrap(), content);
    }

    /// Nœud qui porte à la fois une pièce jointe et une `data:` (bloc copié d'une autre
    /// installation) : la pièce jointe citée reste si son fichier s'affiche, seule la `data:`
    /// part. Fichier absent, vide ou qui n'est pas une image : l'éditeur montrait la `data:`,
    /// c'est d'elle que l'image est tirée, et le fichier cité n'est pas touché.
    #[test]
    fn noeud_avec_piece_jointe_et_data() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let name = |n: u8| format!("{n}f8fad5b-d9cb-469f-a165-70867728950e.png");
        let (present, absent, empty, broken) = (name(0), name(1), name(2), name(3));
        std::fs::write(dir.path().join(&present), png(9, 64, 64)).unwrap();
        std::fs::write(dir.path().join(&empty), b"").unwrap();
        std::fs::write(dir.path().join(&broken), b"pas une image").unwrap();
        let node = |attachment: &str, alt: &str| json!({ "type": "image", "attrs": { "src": data("image/png", &png(3, 8, 8)), "attachment": attachment, "alt": alt } });
        let id = page(
            &store,
            PageKind::Document,
            "Copiée",
            doc(vec![
                node(&present, "Là"),
                node(&absent, "Manquante"),
                node(&empty, "Vide"),
                node(&broken, "Abîmée"),
            ]),
        );
        let done = store.lighten_page(&id, dir.path()).unwrap();
        // La même `data:` pour les trois dernières : un seul fichier créé.
        assert_eq!((done.images, done.files), (4, 1), "{done:?}");
        let content = store.get_page(&id).unwrap().content;
        let found = images(&content);
        assert_eq!(found[0]["attrs"], json!({ "attachment": present, "alt": "Là" }));
        let drawn = check::attached(found[1]).to_owned();
        assert!(dir.path().join(&drawn).exists() && ![&absent, &empty, &broken].contains(&&drawn));
        for node in &found[1..] {
            assert_eq!(check::attached(node), drawn);
            assert!(node["attrs"].get("src").is_none());
        }
        assert_eq!(std::fs::read(dir.path().join(&present)).unwrap(), png(9, 64, 64));
        assert_eq!(std::fs::read(dir.path().join(&broken)).unwrap(), b"pas une image");
    }

    /// Base dont deux lignes portent le même identifiant, et une troisième aucun : chacune est
    /// convertie pour elle-même, par sa position.
    #[test]
    fn lignes_au_meme_identifiant_ou_sans() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let sheet =
            |text: &str, seed: u8| doc(vec![paragraph(text), image(&data("image/png", &png(seed, 8, 8)), text)]);
        let id = page(
            &store,
            PageKind::Database,
            "Doublons",
            json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": [
                { "id": "r1", "cells": { "t": "un" }, "content": sheet("Fiche un", 11) },
                { "id": "r1", "cells": { "t": "deux" }, "content": sheet("Fiche deux", 12) },
                { "cells": { "t": "sans identifiant" }, "content": sheet("Fiche trois", 13) },
            ], "views": [], "activeViewId": "v" }),
        );
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.images, done.files), (3, 3), "{done:?}");
        let rows = store.get_page(&id).unwrap().content["rows"].clone();
        let seen: Vec<_> = rows
            .as_array()
            .unwrap()
            .iter()
            .map(|row| outline(&row["content"]))
            .collect();
        assert_eq!(
            seen,
            [
                ["P[Fiche un]", "IMG[Fiche un att]"],
                ["P[Fiche deux]", "IMG[Fiche deux att]"],
                ["P[Fiche trois]", "IMG[Fiche trois att]"],
            ]
        );
        assert!(store.lighten_candidates().unwrap().is_empty());
        assert_eq!(store.get_page(&id).unwrap().schema, crate::ATTACHMENT_IMAGE_SCHEMA);
    }

    /// Page reçue d'un autre appareil avant son journal : elle n'est pas réécrite.
    #[test]
    fn page_qui_attend_son_journal_laissee() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let id = page(&store, PageKind::Document, "En attente", six());
        store.await_doc_state(&id).unwrap();
        assert_eq!(store.doc_awaiting(&id).unwrap(), Some(true));
        let done = store.lighten_page(&id, dir.path()).unwrap();
        assert_eq!((done.skipped, done.images), (Some(LightenSkip::ReadOnly), 0));
        assert_eq!(store.get_page(&id).unwrap().content, six());
        assert_eq!(files(dir.path()), 0);
        assert!(store.list_versions(&id).unwrap().is_empty());
    }

    /// Photo de synthèse en JPEG, avec du grain : peu compressible, comme une vraie.
    fn photo(seed: u32, width: u32, height: u32) -> Vec<u8> {
        let mut state = 0x9e37_79b9_u32.wrapping_mul(seed + 1) | 1;
        let picture = image::RgbImage::from_fn(width, height, |x, y| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            let grain = (state >> 26) as u8;
            image::Rgb([
                (x / 8) as u8 ^ grain,
                (y / 6) as u8 ^ grain,
                ((x + y) / 12) as u8 ^ grain,
            ])
        });
        let mut jpeg = Cursor::new(Vec::new());
        let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 88);
        picture.write_with_encoder(encoder).unwrap();
        jpeg.into_inner()
    }

    /// Budget des versions dépassé par un allègement (ADR 0018 §3, décision de l'auteur du
    /// 30 novembre 2026) : les versions « avant une conversion » partent les premières, les plus
    /// anciennes d'abord, et le compte rendu de chaque page le dit ; l'historique des autres pages
    /// reste entier. Avant de commencer, le plan dit que la place manque.
    #[test]
    fn budget_depasse_les_versions_d_avant_partent_les_premieres() {
        let store = SqliteStore::open_in_memory().unwrap();
        let dir = tempfile::tempdir().unwrap();
        store
            .set_setting("versions.retention", &json!({ "horizonDays": 365, "budgetMb": 1 }))
            .unwrap();
        // Une page ordinaire et son historique, plus ancien que tout ce qui suit.
        let note = page(&store, PageKind::Document, "Note", doc(vec![paragraph("Version 0")]));
        for n in 1..=3 {
            let patch = PagePatch {
                content: Some(doc(vec![paragraph(&format!("Version {n}"))])),
                ..PagePatch::default()
            };
            store.update_page(&note, patch).unwrap();
            store.create_version(&note, VersionOrigin::Auto, None).unwrap();
        }
        // Quatre pages lourdes : une photo chacune. Une version d'avant pèse entre le quart et
        // la moitié du budget (selon la bibliothèque de compression de la compilation) : une
        // seule tient toujours, les quatre jamais.
        let heavy: Vec<String> = (0..4u32)
            .map(|n| {
                let src = data("image/jpeg", &photo(n, 880, 640));
                page(
                    &store,
                    PageKind::Document,
                    &format!("Lourde {n}"),
                    doc(vec![paragraph("Voyage"), image(&src, "Photo")]),
                )
            })
            .collect();

        // Avant de commencer : toutes les pages à faire, leur poids, et la place qui manque.
        let plan = store.lighten_plan(None).unwrap();
        let mut planned = plan.pages.clone();
        planned.sort();
        let mut expected = heavy.clone();
        expected.sort();
        assert_eq!(planned, expected);
        let weights: u64 = heavy.iter().map(|id| store.page_weight(id).unwrap().bytes).sum();
        assert_eq!(plan.bytes, weights);
        assert!(
            plan.budget_left <= 1_000_000 && plan.bytes > plan.budget_left,
            "{plan:?}"
        );
        // Une page seule (avis de page lourde) : son poids, et elle tient dans le budget.
        let one = store.lighten_plan(Some(&heavy[..1])).unwrap();
        assert_eq!(one.pages, &heavy[..1]);
        assert_eq!(one.bytes, store.page_weight(&heavy[0]).unwrap().bytes);
        assert!(one.bytes <= one.budget_left, "{one:?}");

        let before_kept = |id: &String| {
            let versions = store.list_versions(id).unwrap();
            versions.iter().any(|v| v.origin == VersionOrigin::BeforeConvert)
        };
        let mut evicted = 0;
        for (n, id) in heavy.iter().enumerate() {
            let done = store.lighten_page(id, dir.path()).unwrap();
            assert_eq!(done.images, 1, "{done:?}");
            evicted += done.evicted;
            // Après chaque page, le budget tient, et le compte rendu a dit ce qui est parti : les
            // versions d'avant des pages allégées en premier, jamais celle qui vient d'être prise.
            assert!(
                store.versions_budget_left().unwrap() > 0,
                "budget dépassé après la page {n}"
            );
            let kept: Vec<bool> = heavy[..=n].iter().map(before_kept).collect();
            assert_eq!(kept.iter().filter(|kept| !**kept).count(), evicted, "{kept:?}");
            assert!(kept.is_sorted(), "les plus anciennes d'abord : {kept:?}");
            assert_eq!(kept.last(), Some(&true));
            // Des dates de version distinctes : l'ordre d'éviction est celui des allègements.
            std::thread::sleep(std::time::Duration::from_millis(3));
        }
        // Les quatre ne tenaient pas : il a fallu en retirer, sans tout retirer.
        assert!((1..4).contains(&evicted), "{evicted} versions d'avant parties");
        // L'historique de la page ordinaire n'a pas bougé, et le budget tient.
        assert_eq!(store.list_versions(&note).unwrap().len(), 3);
        assert_eq!(store.lighten_plan(None).unwrap().pages.len(), 0);
        assert!(store.versions_budget_left().unwrap() > 0);
        // Les pages sont allégées quoi qu'il arrive à leur version d'avant.
        for id in &heavy {
            let content = store.get_page(id).unwrap().content;
            assert!(dir.path().join(check::attached(images(&content)[0])).exists());
        }
    }
}
