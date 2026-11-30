//! Image importée, prête à devenir une pièce jointe (ADR 0020 §2, lot M1.4).
//!
//! Une image importée n'entre plus dans le contenu de sa page : elle devient un fichier du
//! dossier des pièces jointes, que le nœud `image` cite par son identifiant (`attachment`).
//!
//! **Une seule règle avec l'éditeur** (`prepareImage`, `src/lib/files.ts`) : le fichier d'origine
//! est gardé jusqu'à 5 Mio, sans être recompressé ; au-delà il est réduit à 1 800 px de large, en
//! JPEG pour une photo, en PNG sinon. GIF et SVG restent tels quels ; une image que l'appareil ne
//! sait pas décoder aussi. Le cœur et le navigateur ne décodent pas les mêmes formats (le cœur :
//! PNG, JPEG, GIF, WebP), mais ils décident de la même façon : la suite de cas partagée
//! `tests/fixtures/image_rule_cases.json` est lue par les deux.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageEncoder, ImageReader};

use super::metadata::strip_image_metadata;

/// Poids au-delà duquel une image est réduite : en dessous, le fichier d'origine est gardé.
pub const IMAGE_KEEP_LIMIT: u64 = 5 * 1024 * 1024;
/// Largeur d'une image réduite, en pixels.
pub const REDUCED_WIDTH: u32 = 1800;
/// Qualité JPEG d'une image réduite (0,85 dans l'éditeur).
const JPEG_QUALITY: u8 = 85;
/// Au-delà de ce nombre de pixels, une image n'est pas décodée ici : elle est gardée telle quelle
/// (un fichier de quelques Mo peut annoncer une image qui remplirait la mémoire).
const MAX_PIXELS: u64 = 120_000_000;

/// Sort d'une image qui devient une pièce jointe.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ImageRule {
    /// Type de l'image réduite ; `None` : le fichier d'origine est gardé.
    pub reduce: Option<&'static str>,
    /// Extension que la règle impose ; `None` : celle du nom du fichier.
    pub extension: Option<&'static str>,
}

/// Extension d'un type d'image que toutes les plateformes affichent.
pub fn image_extension(mime: &str) -> Option<&'static str> {
    Some(match mime {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "image/avif" => "avif",
        "image/bmp" => "bmp",
        "image/svg+xml" => "svg",
        _ => return None,
    })
}

/// La règle elle-même, sans rien lire de l'image : son type, son poids, et si l'appareil sait la
/// décoder. Même fonction que `imageRule` de l'éditeur.
pub fn image_rule(mime: &str, size: u64, decodable: bool) -> ImageRule {
    let mime = mime.to_ascii_lowercase();
    let own = image_extension(&mime);
    let as_is = mime == "image/gif" || mime == "image/svg+xml";
    if !decodable || as_is || (own.is_some() && size <= IMAGE_KEEP_LIMIT) {
        return ImageRule {
            reduce: None,
            extension: own,
        };
    }
    // Une photo (JPEG, ou un format d'appareil photo) reste en JPEG ; le reste en PNG.
    let reduce = match mime.as_str() {
        "image/png" | "image/webp" | "image/bmp" | "image/avif" => "image/png",
        _ => "image/jpeg",
    };
    ImageRule {
        reduce: Some(reduce),
        extension: image_extension(reduce),
    }
}

/// Image prête à être enregistrée en pièce jointe.
#[derive(Debug, Clone, PartialEq)]
pub struct PreparedImage<'a> {
    /// Le fichier d'origine, ou l'image réduite.
    pub data: Cow<'a, [u8]>,
    /// Type du fichier enregistré.
    pub mime: String,
    /// Extension du fichier enregistré ; `None` : celle du nom d'origine.
    pub extension: Option<&'static str>,
    /// Proportions (hauteur / largeur) telles que l'image s'affiche, orientation de l'appareil
    /// photo comprise ; `None` si l'image ne se décode pas ici.
    pub ratio: Option<f64>,
    /// L'image a été réduite (réencodée) : ce sont ces octets qu'il faut écrire, pas le fichier
    /// d'origine.
    pub reduced: bool,
    /// Le fichier est gardé tel quel **avec ses métadonnées** : on ne sait pas les retirer sans
    /// risque ([`strip_image_metadata`]). À signaler au rapport de l'import.
    pub metadata_kept: bool,
}

impl PreparedImage<'_> {
    /// Nom sous lequel enregistrer le fichier : celui d'origine, avec l'extension de la règle.
    pub fn file_name(&self, original: &str) -> String {
        let Some(extension) = self.extension else {
            return original.to_owned();
        };
        let stem = original.rsplit_once('.').map_or(original, |(stem, _)| stem);
        let stem = if stem.is_empty() { "image" } else { stem };
        format!("{stem}.{extension}")
    }
}

/// Dimensions et orientation d'une image que le cœur sait décoder, sans la décoder.
fn probe(data: &[u8]) -> Option<(u32, u32, Orientation)> {
    let reader = ImageReader::new(Cursor::new(data)).with_guessed_format().ok()?;
    let mut decoder = reader.into_decoder().ok()?;
    let (width, height) = decoder.dimensions();
    if width == 0 || height == 0 {
        return None;
    }
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    Some((width, height, orientation))
}

/// Type d'image reconnu dans le fichier lui-même, parmi ceux que toutes les plateformes affichent.
/// Le type annoncé par la source n'est pas toujours le bon : `image/jpg` ou `image/x-png` dans un
/// export Evernote, une image OneNote sans extension.
pub fn recognized_mime(data: &[u8]) -> Option<&'static str> {
    Some(match image::guess_format(data).ok()? {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        image::ImageFormat::Gif => "image/gif",
        image::ImageFormat::WebP => "image/webp",
        image::ImageFormat::Bmp => "image/bmp",
        image::ImageFormat::Avif => "image/avif",
        _ => return None,
    })
}

/// Poids au-delà duquel une image n'est plus lue en mémoire : elle reste un fichier joint,
/// recopié en flux.
pub const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;

