import { pdfFrame, readPdfBackground, type PdfBackground } from '@/features/ink/pdfBackground';
import { pageSize, type PageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import { pdfImageKey } from './svg';

/**
 * Fonds PDF d'un carnet à l'impression (#669). L'impression passe par le HTML du carnet
 * (`notebookToHtml`), où chaque page PDF est une image sous l'encre, comme dans l'export SVG :
 * imprimer le PDF annoté lui-même, depuis un iframe, n'est pas assuré dans les trois WebView
 * (comparaison dans docs/PERFORMANCE.md, « Fond PDF à l'impression »).
 *
 * Les images sont rendues pour la feuille, pas pour l'écran : `PRINT_DPI` points par pouce sur la
 * place que la page occupe une fois imprimée. L'export SVG garde ses 1 240 pixels de large.
 */

/** Définition des pages PDF imprimées, choisie sur la lisibilité du texte de 6 à 8 points. */
export const PRINT_DPI = 300;

/** Feuille d'impression d'une page (`NOTEBOOK_STYLES` et `LANDSCAPE_STYLES` de `html.ts`), en mm. */
const sheetOf = (size: PageSize) =>
  size.width > size.height ? { width: 297, height: 210 } : { width: 210, height: 297 };

/**
 * Pixels de large de l'image d'une page PDF, pour qu'elle sorte à `PRINT_DPI` sur sa feuille.
 * La page du carnet est ajustée à sa feuille (`viewBox`, sans coupe) : un millimètre de feuille
 * vaut `min(largeur / 1000, hauteur / hauteur de la page)` unités.
 */
export function printPixelWidth(bg: PdfBackground, size: PageSize): number {
  const sheet = sheetOf(size);
  const mmPerUnit = Math.min(sheet.width / PAGE_WIDTH, sheet.height / size.height);
  const mm = pdfFrame(bg, size).width * mmPerUnit;
  return Math.max(1, Math.round((mm / 25.4) * PRINT_DPI));
}

/** Une page PDF à rendre pour l'impression : la plus grande largeur que demande une page. */
export interface PrintPdfPage {
  readonly key: string;
  readonly bg: PdfBackground;
  readonly width: number;
}

/**
 * Pages PDF d'un carnet à rendre, dans l'ordre et sans doublon ; une page PDF reprise par deux
 * pages du carnet est rendue une fois, à la plus grande largeur. `uses` : nombre de pages du
 * carnet qui portent chaque fond (une page illisible les prive toutes de leur fond).
 */
export function printPdfPages(content: unknown): {
  pages: PrintPdfPage[];
  uses: Map<string, number>;
} {
  const found = new Map<string, PrintPdfPage>();
  const uses = new Map<string, number>();
  for (const page of readNotebook(content).pages) {
    const bg = readPdfBackground(page.pdf);
    if (!bg) continue;
    const key = pdfImageKey(bg);
    const width = printPixelWidth(bg, pageSize(page));
    const known = found.get(key);
    if (!known || known.width < width) found.set(key, { key, bg, width });
    uses.set(key, (uses.get(key) ?? 0) + 1);
  }
  return { pages: [...found.values()], uses };
}

/**
 * Arrête une impression annulée (#669) : la fenêtre d'export fermée pendant la préparation. Lève
 * la raison de l'annulation, que l'appelant reconnaît à `signal.aborted` et tait.
 */
export function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

/** Images des fonds PDF prêtes pour l'impression, et ce qui n'a pas pu être lu. */
export interface PrintPdfImages {
  /** Adresse (`blob:`) de chaque page rendue, par `pdfImageKey`. */
  readonly images: Map<string, string>;
  /** Pages du carnet dont le fond manque : PDF absent, page absente ou illisible. */
  readonly missing: number;
  /** Rend la mémoire des images : à appeler une fois l'impression faite. */
  release(): void;
}

/**
 * Rend les pages PDF d'un carnet pour l'impression, **une à une** : une page nette occupe
 * plusieurs dizaines de Mo le temps de son rendu, puis seulement son JPEG (`pdfPagePrintBlob`).
 * Chaque image est gardée en `Blob`, lue par le HTML imprimé à son adresse `blob:`. Un fond
 * illisible ne bloque pas les autres : la page sort sans lui, et il est compté dans `missing`.
 * `onProgress` reçoit le nombre de pages rendues et le total, après chacune. Une annulation
 * (`signal`) arrête le rendu après la page en cours et rend la mémoire des pages déjà rendues.
 */
export async function notebookPdfPrintImages(
  content: unknown,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<PrintPdfImages> {
  const images = new Map<string, string>();
  const release = () => {
    for (const url of images.values()) URL.revokeObjectURL(url);
    images.clear();
  };
  const { pages, uses } = printPdfPages(content);
  let missing = 0;
  if (!pages.length) return { images, missing, release };
  try {
    const { pdfPagePrintBlob } = await import('@/features/ink/pdfDocument');
    for (const [i, { key, bg, width }] of pages.entries()) {
      stopIfAborted(signal);
      try {
        images.set(key, URL.createObjectURL(await pdfPagePrintBlob(bg, width)));
      } catch {
        // PDF absent ou page illisible : la page s'imprime sans son fond, et c'est dit.
        missing += uses.get(key) ?? 1;
      }
      // Annulée pendant le rendu de cette page : rien de plus, pas même l'avancement.
      stopIfAborted(signal);
      onProgress?.(i + 1, pages.length);
    }
  } catch (error) {
    release();
    throw error;
  }
  return { images, missing, release };
}
