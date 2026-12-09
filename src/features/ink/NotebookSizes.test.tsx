// Pages de carnet à leur taille (ADR 0022, lot 2), dans le vrai `NotebookEditor` : un carnet où
// des pages en paysage et une page haute se mêlent aux A4.
//
// jsdom ne fait pas de mise en page : la colonne des pages est simulée comme un navigateur la
// pose (les enfants l'un sous l'autre, séparés de l'intervalle), à partir des hauteurs que
// l'éditeur écrit lui-même. Le haut d'une page à l'écran vient donc des feuilles et des cales
// rendues, pas de la table : si une cale est fausse, la page n'est plus où le calcul l'attend.
//
// Ce que ces essais couvrent : feuilles, canevas, papier et fond PDF à la taille de la page ;
// pages montées et page en cours quand les hauteurs diffèrent ; « aller à une page » ; un tracé
// qui tombe dans la bonne page ; `size` renvoyé tel quel ; collage et décoration gardés dans la
// page d'arrivée ; miniatures. Ce qu'ils ne couvrent pas : la vraie mise en page et le dessin des
// canevas, regardés dans Chromium.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => ({ save: vi.fn() }));

vi.mock('./pdfDocument', () => ({
  pdfPageLinks: vi.fn(async () => []),
  pdfLinkPage: vi.fn(),
  importPdf: vi.fn(),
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
// L'enregistrement différé de la page : on ne garde que ce qu'il reçoit.
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => saved.save,
}));

import type { InkStroke, NotebookContent, NotebookPage, Page } from '@/lib/types';
import { useDecor } from '@/store/decor';
import { useToasts } from '@/store/toasts';
import { NotebookEditor } from './NotebookEditor';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Intervalle entre deux pages (`GAP` de `NotebookEditor`). */
const GAP = 24;
/** Hauteur visible du défilement. */
const VIEW = 900;
const LANDSCAPE = { width: 841.89, height: 595.28 };
const TALL = { width: 500, height: 1000 };
const SLIDE_PDF = { ref: 'fabrique.pdf', width: 841.89, height: 595.28 };

const line = (id: string, x: number, from: number, to: number): InkStroke => ({
  id,
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: Array.from({ length: 12 }, (_, i) => ({ x, y: from + ((to - from) * i) / 11, p: 0.5 })),
});

/** A4, paysage avec son PDF, paysage, A4 avec un PDF en paysage, page haute, puis des A4. */
const PAGES: NotebookPage[] = [
  // Un long trait vertical (1 100 unités) à gauche, un trait court tout en bas à droite.
  { id: 'p1', strokes: [line('long', 300, 150, 1250), line('court', 700, 1300, 1360)] },
  { id: 'p2', size: LANDSCAPE, pdf: { ...SLIDE_PDF, page: 1 }, strokes: [] },
  { id: 'p3', size: LANDSCAPE, strokes: [] },
  { id: 'p4', pdf: { ...SLIDE_PDF, page: 2 }, strokes: [] },
  { id: 'p5', size: TALL, strokes: [] },
  { id: 'p6', strokes: [] },
  { id: 'p7', strokes: [] },
  { id: 'p8', strokes: [] },
];
/** Hauteur de chaque page, en unités (et en pixels : l'échelle vaut 1 ici). */
const HEIGHTS = [1414, 707.1, 707.1, 1414, 2000, 1414, 1414, 1414];
/** Haut de chaque page dans la colonne, calculé à part : les pages et intervalles d'avant. */
const TOPS = HEIGHTS.map((_, i) => HEIGHTS.slice(0, i).reduce((sum, h) => sum + h + GAP, 0));

let host: HTMLDivElement;
let unmount: () => void;
/** Dernier défilement demandé au conteneur. */
let scrolled: ScrollToOptions | null = null;
let top = 0;

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const button = (label: RegExp) =>
  $$('button').find((b) => label.test(b.getAttribute('aria-label') ?? b.title)) ?? null;
