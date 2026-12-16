import { zlibSync } from 'fflate';

/**
 * Images prêtes pour pdfmake. pdfkit intègre tel quel un JPEG ou un PNG opaque, mais il doit
 * décompresser les pixels d'un PNG transparent ou entrelacé. Dans le navigateur, il le fait dans
 * un Worker `blob:` (fflate), que la CSP de l'application refuse sans rien signaler : l'export
 * restait alors bloqué pour toujours. Une capture d'écran est presque toujours un PNG
 * transparent. Avant l'export, chaque image intégrée est donc ramenée à la résolution
 * d'impression et, si besoin, aplatie sur la couleur du papier puis réécrite en PNG RVB (sans
 * perte). Une image qu'on ne peut pas préparer (pas de canevas) devient un lien, comme une
 * image distante.
 */

/** Résolution visée à l'impression (points par pouce). */
const DPI = 200;

/** Largeur en pixels utile pour une image large de `points` à l'impression. */
export const printPixels = (points: number) => Math.ceil((points * DPI) / 72);

/** Premiers octets d'une image en `data:` base64 (en-tête et premiers blocs). */
function headBytes(src: string, chars = 8192): Uint8Array | null {
  const comma = src.indexOf(',');
  if (comma < 0) return null;
  const part = src.slice(comma + 1, comma + 1 + chars);
  try {
    const binary = atob(part.slice(0, part.length - (part.length % 4)));
    return Uint8Array.from(binary, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

export interface PngHeader {
  width: number;
  height: number;
  /** pdfkit doit décompresser les pixels (canal alpha, palette transparente ou entrelacement). */
  needsDecode: boolean;
}

/** En-tête d'un PNG : dimensions et besoin de décompression ; `null` si ce n'est pas un PNG lisible. */
export function readPngHeader(bytes: Uint8Array): PngHeader | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 33 || signature.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (type(12) !== 'IHDR') return null;
  const colorType = bytes[25];
  const interlaced = bytes[28] === 1;
  let needsDecode = colorType === 4 || colorType === 6 || interlaced;
  // Palette avec transparence (`tRNS` avant les données) : pdfkit la décompresse aussi.
  for (let at = 8; colorType === 3 && at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    const name = type(at + 4);
    if (name === 'tRNS') needsDecode = true;
    if (name === 'IDAT' || name === 'IEND') break;
    at += 12 + length;
  }
  return { width: view.getUint32(16), height: view.getUint32(20), needsDecode };
}

/**
 * Image que pdfmake intègre sans Worker : JPEG, ou PNG opaque et non entrelacé. Le reste (PNG
 * transparent non préparé, WebP, GIF…) s'exporte en lien.
 */
export function isPdfSafeImage(src: string): boolean {
  if (/^data:image\/jpe?g;base64,/i.test(src)) return true;
  if (!/^data:image\/png;base64,/i.test(src)) return false;
  const header = readPngHeader(headBytes(src) ?? new Uint8Array());
  return !!header && !header.needsDecode;
}

// --- PNG RVB ------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(name: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = name.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/**
 * PNG RVB 8 bits, non entrelacé, à partir de pixels RVBA déjà opaques (canevas aplati sur le
 * papier). Filtre « Sub » sur chaque ligne : pdfkit l'intègre sans décompresser (prédicteur 15).
 */
export function encodeRgbPng(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number) {
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 1;
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = row + 1 + x * 3;
      for (let c = 0; c < 3; c++) {
        const left = x > 0 ? rgba[from - 4 + c] : 0;
        raw[to + c] = (rgba[from + c] - left) & 0xff;
      }
    }
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** PNG en niveaux de gris, 8 bits, non entrelacé : pdfkit l'intègre lui aussi sans décompresser. */
export function encodeGrayPng(gray: Uint8Array, width: number, height: number) {
  const stride = width + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    raw[row] = 1;
    for (let x = 0; x < width; x++)
      raw[row + 1 + x] = (gray[y * width + x] - (x > 0 ? gray[y * width + x - 1] : 0)) & 0xff;
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header.set([8, 0, 0, 0, 0], 8);
  return joinPng([chunk('IHDR', header), chunk('IDAT', zlibSync(raw, { level: 6 }))]);
}

/** Fichier PNG : signature, blocs donnés, bloc de fin. */
function joinPng(chunks: Uint8Array[]): Uint8Array {
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ...chunks,
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const pngUrl = (bytes: Uint8Array) => `data:image/png;base64,${base64(bytes)}`;

/**
 * Image transparente prête pour pdfmake, sans Worker (#664) : ses couleurs en PNG RVB opaque et
 * son opacité en PNG gris, que le dessin réunit par un masque (`decorations.ts`). `alpha` absent :
 * l'image est opaque. Pixels RVBA non prémultipliés (`getImageData`).
 *
 * Un pixel tout à fait transparent n'a pas de couleur à lui (noir, sur un canevas) : il prend
 * celle de ses voisins visibles. Un lecteur de PDF lisse l'image et son masque séparément ; sans
 * cela, le bord d'un autocollant s'assombrirait.
 */
export function splitAlpha(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): { color: string; alpha?: string } {
  const alpha = new Uint8Array(width * height);
  let opaque = true;
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = rgba[i * 4 + 3];
    if (alpha[i] !== 255) opaque = false;
  }
  if (opaque) return { color: pngUrl(encodeRgbPng(rgba, width, height)) };
  const color = new Uint8Array(rgba);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      if (alpha[at]) continue;
      let n = 0;
      const sum = [0, 0, 0];
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const [nx, ny] = [x + dx, y + dy];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !alpha[ny * width + nx]) continue;
          for (let c = 0; c < 3; c++) sum[c] += rgba[(ny * width + nx) * 4 + c];
          n++;
        }
      for (let c = 0; n && c < 3; c++) color[at * 4 + c] = Math.round(sum[c] / n);
    }
  return {
    color: pngUrl(encodeRgbPng(color, width, height)),
    alpha: pngUrl(encodeGrayPng(alpha, width, height)),
  };
}

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

