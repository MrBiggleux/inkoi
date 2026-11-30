//! Métadonnées d'une image importée retirées sans toucher à l'image (ADR 0020 §2, décision prise
//! après le lot M1.3, étendue aux imports le même jour).
//!
//! Le fichier gardé en pièce jointe ne porte plus ni position GPS, ni appareil, ni auteur, ni
//! dates, ni légende : EXIF, XMP, IPTC, commentaires, miniature, et tout ce qui suit la fin de
//! l'image. Les pixels ne sont pas recompressés : les données de l'image sont recopiées octet pour
//! octet. Ce qui change le rendu est gardé : profil de couleur, transparence, animation, et
//! l'orientation, réécrite seule dans un bloc EXIF de 26 octets quand la photo n'est pas à
//! l'endroit.
//!
//! La structure du fichier est lue, jamais devinée : à la moindre anomalie (bloc qui déborde,
//! fichier coupé), ou pour un format qu'on ne sait pas nettoyer sans risque (AVIF, HEIC, TIFF, SVG
//! qui porte des métadonnées), `None` est rendu : l'import garde le fichier tel quel et le signale.
//!
//! **Même règle que l'interface** (`src/lib/imageMetadata.ts`, images ajoutées à la main) : les
//! deux lisent les fichiers de `tests/fixtures/image_metadata/` et doivent rendre les mêmes octets
//! (`attendu/`). Toute retouche ici se reporte là-bas.

use std::borrow::Cow;

fn has(bytes: &[u8], at: usize, prefix: &[u8]) -> bool {
    bytes.get(at..at + prefix.len()) == Some(prefix)
}

fn u32be(b: &[u8], at: usize) -> usize {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as usize
}

fn u32le(b: &[u8], at: usize) -> usize {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]) as usize
}

fn join(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parts.iter().map(|part| part.len()).sum());
    for part in parts {
        out.extend_from_slice(part);
    }
    out
}

/* ── EXIF : l'orientation seule ───────────────────────────────────────────── */

/// Orientation (1 à 8) d'un bloc EXIF, lu comme la structure TIFF qu'il est ; 0 si elle n'y est
/// pas ou ne se lit pas. Seule l'étiquette 0x0112 du premier répertoire est cherchée.
fn tiff_orientation(tiff: &[u8]) -> u8 {
    if tiff.len() < 8 {
        return 0;
    }
    let little = &tiff[..2] == b"II";
    if !little && &tiff[..2] != b"MM" {
        return 0;
    }
    let u16_at = |at: usize| -> Option<u16> {
        let pair = tiff.get(at..at.checked_add(2)?)?;
        Some(if little {
            u16::from_le_bytes([pair[0], pair[1]])
        } else {
            u16::from_be_bytes([pair[0], pair[1]])
        })
    };
    if u16_at(2) != Some(42) {
        return 0;
    }
    let directory = if little { u32le(tiff, 4) } else { u32be(tiff, 4) };
    let Some(count) = u16_at(directory) else {
        return 0;
    };
    for index in 0..usize::from(count) {
        let entry = directory + 2 + index * 12;
        if entry + 12 > tiff.len() {
            return 0;
        }
        if u16_at(entry) != Some(0x0112) {
            continue;
        }
        return match (u16_at(entry + 2), u16_at(entry + 8)) {
            (Some(3), Some(value @ 1..=8)) => value as u8,
            _ => 0,
        };
    }
    0
}

/// Bloc EXIF qui ne dit que l'orientation : en-tête TIFF, un répertoire d'une étiquette.
fn orientation_tiff(orientation: u8) -> [u8; 26] {
    [
        0x4d,
        0x4d,
        0x00,
        0x2a,
        0x00,
        0x00,
        0x00,
        0x08,
        0x00,
        0x01,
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
        0x00,
        0x00,
        0x00,
        0x00,
    ]
}

/* ── JPEG ─────────────────────────────────────────────────────────────────── */

const EXIF: &[u8] = b"Exif\0\0";

