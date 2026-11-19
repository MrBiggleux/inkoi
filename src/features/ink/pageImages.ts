import { sanitizeSvg } from '@/features/decor/sanitizeSvg';
import { backend } from '@/lib/backend';

/** Côté le plus long d'une photo posée sur une page (pixels) : nette à l'écran comme à l'export. */
const MAX_SIDE = 1600;
/** Taille d'un fichier accepté avant réduction. */
const MAX_FILE = 25 * 1024 * 1024;

export class ImageTooLarge extends Error {}

/** Fichiers d'images d'une liste (collage, dépôt, sélecteur). */
export const imageFiles = (files: FileList | readonly File[] | null | undefined): File[] =>
  [...(files ?? [])].filter(
    (f) => f.type.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(f.name),
  );

/** Proportions d'une image SVG (hauteur / largeur), 1 si elle n'en déclare pas. */
async function svgRatio(blob: Blob): Promise<number> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img.naturalWidth && img.naturalHeight ? img.naturalHeight / img.naturalWidth : 1;
  } catch {
    return 1;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Enregistre une image pour une page de carnet (#107), en pièce jointe : une photo est réduite
 * (JPEG, ou PNG pour garder la transparence), un SVG est assaini (jamais exécuté). Rend la pièce
 * jointe et les proportions de l'image.
 */
export async function importPageImage(file: File): Promise<{ ref: string; ratio: number }> {
  if (file.size > MAX_FILE) throw new ImageTooLarge();
  if (file.type === 'image/svg+xml' || file.name.toLowerCase().endsWith('.svg')) {
    const data = new Blob([sanitizeSvg(await file.text())], { type: 'image/svg+xml' });
    return { ref: await backend.saveAttachment(data, 'image.svg'), ratio: await svgRatio(data) };
  }
  const bitmap = await createImageBitmap(file);
  const ratio = bitmap.height / bitmap.width;
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  // Une photo en JPEG ; PNG, GIF et WebP peuvent avoir de la transparence.
  const transparent = /png|gif|webp/.test(file.type);
  const type = transparent ? 'image/png' : 'image/jpeg';
  const data = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image'))), type, 0.86),
  );
  const ref = await backend.saveAttachment(data, transparent ? 'image.png' : 'image.jpg');
  return { ref, ratio };
}
