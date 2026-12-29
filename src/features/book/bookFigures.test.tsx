// Tableaux blancs et diagrammes d'un livre exporté (#700) : l'interface les rend et les envoie au
// cœur, une seule fois ; ce qui ne peut pas être rendu devient une phrase, dite dans la fenêtre.
// jsdom n'a pas de canevas : le PNG est remplacé par une adresse reconnaissable.
import { readdirSync, readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGES, t } from '@/i18n';
import { backend, BackendError, type BookExportRequest, type BookFigure } from '@/lib/backend';
import type { Page } from '@/lib/types';
import * as files from '@/lib/files';
import { diagramNodeSvg } from '@/features/diagram/svg';
import * as views from '@/features/export/whiteboardViews';
import { CANVAS_PROBE, PRINT } from '@/features/theme/contentColors';
import { fr } from '@/i18n/locales/fr';
import { useLanguageStore } from '@/store/language';
import { useBookReader } from '@/store/bookReader';
import { useLibrary } from '@/store/library';
import { useToasts } from '@/store/toasts';
import { BookExportDialog } from './BookExportDialog';
import { BookReader } from './BookReader';
import { bookTexts } from './bookTexts';
import { renderBookFigures } from './figures';
import { partHtml } from './partHtml';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = 'data:image/png;base64,AAAA';
/** Couleurs de fond posées et tailles des canevas encodés. */
let fills: unknown[] = [];
let encoded: [number, number][] = [];

beforeEach(() => {
  fills = [];
  encoded = [];
  useToasts.setState({ toasts: [] });
  const ctx = new Proxy(
    {},
    {
      get: (_, key: string) =>
        key === 'measureText'
          ? (text: string) => ({ width: text.length * 7 })
          : () => ({ data: new Uint8ClampedArray([...CANVAS_PROBE.rgb, 255]) }),
      set: (_, key, value) => {
        if (key === 'fillStyle') fills.push(value);
        return true;
      },
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    encoded.push([this.width, this.height]);
    return PNG;
  });
  vi.stubGlobal(
    'Path2D',
    class {
      rect() {}
      roundRect() {}
    },
  );
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = 200;
      naturalHeight = 100;
      async decode() {}
    },
  );
});
afterEach(() => {
  useLanguageStore.setState({ language: 'fr' });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const diagram = (text: string) => ({
  type: 'diagram',
  attrs: {
    diagram: {
      schema: 1,
      mode: 'flow',
      nodes: [{ id: 'a', shape: 'rect', x: 0, y: 0, width: 160, height: 60, text }],
      edges: [],
    },
  },
});
const view = (pageId: string, frameId: string | null = null) => ({
  type: 'whiteboardView',
  attrs: { pageId, frameId },
});

/** Un tableau d'un cadre, avec `lost` images dont la pièce jointe manque. */
async function board(lost = 0) {
  const page = await backend.createPage({ parentId: null, title: 'Atelier', kind: 'whiteboard' });
  await backend.writeWhiteboard(page.id, {
    items: [
      { id: 'f', type: 'frame', z: 'a', x: 0, y: 0, width: 400, height: 300, title: 'Idées' },
      ...Array.from({ length: lost }, (_, n) => ({
        id: `i${n}`,
        type: 'image',
        z: `b${n}`,
        ref: `absente-${n}.png`,
        x: 20 + 100 * n,
        y: 20,
        width: 80,
        ratio: 1,
      })),
    ],
  } as never);
  return page.id;
}

async function bookOf(...content: unknown[]): Promise<Page> {
  const book = await backend.createPage({ parentId: null, title: 'Le Phare', kind: 'book' });
  const part = await backend.createPage({ parentId: book.id, title: 'Un', kind: 'document' });
  await backend.updatePage(part.id, { content: { type: 'doc', content } as never });
  return backend.getPage(book.id);
}

const STROKE = {
  id: 't',
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x: 10, y: 10, p: 0.5 },
    { x: 80, y: 60, p: 0.5 },
  ],
};
const drawing = (strokes: unknown[], height = 360) => ({
  type: 'drawing',
  attrs: { strokes, height, paper: 'blank' },
});
const cite = (pageId: string, blockId: string, mode = 'quote') => ({
  type: 'blockRef',
  attrs: { pageId, blockId, mode },
});

