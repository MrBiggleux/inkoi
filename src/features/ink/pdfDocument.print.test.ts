// Page PDF rendue pour l'impression d'un carnet (#669, `pdfPagePrintBlob`) : la surface du
// canevas est bornée (`MAX_PRINT_PIXELS`), le rendu se fait « pour l'impression », et le canevas
// comme la page de pdf.js sont rendus, que le rendu aboutisse ou non. pdf.js est remplacé par un
// faux document ; le vrai rendu est mesuré par `scripts/impression-carnet.mjs`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pdfjs = vi.hoisted(() => ({ getDocument: vi.fn() }));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  GlobalWorkerOptions: {},
  getDocument: pdfjs.getDocument,
}));
vi.mock('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url', () => ({ default: 'pdf.worker.mjs' }));
vi.mock('@/lib/attachments', () => ({ attachmentUrl: async (ref: string) => `att://${ref}` }));

import type { PdfBackground } from './pdfBackground';

const A4 = { width: 595.28, height: 841.89 };
const bg: PdfBackground = { ref: 'plan.pdf', page: 1, ...A4 };

/** Ce que le faux pdf.js a vu : le canevas au moment du rendu, et les options passées. */
interface Seen {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  intent?: string;
}

let seen: Seen[];
let renderFails: boolean;
let cleanup: ReturnType<typeof vi.fn>;
let blob: Blob | null;
let pdf: typeof import('./pdfDocument');

beforeEach(async () => {
  vi.resetModules();
  seen = [];
  renderFails = false;
  blob = new Blob(['jpeg'], { type: 'image/jpeg' });
  cleanup = vi.fn();
  const page = {
    getViewport: ({ scale }: { scale: number }) => ({
      width: A4.width * scale,
      height: A4.height * scale,
    }),
    render: ({ canvas, intent }: { canvas: HTMLCanvasElement; intent?: string }) => {
      seen.push({ canvas, width: canvas.width, height: canvas.height, intent });
      return {
        promise: renderFails ? Promise.reject(new Error('page illisible')) : Promise.resolve(),
      };
    },
    cleanup,
  };
  const doc = { numPages: 1, getPage: vi.fn(async () => page), loadingTask: { destroy: vi.fn() } };
  pdfjs.getDocument.mockReset();
  pdfjs.getDocument.mockImplementation(() => ({ promise: Promise.resolve(doc) }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })),
  );
  // jsdom n'encode pas d'image : le canevas rend le `Blob` choisi par l'essai.
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (callback) {
    callback(blob);
  });
  pdf = await import('./pdfDocument');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('page PDF rendue pour l’impression', () => {
  it('à la largeur demandée, rendue « pour l’impression »', async () => {
    expect(await pdf.pdfPagePrintBlob(bg, 2480)).toBe(blob);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      width: 2480,
      height: Math.floor((2480 * A4.height) / A4.width),
    });
    // Drapeaux d'impression des annotations suivis, et pas de `requestAnimationFrame`.
    expect(seen[0].intent).toBe('print');
  });

  it('la surface du canevas est bornée, les proportions gardées', async () => {
    // 5 000 pixels de large : 35 millions de pixels demandés.
    await pdf.pdfPagePrintBlob(bg, 5000);
    const { width, height } = seen[0];
    expect(width * height).toBeLessThanOrEqual(pdf.MAX_PRINT_PIXELS);
    expect(width * height).toBeGreaterThan(pdf.MAX_PRINT_PIXELS * 0.99);
    expect(height / width).toBeCloseTo(A4.height / A4.width, 2);
  });

  it('le canevas est vidé et la page libérée après le rendu', async () => {
    await pdf.pdfPagePrintBlob(bg, 2480);
    expect(seen[0].canvas.width).toBe(0);
    expect(seen[0].canvas.height).toBe(0);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('un rendu qui échoue vide aussi le canevas et libère la page', async () => {
    renderFails = true;
    await expect(pdf.pdfPagePrintBlob(bg, 2480)).rejects.toThrow('page illisible');
    expect(seen[0].canvas.width).toBe(0);
    expect(seen[0].canvas.height).toBe(0);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('une image qui ne s’encode pas est une page illisible, et tout est rendu', async () => {
    blob = null;
    await expect(pdf.pdfPagePrintBlob(bg, 2480)).rejects.toBeInstanceOf(pdf.PdfUnreadable);
    expect(seen[0].canvas.width).toBe(0);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
