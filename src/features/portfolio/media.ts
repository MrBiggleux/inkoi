import { useEffect, useState } from 'react';
import { attachmentUrl, saveAttachment } from '@/lib/attachments';
import type { PortfolioItem } from './model';
import { itemFromAttachment } from './ops';

/** Largeur des vignettes d'images, en pixels (nettes sur écran Retina dans une colonne de 320). */
const THUMBNAIL_WIDTH = 640;

/** Vignette JPEG réduite d'une image (pièce jointe à part), et ses proportions. */
async function thumbnailOf(file: File): Promise<{ thumbnail?: string; ratio?: number }> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return {};
  const ratio = bitmap.height / bitmap.width;
  // GIF animé, SVG, ou image déjà petite : la vignette serait l'image elle-même.
  if (
    file.type === 'image/gif' ||
    file.type === 'image/svg+xml' ||
    bitmap.width <= THUMBNAIL_WIDTH
  ) {
    bitmap.close();
    return { ratio };
  }
  const canvas = document.createElement('canvas');
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = Math.round(THUMBNAIL_WIDTH * ratio);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.82),
  );
  if (!blob) return { ratio };
  const saved = await saveAttachment(new File([blob], 'vignette.jpg', { type: 'image/jpeg' }));
  return { thumbnail: saved.id, ratio };
}

/** Enregistre des fichiers en pièces jointes et en fait des éléments (images avec vignette). */
export async function itemsFromFiles(files: readonly File[]): Promise<PortfolioItem[]> {
  const items: PortfolioItem[] = [];
  for (const file of files) {
    const ref = await saveAttachment(file);
    const extra = file.type.startsWith('image/') ? await thumbnailOf(file) : {};
    items.push(itemFromAttachment(ref, extra));
  }
  return items;
}

/** Ouvre le sélecteur de fichiers du système (plusieurs fichiers). */
export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

// Adresses des pièces jointes, résolues une fois par session.
const urls = new Map<string, Promise<string>>();

/** Adresse affichable d'une pièce jointe (`asset:` dans l'application, `blob:` en démo). */
export function useAttachmentUrl(id: string | undefined): string | null {
  const [resolved, setResolved] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    if (!urls.has(id)) urls.set(id, attachmentUrl(id));
    urls.get(id)!.then(
      (url) => !cancelled && setResolved({ id, url }),
      () => urls.delete(id),
    );
    return () => {
      cancelled = true;
    };
  }, [id]);
  return id && resolved?.id === id ? resolved.url : null;
}