/// Type sous lequel ce fichier devient un nœud image, ou `None` s'il reste un fichier joint :
/// HEIC, TIFF et les formats que tous les appareils n'affichent pas ne sont pas des images pour
/// l'import, ni une image trop lourde pour être lue en mémoire. Le type reconnu dans le fichier
/// l'emporte sur le type annoncé.
pub fn import_image_mime(data: &[u8], announced: &str) -> Option<String> {
    if data.len() as u64 > MAX_IMAGE_BYTES {
        return None;
    }
    let announced = announced.to_ascii_lowercase();
    recognized_mime(data)
        .map(str::to_owned)
        .or_else(|| image_extension(&announced).map(|_| announced))
}

/// Mémoire **estimée** au-delà de laquelle une image n'est pas réduite : elle est gardée telle
/// quelle, mieux vaut un fichier lourd qu'une application qui tombe. Ce n'est pas un plafond
/// mesuré : l'estimation ([`reduce_cost`]) est prudente, elle peut refuser un peu trop, pas trop peu.
const MAX_REDUCE_BYTES: u64 = 768 * 1024 * 1024;

/// Taille de l'image réduite, dans le sens où elle est stockée : c'est la largeur **affichée**
/// (après l'orientation) qui est ramenée à [`REDUCED_WIDTH`]. `None` : rien à réduire.
fn reduced_size(width: u32, height: u32, turned: bool) -> Option<(u32, u32)> {
    let shown = if turned { height } else { width };
    if shown <= REDUCED_WIDTH {
        return None;
    }
    let scale = |side: u32| ((u64::from(side) * u64::from(REDUCED_WIDTH)) / u64::from(shown)).max(1) as u32;
    Some(if turned {
        (scale(width), REDUCED_WIDTH)
    } else {
        (REDUCED_WIDTH, scale(height))
    })
}

/// Mémoire que demande la réduction, en octets, estimée par excès.
///
/// - **Trois fois l'image décodée** (`decoded`) : l'image elle-même, la mémoire de travail du
///   décodeur (les coefficients d'un JPEG progressif en pèsent autant) et une copie entière de
///   plus (`to_rgb8`, rotation, passage de 16 à 8 bits). Mesuré : 1 207 Mio de pic pour un JPEG
///   progressif de 12 000 × 9 000 px, que deux fois l'image sous-estimait de moitié.
/// - L'image intermédiaire du redimensionnement : largeur d'origine × nouvelle hauteur, quatre
///   flottants par pixel. Une capture « pleine page » très haute coûte ainsi bien plus que son poids.
/// - Le résultat.
fn reduce_cost(decoded: u64, width: u32, height: u32, turned: bool) -> u64 {
    let working = decoded.saturating_mul(3);
    let Some((new_width, new_height)) = reduced_size(width, height, turned) else {
        return working;
    };
    let intermediate = u64::from(width) * u64::from(new_height) * 16;
    let result = u64::from(new_width) * u64::from(new_height) * 8;
    working.saturating_add(intermediate).saturating_add(result)
}

/// L'orientation échange-t-elle largeur et hauteur ?
fn turns(orientation: Orientation) -> bool {
    matches!(
        orientation,
        Orientation::Rotate90 | Orientation::Rotate270 | Orientation::Rotate90FlipH | Orientation::Rotate270FlipH
    )
}

/// Le profil de couleur décrit-il un espace RVB ? (Octets 16 à 20 de son en-tête.)
fn rgb_profile(profile: &[u8]) -> bool {
    profile.get(16..20) == Some(b"RGB ")
}

/// WebP animé : gardé tel quel comme un GIF, quel que soit son poids. Le réduire n'en garderait
/// que la première image.
fn animated_webp(data: &[u8]) -> bool {
    data.len() > 20 && &data[..4] == b"RIFF" && &data[8..16] == b"WEBPVP8X" && data[20] & 0x02 != 0
}

/// Image réduite à [`REDUCED_WIDTH`] de large, redressée, dans le type demandé, avec son profil de
/// couleur. `None` si elle ne se décode pas en entier (fichier tronqué) ou si la réduire demanderait
/// trop de mémoire ([`MAX_REDUCE_BYTES`]) : elle est alors gardée telle quelle.
fn reduced(data: &[u8], kind: &str) -> Option<Vec<u8>> {
    let reader = ImageReader::new(Cursor::new(data)).with_guessed_format().ok()?;
    let mut decoder = reader.into_decoder().ok()?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let (width, height) = decoder.dimensions();
    // `from_decoder` ne passe pas par la réserve de mémoire de `ImageReader::decode` : le compte
    // est fait ici, image intermédiaire du redimensionnement comprise.
    if reduce_cost(decoder.total_bytes(), width, height, turns(orientation)) > MAX_REDUCE_BYTES {
        return None;
    }
    // Profil de couleur de l'image (Display P3 d'une photo de téléphone…) : sans lui l'image
    // réduite ressort terne. Seul un profil RVB vaut pour l'image décodée : celui d'un JPEG CMJN
    // ne la décrit plus (le décodeur ne dit pas que la source était en CMJN, le profil si).
    let profile = decoder.icc_profile().ok().flatten().filter(|icc| rgb_profile(icc));
    let mut image = DynamicImage::from_decoder(decoder).ok()?;
    // Réduite d'abord, redressée ensuite : retourner la grande image en demanderait une copie.
    if let Some((new_width, new_height)) = reduced_size(width, height, turns(orientation)) {
        image = image.resize_exact(new_width, new_height, image::imageops::FilterType::Lanczos3);
    }
    // Réencodée, l'image perd ses métadonnées : l'orientation de l'appareil photo est appliquée,
    // sans quoi une photo prise en hauteur s'afficherait couchée.
    image.apply_orientation(orientation);
    // Le profil décrit des couleurs : il ne suit pas une image en niveaux de gris.
    let profile = profile.filter(|_| image.color().has_color());
    let mut out = Cursor::new(Vec::new());
    if kind == "image/png" {
        let mut encoder = image::codecs::png::PngEncoder::new(&mut out);
        if let Some(profile) = profile {
            let _ = encoder.set_icc_profile(profile);
        }
        image.write_with_encoder(encoder).ok()?;
    } else {
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
        if let Some(profile) = profile {
            let _ = encoder.set_icc_profile(profile);
        }
        image.to_rgb8().write_with_encoder(encoder).ok()?;
    }
    Some(out.into_inner())
}

