// Formes dans un carnet (#702), dans le vrai `NotebookEditor` : la tenue immobile reconnaît
// aussi le triangle et le losange, et « Redresser » rend nets, d'un geste, les tracés déjà posés
// que le lasso a choisis.
//
// jsdom ne fait pas de mise en page : la feuille est posée à la main en haut de la fenêtre, à
// l'échelle 1, et les canevas ne dessinent rien. Ce que l'on lit est ce qui part à
// l'enregistrement.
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

import type { InkPoint, InkStroke, NotebookContent, NotebookPage, Page } from '@/lib/types';
import { useLanguageStore } from '@/store/language';
import { useToasts } from '@/store/toasts';
import { NotebookEditor } from './NotebookEditor';
import { recognizeShape } from './shapes';
import { diamond, drawn, FREE, looped, placed, polygon, TRIANGLES } from './test-fixtures/shapes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STRAIGHTEN = 'Redresser';
const NOTHING = 'Rien à redresser : aucun tracé choisi ne ressemble à une forme.';
/** Durée de la tenue immobile (`HOLD_MS` vaut 550 ms). */
const HOLD = 620;

/** Points au pixel entier : ce qu'un écran donne au pointeur. */
const whole = (points: InkPoint[]): [number, number][] =>
  points.map((p) => [Math.round(p.x), Math.round(p.y)]);
const TRIANGLE = whole(looped(polygon(placed(TRIANGLES.quelconque, 0.4, 1.5, [300, 300]))));
const DIAMOND = whole(looped(polygon(placed(diamond(90, 60), 0, 1, [600, 300])), { seed: 3 }));
const ZIGZAG = whole(drawn(placed(FREE.zigzag, 0, 1, [300, 600])));
const SCRIBBLE = whole(drawn(placed(FREE.gribouillis, 0, 1, [600, 650])));

const stroke = (id: string, points: [number, number][], more: Partial<InkStroke> = {}) =>
  ({
    id,
    tool: 'pen',
    color: '#23324d',
    size: 3,
    points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
    ...more,
  }) as InkStroke;
const rough = stroke('tri', TRIANGLE);
const marked = stroke('sur', DIAMOND, { tool: 'highlighter', color: '#f2c94c', size: 18 });
const scribble = stroke('gri', SCRIBBLE);
const label = {
  id: 'txt',
  text: 'Plan',
  x: 120,
  y: 900,
  width: 200,
  size: 24,
  color: '#23324d',
  rotate: 0,
};
/** Boucle du lasso autour de toute l'encre de la page. */
const AROUND: [number, number][] = [
  [40, 60],
  [900, 60],
  [900, 820],
  [40, 820],
  [40, 60],
];
/** Boucle du lasso autour du triangle seul. */
const AROUND_TRIANGLE: [number, number][] = [
  [140, 140],
  [460, 140],
  [460, 460],
  [140, 460],
  [140, 140],
];
/** Boucle du lasso autour du texte seul. */
const AROUND_TEXT: [number, number][] = [
  [80, 860],
  [420, 860],
  [420, 980],
  [80, 980],
  [80, 860],
];

let host: HTMLDivElement;
let unmount: () => void;

const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const button = (name: string) =>
  $$('button').find((b) => (b.getAttribute('aria-label') ?? b.title) === name) ?? null;
const settle = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const lastSaved = () => saved.save.mock.calls.at(-1)?.[0] as NotebookContent;
const strokes = () => lastSaved().pages[0].strokes!;
const toasts = () => useToasts.getState().toasts.map((t) => [t.kind, t.message]);
const chosen = () => host.querySelector('.lasso-box')?.getAttribute('aria-label') ?? null;
/** La zone qu'un lecteur d'écran lit après « Redresser ». */
const announced = () => host.querySelector('.ink-toolbar .sr-only[aria-live="polite"]')!;

async function click(target: Element | null | undefined) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => (target as HTMLElement).click());
  await settle();
}
function pointer(type: string, [clientX, clientY]: [number, number]) {
  host.querySelector('canvas.ink-live')!.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      pointerId: 1,
      pointerType: 'mouse',
      clientX,
      clientY,
      buttons: type === 'pointerup' ? 0 : 1,
    }),
  );
}
/** Geste sur la page ; `hold` : le pointeur reste posé, immobile, avant d'être levé. */
async function gesture(points: [number, number][], hold = 0) {
  await act(async () => {
    pointer('pointerdown', points[0]);
    for (const p of points.slice(1)) pointer('pointermove', p);
  });
  if (hold) await settle(hold);
  await act(async () => pointer('pointerup', points.at(-1)!));
  await settle();
}
async function lasso(loop: [number, number][]) {
  await click($$('.ink-toolbar button').find((b) => b.title.startsWith('Lasso')));
  await gesture(loop);
}

async function mount(pages: NotebookPage[]) {
  host = document.createElement('div');
  host.className = 'page-scroll';
  Object.defineProperty(host, 'clientHeight', { value: 900 });
  host.scrollTo = (() => undefined) as typeof host.scrollTo;
  document.body.append(host);
  const content: NotebookContent = { paper: 'lined', pages };
  const page = { id: 'nb', kind: 'notebook', title: 'Formes', content } as unknown as Page;
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<NotebookEditor page={page} />));
  await settle();
}

