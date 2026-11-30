/*
 * Métadonnées d'une image retirées sans toucher à l'image (ADR 0020 §2, décision prise après le
 * lot M1.3). Le fichier gardé en pièce jointe ne porte plus ni position GPS, ni appareil, ni
 * auteur, ni dates, ni légende : EXIF, XMP, IPTC, commentaires, miniature, et tout ce qui suit la
 * fin de l'image (la vidéo d'une « photo animée »). Les pixels ne sont pas recompressés : les
 * données de l'image sont recopiées octet pour octet.
 *
 * Ce qui change le rendu est gardé : le profil de couleur, la transparence, l'animation, et
 * l'orientation, réécrite seule dans un bloc EXIF de 26 octets quand la photo n'est pas à l'endroit.
 *
 * La structure du fichier est lue, jamais devinée : à la moindre anomalie (bloc qui déborde,
 * fichier coupé), `null` est rendu et l'appelant garde le fichier tel quel. Même réponse pour un
 * format qu'on ne sait pas nettoyer sans risque (AVIF, HEIC, TIFF, SVG qui porte des métadonnées).
 *
 * Le cœur a la même règle en Rust pour les images importées (`import/metadata.rs`) : les deux
 * lisent les mêmes fichiers d'essai et doivent rendre les mêmes octets
 * (`crates/inkoi-core/tests/fixtures/image_metadata/`). Toute retouche ici se reporte là-bas.
 */

const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

const has = (bytes: Uint8Array, at: number, prefix: Uint8Array) => {
  if (at < 0 || at + prefix.length > bytes.length) return false;
  for (let i = 0; i < prefix.length; i++) if (bytes[at + i] !== prefix[i]) return false;
  return true;
};

