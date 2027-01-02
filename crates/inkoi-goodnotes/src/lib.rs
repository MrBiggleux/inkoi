//! Lecture des carnets d'une sauvegarde GoodNotes (#558, épique #557).
//!
//! Le format n'est pas documenté par GoodNotes : tout ce que ce lecteur sait vient de l'étude
//! décrite dans `docs/formats/goodnotes.md`, qui sépare ce qui est prouvé de ce qui est supposé.
//! Le lecteur ne fait que lire : ni base, ni Tauri, ni interface (ADR 0006). Les imports (#559 à
//! #561) convertissent ses types en pages et en tracés d'Inkoi.
//!
//! Principes :
//! - un carnet se lit en deux temps, d'abord sa structure ([`NotebookReader::notebook`]), puis
//!   chaque page à la demande ([`NotebookReader::page_content`]) : un carnet de 2 000 pages et de
//!   100 Mo ne se charge jamais en entier ;
//! - toute taille est bornée ([`Limits`]) avant d'allouer ;
//! - rien n'est perdu en silence : un élément illisible ou d'un type inconnu est rendu dans
//!   [`PageContent::errors`] ou [`PageContent::unknown`], un évènement inconnu dans
//!   [`Notebook::unknown_events`], et [`PageContent::is_complete`] le dit ;
//! - une structure fausse (fichier tronqué, longueur mensongère, version inconnue) rend une
//!   [`Error`], jamais un plantage.

mod bv4;
mod error;
#[cfg(any(test, feature = "fabrique"))]
pub mod fabrique;
mod meta;
mod notebook;
mod page;
mod rtf;
#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_gardes;
mod tpl;
mod wire;

use std::io::{Read, Seek};

use serde::Serialize;

pub use error::{Error, Result};
pub use meta::{backup_entries, parse_meta, BackupEntry, BackupEntryKind, BackupMeta, FolderMeta};
pub use rtf::rtf_to_text;

/// Versions du format (`schema.pb`) que l'étude a lues : GoodNotes 6, carnets écrits de 2024 à
/// 2026. Une autre version rend [`Error::UnsupportedVersion`].
pub const SCHEMA_MIN: u64 = 24;
pub const SCHEMA_MAX: u64 = 26;

/// Bornes de lecture. Les valeurs par défaut laissent passer le plus gros carnet connu (111 Mo,
/// 1 871 pages, un fond PDF de 120 Mo) avec une large marge : dans la sauvegarde étudiée, le plus
/// gros élément fait 86 Ko décompressé et 23 445 valeurs tpl, la page la plus lourde 3,1 Mo
/// décompressés.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Nombre d'entrées de l'archive.
    pub max_entries: usize,
    /// Taille décompressée d'un index (`index.*.pb`) ou d'une page (`notes/*`).
    pub max_index_size: u64,
    /// Taille décompressée d'un élément (bloc « bv4 »).
    pub max_element_size: usize,
    /// Nombre de valeurs d'une image tpl (chacune coûte 32 octets décodée).
    pub max_tpl_values: usize,
    /// Somme des éléments décompressés d'une page : borne le travail total d'une page.
    pub max_page_decompressed: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            max_entries: 200_000,
            max_index_size: 256 << 20,
            max_element_size: 8 << 20,
            max_tpl_values: 2_000_000,
            max_page_decompressed: 64 << 20,
        }
    }
}

/// Couleur, composantes de 0 à 1.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Rgba {
    pub r: f32,
    pub g: f32,
    pub b: f32,
    pub a: f32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

/// Rectangle, origine en haut à gauche, en unités de page.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// Version d'un élément ou d'un champ : compteur, puis identifiant aléatoire de l'appareil qui
/// l'a écrit. La plus grande l'emporte (dernier écrivain).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Default)]
pub struct Stamp {
    pub counter: u64,
    pub actor: u64,
}

/// Position d'un élément dans l'empilement de la page (supposé : identifiant de liste à la
/// Logoot, triplets comparés dans l'ordre).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Default)]
pub struct ZOrder(pub Vec<(u64, u64, u64)>);

