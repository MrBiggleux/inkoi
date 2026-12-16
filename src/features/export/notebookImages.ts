import { readImages } from '@/features/ink/pageObjects';
import { readPdfBackground, type PdfBackground } from '@/features/ink/pdfBackground';
import { attachmentUrl } from '@/lib/attachments';
import { readNotebook } from '@/lib/notebook';
import { rasterDataUrl } from './images';
import { pdfImageKey } from './svg';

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
        // Lisible par pdfmake : PNG ou JPEG, sinon redessinée en PNG.
        data.set(ref, await rasterDataUrl(blob));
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
 * pèse plusieurs Mo en mémoire). Une page illisible reste une feuille blanche, et `missing`
 * compte les pages du carnet qui la portent (#669) : l'appelant le dit.
 */
export async function notebookPdfImageData(
  content: unknown,
): Promise<{ images: Map<string, string>; missing: number }> {
  const data = new Map<string, string>();
  const pages = notebookPdfPages(content);
  if (!pages.length) return { images: data, missing: 0 };
  const { pdfPageImage } = await import('@/features/ink/pdfDocument');
  for (const bg of pages) {
    try {
      data.set(pdfImageKey(bg), await pdfPageImage(bg));
    } catch {
      // PDF absent ou page illisible : la page s'exporte sur une feuille blanche.
    }
  }
  const missing = readNotebook(content).pages.filter((page) => {
    const bg = readPdfBackground(page.pdf);
    return bg && !data.has(pdfImageKey(bg));
  }).length;
  return { images: data, missing };
}