/// Prépare une image importée : gardée telle quelle ou réduite, selon [`image_rule`]. Ne perd
/// jamais l'image : ce qui ne se décode pas, ou ne se réduit pas, est rendu tel quel.
///
/// Le fichier gardé n'a plus ses métadonnées (position GPS, appareil, auteur, dates : ADR 0020 §2),
/// retirées sans recompresser l'image ; une image réduite, réencodée, n'en porte aucune.
pub fn prepare_image<'a>(data: &'a [u8], mime: &str) -> PreparedImage<'a> {
    // Le type reconnu dans le fichier l'emporte sur le type annoncé : c'est lui que le décodage
    // suit, et lui qui donne son extension au fichier enregistré.
    let mime = recognized_mime(data).map_or_else(|| mime.to_ascii_lowercase(), str::to_owned);
    let probed = probe(data).filter(|(width, height, _)| u64::from(*width) * u64::from(*height) <= MAX_PIXELS);
    let ratio = probed.map(|(width, height, orientation)| {
        let (width, height) = if turns(orientation) {
            (height, width)
        } else {
            (width, height)
        };
        f64::from(height) / f64::from(width)
    });
    let rule = image_rule(&mime, data.len() as u64, probed.is_some());
    if let Some(kind) = rule.reduce.filter(|_| !animated_webp(data)) {
        if let Some(small) = reduced(data, kind) {
            return PreparedImage {
                data: Cow::Owned(small),
                mime: kind.to_owned(),
                extension: rule.extension,
                ratio,
                reduced: true,
                metadata_kept: false,
            };
        }
    }
    let cleaned = strip_image_metadata(data);
    PreparedImage {
        metadata_kept: cleaned.is_none(),
        reduced: false,
        data: cleaned.unwrap_or(Cow::Borrowed(data)),
        // Une image que la règle voulait réduire sans y parvenir garde son type et son nom.
        extension: if rule.reduce.is_some() {
            image_extension(&mime)
        } else {
            rule.extension
        },
        mime,
        ratio,
    }
}

/// Octets à écrire pour une image gardée telle quelle : sans ses métadonnées quand on sait les
/// retirer, sinon le fichier d'origine. C'est le seul endroit, avec [`prepare_image`], par où une
/// image importée arrive dans le dossier des pièces jointes.
pub fn clean_image(data: &[u8]) -> Cow<'_, [u8]> {
    strip_image_metadata(data).unwrap_or(Cow::Borrowed(data))
}

/// Identifiant de la pièce jointe d'une image importée, tiré de son contenu (et de l'extension
/// sous laquelle elle est enregistrée). Deux images identiques n'en font donc qu'une, dans un même
/// import comme d'un import au suivant : réimporter une source ne laisse pas de fichier en double,
/// et la page réimportée cite les mêmes identifiants (elle est reconnue inchangée).
pub fn image_attachment_id(original: &[u8], file_name: &str) -> String {
    let key = format!("image:{}", blake3::hash(original).to_hex());
    super::stable_attachment_id(&key, file_name)
}

/// Image d'un import devenue pièce jointe : ce que son nœud `image` cite.
#[derive(Debug, Clone, PartialEq)]
pub struct AttachedImage {
    pub id: String,
    pub ratio: Option<f64>,
    /// Les octets à écrire sont gardés par [`ImportedImages`] (image réduite, ou sans fichier à
    /// recopier). Sinon c'est le fichier d'origine, que l'appelant recopie de sa source.
    pub held: bool,
    /// Le fichier est gardé avec ses métadonnées, faute de savoir les retirer sans risque : à
    /// signaler au rapport de l'import (`IssueCode::MetadataKept`).
    pub metadata_kept: bool,
}

/// Images d'un import en cours dont les octets attendent en mémoire d'être écrits : les images
/// réduites, et celles qui n'ont pas de fichier à recopier (image d'un document Word, image
/// téléchargée). Les autres se recopient de la source, sans passer par ici.
#[derive(Debug, Default)]
pub struct ImportedImages {
    held: BTreeMap<String, Vec<u8>>,
    /// Images déjà préparées, par leur chemin dans la source : citée dix fois, lue une fois.
    seen: BTreeMap<String, (String, Option<f64>)>,
    /// Images à recopier de la source à l'écriture : chemin → identifiant. Seulement celles qui
    /// sont gardées telles quelles ; une image réduite s'écrit depuis `held`, jamais depuis son
    /// fichier d'origine.
    copy: BTreeMap<String, String>,
    /// Images gardées avec leurs métadonnées, faute de savoir les retirer : identifiant → nom.
    unclean: BTreeMap<String, String>,
}

/// Type et octets d'une adresse `data:` en base64, si elle se décode. Les paramètres du type
/// (`;charset=…`) sont laissés de côté.
pub fn data_url(src: &str) -> Option<(String, Vec<u8>)> {
    use base64::Engine;
    let (head, body) = src.strip_prefix("data:")?.split_once(";base64,")?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(body.trim()).ok()?;
    Some((head.split(';').next().unwrap_or_default().trim().to_owned(), bytes))
}

