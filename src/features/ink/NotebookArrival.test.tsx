// « Aller à une page » dans le vrai `NotebookEditor` : après un clic sur une miniature, une page
// ajoutée ou un PDF importé, le haut de la page d'arrivée finit sous la barre collée du carnet,
// en un seul défilement, et c'est elle que la barre annonce.
//
// Avant la correction, la cible ne tenait pas compte de la barre : 118 px d'une page en paysage
// restaient dessous à 1 280 px, presque toute la page à 390 px (relecture de la PR 681). Les pages
// en paysage, moitié moins hautes depuis le lot 4 de l'ADR 0022, rendaient le défaut gênant.
//
// jsdom ne fait pas de mise en page : la zone de défilement, sa marge intérieure, la barre et la
// colonne des pages sont posées à la main, aux mesures relevées dans Chromium à 1 280 px. Ce que
// le navigateur en fait vraiment est mesuré à part (docs/PERFORMANCE.md).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), importPdf: vi.fn() }));

vi.mock('./pdfDocument', () => ({
  pdfPageLinks: vi.fn(async () => []),
  pdfLinkPage: vi.fn(),
  importPdf: mocks.importPdf,
  PdfTooLarge: class extends Error {},
  renderPdfPage: vi.fn(() => () => undefined),
}));
vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, getNotebookPages: vi.fn(async () => ({})) },
  };
});
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => mocks.save,
}));

import type { NotebookContent, NotebookPage, Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { NotebookEditor } from './NotebookEditor';
import { pdfPages } from './test-fixtures/notebookWrites';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Intervalle entre deux pages et marge au-dessus d'une page d'arrivée (`NotebookEditor`). */
const GAP = 24;
const PAGE_MARGIN = 12;
/** Page en paysage, à l'échelle 1 : 707,1 px de haut. */
const HEIGHT = 707.1;
const LANDSCAPE = { width: 841.89, height: 595.28 };
/** Haut de la colonne des pages dans le défilement : l'en-tête de la page et la barre avant elle. */
const COLUMN_TOP = 300;
/** Zone de défilement : 40 px de marge intérieure ; barre collante à -32 px, haute de 122 px. */
const PADDING = 40;
const BAR_INSET = -32;
const BAR_HEIGHT = 122;
/** Bas de la barre une fois collée, depuis le haut de la zone : 40 - 32 + 122. */
const BAR_BOTTOM = 130;

const planner = (count: number): NotebookPage[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    paper: 'blank',
    paperColor: 'white',
    size: LANDSCAPE,
    pdf: { ref: 'plan.pdf', page: i + 1, ...LANDSCAPE },
    strokes: [],
  }));
/** Haut de la page de ce rang dans le défilement. */
const pageTop = (index: number) => COLUMN_TOP + index * (HEIGHT + GAP);
/** Défilement qui pose cette page sous la barre collée. */
const under = (index: number) => pageTop(index) - PAGE_MARGIN - BAR_BOTTOM;

let host: HTMLDivElement;
let unmount: () => void;
let top = 0;
/** Hauteur visible de la zone, et plus grand défilement possible. */
let view = 900;
let max = Infinity;
let reduce = false;
/** Défilements demandés à la zone, dans l'ordre. */
let scrolls: ScrollToOptions[] = [];

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const label = () => $('.ink-page-number')?.textContent;
const lastSaved = () => mocks.save.mock.calls.at(-1)?.[0] as NotebookContent;

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}
/** L'utilisateur défile lui-même. */
async function scrollBy(delta: number) {
  await act(async () => {
    top = Math.max(0, Math.min(max, top + delta));
    host.dispatchEvent(new Event('scroll'));
  });
  await settle();
}
const thumb = (id: string) => $(`.page-strip [data-thumb="${id}"] > button`);
async function openStrip() {
  await click($('.ink-toolbar button[aria-pressed]'));
}

async function mount(pages: NotebookPage[]) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  host.style.paddingTop = `${PADDING}px`;
  Object.defineProperty(host, 'clientHeight', { get: () => view });
  Object.defineProperty(host, 'scrollHeight', {
    get: () => (Number.isFinite(max) ? max + view : 0),
  });
  Object.defineProperty(host, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  // Comme un navigateur : la valeur est bornée, et rien ne se passe si l'on y est déjà.
  host.scrollTo = ((options: ScrollToOptions) => {
    scrolls.push(options);
    const next = Math.max(0, Math.min(max, options.top ?? 0));
    if (next === top) return;
    top = next;
    host.dispatchEvent(new Event('scroll'));
  }) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'lined', paperColor: 'cream', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Plans', content } as unknown as Page;
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
  // La barre du carnet, collante : son décalage et sa hauteur, ceux de `notebook.css`.
  $('.ink-toolbar')!.style.top = `${BAR_INSET}px`;
  scrolls = [];
}

beforeEach(() => {
  top = 0;
  view = 900;
  max = Infinity;
  reduce = false;
  scrolls = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => undefined }) as never,
  );
  vi.stubGlobal('Path2D', class {});
  const Observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduce : true,
  }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === host) return new DOMRect(0, 0, 1000, view);
    if (this.classList.contains('notebook-pages')) return new DOMRect(0, COLUMN_TOP - top, 1000, 0);
    if (this.classList.contains('ink-toolbar')) return new DOMRect(0, 8, 1000, BAR_HEIGHT);
    return new DOMRect(0, 0, 0, 0);
  });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  mocks.save.mockClear();
  mocks.importPdf.mockReset();
});

