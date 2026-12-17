// Exports d'un carnet tel que l'import l'écrit (ADR 0022, lots 3 et 4) : un PDF mêlé importé par
// `insertPdfPages`, une page vierge ajoutée après chacune de ses pages par `insertPage`, puis
// chaque export. Chaque page sort à sa taille, celle que l'import a posée ; les essais du lot 3
// (`notebookExports.sized.test.ts`) portaient sur des tailles écrites à la main.
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { insertPage, insertPdfPages } from '@/features/ink/notebookPages';
import type { PdfBackground } from '@/features/ink/pdfBackground';
import { emptyNotebook } from '@/lib/notebook';
import type { NotebookContent } from '@/lib/types';
import { pageToHtml } from './html';
import { exportPage } from './index';
import { notebookSheets, notebookToSvg } from './svg';
import { makePage } from './test-fixtures';

/** Pages du PDF fabriqué : A4, A4 en paysage, Letter, très haute, très large (en points). */
const PDF_PAGES: [number, number][] = [
  [595.28, 841.89],
  [841.89, 595.28],
  [612, 792],
  [300, 3000],
  [3000, 300],
];

// L'export annoté lit le PDF d'origine dans les pièces jointes : ici, celui de l'essai.
vi.mock('@/features/ink/pdfDocument', () => ({
  attachmentBytes: async (ref: string) => {
    if (ref !== 'mele.pdf') throw new Error(ref);
    const doc = await PDFDocument.create();
    for (const size of PDF_PAGES) doc.addPage(size).drawText('Page');
    return doc.save();
  },
}));

/** Le carnet, par les gestes de l'interface : import, puis une page vierge après chaque page. */
function imported(pages: [number, number][]): NotebookContent {
  const backgrounds: PdfBackground[] = pages.map(([width, height], i) => ({
    ref: 'mele.pdf',
    page: i + 1,
    width,
    height,
  }));
  let [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
  for (const page of [...notebook.pages]) [notebook] = insertPage(notebook, page.id);
  return notebook;
}

const MIXED = imported(PDF_PAGES);
/** Ce que chaque page doit mesurer, la page vierge comme la page qu'elle suit. */
const HEIGHTS = [1414, 1414, 707.1, 707.1, 1294.1, 1294.1, 2828, 2828, 354, 354];
const POINTS = [
  [595.28, 841.89],
  [595.28, 841.89],
  [841.89, 595.28],
  [841.89, 595.28],
  [612, 792],
  [612, 792],
  // Plus étirées que les bornes : la page à la borne qui contient le PDF à sa taille réelle.
  [1060.83, 3000],
  [1060.83, 3000],
  [3000, 1062],
  [3000, 1062],
];

const sizes = async (blob: Blob) =>
  (await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()))).getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round(width * 100) / 100, Math.round(height * 100) / 100];
  });

describe('exports d’un carnet importé d’un PDF mêlé : chaque page à sa taille', () => {
  it('le carnet : dix pages, une page de PDF puis sa page vierge', () => {
    expect(MIXED.pages.map((p) => !!p.pdf)).toEqual(HEIGHTS.map((_, i) => i % 2 === 0));
    const sheets = notebookSheets(MIXED);
    expect(sheets.map((s) => s.size.height)).toEqual(HEIGHTS);
    expect(sheets.map((s) => [s.size.points.width, s.size.points.height])).toEqual(POINTS);
  });

  it(
    'PDF annoté, par l’export lui-même : tailles relues par pdf-lib',
    { timeout: 60_000 },
    async () => {
      const result = await exportPage(makePage('notebook', MIXED, 'Importé'), 'pdf');
      expect(await sizes(result.data as Blob)).toEqual(POINTS);
    },
  );

  it('SVG : pages l’une sous l’autre, chacune à sa hauteur', () => {
    const svg = notebookToSvg('Importé', MIXED);
    const total = HEIGHTS.reduce((sum, h) => sum + h, 0) + 40 * (HEIGHTS.length - 1);
    expect(svg).toContain(`viewBox="0 0 1000 ${Math.round(total * 10) / 10}"`);
  });

  it('HTML et impression : une feuille par page, en paysage pour les pages plus larges que hautes', () => {
    const html = pageToHtml(makePage('notebook', MIXED, 'Importé'));
    const sheets = [...html.matchAll(/<svg [^>]*>/g)].map((m) => m[0]);
    expect(sheets.map((s) => /viewBox="0 0 1000 ([\d.]+)"/.exec(s)![1])).toEqual(
      HEIGHTS.map(String),
    );
    expect(sheets.map((s) => s.includes('class="landscape"'))).toEqual([
      false,
      false,
      true,
      true,
      false,
      false,
      false,
      false,
      true,
      true,
    ]);
  });

  it(
    'PDF en A4 portrait importé : toutes les feuilles en A4, comme avant le lot',
    { timeout: 60_000 },
    async () => {
      const plain = imported([PDF_PAGES[0]]);
      expect(notebookSheets(plain).map((s) => s.size.height)).toEqual([1414, 1414]);
      const result = await exportPage(makePage('notebook', plain, 'Cours'), 'pdf');
      expect(await sizes(result.data as Blob)).toEqual([POINTS[0], POINTS[0]]);
      expect(pageToHtml(makePage('notebook', plain, 'Cours'))).not.toContain('landscape');
    },
  );
});