impl ImportedImages {
    /// Prépare une image et rend ce que son nœud citera. `keep` : garder aussi les octets d'une
    /// image qui n'est pas réduite, parce que rien d'autre ne pourra les recopier.
    pub fn attach(&mut self, data: &[u8], mime: &str, name: &str, keep: bool) -> AttachedImage {
        let prepared = prepare_image(data, mime);
        let id = image_attachment_id(data, &prepared.file_name(name));
        // Une image gardée telle quelle et recopiable de sa source n'est pas tenue en mémoire :
        // elle est nettoyée de nouveau au moment d'être recopiée ([`clean_image`]).
        let held = prepared.reduced || keep;
        if prepared.metadata_kept {
            self.unclean.entry(id.clone()).or_insert_with(|| name.to_owned());
        }
        if held && !self.held.contains_key(&id) {
            self.held.insert(id.clone(), prepared.data.into_owned());
        }
        AttachedImage {
            id,
            ratio: prepared.ratio,
            held,
            metadata_kept: prepared.metadata_kept,
        }
    }

    /// Image écrite dans la source même (`data:image/…;base64,…`) : préparée comme les autres,
    /// gardée ici jusqu'à l'écriture. `None` : pas une image incorporée lisible.
    pub fn attach_embedded(&mut self, src: &str) -> Option<AttachedImage> {
        let (mime, data) = data_url(src).filter(|(mime, _)| mime.starts_with("image/"))?;
        Some(self.attach(&data, &mime, "image", true))
    }

    /// Image d'un fichier de la source déjà préparée : son identifiant et ses proportions.
    pub fn known(&self, path: &str) -> Option<(String, Option<f64>)> {
        self.seen.get(path).cloned()
    }

    /// Retient l'image préparée pour ce chemin de la source.
    pub fn remember(&mut self, path: &str, image: &AttachedImage) {
        self.seen.insert(path.to_owned(), (image.id.clone(), image.ratio));
        if !image.held {
            self.copy.insert(path.to_owned(), image.id.clone());
        }
    }

    /// Nom de l'image si elle est gardée avec ses métadonnées (à signaler au rapport).
    pub fn metadata_kept(&self, id: &str) -> Option<&str> {
        self.unclean.get(id).map(String::as_str)
    }

    /// Images à recopier de la source au moment de l'écriture (chemin, identifiant) : celles qui
    /// sont gardées telles quelles et dont les octets ne sont pas tenus ici.
    pub fn copies(&self) -> impl Iterator<Item = (String, String)> + '_ {
        self.copy.iter().map(|(path, id)| (path.clone(), id.clone()))
    }

    /// Les octets de cette pièce jointe sont-ils gardés ici ?
    pub fn holds(&self, id: &str) -> bool {
        self.held.contains_key(id)
    }

    /// Ne garde que les images citées par ce qui sera écrit.
    pub fn retain(&mut self, used: impl Fn(&str) -> bool) {
        self.held.retain(|id, _| used(id));
        // Une image préparée qu'aucune page ne cite (le convertisseur l'a aplatie) n'est pas
        // écrite : son fichier resterait orphelin, et sous l'identifiant d'une image réduite ce
        // serait l'original.
        self.copy.retain(|_, id| used(id));
    }

    /// Écrit les images gardées dont l'identifiant est voulu, sans rien écraser. `created` reçoit
    /// chaque fichier créé, au fur et à mesure : si une écriture échoue en route, ceux d'avant
    /// sont connus et peuvent être retirés.
    pub fn write(&self, dir: &Path, wanted: impl Fn(&str) -> bool, created: &mut Vec<PathBuf>) -> std::io::Result<()> {
        for (id, data) in &self.held {
            if wanted(id) && super::copy_attachment(dir, id, &mut Cursor::new(data))? {
                created.push(dir.join(id));
            }
        }
        Ok(())
    }
}

/// Enregistre tout de suite une image dans le dossier des pièces jointes (import par l'API : le
/// fichier vient d'être téléchargé, il n'y a pas de source d'où le recopier plus tard). Préparée
/// selon la règle commune, sous l'identifiant de son contenu, sans rien écraser. Rend ce que le
/// nœud citera, et le fichier s'il vient d'être créé (à retirer si l'import échoue).
pub fn store_image(
    dir: &Path,
    data: &[u8],
    mime: &str,
    name: &str,
) -> std::io::Result<(AttachedImage, Option<PathBuf>)> {
    let prepared = prepare_image(data, mime);
    let id = image_attachment_id(data, &prepared.file_name(name));
    let created = super::copy_attachment(dir, &id, &mut Cursor::new(&prepared.data))?;
    let image = AttachedImage {
        id: id.clone(),
        ratio: prepared.ratio,
        held: false,
        metadata_kept: prepared.metadata_kept,
    };
    Ok((image, created.then(|| dir.join(id))))
}

/// Images distantes d'un import par l'API, que le connecteur a téléchargées dans ses limites et
/// ses permissions (ADR 0020 §2) avant la conversion.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct RemoteImages {
    /// Adresse de l'image → pièce jointe enregistrée (identifiant, proportions).
    pub stored: std::collections::HashMap<String, (String, Option<f64>)>,
    /// Adresses qu'il avait le droit de lire et n'a pas pu enregistrer : elles restent des
    /// adresses, nommées au rapport.
    pub failed: std::collections::HashSet<String>,
    /// Adresses des images enregistrées avec leurs métadonnées, faute de savoir les retirer.
    pub unclean: std::collections::HashSet<String>,
}

/// Pièces jointes citées par les nœuds `image` d'un contenu (ADR 0020), dans l'ordre du document ;
/// dans une base, celles du contenu de chaque ligne (ADR 0021), ligne après ligne.
pub fn cited_images(content: &serde_json::Value) -> Vec<String> {
    let mut ids = Vec::new();
    let mut stack = vec![content];
    while let Some(node) = stack.pop() {
        if node["type"] == "image" {
            if let Some(id) = node["attrs"]["attachment"].as_str().filter(|id| !id.is_empty()) {
                ids.push(id.to_owned());
            }
        }
        stack.extend(
            node["rows"]
                .as_array()
                .into_iter()
                .flatten()
                .rev()
                .map(|row| &row["content"]),
        );
        stack.extend(node["content"].as_array().into_iter().flatten().rev());
    }
    ids
}

/// Vérifications communes aux tests des importeurs : une image importée est une pièce jointe
/// citée par son nœud, et la page qui la cite a pris le schéma 2 (ADR 0020 §7).
#[cfg(test)]
pub(crate) mod check {
    use serde_json::Value;

