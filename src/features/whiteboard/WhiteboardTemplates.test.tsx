// Poser un modèle sur un tableau blanc (ADR 0023 § 7 et § 8, lot W1.8) dans la vue montée, devant
// le moteur de démonstration : au milieu de la vue, à l'échelle du plan, au-dessus de
// l'empilement, choisi après la pose, annulé d'un geste ; à côté quand la place est prise, ramené
// dans le plan près d'un bord ; rien sur un tableau en lecture seule.
//
// jsdom ne fait ni mise en page ni dessin : le canevas reçoit une taille posée à la main, et les
// images (`requestAnimationFrame`) sont jouées par l'essai.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useLanguageStore } from '@/store/language';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { BOARD_TEMPLATES, useActiveBoard, type BoardTemplateId } from './activeBoard';
import { insidePlane, intersects, PLANE_LIMIT, union, viewRect, type Rect } from './geometry';
import { readObject, type BoardObject } from './model';
import { boardTemplate, groupBox, TEMPLATE_GAP } from './templates';
import { frame, note, stroke, stubCanvas, stubFrames } from './test-fixtures/board';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 1280;
const HEIGHT = 800;
const FULL = [frame, note, stroke('s1', 420, 420, 'a5', 80)];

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
const view = () => probe!.view();
const at = (x: number, y: number): [number, number] => [
  x * view().zoom + view().tx,
  y * view().zoom + view().ty,
];
const toasts = () => useToasts.getState().toasts.map((toast) => toast.message);
/** Ce que la vue montre du plan. */
const seen = () => viewRect(view(), WIDTH, HEIGHT);
const centre = (rect: Rect) => ({ x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 });
const inside = (inner: Rect, outer: Rect) =>
  inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;

async function makeBoard(items: unknown[] | null): Promise<Page> {
  const created = await backend.createPage({
    parentId: null,
    title: 'Atelier',
    kind: 'whiteboard',
  });
  if (items)
    await backend.updatePage(created.id, { content: { schema: 1, background: 'dots', items } });
  return backend.getPage(created.id);
}
type Raw = Record<string, unknown> & { id: string; z: string; type: string };
/** Tous les objets du tableau, régions comprises (la page légère n'a que l'enveloppe). */
async function everything(page: Page): Promise<Raw[]> {
  const light = (await backend.getPage(page.id)).content as {
    items: Raw[];
    regions: { rx: number; ry: number }[];
  };
  const regions = await backend.getWhiteboardRegions(page.id, light.regions);
  return [...light.items, ...regions.flatMap((r) => r.items as Raw[])];
}

async function mount(page: Page, awaiting = false) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  write = vi.spyOn(backend, 'writeWhiteboard');
  await act(async () =>
    root.render(<WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />),
  );
  await settle();
}

