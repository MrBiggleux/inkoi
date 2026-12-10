// Résolution des images d'un carnet dans son PDF (ADR 0022, lot 3) : une image qui couvre toute
// la largeur d'une page en paysage mesure 841,89 points, pas les 595,28 d'un A4 en portrait. Elle
// est ramenée à la résolution d'impression de la page la plus large du carnet.
import { describe, expect, it, vi } from 'vitest';
import { exportPage } from './index';
import { printPixels } from './pdfImages';
import { makePage } from './test-fixtures';
import { PIXEL } from './test-fixtures/notebookExports';

/** Largeur demandée à chaque préparation des images pour pdfmake. */
const widths: number[] = [];
vi.mock('./pdfImages', async (original) => ({
  ...(await original<typeof import('./pdfImages')>()),
  preparePdfImageMap: async (_images: unknown, maxWidth: number) => {
    widths.push(maxWidth);
    return new Map();
  },
}));
// L'export lit les images dans les pièces jointes : ici, une image d'un pixel.
vi.mock('./notebookImages', async (original) => ({
  ...(await original<typeof import('./notebookImages')>()),
  notebookImageData: async () => new Map([['photo.png', PIXEL]]),
}));
// Le PDF d'origine du carnet annoté manque : sa zone reste blanche, l'export se fait.
vi.mock('@/features/ink/pdfDocument', () => ({
  attachmentBytes: async (ref: string) => {
    throw new Error(ref);
  },
}));

const { notebookPdfImages } = await import('./pdf');

const LANDSCAPE = { width: 841.89, height: 595.28 };
const photo = { id: 'i', ref: 'photo.png', x: 500, y: 300, width: 1000, ratio: 0.5 };

describe('images d’un carnet prêtes pour pdfmake', () => {
  it('sans page à taille propre : la largeur d’un A4, comme avant', async () => {
    widths.length = 0;
    await notebookPdfImages(new Map(), { pages: [{ id: '1' }, { id: '2' }] });
    expect(widths).toEqual([printPixels(595.28)]);
  });

  it('avec une page en paysage : la largeur de la page la plus large', async () => {
    widths.length = 0;
    await notebookPdfImages(new Map(), {
      pages: [{ id: '1' }, { id: '2', size: LANDSCAPE }],
    });
    expect(widths).toEqual([printPixels(841.89)]);
  });

  it('par l’export lui-même (exportPage), sans fond PDF', { timeout: 30_000 }, async () => {
    widths.length = 0;
    const content = { pages: [{ id: '1' }, { id: '2', size: LANDSCAPE, images: [photo] }] };
    await exportPage(makePage('notebook', content, 'Carnet'), 'pdf');
    expect(widths).toEqual([printPixels(841.89)]);
  });

  it('par l’export lui-même (exportPage), carnet annoté', { timeout: 30_000 }, async () => {
    widths.length = 0;
    const content = {
      pages: [
        { id: '1', pdf: { ref: 'plan.pdf', page: 1, ...LANDSCAPE }, size: LANDSCAPE },
        { id: '2', images: [photo] },
      ],
    };
    await exportPage(makePage('notebook', content, 'Plans'), 'pdf');
    expect(widths).toEqual([printPixels(841.89)]);
  });
});