const sheet = (id: string) => $(`[data-page-id="${id}"]`);
const mounted = () => $$('.notebook-page').map((s) => s.dataset.pageId);
const pageLabel = () => Number(/(\d+)\D+\d+/.exec($('.ink-page-number')?.textContent ?? '')?.[1]);
const settle = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/**
 * Haut d'un enfant de la colonne, comme le navigateur le pose : les enfants d'avant (cales et
 * feuilles, à la hauteur que l'éditeur leur a donnée) et un intervalle entre chacun.
 */
function layoutTop(el: Element): number {
  const column = $('.notebook-pages')!;
  let y = 0;
  for (const child of column.children) {
    if (child === el) return y;
    y += parseFloat((child as HTMLElement).style.height) + GAP;
  }
  throw new Error('pas dans la colonne');
}
/** Hauteur de la colonne sans le bouton « Ajouter une page ». */
function layoutHeight(): number {
  const blocks = [...$('.notebook-pages')!.children].filter((c) => c.tagName !== 'BUTTON');
  const last = blocks.at(-1) as HTMLElement;
  return layoutTop(last) + parseFloat(last.style.height);
}

async function scrollTo(y: number) {
  await act(async () => {
    top = y;
    host.dispatchEvent(new Event('scroll'));
  });
  await settle();
}

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}

function pointer(target: Element, type: string, init: PointerEventInit) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, ...init }));
}
/** Geste au stylet sur le canevas d'une page, par des points de l'écran. */
async function gesture(pageId: string, points: [number, number][]) {
  const canvas = sheet(pageId)!.querySelector('canvas.ink-live')!;
  const at = ([clientX, clientY]: [number, number]) => ({ pointerType: 'pen', clientX, clientY });
  await act(async () => {
    pointer(canvas, 'pointerdown', { ...at(points[0]), buttons: 1, pressure: 0.5 });
    for (const p of points.slice(1))
      pointer(canvas, 'pointermove', { ...at(p), buttons: 1, pressure: 0.5 });
    pointer(canvas, 'pointerup', at(points.at(-1)!));
  });
  await settle();
}
const lastSaved = () => saved.save.mock.calls.at(-1)?.[0] as NotebookContent;
const savedPage = (id: string) => lastSaved().pages.find((p) => p.id === id)!;
const ys = (stroke: InkStroke) => stroke.points.map((p) => p.y);

async function mount(pages: NotebookPage[] = PAGES) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { value: VIEW });
  Object.defineProperty(host, 'scrollTop', { get: () => top, set: (v: number) => (top = v) });
  host.scrollTo = ((options: ScrollToOptions) => {
    scrolled = options;
    const next = Math.max(0, options.top ?? 0);
    if (next === top) return;
    top = next;
    host.dispatchEvent(new Event('scroll'));
  }) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'lined', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Plans', content } as unknown as Page;
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
}

beforeEach(() => {
  top = 0;
  scrolled = null;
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
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  HTMLElement.prototype.setPointerCapture = () => undefined;
  // jsdom ne regroupe aucun événement : comme un navigateur, chaque déplacement se porte lui-même.
  PointerEvent.prototype.getCoalescedEvents = function (this: PointerEvent) {
    return [this];
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === host) return new DOMRect(0, 0, 1000, VIEW);
    if (this.classList.contains('notebook-pages')) return new DOMRect(0, -top, 1000, 0);
    // Une feuille, ou un canevas posé sur elle : à sa place dans la colonne.
    const page = this.closest<HTMLElement>('.notebook-page');
    if (page) return new DOMRect(0, layoutTop(page) - top, 1000, parseFloat(page.style.height));
    return new DOMRect(0, 0, 0, 0);
  });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  saved.save.mockClear();
});