    use crate::SqliteStore;

    /// Vraies images portant une position GPS, un appareil, un auteur, des dates (suite partagée
    /// avec l'interface, `tests/fixtures/image_metadata/`), et ce qu'il doit en rester.
    pub(crate) const GPS_JPEG: &[u8] = include_bytes!("../../tests/fixtures/image_metadata/photo-gps.jpg");
    pub(crate) const CLEAN_JPEG: &[u8] = include_bytes!("../../tests/fixtures/image_metadata/attendu/photo-gps.jpg");
    pub(crate) const GPS_PNG: &[u8] = include_bytes!("../../tests/fixtures/image_metadata/capture-gps.png");
    pub(crate) const CLEAN_PNG: &[u8] = include_bytes!("../../tests/fixtures/image_metadata/attendu/capture-gps.png");
    /// JPEG coupé au milieu de ses métadonnées : sa structure ne se lit plus.
    pub(crate) const BROKEN_JPEG: &[u8] = include_bytes!("../../tests/fixtures/image_metadata/tronquee.jpg");

    /// La pièce jointe `id` est l'image d'essai nettoyée : mêmes octets que la sortie attendue,
    /// plus aucune trace de l'appareil ni de l'auteur.
    pub(crate) fn cleaned(dir: &std::path::Path, id: &str, expected: &[u8]) {
        let written = std::fs::read(dir.join(id)).unwrap();
        assert!(written == expected, "{id} : octets différents de la sortie attendue");
        let text = String::from_utf8_lossy(&written);
        assert!(!text.contains("Fairphone") && !text.contains("Camille"), "{id}");
    }

    /// Identifiant de la pièce jointe citée par ce nœud image, qui ne porte aucune adresse.
    pub(crate) fn attached(node: &Value) -> &str {
        assert_eq!(node["type"], "image", "{node}");
        assert!(node["attrs"].get("src").is_none_or(Value::is_null), "{node}");
        let id = node["attrs"]["attachment"].as_str().unwrap_or_default();
        assert!(crate::is_attachment_id(id), "{node}");
        id
    }

