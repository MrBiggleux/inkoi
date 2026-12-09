// Largeur ajustée d'une page de carnet (#628), dans le vrai `NotebookEditor`.
//
// jsdom ne fait pas de mise en page : la géométrie est simulée ici comme un navigateur la donne.
//
// - La zone des pages (`.paper-viewport`) a la largeur que lui laissent la fenêtre et les
//   panneaux, moins la barre verticale du défilement quand le carnet dépasse la hauteur visible.
// - La colonne (`.notebook-pages`, `width: 100%` et `min-width: min-content`) ne descend jamais
//   sous la largeur de la page qu'elle porte. C'est elle que l'éditeur mesurait avant la
//   correction : la page la tenait à 1 000 px et ne rétrécissait jamais.
// - Un `ResizeObserver` ne prévient que si la largeur de l'élément qu'il observe a changé.
// - La barre du carnet passe sur plus de lignes dans une zone étroite, et pousse les pages.
// - Le défilement est tronqué au pixel, comme dans Chromium, et ses événements arrivent après.
//
// Ce que ces essais couvrent : la mesure sur la zone, dans les deux sens ; le zoom autour de la
// largeur ajustée ; la page en cours et le point sous le pointeur gardés à l'écran ; la barre
// verticale qui ne fait pas osciller la largeur ; les canevas redessinés une fois la largeur
// stable. Ce qu'ils ne couvrent pas : la vraie mise en page (centrage par le CSS, défilement
// jusqu'aux deux bords, correction du défilement par Chromium pour garder un élément en place),
// vérifiée dans Chromium et WebKit, et le calcul seul, essayé à part (`pageFit.test.ts`).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, getNotebookPages: vi.fn(async () => ({})) },
  };
});
vi.mock('@/store/workspace', async (original) => ({
  ...(await original<typeof import('@/store/workspace')>()),
  usePageSaver: () => vi.fn(),
}));

import type { NotebookContent, NotebookPage, Page } from '@/lib/types';
import { NotebookEditor } from './NotebookEditor';
import { PAGE_HEIGHT, PAGE_WIDTH } from './strokes';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Intervalle entre deux pages (`GAP` de `NotebookEditor`). */
const GAP = 24;
/** Largeur de la barre verticale du défilement. */
const BAR = 11;

/** Tailles de page des carnets de hauteurs mêlées (ADR 0022), et leur hauteur en unités. */
const LANDSCAPE = { width: 841.89, height: 595.28 };
const TALL = { width: 500, height: 1000 };
const UNITS = new Map<object, number>([
  [LANDSCAPE, 707.1],
  [TALL, 2000],
]);
/**
 * Hauteur de chaque page du carnet monté, en unités, écrite ici à la main : la géométrie simulée
 * ne demande rien à la table de l'éditeur. Une page sans taille, ou ajoutée ensuite, est un A4.
 */
let heights: number[] = [];
const unitsOf = (index: number) => heights[index] ?? PAGE_HEIGHT;
/** Haut de la page `index` dans la colonne, en pixels à l'échelle `s`. */
function topOf(index: number, s: number) {
  let y = 0;
  for (let i = 0; i < index; i++) y += unitsOf(i) * s + GAP;
  return y;
}

/** La fenêtre simulée : ce que le test règle. */
const screen = {
  /** Largeur de la zone sans la barre verticale. */
  outer: 1000,
  /** Hauteur visible du défilement de la page. */
  view: 900,
  /** La barre verticale prend sa place quand le carnet dépasse (sinon, barre flottante). */
  bar: false,
  /** Hauteur que la barre du carnet ajoute au-dessus des pages, selon la largeur de la zone. */
  toolbar: (_zone: number) => 0,
};