describe('chaque page est dessinée à sa taille (ADR 0022 §5)', () => {
  it('feuilles, canevas et papier suivent la hauteur de leur page', async () => {
    await mount();
    await scrollTo(2000);
    expect(mounted()).toEqual(['p1', 'p2', 'p3', 'p4']);
    for (const [id, height] of [
      ['p1', 1414],
      ['p2', 707.1],
      ['p3', 707.1],
      ['p4', 1414],
    ] as const) {
      const page = sheet(id)!;
      expect(parseFloat(page.style.width)).toBe(1000);
      expect(parseFloat(page.style.height)).toBeCloseTo(height);
      // Les deux canevas de l'encre : la largeur ne change pas, la hauteur est celle de la page.
      for (const canvas of page.querySelectorAll<HTMLCanvasElement>('canvas.ink-layer')) {
        expect(canvas.width).toBe(1000);
        expect(canvas.height).toBe(Math.round(height));
      }
      // Le papier est tracé pour cette hauteur : ni étiré, ni coupé.
      const paper = decodeURIComponent(page.querySelector<HTMLImageElement>('.paper-bg')!.src);
      expect(paper).toContain(`viewBox="0 0 1000 ${height}"`);
    }
  });

  it('chaque canevas s’efface sur toute la hauteur de sa page, pas sur celle d’un A4', async () => {
    // Ce que chaque page efface : un canevas effacé trop court garderait l'encre du bas d'une
    // page haute ; trop long, rien ne se verrait, mais la hauteur ne viendrait plus de la page.
    const cleared = new Map<string, Set<string>>();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const id = this.closest<HTMLElement>('.notebook-page')?.dataset.pageId ?? '';
      return new Proxy(
        {},
        {
          get: (_, name) =>
            name === 'clearRect'
              ? (...box: number[]) => {
                  if (!cleared.has(id)) cleared.set(id, new Set());
                  cleared.get(id)!.add(box.join(' '));
                }
              : () => undefined,
        },
      ) as never;
    } as never);
    await mount();
    await scrollTo(2000);
    expect([...cleared.get('p1')!]).toEqual(['0 0 1000 1414']);
    expect([...cleared.get('p2')!]).toEqual(['0 0 1000 707.1']);
    expect([...cleared.get('p4')!]).toEqual(['0 0 1000 1414']);
    await scrollTo(4200);
    expect(mounted()).toContain('p5');
    expect([...cleared.get('p5')!]).toEqual(['0 0 1000 2000']);
  });

  it('le PDF remplit la page à sa taille, et reste « contenu en haut » sur un A4', async () => {
    await mount();
    await scrollTo(2000);
    const layer = (id: string) => sheet(id)!.querySelector<HTMLElement>('.pdf-layer')!.style;
    // p2 porte la taille de son PDF : toute la page.
    expect([layer('p2').left, layer('p2').top]).toEqual(['0%', '0%']);
    expect(parseFloat(layer('p2').width)).toBeCloseTo(100);
    expect(parseFloat(layer('p2').height)).toBeCloseTo(100);
    // p4, sans taille propre, porte le même PDF : en haut, sur la moitié de la page, comme avant.
    expect(layer('p4').top).toBe('0%');
    expect(parseFloat(layer('p4').height)).toBeCloseTo((707.1 / 1414) * 100);
  });
});