/// JPEG : gardés, les segments qui décrivent l'image (tables, trames, balayages), l'en-tête JFIF,
/// le profil de couleur (APP2 « ICC_PROFILE ») et le segment « Adobe » (APP14, qui dit comment
/// lire les couleurs). Retirés : les autres segments d'application (EXIF, XMP, IPTC, miniature
/// JFXX, MPF…), les commentaires, et tout ce qui suit la fin de l'image.
fn clean_jpeg(b: &[u8]) -> Option<Vec<u8>> {
    let mut parts: Vec<&[u8]> = Vec::new();
    let mut orientation = 0;
    let mut jfif_first = false;
    let mut p = 2;
    while p < b.len() {
        // Un marqueur : 0xFF, d'éventuels 0xFF de remplissage, puis son code.
        if b[p] != 0xff {
            return None;
        }
        let mut q = p + 1;
        while q < b.len() && b[q] == 0xff {
            q += 1;
        }
        let marker = *b.get(q)?;
        q += 1;
        if marker == 0xd9 {
            parts.push(&[0xff, 0xd9]);
            break;
        }
        if marker == 0x00 {
            return None;
        }
        // Marqueurs sans longueur (TEM, RSTn, SOI).
        if marker == 0x01 || (0xd0..=0xd8).contains(&marker) {
            parts.push(&b[p..q]);
            p = q;
            continue;
        }
        if q + 2 > b.len() {
            return None;
        }
        let length = usize::from(u16::from_be_bytes([b[q], b[q + 1]]));
        let end = q + length;
        if length < 2 || end > b.len() {
            return None;
        }
        let body = q + 2;
        let keep = match marker {
            0xe1 if has(b, body, EXIF) => {
                if orientation == 0 {
                    orientation = tiff_orientation(b.get(body + EXIF.len()..end).unwrap_or(&[]));
                }
                false
            }
            0xe0 => has(b, body, b"JFIF\0"),
            0xe2 => has(b, body, b"ICC_PROFILE\0"),
            0xee => has(b, body, b"Adobe"),
            0xe0..=0xef | 0xfe => false,
            _ => true,
        };
        if keep {
            if parts.is_empty() && marker == 0xe0 {
                jfif_first = true;
            }
            parts.push(&b[p..end]);
        }
        p = end;
        if marker != 0xda {
            continue;
        }
        // Balayage : ses données compressées vont jusqu'au prochain marqueur. Dans ces données, un
        // 0xFF est suivi de 0x00, d'un RSTn ou d'un autre 0xFF de remplissage.
        let mut s = p;
        while s < b.len() {
            if b[s] == 0xff && s + 1 < b.len() {
                let next = b[s + 1];
                if next != 0x00 && next != 0xff && !(0xd0..=0xd7).contains(&next) {
                    break;
                }
            }
            s += 1;
        }
        parts.push(&b[p..s]);
        p = s;
    }
    let tiff = orientation_tiff(orientation);
    let length = (2 + EXIF.len() + tiff.len()) as u16;
    let app1 = [0xff, 0xe1, (length >> 8) as u8, length as u8];
    let mut head: Vec<&[u8]> = vec![&[0xff, 0xd8]];
    if jfif_first {
        head.push(parts.remove(0));
    }
    if orientation > 1 {
        head.extend([&app1[..], EXIF, &tiff[..]]);
    }
    head.extend(parts);
    Some(join(&head))
}

/* ── PNG ──────────────────────────────────────────────────────────────────── */

