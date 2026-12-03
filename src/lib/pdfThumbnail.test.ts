// Vignettes des PDF joints : jamais au détriment d'un PDF de carnet, ni au-delà du plafond réel.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

interface Opened {
  destroyed: boolean;
}
const opened: Opened[] = [];
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => {
    const entry = { destroyed: false };
    opened.push(entry);
    const page = {
      getViewport: () => ({ width: 10, height: 10 }),
      render: () => ({ promise: Promise.resolve() }),
      cleanup: () => undefined,
    };
    const loadingTask = {
      destroy: async () => {
        entry.destroyed = true;
      },
    };
    return { promise: Promise.resolve({ getPage: async () => page, loadingTask }) };
  },
}));
vi.mock('./attachments', () => ({ attachmentUrl: async (id: string) => `asset://${id}` }));

import { pdfDocument } from '@/features/ink/pdfDocument';
import { MAX_THUMBNAIL_PDF } from './attachmentLayout';
import { knownPdfThumbnail, pdfThumbnail } from './pdfThumbnail';

let size = 1000;
const read = vi.fn();
beforeEach(() => {
  size = 1000;
  read.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AA==');
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method === 'HEAD')
      return new Response(null, { headers: { 'content-length': String(size) } });
    read();
    return new Response(new Uint8Array(4));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('les PDF des vignettes se referment, ceux des carnets restent ouverts', async () => {
  for (const id of ['carnet-1.pdf', 'carnet-2.pdf', 'carnet-3.pdf']) await pdfDocument(id);
  const notebooks = opened.splice(0);
  for (const id of ['a.pdf', 'b.pdf', 'c.pdf', 'd.pdf'])
    expect(await pdfThumbnail(id, () => true)).toMatch(/^data:/);
  expect(opened.map((doc) => doc.destroyed)).toEqual([true, true, true, true]);
  expect(notebooks.map((doc) => doc.destroyed)).toEqual([false, false, false]);
  expect(knownPdfThumbnail('a.pdf')).toMatch(/^data:/);
});

it('trop gros d’après sa taille réelle, ou carte sortie de l’écran : le fichier n’est pas lu', async () => {
  size = MAX_THUMBNAIL_PDF + 1;
  expect(await pdfThumbnail('gros.pdf', () => true)).toBeNull();
  size = 1000;
  expect(await pdfThumbnail('loin.pdf', () => false)).toBeNull();
  expect(read).not.toHaveBeenCalled();
});
