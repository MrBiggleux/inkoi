// La vue du tableau blanc (ADR 0023, lot W1.2) montée pour de bon devant le moteur de
// démonstration : ouverture sans écriture, outils du lot, objets à leur place, clavier, dernière
// vue gardée sur l'appareil, attente d'un journal, journal reçu pendant un tracé. Les objets du
// lot W1.3 (création, sélection, texte, collage, dépôt) : `WhiteboardObjects.test.tsx`.
//
// jsdom ne fait ni mise en page ni dessin : le canevas reçoit une taille posée à la main, les
// images (`requestAnimationFrame`) sont jouées par l'essai, et le contexte 2D est un simulacre.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { flushPendingSaves } from '@/lib/hooks';
import type { Page } from '@/lib/types';
import { useSearchTarget } from '@/store/searchTarget';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useActiveBoard } from './activeBoard';
import { PLANE_LIMIT } from './geometry';
import { BoardSession } from './session';
import { frame, note, sticker, stroke, stubCanvas, stubFrames } from './test-fixtures/board';
import { WhiteboardView, type BoardProbe } from './WhiteboardView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTH = 1280;
const HEIGHT = 800;
const VIEWS = 'notylus.whiteboard.views';

const image = {
  id: 'i1',
  type: 'image',
  z: 'a3',
  ref: 'photo.jpg',
  x: 700,
  y: 200,
  width: 200,
  ratio: 0.5,
};
const connector = {
  id: 'k1',
  type: 'connector',
  z: 'a4',
  // Dernier point connu, à côté du bord : tant que le post-it est lu, c'est son côté qui compte.
  from: { item: 'n1', side: 'right', point: { x: 280, y: 180 } },
  to: { item: 'x1', point: { x: 340, y: 340 } },
  label: 'mène à',
};
const second = { ...frame, id: 'c2', x: 3000, y: 0, title: 'Suite' };
const FULL = [
  frame,
  second,
  note,
  sticker,
  image,
  connector,
  stroke('s1', 420, 420, 'a5', 80),
  { ...note, id: 'ailleurs', x: 9000, y: 9000, text: 'Loin' },
  stroke('loin', 9000, 9300, 'a6'),
];

let host: HTMLDivElement;
let root: Root;
let frames: ReturnType<typeof stubFrames>;
let probe: BoardProbe | null = null;
let spies: {
  regions: ReturnType<typeof vi.spyOn>;
  write: ReturnType<typeof vi.spyOn>;
  update: ReturnType<typeof vi.spyOn>;
  setting: ReturnType<typeof vi.spyOn>;
};

const settle = async (rounds = 3) => {
  for (let i = 0; i < rounds; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => frames.run(2));
  }
};
const $ = <T extends Element = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const canvas = () => $('.wb-canvas')!;
const live = () => $('.wb-live')!;
const tools = () => all('.wb-palette > .icon-btn');
const view = () => probe!.view();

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

async function mount(page: Page, awaiting = false) {
  vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(awaiting);
  spies = {
    regions: vi.spyOn(backend, 'getWhiteboardRegions'),
    write: vi.spyOn(backend, 'writeWhiteboard'),
    update: vi.spyOn(backend, 'updatePage'),
    setting: vi.spyOn(backend, 'setSetting'),
  };
  await act(async () =>
    root.render(<WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />),
  );
  await settle();
}
const rerender = (page: Page) =>
  act(async () =>
    root.render(<WhiteboardView page={page} onProbe={(next) => (probe = next ?? probe)} />),
  );

