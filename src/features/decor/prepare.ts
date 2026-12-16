import { stripImageMetadata } from '@/lib/imageMetadata';
import { sanitizeSvg, UnsafeSvgError } from './sanitizeSvg';

/**
 * Image de décoration préparée pour devenir une pièce jointe (#91, #663) : réduite à 800 px de
 * large en PNG (la transparence d'un autocollant est gardée), ou SVG assaini. Ce qui est écrit est
 * toujours l'image préparée, jamais le fichier d'un zip tel quel : les pièces jointes partent
 * toutes au coffre de synchronisation.
 */

/** Largeur maximale d'une image importée (px) : assez pour une page, sans alourdir le carnet. */
export const IMAGE_WIDTH = 800;
/** Taille maximale d'un fichier importé avant réduction. */
export const MAX_FILE = 30 * 1024 * 1024;
/**
 * Pixels d'une image, au plus : décodée, elle occupe quatre octets par pixel (une planche de
 * 3336 × 4190 px fait 56 Mo ; ici 200 Mo au plus).
 */
export const MAX_PIXELS = 50_000_000;
/** Pixels prêtés à une image dont on ne connaît pas la taille avant de la décoder. */
const UNKNOWN_PIXELS = 12_000_000;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
export const isPng = (data: Uint8Array) => PNG_SIGNATURE.every((b, i) => data[i] === b);

/** Dimensions d'un PNG, lues dans son en-tête (`IHDR`) sans le décoder ; `null` sinon. */
export function pngSize(data: Uint8Array): { width: number; height: number } | null {
  if (data.length < 24 || !isPng(data)) return null;
  const u32 = (at: number) =>
    ((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0;
  if (String.fromCharCode(...data.subarray(12, 16)) !== 'IHDR') return null;
  return { width: u32(16), height: u32(20) };
}

/** Pixels que le décodage occupera, pour doser le travail mené de front. */
export function pixelCost(data: Uint8Array): number {
  const size = pngSize(data);
  return size ? size.width * size.height : UNKNOWN_PIXELS;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Empreinte du fichier d'origine (SHA-256, 16 premiers chiffres) : elle reconnaît un fichier déjà
 * importé avant de le décoder. Elle n'a pas à résister à une attaque, seulement à distinguer
 * quelques milliers d'images.
 */
export async function sourceHash(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as Uint8Array<ArrayBuffer>);
  return hex(new Uint8Array(digest)).slice(0, 16);
}

/** Image matricielle réduite, en PNG (la transparence d'un autocollant est gardée). */
export async function shrinkToPng(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, IMAGE_WIDTH / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((png) => (png ? resolve(png) : reject(new Error('png'))), 'image/png'),
    );
    // Canevas rendu tout de suite : WebKit garde sa mémoire tant qu'il a une taille.
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  } finally {
    bitmap.close();
  }
}

export interface PreparedImage {
  data: Blob;
  kind: 'svg' | 'png';
}

const TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/**
 * Prépare une image à partir de ses octets et de son nom. Lève une erreur si elle est illisible,
 * trop lourde ou trop grande : l'appelant la compte et passe à la suivante.
 *
 * Un PNG déjà assez petit (800 px de large au plus) n'est pas redessiné quand son fichier, une
 * fois ses métadonnées retirées, pèse moins que sa copie redessinée : un PNG en palette de 20 Ko
 * en ferait le triple en RVBA, pour les mêmes pixels.
 */
export async function prepareImage(data: Uint8Array, name: string): Promise<PreparedImage> {
  if (data.length > MAX_FILE) throw new UnsafeSvgError('tooLarge');
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (extension === 'svg') {
    const svg = sanitizeSvg(new TextDecoder().decode(data));
    return { data: new Blob([svg], { type: 'image/svg+xml' }), kind: 'svg' };
  }
  const size = pngSize(data);
  if (size && size.width * size.height > MAX_PIXELS) throw new UnsafeSvgError('tooLarge');
  const type = isPng(data) ? 'image/png' : (TYPES[extension] ?? '');
  const drawn = await shrinkToPng(new Blob([data as Uint8Array<ArrayBuffer>], { type }));
  if (size && size.width <= IMAGE_WIDTH) {
    const cleaned = stripImageMetadata(data);
    if (cleaned && cleaned.length < drawn.size)
      return {
        data: new Blob([cleaned as Uint8Array<ArrayBuffer>], { type: 'image/png' }),
        kind: 'png',
      };
  }
  return { data: drawn, kind: 'png' };
}