/** Une page « Carnet » dont l'encadré cité porte un dessin et un diagramme, et une entrée verrouillée. */
async function sources() {
  const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
  const source = await backend.createPage({ parentId: null, title: 'Carnet', kind: 'document' });
  const cited = [text('Passage cité'), drawing([STROKE]), diagram('Départ')];
  const callout = { type: 'callout', attrs: { blockId: 'cadre' }, content: cited };
  await backend.updatePage(source.id, { content: { type: 'doc', content: [callout] } as never });
  const secret = await backend.createPage({ parentId: null, title: 'Mardi', kind: 'document' });
  const entry = { ...text('Secret'), attrs: { blockId: 'x' } };
  await backend.updatePage(secret.id, { content: { type: 'doc', content: [entry] } as never });
  const appearance = { journal: { date: '2026-12-28', locked: true } };
  await backend.updatePageMeta(secret.id, { appearance } as never);
  useLibrary.setState({
    metas: new Map([[secret.id, await backend.getPageMeta(secret.id)]]),
  });
  return { source: source.id, secret: secret.id };
}

const render = async (figures: BookFigure[]) =>
  renderBookFigures(figures, new AbortController().signal);

describe('rendu des figures', () => {
  it('un tableau et un diagramme deviennent des images, avec leur légende et leur largeur', async () => {
    const book = await bookOf(view(await board(), 'f'), diagram('Départ'), diagram('Départ'));
    const list = await backend.bookFigures(book.id);
    expect(list.map((f) => [f.block.type, f.count, f.parts])).toEqual([
      ['whiteboardView', 1, ['Un']],
      ['diagram', 2, ['Un']],
    ]);
    const { rendered, missing } = await render(list);
    expect(missing).toBe(0);
    expect(rendered[list[0].key]).toMatchObject({
      src: PNG,
      caption: t('exporting.whiteboardView.captionFrame', { board: 'Atelier', frame: 'Idées' }),
    });
    expect(rendered[list[0].key].ratio).toBeCloseTo(0.8, 0);
    expect(rendered[list[1].key]).toMatchObject({ src: PNG, alt: t('exporting.diagram') });
    // Le diagramme : agrandi pour l'impression, sur le papier et non sur du vide.
    expect(encoded.at(-1)).toEqual([600, 300]);
    fills = [];
    await render([list[1]]);
    expect(fills).toEqual([PRINT.paper]);
  });

  it('ce qui ne se rend pas devient une phrase, comptée par bloc ; un diagramme vide, rien', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
      throw new Error('canevas perdu');
    });
    const empty = {
      type: 'diagram',
      attrs: { diagram: { schema: 1, mode: 'flow', nodes: [], edges: [] } },
    };
    const list: BookFigure[] = [
      { key: 'parti', block: view('absent'), count: 2, parts: ['Un', 'Deux'] },
      { key: 'peint', block: diagram('Départ'), count: 1, parts: ['Deux'] },
      { key: 'vide', block: empty, count: 1, parts: ['Trois'] },
    ];
    const { rendered, missing, missingParts } = await render(list);
    expect(rendered.parti.src).toBeUndefined();
    expect(rendered.parti.text).toBe(t('pages.book.export.boardUnavailable.missing'));
    expect(rendered.peint).toEqual({ text: t('pages.book.export.diagramUnavailable') });
    expect(rendered.vide).toEqual({});
    expect([missing, missingParts]).toEqual([3, ['Un', 'Deux']]);
  });

  it('un dessin devient une image, sur le papier et à la largeur du texte (#709)', async () => {
    const book = await bookOf(
      drawing([STROKE], 500),
      { type: 'columns', content: [{ type: 'column', content: [drawing([STROKE], 3000)] }] },
      drawing([]),
    );
    const list = await backend.bookFigures(book.id);
    expect(list.map((f) => f.block.type)).toEqual(['drawing', 'drawing']);
    const { rendered, missing } = await render(list);
    expect(missing).toBe(0);
    expect(rendered[list[0].key]).toEqual({
      src: PNG,
      alt: t('exporting.drawing'),
      width: 100,
      ratio: 0.5,
    });
    expect(rendered[list[1].key].ratio).toBe(3);
    // Le côté le plus long fait 2 400 pixels (l'image simulée en fait 200 × 100).
    expect(encoded).toEqual([
      [480, 240],
      [160, 80],
    ]);
    expect(fills).toEqual([PRINT.paper, PRINT.paper]);
  });

  it('un dessin abîmé devient une phrase, sans arrêter le livre', async () => {
    const list = [
      { key: 'a', block: drawing([{ tool: 'pen' }]), count: 1, parts: ['Un'] },
      { key: 'b', block: drawing([]), count: 1, parts: ['Un'] },
    ];
    const { rendered, missing } = await render(list);
    expect(rendered).toEqual({ a: { text: t('pages.book.export.drawingUnavailable') }, b: {} });
    expect(missing).toBe(1);
  });

  it('un dessin et un diagramme d’un bloc cité sont rendus ; une citation sans bloc est dite', async () => {
    const { source, secret } = await sources();
    const book = await bookOf(
      cite(source, 'cadre'),
      cite(source, 'parti'),
      cite('absente', 'x'),
      cite(secret, 'x'),
    );
    const { rendered, missing } = await render(await backend.bookFigures(book.id));
    expect(Object.values(rendered).map((f) => f.src ?? f.text)).toEqual([
      PNG,
      PNG,
      t('pages.book.quoteIssues.block', { title: 'Carnet' }),
      t('pages.book.quoteIssues.page', { title: '' }),
      t('pages.book.quoteIssues.locked', { title: '' }),
    ]);
    expect(missing).toBe(3);
    expect(JSON.stringify(rendered)).not.toContain('Mardi');
  });

  it('un calcul reçoit son résultat ; une vue de base et un portfolio sont dits (#718)', async () => {
    const calc = (expr: string) => ({ type: 'calc', attrs: { expr } });
    const view = (type: string, pageId: string | null) => ({ type, attrs: { pageId } });
    const book = await bookOf(
      calc('2 + 3 * 4'),
      calc('1/8'),
      calc(' '),
      view('databaseView', 'b'),
      view('databaseView', null),
      view('portfolioView', 'p'),
    );
    const { rendered, missing, missingParts } = await render(await backend.bookFigures(book.id));
    const { viewUnavailable } = fr.pages.book.export;
    expect(Object.values(rendered)).toEqual([
      { result: '14' },
      { result: '0,125' },
      { text: viewUnavailable.databaseView },
      { text: viewUnavailable.portfolioView },
    ]);
    // Un calcul n'est pas un manque.
    expect([missing, missingParts]).toEqual([2, ['Un']]);
  });

  it('un diagramme illisible devient une phrase, sans arrêter le livre', async () => {
    const block = { type: 'diagram', attrs: { diagram: { schema: 99, nodes: 'abîmé' } } };
    const { rendered, missing } = await render([{ key: 'a', block, count: 1, parts: ['Un'] }]);
    expect(rendered.a).toEqual({ text: t('pages.book.export.diagramUnavailable') });
    expect(missing).toBe(1);
  });

  it('un diagramme garde ses proportions, à une largeur et une résolution bornées', async () => {
    const wide = (width: number, height: number) => {
      const block = diagram('x');
      Object.assign(block.attrs.diagram.nodes[0], { width, height });
      const { width: w, height: h } = diagramNodeSvg(block.attrs)!;
      return { block, w, h };
    };
    const drawn = async (width: number, height: number) => {
      const { block, w, h } = wide(width, height);
      encoded = [];
      const { rendered } = await render([{ key: 'a', block, count: 1, parts: [] }]);
      expect(rendered.a.ratio).toBeCloseTo(h / w, 6);
      // L'image simulée fait 200 × 100 : son agrandissement se lit dans le canevas.
      return { w, h, width: rendered.a.width, scale: encoded[0][0] / 200 };
    };
    const small = await drawn(60, 40);
    expect([small.width, small.scale]).toEqual([30, 3]);
    const middle = await drawn(350, 100);
    expect(middle.width).toBe(Math.round(middle.w / 7));
    expect(middle.width).toBeGreaterThan(30);
    expect(middle.width).toBeLessThan(100);
    const large = await drawn(4000, 200);
    expect(large.width).toBe(100);
    // 2 400 pixels de côté au plus, en largeur comme en hauteur.
    expect(large.scale * large.w).toBeCloseTo(2400, -2);
    const tall = await drawn(200, 4000);
    expect(tall.scale * tall.h).toBeCloseTo(2400, -2);
  });

  it('les images absentes de plusieurs tableaux sont comptées ensemble', async () => {
    const list: BookFigure[] = [];
    for (const images of [1, 2])
      list.push({
        key: `t${images}`,
        block: view(await board(images)),
        count: 1,
        parts: ['Un'],
      });
    const { missing, missingImages } = await render(list);
    expect([missing, missingImages]).toEqual([0, 3]);
  });

  it('annulé : le rendu s’arrête', async () => {
    const stop = new AbortController();
    stop.abort();
    const list = [{ key: 'a', block: diagram('x'), count: 1, parts: [] }];
    await expect(renderBookFigures(list, stop.signal)).rejects.toBeDefined();
    expect(encoded).toEqual([]);
  });
});