function point(type: string, x: number, y: number, init: PointerEventInit = {}) {
  act(() => {
    live().dispatchEvent(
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
function drag(points: [number, number][], init: PointerEventInit = {}) {
  point('pointerdown', ...points[0], init);
  for (const [x, y] of points.slice(1)) point('pointermove', x, y, init);
  point('pointerup', ...points[points.length - 1], init);
}
function key(target: Element, init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
}
const written = (n = -1) =>
  (spies.write.mock.calls.at(n)?.[1] ?? {}) as {
    items?: { id: string; type: string; points: { x: number; y: number }[] }[];
    removed?: string[];
    background?: string;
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
  host.remove();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('ouvrir un tableau', () => {
  it('lit les régions de l’écran et n’écrit rien', async () => {
    await mount(await makeBoard(FULL));
    expect(canvas().getAttribute('role')).toBe('application');
    // Seules les régions de l'écran et de sa couronne : pas celle des objets lointains.
    const asked = spies.regions.mock.calls.flatMap((call: unknown[]) =>
      (call[1] as { rx: number; ry: number }[]).map((k) => `${k.rx},${k.ry}`),
    );
    expect(asked).toContain('0,0');
    expect(asked).not.toContain('4,4');
    expect(spies.write).not.toHaveBeenCalled();
    expect(spies.update).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('s’ouvre sur son premier cadre, sans dépasser 100 %', async () => {
    await mount(await makeBoard(FULL));
    // Le cadre (900 × 600) tient dans 1 280 × 800 : centré, à 100 %.
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2 - 410, ty: HEIGHT / 2 - 260 });
  });

  it('propose les outils de l’encre puis ceux des objets, et rien qui ne fasse rien', async () => {
    await mount(await makeBoard(FULL));
    // § 7 : sélection, main, stylo, surligneur, gomme, lasso, post-it, forme, texte, connecteur,
    // décorations.
    expect(tools().map((button) => button.getAttribute('aria-label'))).toEqual([
      'Sélection : prendre un objet ou un tracé, ou en encadrer plusieurs, pour les déplacer',
      'Main : déplacer la vue',
      'Stylo',
      'Surligneur',
      'Gomme',
      'Lasso : entourer des tracés et des objets pour les modifier',
      'Post-it',
      'Forme',
      'Texte',
      'Connecteur : glisser d’un objet à un autre pour les relier, ou toucher l’un puis l’autre',
      'Ajouter une décoration…',
      'Réglages de l’outil',
    ]);
    // Le stylo est choisi ; le zoom : pourcentage, tout afficher, mini-carte.
    expect(tools()[2].getAttribute('aria-pressed')).toBe('true');
    expect(all('.wb-zoom button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Zoom : 100 %. Revenir à 100 %',
      'Tout afficher',
      'Mini-carte',
    ]);
    expect($('.wb-minimap')).toBeNull();
  });

  it('monte les objets à leur place, près de l’écran seulement', async () => {
    await mount(await makeBoard(FULL));
    const object = (id: string) => $(`.wb-object[data-id="${id}"]`)!;
    expect(object('n1').className).toContain('note');
    expect(object('n1').textContent).toBe('Idée');
    expect(object('n1').style).toMatchObject({ left: '100px', top: '100px', width: '200px' });
    expect(object('c1').querySelector('.wb-frame-title')!.textContent).toBe('Plan');
    // Une image est placée par son centre.
    expect(object('i1').style).toMatchObject({ left: '600px', top: '150px', height: '100px' });
    // Objet d'une version plus récente : sa boîte en pointillés, sans contenu.
    expect(object('x1').className).toContain('unknown');
    expect(object('x1').textContent).toBe('');
    expect(object('x1').getAttribute('aria-label')).toMatch(/version plus récente/);
    // Il dit ce qu'il relie, puis son étiquette.
    expect($('.wb-connector')!.getAttribute('aria-label')).toBe(
      'Connecteur de Post-it : Idée à Objet créé par une version plus récente d’Inkoi : mène à',
    );
    // Le connecteur part du milieu du côté droit du post-it (100 à 300, 100 à 300), en s'en
    // écartant. L'autre bout n'a pas de côté choisi : il s'accroche au côté de son objet (300 à
    // 380) qui fait face au post-it, ici celui du haut.
    const path = $('.wb-connector > path')!.getAttribute('d')!;
    const [, startX, startY, pullX, pullY] = path.match(/^M(\S+),(\S+) C(\S+),(\S+) /)!.map(Number);
    expect([startX, startY]).toEqual([300, 200]);
    expect(pullX).toBeGreaterThan(300);
    expect(pullY).toBe(200);
    expect(path.endsWith(' 340,300')).toBe(true);
    // Loin de l'écran : rien n'est monté.
    expect($('.wb-object[data-id="ailleurs"]')).toBeNull();
  });

  it('tableau vide : une phrase et deux actions, « Dessiner » et « Ajouter un post-it »', async () => {
    await mount(await makeBoard(null));
    expect($('.wb-empty .empty-title')!.textContent).toBe(
      'Un plan sans bord, à vous de le remplir',
    );
    const actions = all('.wb-empty button');
    expect(actions.map((b) => b.textContent)).toEqual(['Dessiner', 'Ajouter un post-it']);
    key(canvas(), { key: 'v' });
    act(() => actions[0].click());
    expect($('.wb-empty')).toBeNull();
    expect(tools()[2].getAttribute('aria-pressed')).toBe('true');
    // Le bouton a disparu : le focus est sur le canevas, pas sur `<body>`.
    expect(document.activeElement).toBe(canvas());
    expect(view()).toEqual({ zoom: 1, tx: WIDTH / 2, ty: HEIGHT / 2 });
  });
});

describe('dessiner', () => {
  it('un tracé part au cœur dès le relâchement : quitter la page ensuite ne perd rien', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    drag([
      [100, 700],
      [160, 710],
      [220, 700],
    ]);
    // Écrit avant tout délai : l'appel est déjà parti quand la page se démonte.
    expect(spies.write).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const { regions } = (await backend.getPage(page.id)).content as {
      regions: { count: number }[];
    };
    const total = regions.reduce((n, region) => n + region.count, 0);
    expect(total).toBe(FULL.length - 3 + 1);
    expect(written(0).items).toMatchObject([
      { type: 'stroke', tool: 'pen', color: 'currentColor' },
    ]);
  });

  it('dessiné pendant que sa région se lit, un tracé reste à l’écran quand la lecture arrive', async () => {
    const page = await makeBoard(FULL);
    // Chaque lecture prend son instantané à l'appel, et ne répond que relâchée.
    const read = backend.getWhiteboardRegions.bind(backend);
    const waiting: (() => void)[] = [];
    vi.spyOn(backend, 'getWhiteboardRegions').mockImplementation(async (id, keys) => {
      const found = await read(id, keys);
      await new Promise<void>((resolve) => waiting.push(resolve));
      return found;
    });
    const painted = vi.spyOn(BoardSession.prototype, 'strokesIn');
    await mount(page);
    // Dans la région en cours de lecture, près du tracé s1 (420 à 500).
    const { tx, ty } = view();
    drag([
      [350 + tx, 350 + ty],
      [400 + tx, 360 + ty],
      [450 + tx, 350 + ty],
    ]);
    await settle();
    const id = written(0).items![0].id;
    // La lecture partie avant le tracé arrive après la réponse de son écriture.
    painted.mockClear();
    await act(async () => waiting.splice(0).forEach((release) => release()));
    await settle();
    const shown = painted.mock.results.flatMap((result) =>
      (result.value as { id: string }[]).map((s) => s.id),
    );
    expect(shown).toContain('s1');
    expect(shown).toContain(id);
  });

  it('changer de page en plein tracé l’écrit d’abord', async () => {
    await mount(await makeBoard(FULL));
    point('pointerdown', 100, 700);
    point('pointermove', 160, 705);
    expect(spies.write).not.toHaveBeenCalled();
    // Ce que fait `useWorkspace.open` avant de montrer une autre page.
    act(() => flushPendingSaves());
    expect(spies.write).toHaveBeenCalledTimes(1);
    expect(written(0).items![0].points).toHaveLength(2);
  });

  it('annuler et rétablir au clavier, quand le focus est dans le tableau', async () => {
    await mount(await makeBoard(FULL));
    drag([
      [100, 700],
      [200, 700],
    ]);
    await settle();
    const [undo, redo] = all('.wb-history button') as HTMLButtonElement[];
    expect([undo.disabled, redo.disabled]).toEqual([false, true]);
    const id = written(0).items![0].id;
    key(canvas(), { key: 'z', ctrlKey: true });
    await settle();
    expect(written().removed).toEqual([id]);
    expect([undo.disabled, redo.disabled]).toEqual([true, false]);
    key(canvas(), { key: 'z', ctrlKey: true, shiftKey: true });
    await settle();
    expect(written().items!.map((item) => item.id)).toEqual([id]);
    // Hors du tableau (le titre de la page), Ctrl + Z n'est pas pris.
    const title = document.body.appendChild(document.createElement('input'));
    const calls = spies.write.mock.calls.length;
    expect(key(title, { key: 'z', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(spies.write).toHaveBeenCalledTimes(calls);
  });

  it('lasso puis Suppr : tracés et objets choisis partent, l’objet inconnu reste', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'l' });
    // Une boucle autour du tracé s1 (420 à 500), du post-it, de l'objet inconnu, et du milieu du
    // connecteur qui les relie : il est pris avec eux.
    const { tx, ty } = view();
    const at = (x: number, y: number): [number, number] => [x + tx, y + ty];
    drag([at(90, 90), at(540, 90), at(540, 470), at(90, 470), at(90, 90)]);
    const box = $('.lasso-box')!;
    expect(box.getAttribute('aria-label')).toBe('Sélection : 3 éléments');
    expect(document.activeElement).toBe(box);
    key(box, { key: 'Delete' });
    await settle();
    expect(written()).toMatchObject({ removed: ['s1', 'n1', 'k1'], items: [] });
    expect($('.lasso-box')).toBeNull();
    expect(document.activeElement).toBe(canvas());
    const { items } = (await backend.getPage(page.id)).content as { items: { id: string }[] };
    expect(items.map((item) => item.id)).toEqual(['c1', 'c2']);
    expect($('.wb-object[data-id="n1"]')).toBeNull();
    // Entouré lui aussi, l'objet d'une version plus récente n'a pas été pris (§ 3).
    expect($('.wb-object[data-id="x1"]')).not.toBeNull();
  });

  it('une sélection dupliquée part sans clé d’empilement : le cœur pose la copie devant', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: 'v' });
    const { tx, ty } = view();
    drag([
      [410 + tx, 410 + ty],
      [510 + tx, 440 + ty],
    ]);
    key($('.lasso-box')!, { key: 'd', ctrlKey: true });
    await settle();
    const [copy] = written().items! as unknown as Record<string, unknown>[];
    expect(copy.id).not.toBe('s1');
    expect(copy).not.toHaveProperty('z');
    // Rangée par le cœur au-dessus de tout, original compris (« a5 »).
    const regions = await backend.getWhiteboardRegions(page.id, [{ rx: 0, ry: 0 }]);
    const stack = (regions[0].items as { id: string; z: string }[])
      .filter((item) => item.z)
      .sort((a, b) => (a.z < b.z ? -1 : 1));
    expect(stack.at(-1)!.id).toBe(copy.id);
  });

  it('une sélection déplacée s’écrit à la fin du geste, et s’arrête au bord du plan', async () => {
    const edge = PLANE_LIMIT - 60;
    await mount(await makeBoard([stroke('bord', edge - 40, 0, 'a1', 40)]));
    key(canvas(), { key: 'l' });
    const { tx, ty } = view();
    const at = (x: number, y: number): [number, number] => [x + tx, y + ty];
    drag([at(edge - 80, -40), at(edge + 30, -40), at(edge + 30, 60), at(edge - 80, 60)]);
    const box = $('.lasso-box')!;
    // Vingt pas vers la droite : le tracé s'arrête au bord, rien n'est refusé par le cœur.
    for (let i = 0; i < 6; i++) key(box, { key: 'ArrowRight', shiftKey: true });
    await settle();
    const moved = written().items![0];
    expect(Math.max(...moved.points.map((p) => p.x)) + 2).toBeLessThanOrEqual(PLANE_LIMIT);
    expect(Math.max(...moved.points.map((p) => p.x)) + 2).toBeGreaterThan(PLANE_LIMIT - 1);
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toContain(
      'Bord du tableau atteint : la sélection ne peut pas aller plus loin.',
    );
    expect(useToasts.getState().toasts.some((toast) => toast.kind === 'error')).toBe(false);
  });
});

describe('clavier', () => {
  it('une lettre par outil', async () => {
    await mount(await makeBoard(FULL));
    const pressed = () => tools().findIndex((b) => b.getAttribute('aria-pressed') === 'true');
    for (const [letter, index] of [
      ['v', 0],
      ['m', 1],
      ['p', 2],
      ['h', 3],
      ['e', 4],
      ['l', 5],
    ] as const) {
      expect(key(canvas(), { key: letter }).defaultPrevented, letter).toBe(true);
      expect(pressed(), letter).toBe(index);
    }
    // Avec Ctrl, la lettre n'est pas un outil (Ctrl + P reste à l'application).
    expect(key(canvas(), { key: 'p', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(pressed()).toBe(5);
  });

  it('+, - et 0 pour le zoom ; flèches pour la vue, Maj pour le grand pas', async () => {
    await mount(await makeBoard(FULL));
    const start = view();
    key(canvas(), { key: '+' });
    expect(view().zoom).toBeCloseTo(1.25);
    key(canvas(), { key: '-' });
    key(canvas(), { key: '-' });
    expect(view().zoom).toBeCloseTo(0.8);
    key(canvas(), { key: '0' });
    act(() => frames.run(40));
    expect(view().zoom).toBeCloseTo(1);
    const before = view();
    key(canvas(), { key: 'ArrowRight' });
    expect(view().tx).toBe(before.tx - 64);
    key(canvas(), { key: 'ArrowDown', shiftKey: true });
    expect(view().ty).toBe(before.ty - 512);
    key(canvas(), { key: 'ArrowLeft' });
    key(canvas(), { key: 'ArrowUp', shiftKey: true });
    expect(view().tx).toBeCloseTo(start.tx, 0);
    expect(spies.write).not.toHaveBeenCalled();
  });

  it('Maj + 1 : tout afficher ; sans transition quand les animations sont coupées', async () => {
    await mount(await makeBoard(FULL));
    // `matchMedia` simulé répond « réduire les animations » : la vue saute à sa place.
    key(canvas(), { key: '!', code: 'Digit1', shiftKey: true });
    const fitted = view();
    expect(fitted.zoom).toBeLessThan(0.1);
    // Tout tient : du cadre (-40) à l'objet lointain (9 200).
    expect(-40 * fitted.zoom + fitted.tx).toBeGreaterThanOrEqual(0);
    expect(9200 * fitted.zoom + fitted.tx).toBeLessThanOrEqual(WIDTH);
    // Le bouton fait la même chose.
    key(canvas(), { key: '+' });
    act(() => all('.wb-zoom button')[1].click());
    expect(view().zoom).toBeCloseTo(fitted.zoom);
  });

  it('avec les animations, la vue glisse jusqu’à sa place, à la durée du thème', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    await mount(await makeBoard(FULL));
    canvas().style.setProperty('--motion-duration', '200ms');
    const before = view();
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    key(canvas(), { key: '!', code: 'Digit1', shiftKey: true });
    // Rien n'a sauté : la vue part de là où elle était, et arrive au bout de la durée du thème.
    expect(view()).toEqual(before);
    now.mockReturnValue(1100);
    act(() => frames.run());
    expect(view().zoom).toBeGreaterThan(0.1);
    expect(view().zoom).toBeLessThan(1);
    now.mockReturnValue(1200);
    act(() => frames.run());
    expect(view().zoom).toBeLessThan(0.1);
    // Animations coupées (réglage du thème) : elle saute, même avec une durée.
    key(canvas(), { key: '0' });
    now.mockReturnValue(1400);
    act(() => frames.run());
    expect(view().zoom).toBe(1);
    document.documentElement.dataset.motion = 'off';
    try {
      key(canvas(), { key: '!', code: 'Digit1', shiftKey: true });
      expect(view().zoom).toBeLessThan(0.1);
    } finally {
      delete document.documentElement.dataset.motion;
    }
  });

  it('Maj + 2 : zoom sur la sélection', async () => {
    await mount(await makeBoard(FULL));
    key(canvas(), { key: 'v' });
    const { tx, ty } = view();
    drag([
      [410 + tx, 410 + ty],
      [510 + tx, 440 + ty],
    ]);
    expect($('.lasso-box')).not.toBeNull();
    key($('.lasso-box')!, { key: '@', code: 'Digit2', shiftKey: true });
    // Le tracé (80 de large) occupe l'écran : le zoom monte au plafond.
    expect(view().zoom).toBe(8);
    expect(460 * view().zoom + view().tx).toBeCloseTo(WIDTH / 2, 0);
  });

  it('barre d’espace tenue : le glisser déplace la vue, puis l’outil reprend', async () => {
    await mount(await makeBoard(FULL));
    const before = view();
    key(canvas(), { key: ' ' });
    expect(canvas().classList.contains('panning')).toBe(true);
    drag([
      [300, 300],
      [340, 320],
    ]);
    expect(view()).toMatchObject({ tx: before.tx + 40, ty: before.ty + 20 });
    expect(spies.write).not.toHaveBeenCalled();
    act(() => void canvas().dispatchEvent(new KeyboardEvent('keyup', { key: ' ', bubbles: true })));
    expect(canvas().classList.contains('panning')).toBe(false);
    drag([
      [300, 300],
      [340, 320],
    ]);
    expect(spies.write).toHaveBeenCalledTimes(1);
  });

  // L'objet atteint est choisi : c'est son cadre qui a le focus.
  const focused = () => (document.activeElement as HTMLElement).dataset.selected;
  const tab = (shiftKey = false) => {
    const event = key(document.activeElement!, { key: 'Tab', shiftKey });
    act(() => frames.run(2));
    return event;
  };

  it('Tab : d’un objet à l’autre dans l’ordre de lecture, cadres d’abord', async () => {
    await mount(await makeBoard(FULL.filter((item) => item !== second)));
    canvas().focus();
    // Le cadre, puis les objets à l'écran, de haut en bas et de gauche à droite.
    const order: (string | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      expect(tab().defaultPrevented).toBe(true);
      order.push(focused());
    }
    expect(order).toEqual(['c1', 'n1', 'i1', 'x1']);
    // Maj + Tab revient en arrière.
    tab(true);
    expect(focused()).toBe('i1');
    expect(document.activeElement!.className).toContain('lasso-box');
    // Rien ne s'écrit en parcourant les objets.
    expect(spies.write).not.toHaveBeenCalled();
    // Échap rend le focus au canevas, d'où Maj + Tab sort sans être retenu.
    key(document.activeElement!, { key: 'Escape' });
    expect(document.activeElement).toBe(canvas());
    expect(tab(true).defaultPrevented).toBe(false);
  });

  it('Tab : un cadre hors de l’écran y amène la vue ; au bout de la liste, Tab quitte le canevas', async () => {
    await mount(await makeBoard(FULL));
    canvas().focus();
    tab();
    expect(focused()).toBe('c1');
    tab();
    await settle();
    // Le second cadre (3 000 à 3 900) n'était pas monté : la vue y est allée, il a le focus.
    expect(focused()).toBe('c2');
    expect(3000 * view().zoom + view().tx).toBeGreaterThanOrEqual(0);
    expect(3900 * view().zoom + view().tx).toBeLessThanOrEqual(WIDTH);
    tab(true);
    await settle();
    expect(focused()).toBe('c1');
    tab();
    await settle();
    // Plus rien après lui dans cette vue : Tab n'est pas retenu, il passe aux commandes.
    expect(tab().defaultPrevented).toBe(false);
  });
});

describe('molette', () => {
  it('est prise par le canevas tant que le tableau est monté, plus après', async () => {
    await mount(await makeBoard(FULL));
    const element = canvas();
    const wheel = () => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 40 });
      act(() => void element.dispatchEvent(event));
      return event.defaultPrevented;
    };
    const { ty } = view();
    expect(wheel()).toBe(true);
    expect(view().ty).toBe(ty - 40);
    await act(async () => root.render(null));
    expect(wheel()).toBe(false);
  });
});

