// L'en-tête de la page posé sur le canevas du tableau blanc (ADR 0023 § 7, amendement du
// 29 décembre 2026, #704) : la vue montée pour de bon avec un en-tête, devant le moteur de
// démonstration. Ce qu'elle garde libre sous lui (cadrages, vue gardée, barre de la sélection),
// son effacement pendant un geste, et le pincement qui part de lui.
//
// jsdom ne met rien en page : la hauteur de l'en-tête et la place de ses pièces sont posées à la
// main, les images sont jouées par l'essai. Ce que décide la feuille de style (qui prend le
// pointeur, le fondu) est tenu par `whiteboard.css.test.ts`.
import { act, Profiler } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useSearchTarget } from '@/store/searchTarget';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useActiveBoard } from './activeBoard';
import { SHAPE_DRAG_TYPE } from '@/features/diagram/library';
import { fitRect } from './geometry';
import { boardTemplate, groupBox } from './templates';
import { frame, note, stroke, stubCanvas, stubFrames } from './test-fixtures/board';
import { trackEditors } from './test-fixtures/editor';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 1280;
const HEIGHT = 800;
/** Hauteur de l'en-tête posé sur le canevas. */
const HEAD = 84;
/** Avis de lecture seule, posé sous l'en-tête. */
const NOTICE = { top: 90, height: 60 };
const VIEWS = 'notylus.whiteboard.views';
const ITEMS = [frame, note, stroke('s1', 420, 420, 'a5', 80)];

/** Place des pièces de l'en-tête dans la fenêtre ; tout le reste a la taille du canevas. */
const PIECES: Record<string, [number, number, number, number]> = {
  'head-title': [16, 48, 336, 32],
  'head-menu': [1232, 48, 32, 32],
};

let host: HTMLDivElement;
let root: Root;
let frames: ReturnType<typeof stubFrames>;
let probe: BoardProbe | null = null;
let write: ReturnType<typeof vi.spyOn>;
/** Rendus de l'en-tête : il ne doit pas en avoir un par point d'un tracé. */
let renders = 0;
/** Hauteur de l'en-tête du moment : le navigateur d'un livre l'allonge après l'ouverture. */
let headHeight = HEAD;
/** Observateurs de taille posés par la vue et le moteur : l'essai les déclenche lui-même. */
let observers: Set<() => void>;
/** L'en-tête change de hauteur après l'ouverture, comme quand le plan d'un livre vient d'être lu. */
function growHead(height: number) {
  headHeight = height;
  act(() => observers.forEach((seen) => seen()));
}

function Head() {
  return (
    // Astuce React : `Profiler` compte les rendus sans rien écrire pendant le rendu lui-même.
    <Profiler id="en-tête" onRender={() => (renders += 1)}>
      <header className="page-header on-canvas">
        <div className="head-title">
          <textarea className="page-title" defaultValue="Atelier" />
        </div>
        <button type="button" className="icon-btn head-menu" />
        {/* Un menu ouvert depuis l'en-tête : rendu ailleurs, mais enfant de l'en-tête pour React. */}
        {createPortal(<div className="head-popover" />, document.body)}
      </header>
    </Profiler>
  );
}

const settle = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => frames.run(2));
  }
};
const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const shell = () => $('.wb-shell')!;
const canvas = () => $('.wb-canvas')!;
const live = () => $('.wb-live')!;
const view = () => probe!.view();
const faded = () => 'gesture' in shell().dataset;

async function makeBoard(items: unknown[] | null = ITEMS): Promise<Page> {
  const created = await backend.createPage({
    parentId: null,
    title: 'Atelier',
    kind: 'whiteboard',
  });
  if (items)
    await backend.updatePage(created.id, { content: { schema: 1, background: 'dots', items } });
  return backend.getPage(created.id);
}

async function mount(page: Page, { head = true, awaiting = false } = {}) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  write = vi.spyOn(backend, 'writeWhiteboard');
  await act(async () =>
    root.render(
      <WhiteboardView
        page={page}
        head={head ? <Head /> : undefined}
        onProbe={(next) => (probe = next ?? probe)}
      />,
    ),
  );
  await settle();
}

function pointer(target: Element, type: string, x: number, y: number, init: PointerEventInit = {}) {
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    ...init,
  });
  act(() => void target.dispatchEvent(event));
  return event;
}
const point = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
  pointer(live(), type, x, y, init);
function key(target: Element, init: KeyboardEventInit) {
  act(
    () =>
      void target.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
      ),
  );
}
const written = () =>
  (write.mock.calls.at(-1)?.[1] ?? {}) as {
    items?: { type: string; tool?: string; points: { x: number; y: number }[] }[];
  };