function point(target: Element, type: string, x: number, y: number, init: PointerEventInit = {}) {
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
        ...init,
      }),
    );
  });
}
function key(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
}
type Written = { items?: Raw[]; removed?: string[]; places?: unknown[] };
const written = (n = -1) => (write.mock.calls.at(n)?.[1] ?? {}) as Written;
/** Les objets d'une écriture, lus comme la vue les lit, et la boîte qu'ils occupent. */
const objectsOf = (items: Raw[] = []) => items.map((item) => readObject(item)!);
const boxOf = (items: Raw[] = []) => groupBox(objectsOf(items))!;
const pose = async (id: BoardTemplateId) => {
  act(() => useActiveBoard.getState().insert({ template: id }));
  await settle();
};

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
  useLanguageStore.setState({ language: 'fr' });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each(BOARD_TEMPLATES)('modèle « %s »', (id) => {
  it('tableau vide : posé en une écriture au milieu de la vue, choisi, le focus sur sa sélection', async () => {
    const page = await makeBoard(null);
    await mount(page);
    expect($('.wb-empty')).not.toBeNull();
    const middle = centre(seen());
    await pose(id);
    expect(write).toHaveBeenCalledTimes(1);
    const count = boardTemplate(id).length;
    expect(written().items).toHaveLength(count);
    expect(written().removed ?? []).toEqual([]);
    // Le cœur calcule les clés `z` : l'interface n'en envoie pas, ni de place (devant par défaut).
    for (const item of written().items!) expect('z' in item).toBe(false);
    expect(written().places).toBeUndefined();
    // Au milieu de ce que l'on voyait, à une unité près (coordonnées entières).
    const placed = centre(boxOf(written().items));
    expect(Math.abs(placed.x - middle.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(placed.y - middle.y)).toBeLessThanOrEqual(1);
    for (const item of written().items!) {
      expect(Number.isInteger(item.x)).toBe(true);
      expect(Number.isInteger(item.y)).toBe(true);
    }
    // Choisi en groupe, l'outil revenu à la sélection, et le focus sur elle, jamais sur `<body>`.
    expect(box()!.getAttribute('aria-label')).toBe(`Sélection : ${count} éléments`);
    expect(document.activeElement).toBe(box());
    expect(all('.wb-palette > .icon-btn')[0].getAttribute('aria-pressed')).toBe('true');
    // Aucun champ de texte ouvert : le modèle est posé, pas en cours de frappe.
    expect($('.wb-editor')).toBeNull();
    // Le tableau n'est plus vide, et tout le modèle est dans ce que la vue montre.
    expect($('.wb-empty')).toBeNull();
    expect(inside(boxOf(written().items), seen())).toBe(true);
    expect((await everything(page)).map((item) => item.id).sort()).toEqual(
      written()
        .items!.map((item) => item.id)
        .sort(),
    );
  });

  it('tableau plein : à côté de ce qui est là, au-dessus de l’empilement, sans rien toucher', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    const before = await everything(page);
    await pose(id);
    expect(write).toHaveBeenCalledTimes(1);
    const placed = boxOf(written().items);
    // Le cadre « Plan » occupe le milieu de la vue : le modèle se pose après lui, marge comprise.
    const taken = boxOf(before.filter((item) => item.type !== 'stroke'));
    expect(placed.x0).toBe(Math.ceil(taken.x1 + TEMPLATE_GAP));
    expect(intersects(placed, taken)).toBe(false);
    // Ce qui était là n'a pas bougé, et le modèle est devant.
    const after = await everything(page);
    expect(after.filter((item) => before.some((old) => old.id === item.id))).toEqual(before);
    const top = before
      .map((item) => item.z)
      .sort()
      .at(-1)!;
    for (const item of after.filter((i) => !before.some((old) => old.id === i.id)))
      expect(item.z > top).toBe(true);
    // La vue suit : le groupe posé est en entier à l'écran, toujours choisi.
    expect(inside(placed, seen())).toBe(true);
    expect(box()!.getAttribute('aria-label')).toBe(
      `Sélection : ${written().items!.length} éléments`,
    );
  });

  it('près du bord du plan : ramené dedans en entier, jamais posé à moitié ni refusé', async () => {
    const page = await makeBoard(null);
    await mount(page);
    act(() =>
      probe!.setView({ zoom: 1, tx: WIDTH / 2 - PLANE_LIMIT + 50, ty: HEIGHT / 2 + PLANE_LIMIT }),
    );
    await settle();
    await pose(id);
    expect(write).toHaveBeenCalledTimes(1);
    expect(written().items).toHaveLength(boardTemplate(id).length);
    const placed = boxOf(written().items);
    expect(insidePlane(placed)).toBe(true);
    // Contre les deux bords qu'il dépassait : déplacé du strict nécessaire.
    expect(placed.x1).toBe(PLANE_LIMIT);
    expect(placed.y0).toBe(-PLANE_LIMIT);
    expect(toasts()).toEqual([]);
    expect(await everything(page)).toHaveLength(written().items!.length);
  });

  it('annuler puis rétablir : un seul geste, tout le modèle à chaque fois', async () => {
    const page = await makeBoard([note]);
    await mount(page);
    await pose(id);
    const ids = written().items!.map((item) => item.id);
    const [undo, redo] = all('.wb-history button') as HTMLButtonElement[];
    expect([undo.disabled, redo.disabled]).toEqual([false, true]);
    key(box()!, { key: 'z', ctrlKey: true });
    await settle();
    expect((await everything(page)).map((item) => item.id)).toEqual(['n1']);
    expect([...written().removed!].sort()).toEqual([...ids].sort());
    expect(box()).toBeNull();
    const [undone, redoable] = all('.wb-history button') as HTMLButtonElement[];
    expect([undone.disabled, redoable.disabled]).toEqual([true, false]);
    // Le focus n'est pas tombé sur `<body>` avec la sélection.
    expect(document.activeElement).not.toBe(document.body);
    act(() => redoable.click());
    await settle();
    expect((await everything(page)).map((item) => item.id).sort()).toEqual(['n1', ...ids].sort());
    expect(write).toHaveBeenCalledTimes(3);
  });
});

