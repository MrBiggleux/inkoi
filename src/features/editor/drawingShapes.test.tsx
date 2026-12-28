// Formes dans le bloc Dessin (#702), dans le vrai éditeur : la tenue immobile reconnaît aussi le
// triangle et le losange, et « Redresser » rend nets les tracés que le lasso a choisis.
//
// jsdom ne fait pas de mise en page : la zone de dessin reçoit une taille posée à la main (un
// pixel de l'écran vaut une unité du dessin). Ce que l'on lit est le document.
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recognizeShape } from '@/features/ink/shapes';
import {
  diamond,
  drawn,
  FREE,
  looped,
  placed,
  polygon,
  TRIANGLES,
} from '@/features/ink/test-fixtures/shapes';
import type { InkPoint, InkStroke } from '@/lib/types';
import { useLanguageStore } from '@/store/language';
import { useToasts } from '@/store/toasts';
import { documentExtensions } from './extensions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const STRAIGHTEN = 'Redresser';
const NOTHING = 'Rien à redresser : aucun tracé choisi ne ressemble à une forme.';
/** Durée de la tenue immobile (`HOLD_MS` vaut 550 ms). */
const HOLD = 620;
const HEIGHT = 700;

const whole = (points: InkPoint[]): [number, number][] =>
  points.map((p) => [Math.round(p.x), Math.round(p.y)]);
const TRIANGLE = whole(looped(polygon(placed(TRIANGLES.quelconque, 0.4, 1.5, [250, 250]))));
const DIAMOND = whole(looped(polygon(placed(diamond(90, 60), 0, 1, [600, 250])), { seed: 3 }));
const ZIGZAG = whole(drawn(placed(FREE.zigzag, 0, 1, [250, 250])));
const SCRIBBLE = whole(drawn(placed(FREE.gribouillis, 0, 1, [500, 520])));

const stroke = (id: string, points: [number, number][], more: Partial<InkStroke> = {}) =>
  ({
    id,
    tool: 'pen',
    color: '#23324d',
    size: 4,
    points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
    ...more,
  }) as InkStroke;
const rough = stroke('tri', TRIANGLE);
const marked = stroke('sur', DIAMOND, { tool: 'highlighter', color: '#f2c94c', size: 18 });
const scribble = stroke('gri', SCRIBBLE);
const AROUND: [number, number][] = [
  [20, 20],
  [960, 20],
  [960, 680],
  [20, 680],
  [20, 20],
];

/** Boucle du lasso autour du triangle seul. */
const AROUND_TRIANGLE: [number, number][] = [
  [90, 90],
  [410, 90],
  [410, 410],
  [90, 410],
  [90, 90],
];

let host: HTMLDivElement;
let editor: Editor;
let unmount: () => void;

const settle = (ms = 20) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const surface = () => host.querySelector<SVGSVGElement>('.drawing-surface')!;
const button = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.drawing-bar button')].find(
    (b) => (b.getAttribute('aria-label') ?? b.textContent?.trim()) === name,
  ) ?? null;
const strokes = () => editor.getJSON().content![0].attrs!.strokes as InkStroke[];
const toasts = () => useToasts.getState().toasts.map((t) => [t.kind, t.message]);

async function click(target: Element | null) {
  expect(target, 'élément à cliquer').toBeTruthy();
  await act(async () => target!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
}
function pointer(type: string, [clientX, clientY]: [number, number]) {
  surface().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      clientX,
      clientY,
    }),
  );
}
/** Geste sur le dessin ; `hold` : le pointeur reste posé, immobile, avant d'être levé. */
async function gesture(points: [number, number][], hold = 0) {
  await act(async () => {
    pointer('pointerdown', points[0]);
    for (const p of points.slice(1)) pointer('pointermove', p);
  });
  if (hold) await settle(hold);
  await act(async () => pointer('pointerup', points.at(-1)!));
}

async function mount(drawing: InkStroke[]) {
  const content: JSONContent = {
    type: 'doc',
    content: [{ type: 'drawing', attrs: { strokes: drawing, height: HEIGHT } }],
  };
  editor = new Editor({ extensions: documentExtensions('page'), content });
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    editor.destroy();
  };
  await act(async () => root.render(<EditorContent editor={editor} />));
  await settle();
  // Un dessin qui a déjà des tracés s'ouvre fermé : « Dessiner » sort ses outils.
  if (drawing.length) await click(button('Dessiner'));
}
async function lasso(loop: [number, number][]) {
  await click(button('Lasso : entourer des tracés, images ou textes pour les modifier'));
  await gesture(loop);
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  Element.prototype.setPointerCapture = () => undefined;
  // jsdom ne regroupe aucun événement : comme un navigateur, chaque déplacement se porte lui-même.
  PointerEvent.prototype.getCoalescedEvents = function (this: PointerEvent) {
    return [this];
  };
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, HEIGHT),
  );
  useLanguageStore.setState({ language: 'fr' });
  useToasts.setState({ toasts: [] });
});
afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
});

