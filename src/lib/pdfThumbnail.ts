import { attachmentUrl } from './attachments';
import { MAX_THUMBNAIL_PDF } from './attachmentLayout';
import { attachmentSize } from './attachmentSize';

/*
 * Vignettes des PDF joints (première page), dessinées par pdf.js, chargé à la première. Gardées en
 * mémoire pour la séance, jamais dans le document. Une à la fois : un seul PDF en mémoire, refermé
 * dès sa vignette tirée.
 */

/** Vignettes gardées, et leur largeur en pixels. */
const KEPT = 60;
const WIDTH = 720;

const known = new Map<string, string>();
let last: Promise<unknown> = Promise.resolve();

/** Vignette déjà dessinée pendant cette séance. */
export const knownPdfThumbnail = (id: string): string | null => known.get(id) ?? null;

/**
 * Dessine la première page d'un PDF joint (image en données). `wanted` est relu quand vient son
 * tour : une carte déjà sortie de l'écran ne fait lire aucun fichier (`null`, comme un PDF trop gros).
 */
export function pdfThumbnail(id: string, wanted: () => boolean): Promise<string | null> {
  const job = last.then(async () => {
    const found = known.get(id);
    if (found || !wanted()) return found ?? null;
    const size = await attachmentSize(await attachmentUrl(id));
    if (size === null || size > MAX_THUMBNAIL_PDF) return null;
    const { pdfCoverImage } = await import('@/features/ink/pdfDocument');
    const image = await pdfCoverImage(id, WIDTH);
    known.set(id, image);
    if (known.size > KEPT) known.delete(known.keys().next().value!);
    return image;
  });
  last = job.catch(() => undefined);
  return job;
}