describe('aller à une page : son haut arrive sous la barre collée', () => {
  it('clic sur une miniature : un seul défilement animé, à la bonne place dès le départ', async () => {
    await mount(planner(6));
    await openStrip();
    await click(thumb('p4'));
    // Un seul mouvement : la cible tient compte de la barre, rien n'est corrigé après coup.
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].behavior).toBe('smooth');
    expect(scrolls[0].top).toBeCloseTo(under(3), 5);
    // Le haut de la page finit 12 px sous la barre, et non 118 px dessous.
    expect(pageTop(3) - top).toBeCloseTo(BAR_BOTTOM + PAGE_MARGIN, 5);
    expect(label()).toBe('Page 4 sur 6');
  });

  it('« réduire les animations » : le même endroit, sans défilement animé', async () => {
    reduce = true;
    await mount(planner(6));
    await openStrip();
    await click(thumb('p3'));
    expect(scrolls).toEqual([{ top: expect.closeTo(under(2), 5), behavior: 'auto' }]);
    expect(label()).toBe('Page 3 sur 6');
  });

  it('page ajoutée par « + » : elle arrive sous la barre, et c’est elle qui est annoncée', async () => {
    await mount(planner(3));
    await click($('.ink-toolbar button[aria-label="Insérer une page après"]'));
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].top).toBeCloseTo(under(1), 5);
    expect(label()).toBe('Page 2 sur 4');
    expect(lastSaved().pages.map((p) => p.id)[0]).toBe('p1');
  });

  it('PDF importé : la première page importée arrive sous la barre', async () => {
    await mount([
      { id: 'a', strokes: [] },
      { id: 'b', strokes: [] },
    ]);
    mocks.importPdf.mockResolvedValueOnce(pdfPages('plan.pdf', 3, 841.89, 595.28));
    const input = $<HTMLInputElement>('.ink-toolbar input[accept="application/pdf,.pdf"]')!;
    const file = new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await settle(80);
    // Après la page en cours (la première, un A4) : son haut, puis l'intervalle.
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].top).toBeCloseTo(COLUMN_TOP + 1414 + GAP - PAGE_MARGIN - BAR_BOTTOM, 5);
    expect(label()).toBe('Page 2 sur 5');
  });

  it('barre non collante (décalage non mesurable) : la marge seule, comme avant', async () => {
    await mount(planner(4));
    $('.ink-toolbar')!.style.top = '';
    await openStrip();
    await click(thumb('p3'));
    expect(scrolls[0].top).toBeCloseTo(pageTop(2) - PAGE_MARGIN, 5);
  });
});

describe('la page d’arrivée est celle que la barre annonce', () => {
  it('fenêtre haute : la page choisie, même si une autre occupe le milieu de l’écran', async () => {
    view = 2000;
    await mount(planner(8));
    await openStrip();
    await click(thumb('p2'));
    // La page 2 va de 142 à 849 px sous le haut de la zone ; le milieu de l'écran (1 000) est
    // dans la page 3. La barre annonce la page où l'on vient d'aller.
    expect(pageTop(1) - top + HEIGHT).toBeLessThan(view / 2);
    expect(label()).toBe('Page 2 sur 8');
    // « + » insère donc après elle, et non après la page du milieu.
    await click($('.ink-toolbar button[aria-label="Insérer une page après"]'));
    expect(
      lastSaved()
        .pages.map((p) => p.id)
        .slice(0, 2),
    ).toEqual(['p1', 'p2']);
    expect(lastSaved().pages[3].id).toBe('p3');
  });

  it('dès que l’on défile soi-même, la barre annonce de nouveau la page regardée', async () => {
    view = 2000;
    await mount(planner(8));
    await openStrip();
    await click(thumb('p2'));
    expect(label()).toBe('Page 2 sur 8');
    await scrollBy(30);
    expect(label()).toBe('Page 3 sur 8');
    // Et y revenir à la main ne la fige pas : c'est la règle du milieu de l'écran.
    await scrollBy(-30);
    expect(label()).toBe('Page 3 sur 8');
  });

  it('bas du carnet : on ne peut pas défiler assez, la dernière page est annoncée quand même', async () => {
    // Six pages en paysage : la colonne finit avant que la dernière page n'atteigne la barre.
    max = pageTop(5) - 400;
    await mount(planner(6));
    await openStrip();
    await click(thumb('p6'));
    expect(scrolls).toHaveLength(1);
    expect(scrolls[0].top).toBeCloseTo(under(5), 5);
    // Le navigateur borne le défilement : la page reste plus bas, entière, et rien ne casse.
    expect(top).toBe(max);
    expect(pageTop(5) - top).toBe(400);
    expect(label()).toBe('Page 6 sur 6');
    // Une mesure de plus sans défilement (fenêtre redimensionnée) ne change rien.
    await act(async () => void window.dispatchEvent(new Event('resize')));
    await settle();
    expect(label()).toBe('Page 6 sur 6');
  });

  it('déjà sur la page : rien ne défile, elle est annoncée', async () => {
    await mount(planner(6));
    await openStrip();
    await click(thumb('p4'));
    scrolls = [];
    const before = top;
    await click(thumb('p4'));
    expect(top).toBe(before);
    expect(label()).toBe('Page 4 sur 6');
  });
});