function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const u32be = (b: Uint8Array, at: number) =>
  ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const u32le = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const be32 = (value: number) =>
  Uint8Array.of(value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
const le32 = (value: number) =>
  Uint8Array.of(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24);

/* ── EXIF : l'orientation seule ───────────────────────────────────────────── */

/**
 * Orientation (1 à 8) d'un bloc EXIF, lu comme la structure TIFF qu'il est ; 0 si elle n'y est
 * pas ou ne se lit pas. Seule l'étiquette 0x0112 du premier répertoire est cherchée.
 */
function tiffOrientation(tiff: Uint8Array): number {
  if (tiff.length < 8) return 0;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return 0;
  const u16 = (at: number) =>
    at + 2 > tiff.length
      ? -1
      : little
        ? tiff[at] | (tiff[at + 1] << 8)
        : (tiff[at] << 8) | tiff[at + 1];
  if (u16(2) !== 42) return 0;
  const directory = little ? u32le(tiff, 4) : u32be(tiff, 4);
  const count = u16(directory);
  for (let i = 0; i < count; i++) {
    const entry = directory + 2 + i * 12;
    if (entry + 12 > tiff.length) return 0;
    if (u16(entry) !== 0x0112) continue;
    const value = u16(entry + 8);
    return u16(entry + 2) === 3 && value >= 1 && value <= 8 ? value : 0;
  }
  return 0;
}

/** Bloc EXIF qui ne dit que l'orientation : en-tête TIFF, un répertoire d'une étiquette. */
const orientationTiff = (orientation: number) =>
  Uint8Array.of(
    ...[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08],
    ...[0x00, 0x01],
    ...[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00],
    ...[0x00, 0x00, 0x00, 0x00],
  );

/* ── JPEG ─────────────────────────────────────────────────────────────────── */

const EXIF = ascii('Exif\0\0');
const JFIF = ascii('JFIF\0');
const ICC = ascii('ICC_PROFILE\0');
const ADOBE = ascii('Adobe');

/**
 * JPEG : gardés, les segments qui décrivent l'image (tables, trames, balayages), l'en-tête JFIF,
 * le profil de couleur (APP2 « ICC_PROFILE ») et le segment « Adobe » (APP14, qui dit comment
 * lire les couleurs). Retirés : les autres segments d'application (EXIF, XMP, IPTC, miniature
 * JFXX, MPF…), les commentaires, et tout ce qui suit la fin de l'image.
 */
function cleanJpeg(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let orientation = 0;
  let jfifFirst = false;
  let p = 2;
  while (p < b.length) {
    // Un marqueur : 0xFF, d'éventuels 0xFF de remplissage, puis son code.
    if (b[p] !== 0xff) return null;
    let q = p + 1;
    while (q < b.length && b[q] === 0xff) q++;
    if (q >= b.length) return null;
    const marker = b[q++];
    if (marker === 0xd9) {
      parts.push(Uint8Array.of(0xff, 0xd9));
      break;
    }
    if (marker === 0x00) return null;
    // Marqueurs sans longueur (TEM, RSTn, SOI).
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      parts.push(b.subarray(p, q));
      p = q;
      continue;
    }
    if (q + 2 > b.length) return null;
    const length = (b[q] << 8) | b[q + 1];
    const end = q + length;
    if (length < 2 || end > b.length) return null;
    const body = q + 2;
    let keep = true;
    if (marker === 0xe1 && has(b, body, EXIF)) {
      if (!orientation) orientation = tiffOrientation(b.subarray(body + EXIF.length, end));
      keep = false;
    } else if (marker === 0xe0) keep = has(b, body, JFIF);
    else if (marker === 0xe2) keep = has(b, body, ICC);
    else if (marker === 0xee) keep = has(b, body, ADOBE);
    else if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) keep = false;
    if (keep) {
      if (!parts.length && marker === 0xe0) jfifFirst = true;
      parts.push(b.subarray(p, end));
    }
    p = end;
    if (marker !== 0xda) continue;
    // Balayage : ses données compressées vont jusqu'au prochain marqueur. Dans ces données, un
    // 0xFF est suivi de 0x00, d'un RSTn ou d'un autre 0xFF de remplissage.
    let s = p;
    while (s < b.length) {
      if (b[s] === 0xff && s + 1 < b.length) {
        const next = b[s + 1];
        if (next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
      }
      s++;
    }
    parts.push(b.subarray(p, s));
    p = s;
  }
  const head: Uint8Array[] = [Uint8Array.of(0xff, 0xd8)];
  if (jfifFirst) head.push(parts.shift()!);
  if (orientation > 1) {
    const tiff = orientationTiff(orientation);
    const length = 2 + EXIF.length + tiff.length;
    head.push(Uint8Array.of(0xff, 0xe1, length >> 8, length & 0xff), EXIF, tiff);
  }
  return join([...head, ...parts]);
}

/* ── PNG ──────────────────────────────────────────────────────────────────── */

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

/**
 * Blocs auxiliaires gardés : ceux qui changent le rendu (transparence, couleur, animation,
 * densité). Les blocs critiques (majuscule en tête : IHDR, PLTE, IDAT, IEND…) le sont toujours.
 */
const PNG_KEPT = new Set([
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'bKGD',
  'pHYs',
  'sPLT',
  'hIST',
  'cICP',
  'mDCV',
  'cLLI',
  'acTL',
  'fcTL',
  'fdAT',
]);

let crcTable: Uint32Array | null = null;