/// Nature d'un tracé, déduite de son code d'outil (champ 3), du champ 5 et de sa géométrie.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "code")]
pub enum Tool {
    /// Code 1 : toute l'encre vivante de la sauvegarde étudiée (prouvé). Les styles de stylo de
    /// GoodNotes ne s'y distinguent pas.
    Pen,
    /// Champ 5 à 1 (supposé : vu sur deux traits jaunes à 50 % de transparence, supprimés).
    Highlighter,
    /// Forme reconnue : géométrie dans le champ 9 (supposé).
    Shape,
    /// Autre code (0 sans forme, 5…) : à traiter comme un stylo et à signaler.
    Other(u64),
}

impl Tool {
    fn of(code: u64, flag5: bool, shape: bool) -> Self {
        if shape {
            Tool::Shape
        } else if flag5 {
            Tool::Highlighter
        } else if code == 1 {
            Tool::Pen
        } else {
            Tool::Other(code)
        }
    }
}

/// Point de la ligne médiane d'un tracé.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct StrokePoint {
    pub x: f32,
    pub y: f32,
    /// Largeur au point. Le contour dessiné s'écarte de `0,6 × width` de part et d'autre (rayon
    /// des arcs d'extrémité, prouvé sur 102 309 arcs) : l'épaisseur visible vaut `1,2 × width`.
    pub width: f32,
    /// Angle en radians (supposé : orientation du stylet ; sans effet sur le contour mesuré).
    pub angle: f32,
}

/// Courbe de Bézier quadratique depuis le point précédent.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct QuadCurve {
    pub control: StrokePoint,
    pub end: StrokePoint,
    /// Rapport entre demi-épaisseur et largeur : 0,6 sur toute la sauvegarde.
    pub ratio: f32,
}

/// Morceau continu d'un tracé : un point de départ et ses courbes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct StrokePart {
    pub start: StrokePoint,
    pub curves: Vec<QuadCurve>,
}

/// Commande du contour pré-calculé par GoodNotes (ce qu'il remplit à l'écran et à l'export).
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "op")]
pub enum OutlineCommand {
    MoveTo {
        x: f32,
        y: f32,
    },
    CubicTo {
        c1: Point,
        c2: Point,
        end: Point,
    },
    /// Arc de cercle autour d'un point de la ligne médiane (extrémité arrondie). Repère de la
    /// page, `y` vers le bas : le point d'angle `a` est `(cx + r cos a, cy + r sin a)`, et l'arc
    /// va de `start_angle` à `end_angle` en **angle décroissant** (modulo 2π) : anti-horaire à
    /// l'écran, `ctx.arc(cx, cy, r, début, fin, true)` sur un canevas, `clockwise: true` pour
    /// CoreGraphics dans un contexte retourné. Son début n'est presque jamais le point courant :
    /// le chemin l'y joint par un segment droit (comme `arc` d'un canevas ; en SVG, un `L` avant
    /// le `A`), jamais par un `MoveTo`.
    Arc {
        center: Point,
        radius: f32,
        start_angle: f32,
        end_angle: f32,
        /// Drapeau de sens (toujours 1 dans la sauvegarde étudiée ; sens non établi).
        flag: u64,
    },
}

