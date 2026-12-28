// « Redresser » un tracé déjà posé (#702) dans la vue montée, devant le moteur de démonstration :
// la commande de la barre de la sélection, ce qu'elle écrit, l'annulation, le clavier et le
// focus, la lecture seule, et l'infobulle des outils qui dit le geste de la tenue immobile.
//
// jsdom ne fait ni mise en page ni dessin : le canevas reçoit une taille posée à la main, et les
// images (`requestAnimationFrame`) sont jouées par l'essai.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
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
import { backend } from '@/lib/backend';
import type { InkPoint, Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { note, stubCanvas, stubFrames } from './test-fixtures/board';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 1280;
const HEIGHT = 800;
// Le nom lu de la commande est court, comme ceux de ses voisines ; l'infobulle dit ce qu'elle fait.
const STRAIGHTEN = 'Redresser';
const STRAIGHTEN_HINT = 'Redresser : les tracés qui ressemblent à une forme deviennent nets';

const sketch = (id: string, z: string, points: InkPoint[], more: Record<string, unknown> = {}) => ({
  id,
  type: 'stroke',
  z,
  tool: 'pen',
  color: '#123456',
  size: 4,
  points: points.map((p) => ({
    x: Math.round(p.x * 100) / 100,
    y: Math.round(p.y * 100) / 100,
    p: p.p,
  })),
  ...more,
});
// Un triangle et un losange (au surligneur) dessinés à la main, un gribouillis, et un post-it.
const triangle = sketch(
  'tri',
  'a5',
  looped(polygon(placed(TRIANGLES.quelconque, 0.4, 1.5, [500, 250]))),
);
const marked = sketch(
  'sur',
  'a6',
  looped(polygon(placed(diamond(80, 50), 0, 1, [760, 250])), { seed: 4 }),
  { tool: 'highlighter', color: '#f2c94c', size: 18 },
);
const scribble = sketch('gri', 'a7', drawn(placed(FREE.gribouillis, 0, 0.8, [600, 520])));
const BOARD = [note, triangle, marked, scribble];
/** Boucle du lasso autour de tout le tableau d'essai, en unités du plan. */
const AROUND: [number, number][] = [
  [60, 60],
  [900, 60],
  [900, 700],
  [60, 700],
  [60, 60],
];

let host: HTMLDivElement;
let root: Root;
let frames: ReturnType<typeof stubFrames>;
let probe: BoardProbe | null = null;
let write: ReturnType<typeof vi.spyOn>;

const settle = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => frames.run(2));
  }
};
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const canvas = () => $('.wb-canvas')!;
const live = () => $('.wb-live')!;
const box = () => $('.lasso-box');
const barButtons = () => all('.wb-bar button');
const straighten = () =>
  barButtons().find((b) => b.getAttribute('aria-label') === STRAIGHTEN) as
    HTMLButtonElement | undefined;
const history = () => all('.wb-history button') as HTMLButtonElement[];
const view = () => probe!.view();
const at = (x: number, y: number): [number, number] => [x + view().tx, y + view().ty];
const toasts = () => useToasts.getState().toasts.map((toast) => toast.message);

async function makeBoard(items: unknown[]): Promise<Page> {
  const created = await backend.createPage({ parentId: null, title: 'Formes', kind: 'whiteboard' });
  await backend.updatePage(created.id, { content: { schema: 1, background: 'dots', items } });
  return backend.getPage(created.id);
}
async function pointsOf(page: Page, id: string) {
  const light = (await backend.getPage(page.id)).content as {
    regions: { rx: number; ry: number }[];
  };
  const regions = await backend.getWhiteboardRegions(page.id, light.regions);
  const items = regions.flatMap((r) => r.items as { id: string; points: InkPoint[] }[]);
  return items.find((item) => item.id === id)!.points;
}
async function mount(page: Page, awaiting = false) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  write = vi.spyOn(backend, 'writeWhiteboard');
  await act(async () =>
    root.render(<WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />),
  );
  await settle();
}
function point(target: Element, type: string, x: number, y: number) {
  act(() => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        clientX: x,
        clientY: y,
        pointerId: 1,
        pointerType: 'mouse',
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
      }),
    );
  });
}
function drag(points: [number, number][]) {
  point(live(), 'pointerdown', ...points[0]);
  for (const [x, y] of points.slice(1)) point(live(), 'pointermove', x, y);
  point(live(), 'pointerup', ...points[points.length - 1]);
}
function key(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
}
const click = (element: Element | undefined | null) => act(() => (element as HTMLElement).click());
/** Entoure au lasso, en unités du plan. */
function lasso(loop: [number, number][]) {
  key(canvas(), { key: 'l' });
  drag(loop.map(([x, y]) => at(x, y)));
}
type Written = { items?: Record<string, unknown>[]; removed?: string[] };
const written = (n = -1) => (write.mock.calls.at(n)?.[1] ?? {}) as Written;