let host: HTMLDivElement;
let unmount: () => void;
/** Observateurs de taille posés par l'éditeur : cible, et largeur annoncée en dernier. */
let observers: { notify: ResizeObserverCallback; target: Element; width: number }[] = [];
/** Défilement horizontal des éléments (jsdom n'en garde pas). */
let scrollLefts = new WeakMap<Element, number>();

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  host.querySelector<T>(selector)!;
const sheets = () => [...host.querySelectorAll<HTMLElement>('.notebook-page')];
const sheetWidth = () => parseFloat(sheets()[0].style.width);
const scale = () => sheetWidth() / PAGE_WIDTH;
const zoomLabel = () => $('.ink-zoom button:nth-child(2)').textContent;
const pageLabel = () => $('.ink-page-number').textContent;
const inkCanvas = () => $<HTMLCanvasElement>('canvas.ink-layer:not(.ink-live)');
const pageCount = () => Number(/sur (\d+)/.exec(pageLabel() ?? '')?.[1] ?? 1);

/** Hauteur du carnet : la barre du carnet, puis les pages et leurs intervalles. */
function contentHeight(zone: number) {
  const s = sheets().length ? scale() : 0;
  return screen.toolbar(zone) + topOf(pageCount(), s) - GAP;
}
/** Barre verticale : présente quand le carnet dépasse avec toute la largeur. */
function scrollbar() {
  return screen.bar && contentHeight(screen.outer) > screen.view ? BAR : 0;
}
/** Largeur de la zone des pages. */
const zoneWidth = () => screen.outer - scrollbar();
/** Largeur d'un élément dans la mise en page simulée. */
function layoutWidth(el: Element): number {
  if (el.classList.contains('paper-viewport')) return zoneWidth();
  // La colonne : toute la zone, mais jamais moins que la page qu'elle porte.
  if (el.classList.contains('notebook-pages')) return Math.max(zoneWidth(), sheetWidth());
  return 0;
}
/** Haut de la colonne des pages à l'écran (le défilement commence en 0). */
const columnTop = () => screen.toolbar(zoneWidth()) - host.scrollTop;
const zone = () => $('.paper-viewport');

const settle = (ms = 30) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

/**
 * Le navigateur refait la mise en page : chaque observateur dont la cible a changé de largeur est
 * prévenu, jusqu'à ce que plus rien ne change. Rend le nombre de tours (20 : ça ne s'arrête pas).
 */
async function relayout() {
  for (let round = 0; round < 20; round++) {
    const changed = observers.filter((o) => layoutWidth(o.target) !== o.width);
    if (!changed.length) return round;
    await act(async () => {
      for (const o of changed) {
        o.width = layoutWidth(o.target);
        const contentRect = { width: o.width, height: 0 } as DOMRectReadOnly;
        o.notify([{ target: o.target, contentRect } as ResizeObserverEntry], {} as ResizeObserver);
      }
    });
    await settle();
  }
  return 20;
}

/** La zone prend cette largeur (un panneau s'ouvre ou se ferme : la fenêtre, elle, ne bouge pas). */
async function resizeZone(width: number) {
  screen.outer = width;
  await relayout();
}

/** La fenêtre change de taille : le navigateur l'annonce, puis refait la mise en page. */
async function resizeWindow(change: Partial<typeof screen>) {
  Object.assign(screen, change);
  await act(async () => void window.dispatchEvent(new Event('resize')));
  await settle();
  await relayout();
}

/** Point du carnet à cet endroit de l'écran : page (à partir de 1) et position en unités. */
function pointAt(clientX: number, clientY: number) {
  const s = scale();
  const fromTop = clientY - columnTop();
  let index = 0;
  while (index < pageCount() - 1 && topOf(index + 1, s) <= fromTop) index++;
  const left = -zone().scrollLeft + Math.max(0, (layoutWidth(zone()) - sheetWidth()) / 2);
  return { page: index + 1, x: (clientX - left) / s, y: (fromTop - topOf(index, s)) / s };
}
/** Point du carnet au milieu de ce que l'on voit. */
const centre = () => pointAt(zoneWidth() / 2, screen.view / 2);

/** Fait défiler la page jusqu'à mettre ce point du carnet au milieu de l'écran. */
async function scrollToPoint(page: number, y: number) {
  const s = scale();
  const top = screen.toolbar(zoneWidth()) + topOf(page - 1, s) + y * s;
  await act(async () => void (host.scrollTop = top - screen.view / 2));
  await settle();
}

