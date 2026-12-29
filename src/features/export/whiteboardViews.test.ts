// Blocs « Tableau blanc » dans les exports d'un document (ADR 0023, lot W1.7) : l'aperçu du cadre
// dans chaque format et à l'impression, une phrase quand il n'y en a pas, et le compte de ce qui
// manque, que l'interface dit (`reportMissing`). jsdom n'a pas de canevas : le PNG de l'aperçu est
// remplacé par un petit PNG vrai, que Word et pdfmake savent intégrer.
import { unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { CANVAS_PROBE } from '@/features/theme/contentColors';
import { partHtml } from '@/features/book/partHtml';
import { excerptOf } from '@/features/editor/pagePreview';
import { reportMissing } from './decorNotice';
import { exportPage } from './index';
import { docToMarkdown } from './markdown';
import { printableHtml } from './print';
import type { PMNode } from './prosemirror';
import { makePage } from './test-fixtures';
import { withPageBoardViews, withWhiteboardViews } from './whiteboardViews';

/** PNG de 2 × 2 pixels, opaque (RVB). */
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM8UWHDwMDAxMDAwMDAAAAShgGAk/JDYAAAAABJRU5ErkJggg==';
const PNG_URL = `data:image/png;base64,${PNG_BASE64}`;
const PNG_BYTES = Uint8Array.from(atob(PNG_BASE64), (c) => c.charCodeAt(0));

/** Tailles des canevas encodés : un par image rendue. */
const encoded: [number, number][] = [];

beforeEach(() => {
  encoded.length = 0;
  useToasts.setState({ toasts: [] });
  const ctx = new Proxy(
    {},
    {
      get: (_, key: string) =>
        key === 'measureText'
          ? (text: string) => ({ width: text.length * 7 })
          : () => ({ data: new Uint8ClampedArray([...CANVAS_PROBE.rgb, 255]) }),
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    encoded.push([this.width, this.height]);
    return PNG_URL;
  });
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      roundRect() {}
    },
  );
  // Un vrai `fetch` d'une adresse `data:` rend, sous Node 22, un `Blob` que jsdom refuse.
  vi.stubGlobal('fetch', async (url: string) => ({
    ok: url.startsWith('data:'),
    blob: async () => new Blob([PNG_BYTES], { type: 'image/png' }),
    arrayBuffer: async () => PNG_BYTES.buffer,
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const p = (value: string): PMNode => ({
  type: 'paragraph',
  content: [{ type: 'text', text: value }],
});
const view = (pageId: string | null, frameId: string | null = null): PMNode => ({
  type: 'whiteboardView',
  attrs: { pageId, frameId },
});
const doc = (...content: PMNode[]): PMNode => ({ type: 'doc', content });

async function board(extra: Record<string, unknown>[] = []) {
  const page = await backend.createPage({ parentId: null, title: 'Atelier', kind: 'whiteboard' });
  await backend.updatePage(page.id, {
    content: {
      schema: 1,
      background: 'grid',
      items: [
        { id: 'f', type: 'frame', z: 'a', x: 0, y: 0, width: 420, height: 300, title: 'Idées' },
        { id: 'n', type: 'note', z: 'b', x: 20, y: 20, width: 120, height: 80, text: 'secret' },
        ...extra,
      ],
    },
  });
  return page.id;
}

describe('l’aperçu dans chaque format du document', () => {
  it('Markdown : l’image, puis sa légende ; aucun texte du tableau', async () => {
    const id = await board();
    const result = await exportPage(
      makePage('document', doc(p('Avant'), view(id, 'f'), p('Après'))),
      'markdown',
    );
    const text = await result.data.text();
    expect(text).toContain(`](${PNG_URL}`);
    expect(text).toContain('Tableau blanc « Atelier », cadre « Idées »');
    expect(text.indexOf('Avant')).toBeLessThan(text.indexOf(PNG_URL));
    expect(text.indexOf(PNG_URL)).toBeLessThan(text.indexOf('Après'));
    expect(text).not.toContain('secret');
    expect(result.missingBoardViews).toBe(0);
    expect(result.missingImages).toBe(0);
  });

  it('HTML et impression : l’image et sa légende', async () => {
    const id = await board();
    const page = makePage('document', doc(view(id, 'f'), view(id)));
    const html = await (await exportPage(page, 'html')).data.text();
    const printed = await printableHtml(page);
    for (const text of [html, printed.html]) {
      expect(text.split(PNG_URL)).toHaveLength(3);
      expect(text).toContain('Tableau blanc « Atelier », cadre « Idées »');
      // Le tableau entier : son titre seul.
      expect(text).toContain('Tableau blanc « Atelier »<');
    }
    expect(printed.missingBoardViews).toBeUndefined();
  });

  it('Word et PDF : l’image est dans le fichier', async () => {
    const id = await board();
    const page = makePage('document', doc(view(id, 'f')));
    const docx = await exportPage(page, 'docx');
    const files = unzipSync(new Uint8Array(await docx.data.arrayBuffer()));
    const media = Object.keys(files).filter((name) => name.startsWith('word/media/'));
    expect(media).toHaveLength(1);
    expect([...files[media[0]]]).toEqual([...PNG_BYTES]);
    const pdf = await exportPage(page, 'pdf');
    expect(pdf.missingBoardViews).toBe(0);
    expect(await pdf.data.text()).toContain('/Subtype /Image');
  });

  it('PDF : le PNG d’un vrai canevas, transparent, est aplati au lieu de finir en lien', async () => {
    // Un canevas encode toujours un canal alpha (type 6) : pdfmake ne l'intègre pas tel quel.
    const rgba = Uint8Array.from(PNG_BYTES);
    rgba[25] = 6;
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      `data:image/png;base64,${btoa(String.fromCharCode(...rgba))}`,
    );
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 2;
        naturalHeight = 2;
        async decode() {}
      },
    );
    const id = await board();
    const pdf = await exportPage(makePage('document', doc(view(id, 'f'))), 'pdf');
    expect(await pdf.data.text()).toContain('/Subtype /Image');
  });

  it('dans une colonne et un bloc dépliant fermé : il sort aussi', async () => {
    const id = await board();
    const nested = doc(
      { type: 'columns', content: [{ type: 'column', content: [view(id, 'f')] }] },
      {
        type: 'details',
        attrs: { open: false },
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Titre' }] },
          { type: 'detailsContent', content: [view(id)] },
        ],
      },
    );
    const text = await (await exportPage(makePage('document', nested), 'html')).data.text();
    expect(text.split(PNG_URL)).toHaveLength(3);
  });

  it('un cadre cité trois fois n’est rendu qu’une fois, à deux pixels par unité au plus', async () => {
    const id = await board([
      { id: 'grand', type: 'frame', z: 'c', x: 3000, y: 0, width: 6000, height: 3000, title: '' },
    ]);
    await withWhiteboardViews(doc(view(id, 'f'), view(id, 'f'), view(id, 'f'), view(id, 'grand')));
    expect(encoded).toHaveLength(2);
    expect(encoded[0][0]).toBe(840);
    // Un grand cadre : la résolution d'une page imprimée, pas davantage.
    expect(encoded[1][0]).toBe(2400);
  });
});