beforeEach(() => {
  frames = stubFrames();
  stubCanvas();
  renders = 0;
  headHeight = HEAD;
  observers = new Set();
  // jsdom ne met rien en page : un changement de taille se joue à la main (`growHead`).
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private seen: () => void) {}
      observe() {
        observers.add(this.seen);
      }
      unobserve() {}
      disconnect() {
        observers.delete(this.seen);
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this.classList.contains('wb-head')) return headHeight;
    return this.classList.contains('page-notice') ? NOTICE.height : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains('page-notice') ? NOTICE.top : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const piece = Object.keys(PIECES).find((name) => this.classList.contains(name));
    const [x, y, width, height] = piece ? PIECES[piece] : [0, 0, WIDTH, HEIGHT];
    return new DOMRect(x, y, width, height);
  });
  // jsdom n'a pas la capture du pointeur : le moteur et la vue la demandent au canevas du dessus.
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  localStorage.clear();
  useToasts.setState({ toasts: [] });
  useWorkspace.setState({ revisions: {} });
  probe = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.replaceChildren();
  delete (HTMLElement.prototype as { setPointerCapture?: unknown }).setPointerCapture;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('l’en-tête est posé sur le canevas', () => {
  it('avant le canevas dans le document, et le canevas avant la palette : l’ordre de Tab', async () => {
    await mount(await makeBoard());
    expect(shell().classList.contains('full')).toBe(true);
    const order = [
      '.wb-head .page-title',
      '.wb-head .head-menu',
      '.wb-canvas',
      '.wb-palette button',
    ];
    const found = order.map((selector) => $(selector)!);
    for (let i = 1; i < found.length; i++)
      expect(
        found[i - 1].compareDocumentPosition(found[i]) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${order[i - 1]} puis ${order[i]}`,
      ).toBeTruthy();
    // Rien ne le sort de l'ordre de tabulation, effacé ou non.
    expect($('.wb-head')!.hasAttribute('inert')).toBe(false);
    expect($('.wb-head')!.getAttribute('aria-hidden')).toBeNull();
    expect($<HTMLElement>('.wb-head .page-title')!.tabIndex).toBe(0);
  });

  it('sans en-tête (banc de mesure, bloc d’un document), la vue remplit son conteneur comme avant', async () => {
    await mount(await makeBoard(), { head: false });
    expect(shell().classList.contains('full')).toBe(false);
    expect($('.wb-head')).toBeNull();
    // Le premier cadre est centré sur tout le canevas.
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2 - 410, ty: HEIGHT / 2 - 260 });
  });

  it('dit sa hauteur à la feuille de style', async () => {
    await mount(await makeBoard());
    expect(shell().style.getPropertyValue('--wb-head')).toBe(`${HEAD}px`);
    expect(shell().style.getPropertyValue('--wb-top')).toBe(`${HEAD}px`);
  });
});

describe('rien ne se cadre sous l’en-tête', () => {
  /** Milieu de ce que l'en-tête laisse libre. */
  const MIDDLE = HEAD + (HEIGHT - HEAD) / 2;

  it('première vue : le premier cadre est centré dans la zone libre', async () => {
    await mount(await makeBoard());
    // Le cadre (900 × 600, centre 410, 260) tient sous l'en-tête à 100 %.
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2 - 410, ty: MIDDLE - 260 });
    expect(frame.y * view().zoom + view().ty).toBeGreaterThanOrEqual(HEAD);
  });

  it('tableau neuf : l’origine au milieu de la zone libre', async () => {
    await mount(await makeBoard(null));
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2, ty: MIDDLE });
  });

  it('« tout afficher » : le haut du tableau reste sous l’en-tête', async () => {
    await mount(await makeBoard([...ITEMS, stroke('loin', 3000, 2400, 'a6')]));
    key(canvas(), { key: '!', code: 'Digit1', shiftKey: true });
    const fitted = view();
    expect(frame.y * fitted.zoom + fitted.ty).toBeGreaterThanOrEqual(HEAD);
    expect(2410 * fitted.zoom + fitted.ty).toBeLessThanOrEqual(HEIGHT);
    // Le bouton fait la même chose.
    key(canvas(), { key: '+' });
    act(() => host.querySelectorAll<HTMLElement>('.wb-zoom button')[1].click());
    expect(view()).toEqual(fitted);
  });

  it('zoom sur la sélection : elle tient sous l’en-tête', async () => {
    await mount(await makeBoard());
    key(canvas(), { key: 'v' });
    const { tx, ty } = view();
    // Le post-it (100, 100, 200 × 200) est choisi d'un clic.
    point('pointerdown', 200 + tx, 200 + ty);
    point('pointerup', 200 + tx, 200 + ty);
    expect($('.lasso-box')).not.toBeNull();
    key($('.lasso-box')!, { key: '@', code: 'Digit2', shiftKey: true });
    const zoomed = view();
    expect(zoomed.zoom).toBeGreaterThan(1);
    expect(note.y * zoomed.zoom + zoomed.ty).toBeGreaterThanOrEqual(HEAD);
    expect((note.y + note.height) * zoomed.zoom + zoomed.ty).toBeLessThanOrEqual(HEIGHT);
    expect((note.y + note.height / 2) * zoomed.zoom + zoomed.ty).toBeCloseTo(MIDDLE, 0);
  });

  it('vue gardée : son point se lit au milieu de la zone libre, et s’y regarde à l’identique', async () => {
    const page = await makeBoard();
    // Une vue gardée par la version d'avant : le point du plan qui était au centre du canevas.
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 2, 1] }));
    await mount(page);
    // Le format n'a pas changé : même zoom, même colonne, le point au milieu de la zone libre.
    expect(view()).toEqual({ zoom: 2, tx: WIDTH / 2 - 1000, ty: MIDDLE - 600 });
    // Regardée sans rien bouger, puis gardée en quittant : le point ne dérive pas.
    key(canvas(), { key: 'ArrowRight' });
    key(canvas(), { key: 'ArrowLeft' });
    act(() => root.unmount());
    const kept = (JSON.parse(localStorage.getItem(VIEWS)!) as Record<string, number[]>)[page.id];
    expect(kept.slice(0, 3)).toEqual([500, 300, 2]);
    root = createRoot(host);
    await mount(page);
    expect(view()).toEqual({ zoom: 2, tx: WIDTH / 2 - 1000, ty: MIDDLE - 600 });
  });

  it('ouvert sur un cadre (bloc d’un document) : le cadre tient sous l’en-tête', async () => {
    const page = await makeBoard();
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: frame.id } });
    await mount(page);
    const aimed = view();
    // 900 × 600 avec un quart de marge : c'est la hauteur libre qui borne le zoom.
    expect(aimed.zoom).toBeCloseTo((HEIGHT - HEAD) / (frame.height * 1.25));
    expect(frame.y * aimed.zoom + aimed.ty).toBeGreaterThanOrEqual(HEAD);
    expect((frame.y + frame.height / 2) * aimed.zoom + aimed.ty).toBeCloseTo(MIDDLE);
  });

  it('Tab sur un objet glissé sous l’en-tête : la vue l’amène dessous', async () => {
    await mount(await makeBoard([note]));
    // Le post-it (100 à 300) est à l'écran, mais son haut est sous l'en-tête.
    act(() => probe!.setView({ zoom: 1, tx: 200, ty: HEAD - 150 }));
    await settle();
    expect(note.y + view().ty).toBeLessThan(HEAD);
    canvas().focus();
    key(canvas(), { key: 'Tab' });
    await settle();
    // Il est choisi, et la vue l'a sorti de dessous l'en-tête.
    expect($('.lasso-box')).not.toBeNull();
    expect(note.y * view().zoom + view().ty).toBeGreaterThanOrEqual(HEAD);
    expect((note.y + note.height) * view().zoom + view().ty).toBeLessThanOrEqual(HEIGHT);
  });

  it('ce que l’on pose arrive au milieu de la zone libre, pas au milieu du canevas', async () => {
    await mount(await makeBoard(null));
    const before = view();
    act(() => useActiveBoard.getState().insert({ template: 'swot' }));
    await settle();
    const size = groupBox(boardTemplate('swot'))!;
    const items = (write.mock.calls.at(-1)?.[1] as { items: { y: number }[] }).items;
    const top = Math.min(...items.map((item) => item.y));
    // Tableau neuf : l'origine du plan est au milieu de la zone libre, le modèle autour d'elle.
    expect(top + (size.y1 - size.y0) / 2).toBeCloseTo(0, 0);
    // Il y tient en entier : la vue n'a pas bougé.
    expect(view()).toEqual(before);
  });

  it('un modèle plus haut que la zone libre : la vue s’éloigne, il reste entier sous l’en-tête', async () => {
    await mount(await makeBoard(null));
    // Vue rapprochée : la zone libre (716 px) ne montre plus que 477 px du plan.
    act(() => probe!.setView({ zoom: 1.5, tx: WIDTH / 2, ty: MIDDLE }));
    await settle();
    act(() => useActiveBoard.getState().insert({ template: 'swot' }));
    await settle();
    const size = groupBox(boardTemplate('swot'))!;
    const items = (write.mock.calls.at(-1)?.[1] as { items: { x: number; y: number }[] }).items;
    const top = Math.min(...items.map((item) => item.y));
    const { zoom, ty } = view();
    // Son milieu est celui de la zone libre, pas celui du canevas.
    const middle = top + (size.y1 - size.y0) / 2;
    expect(middle * zoom + ty).toBeCloseTo(MIDDLE, 0);
    // Plus haut que ce que la zone libre montrait : la vue s'est éloignée pour le montrer entier,
    // sous l'en-tête, aussi près que la zone libre le permet.
    expect(zoom).toBeCloseTo((HEIGHT - HEAD) / ((size.y1 - size.y0) * 1.1));
    expect(top * zoom + ty).toBeGreaterThanOrEqual(HEAD);
    expect((top + size.y1 - size.y0) * zoom + ty).toBeLessThanOrEqual(HEIGHT);
  });

  it('mini-carte : le point choisi arrive au milieu de la zone libre, et le rectangle montre cette zone', async () => {
    await mount(await makeBoard());
    act(() => $<HTMLElement>('.wb-zoom button[aria-label="Mini-carte"]')!.click());
    const map = $<SVGSVGElement>('.wb-minimap svg')!;
    // Le rectangle de ce que l'on voit commence sous l'en-tête.
    const seen = map.querySelector('rect.view')!;
    expect(Number(seen.getAttribute('y'))).toBeCloseTo((HEAD - view().ty) / view().zoom);
    expect(Number(seen.getAttribute('height'))).toBeCloseTo((HEIGHT - HEAD) / view().zoom);
    // jsdom n'a pas la matrice d'un SVG : le point du plan est rendu tel quel.
    (map as unknown as { getScreenCTM: () => unknown }).getScreenCTM = () => ({
      inverse: () => ({}),
    });
    vi.stubGlobal(
      'DOMPoint',
      class {
        constructor(
          public x: number,
          public y: number,
        ) {}
        matrixTransform() {
          return this;
        }
      },
    );
    pointer(map, 'pointerdown', 700, 500);
    expect(view().tx).toBeCloseTo(WIDTH / 2 - 700 * view().zoom);
    expect(view().ty).toBeCloseTo(MIDDLE - 500 * view().zoom);
  });

  it('la barre de la sélection ne se pose pas sur l’en-tête', async () => {
    await mount(await makeBoard());
    key(canvas(), { key: 'v' });
    // Le post-it à 140 px du haut : sans en-tête, la barre tiendrait au-dessus de lui.
    act(() => probe!.setView({ zoom: 1, tx: 400, ty: 40 }));
    point('pointerdown', 600, 240);
    point('pointerup', 600, 240);
    await settle();
    const place = $('.wb-bar-place')!;
    expect(place).not.toBeNull();
    expect(Number.parseFloat(place.style.top)).toBeGreaterThanOrEqual(HEAD);
  });

  it('avis de lecture seule : posé sous l’en-tête, et compté dans la hauteur gardée libre', async () => {
    await mount(await makeBoard([...ITEMS, stroke('loin', 3000, 2400, 'a6')]), { awaiting: true });
    const notice = $('.wb-shell > .page-notice')!;
    expect(notice).not.toBeNull();
    // Dans le document : après l'en-tête, avant le canevas.
    expect(
      $('.wb-head')!.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      notice.compareDocumentPosition(canvas()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const top = NOTICE.top + NOTICE.height;
    expect(shell().style.getPropertyValue('--wb-head')).toBe(`${HEAD}px`);
    expect(shell().style.getPropertyValue('--wb-top')).toBe(`${top}px`);
    key(canvas(), { key: '!', code: 'Digit1', shiftKey: true });
    expect(frame.y * view().zoom + view().ty).toBeGreaterThanOrEqual(top);
  });
});

describe('l’en-tête finit d’arriver après l’ouverture (navigateur d’un livre, avis de lecture seule)', () => {
  /** En-tête d'une partie de livre, une fois son navigateur arrivé. */
  const TALL = 130;
  const middle = (head: number) => head + (HEIGHT - head) / 2;
  const stored = (page: Page) =>
    (JSON.parse(localStorage.getItem(VIEWS) ?? '{}') as Record<string, number[]>)[page.id];
  /** Le point et le zoom gardés, sans la date. */
  const kept = (page: Page) => stored(page)?.slice(0, 3);
  const reopen = async (page: Page) => {
    act(() => root.unmount());
    headHeight = HEAD;
    root = createRoot(host);
    await mount(page);
  };

  it('la vue gardée ne dérive pas d’une ouverture à l’autre ; seule sa date change, le tableau vient d’être vu', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 2, 1] }));
    await mount(page);
    expect(view().ty).toBe(middle(HEAD) - 600);
    for (let trip = 0; trip < 4; trip++) {
      // Le navigateur du livre arrive : le point gardé passe au milieu de la nouvelle zone libre.
      growHead(TALL);
      expect(view(), `passage ${trip}`).toEqual({
        zoom: 2,
        tx: WIDTH / 2 - 1000,
        ty: middle(TALL) - 600,
      });
      await reopen(page);
      expect(kept(page), `passage ${trip}`).toEqual([500, 300, 2]);
      // Sa date est rafraîchie : `viewMemory` oublie les tableaux vus le moins récemment.
      expect(stored(page)[3]).toBeGreaterThan(1);
    }
  });

  it('la première vue est la même que l’en-tête arrive avant ou après l’ouverture', async () => {
    const page = await makeBoard();
    await mount(page);
    const early = view();
    growHead(TALL);
    const late = view();
    expect(late).not.toEqual(early);
    act(() => root.unmount());
    headHeight = TALL;
    root = createRoot(host);
    await mount(page);
    expect(view()).toEqual(late);
  });

  it('ouvert sur un cadre (bloc d’un document) : le cadrage suit l’en-tête qui arrive', async () => {
    const page = await makeBoard();
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: frame.id } });
    await mount(page);
    // La cible est déjà retirée du magasin : la vue s'en souvient le temps de l'ouverture.
    expect(useSearchTarget.getState().frameTarget).toBeNull();
    growHead(TALL);
    const { zoom, ty } = view();
    expect(zoom).toBeCloseTo((HEIGHT - TALL) / (frame.height * 1.25));
    // Le haut du cadre reste sous l'en-tête entier.
    expect(frame.y * zoom + ty).toBeGreaterThanOrEqual(TALL);
  });

  /** La page d'après est déjà rendue : gouttières revenues, en-tête parti, canevas plus petit. */
  const leaving = () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH - 64);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT - 90);
    growHead(0);
    act(() => root.unmount());
  };

  it('en quittant, le canevas et l’en-tête changent de taille : rien n’est gardé de ce moment-là', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 2, 1] }));
    await mount(page);
    growHead(TALL);
    leaving();
    expect(kept(page)).toEqual([500, 300, 2]);
  });

  it('le point d’une vue bougée est pris quand elle bouge, pas en quittant', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 1, 1] }));
    await mount(page);
    growHead(TALL);
    key(canvas(), { key: 'ArrowRight' });
    key(canvas(), { key: 'ArrowDown' });
    // Le point du plan au milieu de la zone libre, avec les tailles du moment du geste.
    const { tx, ty } = view();
    const point = [WIDTH / 2 - tx, middle(TALL) - ty, 1];
    expect(point).not.toEqual([500, 300, 1]);
    leaving();
    expect(kept(page)).toEqual(point);
  });

  it('un tableau où l’on a travaillé sans déplacer la vue se rouvre au même endroit', async () => {
    // Tableau neuf : l'origine au milieu de la zone libre.
    const page = await makeBoard(null);
    await mount(page);
    const first = view();
    expect(stored(page)).toBeUndefined();
    // Un post-it posé loin du centre, sans toucher à la vue.
    key(canvas(), { key: 'n' });
    point('pointerdown', 300, 300);
    point('pointerup', 300, 300);
    await settle();
    expect(written().items).toHaveLength(1);
    expect(view()).toEqual(first);
    leaving();
    expect(kept(page)).toEqual([0, 0, 1]);
    // À la réouverture : la vue quittée, pas un recadrage sur le post-it.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
    headHeight = HEAD;
    root = createRoot(host);
    await mount(await backend.getPage(page.id));
    expect(view()).toEqual(first);
  });

  it('écrire dans un post-it, dans un livre : la vue ne bouge ni pendant, ni à la réouverture', async () => {
    const editors = await trackEditors();
    const item = { ...note, x: 0, y: 0, text: '' };
    const page = await makeBoard([item]);
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [100, 100, 1, 1] }));
    await mount(page);
    growHead(TALL);
    const first = view();
    for (const text of ['un', 'deux']) {
      const [x, y] = [100 + view().tx, 100 + view().ty];
      key(canvas(), { key: 'v' });
      point('pointerdown', x, y);
      point('pointerup', x, y);
      await settle();
      key($('.lasso-box')!, { key: 'Enter' });
      const field = $('.wb-editor')!;
      key(field, { key: '-' });
      editors.type(field, [{ list: 'bullet', runs: [{ text }] }]);
      // L'en-tête qui grandit encore ne prend pas la vue pour celle de l'ouverture.
      growHead(TALL + 40);
      expect(view(), text).toEqual(first);
      growHead(TALL);
      key(field, { key: 'a' });
      // Quitté en pleine frappe : le texte part, la vue reste celle que l'on voyait.
      await reopen(await backend.getPage(page.id));
      expect(kept(page), text).toEqual([100, 100, 1]);
      growHead(TALL);
      expect(view(), text).toEqual(first);
      expect($('.wb-line[data-list="bullet"]')!.textContent).toBe(text);
    }
  });

  it('ouvert sur un cadre depuis un document, puis rouvert par l’arborescence : la vue du cadre est gardée', async () => {
    const page = await makeBoard();
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: frame.id } });
    await mount(page);
    const aimed = view();
    // On travaille dans le cadre sans bouger la vue.
    point('pointerdown', 700, 500);
    point('pointerup', 700, 500);
    await reopen(page);
    expect(view().zoom).toBeCloseTo(aimed.zoom, 3);
    expect(view().tx).toBeCloseTo(aimed.tx, 0);
    expect(view().ty).toBeCloseTo(aimed.ty, 0);
  });

  it('on touche au tableau après que l’en-tête a changé : le point gardé est celui que l’on voit', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 1, 1] }));
    await mount(page);
    // Un clic met fin à la vue d'ouverture ; l'en-tête grandit ensuite sans déplacer la vue.
    point('pointerdown', 900, 600);
    point('pointerup', 900, 600);
    growHead(TALL);
    const { ty } = view();
    expect(ty).toBe(middle(HEAD) - 300);
    // On continue de travailler : le point est repris avec la hauteur du moment.
    key(canvas(), { key: 'Shift' });
    leaving();
    expect(kept(page)).toEqual([500, middle(TALL) - ty, 1]);
  });

  it('une vue que l’on a bougée revient où on l’a laissée, navigateur arrivé', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 1, 1] }));
    await mount(page);
    growHead(TALL);
    key(canvas(), { key: 'ArrowRight' });
    key(canvas(), { key: 'ArrowDown' });
    const left = view();
    expect(left).not.toEqual({ zoom: 1, tx: WIDTH / 2 - 500, ty: middle(TALL) - 300 });
    await reopen(page);
    growHead(TALL);
    expect(view()).toEqual(left);
    // Et d'une ouverture à l'autre, sans geste, elle ne bouge plus.
    const once = kept(page);
    expect(once).toBeDefined();
    await reopen(page);
    growHead(TALL);
    expect(view()).toEqual(left);
    expect(kept(page)).toEqual(once);
  });

  it('dès que l’on a touché au tableau, l’en-tête qui change ne déplace plus la vue', async () => {
    const page = await makeBoard();
    await mount(page);
    const first = view();
    // Un clic sur le canevas : la vue n'a pas bougé, mais elle n'est plus celle de l'ouverture.
    point('pointerdown', 900, 600);
    point('pointerup', 900, 600);
    growHead(TALL);
    expect(view()).toEqual(first);
    // Les cadrages, eux, gardent libre la nouvelle hauteur.
    act(() => probe!.fit());
    expect(view()).not.toEqual(first);
  });

  it('une vue changée sans geste (« tout afficher », mini-carte) n’est plus celle de l’ouverture', async () => {
    const page = await makeBoard();
    await mount(page);
    act(() => probe!.setView({ zoom: 0.5, tx: 300, ty: 200 }));
    growHead(TALL);
    expect(view()).toEqual({ zoom: 0.5, tx: 300, ty: 200 });
  });

  it('même hauteur, ou en-tête qui rétrécit : la vue n’est pas recalculée', async () => {
    await mount(await makeBoard());
    const first = view();
    // Une pièce de l'en-tête a seulement changé de largeur.
    growHead(HEAD);
    // Le même objet : rien n'a été posé dans le magasin de la vue.
    expect(view()).toBe(first);
    // Le fil d'Ariane est parti : rien n'est caché, rien ne bouge.
    growHead(HEAD - 30);
    expect(view()).toBe(first);
    growHead(TALL);
    expect(view()).not.toBe(first);
  });

  it('l’en-tête arrive en deux fois (navigateur d’un livre, puis avis de lecture seule) : la vue suit les deux', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 1, 1] }));
    await mount(page);
    growHead(110);
    expect(view().ty).toBe(middle(110) - 300);
    growHead(TALL);
    expect(view().ty).toBe(middle(TALL) - 300);
    leaving();
    expect(kept(page)).toEqual([500, 300, 1]);
  });

  it('tableau seulement consulté, ouvert sur un cadre : la vue gardée en quittant est celle que l’on voyait', async () => {
    const page = await makeBoard();
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: frame.id } });
    await mount(page);
    growHead(TALL);
    const seen = view();
    // En quittant, l'en-tête part et le canevas rétrécit : le cadrage n'est pas refait pour eux.
    leaving();
    expect(kept(page)[2]).toBeCloseTo(seen.zoom, 3);
    expect(kept(page)[2]).toBeCloseTo((HEIGHT - TALL) / (frame.height * 1.25), 3);
  });

  it('canevas sans taille (page cachée) : une vue qui change n’écrit pas un point faux', async () => {
    const page = await makeBoard();
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 300, 1, 1] }));
    await mount(page);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(0);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(0);
    act(() => observers.forEach((seen) => seen()));
    act(() => probe!.setView({ zoom: 1, tx: 10, ty: 10 }));
    act(() => root.unmount());
    expect(kept(page)).toEqual([500, 300, 1]);
  });

  it('une touche dans le titre suffit : la vue ne saute pas sous la frappe', async () => {
    const page = await makeBoard();
    await mount(page);
    const first = view();
    key($('.wb-head .page-title')!, { key: 'a' });
    growHead(TALL);
    expect(view()).toEqual(first);
  });

  it('avis de lecture seule arrivé après l’ouverture : la première vue cadre sous lui', async () => {
    const page = await makeBoard();
    await mount(page, { awaiting: true });
    const free = NOTICE.top + NOTICE.height;
    // Le premier cadre, cadré dans ce que l'en-tête et l'avis laissent libre.
    const box = { x0: frame.x, y0: frame.y, x1: frame.x + frame.width, y1: frame.y + frame.height };
    expect(view()).toEqual(fitRect(box, WIDTH, HEIGHT, undefined, free));
    expect(frame.y * view().zoom + view().ty).toBeGreaterThanOrEqual(free);
  });
});

describe('l’en-tête s’efface pendant un geste, et revient', () => {
  it('un clic ne le fait pas clignoter ; un tracé l’efface dès quelques pixels', async () => {
    await mount(await makeBoard());
    point('pointerdown', 300, 300);
    point('pointermove', 302, 301);
    expect(faded()).toBe(false);
    point('pointerup', 302, 301);
    expect(faded()).toBe(false);
    point('pointerdown', 300, 300);
    point('pointermove', 310, 300);
    expect(faded()).toBe(true);
    point('pointerup', 310, 300);
  });

  it('un tracé parti du canevas passe sous le titre : il s’écrit avec tous ses points', async () => {
    await mount(await makeBoard());
    const { tx, ty } = view();
    const [x, y, width, height] = PIECES['head-title'];
    // Du canevas jusque sous le titre, puis au-delà : le pointeur est tenu par le canevas.
    point('pointerdown', 200, 300);
    point('pointermove', 180, 200);
    expect(faded()).toBe(true);
    point('pointermove', x + width / 2, y + height / 2);
    point('pointermove', x + 10, y - 20);
    point('pointerup', x + 10, y - 20);
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    const drawn = written().items![0];
    expect(drawn).toMatchObject({ type: 'stroke', tool: 'pen' });
    expect(drawn.points).toHaveLength(4);
    // Le point posé sous le titre est bien celui du plan à cet endroit.
    expect(drawn.points[2]).toMatchObject({ x: x + width / 2 - tx, y: y + height / 2 - ty });
    // Revenu après le geste, pas avant : une suite de traits ne le fait pas clignoter.
    expect(faded()).toBe(true);
    await wait(700);
    expect(faded()).toBe(false);
  });

  it('une fois effacé, plus rien n’écoute les points du tracé, et l’en-tête n’est pas rendu', async () => {
    await mount(await makeBoard());
    const add = vi.spyOn(canvas(), 'addEventListener');
    const remove = vi.spyOn(canvas(), 'removeEventListener');
    point('pointerdown', 300, 300);
    // Le pointeur n'est suivi que le temps de reconnaître le geste.
    const follow = add.mock.calls.filter(([type]) => type === 'pointermove');
    expect(follow).toHaveLength(1);
    const before = renders;
    point('pointermove', 320, 300);
    expect(faded()).toBe(true);
    expect(remove.mock.calls).toContainEqual(['pointermove', follow[0][1], true]);
    for (let i = 0; i < 60; i++) point('pointermove', 320 + i * 4, 300 + (i % 7));
    // Aucun rendu React par point : l'effacement est un attribut posé une fois sur l'élément.
    expect(renders).toBe(before);
    expect(add.mock.calls.filter(([type]) => type === 'pointermove')).toHaveLength(1);
    point('pointerup', 560, 300);
    await settle();
    expect(written().items![0].points.length).toBeGreaterThan(60);
  });

  it('la molette l’efface aussi, le temps du déplacement', async () => {
    await mount(await makeBoard());
    act(() => void canvas().dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 40 })));
    expect(faded()).toBe(true);
    await wait(700);
    expect(faded()).toBe(false);
  });

  it('la molette sur une pièce de l’en-tête déplace et zoome le canevas, comme à côté', async () => {
    await mount(await makeBoard());
    const before = view();
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
      act(() => void $('.head-title')!.dispatchEvent(event));
      return event;
    };
    const moved = wheel({ deltaY: 120 });
    expect(view()).toEqual({ ...before, ty: before.ty - 120 });
    // Retenue : ni la page ni la fenêtre ne défilent à la place.
    expect(moved.defaultPrevented).toBe(true);
    expect(faded()).toBe(true);
    // Ctrl + molette : le zoom du canevas, pas celui de la fenêtre.
    const zoomed = wheel({ deltaY: -100, ctrlKey: true, clientX: 100, clientY: 60 });
    expect(zoomed.defaultPrevented).toBe(true);
    expect(view().zoom).toBeGreaterThan(before.zoom);
    await wait(700);
    expect(faded()).toBe(false);
  });

  it('une forme lâchée sur une pièce de l’en-tête arrive sur le canevas ; un texte reste au titre', async () => {
    await mount(await makeBoard(null));
    const tile = document.createElement('button');
    document.body.append(tile);
    act(() => void tile.dispatchEvent(new Event('dragstart', { bubbles: true })));
    const carrying = (
      type: 'dragover' | 'drop',
      kinds: string[],
      value = '',
      target: Element = $('.head-title')!,
    ) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        clientX: { value: 100 },
        clientY: { value: 60 },
        dataTransfer: {
          value: {
            files: [],
            items: [{ kind: 'string' }],
            types: kinds,
            getData: (format: string) => (kinds.includes(format) ? value : ''),
          },
        },
      });
      act(() => void target.dispatchEvent(event));
      return event;
    };
    // Lâchée sur un menu ouvert depuis l'en-tête : il est devant le canevas, rien n'y arrive.
    const popover = document.querySelector('.head-popover')!;
    expect(carrying('dragover', [SHAPE_DRAG_TYPE], 'netServer', popover).defaultPrevented).toBe(
      false,
    );
    expect(carrying('drop', [SHAPE_DRAG_TYPE], 'netServer', popover).defaultPrevented).toBe(false);
    await settle();
    expect(write).not.toHaveBeenCalled();
    // Un texte glissé vers le titre : la vue ne le prend pas, le champ le reçoit.
    expect(carrying('dragover', ['text/plain'], 'Atelier').defaultPrevented).toBe(false);
    expect(carrying('drop', ['text/plain'], 'Atelier').defaultPrevented).toBe(false);
    await settle();
    expect(write).not.toHaveBeenCalled();
    // Une forme de l'onglet Insérer : posée là où on la lâche, sous le titre.
    expect(carrying('dragover', [SHAPE_DRAG_TYPE], 'netServer').defaultPrevented).toBe(true);
    expect(carrying('drop', [SHAPE_DRAG_TYPE], 'netServer').defaultPrevented).toBe(true);
    await settle();
    const { tx, ty } = view();
    expect(written().items).toEqual([
      expect.objectContaining({
        type: 'shape',
        shape: 'netServer',
        x: 100 - tx - 32,
        y: 60 - ty - 32,
      }),
    ]);
  });

  it('stylet, puis « stylet seulement » : le stylet trace sous le titre, le doigt déplace la vue', async () => {
    await mount(await makeBoard());
    const pen = { pointerType: 'pen', pointerId: 7, pressure: 0.6 };
    point('pointerdown', 300, 300, pen);
    point('pointermove', 200, 120, pen);
    expect(faded()).toBe(true);
    point('pointermove', 100, 60, pen);
    point('pointerup', 100, 60, pen);
    await settle();
    expect(written().items![0]).toMatchObject({ type: 'stroke', tool: 'pen' });
    expect(written().items![0].points).toHaveLength(3);
    await wait(700);
    expect(faded()).toBe(false);
    // Le stylet vu, seul lui dessine : le doigt déplace la vue, et l'en-tête s'efface de même.
    write.mockClear();
    const before = view();
    const finger = { pointerType: 'touch', pointerId: 9 };
    point('pointerdown', 400, 400, finger);
    point('pointermove', 400, 340, finger);
    expect(faded()).toBe(true);
    point('pointerup', 400, 340, finger);
    await settle();
    expect(view().ty).toBe(before.ty - 60);
    expect(write).not.toHaveBeenCalled();
  });

  it('ce que l’on choisit passe sous une pièce de l’en-tête : il s’efface tant que cela dure', async () => {
    await mount(await makeBoard());
    key(canvas(), { key: 'v' });
    const under = () => 'under' in shell().dataset;
    // Le post-it sous le titre (16 à 352, 48 à 80).
    act(() => probe!.setView({ zoom: 1, tx: -60, ty: -60 }));
    point('pointerdown', 140, 200);
    point('pointerup', 140, 200);
    await settle();
    expect($('.lasso-box')).not.toBeNull();
    expect(under()).toBe(true);
    // La vue s'éloigne : il revient, sans rendu de la vue (lu dans le magasin de la vue).
    act(() => probe!.setView({ zoom: 1, tx: 400, ty: 300 }));
    expect(under()).toBe(false);
    act(() => probe!.setView({ zoom: 1, tx: -60, ty: -60 }));
    expect(under()).toBe(true);
    // Plus rien de choisi : il revient.
    key($('.lasso-box')!, { key: 'Escape' });
    await settle();
    expect(under()).toBe(false);
  });
});

describe('pincement parti de l’en-tête', () => {
  const touch = (id: number) => ({ pointerType: 'touch', pointerId: id });
  const title = () => $('.head-title')!;
  const menu = () => $('.head-menu')!;

  it('un doigt seul sur le titre est au titre : le canevas ne reçoit rien', async () => {
    await mount(await makeBoard());
    const before = view();
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    expect(faded()).toBe(false);
    expect(HTMLElement.prototype.setPointerCapture).not.toHaveBeenCalled();
    pointer(title(), 'pointerup', 100, 60, touch(1));
    await settle();
    expect(view()).toEqual(before);
    expect(write).not.toHaveBeenCalled();
  });

  it('deux doigts sur l’en-tête : la vue se pince, rien ne s’écrit', async () => {
    await mount(await makeBoard());
    const before = view();
    // Le titre était en cours d'écriture : le pincement emmène le focus au canevas, sans quoi
    // l'en-tête, qui ne s'efface pas tant que le focus est dedans, resterait sous les doigts.
    const field = $<HTMLTextAreaElement>('.wb-head textarea')!;
    act(() => field.focus());
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    expect(document.activeElement).toBe(field);
    const second = pointer(menu(), 'pointerdown', 300, 60, touch(2));
    expect(document.activeElement).toBe(canvas());
    // Les deux doigts sont rendus au canevas, qui tient la suite du geste.
    expect(faded()).toBe(true);
    expect(second.defaultPrevented).toBe(true);
    const captured = vi
      .mocked(HTMLElement.prototype.setPointerCapture)
      .mock.calls.map(([id]) => id);
    expect(captured).toEqual(expect.arrayContaining([1, 2]));
    // Les doigts s'écartent : du simple au double.
    point('pointermove', 0, 60, touch(1));
    point('pointermove', 400, 60, touch(2));
    expect(view().zoom).toBeCloseTo(before.zoom * 2);
    point('pointerup', 0, 60, touch(1));
    point('pointerup', 400, 60, touch(2));
    await settle();
    expect(write).not.toHaveBeenCalled();
    // Le titre n'a pas pris le focus.
    expect($('.wb-head')!.contains(document.activeElement)).toBe(false);
    await wait(700);
    expect(faded()).toBe(false);
  });

  it('un doigt sur le titre, l’autre sur le canevas : même pincement', async () => {
    await mount(await makeBoard());
    const before = view();
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    point('pointerdown', 300, 60, touch(2));
    expect(faded()).toBe(true);
    point('pointermove', 400, 60, touch(2));
    // De 200 à 300 px d'écart.
    expect(view().zoom).toBeCloseTo(before.zoom * 1.5);
    point('pointerup', 400, 60, touch(2));
    point('pointerup', 100, 60, touch(1));
    await settle();
    expect(write).not.toHaveBeenCalled();
  });

  it('le doigt a glissé sur le titre avant que le second ne se pose : le pincement part d’où il est', async () => {
    await mount(await makeBoard());
    const before = view();
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    // Il glisse de 100 px sans quitter l'en-tête : rien ne bouge, il est encore au titre.
    // Un vrai `pointermove` ne porte aucun bouton (`button: -1`).
    pointer(title(), 'pointermove', 200, 60, { ...touch(1), button: -1 });
    expect(view()).toEqual(before);
    point('pointerdown', 400, 60, touch(2));
    // 200 px d'écart au départ (et non 300) : à 300 px, le zoom est de 1,5, sans saut.
    point('pointermove', 500, 60, touch(2));
    expect(view().zoom).toBeCloseTo(before.zoom * 1.5);
    point('pointerup', 500, 60, touch(2));
    point('pointerup', 200, 60, touch(1));
    await settle();
    expect(write).not.toHaveBeenCalled();
  });

  it('le pointeur n’est suivi sur la fenêtre que tant qu’un doigt attend sur l’en-tête', async () => {
    await mount(await makeBoard());
    const on = vi.spyOn(window, 'addEventListener');
    const off = vi.spyOn(window, 'removeEventListener');
    const moves = (spy: typeof on) =>
      spy.mock.calls.filter(([type]) => (type as string) === 'pointermove');
    // Un tracé sur le canevas : aucun écouteur de plus sur la fenêtre.
    point('pointerdown', 600, 500);
    point('pointermove', 640, 520);
    point('pointerup', 640, 520);
    expect(moves(on)).toHaveLength(0);
    // Un doigt sur le titre : suivi, puis lâché dès qu'il se lève.
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    expect(moves(on)).toHaveLength(1);
    const followed = moves(on)[0][1];
    const dropped = () => moves(off).filter(([, listener]) => listener === followed);
    expect(dropped()).toHaveLength(0);
    pointer(title(), 'pointerup', 100, 60, touch(1));
    expect(dropped()).toHaveLength(1);
    // Rendu au canevas par un pincement : lâché de même.
    pointer(title(), 'pointerdown', 100, 60, touch(1));
    expect(moves(on)).toHaveLength(2);
    point('pointerdown', 400, 60, touch(2));
    expect(dropped()).toHaveLength(2);
    point('pointerup', 400, 60, touch(2));
    point('pointerup', 100, 60, touch(1));
  });

  it('le stylet posé sur le titre reste au titre : un doigt sur le canevas ne l’emmène pas', async () => {
    await mount(await makeBoard());
    pointer(title(), 'pointerdown', 100, 60, { pointerType: 'pen', pointerId: 4 });
    expect(faded()).toBe(false);
    // Un doigt se pose sur le canevas : c'est le sien, pas un pincement avec le stylet.
    point('pointerdown', 300, 300, touch(9));
    const captured = vi
      .mocked(HTMLElement.prototype.setPointerCapture)
      .mock.calls.map(([id]) => id);
    expect(captured).toEqual([9]);
    point('pointerup', 300, 300, touch(9));
    pointer(title(), 'pointerup', 100, 60, { pointerType: 'pen', pointerId: 4 });
    await settle();
  });
});