/** `sizes` : taille des premières pages (`undefined` : sans taille) ; les autres sont des A4. */
async function mount(count: number, width: number, sizes: NotebookPage['size'][] = []) {
  screen.outer = width;
  heights = Array.from({ length: count }, (_, i) => UNITS.get(sizes[i] ?? {}) ?? PAGE_HEIGHT);
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { get: () => screen.view });
  Object.defineProperty(host, 'offsetWidth', { get: () => screen.outer });
  let top = 0;
  Object.defineProperty(host, 'scrollTop', {
    get: () => top,
    // Tronqué au pixel et borné par la hauteur du carnet ; l'événement arrive après.
    set: (v: number) => {
      const max = Math.max(0, contentHeight(zoneWidth()) - screen.view);
      const next = Math.trunc(Math.min(max, Math.max(0, v)));
      if (next === top) return;
      top = next;
      setTimeout(() => host.dispatchEvent(new Event('scroll')));
    },
  });
  host.scrollTo = ((options: ScrollToOptions) => {
    host.scrollTop = options.top ?? 0;
  }) as typeof host.scrollTo;
  document.body.append(host);
  const pages: NotebookPage[] = Array.from({ length: count }, (_, i) => ({
    id: `p${i + 1}`,
    strokes: [],
    ...(sizes[i] ? { size: sizes[i] } : {}),
  }));
  const content: NotebookContent = { paper: 'blank', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Croquis', content } as unknown as Page;
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
  await relayout();
}

beforeEach(() => {
  Object.assign(screen, { outer: 1000, view: 900, bar: false, toolbar: () => 0 });
  observers = [];
  scrollLefts = new WeakMap();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => undefined }) as never,
  );
  vi.stubGlobal('Path2D', class {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private notify: ResizeObserverCallback) {}
      observe(target: Element) {
        observers.push({ notify: this.notify, target, width: layoutWidth(target) });
      }
      unobserve() {}
      disconnect() {
        observers = observers.filter((o) => o.notify !== this.notify);
      }
    },
  );
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  HTMLElement.prototype.setPointerCapture = () => undefined;
  // Largeur calculée de la zone (fractionnaire, comme sur un écran à 125 %) ; le reste : jsdom.
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const style = computed(el, pseudo);
    const width = layoutWidth(el);
    return width ? ({ ...style, width: `${width}px` } as CSSStyleDeclaration) : style;
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this === host ? screen.outer - scrollbar() : Math.floor(layoutWidth(this));
    },
  });
  // Défilement horizontal de la zone : tronqué, borné par la largeur de la colonne.
  Object.defineProperty(HTMLElement.prototype, 'scrollLeft', {
    configurable: true,
    get(this: HTMLElement) {
      return scrollLefts.get(this) ?? 0;
    },
    set(this: HTMLElement, v: number) {
      const max = Math.max(0, layoutWidth($('.notebook-pages')) - zoneWidth());
      const next = Math.trunc(Math.min(max, Math.max(0, v)));
      if (next === (scrollLefts.get(this) ?? 0)) return;
      scrollLefts.set(this, next);
      setTimeout(() => this.dispatchEvent(new Event('scroll')));
    },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === host) return new DOMRect(0, 0, screen.outer, screen.view);
    if (this.classList.contains('paper-viewport'))
      return new DOMRect(0, screen.toolbar(zoneWidth()) - host.scrollTop, zoneWidth(), 0);
    if (this.classList.contains('notebook-pages'))
      return new DOMRect(-zone().scrollLeft, columnTop(), layoutWidth(this), 0);
    return new DOMRect(0, 0, 0, 0);
  });
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  delete (HTMLElement.prototype as { scrollLeft?: number }).scrollLeft;
});

