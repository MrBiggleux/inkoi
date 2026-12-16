// Décorations dans le PDF d'un carnet (#664), avec et sans PDF de fond : le fichier produit par
// `exportPage`, relu par pdf-lib. Une image transparente y est écrite en couleurs opaques et masque
// d'opacité (pdfkit ne décompresse alors aucun PNG, ce qu'il ferait dans un Worker que la CSP
// refuse) ; une image posée plusieurs fois n'y est écrite qu'une fois.
//
// jsdom n'a pas de canevas : `rasterPixels`, le seul appel qui en a besoin, est remplacé par des
// pixels calculés. Le rendu réel est comparé à l'écran hors du dépôt (voir la PR).
import { unzlibSync } from 'fflate';
import { PDFDocument, PDFName, PDFRawStream, type PDFDict } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import type { NotebookContent } from '@/lib/types';
import { decorPointWidths, pdfDecorImages, svgSize } from './decorImages';
import { fullPage } from './fullPage';
import { exportPage } from './index';
import { printPixels, splitAlpha } from './pdfImages';
import { makePage } from './test-fixtures';
import {
  BADGE_REF,
  BADGE_SVG,
  DECORATED,
  LOST_REF,
  STICKER,
  STICKER_PNG,
  STICKER_REF,
  STICKER_RGBA,
} from './test-fixtures/decorations';
import { line } from './test-fixtures/notebookExports';

vi.mock('@/lib/useAttachmentUrl', () => ({
  resolveAttachmentUrl: async (id: string) => `asset://localhost/attachments/${id}`,
}));

/** Canevas de l'essai : l'autocollant à sa taille, le SVG en aplat opaque. `null` : pas de canevas. */
const canvas = { available: true, asked: [] as { svg: boolean; width: number; height: number }[] };
vi.mock('./decorRaster', () => ({
  decodedSize: async () => null,
  rasterPixels: async (src: string, width: number, height: number) => {
    if (!canvas.available) return null;
    const svg = src.startsWith('data:image/svg+xml');
    canvas.asked.push({ svg, width, height });
    if (!svg) return new Uint8ClampedArray(STICKER_RGBA);
    return new Uint8ClampedArray(width * height * 4).map((_, i) => [46, 125, 85, 255][i % 4]);
  },
}));

// Le PDF d'origine du carnet annoté : une page A4.
vi.mock('@/features/ink/pdfDocument', () => ({
  attachmentBytes: async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595.28, 841.89]).drawText('Semaine 51');
    return doc.save();
  },
}));