describe('défilement d’un carnet de hauteurs mêlées', () => {
  it('la colonne garde sa hauteur, et chaque page montée est à sa place', async () => {
    await mount();
    const total = TOPS.at(-1)! + HEIGHTS.at(-1)!;
    for (const y of [0, 700, 1500, 2300, 3100, 4400, 5200, 6400, 8000, 9700]) {
      await scrollTo(y);
      // Les cales tiennent la place des pages qui ne sont pas montées.
      expect(layoutHeight()).toBeCloseTo(total, 3);
      for (const id of mounted())
        expect(layoutTop(sheet(id!)!)).toBeCloseTo(TOPS[PAGES.findIndex((p) => p.id === id)], 3);
      // Tout ce que la fenêtre touche est monté.
      const touched = PAGES.filter((_, i) => TOPS[i] < y + VIEW && TOPS[i] + HEIGHTS[i] > y);
      expect(mounted()).toEqual(expect.arrayContaining(touched.map((p) => p.id)));
      // Et pas tout le carnet : au plus les pages touchées et une de chaque côté.
      expect(mounted().length).toBeLessThanOrEqual(touched.length + 2);
    }
  });

  it('la page en cours est celle du milieu de l’écran', async () => {
    await mount();
    expect(pageLabel()).toBe(1);
    // Milieu de l'écran à 450 px du haut : le haut de chaque page y arrive tour à tour.
    for (const [i, start] of TOPS.entries()) {
      await scrollTo(start - 450 + 5);
      if (start - 450 + 5 >= 0) expect(pageLabel()).toBe(i + 1);
    }
    // Avec des pages toutes en A4, le milieu de la troisième page serait dans la deuxième.
    await scrollTo(TOPS[2] + 350 - 450);
    expect(pageLabel()).toBe(3);
    expect(Math.floor((TOPS[2] + 350) / (1414 + GAP)) + 1).toBe(2);
  });

  it('aller à une page : sa place se lit dans la table', async () => {
    await mount();
    await click(button(/miniatures/));
    const go = async (id: string) => {
      await click($(`[data-thumb="${id}"] button`) ?? $(`[data-thumb="${id}"]`));
      return scrolled!.top!;
    };
    const first = await go('p1');
    for (const [i, page] of PAGES.entries())
      expect((await go(page.id)) - first).toBeCloseTo(TOPS[i], 3);
  });

  it('une page ajoutée à la fin : on y va, après toutes les autres', async () => {
    await mount();
    await click(button(/miniatures/));
    await click($('[data-thumb="p1"] button') ?? $('[data-thumb="p1"]'));
    const first = scrolled!.top!;
    await scrollTo(9700);
    await click($('.notebook-add-page'));
    await settle(100);
    // La nouvelle page (un A4) vient sous la dernière.
    expect(scrolled!.top! - first).toBeCloseTo(TOPS.at(-1)! + HEIGHTS.at(-1)! + GAP, 3);
    expect(lastSaved().pages).toHaveLength(PAGES.length + 1);
    expect(lastSaved().pages.at(-1)).not.toHaveProperty('size');
  });
});