describe('liseuse', () => {
  it('montre un bloc cité, et dit celui qui manque sans rien montrer d’un journal verrouillé', async () => {
    const { source, secret } = await sources();
    const book = await bookOf(
      cite(source, 'cadre'),
      cite(source, 'cadre', 'synced'),
      cite(source, 'parti'),
      cite(secret, 'x'),
    );
    const [part] = (await backend.bookOutline(book.id)).parts;
    const html = await partHtml(part.id, 0);
    expect(html.match(/Passage cité/g)).toHaveLength(2);
    expect(html.match(/— Carnet/g)).toHaveLength(1);
    expect(html).toContain(t('pages.book.quoteIssues.block', { title: 'Carnet' }));
    expect(html).toContain(t('pages.book.quoteIssues.locked', { title: '' }));
    expect(html).not.toMatch(/Secret|Mardi/);
  });

  it('un passage disparu d’une page sans titre : la phrase la nomme quand même', async () => {
    const source = await backend.createPage({ parentId: null, title: '', kind: 'document' });
    const book = await bookOf(cite(source.id, 'parti'));
    const said = t('pages.book.quoteIssues.block', { title: t('common.untitled') });
    const [part] = (await backend.bookOutline(book.id)).parts;
    expect(await partHtml(part.id, 0)).toContain(said);
    // La même dans le livre exporté.
    const { rendered } = await render(await backend.bookFigures(book.id));
    expect(Object.values(rendered)).toEqual([{ text: said }]);
  });

  it('un dessin abîmé devient une phrase : le reste de la partie se lit', async () => {
    const after = { type: 'paragraph', content: [{ type: 'text', text: 'La suite' }] };
    const book = await bookOf(drawing([{ tool: 'pen', points: 'abîmé' }]), after);
    const [part] = (await backend.bookOutline(book.id)).parts;
    const html = await partHtml(part.id, 0);
    expect(html).toContain(t('pages.book.export.drawingUnavailable'));
    expect(html).toContain('La suite');
  });

  it('« − 100 % + » est un seul groupe, qui passe à la ligne entier', async () => {
    const book = await bookOf({ type: 'paragraph' });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      useBookReader.setState({ bookId: book.id });
      root.render(<BookReader />);
    });
    const button = (label: string) => document.querySelector(`button[aria-label="${label}"]`)!;
    const group = button(t('pages.book.reader.smaller')).parentElement!;
    expect(group.className).toBe('book-reader-sizes');
    expect(group.textContent).toContain('100 %');
    expect(button(t('pages.book.reader.larger')).parentElement).toBe(group);
    act(() => root.unmount());
    host.remove();
    useBookReader.setState({ bookId: null });
  });
});