describe('poser un modèle', () => {
  it('à l’échelle du plan, pas du zoom : mêmes tailles quel que soit le zoom de la vue', async () => {
    await mount(await makeBoard(null));
    const sizes = (items: Raw[]) => items.map((item) => [item.width, item.height]);
    act(() => probe!.setView({ zoom: 0.25, tx: 300, ty: 200 }));
    await settle();
    const middle = centre(seen());
    await pose('swot');
    expect(sizes(written().items!)).toEqual(
      sizes(boardTemplate('swot').map((object) => object.raw as Raw)),
    );
    const placed = centre(boxOf(written().items));
    expect(Math.abs(placed.x - middle.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(placed.y - middle.y)).toBeLessThanOrEqual(1);
    // Tout tenait à l'écran : la vue n'a pas bougé.
    expect(view()).toEqual({ zoom: 0.25, tx: 300, ty: 200 });
  });

  it('plus grand que la vue : elle s’éloigne pour le montrer en entier, sans jamais s’approcher', async () => {
    await mount(await makeBoard(null));
    act(() => probe!.setView({ zoom: 2, tx: WIDTH / 2, ty: HEIGHT / 2 }));
    await settle();
    await pose('semaineTableau');
    expect(view().zoom).toBeLessThan(1);
    expect(inside(boxOf(written().items), seen())).toBe(true);
    // Un modèle qui tient déjà ne rapproche pas une vue éloignée.
    act(() => probe!.setView({ zoom: 0.1, tx: WIDTH / 2, ty: HEIGHT / 2 + 3000 }));
    await settle();
    await pose('retrospective');
    expect(view().zoom).toBe(0.1);
  });

  it('posé hors de la vue parce que la place est prise : elle s’y rend, au même zoom', async () => {
    // Un cadre plus large que ce que montre la vue éloignée : le modèle se pose après lui.
    const wide = { ...frame, x: -7000, y: -1000, width: 14000, height: 2000 };
    await mount(await makeBoard([wide]));
    act(() => probe!.setView({ zoom: 0.1, tx: WIDTH / 2, ty: HEIGHT / 2 }));
    await settle();
    await pose('retrospective');
    const placed = boxOf(written().items);
    expect(placed.x0).toBe(7000 + TEMPLATE_GAP);
    expect(inside(placed, seen())).toBe(true);
    // À ce zoom, le modèle tient largement : la vue s'y déplace, elle ne grossit pas.
    expect(view().zoom).toBe(0.1);
  });

  it('déjà en entier à l’écran : la vue ne bouge pas', async () => {
    // La place du milieu est prise : le modèle glisse à côté, et reste visible à ce zoom.
    await mount(await makeBoard([{ ...note, x: -100, y: -100 }]));
    act(() => probe!.setView({ zoom: 0.3, tx: WIDTH / 2, ty: HEIGHT / 2 }));
    await settle();
    const before = view();
    await pose('retrospective');
    const placed = boxOf(written().items);
    expect(placed.x0).toBe(100 + TEMPLATE_GAP);
    expect(inside(placed, seen())).toBe(true);
    expect(view()).toEqual(before);
  });

  it('deux fois de suite : le second à côté du premier, sous d’autres identifiants', async () => {
    const page = await makeBoard(null);
    await mount(page);
    await pose('retrospective');
    const first = written().items!;
    act(() => probe!.setView({ zoom: 1, tx: WIDTH / 2, ty: HEIGHT / 2 }));
    await settle();
    await pose('retrospective');
    const second = written().items!;
    expect(write).toHaveBeenCalledTimes(2);
    expect(intersects(boxOf(first), boxOf(second))).toBe(false);
    expect(boxOf(second).x0).toBe(Math.ceil(boxOf(first).x1 + TEMPLATE_GAP));
    const ids = (await everything(page)).map((item) => item.id);
    expect(ids).toHaveLength(first.length * 2);
    expect(new Set(ids).size).toBe(ids.length);
    // La sélection est celle du dernier posé.
    expect(box()!.getAttribute('aria-label')).toBe(`Sélection : ${second.length} éléments`);
  });

  it('la place se juge sur tout le tableau, pas sur ce qui est monté à l’écran', async () => {
    // Un post-it loin de la vue d'ouverture : sa région n'est pas lue quand la vue y saute.
    const far = { ...note, id: 'loin', x: 60000, y: 60000 };
    const page = await makeBoard([note, far]);
    await mount(page);
    // Sans attendre la lecture de la région : la vue vient d'y arriver.
    act(() => {
      probe!.setView({ zoom: 1, tx: WIDTH / 2 - 60100, ty: HEIGHT / 2 - 60100 });
      useActiveBoard.getState().insert({ template: 'swot' });
    });
    await settle();
    const placed = boxOf(written().items);
    expect(intersects(placed, { x0: 60000, y0: 60000, x1: 60200, y1: 60200 })).toBe(false);
    expect((await everything(page)).find((item) => item.id === 'loin')).toMatchObject({
      x: 60000,
      y: 60000,
    });
  });

  it('pendant un geste en cours : le geste se termine d’abord, puis le modèle se pose', async () => {
    const page = await makeBoard([note]);
    await mount(page);
    key(canvas(), { key: 'v' });
    // Le post-it est pris et tiré de 300 vers la droite, sans relâcher.
    point(live(), 'pointerdown', ...at(150, 150));
    point(live(), 'pointermove', ...at(300, 150));
    point(live(), 'pointermove', ...at(450, 150));
    expect(write).not.toHaveBeenCalled();
    await pose('retrospective');
    // Deux écritures, dans l'ordre : le déplacement, comme au relâchement, puis le modèle entier.
    expect(write).toHaveBeenCalledTimes(2);
    expect(written(0).items).toEqual([expect.objectContaining({ id: 'n1', x: 400, y: 100 })]);
    expect(written(1).items).toHaveLength(boardTemplate('retrospective').length);
    // Le modèle ne se pose pas sur le post-it là où le geste l'a laissé.
    expect(intersects(boxOf(written(1).items), { x0: 400, y0: 100, x1: 600, y1: 300 })).toBe(false);
    // Le relâchement qui suit n'écrit plus rien, et la sélection reste celle du modèle.
    point(live(), 'pointerup', ...at(450, 150));
    await settle();
    expect(write).toHaveBeenCalledTimes(2);
    expect(box()!.getAttribute('aria-label')).toBe(
      `Sélection : ${written(1).items!.length} éléments`,
    );
    // Deux gestes à annuler, pas un mélange : le premier « Annuler » ne retire que le modèle.
    key(box()!, { key: 'z', ctrlKey: true });
    await settle();
    expect(await everything(page)).toEqual([expect.objectContaining({ id: 'n1', x: 400 })]);
  });

  it('pendant un tracé au stylo : le tracé est gardé, puis le modèle se pose', async () => {
    const page = await makeBoard(null);
    await mount(page);
    key(canvas(), { key: 'p' });
    point(live(), 'pointerdown', ...at(-500, -300));
    point(live(), 'pointermove', ...at(-450, -280));
    point(live(), 'pointermove', ...at(-400, -300));
    await pose('swot');
    expect(write).toHaveBeenCalledTimes(2);
    expect(written(0).items).toEqual([expect.objectContaining({ type: 'stroke' })]);
    expect(written(1).items).toHaveLength(boardTemplate('swot').length);
    expect((await everything(page)).filter((item) => item.type === 'stroke')).toHaveLength(1);
  });

  it('tableau en lecture seule (il attend son journal) : rien ne se pose', async () => {
    const page = await makeBoard(FULL);
    await mount(page, true);
    expect(useActiveBoard.getState().locked).toBe(true);
    for (const id of BOARD_TEMPLATES) await pose(id);
    expect(write).not.toHaveBeenCalled();
    expect(box()).toBeNull();
    expect(await everything(page)).toHaveLength(FULL.length);
  });

  it('les textes sont dans la langue de l’interface au moment de la pose', async () => {
    const page = await makeBoard(null);
    await mount(page);
    act(() => useLanguageStore.setState({ language: 'sr' }));
    await pose('semaineTableau');
    const titles = (items: Raw[]) =>
      items.filter((item) => item.type === 'frame').map((item) => item.title);
    expect(titles(written().items!).slice(0, 3)).toEqual(['Ponedeljak', 'Utorak', 'Sreda']);
    // Posés, ce sont des contenus : changer de langue ne les réécrit pas.
    act(() => useLanguageStore.setState({ language: 'en' }));
    await settle();
    expect(write).toHaveBeenCalledTimes(1);
    expect(titles(await everything(page))).toContain('Ponedeljak');
  });

  it('les objets posés sont ordinaires : on en prend un, on le déplace, on écrit dedans', async () => {
    const page = await makeBoard(null);
    await mount(page);
    await pose('swot');
    const posed = objectsOf(written().items);
    const sticky = posed.find((object: BoardObject) => object.kind === 'note')!;
    key(box()!, { key: 'Escape' });
    expect(box()).toBeNull();
    // Pris seul et tiré : une écriture de cet objet seul, le reste du modèle ne suit pas.
    const middle: [number, number] = [sticky.x + 100, sticky.y + 100];
    point(live(), 'pointerdown', ...at(...middle));
    point(live(), 'pointermove', ...at(middle[0] + 30, middle[1]));
    point(live(), 'pointerup', ...at(middle[0] + 30, middle[1]));
    await settle();
    expect(written().items).toEqual([expect.objectContaining({ id: sticky.id, x: sticky.x + 30 })]);
    expect(box()!.dataset.selected).toBe(sticky.id);
    // Et la boîte de tout le groupe reste celle d'objets que rien ne lie entre eux.
    const everythingNow = objectsOf(await everything(page));
    expect(union(null, groupBox(everythingNow)!)).toBeTruthy();
    expect(everythingNow).toHaveLength(posed.length);
  });
});