describe('la taille de l’image dans la page', () => {
  /** Largeur (en % de la colonne) et proportions données à l'image d'un cadre. */
  const sized = async (width: number, height: number) => {
    const id = await board([
      { id: 'c', type: 'frame', z: 'c', x: 3000, y: 0, width, height, title: '' },
    ]);
    const { content } = await withWhiteboardViews(doc(view(id, 'c')));
    return content.content![0].attrs as { width: number; ratio: number };
  };

  it('un petit cadre garde sa taille, un grand prend la colonne', async () => {
    expect(await sized(420, 300)).toMatchObject({ width: 60, ratio: 300 / 420 });
    expect((await sized(80, 60)).width).toBe(30);
    expect((await sized(3000, 1500)).width).toBe(100);
  });

  it('un cadre haut est rétréci : il tient dans une page A4 avec sa légende', async () => {
    for (const [width, height] of [
      [700, 2000],
      [700, 1100],
      [200, 1200],
      [420, 5000],
    ]) {
      const image = await sized(width, height);
      // Colonne de 174 mm, page de 261 mm (impression) ; le PDF et Word laissent autant.
      expect(174 * (image.width / 100) * image.ratio).toBeLessThan(235);
      expect(image.width).toBeGreaterThanOrEqual(10);
    }
    expect((await sized(700, 2000)).width).toBe(45);
  });
});

describe('un tableau trop chargé pour l’aperçu à l’écran', () => {
  it('sort quand même dans le fichier', async () => {
    const id = await board(
      Array.from({ length: 6100 }, (_, i) => ({
        id: `s${i}`,
        type: 'stroke',
        z: `c${i}`,
        tool: 'pen',
        color: 'currentColor',
        size: 2,
        points: [
          { x: 10 + (i % 300), y: 10, p: 0.5 },
          { x: 14 + (i % 300), y: 14, p: 0.5 },
        ],
      })),
    );
    const views = await withWhiteboardViews(doc(view(id, 'f')));
    expect(views.missingViews).toBe(0);
    expect(views.content.content![0]).toMatchObject({ type: 'image', attrs: { src: PNG_URL } });
  });
});