beforeEach(() => {
  frames = stubFrames();
  stubCanvas();
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: WIDTH,
    bottom: HEIGHT,
    width: WIDTH,
    height: HEIGHT,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  localStorage.clear();
  useToasts.setState({ toasts: [] });
  useWorkspace.setState({ revisions: {} });
  probe = null;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  act(() => root.unmount());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  host.remove();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('« Redresser » dans la barre de la sélection', () => {
  it('n’est proposée que si la sélection contient un tracé', async () => {
    await mount(await makeBoard(BOARD));
    // Le post-it seul : aucune commande pour l'encre.
    key(canvas(), { key: 'v' });
    drag([at(150, 150)]);
    expect($('.wb-bar')).not.toBeNull();
    expect(straighten()).toBeUndefined();
    // Avec les tracés : la commande est là, entre « Aligner » et « Devant ».
    lasso(AROUND);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 4 éléments');
    const labels = barButtons().map((b) => b.getAttribute('aria-label'));
    expect(labels.indexOf(STRAIGHTEN)).toBe(labels.indexOf('Aligner') + 1);
    expect(straighten()!.title).toBe(STRAIGHTEN_HINT);
  });

  it('sélection mêlée : seuls les tracés reconnus sont écrits, en une fois ; la sélection reste', async () => {
    const page = await makeBoard(BOARD);
    await mount(page);
    lasso(AROUND);
    click(straighten());
    await settle();
    // Une écriture : le triangle et le losange surligné, entiers, sous leur identifiant.
    expect(write).toHaveBeenCalledTimes(1);
    expect(written().removed ?? []).toEqual([]);
    expect(written().items).toEqual([
      { ...triangle, points: recognizeShape(triangle.points)!.points },
      { ...marked, points: recognizeShape(marked.points)!.points },
    ]);
    expect(recognizeShape(triangle.points)!.kind).toBe('triangle');
    expect(recognizeShape(marked.points)!.kind).toBe('diamond');
    // Le gribouillis et le post-it n'ont pas bougé ; la sélection est toujours là, entière.
    expect(await pointsOf(page, 'gri')).toEqual(scribble.points);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 4 éléments');
    expect(straighten()).toBeDefined();
    // Ce qu'un lecteur d'écran en entend ; aucun avis à l'écran quand le geste a porté.
    expect($('.wb-link-status')!.textContent).toBe('2 tracés redressés.');
    expect(toasts()).toEqual([]);
  });

  it('un seul « Annuler » rend les tracés d’origine, « Rétablir » les formes', async () => {
    const page = await makeBoard(BOARD);
    await mount(page);
    lasso(AROUND);
    click(straighten());
    await settle();
    const shaped = await pointsOf(page, 'tri');
    expect(shaped).not.toEqual(triangle.points);
    const [undo, redo] = history();
    click(undo);
    await settle();
    expect(await pointsOf(page, 'tri')).toEqual(triangle.points);
    expect(await pointsOf(page, 'sur')).toEqual(marked.points);
    // Tout est revenu d'un seul geste : il n'y a plus rien à annuler.
    expect(history()[0].disabled).toBe(true);
    click(redo);
    await settle();
    expect(await pointsOf(page, 'tri')).toEqual(shaped);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('rien de reconnu : la commande le dit, n’écrit rien et ne laisse rien à annuler', async () => {
    await mount(await makeBoard([note, scribble]));
    lasso(AROUND);
    click(straighten());
    await settle();
    expect(toasts()).toEqual(['Rien à redresser : aucun tracé choisi ne ressemble à une forme.']);
    expect(write).not.toHaveBeenCalled();
    expect(history()[0].disabled).toBe(true);
    expect(box()!.getAttribute('aria-label')).toBe('Sélection : 2 éléments');
  });

  it('déjà redressés : la seconde fois, rien n’est écrit, et l’annonce d’avant s’efface', async () => {
    await mount(await makeBoard(BOARD));
    lasso(AROUND);
    click(straighten());
    await settle();
    expect($('.wb-link-status')!.textContent).toBe('2 tracés redressés.');
    click(straighten());
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual(['Rien à redresser : aucun tracé choisi ne ressemble à une forme.']);
    expect($('.wb-link-status')!.textContent).toBe('');
  });

  it('écriture refusée : rien n’est annoncé, les tracés reviennent et l’erreur est dite', async () => {
    const page = await makeBoard(BOARD);
    await mount(page);
    lasso(AROUND);
    write.mockRejectedValueOnce({ code: 'io' });
    click(straighten());
    // Pendant l'écriture comme après son refus : la zone d'état ne dit pas « redressés ».
    expect($('.wb-link-status')!.textContent).toBe('');
    await settle();
    expect($('.wb-link-status')!.textContent).toBe('');
    expect(toasts()).toHaveLength(1);
    expect(await pointsOf(page, 'tri')).toEqual(triangle.points);
    expect(history()[0].disabled).toBe(true);
  });

  it('redresser, annuler, redresser : le même résultat est annoncé de nouveau', async () => {
    await mount(await makeBoard(BOARD));
    lasso(AROUND);
    click(straighten());
    await settle();
    click(history()[0]);
    await settle();
    // « Annuler » lâche la sélection : les tracés d'origine sont repris au lasso.
    expect(box()).toBeNull();
    lasso(AROUND);
    click(straighten());
    // L'annonce s'efface d'abord : le même texte, remis ensuite, est un changement à relire.
    expect($('.wb-link-status')!.textContent).toBe('');
    await settle();
    expect($('.wb-link-status')!.textContent).toBe('2 tracés redressés.');
  });

  it('au clavier : les flèches de la barre mènent à la commande, le focus y reste après le geste', async () => {
    await mount(await makeBoard(BOARD));
    lasso(AROUND);
    // Le cadre de la sélection a le focus ; la barre est une seule étape de tabulation, ses
    // flèches passent d'une commande à l'autre.
    expect(document.activeElement).toBe(box());
    const first = barButtons()[0];
    act(() => first.focus());
    for (let i = 0; i < 8 && document.activeElement !== straighten(); i++)
      key(document.activeElement!, { key: 'ArrowRight' });
    const button = straighten()!;
    expect(document.activeElement).toBe(button);
    // Un vrai bouton : Entrée et Espace le lancent.
    expect(button.tagName).toBe('BUTTON');
    expect(button.type).toBe('button');
    click(button);
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    // Le focus ne retombe pas sur `<body>` : il est toujours sur la commande.
    expect(document.activeElement).toBe(straighten());
    // Échap désélectionne de là, et rend le focus au canevas.
    key(straighten()!, { key: 'Escape' });
    expect($('.wb-bar')).toBeNull();
    expect(document.activeElement).toBe(canvas());
  });

  it('lecture seule (le tableau attend son journal) : rien ne se choisit, la commande n’existe pas, l’avis le dit', async () => {
    await mount(await makeBoard(BOARD), true);
    lasso(AROUND);
    await settle();
    expect(box()).toBeNull();
    expect($('.wb-bar')).toBeNull();
    expect(host.textContent).toContain('il sera modifiable dès que ses dernières modifications');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('le geste « tenir immobile » se trouve dans l’infobulle des outils', () => {
  const tool = (label: string) =>
    all('.wb-palette > .icon-btn').find((b) => b.getAttribute('aria-label') === label)!;

  it('stylo et surligneur le disent tant que « Formes » est actif ; leur nom lu reste court', async () => {
    await mount(await makeBoard(BOARD));
    expect(tool('Stylo').title).toBe(
      'Stylo : tenu immobile en fin de tracé, il en fait une forme nette (P)',
    );
    expect(tool('Surligneur').title).toBe(
      'Surligneur : tenu immobile en fin de tracé, il en fait une forme nette (H)',
    );
    // Les autres outils gardent leur infobulle.
    expect(tool('Gomme').title).toBe('Gomme (E)');
    // « Formes » coupé dans les réglages du stylo : l'infobulle ne promet plus le geste.
    click(tool('Stylo'));
    const formes = all('.wb-options [role="switch"]').find(
      (el) => el.getAttribute('aria-label') === 'Formes',
    )!;
    expect(formes.getAttribute('aria-checked')).toBe('true');
    click(formes);
    expect(tool('Stylo').title).toBe('Stylo (P)');
    expect(tool('Surligneur').title).toBe('Surligneur (H)');
  });

  it('le réglage « Formes » nomme les sept formes', async () => {
    await mount(await makeBoard(BOARD));
    click(tool('Stylo'));
    const row = all('.wb-options-row').find((el) => el.textContent?.includes('Formes'))!;
    expect(row.title).toBe(
      'Tenez le stylet immobile en fin de tracé : un trait, une flèche, un rectangle, un cercle, un triangle ou un losange devient net',
    );
  });
});