describe('écrire dans une page à sa taille', () => {
  it('un tracé tombe dans la page sous le stylet, à sa place dans cette page', async () => {
    await mount();
    await scrollTo(2000);
    // 200 px sous le haut de l'écran : dans la troisième page (en paysage), qui commence à
    // 2 169,1 px. Avec des pages toutes en A4, ce point serait dans la deuxième.
    const y = TOPS[2] - 2000;
    await gesture('p3', [
      [100, y + 100],
      [300, y + 140],
      [500, y + 600],
    ]);
    const [stroke] = savedPage('p3').strokes!;
    expect(stroke.points[0]).toMatchObject({ x: 100, y: expect.closeTo(100, 3) });
    expect(stroke.points.at(-1)).toMatchObject({ x: 500, y: expect.closeTo(600, 3) });
    expect(savedPage('p2').strokes ?? []).toHaveLength(0);
  });

  it('la taille de chaque page repart telle quelle, et rien n’en reçoit', async () => {
    await mount();
    await scrollTo(2000);
    await gesture('p3', [
      [100, 300],
      [300, 340],
    ]);
    const pages = lastSaved().pages;
    // Le même objet qu'à la lecture : rien ne l'a lu pour le réécrire.
    for (const [i, page] of PAGES.entries()) {
      if (page.size) expect(pages[i].size).toBe(page.size);
      else expect(pages[i]).not.toHaveProperty('size');
    }
    expect(lastSaved()).not.toHaveProperty('schema');
  });

  it('un tracé posé ne refait ni la table ni l’écoute du défilement', async () => {
    await mount();
    await scrollTo(2000);
    const listen = vi.spyOn(host, 'addEventListener');
    await gesture('p3', [
      [100, 300],
      [300, 340],
    ]);
    expect(savedPage('p3').strokes).toHaveLength(1);
    // La table est restée le même objet : rien de ce qui en dépend n'a été refait.
    expect(listen.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(0);
    // Une page ajoutée, elle, change la table : l'écoute est reposée, une fois.
    await click($('.notebook-add-page'));
    expect(listen.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(1);
    // La nouvelle table est gardée à son tour : un tracé dans la page ajoutée ne la refait pas.
    const added = mounted().at(-1)!;
    const box = sheet(added)!.getBoundingClientRect();
    await gesture(added, [
      [100, box.top + 100],
      [300, box.top + 140],
    ]);
    expect(savedPage(added).strokes).toHaveLength(1);
    expect(listen.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(1);
  });
});

describe('collage et pose dans la page d’arrivée (ADR 0022 §5)', () => {
  /** Entoure au lasso un trait de la première page, le copie, puis colle dans la page `to`. */
  async function copyTo(box: [number, number, number, number], to: string) {
    const [left, topY, right, bottom] = box;
    await click(button(/^Lasso/));
    await gesture('p1', [
      [left, topY],
      [right, topY],
      [right, bottom],
      [left, bottom],
      [left, topY],
    ]);
    await click(button(/^Copier la sélection/));
    const index = PAGES.findIndex((p) => p.id === to);
    await scrollTo(TOPS[index] + HEIGHTS[index] / 2 - 450);
    expect(pageLabel()).toBe(index + 1);
    await click(button(/^Coller/));
    return savedPage(to).strokes!;
  }

  it('un collage plus haut que la page d’arrivée se cale en haut, sans être réduit', async () => {
    await mount();
    // Le long trait de la première page : 1 100 unités de haut, pour une page de 707,1.
    const [pasted] = await copyTo([200, 100, 400, 1300], 'p2');
    const [min, max] = [Math.min(...ys(pasted)), Math.max(...ys(pasted))];
    expect(max - min).toBeCloseTo(1100, 3);
    // Son haut est au bord de la page (à l'épaisseur du trait près), son bas dépasse.
    expect(min).toBeGreaterThanOrEqual(0);
    expect(min).toBeLessThan(10);
    expect(max).toBeGreaterThan(707.1);
  });

  it('un collage qui tient dans la page en paysage y est ramené', async () => {
    await mount();
    // Le trait court du bas de la première page (1 300 à 1 360) : plus bas que la page en paysage.
    const [pasted] = await copyTo([600, 1270, 800, 1390], 'p3');
    expect(Math.max(...ys(pasted)) - Math.min(...ys(pasted))).toBeCloseTo(60, 3);
    expect(Math.min(...ys(pasted))).toBeGreaterThan(600);
    expect(Math.max(...ys(pasted))).toBeLessThanOrEqual(707.1);
  });

  it('le même collage sur une page haute garde sa place', async () => {
    await mount();
    const [pasted] = await copyTo([600, 1270, 800, 1390], 'p5');
    expect(Math.min(...ys(pasted))).toBeCloseTo(1300, 3);
  });

  it('une décoration se pose dans la page en paysage, pas sous son bas', async () => {
    await mount();
    // Le bas de la deuxième page (en paysage) est à 440 px du haut de l'écran : elle est encore
    // la page en cours, et le milieu de ce que l'on voit est sous elle.
    await scrollTo(TOPS[1] + HEIGHTS[1] - 440);
    expect(pageLabel()).toBe(2);
    await act(async () =>
      useDecor.getState().place({ type: 'sticker', ref: 'star', tone: 'accent' } as never),
    );
    await settle();
    const [decoration] = savedPage('p2').decorations as { x: number; y: number }[];
    expect(decoration.y).toBeLessThanOrEqual(707.1 - 60);
    expect(decoration.y).toBeGreaterThan(600);
  });
});

describe('miniatures (ADR 0022 §5)', () => {
  it('même largeur, hauteur selon la page', async () => {
    await mount();
    await click(button(/miniatures/));
    const thumb = (id: string) => $(`[data-thumb="${id}"] .page-thumb-paper`)!;
    expect(thumb('p1').style.aspectRatio).toBe('1000 / 1414');
    expect(thumb('p2').style.aspectRatio).toBe('1000 / 707.1');
    expect(thumb('p5').style.aspectRatio).toBe('1000 / 2000');
    expect(thumb('p1').querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 1000 1414');
    expect(thumb('p2').querySelector('svg')!.getAttribute('viewBox')).toBe('0 0 1000 707.1');
    // Toutes les miniatures sont montées (la virtualisation de la bande est le ticket #564).
    expect($$('[data-thumb]')).toHaveLength(PAGES.length);
    // Le fond PDF de la miniature suit la page, comme celui de la page.
    const layer = thumb('p2').querySelector<HTMLElement>('.pdf-layer')!.style;
    expect(parseFloat(layer.height)).toBeCloseTo(100);
  });
});