beforeEach(() => {
  canvas.available = true;
  canvas.asked.length = 0;
  const files = new Map<string, Blob>([
    [STICKER_REF, new Blob([STICKER_PNG as Uint8Array<ArrayBuffer>], { type: 'image/png' })],
    [BADGE_REF, new Blob([BADGE_SVG], { type: 'image/svg+xml' })],
  ]);
  vi.stubGlobal('fetch', async (url: string) => {
    const blob = files.get(url.slice(url.lastIndexOf('/') + 1));
    return blob
      ? { ok: true, blob: async () => blob }
      : { ok: false, status: 404, blob: async () => new Blob(['introuvable']) };
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Images écrites dans un PDF : une par objet, quel que soit le nombre de fois où elle est posée. */
function imagesOf(doc: PDFDocument): { width: number; height: number; gray: boolean }[] {
  const found = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const dict: PDFDict = object.dict;
    if (dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue;
    found.push({
      width: Number(dict.get(PDFName.of('Width'))?.toString()),
      height: Number(dict.get(PDFName.of('Height'))?.toString()),
      gray: dict.get(PDFName.of('ColorSpace')) === PDFName.of('DeviceGray'),
    });
  }
  return found.sort((a, b) => a.width - b.width || Number(a.gray) - Number(b.gray));
}

const exported = async (content: NotebookContent) => {
  const result = await exportPage(makePage('notebook', content, 'Agenda'), 'pdf');
  const doc = await PDFDocument.load(new Uint8Array(await result.data.arrayBuffer()));
  return { result, doc };
};

/** Taille de l'image du SVG dans le PDF : 200 unités sur la page en paysage, à 200 ppp. */
const BADGE_PIXELS = printPixels((200 * 841.89) / 1000);

const ANNOTATED: NotebookContent = {
  ...DECORATED,
  pages: DECORATED.pages.map((page, i) =>
    i ? page : { ...page, pdf: { ref: 'plan.pdf', page: 1, width: 595.28, height: 841.89 } },
  ),
};

describe('décorations dans le PDF d’un carnet', () => {
  for (const [name, content] of [
    ['sans PDF de fond', DECORATED],
    ['avec un PDF de fond (carnet annoté)', ANNOTATED],
  ] as const)
    it(
      `${name} : une image posée trois fois n’est écrite qu’une fois`,
      { timeout: 30_000 },
      async () => {
        const { result, doc } = await exported(content);
        expect(doc.getPageCount()).toBe(2);
        expect(doc.getPage(1).getSize().width).toBeCloseTo(841.89, 1);
        // L'autocollant (posé trois fois, sur deux pages) : ses couleurs et son masque. Le SVG
        // (opaque ici) : une image. Rien de plus, rien en double.
        expect(imagesOf(doc)).toEqual([
          { ...STICKER, gray: false },
          { ...STICKER, gray: true },
          { width: BADGE_PIXELS, height: BADGE_PIXELS / 2, gray: false },
        ]);
        // L'image perdue manque, et l'export le dit.
        expect(result.missingDecorations).toBe(1);
      },
    );

  it('chaque image est redessinée une fois, à la taille de sa plus grande pose', async () => {
    await exported(DECORATED);
    expect(canvas.asked).toEqual([
      // Jamais agrandie au-delà de ses pixels.
      { svg: false, ...STICKER },
      // Un SVG n'a pas de pixels à lui : la résolution d'impression de sa place.
      { svg: true, width: BADGE_PIXELS, height: BADGE_PIXELS / 2 },
    ]);
  });

  it(
    'sans canevas : l’export se fait, sans les images, et il le dit',
    { timeout: 30_000 },
    async () => {
      canvas.available = false;
      const { result, doc } = await exported(DECORATED);
      expect(doc.getPageCount()).toBe(2);
      expect(imagesOf(doc)).toEqual([]);
      expect(result.missingDecorations).toBe(5);
    },
  );

  it('aucune pièce jointe lisible : l’export se fait', { timeout: 30_000 }, async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('réseau');
    });
    const { result, doc } = await exported(ANNOTATED);
    expect(doc.getPageCount()).toBe(2);
    expect(result.missingDecorations).toBe(5);
  });

  it('carnet ouvert par l’interface (allégé) : les pages suivantes sortent entières', async () => {
    // L'interface ne reçoit pas les tracés des pages autres que la première (`strokeCount`) :
    // tout export passe par `fullPage`, qui les relit. Les décorations, elles, voyagent.
    const light = {
      ...DECORATED,
      pages: DECORATED.pages.map(({ strokes, ...page }, i) =>
        i ? { ...page, strokeCount: strokes!.length } : { ...page, strokes },
      ),
    };
    vi.spyOn(backend, 'getNotebookPages').mockResolvedValue({ p2: [line('s2', 100, 600, 500)] });
    const full = await fullPage(makePage('notebook', light, 'Agenda'));
    const svg = new DOMParser().parseFromString(
      await (await exportPage(full, 'svg')).data.text(),
      'image/svg+xml',
    );
    const second = svg.querySelectorAll('g.decor')[1].parentElement!;
    expect(second.querySelectorAll('g.ink > path')).toHaveLength(1);
    expect(second.querySelectorAll('g.decor > g')).toHaveLength(3);
  });
});

/** Échantillons d'un PNG écrit par `encodeRgbPng` ou `encodeGrayPng` (8 bits, filtre « Sub »). */
function samples(dataUrl: string, channels: number): number[] {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const [width, height] = [view.getUint32(16), view.getUint32(20)];
  expect(bytes[25]).toBe(channels === 1 ? 0 : 2);
  const length = view.getUint32(33);
  const raw = unzlibSync(bytes.subarray(41, 41 + length));
  const out: number[] = [];
  for (let y = 0; y < height; y++) {
    const row = y * (width * channels + 1);
    expect(raw[row]).toBe(1);
    for (let i = 0; i < width * channels; i++)
      out.push((raw[row + 1 + i] + (i >= channels ? out[out.length - channels] : 0)) & 0xff);
  }
  return out;
}

describe('image transparente prête pour pdfmake', () => {
  it('couleurs opaques et masque d’opacité, sans perte', () => {
    const { color, alpha } = splitAlpha(STICKER_RGBA, STICKER.width, STICKER.height);
    const want = [...STICKER_RGBA];
    expect(samples(alpha!, 1)).toEqual(want.filter((_, i) => i % 4 === 3));
    // Les couleurs des pixels visibles sont gardées telles quelles.
    const rgb = samples(color, 3);
    for (let p = 0; p < STICKER.width * STICKER.height; p++)
      if (want[p * 4 + 3])
        expect(rgb.slice(p * 3, p * 3 + 3)).toEqual(want.slice(p * 4, p * 4 + 3));
  });

  it('un pixel transparent prend la couleur de ses voisins visibles (pas de bord assombri)', () => {
    // Deux pixels : un transparent (noir, comme le rend un canevas), un rouge opaque.
    const { color } = splitAlpha(Uint8Array.from([0, 0, 0, 0, 220, 30, 60, 255]), 2, 1);
    expect(samples(color, 3)).toEqual([220, 30, 60, 220, 30, 60]);
  });

  it('image opaque : pas de masque', () => {
    const opaque = Uint8Array.from([220, 30, 60, 255, 10, 20, 30, 255]);
    expect(splitAlpha(opaque, 2, 1).alpha).toBeUndefined();
  });
});

describe('images des décorations d’un PDF', () => {
  it('largeur utile : la plus grande pose de chaque image, en points de sa page', () => {
    const widths = decorPointWidths(DECORATED);
    // 300 unités sur la page en paysage (841,89 points pour 1 000 unités).
    expect(widths.get(STICKER_REF)).toBeCloseTo(252.57, 1);
    expect(widths.get(BADGE_REF)).toBeCloseTo(168.38, 1);
    expect(widths.get(LOST_REF)).toBeCloseTo(168.38, 1);
    // Une pose plus petite, plus loin dans le carnet, ne réduit pas l'image des autres.
    const smaller = {
      ...DECORATED,
      pages: [...DECORATED.pages, { id: 'p3', decorations: [DECORATED.pages[0].decorations![5]] }],
    };
    expect(decorPointWidths(smaller).get(STICKER_REF)).toBeCloseTo(252.57, 1);
  });

  it('une image qui n’est posée nulle part n’est pas préparée', async () => {
    const images = new Map([
      ['ailleurs.png', { href: 'data:image/png;base64,AA', width: 8, height: 4 }],
    ]);
    expect((await pdfDecorImages(images, new Map())).size).toBe(0);
  });

  it('taille d’un SVG : ses attributs, sinon son `viewBox`', () => {
    expect(svgSize(BADGE_SVG)).toEqual({ width: 40, height: 20 });
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg" width="30px" height="12"/>')).toEqual({
      width: 30,
      height: 12,
    });
    expect(svgSize('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBeNull();
    expect(svgSize('<html/>')).toBeNull();
  });
});