// --- Préparation -------------------------------------------------------------------------------

async function decode(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  }
}

/**
 * Image `data:` prête pour pdfmake : gardée telle quelle si elle est sûre et pas trop grande,
 * sinon redessinée à `maxWidth` pixels au plus (JPEG pour une photo JPEG, PNG RVB aplati sur
 * `paper` pour le reste). `null` : image impossible à intégrer (elle s'exportera en lien).
 */
export async function pdfReadyImage(
  src: string,
  maxWidth: number,
  paper: string,
): Promise<string | null> {
  const safe = isPdfSafeImage(src);
  const img = await decode(src);
  if (!img) return safe ? src : null;
  // Une image un peu plus grande que nécessaire est gardée : pas de perte pour rien.
  if (safe && img.naturalWidth <= maxWidth * 1.25) return src;
  const scale = Math.min(1, maxWidth / img.naturalWidth);
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return safe ? src : null;
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    if (/^data:image\/jpe?g/i.test(src)) return canvas.toDataURL('image/jpeg', 0.9);
    const { data } = ctx.getImageData(0, 0, width, height);
    return `data:image/png;base64,${base64(encodeRgbPng(data, width, height))}`;
  } catch {
    return safe ? src : null;
  }
}

type Node = { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };

/**
 * Contenu d'un document dont les images intégrées sont prêtes pour pdfmake (voir
 * `pdfReadyImage`) ; `contentWidth` : largeur du texte en points. Une image impossible à intégrer
 * garde sa source et s'exportera en lien (`isPdfSafeImage`). Les images sont préparées une à une
 * (mémoire), une seule fois si elles reviennent.
 */
export async function preparePdfImages(
  content: unknown,
  contentWidth: number,
  paper: string,
): Promise<unknown> {
  const done = new Map<string, string | null>();
  const visit = async (node: unknown): Promise<unknown> => {
    if (!node || typeof node !== 'object') return node;
    const n = node as Node;
    const src = n.attrs?.src;
    if (
      n.type === 'image' &&
      typeof src === 'string' &&
      src.startsWith('data:image/') &&
      !src.startsWith('data:image/svg+xml')
    ) {
      const percent = Math.min(100, Math.max(10, Number(n.attrs?.width) || 100));
      const maxWidth = printPixels((contentWidth * percent) / 100);
      const key = `${maxWidth}:${src}`;
      if (!done.has(key)) done.set(key, await pdfReadyImage(src, maxWidth, paper));
      const ready = done.get(key);
      return ready && ready !== src ? { ...n, attrs: { ...n.attrs, src: ready } } : n;
    }
    if (!Array.isArray(n.content)) return n;
    const content: unknown[] = [];
    for (const child of n.content) content.push(await visit(child));
    return { ...n, content };
  };
  return visit(content);
}

/** Images d'un carnet (données par pièce jointe) prêtes pour pdfmake ; les autres sont omises. */
export async function preparePdfImageMap(
  images: ReadonlyMap<string, string>,
  maxWidth: number,
  paper: string,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const [ref, src] of images) {
    const ready = await pdfReadyImage(src, maxWidth, paper);
    if (ready && isPdfSafeImage(ready)) out.set(ref, ready);
  }
  return out;
}