describe('la page d’un carnet s’ajuste à la largeur de sa zone (#628)', () => {
  it('zone plus étroite que la page : à 100 %, la page tient dans la zone, canevas compris', async () => {
    // Fenêtre de 1 280 px avec les deux panneaux : la zone fait 623 px.
    await mount(1, 623);
    expect(zoomLabel()).toBe('100 %');
    expect(sheetWidth()).toBeCloseTo(623);
    expect(parseFloat(sheets()[0].style.height)).toBeCloseTo((623 * PAGE_HEIGHT) / PAGE_WIDTH);
    // Les canevas sont à la bonne taille dès l'ouverture, sans attendre une largeur stable.
    expect(inkCanvas().width).toBe(623);
  });

  it('un panneau s’ouvre puis se ferme : la page suit la zone dans les deux sens', async () => {
    // La fenêtre ne change pas : seul l'observateur de la zone peut le voir (celui de la
    // colonne ne voit rien, la page la tient à 1 000 px).
    await mount(1, 1000);
    expect(sheetWidth()).toBeCloseTo(1000);
    await resizeZone(329);
    expect(sheetWidth()).toBeCloseTo(329);
    await resizeZone(623);
    expect(sheetWidth()).toBeCloseTo(623);
    await resizeZone(1000);
    expect(sheetWidth()).toBeCloseTo(1000);
    expect(zoomLabel()).toBe('100 %');
  });

  it('une zone de largeur fractionnaire : la page ne la dépasse pas', async () => {
    await mount(1, 623.6);
    expect(sheetWidth()).toBeCloseTo(623);
  });

  it('le zoom se règle autour de la largeur ajustée, et revient à elle', async () => {
    await mount(1, 623);
    const zoomIn = $('.ink-zoom button:nth-child(3)');
    for (let i = 0; i < 3 && zoomLabel() !== '200 %'; i++) await act(async () => zoomIn.click());
    await relayout();
    expect(zoomLabel()).toBe('200 %');
    // La page déborde de la zone (on la fait défiler) sans que la largeur ajustée ne s'emballe.
    expect(sheetWidth()).toBeCloseTo(1246);
    await resizeZone(500);
    expect(sheetWidth()).toBeCloseTo(1000);
    await act(async () => $('.ink-zoom button:nth-child(2)').click());
    await relayout();
    expect(zoomLabel()).toBe('100 %');
    expect(sheetWidth()).toBeCloseTo(500);
  });

  it('une zone sans largeur (page cachée) ne change rien', async () => {
    await mount(1, 623);
    await resizeZone(0);
    expect(sheetWidth()).toBeCloseTo(623);
  });

  it('les canevas ne sont redessinés qu’une fois la largeur stable', async () => {
    await mount(1, 1000);
    expect(inkCanvas().width).toBe(1000);
    // Un redimensionnement continu : la page suit à chaque mesure, étirée ; le canevas attend.
    for (const width of [960, 900, 840, 780]) {
      await resizeZone(width);
      expect(sheetWidth()).toBeCloseTo(width);
      expect(inkCanvas().width).toBe(1000);
    }
    await settle(250);
    expect(inkCanvas().width).toBe(780);
  });
});

