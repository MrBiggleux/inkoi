// @vitest-environment node
// Taille des pages d'un PDF importé (ADR 0022 §1, lot 4), lue par le vrai pdf.js sur des PDF
// fabriqués pour l'essai (`test-fixtures/pdfMaker.ts`), puis posée sur les pages du carnet par
// `insertPdfPages` : la chaîne de l'import, d'un fichier à ce qui s'écrit. La taille d'une page
// est celle **affichée**, rotation `/Rotate` comprise, comme `pdf.width` et `pdf.height`.
import { beforeAll, describe, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => ({ files: [] as string[] }));
// Le moteur n'est là que pour ranger la pièce jointe. Hors d'un navigateur, pdf.js charge son
// worker sur place, depuis le fichier du paquet (Vite n'en donne l'adresse qu'à un navigateur).
vi.mock('@/lib/backend', () => ({
  backend: {
    saveAttachment: async (_: Blob, name: string) => {
      saved.files.push(name);
      return `piece-${saved.files.length}.pdf`;
    },
  },
}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', async () => {
  const { createRequire } = await import('node:module');
  const { pathToFileURL } = await import('node:url');
  const worker = createRequire(import.meta.url).resolve(
    'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  );
  return { default: pathToFileURL(worker).href };
});

import { emptyNotebook } from '@/lib/notebook';
import { insertPage, insertPdfPages } from './notebookPages';
import { MAX_PAGE_HEIGHT, MIN_PAGE_HEIGHT, pageSize, sizeCanBeCopied } from './pageSize';
import { pdfFillsPage } from './pdfBackground';
import { importPdf } from './pdfDocument';
import { makePdf, type TestPage } from './test-fixtures/pdfMaker';

const A4 = { width: 595.28, height: 841.89 };
const A4_LANDSCAPE = { width: 841.89, height: 595.28 };

const file = (pages: TestPage[], name = 'essai.pdf') =>
  Object.assign(new Blob([makePdf(pages) as BlobPart], { type: 'application/pdf' }), { name });

beforeAll(() => {
  // `pdfDocument.ts` donne à pdf.js l'adresse de ses données d'après celle de la fenêtre.
  vi.stubGlobal('window', { location: { href: 'http://localhost/' } });
});

describe('import d’un PDF : la taille de chaque page, lue par pdf.js', () => {
  it('PDF en A4 portrait : pages sans taille ; en paysage : pages à la taille du PDF', async () => {
    const portrait = await importPdf(file([{}, {}]));
    expect(portrait.map(({ width, height }) => ({ width, height }))).toEqual([A4, A4]);
    const [plain] = insertPdfPages(emptyNotebook(), portrait);
    expect(plain.pages.map((p) => 'size' in p)).toEqual([false, false]);

    const landscape = await importPdf(file([A4_LANDSCAPE, A4_LANDSCAPE]));
    const [sized] = insertPdfPages(emptyNotebook(), landscape);
    expect(sized.pages.map((p) => p.size)).toEqual([A4_LANDSCAPE, A4_LANDSCAPE]);
    expect(sized.pages.map((p) => pageSize(p).height)).toEqual([707.1, 707.1]);
    // Chaque page est remplie par son PDF, et la pièce jointe est celle du fichier.
    expect(sized.pages.every(pdfFillsPage)).toBe(true);
    expect(landscape[0].ref).toMatch(/^piece-\d+\.pdf$/);
    expect(saved.files.at(-1)).toBe('essai.pdf');
  });

  it('pages tournées (/Rotate) : la taille affichée, pas celle de la boîte du fichier', async () => {
    const backgrounds = await importPdf(
      file([
        // A4 en portrait dans le fichier, affiché couché.
        { rotate: 90 },
        { rotate: 270 },
        // Retourné : toujours un A4 en portrait.
        { rotate: 180 },
        // Écrit couché dans le fichier, affiché en portrait : un A4 en portrait.
        { ...A4_LANDSCAPE, rotate: 90 },
        // Letter écrit en portrait, affiché couché.
        { width: 612, height: 792, rotate: 270 },
      ]),
    );
    expect(backgrounds.map(({ width, height }) => [width, height])).toEqual([
      [841.89, 595.28],
      [841.89, 595.28],
      [595.28, 841.89],
      [595.28, 841.89],
      [792, 612],
    ]);
    const [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
    expect(notebook.pages.map((p) => p.size)).toEqual([
      A4_LANDSCAPE,
      A4_LANDSCAPE,
      undefined,
      undefined,
      { width: 792, height: 612 },
    ]);
    // La taille d'une page est celle de son fond, au nombre près.
    for (const [i, page] of notebook.pages.entries())
      if (page.size)
        expect(page.size).toEqual({ width: backgrounds[i].width, height: backgrounds[i].height });
    expect(notebook.pages.map((p) => pageSize(p).height)).toEqual([
      707.1, 707.1, 1414, 1414, 772.7,
    ]);
    expect(notebook.pages.every(pdfFillsPage)).toBe(true);
  });

  it('PDF mêlé, page très haute et page très large : tout s’importe, rien n’est refusé', async () => {
    const backgrounds = await importPdf(
      file([
        {},
        A4_LANDSCAPE,
        { width: 612, height: 792 },
        { width: 300, height: 3000 },
        { width: 3000, height: 300 },
        // Très haute dans le fichier, tournée : c'est une page très large qui s'affiche.
        { width: 300, height: 3000, rotate: 90 },
      ]),
    );
    let [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
    expect(notebook.pages.map((p) => pageSize(p).height)).toEqual([
      1414,
      707.1,
      1294.1,
      MAX_PAGE_HEIGHT,
      MIN_PAGE_HEIGHT,
      MIN_PAGE_HEIGHT,
    ]);
    expect(notebook.pages.map((p) => p.size)).toEqual([
      undefined,
      A4_LANDSCAPE,
      { width: 612, height: 792 },
      { width: 1060.83, height: 3000 },
      { width: 3000, height: 1062 },
      { width: 3000, height: 1062 },
    ]);
    // Remplies par leur PDF, sauf les pages à la borne : le PDF y est contenu, du papier reste.
    expect(notebook.pages.map(pdfFillsPage)).toEqual([true, true, true, false, false, false]);
    // Une page vierge après chacune : la même hauteur, et une taille que le cœur accepte.
    for (const page of [...notebook.pages]) {
      let added: string;
      [notebook, added] = insertPage(notebook, page.id);
      const blank = notebook.pages.find((p) => p.id === added)!;
      expect(pageSize(blank).height).toBe(pageSize(page).height);
      expect(sizeCanBeCopied(blank)).toBe(true);
      expect(pdfFillsPage(blank)).toBe(false);
    }
  });
});