const PNG: &[u8] = &[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/// Blocs auxiliaires gardés : ceux qui changent le rendu (transparence, couleur, animation,
/// densité). Les blocs critiques (majuscule en tête : IHDR, PLTE, IDAT, IEND…) le sont toujours.
const PNG_KEPT: [&[u8; 4]; 16] = [
    b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"sBIT", b"bKGD", b"pHYs", b"sPLT", b"hIST", b"cICP", b"mDCV",
    b"cLLI", b"acTL", b"fcTL", b"fdAT",
];

/// CRC-32 d'un bloc PNG (type et données).
fn crc32(parts: &[&[u8]]) -> u32 {
    let mut crc = 0xffff_ffff_u32;
    for part in parts {
        for byte in *part {
            let mut c = (crc ^ u32::from(*byte)) & 0xff;
            for _ in 0..8 {
                c = if c & 1 == 1 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            crc = c ^ (crc >> 8);
        }
    }
    crc ^ 0xffff_ffff
}

/// PNG : retirés, les textes (tEXt, zTXt, iTXt, où loge XMP), la date (tIME), l'EXIF (eXIf), tout
/// bloc auxiliaire inconnu et ce qui suit IEND.
fn clean_png(b: &[u8]) -> Option<Vec<u8>> {
    let mut parts: Vec<&[u8]> = vec![PNG];
    let mut orientation = 0;
    let mut p = PNG.len();
    let mut ended = false;
    while p < b.len() && !ended {
        if p + 12 > b.len() {
            return None;
        }
        let length = u32be(b, p);
        let end = p + 12 + length;
        if end > b.len() {
            return None;
        }
        let kind = &b[p + 4..p + 8];
        // Le premier bloc est IHDR, ou ce n'est pas un PNG que l'on sait lire.
        if parts.len() == 1 && kind != b"IHDR" {
            return None;
        }
        if kind == b"eXIf" {
            if orientation == 0 {
                orientation = tiff_orientation(&b[p + 8..p + 8 + length]);
            }
        } else if kind[0] & 0x20 == 0 || PNG_KEPT.iter().any(|kept| kind == &kept[..]) {
            parts.push(&b[p..end]);
        }
        ended = kind == b"IEND";
        p = end;
    }
    if !ended {
        return None;
    }
    let tiff = orientation_tiff(orientation);
    let length = (tiff.len() as u32).to_be_bytes();
    let crc = crc32(&[b"eXIf", &tiff]).to_be_bytes();
    if orientation > 1 {
        // Juste après IHDR : avant les données de l'image, comme le demande le format.
        parts.splice(2..2, [&length[..], b"eXIf", &tiff[..], &crc[..]]);
    }
    Some(join(&parts))
}

/* ── WebP ─────────────────────────────────────────────────────────────────── */

const WEBP_KEPT: [&[u8; 4]; 7] = [b"VP8X", b"ICCP", b"ANIM", b"ANMF", b"ALPH", b"VP8 ", b"VP8L"];
/// Drapeaux de l'en-tête étendu (VP8X).
const WEBP_EXIF: u8 = 0x08;
const WEBP_XMP: u8 = 0x04;

/// WebP : retirés, les blocs EXIF et XMP et tout bloc inconnu ; l'en-tête étendu ne les annonce
/// plus. Un fichier simple (un seul bloc d'image) n'a rien à retirer.
fn clean_webp(b: &[u8]) -> Option<Vec<u8>> {
    let total = u32le(b, 4) + 8;
    if total > b.len() || total < 20 {
        return None;
    }
    let mut parts: Vec<&[u8]> = Vec::new();
    let mut orientation = 0;
    let mut extended = false;
    let mut p = 12;
    while p < total {
        if p + 8 > total {
            return None;
        }
        let kind = &b[p..p + 4];
        let size = u32le(b, p + 4);
        let end = p + 8 + size;
        if end > total {
            return None;
        }
        if p == 12 {
            // Le premier bloc dit la forme du fichier : image seule, ou en-tête étendu.
            if kind == b"VP8X" && size >= 10 {
                extended = true;
            } else if kind != b"VP8 " && kind != b"VP8L" {
                return None;
            }
        }
        let kept = if kind == b"VP8X" {
            p == 12
        } else {
            WEBP_KEPT.iter().any(|name| kind == &name[..]) && (extended || p == 12)
        };
        if kind == b"EXIF" {
            let tiff = &b[p + 8..end];
            if orientation == 0 {
                orientation = tiff_orientation(if has(tiff, 0, EXIF) { &tiff[EXIF.len()..] } else { tiff });
            }
        } else if kept {
            parts.push(&b[p..end]);
            // Un bloc de taille impaire est suivi d'un octet de bourrage.
            if size & 1 == 1 {
                parts.push(&[0]);
            }
        }
        p = end + (size & 1);
    }
    let tiff = orientation_tiff(orientation);
    let tiff_length = (tiff.len() as u32).to_le_bytes();
    if extended && orientation > 1 {
        parts.extend([&b"EXIF"[..], &tiff_length[..], &tiff[..]]);
    }
    let length = (4 + parts.iter().map(|part| part.len()).sum::<usize>()) as u32;
    let length = length.to_le_bytes();
    let mut head: Vec<&[u8]> = vec![b"RIFF", &length, b"WEBP"];
    head.extend(parts);
    let mut out = join(&head);
    if extended {
        // Octet des drapeaux de VP8X, premier bloc du fichier.
        out[20] = (out[20] & !(WEBP_EXIF | WEBP_XMP)) | if orientation > 1 { WEBP_EXIF } else { 0 };
    }
    Some(out)
}

/* ── GIF ──────────────────────────────────────────────────────────────────── */

/// Extensions d'application gardées : boucle de l'animation, profil de couleur.
const GIF_KEPT: [&[u8]; 3] = [b"NETSCAPE2.0", b"ANIMEXTS1.0", b"ICCRGBG1012"];

/// Taille d'une table de couleurs annoncée par l'octet `packed`, ou 0 s'il n'y en a pas.
fn gif_colors(packed: u8) -> usize {
    if packed & 0x80 == 0 {
        0
    } else {
        3 * (1 << ((packed & 0x07) + 1))
    }
}

/// Fin d'une suite de sous-blocs commençant en `p` (après son terminateur).
fn gif_blocks_end(b: &[u8], mut p: usize) -> Option<usize> {
    loop {
        let size = usize::from(*b.get(p)?);
        p += 1 + size;
        if size == 0 {
            return Some(p);
        }
    }
}

/// GIF : retirés, les commentaires et les extensions d'application autres que la boucle de
/// l'animation et le profil de couleur (XMP en est une), ainsi que ce qui suit la fin du fichier.
fn clean_gif(b: &[u8]) -> Option<Vec<u8>> {
    if b.len() < 13 {
        return None;
    }
    let mut p = 13 + gif_colors(b[10]);
    if p > b.len() {
        return None;
    }
    let mut parts: Vec<&[u8]> = vec![&b[..p]];
    loop {
        match *b.get(p)? {
            0x3b => {
                parts.push(&[0x3b]);
                return Some(join(&parts));
            }
            // Image : descripteur, table de couleurs locale, taille de code, données.
            0x2c => {
                if p + 10 > b.len() {
                    return None;
                }
                let end = gif_blocks_end(b, p + 10 + gif_colors(b[p + 9]) + 1)?;
                parts.push(&b[p..end]);
                p = end;
            }
            0x21 => {
                if p + 2 > b.len() {
                    return None;
                }
                let label = b[p + 1];
                let end = gif_blocks_end(b, p + 2)?;
                let keep = if label == 0xff {
                    b[p + 2] == 11 && GIF_KEPT.iter().any(|name| has(b, p + 3, name))
                } else {
                    label != 0xfe
                };
                if keep {
                    parts.push(&b[p..end]);
                }
                p = end;
            }
            _ => return None,
        }
    }
}

/* ── SVG ──────────────────────────────────────────────────────────────────── */

/// Ce qui, dans un SVG, peut nommer un auteur, un logiciel ou un chemin de fichier.
const SVG_METADATA: [&[u8]; 10] = [
    b"<metadata",
    b"<!--",
    b"<title",
    b"<desc",
    b"inkscape:",
    b"sodipodi:",
    b"rdf:",
    b"dc:",
    b"xmp",
    b"xpacket",
];

fn contains(bytes: &[u8], mark: &[u8]) -> bool {
    bytes.windows(mark.len()).any(|window| window == mark)
}

/// SVG : un dessin est du texte, que l'on ne réécrit pas (le moindre écart changerait son rendu).
/// S'il ne porte rien qui ressemble à des métadonnées, il n'y a rien à retirer ; sinon il est rendu
/// à l'appelant comme non nettoyé.
fn clean_svg(b: &[u8]) -> Option<&[u8]> {
    (contains(b, b"<svg") && !SVG_METADATA.iter().any(|mark| contains(b, mark))).then_some(b)
}

/* ── Règle ────────────────────────────────────────────────────────────────── */

/// Octets de l'image sans ses métadonnées, ou `None` si on ne sait pas la nettoyer sans risque :
/// l'import la garde alors telle quelle et le signale. Le format se lit dans le fichier, pas dans
/// son nom ni dans son type annoncé. Un fichier qui n'a rien à retirer est rendu tel quel.
pub fn strip_image_metadata(bytes: &[u8]) -> Option<Cow<'_, [u8]>> {
    if has(bytes, 0, &[0xff, 0xd8, 0xff]) {
        return clean_jpeg(bytes).map(Cow::Owned);
    }
    if has(bytes, 0, PNG) {
        return clean_png(bytes).map(Cow::Owned);
    }
    if has(bytes, 0, b"RIFF") && has(bytes, 8, b"WEBP") {
        return clean_webp(bytes).map(Cow::Owned);
    }
    if has(bytes, 0, b"GIF87a") || has(bytes, 0, b"GIF89a") {
        return clean_gif(bytes).map(Cow::Owned);
    }
    // BMP : aucun bloc de métadonnées dans ce format.
    if has(bytes, 0, b"BM") {
        return Some(Cow::Borrowed(bytes));
    }
    // Texte XML : espaces ou marque d'ordre des octets, puis « < ».
    let mut start = if has(bytes, 0, &[0xef, 0xbb, 0xbf]) { 3 } else { 0 };
    while bytes
        .get(start)
        .is_some_and(|byte| *byte == 0x20 || (9..=13).contains(byte))
    {
        start += 1;
    }
    if bytes.get(start) == Some(&0x3c) {
        return clean_svg(bytes).map(Cow::Borrowed);
    }
    None
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde::Deserialize;

    use super::*;

    #[derive(Deserialize)]
    struct Case {
        file: String,
        clean: bool,
    }

    #[derive(Deserialize)]
    struct Suite {
        absent: Vec<String>,
        cases: Vec<Case>,
    }

    fn fixtures() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/image_metadata")
    }

    /// Suite de cas partagée avec l'interface (`src/lib/imageMetadata.test.ts`) : de vraies images
    /// portant une position GPS, et les octets attendus après le nettoyage. Les deux règles rendent
    /// les mêmes octets, ou l'une des deux a bougé sans l'autre.
    #[test]
    fn memes_octets_que_l_interface() {
        let dir = fixtures();
        let suite: Suite = serde_json::from_slice(&std::fs::read(dir.join("cases.json")).unwrap()).unwrap();
        assert!(suite.cases.len() >= 19);
        for case in &suite.cases {
            let source = std::fs::read(dir.join(&case.file)).unwrap();
            let cleaned = strip_image_metadata(&source);
            if !case.clean {
                assert!(cleaned.is_none(), "{} : gardé tel quel", case.file);
                continue;
            }
            let cleaned = cleaned.unwrap_or_else(|| panic!("{} : non nettoyé", case.file));
            let expected = std::fs::read(dir.join("attendu").join(&case.file)).unwrap();
            assert!(
                cleaned[..] == expected[..],
                "{} : octets différents de attendu/",
                case.file
            );
            for mark in &suite.absent {
                assert!(
                    !contains(&cleaned, mark.as_bytes()),
                    "{} : « {mark} » encore là",
                    case.file
                );
            }
            // Déjà nettoyée : rien ne bouge.
            assert!(
                strip_image_metadata(&cleaned).unwrap()[..] == cleaned[..],
                "{}",
                case.file
            );
        }
    }

    /// Fichier coupé n'importe où : jamais de panique, et jamais de fichier réécrit à moitié pour
    /// un format dont la fin se vérifie.
    #[test]
    fn fichier_coupe_n_importe_ou() {
        let dir = fixtures();
        for name in [
            "photo-gps.jpg",
            "photo-gps-progressif.jpg",
            "capture-gps.png",
            "photo-gps.webp",
            "animation-gps.webp",
            "animation.gif",
        ] {
            let source = std::fs::read(dir.join(name)).unwrap();
            for length in 0..source.len() {
                let cleaned = strip_image_metadata(&source[..length]);
                if !name.ends_with(".jpg") {
                    assert!(cleaned.is_none(), "{name} coupé à {length}");
                }
            }
        }
    }
}