/// Forme reconnue par GoodNotes (champ 9 du tracé). Toutes celles de la sauvegarde étudiée sont
/// supprimées : géométrie lue, rendu non vérifié.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Shape {
    /// Suite de sommets (rectangles, triangles, polygones).
    Polygon {
        points: Vec<Point>,
    },
    /// Trois points (supposé : ligne brisée ou arc).
    ThreePoints {
        points: [Point; 3],
    },
    Ellipse {
        center: Point,
        radii: Point,
        rotation: f32,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stroke {
    pub id: String,
    pub stamp: Stamp,
    pub z: ZOrder,
    pub tool: Tool,
    /// Code d'outil brut (champ 3, 0 s'il est absent).
    pub tool_code: u64,
    pub color: Rgba,
    /// Champ 5 (vu à 1 seulement sur deux traits jaunes transparents : surligneur, supposé).
    pub flag5: bool,
    pub parts: Vec<StrokePart>,
    /// Contour pré-calculé ; `None` si ses tableaux ne concordent pas (le tracé reste lisible).
    pub outline: Option<Vec<OutlineCommand>>,
    pub shape: Option<Shape>,
    /// Épaisseur d'une forme (champ 9.15).
    pub shape_width: Option<f32>,
}

impl Stroke {
    /// Ligne médiane aplatie : `steps` points par courbe, largeur interpolée.
    pub fn polyline(&self, steps: usize) -> Vec<StrokePoint> {
        let steps = steps.max(1);
        let mut out = Vec::new();
        for part in &self.parts {
            out.push(part.start);
            let mut prev = part.start;
            for c in &part.curves {
                for i in 1..=steps {
                    let t = i as f32 / steps as f32;
                    let (a, b, d) = ((1.0 - t) * (1.0 - t), 2.0 * (1.0 - t) * t, t * t);
                    let mix = |p: f32, q: f32, r: f32| a * p + b * q + d * r;
                    out.push(StrokePoint {
                        x: mix(prev.x, c.control.x, c.end.x),
                        y: mix(prev.y, c.control.y, c.end.y),
                        width: mix(prev.width, c.control.width, c.end.width),
                        angle: if t < 1.0 { c.control.angle } else { c.end.angle },
                    });
                }
                prev = c.end;
            }
        }
        out
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBox {
    pub id: String,
    pub stamp: Stamp,
    pub z: ZOrder,
    /// Cadre de la zone (champ 2).
    pub frame: Rect,
    /// Cadre du texte, en retrait du cadre (champ 3).
    pub text_frame: Rect,
    /// Transformation affine `[a, b, c, d, tx, ty]` (champ 4).
    pub transform: [f32; 6],
    /// Texte en RTF de Cocoa, tel quel.
    pub rtf: String,
    /// Texte brut tiré du RTF (mise en forme perdue).
    pub text: String,
    /// Couleur du champ 9 (supposé : fond).
    pub fill: Option<Rgba>,
    /// Couleur du champ 7 (sens non établi).
    pub color7: Option<Rgba>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageImage {
    pub id: String,
    pub stamp: Stamp,
    pub z: ZOrder,
    /// Identifiant de la pièce jointe (`attachments/<id>`).
    pub attachment: String,
    /// Cadre de l'image avant rotation, origine en haut à gauche (champ 2).
    pub frame: Rect,
    /// Centre de l'image (champ 3.1 : `frame` + la moitié de sa taille) et rotation autour de ce
    /// centre, en radians (champ 3.3).
    pub center: Point,
    pub rotation: f32,
    /// Champ 6 (2 pour la plupart des images ; sens non établi).
    pub kind_code: u64,
}

/// Élément vivant d'un type ou d'une forme que ce lecteur ne sait pas lire.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnknownElement {
    pub id: String,
    /// Numéro du champ du corps (7 tracé, 8 zone de texte, 1 image, autre : type inconnu).
    pub kind: u32,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementError {
    pub id: String,
    pub code: &'static str,
    pub message: String,
}

/// Contenu d'une page, dans l'ordre d'empilement (du dessous vers le dessus).
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PageContent {
    pub strokes: Vec<Stroke>,
    pub texts: Vec<TextBox>,
    pub images: Vec<PageImage>,
    /// Éléments supprimés dans GoodNotes (pierres tombales) : non rendus.
    pub deleted: usize,
    /// Anciennes versions d'un élément écrit plusieurs fois, remplacées par la plus récente.
    pub superseded: usize,
    pub unknown: Vec<UnknownElement>,
    pub errors: Vec<ElementError>,
}

impl PageContent {
    /// Vrai si tout élément vivant de la page a été compris.
    pub fn is_complete(&self) -> bool {
        self.unknown.is_empty() && self.errors.is_empty()
    }
}

/// Fond d'une page : une page d'un PDF joint.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Background {
    pub attachment: String,
    /// Numéro de la page du PDF, à partir de 1.
    pub pdf_page: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    /// Identifiant de la page dans le carnet.
    pub id: String,
    /// Entrée de l'archive qui porte ses éléments (`notes/<id + 1>`, voir le format).
    pub content_entry: String,
    /// Clé de tri des pages (comparée octet par octet).
    pub sort_key: String,
    /// Taille de la page, en unités de page (1/132 de pouce : 11/6 du point PDF).
    pub width: f32,
    pub height: f32,
    pub background: Option<Background>,
    /// Modèle de papier, tel quel (`<uuid>_a4_1_2 - White`, ou un identifiant seul).
    pub paper: Option<String>,
    pub created_ms: Option<f64>,
    /// Le papier nomme un fond que l'archive n'a pas (aussi dit dans `Notebook::anomalies`).
    pub background_missing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AttachmentKind {
    Pdf,
    Png,
    Jpeg,
    /// JPEG 2000 : à convertir à l'import (#561).
    Jpeg2000,
    Other,
}

impl AttachmentKind {
    pub fn sniff(head: &[u8]) -> Self {
        if head.starts_with(b"%PDF-") {
            AttachmentKind::Pdf
        } else if head.starts_with(b"\x89PNG\r\n\x1a\n") {
            AttachmentKind::Png
        } else if head.starts_with(b"\xff\xd8\xff") {
            AttachmentKind::Jpeg
        } else if head.starts_with(b"\0\0\0\x0cjP  \r\n\x87\n") || head.starts_with(b"\xff\x4f\xff\x51") {
            AttachmentKind::Jpeg2000
        } else {
            AttachmentKind::Other
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub entry: String,
    pub size: u64,
    pub kind: AttachmentKind,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notebook {
    pub id: String,
    pub title: Option<String>,
    pub schema: u64,
    pub locale: Option<String>,
    /// Dates en millisecondes depuis 1970 (champ 10 des évènements).
    pub created_ms: Option<f64>,
    pub modified_ms: Option<f64>,
    /// Pages dans l'ordre du carnet.
    pub pages: Vec<Page>,
    pub attachments: Vec<Attachment>,
    /// Évènements d'un type inconnu de ce lecteur, par type : rien n'en est repris.
    pub unknown_events: std::collections::BTreeMap<u32, usize>,
    /// Incohérences sans gravité (page de l'index sans évènement, pièce jointe absente…), sans
    /// contenu du carnet.
    pub anomalies: Vec<String>,
}

/// Lecteur d'un carnet (`.goodnotes`, une archive ZIP).
pub struct NotebookReader<R: Read + Seek> {
    zip: zip::ZipArchive<R>,
    limits: Limits,
    schema: u64,
    /// Identifiants des pièces jointes de l'index présentes dans l'archive (lus une fois).
    attachment_ids: Option<std::collections::HashSet<String>>,
}

impl<R: Read + Seek> NotebookReader<R> {
    pub fn open(reader: R) -> Result<Self> {
        Self::open_with(reader, Limits::default())
    }

    /// Ouvre l'archive et vérifie la version du format (`schema.pb`).
    pub fn open_with(reader: R, limits: Limits) -> Result<Self> {
        let zip = zip::ZipArchive::new(reader).map_err(|e| Error::Zip(e.to_string()))?;
        if zip.len() > limits.max_entries {
            return Err(Error::TooLarge {
                context: "entrées de l'archive",
                size: zip.len() as u64,
                limit: limits.max_entries as u64,
            });
        }
        let mut this = NotebookReader {
            zip,
            limits,
            schema: 0,
            attachment_ids: None,
        };
        let schema = this.read_entry("schema.pb", 64)?;
        let msg = wire::Msg::parse(&schema, "schema.pb")?;
        let version = msg
            .varint(1, "schema.pb")?
            .ok_or_else(|| Error::malformed("schema.pb", "version absente"))?;
        if !(SCHEMA_MIN..=SCHEMA_MAX).contains(&version) {
            return Err(Error::UnsupportedVersion {
                found: version,
                min: SCHEMA_MIN,
                max: SCHEMA_MAX,
            });
        }
        this.schema = version;
        Ok(this)
    }

    pub fn schema(&self) -> u64 {
        self.schema
    }

    /// Structure du carnet : titre, dates, pages dans l'ordre, fonds, pièces jointes.
    pub fn notebook(&mut self) -> Result<Notebook> {
        notebook::read(self)
    }

    /// Éléments d'une page, journal résolu (dernière version de chaque élément, supprimés
    /// retirés).
    pub fn page_content(&mut self, page: &Page) -> Result<PageContent> {
        let data = self.read_entry(&page.content_entry, self.limits.max_index_size)?;
        let mut content = page::read(&data, &self.limits)?;
        // Une image dont la pièce jointe manque ne s'importe pas : elle passe dans les erreurs.
        if !content.images.is_empty() {
            let known = self.attachment_ids()?;
            let (ok, missing): (Vec<_>, Vec<_>) =
                content.images.into_iter().partition(|i| known.contains(&i.attachment));
            content.images = ok;
            for img in missing {
                content.errors.push(ElementError {
                    id: img.id,
                    code: "goodnotes.missingEntry",
                    message: Error::MissingEntry(format!("attachments/{}", img.attachment)).to_string(),
                });
            }
        }
        Ok(content)
    }

    fn attachment_ids(&mut self) -> Result<&std::collections::HashSet<String>> {
        if self.attachment_ids.is_none() {
            let index = notebook::read_index(self, "index.attachments.pb", "attachments/")?;
            let ids = index
                .into_iter()
                .filter(|(_, entry)| self.has_entry(entry))
                .map(|(id, _)| id)
                .collect();
            self.attachment_ids = Some(ids);
        }
        Ok(self.attachment_ids.as_ref().expect("lu juste au-dessus"))
    }

    /// Octets d'une pièce jointe, bornés à `limit`.
    pub fn attachment_bytes(&mut self, attachment: &Attachment, limit: u64) -> Result<Vec<u8>> {
        self.read_entry(&attachment.entry, limit)
    }

    /// Lecteur en flux d'une pièce jointe (un fond PDF peut dépasser 100 Mo).
    pub fn attachment_reader(&mut self, attachment: &Attachment) -> Result<impl Read + '_> {
        let file = self.zip.by_name(&attachment.entry).map_err(|e| match e {
            zip::result::ZipError::FileNotFound => Error::MissingEntry(attachment.entry.clone()),
            other => other.into(),
        })?;
        Ok(file)
    }

    pub(crate) fn has_entry(&self, name: &str) -> bool {
        self.zip.index_for_name(name).is_some()
    }

    pub(crate) fn entry_size(&mut self, name: &str) -> Result<u64> {
        let file = self.zip.by_name(name).map_err(|e| match e {
            zip::result::ZipError::FileNotFound => Error::MissingEntry(name.to_owned()),
            other => other.into(),
        })?;
        Ok(file.size())
    }

    pub(crate) fn entry_head(&mut self, name: &str, n: usize) -> Result<Vec<u8>> {
        let file = self.zip.by_name(name).map_err(|e| match e {
            zip::result::ZipError::FileNotFound => Error::MissingEntry(name.to_owned()),
            other => other.into(),
        })?;
        let mut head = Vec::with_capacity(n);
        file.take(n as u64).read_to_end(&mut head)?;
        Ok(head)
    }

    /// Entrée entière, bornée : la taille déclarée est vérifiée avant de lire, la taille réelle
    /// pendant (une taille déclarée mensongère ne fait pas lire plus que `limit`).
    pub(crate) fn read_entry(&mut self, name: &str, limit: u64) -> Result<Vec<u8>> {
        let file = self.zip.by_name(name).map_err(|e| match e {
            zip::result::ZipError::FileNotFound => Error::MissingEntry(name.to_owned()),
            other => other.into(),
        })?;
        let declared = file.size();
        if declared > limit {
            return Err(Error::TooLarge {
                context: "entrée de l'archive",
                size: declared,
                limit,
            });
        }
        // Réservation plafonnée : la taille déclarée peut mentir.
        let mut data = Vec::with_capacity(declared.min(16 << 20) as usize);
        file.take(limit.saturating_add(1)).read_to_end(&mut data)?;
        if data.len() as u64 > limit {
            return Err(Error::TooLarge {
                context: "entrée de l'archive",
                size: data.len() as u64,
                limit,
            });
        }
        if data.len() as u64 != declared {
            return Err(Error::Zip(format!("taille déclarée {declared}, lue {}", data.len())));
        }
        Ok(data)
    }

    pub(crate) fn limits(&self) -> Limits {
        self.limits
    }
}