describe('ce que l’on regarde reste à l’écran quand l’échelle change (#628)', () => {
  it('la page en cours reste au milieu, même quand la barre du carnet pousse les pages', async () => {
    // Sous 600 px, la barre du carnet passe sur une ligne de plus : les pages descendent de
    // 40 px avant même que la zone ne soit mesurée.
    screen.toolbar = (zone) => (zone < 600 ? 40 : 0);
    await mount(12, 1000);
    await scrollToPoint(7, 700);
    expect(pageLabel()).toBe('Page 7 sur 12');
    for (const width of [500, 329, 1000]) {
      await resizeZone(width);
      expect(sheetWidth()).toBeCloseTo(width);
      expect(centre().page).toBe(7);
      // Un pixel près (le défilement est tronqué), en unités de page à cette échelle.
      expect(Math.abs(centre().y - 700)).toBeLessThan(1 / scale() + 0.01);
      expect(pageLabel()).toBe('Page 7 sur 12');
    }
  });

  it('des pages de hauteurs différentes : le même point du carnet reste au milieu (ADR 0022)', async () => {
    screen.toolbar = (zone) => (zone < 600 ? 40 : 0);
    // Avant la page 7 : deux pages en paysage et une page haute. La chercher par une multiplication
    // (toutes les pages à la hauteur d'un A4) la placerait ailleurs.
    await mount(12, 1000, [undefined, LANDSCAPE, LANDSCAPE, undefined, TALL]);
    for (const [page, y] of [
      [7, 700],
      [3, 400],
      [5, 1800],
    ]) {
      await resizeZone(1000);
      await scrollToPoint(page, y);
      expect(pageLabel()).toBe(`Page ${page} sur 12`);
      for (const width of [500, 329, 1000]) {
        await resizeZone(width);
        expect(centre().page).toBe(page);
        expect(Math.abs(centre().y - y)).toBeLessThan(1 / scale() + 0.01);
        expect(pageLabel()).toBe(`Page ${page} sur 12`);
      }
    }
  });

  it('une page ajoutée : le milieu se lit dans le carnet tel qu’il est devenu', async () => {
    // Fenêtre basse : la dernière page peut rester au milieu à toutes les largeurs, sans que le
    // défilement bute sur le bas du carnet.
    screen.view = 300;
    await mount(2, 1000, [LANDSCAPE, LANDSCAPE]);
    await act(async () => $('.notebook-add-page').click());
    await settle();
    expect(pageCount()).toBe(3);
    // Dans la page ajoutée, que la table du premier rendu ne connaît pas.
    await scrollToPoint(3, 700);
    expect(pageLabel()).toBe('Page 3 sur 3');
    for (const width of [500, 329, 1000]) {
      await resizeZone(width);
      expect(centre().page).toBe(3);
      expect(Math.abs(centre().y - 700)).toBeLessThan(1 / scale() + 0.01);
    }
  });

  it('pas à pas, le milieu ne glisse pas : chaque pas ne perd pas sa fraction de pixel', async () => {
    screen.toolbar = (zone) => (zone < 600 ? 40 : 0);
    await mount(12, 1000);
    await scrollToPoint(7, 707);
    const start = centre();
    // De 1 000 à 400 px puis retour, par pas de 40 px : 30 mesures.
    for (let w = 960; w >= 400; w -= 40) await resizeZone(w);
    for (let w = 440; w <= 1000; w += 40) await resizeZone(w);
    expect(centre().page).toBe(7);
    // Sans la garde, la perte d'un demi-pixel par pas s'accumulait : 15 unités ici.
    expect(Math.abs(centre().y - start.y)).toBeLessThan(1.5);
  });

  it('pas à pas à 200 %, le milieu ne glisse pas non plus en largeur', async () => {
    screen.toolbar = (zone) => (zone < 600 ? 40 : 0);
    await mount(12, 1000);
    const zoomIn = $('.ink-zoom button:nth-child(3)');
    for (let i = 0; i < 3 && zoomLabel() !== '200 %'; i++) await act(async () => zoomIn.click());
    await relayout();
    expect(zoomLabel()).toBe('200 %');
    await scrollToPoint(7, 707);
    // Le tiers droit de la page au milieu de l'écran : la page, deux fois plus large que la zone,
    // défile aussi en largeur.
    await act(async () => void (zone().scrollLeft = 650 * scale() - zoneWidth() / 2));
    await settle();
    const start = centre();
    expect(Math.abs(start.x - 650)).toBeLessThan(1);
    for (let w = 960; w >= 400; w -= 40) await resizeZone(w);
    for (let w = 440; w <= 1000; w += 40) await resizeZone(w);
    expect(centre().page).toBe(7);
    expect(Math.abs(centre().x - start.x)).toBeLessThan(1.5);
    expect(Math.abs(centre().y - start.y)).toBeLessThan(1.5);
  });

  it('un défilement en largeur ne fait pas relire la hauteur quand la barre du carnet a poussé les pages', async () => {
    await mount(12, 1000);
    const zoomIn = $('.ink-zoom button:nth-child(3)');
    for (let i = 0; i < 3 && zoomLabel() !== '200 %'; i++) await act(async () => zoomIn.click());
    await relayout();
    await scrollToPoint(7, 707);
    const start = centre();
    // La barre du carnet passe sur deux lignes : les pages descendent de 40 px sans défilement
    // (WebKit ne corrige pas le défilement pour garder un élément en place).
    screen.toolbar = () => 40;
    // On fait défiler en largeur avant toute nouvelle mesure.
    await act(async () => void (zone().scrollLeft = 200));
    await settle();
    await resizeZone(900);
    // Le milieu retenu est celui d'avant : seul un défilement vertical l'aurait changé.
    expect(centre().page).toBe(7);
    expect(Math.abs(centre().y - start.y)).toBeLessThan(1.5);
  });

  it.each([
    ['', [] as NotebookPage['size'][]],
    [' (pages de hauteurs différentes)', [undefined, LANDSCAPE, LANDSCAPE, undefined, TALL]],
  ])(
    'Ctrl + molette%s : le point sous le pointeur y reste, en largeur comme en hauteur',
    async (_, sizes) => {
      await mount(12, 623, sizes);
      // Avec des hauteurs mêlées, la page 3 (en paysage) ne commence pas à deux hauteurs d'A4.
      await scrollToPoint(3, 500);
      // Hors du milieu de l'écran, dans la page.
      const [x, y] = [150, 260];
      const before = pointAt(x, y);
      const wheel = (deltaY: number) =>
        act(async () => {
          $('.notebook-pages').dispatchEvent(
            new WheelEvent('wheel', {
              deltaY,
              ctrlKey: true,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
            }),
          );
        });
      for (let i = 0; i < 4; i++) {
        await wheel(-120);
        await settle();
        await relayout();
      }
      // Au-delà de 100 % : la page déborde, le point est remis en place par les deux défilements.
      expect(sheetWidth()).toBeGreaterThan(1000);
      expect(zone().scrollLeft).toBeGreaterThan(0);
      const after = pointAt(x, y);
      expect(after.page).toBe(before.page);
      // À un pixel près à l'échelle de départ (les défilements sont tronqués).
      expect(Math.abs(after.x - before.x)).toBeLessThan(1 / 0.623);
      expect(Math.abs(after.y - before.y)).toBeLessThan(1 / 0.623);
    },
  );
});