describe('dernière vue', () => {
  it('se déplacer n’écrit rien dans la base ; la vue revient à la réouverture', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: '+' });
    key(canvas(), { key: 'ArrowRight', shiftKey: true });
    // Outil Main : le glisser déplace la vue.
    key(canvas(), { key: 'm' });
    drag([
      [600, 400],
      [500, 380],
    ]);
    const left = view();
    for (const spy of [spies.write, spies.update, spies.setting])
      expect(spy).not.toHaveBeenCalled();
    // Gardée en quittant, dans le stockage local de cet appareil seulement.
    act(() => root.unmount());
    expect(Object.keys(JSON.parse(localStorage.getItem(VIEWS)!) as object)).toEqual([page.id]);
    for (const spy of [spies.write, spies.update, spies.setting])
      expect(spy).not.toHaveBeenCalled();
    root = createRoot(host);
    await mount(page);
    expect(view().zoom).toBeCloseTo(left.zoom, 3);
    expect(view().tx).toBeCloseTo(left.tx, -1);
    expect(view().ty).toBeCloseTo(left.ty, -1);
  });
});

describe('panneaux de la coque', () => {
  it('donne le fond, le plan des cadres et le nombre d’objets ; le fond s’écrit seul', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    const board = () => useActiveBoard.getState();
    expect(board()).toMatchObject({
      pageId: page.id,
      background: 'dots',
      count: FULL.length,
      locked: false,
      frames: [
        { id: 'c1', title: 'Plan' },
        { id: 'c2', title: 'Suite' },
      ],
    });
    expect($('.wb-pattern')!.dataset.background).toBe('dots');
    act(() => board().setBackground('grid'));
    await settle();
    expect(spies.write.mock.calls.at(-1)![1]).toEqual({ background: 'grid' });
    expect($('.wb-pattern')!.dataset.background).toBe('grid');
    expect(board().background).toBe('grid');
    // Un clic sur un cadre du plan y amène la vue.
    act(() => board().goToFrame('c2'));
    expect(3000 * view().zoom + view().tx).toBeGreaterThanOrEqual(0);
    expect(3900 * view().zoom + view().tx).toBeLessThanOrEqual(WIDTH);
    act(() => root.unmount());
    root = createRoot(host);
    expect(board().pageId).toBeNull();
  });
});

