// Liens d'un PDF (#562), côté lecture à la demande (`pdfDocument.ts`) : une page n'est demandée
// à pdf.js qu'une fois, elle seule, et un échec n'est pas gardé. pdf.js est remplacé par un faux
// document qui compte ce qu'on lui demande ; sa vraie lecture est essayée dans `pdfLinks.test.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pdfjs = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: pdfjs.getDocument,
}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.mjs' }));
vi.mock('@/lib/attachments', () => ({ attachmentUrl: async (ref: string) => `att://${ref}` }));

import { pageSize } from './pageSize';
import type { PdfBackground } from './pdfBackground';

/** Page de carnet sans taille propre. */
const PLAIN = pageSize(null);

const bg = (page: number, ref = 'planner.pdf'): PdfBackground => ({
  ref,
  page,
  width: 595,
  height: 842,
});

/** Faux document : chaque page a un lien vers la page suivante. */
function fakeDocument() {
  const getAnnotations = vi.fn(async () => [
    { subtype: 'Link', id: '1R', rect: [10, 700, 110, 730], dest: 'suite' },
  ]);
  const getPage = vi.fn(async () => ({
    getViewport: () => ({
      width: 595,
      height: 842,
      convertToViewportPoint: (x: number, y: number) => [x, 842 - y],
    }),
    getAnnotations,
  }));
  return {
    numPages: 40,
    getPage,
    getAnnotations,
    getDestination: vi.fn(async () => [3, { name: 'Fit' }]),
    getPageIndex: vi.fn(),
    loadingTask: { destroy: vi.fn() },
  };
}

let doc: ReturnType<typeof fakeDocument>;
let fetched: ReturnType<typeof vi.fn>;
let links: typeof import('./pdfDocument');

beforeEach(async () => {
  // Le module garde les documents ouverts et les pages lues : un module neuf par essai.
  vi.resetModules();
  doc = fakeDocument();
  pdfjs.getDocument.mockReset();
  pdfjs.getDocument.mockImplementation(() => ({ promise: Promise.resolve(doc) }));
  fetched = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) }));
  vi.stubGlobal('fetch', fetched);
  links = await import('./pdfDocument');
});
afterEach(() => vi.unstubAllGlobals());

describe('liens d’une page PDF, lus à la demande (#562)', () => {
  it('ne demande à pdf.js que la page voulue, une seule fois', async () => {
    const first = await links.pdfPageLinks(bg(7), PLAIN);
    expect(first).toHaveLength(1);
    expect(first[0].target).toEqual({ kind: 'dest', dest: 'suite' });
    // Revenir sur la page ne la relit pas.
    expect(await links.pdfPageLinks(bg(7), PLAIN)).toBe(first);
    expect(doc.getPage.mock.calls).toEqual([[7]]);
    expect(doc.getAnnotations).toHaveBeenCalledTimes(1);
    // Le PDF n'est ouvert qu'une fois pour toutes ses pages.
    await links.pdfPageLinks(bg(8), PLAIN);
    expect(pdfjs.getDocument).toHaveBeenCalledTimes(1);
    expect(doc.getPage.mock.calls).toEqual([[7], [8]]);
  });

  it('un échec n’est pas gardé : la page est relue quand le PDF revient', async () => {
    fetched.mockResolvedValueOnce({ ok: false });
    await expect(links.pdfPageLinks(bg(7), PLAIN)).rejects.toThrow();
    expect(await links.pdfPageLinks(bg(7), PLAIN)).toHaveLength(1);
  });

  it('oublie les pages lues il y a longtemps, pas les dernières', async () => {
    for (let page = 1; page <= 33; page++) await links.pdfPageLinks(bg(page), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(33);
    // La dernière est encore là ; la première, la plus ancienne, est relue.
    await links.pdfPageLinks(bg(33), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(33);
    await links.pdfPageLinks(bg(1), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(34);
  });

  it('oublie la page vue il y a le plus longtemps, pas la première lue', async () => {
    for (let page = 1; page <= 32; page++) await links.pdfPageLinks(bg(page), PLAIN);
    // On revient sur la page 1 : c'est la page 2 qui est maintenant la plus ancienne.
    await links.pdfPageLinks(bg(1), PLAIN);
    await links.pdfPageLinks(bg(33), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(33);
    await links.pdfPageLinks(bg(1), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(33);
    await links.pdfPageLinks(bg(2), PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(34);
  });

  it('une autre taille de fond est une autre lecture : les zones en dépendent', async () => {
    const small = await links.pdfPageLinks(bg(7), PLAIN);
    const wide = await links.pdfPageLinks({ ...bg(7), width: 842, height: 595 }, PLAIN);
    expect(doc.getPage).toHaveBeenCalledTimes(2);
    expect(wide).not.toBe(small);
    expect(await links.pdfPageLinks({ ...bg(7), width: 842, height: 595 }, PLAIN)).toBe(wide);
    expect(doc.getPage).toHaveBeenCalledTimes(2);
  });

  // ADR 0022 : les zones se placent dans la page qui porte le fond, à sa taille. Le même fond sur
  // une page d'une autre hauteur (la page ajustée à son PDF) ne reprend pas les zones d'avant.
  it('une autre taille de page est une autre lecture : les zones en dépendent aussi', async () => {
    const landscape = { ...bg(7), width: 842, height: 595 };
    const contained = await links.pdfPageLinks(landscape, PLAIN);
    const filled = await links.pdfPageLinks(landscape, pageSize({ size: landscape }));
    expect(doc.getPage).toHaveBeenCalledTimes(2);
    expect(filled).not.toBe(contained);
    // Même place : le PDF en paysage était déjà en haut, sur toute la largeur.
    expect(filled).toEqual(contained);
    expect(await links.pdfPageLinks(landscape, pageSize({ size: landscape }))).not.toBe(contained);
    expect(doc.getPage).toHaveBeenCalledTimes(2);
  });

  it('page visée par un lien : cherchée dans le document, `null` si le PDF est illisible', async () => {
    expect(await links.pdfLinkPage(bg(7), { kind: 'dest', dest: 'suite' })).toBe(4);
    expect(doc.getDestination).toHaveBeenCalledWith('suite');
    fetched.mockResolvedValue({ ok: false });
    expect(
      await links.pdfLinkPage(bg(7, 'absent.pdf'), { kind: 'dest', dest: 'suite' }),
    ).toBeNull();
  });
});