describe('tenue immobile dans le bloc Dessin : triangle et losange (#702)', () => {
  it.each([
    ['triangle', TRIANGLE],
    ['diamond', DIAMOND],
  ] as const)('un %s tenu immobile est posé net', async (kind, points) => {
    await mount([]);
    await gesture([...points], HOLD);
    const shape = recognizeShape(points.map(([x, y]) => ({ x, y, p: 0.5 })))!;
    expect(shape.kind).toBe(kind);
    expect(strokes()[0].points).toEqual(shape.points);
  });

  it('levé sans attendre, le triangle reste le tracé de la main ; un zigzag tenu reste un zigzag', async () => {
    await mount([]);
    await gesture(TRIANGLE);
    expect(strokes()[0].points.map((p) => [p.x, p.y])).toEqual(TRIANGLE);
    await gesture(ZIGZAG, HOLD);
    expect(strokes()[1].points.map((p) => [p.x, p.y])).toEqual(ZIGZAG);
  });
});

describe('« Redresser » au lasso du bloc Dessin (#702)', () => {
  it('les tracés reconnus deviennent nets sous leur identifiant ; un « Annuler » les rend', async () => {
    await mount([rough, marked, scribble]);
    await lasso(AROUND);
    expect(host.querySelector('.drawing-count')!.textContent).toBe('Sélection : 3 éléments');
    await click(button(STRAIGHTEN));
    expect(strokes()).toEqual([
      { ...rough, points: recognizeShape(rough.points)!.points },
      { ...marked, points: recognizeShape(marked.points)!.points },
      scribble,
    ]);
    expect(recognizeShape(rough.points)!.kind).toBe('triangle');
    expect(recognizeShape(marked.points)!.kind).toBe('diamond');
    // La sélection reste, avec ses commandes.
    expect(host.querySelector('.drawing-count')!.textContent).toBe('Sélection : 3 éléments');
    expect(toasts()).toEqual([]);
    // Ce qu'un lecteur d'écran en entend ; le nom lu du bouton est court, l'infobulle l'explique.
    const announced = host.querySelector('.drawing-bar .sr-only[aria-live="polite"]')!;
    expect(announced.textContent).toBe('2 tracés redressés.');
    expect(button(STRAIGHTEN)!.title).toBe(
      'Redresser : les tracés qui ressemblent à une forme deviennent nets',
    );
    const first = announced.firstElementChild;
    await click(button(STRAIGHTEN));
    expect(announced.textContent).toBe('');
    expect(announced.firstElementChild).not.toBe(first);
    expect(toasts()).toEqual([
      ['info', 'Rien à redresser : aucun tracé choisi ne ressemble à une forme.'],
    ]);
    useToasts.setState({ toasts: [] });
    await click(button('Annuler'));
    expect(strokes()).toEqual([rough, marked, scribble]);
    expect(button('Annuler')!.disabled).toBe(true);
  });

  it('seuls les tracés choisis changent : le losange laissé hors du lasso reste celui de la main', async () => {
    await mount([rough, marked, scribble]);
    await lasso(AROUND_TRIANGLE);
    expect(host.querySelector('.drawing-count')!.textContent).toBe('Sélection : 1 élément');
    await click(button(STRAIGHTEN));
    expect(strokes()).toEqual([
      { ...rough, points: recognizeShape(rough.points)!.points },
      marked,
      scribble,
    ]);
  });

  it('rien de reconnu : la commande le dit, n’écrit rien et ne laisse rien à annuler', async () => {
    await mount([scribble]);
    await lasso(AROUND);
    const before = editor.state.doc;
    await click(button(STRAIGHTEN));
    expect(toasts()).toEqual([['info', NOTHING]]);
    expect(editor.state.doc).toBe(before);
    expect(button('Annuler')!.disabled).toBe(true);
  });

  it('sans sélection, la commande n’est pas dans la barre', async () => {
    await mount([rough]);
    await click(button('Lasso : entourer des tracés, images ou textes pour les modifier'));
    expect(button(STRAIGHTEN)).toBeNull();
  });
});