describe('tableau qui attend ses journaux', () => {
  it('se lit, avec un avis et « Faire une copie modifiable » ; rien ne s’y dessine', async () => {
    await mount(await makeBoard(FULL), true);
    const notice = $('.page-notice')!;
    expect(notice.textContent).toMatch(/Ce tableau arrive d’un autre appareil/);
    expect(notice.querySelector('button')!.textContent).toBe('Faire une copie modifiable');
    // Seule la main sert : les autres outils sont éteints, annuler aussi.
    expect(tools().map((b) => (b as HTMLButtonElement).disabled)).toEqual([
      true,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    expect(tools()[1].getAttribute('aria-pressed')).toBe('true');
    expect(useActiveBoard.getState().locked).toBe(true);
    const before = view();
    drag([
      [300, 300],
      [360, 330],
    ]);
    key(canvas(), { key: 'p' });
    drag([
      [300, 300],
      [360, 330],
    ]);
    expect(spies.write).not.toHaveBeenCalled();
    // Les objets se lisent, et la vue se déplace.
    expect($('.wb-object[data-id="n1"]')).not.toBeNull();
    expect(view().tx).toBe(before.tx + 120);
  });

  it('la copie modifiable est demandée au cœur pour ce tableau', async () => {
    const page = await makeBoard(FULL);
    const copy = vi.spyOn(backend, 'copyAwaitingPage').mockResolvedValue({ page, missingPages: 0 });
    await mount(page, true);
    await act(async () => $<HTMLButtonElement>('.page-notice button')!.click());
    expect(copy).toHaveBeenCalledWith(page.id, expect.stringContaining('Atelier'));
  });

  it('région qui attend seule : le tracé refusé reste à l’écran, est dit, puis repart', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    // L'enveloppe s'écrit, la région du tracé attend son journal : le cœur refuse.
    spies.write.mockRejectedValueOnce(new BackendError('awaitingJournal', page.id));
    const awaits = vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    drag([
      [100, 700],
      [200, 700],
    ]);
    await settle();
    const messages = () => useToasts.getState().toasts.map((toast) => toast.message);
    expect(messages().some((m) => /n’est pas encore enregistré/.test(m))).toBe(true);
    expect(probe!.stats().count).toBe(FULL.length + 1);
    // La vue se sait maintenant en attente : l'avis s'affiche, les outils s'éteignent.
    expect($('.page-notice')).not.toBeNull();
    expect((tools()[2] as HTMLButtonElement).disabled).toBe(true);
    // Le journal arrive (la page est relue après une synchronisation) : le tracé repart.
    awaits.mockResolvedValue(false);
    act(() => useWorkspace.setState({ revisions: { [page.id]: 1 } }));
    await settle();
    expect($('.page-notice')).toBeNull();
    expect(spies.write).toHaveBeenCalledTimes(2);
    expect(written().items).toHaveLength(1);
    expect(written().items![0].id).toBe(written(0).items![0].id);
  });

  it('quitter avec un tracé jamais enregistré le dit', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    spies.write.mockRejectedValueOnce(new BackendError('awaitingJournal', page.id));
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    drag([
      [100, 700],
      [200, 700],
    ]);
    await settle();
    useToasts.setState({ toasts: [] });
    act(() => root.unmount());
    root = createRoot(host);
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toEqual([
      'Un ajout n’a pas pu être enregistré avant de quitter le tableau.',
    ]);
  });
});