describe('la barre verticale ne fait pas osciller la largeur (#628)', () => {
  // Un carnet d'une page dont le bas arrive au bord de la fenêtre : à 634 px de large, la page
  // dépasse (barre, zone de 623 px) ; à 623 px, elle ne dépasse plus (plus de barre, 634 px).
  const nearEdge = async () => {
    Object.assign(screen, { bar: true, view: 890 });
    await mount(1, 634);
  };

  it('la largeur se stabilise : la page laisse la place de la barre', async () => {
    await nearEdge();
    // Une seule nouvelle mise en page suffit : plus rien ne change.
    expect(await relayout()).toBe(0);
    expect(sheetWidth()).toBeCloseTo(623);
    // Deux redimensionnements de la zone sous le seuil puis au-dessus : même chose, stable.
    await resizeZone(700);
    await resizeZone(634);
    expect(await relayout()).toBe(0);
    expect(sheetWidth()).toBeCloseTo(623);
  });

  it('la largeur refusée est réessayée après un zoom, quand le carnet tient avec elle', async () => {
    await nearEdge();
    // Zone de 634 px sans barre, page de 623 px. Au zoom de 80 %, la zone ne change pas (rien
    // à observer), mais le carnet tiendrait à pleine largeur : elle est réessayée.
    await act(async () => $('.ink-zoom button:nth-child(1)').click());
    await settle();
    await relayout();
    expect(zoomLabel()).toBe('80 %');
    expect(sheetWidth()).toBeCloseTo(634 * 0.8);
    expect(await relayout()).toBe(0);
  });

  it('la largeur refusée est réessayée quand la fenêtre grandit en hauteur', async () => {
    await nearEdge();
    expect(sheetWidth()).toBeCloseTo(623);
    await resizeWindow({ view: 1000 });
    expect(sheetWidth()).toBeCloseTo(634);
    expect(await relayout()).toBe(0);
  });
});