describe('phrases imprimées dans le livre', () => {
  /** Signes d'une police TrueType : sa table `cmap`, au format 4 (plan de base d'Unicode). */
  function signsOf(file: Buffer): (code: number) => boolean {
    const tables = Array.from({ length: file.readUInt16BE(4) }, (_, i) => 12 + 16 * i);
    const cmap = file.readUInt32BE(
      tables.find((at) => file.toString('latin1', at, at + 4) === 'cmap')! + 8,
    );
    const sub = Array.from(
      { length: file.readUInt16BE(cmap + 2) },
      (_, i) => cmap + file.readUInt32BE(cmap + 8 + 8 * i),
    ).find((at) => file.readUInt16BE(at) === 4)!;
    const size = file.readUInt16BE(sub + 6);
    return (code) => {
      for (let at = sub + 14; at < sub + 14 + size; at += 2) {
        if (file.readUInt16BE(at) < code) continue;
        const start = at + size + 2;
        if (file.readUInt16BE(start) > code) return false;
        const offset = file.readUInt16BE(start + 2 * size);
        const delta = file.readUInt16BE(start + size);
        if (!offset) return ((code + delta) & 0xffff) !== 0;
        const glyph = start + 2 * size + offset + 2 * (code - file.readUInt16BE(start));
        return file.readUInt16BE(glyph) !== 0;
      }
      return false;
    };
  }
  const folder = 'crates/inkoi-book/fonts/';
  const fonts = readdirSync(folder)
    .filter((name) => name.endsWith('.ttf'))
    .map((name) => ({ name, has: signsOf(readFileSync(folder + name)) }));
  /**
   * Signes de `text` qui manquent à une police du livre : le PDF les prendrait dans une police du
   * système, ou montrerait un « ? » encadré, selon la machine.
   */
  const absent = (text: string) =>
    fonts.flatMap(({ name, has }) =>
      [...text].filter((sign) => !has(sign.codePointAt(0)!)).map((sign) => `${sign} : ${name}`),
    );

  it('la lecture des polices reconnaît un signe absent', () => {
    expect(fonts).toHaveLength(12);
    expect(absent('Čitač « déjà » — l’été')).toEqual([]);
    expect(absent('▭')).toHaveLength(12);
  });

  it('chaque raison a sa phrase, écrite avec les seuls signes des polices du livre', async () => {
    const expected = {
      missing: 'missing',
      trashed: 'missing',
      notBoard: 'missing',
      frameGone: 'frameGone',
      empty: 'empty',
      newer: 'unreadable',
      unreadable: 'unreadable',
      awaiting: 'unreadable',
      tooLarge: 'unreadable',
    } as const;
    expect(Object.keys(expected).sort()).toEqual(
      Object.keys(fr.editor.whiteboardBlock.issues).sort(),
    );
    for (const { code, messages } of LANGUAGES) {
      const { export: book } = messages.pages.book;
      useLanguageStore.setState({ language: code });
      for (const [issue, sentence] of Object.entries(expected)) {
        vi.spyOn(views, 'withWhiteboardViews').mockResolvedValueOnce({
          content: { type: 'doc', content: [{ type: 'whiteboardView', attrs: { issue } }] },
          missingImages: 0,
          missingViews: 1,
        });
        const { rendered } = await render([{ key: 'a', block: view('t'), count: 1, parts: [] }]);
        expect(rendered.a.text, `${code} : ${issue}`).toBe(book.boardUnavailable[sentence]);
      }
      const printed = [
        ...Object.values(book.boardUnavailable),
        book.diagramUnavailable,
        book.drawingUnavailable,
        ...Object.values(messages.pages.book.quoteIssues),
        ...Object.values(book.viewUnavailable),
        // Mots du livre (#718), et signes que le cœur ajoute aux dates, quantités et cartes.
        JSON.stringify(bookTexts(code)),
        '½¼¾–—·#/@=',
      ];
      for (const text of printed) expect(absent(text), text).toEqual([]);
    }
  });
});