describe('journal reçu pendant que le tableau est ouvert', () => {
  it('la vue se met à jour sans perdre la position ni le tracé en cours', async () => {
    const page = await makeBoard(FULL);
    await mount(page);
    key(canvas(), { key: '+' });
    key(canvas(), { key: 'ArrowDown' });
    const before = view();
    const reads = spies.regions.mock.calls.length;
    // Un tracé est commencé…
    point('pointerdown', 100, 700);
    point('pointermove', 150, 705);
    // … quand un autre appareil ajoute un post-it et un tracé : la page est relue.
    await backend.writeWhiteboard(page.id, {
      items: [{ ...note, id: 'recu', x: 500, y: 100, text: 'Reçu' }, stroke('distant', 450, 500)],
    });
    spies.write.mockClear();
    await rerender(await backend.getPage(page.id));
    await settle();
    // La position n'a pas bougé, le canevas n'a pas été remonté, le nouvel objet est là.
    expect(view()).toEqual(before);
    expect(spies.regions.mock.calls.length).toBeGreaterThan(reads);
    expect($('.wb-object[data-id="recu"]')!.textContent).toBe('Reçu');
    // Le tracé en cours continue, et s'écrit au relâchement avec tous ses points.
    point('pointermove', 200, 700);
    point('pointerup', 200, 700);
    expect(spies.write).toHaveBeenCalledTimes(1);
    expect(written().items![0].points).toHaveLength(3);
  });
});

