import { useAttachmentAddress } from '@/lib/useAttachmentUrl';
import { isSafeImage } from '@/features/cover/covers';
import type { CellValue, FileRef } from './model';

/**
 * Propriété « Fichiers et médias » et images des cartes (#288). Un fichier est une pièce jointe
 * d'Inkoi (identifiant) ou une adresse : `https:` ou image `data:`.
 */

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;

/** Adresse plutôt que pièce jointe. */
export const isUrlRef = (ref: string) => /^(https:|data:)/i.test(ref);

/** Fichiers d'une cellule, valeurs douteuses écartées. */
export function fileRefs(value: CellValue | undefined): FileRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === 'string') return item ? [{ ref: item, name: item }] : [];
    if (item && typeof item === 'object' && typeof item.ref === 'string' && item.ref)
      return [
        { ref: item.ref, name: String(item.name ?? ''), ...(item.mime && { mime: item.mime }) },
      ];
    return [];
  });
}

export const fileNames = (value: CellValue | undefined) =>
  fileRefs(value).map((f) => f.name || f.ref);

/** Le fichier est une image affichable. */
export function isImageFile(file: FileRef): boolean {
  if (file.mime) return file.mime.startsWith('image/');
  if (/^data:image\//i.test(file.ref)) return true;
  return IMAGE_EXTENSIONS.test(file.name) || IMAGE_EXTENSIONS.test(file.ref.split('?')[0]);
}

/**
 * Adresse affichable d'une image (pièce jointe résolue, ou adresse sûre) ; `null` tant que la
 * pièce jointe n'est pas résolue ou si l'adresse est refusée.
 */
export function useImageUrl(ref: string | null | undefined): string | null {
  return useImageAddress(ref).url;
}

/**
 * Adresse affichable d'une image et son échec : `failed` quand la pièce jointe n'a pas pu être
 * résolue (introuvable, identifiant refusé) ou que l'adresse est refusée (`http:`, SVG `data:`…).
 * Une carte s'en sert pour ne pas garder un cadre vide.
 */
export function useImageAddress(ref: string | null | undefined): {
  url: string | null;
  failed: boolean;
} {
  const attachment = ref && !isUrlRef(ref) ? ref : undefined;
  const address = useAttachmentAddress(attachment);
  if (!ref) return { url: null, failed: false };
  if (attachment) return address;
  return isSafeImage(ref) ? { url: ref, failed: false } : { url: null, failed: true };
}