beforeEach(() => {
  // Canevas sans dessin ; seule la mesure d'un texte rend une largeur (cadre des zones de texte).
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy(
      {},
      { get: (_, key) => (key === 'measureText' ? () => ({ width: 80 }) : () => undefined) },
    ) as never,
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
  PointerEvent.prototype.getCoalescedEvents = function (this: PointerEvent) {
    return [this];
  };
  // La feuille en haut de la fenêtre, à l'échelle 1 : un point de l'écran est un point de page.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    if (this === host) return new DOMRect(0, 0, 1000, 900);
    if (this.closest('.notebook-page')) return new DOMRect(0, 0, 1000, 1414);
    return new DOMRect(0, 0, 0, 0);
  });
  useLanguageStore.setState({ language: 'fr' });
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  saved.save.mockClear();
});

describe('tenue immobile dans un carnet : triangle et losange (#702)', () => {
  it.each([
    ['triangle', TRIANGLE],
    ['diamond', DIAMOND],
  ] as const)('un %s tenu immobile est posé net', async (kind, points) => {
    await mount([{ id: 'p1', strokes: [] }]);
    await gesture([...points], HOLD);
    const shape = recognizeShape(points.map(([x, y]) => ({ x, y, p: 0.5 })))!;
    expect(shape.kind).toBe(kind);
    expect(strokes()[0].points).toEqual(shape.points);
  });

  it('levé sans attendre, le même triangle reste le tracé de la main', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    await gesture(TRIANGLE);
    expect(strokes()[0].points).toHaveLength(TRIANGLE.length);
  });

  it('un zigzag tenu immobile reste un zigzag', async () => {
    await mount([{ id: 'p1', strokes: [] }]);
    await gesture(ZIGZAG, HOLD);
    expect(strokes()[0].points.map((p) => [p.x, p.y])).toEqual(ZIGZAG);
  });
});

describe('« Redresser » au lasso d’un carnet (#702)', () => {
  const page = (): NotebookPage[] => [
    { id: 'p1', strokes: [rough, marked, scribble], texts: [label] },
  ];

  it('les tracés reconnus deviennent nets, en une écriture, sous leur identifiant ; la sélection reste', async () => {
    await mount(page());
    await lasso(AROUND);
    expect(chosen()).toBe('Sélection : 3 éléments');
    const writes = saved.save.mock.calls.length;
    await click(button(STRAIGHTEN));
    expect(saved.save.mock.calls.length).toBe(writes + 1);
    expect(strokes()).toEqual([
      { ...rough, points: recognizeShape(rough.points)!.points },
      { ...marked, points: recognizeShape(marked.points)!.points },
      scribble,
    ]);
    expect(recognizeShape(rough.points)!.kind).toBe('triangle');
    expect(recognizeShape(marked.points)!.kind).toBe('diamond');
    expect(lastSaved().pages[0].texts).toEqual([label]);
    expect(chosen()).toBe('Sélection : 3 éléments');
    expect(toasts()).toEqual([]);
    // Ce qu'un lecteur d'écran en entend ; le nom lu du bouton est court, l'infobulle l'explique.
    expect(announced().textContent).toBe('2 tracés redressés.');
    expect(button(STRAIGHTEN)!.title).toBe(
      'Redresser : les tracés qui ressemblent à une forme deviennent nets',
    );
  });

  it('le même résultat, redit, est relu ; « rien à redresser » efface l’annonce', async () => {
    await mount(page());
    await lasso(AROUND);
    await click(button(STRAIGHTEN));
    const first = announced().firstElementChild;
    await click(button('Annuler'));
    await lasso(AROUND);
    await click(button(STRAIGHTEN));
    // Même texte, nœud neuf dans la zone `aria-live` : il est lu de nouveau.
    expect(announced().textContent).toBe('2 tracés redressés.');
    expect(announced().firstElementChild).not.toBe(first);
    await click(button(STRAIGHTEN));
    expect(announced().textContent).toBe('');
    expect(toasts()).toEqual([
      ['info', 'Rien à redresser : aucun tracé choisi ne ressemble à une forme.'],
    ]);
  });

  it('un seul « Annuler » rend les tracés de la main', async () => {
    await mount(page());
    await lasso(AROUND);
    await click(button(STRAIGHTEN));
    await click(button('Annuler'));
    expect(strokes()).toEqual([rough, marked, scribble]);
    expect((button('Annuler') as HTMLButtonElement).disabled).toBe(true);
    await click(button('Rétablir'));
    expect(strokes()[0].points).toEqual(recognizeShape(rough.points)!.points);
  });

  it('rien de reconnu : la commande le dit et n’écrit rien', async () => {
    await mount([{ id: 'p1', strokes: [scribble] }]);
    await lasso(AROUND);
    const writes = saved.save.mock.calls.length;
    await click(button(STRAIGHTEN));
    expect(toasts()).toEqual([['info', NOTHING]]);
    expect(saved.save.mock.calls.length).toBe(writes);
    expect((button('Annuler') as HTMLButtonElement).disabled).toBe(true);
  });

  it('seuls les tracés choisis changent : le losange laissé hors du lasso reste celui de la main', async () => {
    await mount(page());
    await lasso(AROUND_TRIANGLE);
    expect(chosen()).toBe('Sélection : 1 élément');
    await click(button(STRAIGHTEN));
    expect(strokes()).toEqual([
      { ...rough, points: recognizeShape(rough.points)!.points },
      marked,
      scribble,
    ]);
  });

  it('une sélection sans encre ne propose pas la commande', async () => {
    await mount(page());
    await lasso(AROUND_TEXT);
    expect(chosen()).toBe('Sélection : 1 élément');
    expect(button('Dupliquer la sélection')).not.toBeNull();
    expect(button(STRAIGHTEN)).toBeNull();
  });
});