describe('ouvert depuis le bloc d’un document (lot W1.7)', () => {
  /** Centre du plan montré. */
  const centre = () => {
    const { tx, ty, zoom } = view();
    return [Math.round((WIDTH / 2 - tx) / zoom), Math.round((HEIGHT / 2 - ty) / zoom)];
  };

  it('sur le cadre montré par le bloc, même si une autre vue était gardée', async () => {
    const page = await makeBoard(FULL);
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [9000, 9000, 1, 1] }));
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: 'c2' } });
    await mount(page);
    expect(centre()).toEqual([3000 + second.width / 2, second.height / 2]);
    // La cible ne sert qu'une fois : rouvert plus tard, le tableau garde sa dernière vue.
    expect(useSearchTarget.getState().frameTarget).toBeNull();
    expect(spies.write).not.toHaveBeenCalled();
  });

  it('cadre disparu entre-temps, ou cible d’un autre tableau : la vue habituelle', async () => {
    const page = await makeBoard(FULL);
    localStorage.setItem(VIEWS, JSON.stringify({ [page.id]: [500, 400, 1, 1] }));
    useSearchTarget.setState({ frameTarget: { pageId: page.id, frameId: 'parti' } });
    await mount(page);
    expect(centre()).toEqual([500, 400]);
    expect(useSearchTarget.getState().frameTarget).toBeNull();
  });
});