    /// La page a pris le schéma 2, posé par le cœur à l'écriture, et son journal part au format 2 :
    /// une version d'Inkoi d'avant ne la réécrit pas, ni ne reçoit le nœud image.
    pub(crate) fn schema_2(store: &SqliteStore, id: &str) {
        let page = store.get_page(id).unwrap();
        assert_eq!(page.schema, crate::ATTACHMENT_IMAGE_SCHEMA, "{}", page.title);
        store.doc_state(id).unwrap();
        let push = store
            .doc_pushes()
            .unwrap()
            .into_iter()
            .find(|push| push.page_id == id)
            .expect("différence à publier");
        assert_eq!(
            push.format,
            crate::ydoc::ATTACHMENT_IMAGE_UPDATE_FORMAT,
            "{}",
            page.title
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn la_regle_suit_la_suite_de_cas_partagee_avec_l_editeur() {
        let raw = include_str!("../../tests/fixtures/image_rule_cases.json");
        let shared: Value = serde_json::from_str(raw).unwrap();
        assert_eq!(shared["keepLimit"].as_u64(), Some(IMAGE_KEEP_LIMIT));
        assert_eq!(shared["reducedWidth"].as_u64(), Some(u64::from(REDUCED_WIDTH)));
        let cases = shared["cases"].as_array().unwrap();
        assert!(cases.len() >= 20);
        for case in cases {
            let rule = image_rule(
                case["type"].as_str().unwrap(),
                case["size"].as_u64().unwrap(),
                case["decodable"].as_bool().unwrap(),
            );
            assert_eq!(
                (rule.reduce, rule.extension),
                (case["reduce"].as_str(), case["extension"].as_str()),
                "{}",
                case["name"]
            );
        }
    }

    /// Image de bruit : elle ne se compresse pas, son fichier pèse ce que pèsent ses pixels.
    fn noise(width: u32, height: u32) -> image::RgbImage {
        let mut seed = 0x2545_f491_4f6c_dd1d_u64;
        image::RgbImage::from_fn(width, height, |_, _| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            image::Rgb([seed as u8, (seed >> 8) as u8, (seed >> 16) as u8])
        })
    }

    fn encoded(image: &image::RgbImage, format: image::ImageFormat) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        if format == image::ImageFormat::Jpeg {
            let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 100);
            image.write_with_encoder(encoder).unwrap();
        } else {
            image.write_to(&mut out, format).unwrap();
        }
        out.into_inner()
    }

    /// Images lourdes des tests, fabriquées une fois : PNG de 2 400 × 1 200 et JPEG de 3 000 × 2 000,
    /// tous deux au-delà de 5 Mio.
    fn big_png() -> &'static [u8] {
        static PNG: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
        PNG.get_or_init(|| encoded(&noise(2400, 1200), image::ImageFormat::Png))
    }

    fn big_jpeg() -> &'static [u8] {
        static JPEG: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
        JPEG.get_or_init(|| encoded(&noise(3000, 2000), image::ImageFormat::Jpeg))
    }

    fn size_of(data: &[u8]) -> (u32, u32) {
        let image = image::load_from_memory(data).unwrap();
        (image.width(), image.height())
    }

    #[test]
    fn une_image_legere_est_gardee_telle_quelle_avec_ses_proportions() {
        let png = encoded(&noise(400, 100), image::ImageFormat::Png);
        let prepared = prepare_image(&png, "image/png");
        // Ni réduite, ni retouchée : elle ne portait aucune métadonnée.
        assert!(!prepared.reduced && !prepared.metadata_kept);
        assert_eq!(&prepared.data[..], &png[..]);
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension, prepared.ratio),
            ("image/png", Some("png"), Some(0.25))
        );
        // L'extension vient du type, pas du nom : une image collée ou exportée s'appelle n'importe comment.
        assert_eq!(prepared.file_name("Image (2).PNG"), "Image (2).png");
        assert_eq!(prepared.file_name("capture"), "capture.png");
        assert_eq!(prepared.file_name(""), "image.png");
    }

    #[test]
    fn au_dela_de_5_mio_elle_est_reduite_a_1800_px_dans_son_type() {
        // PNG de bruit de 2 400 × 1 200 : plus de 8 Mo.
        let png = big_png();
        assert!(png.len() as u64 > IMAGE_KEEP_LIMIT, "{}", png.len());
        let prepared = prepare_image(png, "image/png");
        assert_eq!((prepared.mime.as_str(), prepared.extension), ("image/png", Some("png")));
        assert_eq!(size_of(&prepared.data), (1800, 900));
        assert_eq!(prepared.ratio, Some(0.5));

        // JPEG de bruit, qualité maximale : réduit en JPEG.
        let jpeg = big_jpeg();
        assert!(jpeg.len() as u64 > IMAGE_KEEP_LIMIT, "{}", jpeg.len());
        let prepared = prepare_image(jpeg, "image/jpeg");
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension),
            ("image/jpeg", Some("jpg"))
        );
        assert_eq!(size_of(&prepared.data), (1800, 1200));
        assert!(prepared.data.len() < jpeg.len());
        assert_eq!(prepared.file_name("IMG_0042.JPEG"), "IMG_0042.jpg");
    }

    #[test]
    fn ce_qui_ne_se_decode_pas_est_garde_tel_quel() {
        // HEIC, TIFF : le cœur ne les décode pas. Rien n'est perdu, ni converti.
        let heic = vec![0u8; 6 * 1024 * 1024];
        let prepared = prepare_image(&heic, "image/heic");
        // Gardée telle quelle, métadonnées comprises : on ne sait pas les retirer sans risque.
        assert!(!prepared.reduced && prepared.metadata_kept);
        assert_eq!(&prepared.data[..], &heic[..]);
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension, prepared.ratio),
            ("image/heic", None, None)
        );
        assert_eq!(prepared.file_name("IMG_0001.HEIC"), "IMG_0001.HEIC");
        // SVG et GIF, même lourds.
        let svg = b"<svg xmlns='http://www.w3.org/2000/svg' width='10' height='5'/>".to_vec();
        let prepared = prepare_image(&svg, "image/svg+xml");
        assert_eq!((prepared.extension, prepared.ratio), (Some("svg"), None));
        // Un dessin sans métadonnées n'a rien à retirer.
        assert!(!prepared.metadata_kept);
        // PNG lourd abîmé en son milieu : son en-tête se lit, mais il ne se décode pas en entier.
        let mut png = big_png().to_vec();
        let middle = png.len() / 2;
        png[middle..middle + 64].fill(0);
        assert!(png.len() as u64 > IMAGE_KEEP_LIMIT);
        let prepared = prepare_image(&png, "image/png");
        // Gardée telle quelle : ses blocs se lisent encore (seules ses données sont abîmées), et
        // elle ne portait aucune métadonnée.
        assert!(!prepared.reduced && !prepared.metadata_kept);
        assert_eq!(&prepared.data[..], &png[..]);
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension, prepared.ratio),
            ("image/png", Some("png"), Some(0.5))
        );
    }

    #[test]
    fn deux_images_identiques_n_en_font_qu_une_et_l_identifiant_est_stable() {
        let png = encoded(&noise(40, 20), image::ImageFormat::Png);
        let other = encoded(&noise(41, 20), image::ImageFormat::Png);
        let mut images = ImportedImages::default();
        let first = images.attach(&png, "image/png", "Capture.PNG", false);
        let again = images.attach(&png, "image/png", "copie de capture.png", false);
        let third = images.attach(&other, "image/png", "Capture.PNG", false);
        assert_eq!(first.id, again.id);
        assert_ne!(first.id, third.id);
        assert!(
            first.id.ends_with(".png") && crate::is_attachment_id(&first.id),
            "{}",
            first.id
        );
        assert_eq!(first.ratio, Some(0.5));
        // Gardée telle quelle : c'est la source qui recopiera le fichier.
        assert!(!first.held && !images.holds(&first.id));
        // Un autre import, plus tard : le même identifiant.
        assert_eq!(
            ImportedImages::default().attach(&png, "image/png", "x.png", false).id,
            first.id
        );

        // Image sans fichier à recopier (document Word) : ses octets sont gardés, puis écrits une fois.
        let kept = images.attach(&png, "image/png", "image", true);
        assert_eq!(kept.id, first.id);
        assert!(kept.held && images.holds(&kept.id));
        let dir = tempfile::tempdir().unwrap();
        let mut written = Vec::new();
        images.write(dir.path(), |_| true, &mut written).unwrap();
        assert_eq!(written, [dir.path().join(&kept.id)]);
        assert_eq!(std::fs::read(&written[0]).unwrap(), png);
        // Déjà là : rien n'est réécrit.
        images.write(dir.path(), |_| true, &mut written).unwrap();
        assert_eq!(written.len(), 1);
        // Écriture qui échoue en route : les fichiers créés avant restent connus de l'appelant.
        let other = encoded(&noise(30, 20), image::ImageFormat::Png);
        images.attach(&other, "image/png", "autre.png", true);
        let broken = tempfile::tempdir().unwrap();
        let mut created = Vec::new();
        let first = images.held.keys().next().unwrap().clone();
        let last = images.held.keys().last().unwrap().clone();
        // Un dossier à la place du second fichier : sa création est refusée.
        std::fs::create_dir_all(broken.path().join(format!(".{last}.partiel"))).unwrap();
        assert!(images.write(broken.path(), |_| true, &mut created).is_err());
        assert_eq!(created, [broken.path().join(first)]);
    }

    #[test]
    fn une_image_reduite_est_gardee_et_ecrite_reduite() {
        let mut images = ImportedImages::default();
        let attached = images.attach(big_png(), "image/png", "Grande capture.png", false);
        assert!(attached.held);
        let dir = tempfile::tempdir().unwrap();
        images
            .write(dir.path(), |id| id == attached.id, &mut Vec::new())
            .unwrap();
        assert_eq!(
            size_of(&std::fs::read(dir.path().join(&attached.id)).unwrap()),
            (1800, 900)
        );
        // Rien d'autre n'est écrit que ce qui est voulu.
        let other = tempfile::tempdir().unwrap();
        let mut created = Vec::new();
        images.write(other.path(), |_| false, &mut created).unwrap();
        assert!(created.is_empty());
    }

    #[test]
    fn les_images_citees_se_lisent_dans_le_contenu() {
        let content = serde_json::json!({ "type": "doc", "content": [
            { "type": "image", "attrs": { "attachment": "a.png" } },
            { "type": "columns", "content": [{ "type": "column", "content": [
                { "type": "image", "attrs": { "attachment": "b.jpg", "src": null } },
                { "type": "image", "attrs": { "src": "https://exemple.org/c.png" } },
                { "type": "image", "attrs": { "attachment": "" } },
            ] }] },
            { "type": "attachment", "attrs": { "id": "d.pdf" } },
        ] });
        assert_eq!(cited_images(&content), ["a.png", "b.jpg"]);
    }

    /// JPEG auquel on ajoute un bloc EXIF qui ne porte que l'orientation.
    fn with_orientation(jpeg: &[u8], orientation: u8) -> Vec<u8> {
        let mut exif = b"Exif\0\0".to_vec();
        // En-tête TIFF (gros-boutiste), un répertoire d'une entrée : étiquette 0x0112, type SHORT.
        exif.extend_from_slice(&[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08]);
        exif.extend_from_slice(&[0x00, 0x01]);
        exif.extend_from_slice(&[
            0x01,
            0x12,
            0x00,
            0x03,
            0x00,
            0x00,
            0x00,
            0x01,
            0x00,
            orientation,
            0x00,
            0x00,
        ]);
        exif.extend_from_slice(&[0x00, 0x00, 0x00, 0x00]);
        let mut out = jpeg[..2].to_vec();
        out.extend_from_slice(&[0xff, 0xe1]);
        out.extend_from_slice(&((exif.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(&exif);
        out.extend_from_slice(&jpeg[2..]);
        out
    }

    /// La réduction estime sa mémoire par excès et renonce au-delà : une capture « pleine page »
    /// très haute coûte bien plus que son poids (2,9 Go mesurés pour un PNG uni de
    /// 1 801 × 66 000 px avant ce garde), un JPEG progressif bien plus que son image décodée.
    #[test]
    fn la_reduction_estime_sa_memoire_par_exces() {
        const MIB: u64 = 1024 * 1024;
        // Photo de 24 Mpx en RVB : trois fois 69 Mio, 110 Mio d'intermédiaire, 16 Mio de résultat.
        let photo = reduce_cost(6000 * 4000 * 3, 6000, 4000, false);
        assert!(photo > 320 * MIB && photo < 345 * MIB, "{photo}");
        // La même tenue debout : réduite avant d'être redressée (intermédiaire de 165 Mio).
        assert!(reduce_cost(6000 * 4000 * 3, 6000, 4000, true) < 420 * MIB);
        assert_eq!(reduced_size(6000, 4000, true), Some((2700, 1800)));
        assert_eq!(reduced_size(6000, 4000, false), Some((1800, 1200)));
        // 48 Mpx : réduite. 108 Mpx : 1 207 Mio de pic mesurés en JPEG progressif, l'estimation
        // le dit (1,2 Gio) et l'image est gardée telle quelle.
        assert!(reduce_cost(8000 * 6000 * 3, 8000, 6000, false) < MAX_REDUCE_BYTES);
        let huge = reduce_cost(12_000 * 9000 * 3, 12_000, 9000, false);
        assert!(huge > 1150 * MIB, "{huge}");
        assert!(huge > MAX_REDUCE_BYTES);
        // Captures très hautes : l'intermédiaire seul dépasse le gigaoctet.
        assert!(reduce_cost(1801 * 66_000 * 4, 1801, 66_000, false) > 2048 * MIB);
        assert!(reduce_cost(1920 * 30_000 * 4, 1920, 30_000, false) > MAX_REDUCE_BYTES);
        // Assez étroite : rien à redimensionner, mais des copies entières quand même (PNG 16 bits
        // de 1 800 × 55 000 px : 1 551 Mio de pic mesurés pour 755 Mio décodés).
        assert_eq!(reduced_size(1800, 40_000, false), None);
        assert_eq!(reduce_cost(1000, 1800, 40_000, false), 3000);
        assert!(reduce_cost(1800 * 55_000 * 8, 1800, 55_000, false) > 1551 * MIB);
    }

    /// Seul un profil RVB suit l'image réduite : celui d'un JPEG CMJN ne décrit plus l'image
    /// décodée. Un WebP animé n'est pas réduit, il n'en resterait que la première image.
    #[test]
    fn profil_cmjn_ecarte_et_webp_anime_garde() {
        let profile = {
            let reader = ImageReader::new(Cursor::new(check::GPS_JPEG))
                .with_guessed_format()
                .unwrap();
            reader.into_decoder().unwrap().icc_profile().unwrap().unwrap()
        };
        assert!(rgb_profile(&profile));
        let mut cmyk = profile.clone();
        cmyk[16..20].copy_from_slice(b"CMYK");
        assert!(!rgb_profile(&cmyk));
        assert!(!rgb_profile(b"court"));

        let animated = include_bytes!("../../tests/fixtures/image_metadata/animation-gps.webp");
        assert!(animated_webp(animated));
        assert!(!animated_webp(include_bytes!(
            "../../tests/fixtures/image_metadata/photo-gps.webp"
        )));
        // Animation de plus de 5 Mio (nommée `.gif` dans la source) : gardée, jamais aplatie.
        let mut heavy = animated.to_vec();
        heavy.resize(6 * 1024 * 1024, 0);
        let prepared = prepare_image(&heavy, "image/gif");
        assert!(!prepared.reduced);
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension),
            ("image/webp", Some("webp"))
        );
    }

    /// Image préparée qu'aucune page ne cite (le convertisseur l'a aplatie) : rien n'est écrit,
    /// ni depuis la mémoire, ni depuis la source. Avant, l'original d'une image réduite était
    /// recopié sous l'identifiant de la réduction.
    #[test]
    fn une_image_que_rien_ne_cite_n_est_pas_ecrite() {
        let mut images = ImportedImages::default();
        let big = images.attach(big_png(), "image/png", "grande.png", false);
        images.remember("grande.png", &big);
        let small = encoded(&noise(40, 20), image::ImageFormat::Png);
        let kept = images.attach(&small, "image/png", "petite.png", false);
        images.remember("petite.png", &kept);
        // Réduite : écrite depuis la mémoire, jamais recopiée de la source.
        assert!(big.held && !kept.held);
        assert_eq!(
            images.copies().collect::<Vec<_>>(),
            [("petite.png".to_owned(), kept.id.clone())]
        );
        images.retain(|_| false);
        assert_eq!(images.copies().count(), 0);
        let dir = tempfile::tempdir().unwrap();
        let mut created = Vec::new();
        images.write(dir.path(), |_| true, &mut created).unwrap();
        assert!(created.is_empty());
    }

    /// Dimensions annoncées démesurées (`MAX_PIXELS`) : l'image n'est ni décodée ni réduite.
    #[test]
    fn dimensions_demesurees_jamais_decodees() {
        let mut png = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
        let header = [&60_000u32.to_be_bytes()[..], &60_000u32.to_be_bytes(), &[8, 2, 0, 0, 0]].concat();
        png.extend_from_slice(&13u32.to_be_bytes());
        png.extend_from_slice(b"IHDR");
        png.extend_from_slice(&header);
        png.extend_from_slice(&[0; 4]);
        png.resize(6 * 1024 * 1024, 0);
        let prepared = prepare_image(&png, "image/png");
        assert!(!prepared.reduced);
        assert_eq!(prepared.ratio, None);
        assert_eq!(&prepared.data[..], &png[..]);
    }

    /// Photo Display P3 de plus de 5 Mio : réduite, elle garde son profil de couleur.
    #[test]
    fn le_profil_de_couleur_suit_l_image_reduite() {
        let profile = {
            let reader = ImageReader::new(Cursor::new(check::GPS_JPEG))
                .with_guessed_format()
                .unwrap();
            reader.into_decoder().unwrap().icc_profile().unwrap().unwrap()
        };
        let mut big = Cursor::new(Vec::new());
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut big, 100);
        encoder.set_icc_profile(profile.clone()).unwrap();
        noise(3000, 2000).write_with_encoder(encoder).unwrap();
        let big = big.into_inner();
        assert!(big.len() as u64 > IMAGE_KEEP_LIMIT);
        for kind in ["image/jpeg", "image/png"] {
            let small = reduced(&big, kind).unwrap();
            let kept = ImageReader::new(Cursor::new(&small))
                .with_guessed_format()
                .unwrap()
                .into_decoder()
                .unwrap()
                .icc_profile()
                .unwrap();
            assert_eq!(kept.as_deref(), Some(&profile[..]), "{kind}");
            assert_eq!(size_of(&small), (1800, 1200));
        }
    }

    /// Le type annoncé par la source n'est pas toujours le bon : c'est le fichier qui dit ce qu'il est.
    #[test]
    fn le_type_reconnu_l_emporte_sur_le_type_annonce() {
        // `image/x-png` d'un export Evernote, 100 Ko : gardé tel quel, en PNG (il était réencodé en
        // JPEG, transparence perdue).
        let png = encoded(&noise(200, 100), image::ImageFormat::Png);
        let prepared = prepare_image(&png, "image/x-png");
        assert!(!prepared.reduced);
        assert_eq!((prepared.mime.as_str(), prepared.extension), ("image/png", Some("png")));
        assert_eq!(prepared.file_name("capture"), "capture.png");
        // Photo JPEG lourde nommée `.png` (image OneNote sans extension) : réduite en JPEG.
        let prepared = prepare_image(big_jpeg(), "image/png");
        assert!(prepared.reduced);
        assert_eq!(
            (prepared.mime.as_str(), prepared.extension),
            ("image/jpeg", Some("jpg"))
        );
        // Ce qui devient un nœud image : le type reconnu, sinon un type annoncé que tous affichent.
        assert_eq!(import_image_mime(&png, "image/jpg").as_deref(), Some("image/png"));
        assert_eq!(
            import_image_mime(b"<svg/>", "image/svg+xml").as_deref(),
            Some("image/svg+xml")
        );
        assert_eq!(import_image_mime(b"ftypheic", "image/heic"), None);
        assert_eq!(import_image_mime(b"II*\0", "image/tiff"), None);
    }

    #[test]
    fn une_photo_prise_en_hauteur_garde_son_sens() {
        // Capteur en largeur (400 × 200), orientation 6 : l'image s'affiche en hauteur.
        let small = with_orientation(&encoded(&noise(400, 200), image::ImageFormat::Jpeg), 6);
        let prepared = prepare_image(&small, "image/jpeg");
        assert!(!prepared.reduced && !prepared.metadata_kept);
        assert_eq!(prepared.ratio, Some(2.0));
        // Ses métadonnées sont retirées, pas son orientation : relue, elle s'affiche pareil.
        assert_eq!(prepare_image(&prepared.data, "image/jpeg").ratio, Some(2.0));
        assert_eq!(size_of(&prepared.data), (400, 200));

        // Lourde : réduite, donc réencodée sans ses métadonnées. Elle est redressée avant.
        let big = with_orientation(big_jpeg(), 6);
        assert!(big.len() as u64 > IMAGE_KEEP_LIMIT);
        let prepared = prepare_image(&big, "image/jpeg");
        assert_eq!(size_of(&prepared.data), (1800, 2700));
        assert_eq!(prepared.ratio, Some(1.5));
    }
}