describe('fenêtre d’export', () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  /** Laisse React rendre entre deux regards : un `act` par attente, jamais deux à la fois. */
  const settle = async (ready: () => boolean) => {
    for (let i = 0; i < 100 && !ready(); i++)
      await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(ready()).toBe(true);
  };
  /** Images qui ne se décodent qu'une à une, sur demande : le rendu s'arrête entre deux figures. */
  const slowImages = () => {
    const queue: (() => void)[] = [];
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 200;
        naturalHeight = 100;
        decode = () => new Promise<void>((resolve) => queue.push(resolve));
      },
    );
    return { waiting: () => queue.length, next: () => queue.shift()?.() };
  };
  const preview = () =>
    vi.spyOn(backend, 'bookPreview').mockResolvedValue({ pages: 3, svg: ['<svg/>'] });
  const open = (page: Page) => act(() => root.render(<BookExportDialog page={page} />));
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.includes(label) || b.getAttribute('aria-label') === label,
    )!;
  const shown = () => document.querySelectorAll('.book-export-pages img').length > 0;
  const figuresOf = (call: unknown[]) => Object.values((call[0] as BookExportRequest).figures!);

  it('l’aperçu et l’export reçoivent les mêmes images, rendues une fois', async () => {
    const book = await bookOf(diagram('Départ'));
    const previews = preview();
    const pdf = vi.spyOn(backend, 'bookExportPdf').mockResolvedValue(new Blob(['%PDF']));
    vi.spyOn(files, 'saveFile').mockResolvedValue(true);
    open(book);
    await settle(shown);
    expect(figuresOf(previews.mock.calls[0])).toEqual([expect.objectContaining({ src: PNG })]);
    // Le nom qu'une citation donne à une page sans titre.
    expect(previews.mock.calls[0][0].untitledLabel).toBe(t('common.untitled'));
    act(() => button(t('pages.book.export.exportPdf')).click());
    await settle(() => pdf.mock.calls.length > 0 && useToasts.getState().toasts.length > 0);
    expect(figuresOf(pdf.mock.calls[0])).toEqual(figuresOf(previews.mock.calls[0]));
    expect(encoded).toHaveLength(1);
    expect(document.querySelector('.page-notice')).toBeNull();
    // « Recomposer l'aperçu » relit le livre : les figures sont rendues de nouveau.
    act(() => button(t('pages.book.export.refresh')).click());
    await settle(() => encoded.length === 2);
  });

  it('le cœur reçoit les mots et les dates dans la langue du livre (#718)', async () => {
    const { id } = await bookOf({ type: 'paragraph' });
    await backend.updatePage(id, { content: { language: 'en-US' } as never });
    const previews = vi.spyOn(backend, 'bookPreview');
    await open(await backend.getPage(id));
    await settle(() => previews.mock.calls.length > 0);
    const { texts } = previews.mock.calls[0][0];
    expect(texts).toEqual(bookTexts('en-US'));
    expect(texts.months[2]).toBe('March');
  });

  it('une figure absente est dite dans la fenêtre, et encore après l’export', async () => {
    const book = await bookOf(view('absent'));
    preview();
    vi.spyOn(backend, 'bookExportEpub').mockResolvedValue(new Blob(['PK']));
    vi.spyOn(files, 'saveFile').mockResolvedValue(true);
    open(book);
    await settle(shown);
    const said = t('pages.book.export.missingFigures', { count: 1, parts: 'Un' });
    expect(document.querySelector('.page-notice')?.textContent).toBe(said);
    act(() => button(t('pages.book.export.exportEpub')).click());
    await settle(() => useToasts.getState().toasts.length === 2);
    expect(JSON.stringify(useToasts.getState().toasts)).toContain(said);
  });

  it('un livre changé pendant l’export : les figures sont rendues de nouveau, une seule fois', async () => {
    const book = await bookOf(diagram('Départ'));
    const previews = preview().mockRejectedValueOnce(new BackendError('bookFiguresChanged'));
    const listed = vi.spyOn(backend, 'bookFigures');
    open(book);
    await settle(shown);
    expect([previews.mock.calls.length, listed.mock.calls.length]).toEqual([2, 2]);
    previews.mockRejectedValue(new BackendError('bookFiguresChanged'));
    act(() => button(t('pages.book.export.refresh')).click());
    await settle(() => !!document.querySelector('.book-error'));
    expect(previews.mock.calls.length).toBe(4);
  });

  it('annuler pendant le rendu rend la main sans rien demander au cœur', async () => {
    const book = await bookOf(diagram('Départ'));
    preview();
    const pdf = vi.spyOn(backend, 'bookExportPdf');
    vi.spyOn(backend, 'bookFigures').mockReturnValue(new Promise(() => {}));
    open(book);
    act(() => button(t('pages.book.export.exportPdf')).click());
    await settle(() => !!button(t('pages.book.export.cancel')));
    act(() => button(t('pages.book.export.cancel')).click());
    await settle(() => useToasts.getState().toasts.length === 1);
    expect(JSON.stringify(useToasts.getState().toasts)).toContain(t('pages.book.export.cancelled'));
    expect(pdf).not.toHaveBeenCalled();
  });

  it('l’avancement du rendu se voit, dans l’aperçu puis pendant l’export', async () => {
    const book = await bookOf(diagram('Un'), diagram('Deux'));
    preview();
    const pdf = vi.spyOn(backend, 'bookExportPdf').mockReturnValue(new Promise(() => {}));
    const gate = slowImages();
    open(book);
    const at = (done: number) => t('pages.book.export.figures', { done, total: 2 });
    const count = () => document.querySelector('.book-export-count')?.textContent ?? '';
    await settle(() => count().includes(at(0)));
    act(() => button(t('pages.book.export.exportPdf')).click());
    await settle(
      () => !!document.querySelector('.book-export-progress')?.textContent?.includes(at(0)),
    );
    act(() => gate.next());
    await settle(() => count().includes(at(1)));
    act(() => gate.next());
    await settle(shown);
    // Rendues : l'export dit la suite, pas l'avancement des figures.
    await settle(() => pdf.mock.calls.length === 1);
    expect(document.querySelector('.book-export-progress')?.textContent).toBe(
      t('pages.book.export.reading', { done: 0, total: 1 }),
    );
  });

  it('trois parties au plus sont nommées ; une image absente d’un tableau est dite aussi', async () => {
    const book = await backend.createPage({ parentId: null, title: 'Le Phare', kind: 'book' });
    const lost = await board(1);
    for (const title of ['Un', '', 'Trois', 'Quatre']) {
      const part = await backend.createPage({ parentId: book.id, title, kind: 'document' });
      const content = [view('absent'), ...(title === 'Un' ? [view(lost)] : [])];
      await backend.updatePage(part.id, { content: { type: 'doc', content } as never });
    }
    preview();
    open(await backend.getPage(book.id));
    await settle(shown);
    const [parts, images] = [...document.querySelectorAll('.page-notice')].map(
      (line) => line.textContent,
    );
    expect(parts).toContain(`Un, ${t('exporting.untitled')} et Trois…`);
    expect(parts).not.toContain('Quatre');
    expect(images).toBe(t('exporting.whiteboard.missingImages', { count: 1 }));
  });

  it('un rendu qui échoue n’est pas gardé : l’export suivant réessaie', async () => {
    const book = await bookOf(diagram('Départ'));
    preview();
    const pdf = vi.spyOn(backend, 'bookExportPdf').mockResolvedValue(new Blob(['%PDF']));
    vi.spyOn(files, 'saveFile').mockResolvedValue(true);
    vi.spyOn(backend, 'bookFigures').mockRejectedValueOnce(new Error('disque occupé'));
    open(book);
    await settle(() => !!document.querySelector('.book-error'));
    act(() => button(t('pages.book.export.exportPdf')).click());
    await settle(() => useToasts.getState().toasts.length > 0);
    expect(pdf).toHaveBeenCalledTimes(1);
    expect(figuresOf(pdf.mock.calls[0])).toEqual([expect.objectContaining({ src: PNG })]);
  });

  it('fenêtre fermée pendant le rendu : les figures suivantes ne sont pas dessinées', async () => {
    const book = await bookOf(diagram('Un'), diagram('Deux'), diagram('Trois'));
    const previews = preview();
    const gate = slowImages();
    open(book);
    await settle(() => gate.waiting() === 1);
    act(() => root.render(null));
    gate.next();
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    // Celle qui était commencée se finit ; aucune autre ne commence.
    expect(encoded).toHaveLength(1);
    expect(gate.waiting()).toBe(0);
    expect(previews).not.toHaveBeenCalled();
  });

  it('un réglage changé pendant le rendu : seul le dernier aperçu est demandé au cœur', async () => {
    const book = await bookOf(diagram('Départ'));
    const previews = preview();
    const saved = vi.spyOn(backend, 'updatePage');
    const gate = slowImages();
    open(book);
    await settle(() => gate.waiting() === 1);
    act(() =>
      document.querySelector<HTMLInputElement>('.book-export input[type=checkbox]')!.click(),
    );
    await settle(() => saved.mock.calls.length > 0);
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    act(() => gate.next());
    await settle(shown);
    expect(previews).toHaveBeenCalledTimes(1);
    expect(encoded).toHaveLength(1);
  });

  it('annuler quand le livre vient de changer : rien n’est rendu de nouveau', async () => {
    const book = await bookOf(diagram('Départ'));
    preview();
    const listed = vi.spyOn(backend, 'bookFigures');
    let refuse = (_: unknown) => {};
    const pdf = vi
      .spyOn(backend, 'bookExportPdf')
      .mockReturnValue(new Promise((_, reject) => (refuse = reject)));
    open(book);
    await settle(shown);
    act(() => button(t('pages.book.export.exportPdf')).click());
    await settle(() => pdf.mock.calls.length === 1);
    act(() => button(t('pages.book.export.cancel')).click());
    refuse(new BackendError('bookFiguresChanged'));
    await settle(() => useToasts.getState().toasts.length === 1);
    expect(JSON.stringify(useToasts.getState().toasts)).toContain(t('pages.book.export.cancelled'));
    expect([pdf.mock.calls.length, listed.mock.calls.length]).toEqual([1, 1]);
  });

  it('un livre sans figure ne rend rien et s’exporte comme avant', async () => {
    const book = await bookOf({ type: 'paragraph', content: [{ type: 'text', text: 'Il était' }] });
    const previews = preview();
    open(book);
    await settle(shown);
    expect(figuresOf(previews.mock.calls[0])).toEqual([]);
    expect(encoded).toEqual([]);
  });
});
