import { readImages } from '@/features/ink/pageObjects';
import { readPdfBackground, type PdfBackground } from '@/features/ink/pdfBackground';
import { attachmentUrl } from '@/lib/attachments';
import { readNotebook } from '@/lib/notebook';
import { pdfImageKey } from './svg';

/** Données d'une image (`data:`), lisible par pdfmake : PNG ou JPEG, sinon redessinée en PNG. */
async function dataUri(blob: Blob): Promise<string> {
  if (blob.type === 'image/png' || blob.type === 'image/jpeg')
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error ?? new Error('image'));
      reader.readAsDataURL(blob);
    });
  // SVG, WebP, GIF : redessinés sur un canevas (le SVG assaini n'est jamais exécuté).
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || 800);
    canvas.height = Math.max(1, img.naturalHeight || 800);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Images des pages d'un carnet (#107), lues pour l'export : pièce jointe → données intégrées au
 * SVG ou au PDF. Une image illisible est simplement omise.
 */
export async function notebookImageData(content: unknown): Promise<Map<string, string>> {
  const refs = new Set(
    readNotebook(content).pages.flatMap((page) => readImages(page.images).map((i) => i.ref)),
  );
  const data = new Map<string, string>();
  await Promise.all(
    [...refs].map(async (ref) => {
      try {
        const blob = await (await fetch(await attachmentUrl(ref))).blob();
        data.set(ref, await dataUri(blob));
      } catch {
        // Pièce jointe absente ou illisible : la page s'exporte sans elle.
      }
    }),
  );
  return data;
}

/** Pages PDF des pages d'un carnet (#108), dans l'ordre et sans doublon. */
export function notebookPdfPages(content: unknown): PdfBackground[] {
  const seen = new Set<string>();
  const found: PdfBackground[] = [];
  for (const page of readNotebook(content).pages) {
    const bg = readPdfBackground(page.pdf);
    if (bg && !seen.has(pdfImageKey(bg))) {
      seen.add(pdfImageKey(bg));
      found.push(bg);
    }
  }
  return found;
}

/**
 * Images des pages PDF d'un carnet (#108), pour l'export SVG : une à la fois (une page nette
 * pèse plusieurs Mo en mémoire). Une page illisible reste une feuille blanche.
 */
export async function notebookPdfImageData(content: unknown): Promise<Map<string, string>> {
  const data = new Map<string, string>();
  const pages = notebookPdfPages(content);
  if (!pages.length) return data;
  const { pdfPageImage } = await import('@/features/ink/pdfDocument');
  for (const bg of pages) {
    try {
      data.set(pdfImageKey(bg), await pdfPageImage(bg));
    } catch {
      // PDF absent ou page illisible : la page s'exporte sur une feuille blanche.
    }
  }
  return data;
}