/** CRC-32 d'un bloc PNG (type et données). */
function crc32(...parts: Uint8Array[]): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const part of parts)
    for (let i = 0; i < part.length; i++) crc = crcTable[(crc ^ part[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * PNG : retirés, les textes (tEXt, zTXt, iTXt, où loge XMP), la date (tIME), l'EXIF (eXIf), tout
 * bloc auxiliaire inconnu et ce qui suit IEND.
 */
function cleanPng(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [PNG];
  let orientation = 0;
  let p = PNG.length;
  let ended = false;
  while (p < b.length && !ended) {
    if (p + 12 > b.length) return null;
    const length = u32be(b, p);
    const end = p + 12 + length;
    if (end > b.length) return null;
    const type = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    // Le premier bloc est IHDR, ou ce n'est pas un PNG que l'on sait lire.
    if (parts.length === 1 && type !== 'IHDR') return null;
    if (type === 'eXIf') {
      if (!orientation) orientation = tiffOrientation(b.subarray(p + 8, p + 8 + length));
    } else if ((b[p + 4] & 0x20) === 0 || PNG_KEPT.has(type)) parts.push(b.subarray(p, end));
    ended = type === 'IEND';
    p = end;
  }
  if (!ended) return null;
  if (orientation > 1) {
    const type = ascii('eXIf');
    const tiff = orientationTiff(orientation);
    // Juste après IHDR : avant les données de l'image, comme le demande le format.
    parts.splice(2, 0, be32(tiff.length), type, tiff, be32(crc32(type, tiff)));
  }
  return join(parts);
}

/* ── WebP ─────────────────────────────────────────────────────────────────── */

const RIFF = ascii('RIFF');
const WEBP = ascii('WEBP');
const WEBP_KEPT = new Set(['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L']);
/** Drapeaux de l'en-tête étendu (VP8X). */
const WEBP_EXIF = 0x08;
const WEBP_XMP = 0x04;

/**
 * WebP : retirés, les blocs EXIF et XMP et tout bloc inconnu ; l'en-tête étendu ne les annonce
 * plus. Un fichier simple (un seul bloc d'image) n'a rien à retirer.
 */
function cleanWebp(b: Uint8Array): Uint8Array | null {
  const total = u32le(b, 4) + 8;
  if (total > b.length || total < 20) return null;
  const parts: Uint8Array[] = [];
  let orientation = 0;
  let extended: Uint8Array<ArrayBuffer> | null = null;
  let p = 12;
  while (p < total) {
    if (p + 8 > total) return null;
    const type = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    const size = u32le(b, p + 4);
    const end = p + 8 + size;
    if (end > total) return null;
    if (p === 12) {
      // Le premier bloc dit la forme du fichier : image seule, ou en-tête étendu.
      if (type === 'VP8X' && size >= 10) extended = b.slice(p, end);
      else if (type !== 'VP8 ' && type !== 'VP8L') return null;
    }
    if (type === 'EXIF') {
      const tiff = b.subarray(p + 8, end);
      if (!orientation) orientation = tiffOrientation(has(tiff, 0, EXIF) ? tiff.subarray(6) : tiff);
    } else if (type === 'VP8X' ? p === 12 : WEBP_KEPT.has(type) && (extended || p === 12)) {
      parts.push(p === 12 && extended ? extended : b.subarray(p, end));
      // Un bloc de taille impaire est suivi d'un octet de bourrage.
      if (size & 1) parts.push(Uint8Array.of(0));
    }
    p = end + (size & 1);
  }
  if (extended) {
    extended[8] = (extended[8] & ~(WEBP_EXIF | WEBP_XMP)) | (orientation > 1 ? WEBP_EXIF : 0);
    if (orientation > 1) {
      const tiff = orientationTiff(orientation);
      parts.push(ascii('EXIF'), le32(tiff.length), tiff);
    }
  }
  let length = 4;
  for (const part of parts) length += part.length;
  return join([RIFF, le32(length), WEBP, ...parts]);
}

/* ── GIF ──────────────────────────────────────────────────────────────────── */

/** Extensions d'application gardées : boucle de l'animation, profil de couleur. */
const GIF_KEPT = ['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012'].map(ascii);

/** Taille d'une table de couleurs annoncée par l'octet `packed`, ou 0 s'il n'y en a pas. */
const gifColors = (packed: number) => (packed & 0x80 ? 3 * (1 << ((packed & 0x07) + 1)) : 0);

/** Fin d'une suite de sous-blocs commençant en `p` (après son terminateur), ou -1. */
function gifBlocksEnd(b: Uint8Array, p: number): number {
  for (;;) {
    if (p >= b.length) return -1;
    const size = b[p];
    p += 1 + size;
    if (size === 0) return p <= b.length ? p : -1;
  }
}

/**
 * GIF : retirés, les commentaires et les extensions d'application autres que la boucle de
 * l'animation et le profil de couleur (XMP en est une), ainsi que ce qui suit la fin du fichier.
 */
function cleanGif(b: Uint8Array): Uint8Array | null {
  if (b.length < 13) return null;
  let p = 13 + gifColors(b[10]);
  if (p > b.length) return null;
  const parts: Uint8Array[] = [b.subarray(0, p)];
  for (;;) {
    if (p >= b.length) return null;
    const kind = b[p];
    if (kind === 0x3b) {
      parts.push(Uint8Array.of(0x3b));
      return join(parts);
    }
    if (kind === 0x2c) {
      // Image : descripteur, table de couleurs locale, taille de code, données.
      if (p + 10 > b.length) return null;
      const end = gifBlocksEnd(b, p + 10 + gifColors(b[p + 9]) + 1);
      if (end < 0) return null;
      parts.push(b.subarray(p, end));
      p = end;
    } else if (kind === 0x21) {
      if (p + 2 > b.length) return null;
      const label = b[p + 1];
      const end = gifBlocksEnd(b, p + 2);
      if (end < 0) return null;
      const application = label === 0xff && b[p + 2] === 11;
      const keep =
        label === 0xff
          ? application && GIF_KEPT.some((name) => has(b, p + 3, name))
          : label !== 0xfe;
      if (keep) parts.push(b.subarray(p, end));
      p = end;
    } else return null;
  }
}

/* ── SVG ──────────────────────────────────────────────────────────────────── */

/** Ce qui, dans un SVG, peut nommer un auteur, un logiciel ou un chemin de fichier. */
const SVG_METADATA = [
  '<metadata',
  '<!--',
  '<title',
  '<desc',
  'inkscape:',
  'sodipodi:',
  'rdf:',
  'dc:',
  'xmp',
  'xpacket',
];

/**
 * SVG : un dessin est du texte, que l'on ne réécrit pas (le moindre écart changerait son rendu).
 * S'il ne porte rien qui ressemble à des métadonnées, il n'y a rien à retirer ; sinon il est rendu
 * à l'appelant comme non nettoyé.
 */
function cleanSvg(b: Uint8Array): Uint8Array | null {
  let text = '';
  for (let i = 0; i < b.length; i += 0x8000)
    text += String.fromCharCode(...b.subarray(i, i + 0x8000));
  if (!text.includes('<svg')) return null;
  return SVG_METADATA.some((mark) => text.includes(mark)) ? null : b;
}

/* ── Règle ────────────────────────────────────────────────────────────────── */

/**
 * Octets de l'image sans ses métadonnées, ou `null` si on ne sait pas la nettoyer sans risque :
 * l'appelant la garde alors telle quelle (et un import le signale). Le format se lit dans le
 * fichier, pas dans son nom ni dans son type annoncé. Un fichier qui n'a rien à retirer est rendu
 * tel quel.
 */
export function stripImageMetadata(bytes: Uint8Array): Uint8Array | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return cleanJpeg(bytes);
  if (has(bytes, 0, PNG)) return cleanPng(bytes);
  if (has(bytes, 0, RIFF) && has(bytes, 8, WEBP)) return cleanWebp(bytes);
  if (has(bytes, 0, ascii('GIF87a')) || has(bytes, 0, ascii('GIF89a'))) return cleanGif(bytes);
  // BMP : aucun bloc de métadonnées dans ce format.
  if (has(bytes, 0, ascii('BM'))) return bytes;
  // Texte XML : espaces ou marque d'ordre des octets, puis « < ».
  let start = has(bytes, 0, Uint8Array.of(0xef, 0xbb, 0xbf)) ? 3 : 0;
  while (
    start < bytes.length &&
    (bytes[start] === 0x20 || (bytes[start] >= 9 && bytes[start] <= 13))
  )
    start++;
  if (bytes[start] === 0x3c) return cleanSvg(bytes);
  return null;
}