describe('ce qui manque', () => {
  it('tableau supprimé, cadre absent : le fichier sort, une phrase à la place, et on le dit', async () => {
    const id = await board();
    const result = await exportPage(
      makePage('document', doc(p('Avant'), view('disparu', 'f'), view(id, 'parti'), view(null))),
      'markdown',
    );
    const text = await result.data.text();
    expect(text).toContain('Avant');
    expect(text).toContain('Tableau introuvable');
    expect(text).toContain('Ce cadre n’existe plus dans le tableau.');
    // Un bloc sans tableau choisi n'a rien à montrer : il ne compte pas parmi ce qui manque.
    expect(result.missingBoardViews).toBe(2);
    reportMissing(result);
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toEqual([
      '2 aperçus de tableau blanc n’ont pas pu être rendus : une phrase le dit à leur place dans le fichier.',
    ]);
  });

  it('rendu impossible : une phrase à la place, le reste du fichier sort', async () => {
    const id = await board();
    vi.spyOn(backend, 'getWhiteboardRegions').mockRejectedValue(new Error('disque occupé'));
    const result = await exportPage(
      makePage('document', doc(p('Avant'), view(id, 'f'), p('Après'))),
      'markdown',
    );
    const text = await result.data.text();
    expect(text).toContain('Avant');
    expect(text).toContain('Après');
    expect(text).toContain(t('editor.whiteboardBlock.issues.unreadable'));
    expect(result.missingBoardViews).toBe(1);
  });

  it('image du tableau absente : l’aperçu sort, et l’interface le dit', async () => {
    const id = await board([
      { id: 'i', type: 'image', z: 'c', ref: 'absente.png', x: 40, y: 40, width: 80, ratio: 1 },
    ]);
    const result = await exportPage(makePage('document', doc(view(id, 'f'))), 'html');
    expect(await result.data.text()).toContain(PNG_URL);
    expect([result.missingImages, result.missingBoardViews]).toEqual([1, 0]);
    reportMissing(result);
    expect(useToasts.getState().toasts).toHaveLength(1);
    const printed = await printableHtml(makePage('document', doc(view(id, 'f'))));
    expect(printed.missingImages).toBe(1);
  });

  it('annulé : l’export s’arrête, il ne sort pas à moitié', async () => {
    const id = await board();
    const stop = new AbortController();
    stop.abort();
    await expect(withWhiteboardViews(doc(view(id, 'f')), stop.signal)).rejects.toBeDefined();
  });
});

describe('sans bloc tableau blanc', () => {
  it('rien n’est lu, le contenu est rendu tel quel', async () => {
    const page = vi.spyOn(backend, 'getPage');
    const content = doc(p('Rien ici'));
    expect((await withWhiteboardViews(content)).content).toBe(content);
    expect(page).not.toHaveBeenCalled();
  });

  it('fiches d’une base imprimée : leurs blocs portent aussi leur image', async () => {
    const id = await board();
    const base = makePage('database', {
      properties: [],
      views: [],
      rows: [
        { id: 'r1', cells: {}, content: doc(p('Rien')) },
        { id: 'r2', cells: {}, content: doc(view(id, 'f')) },
      ],
    });
    const { content } = await withPageBoardViews(base);
    const rows = (content.content as unknown as { rows: { content: PMNode }[] }).rows;
    expect(rows[0]).toBe((base.content as { rows: unknown[] }).rows[0]);
    expect(rows[1].content.content![0]).toMatchObject({ type: 'image', attrs: { src: PNG_URL } });
  });
});

describe('lu sans export', () => {
  it('liseuse d’un livre : la partie montre l’image du cadre', async () => {
    const id = await board();
    const part = await backend.createPage({ parentId: null, title: 'Partie', kind: 'document' });
    await backend.updatePage(part.id, { content: doc(view(id, 'f')) as never });
    expect(await partHtml(part.id, 0)).toContain(PNG_URL);
  });

  it('extrait et texte de l’assistant : un repère, ni panne à tort ni contenu du tableau', () => {
    const content = doc(view('t', 'f'));
    expect(excerptOf(content)).toBe(t('exporting.whiteboardView.placeholder'));
    const markdown = docToMarkdown('Page', content);
    expect(markdown).toContain(t('exporting.whiteboardView.placeholder'));
    expect(markdown).not.toContain(t('editor.whiteboardBlock.issues.unreadable'));
  });
});
