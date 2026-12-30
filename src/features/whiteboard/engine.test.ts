import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recognizeShape, straighten } from '@/features/ink/shapes';
import {
  diamond,
  drawn,
  FREE,
  looped,
  placed,
  polygon,
  TRIANGLES,
  type Xy,
} from '@/features/ink/test-fixtures/shapes';
import type { InkPoint } from '@/lib/types';
import { CanvasEngine, ViewStore, type LinkGesture, type ToolState, type Visible } from './engine';
import { PLANE_LIMIT } from './geometry';
import { BoardSession } from './session';
import {
  core,
  frame,
  note,
  pointer,
  sized,
  sticker,
  stroke,
  stubCanvas,
  stubFrames,
  tick,
} from './test-fixtures/board';

// Moteur du canevas (`engine.ts`) : gestes (stylet, doigt, second contact, paume), déplacement
// et zoom, gomme, lasso, tuiles. Rien ne s'écrit pendant un geste, tout s'écrit à sa fin.

// La reconnaissance des formes garde son vrai code : les espions ne font que compter ses appels,
// pour montrer qu'elle n'est sur aucun chemin du trait en cours (#702).
vi.mock('@/features/ink/shapes', async (original) => {
  const actual = await original<typeof import('@/features/ink/shapes')>();
  return {
    ...actual,
    recognizeShape: vi.fn(actual.recognizeShape),
    straighten: vi.fn(actual.straighten),
  };
});

const WIDTH = 1280;
const HEIGHT = 800;
const TOOLS: ToolState = {
  tool: 'pen',
  ink: 'currentColor',
  highlight: '#f2c94c',
  size: 3,
  eraser: 'stroke',
  shapes: false,
  penOnly: false,
  locked: false,
  frame: false,
};

let frames: ReturnType<typeof stubFrames>;
let draws: string[];

async function board(items: unknown[], tools: Partial<ToolState> = {}) {
  const fake = core(items);
  const root = sized(document.createElement('div'), WIDTH, HEIGHT);
  const live = sized(document.createElement('canvas'), WIDTH, HEIGHT);
  const els = {
    root,
    live,
    composite: document.createElement('canvas'),
    layer: document.createElement('div'),
    overlay: document.createElement('div'),
    pattern: document.createElement('div'),
  };
  document.body.append(root);
  const hooks = {
    onVisible: vi.fn<(visible: Visible) => void>(),
    onSelect: vi.fn<(ids: string[]) => void>(),
    onPen: vi.fn(),
    onStrokeTime: vi.fn(),
    onDrawn: vi.fn(),
    onPlace: vi.fn(),
    onDrag: vi.fn<(dx: number, dy: number, done: boolean) => void>(),
    onTap: vi.fn<(id: string) => void>(),
    onLink: vi.fn<(gesture: LinkGesture) => void>(),
  };
  let engine: CanvasEngine | null = null;
  const session = new BoardSession('tableau', fake.backend, {
    onInk: (rect, urgent) => engine?.inkChanged(rect, urgent),
  });
  session.open(fake.light());
  const store = new ViewStore({ tx: 0, ty: 0, zoom: 1 });
  engine = new CanvasEngine(session, store, els, hooks);
  engine.setTools({ ...TOOLS, ...tools });
  // Première image : les régions de l'écran sont demandées, lues, puis peintes.
  frames.run();
  await tick();
  frames.run(2);
  const created = engine;
  return {
    ...fake,
    engine: created,
    session,
    store,
    els,
    hooks,
    setTools: (next: Partial<ToolState>) => created.setTools({ ...TOOLS, ...tools, ...next }),
    /** Un geste d'un seul pointeur : appui, déplacements, relâchement. */
    drag(points: [number, number][], init: Parameters<typeof pointer>[2] = {}) {
      const [[x0, y0], ...rest] = points;
      created.pointerDown(pointer(x0, y0, init));
      for (const [x, y] of rest) created.pointerMove(pointer(x, y, init));
      const [x, y] = points[points.length - 1];
      created.pointerUp(pointer(x, y, { ...init, buttons: 0 }));
    },
  };
}
const written = (write: { items?: unknown[] } | undefined) =>
  (write?.items ?? []) as { id: string; type: string; size: number; points: InkPoint[] }[];

beforeEach(() => {
  frames = stubFrames();
  draws = stubCanvas();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tracé', () => {
  it('rien ne s’écrit pendant le geste ; au relâchement, un seul appel avec le tracé entier', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(100, 100));
    for (let x = 110; x <= 200; x += 10) b.engine.pointerMove(pointer(x, 100));
    expect(b.writes).toEqual([]);
    expect(b.hooks.onStrokeTime).toHaveBeenCalledTimes(10);
    b.engine.pointerUp(pointer(200, 100, { buttons: 0 }));
    expect(b.writes).toHaveLength(1);
    const [item] = written(b.writes[0]);
    expect(item).toMatchObject({ type: 'stroke', size: 3 });
    expect(item.points[0]).toEqual({ x: 100, y: 100, p: 0.5 });
    expect(item.points.at(-1)).toEqual({ x: 200, y: 100, p: 0.5 });
    expect(b.hooks.onDrawn).toHaveBeenCalledTimes(1);
  });

  it('seul le tracé en cours est redessiné pendant l’écriture : aucune tuile n’est repeinte', async () => {
    const b = await board([stroke('s1', 300, 300, 'a1')]);
    const tiles = vi.spyOn(b.session, 'strokesIn');
    b.engine.pointerDown(pointer(100, 100));
    for (let x = 110; x <= 300; x += 10) {
      b.engine.pointerMove(pointer(x, 100));
      frames.run();
    }
    expect(tiles).not.toHaveBeenCalled();
    b.engine.pointerUp(pointer(300, 100, { buttons: 0 }));
    frames.run();
    // À la fin, ses tuiles sont repeintes, avec lui.
    expect(tiles).toHaveBeenCalled();
  });

  it('est en unités du plan : la vue déplacée et zoomée est défaite, l’épaisseur suit l’écran', async () => {
    const b = await board([]);
    b.engine.setView({ tx: 200, ty: 100, zoom: 2 });
    b.drag([
      [300, 300],
      [400, 300],
    ]);
    const [item] = written(b.writes[0]);
    expect(item.points[0]).toMatchObject({ x: 50, y: 100 });
    expect(item.points.at(-1)).toMatchObject({ x: 100, y: 100 });
    // 3 px choisis à l'écran, à 200 % : 1,5 unité du plan.
    expect(item.size).toBe(1.5);
  });

  it('le surligneur est trois fois plus épais et prend sa couleur', async () => {
    const b = await board([], { tool: 'highlighter', size: 6 });
    b.drag([
      [10, 10],
      [60, 10],
    ]);
    expect(b.writes[0].items).toMatchObject([{ tool: 'highlighter', color: '#f2c94c', size: 18 }]);
  });

  it('s’arrête au bord du plan au lieu d’être refusé par le cœur', async () => {
    const b = await board([]);
    b.engine.setView({ tx: -(PLANE_LIMIT - 100) + 640, ty: 400, zoom: 1 });
    // Le plan finit à 100 px à droite du milieu de l'écran.
    b.drag([
      [700, 400],
      [760, 400],
      [900, 400],
    ]);
    const [item] = written(b.writes[0]);
    expect(Math.max(...item.points.map((p) => p.x))).toBe(PLANE_LIMIT - 3);
  });

  it('un pointeur annulé abandonne le tracé', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(100, 100));
    b.engine.pointerMove(pointer(150, 100));
    b.engine.pointerUp(pointer(150, 100), true);
    expect(b.writes).toEqual([]);
    expect(b.engine.busy).toBe(false);
  });

  it('la page quittée en plein tracé : `finish` l’écrit', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(100, 100));
    b.engine.pointerMove(pointer(150, 100));
    expect(b.engine.busy).toBe(true);
    b.engine.finish();
    expect(written(b.writes[0])[0].points).toHaveLength(2);
    // Une seconde fois : plus rien à finir.
    b.engine.finish();
    expect(b.writes).toHaveLength(1);
  });

  it('tenu immobile, un trait à main levée devient une ligne nette', async () => {
    const b = await board([], { shapes: true });
    vi.useFakeTimers();
    b.engine.pointerDown(pointer(100, 100));
    for (let i = 1; i <= 30; i++) b.engine.pointerMove(pointer(100 + i * 8, 100 + (i % 2) * 3));
    vi.advanceTimersByTime(600);
    b.engine.pointerUp(pointer(340, 100, { buttons: 0 }));
    const [item] = written(b.writes[0]);
    // Tous les points sont sur la droite qui joint ses deux bouts.
    const [first, last] = [item.points[0], item.points.at(-1)!];
    const off = item.points.map(
      (p) =>
        Math.abs(
          (last.y - first.y) * p.x - (last.x - first.x) * p.y + last.x * first.y - last.y * first.x,
        ) / Math.hypot(last.x - first.x, last.y - first.y),
    );
    expect(Math.max(...off)).toBeLessThan(0.5);
    vi.useRealTimers();
  });

  it('la forme posée ne bouge plus : le stylet qui repart n’y ajoute rien', async () => {
    const b = await board([], { shapes: true });
    vi.useFakeTimers();
    b.engine.pointerDown(pointer(100, 100));
    for (let i = 1; i <= 30; i++) b.engine.pointerMove(pointer(100 + i * 8, 100 + (i % 2) * 3));
    vi.advanceTimersByTime(600);
    // La main tremble ou s'écarte avant de se lever : la ligne reste celle qui a été reconnue.
    b.engine.pointerMove(pointer(420, 260));
    b.engine.pointerMove(pointer(500, 400));
    b.engine.pointerUp(pointer(500, 400, { buttons: 0 }));
    const [item] = written(b.writes[0]);
    expect(Math.max(...item.points.map((p) => p.y))).toBeLessThan(110);
    expect(Math.max(...item.points.map((p) => p.x))).toBeLessThan(345);
    vi.useRealTimers();
  });
});

describe('stylet, doigt et paume', () => {
  it('le stylet dessine, avec sa pression, et se fait connaître', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(100, 100, { type: 'pen', pressure: 0.8 }));
    b.engine.pointerMove(pointer(160, 100, { type: 'pen', pressure: 0.3 }));
    b.engine.pointerUp(pointer(160, 100, { type: 'pen', buttons: 0 }));
    expect(b.hooks.onPen).toHaveBeenCalled();
    expect(written(b.writes[0])[0].points.map((p) => p.p)).toEqual([0.8, 0.3]);
  });

  it('« stylet seulement » : le doigt déplace la vue et n’écrit rien', async () => {
    const b = await board([], { penOnly: true });
    b.drag(
      [
        [400, 300],
        [460, 340],
      ],
      { type: 'touch', id: 7 },
    );
    expect(b.writes).toEqual([]);
    expect(b.store.get()).toEqual({ tx: 60, ty: 40, zoom: 1 });
    // Le stylet, lui, dessine toujours.
    b.drag(
      [
        [100, 100],
        [150, 100],
      ],
      { type: 'pen', id: 2 },
    );
    expect(b.writes).toHaveLength(1);
  });

  it('sans « stylet seulement », le doigt dessine', async () => {
    const b = await board([]);
    b.drag(
      [
        [400, 300],
        [460, 340],
      ],
      { type: 'touch', id: 7 },
    );
    expect(b.writes).toHaveLength(1);
    expect(b.store.get()).toEqual({ tx: 0, ty: 0, zoom: 1 });
  });

  it('un second contact abandonne le tracé et pince la vue, sous les doigts', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(400, 400, { type: 'touch', id: 1 }));
    b.engine.pointerMove(pointer(420, 400, { type: 'touch', id: 1 }));
    expect(b.engine.busy).toBe(true);
    b.engine.pointerDown(pointer(600, 400, { type: 'touch', id: 2 }));
    expect(b.engine.busy).toBe(false);
    // Les doigts s'écartent du double autour de leur milieu (510, 400).
    b.engine.pointerMove(pointer(330, 400, { type: 'touch', id: 1 }));
    b.engine.pointerMove(pointer(690, 400, { type: 'touch', id: 2 }));
    const view = b.store.get();
    expect(view.zoom).toBeCloseTo(2);
    expect(510 * view.zoom + view.tx).toBeCloseTo(510);
    b.engine.pointerUp(pointer(330, 400, { type: 'touch', id: 1, buttons: 0 }));
    b.engine.pointerUp(pointer(690, 400, { type: 'touch', id: 2, buttons: 0 }));
    // Le tracé commencé n'est jamais écrit.
    expect(b.writes).toEqual([]);
  });

  it('la paume posée pendant que le stylet écrit ne pince pas et n’abandonne rien', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(100, 100, { type: 'pen', id: 1 }));
    b.engine.pointerMove(pointer(140, 100, { type: 'pen', id: 1 }));
    b.engine.pointerDown(pointer(500, 600, { type: 'touch', id: 8 }));
    b.engine.pointerDown(pointer(560, 640, { type: 'touch', id: 9 }));
    b.engine.pointerMove(pointer(180, 100, { type: 'pen', id: 1 }));
    b.engine.pointerUp(pointer(180, 100, { type: 'pen', id: 1, buttons: 0 }));
    expect(written(b.writes[0])[0].points).toHaveLength(3);
    expect(b.store.get().zoom).toBe(1);
  });

  it('le stylet remplace le tracé que la paume avait commencé', async () => {
    const b = await board([]);
    b.engine.pointerDown(pointer(500, 600, { type: 'touch', id: 8 }));
    b.engine.pointerMove(pointer(505, 602, { type: 'touch', id: 8 }));
    b.engine.pointerDown(pointer(100, 100, { type: 'pen', id: 1 }));
    b.engine.pointerMove(pointer(150, 100, { type: 'pen', id: 1 }));
    b.engine.pointerUp(pointer(150, 100, { type: 'pen', id: 1, buttons: 0 }));
    b.engine.pointerUp(pointer(505, 602, { type: 'touch', id: 8, buttons: 0 }));
    expect(b.writes).toHaveLength(1);
    expect(written(b.writes[0])[0].points[0]).toMatchObject({ x: 100, y: 100 });
  });

  it('le bouton gomme du stylet efface, quel que soit l’outil', async () => {
    const b = await board([stroke('s1', 100, 100, 'a1')]);
    b.drag(
      [
        [110, 102],
        [130, 108],
      ],
      { type: 'pen', buttons: 32 },
    );
    expect(b.writes[0]).toMatchObject({ removed: ['s1'], items: [] });
  });
});

describe('déplacement et zoom', () => {
  it('barre d’espace, bouton du milieu ou outil Main : le glisser déplace la vue', async () => {
    const b = await board([]);
    const move: [number, number][] = [
      [300, 300],
      [350, 320],
    ];
    b.engine.holdSpace(true);
    b.drag(move);
    b.engine.holdSpace(false);
    expect(b.store.get()).toEqual({ tx: 50, ty: 20, zoom: 1 });
    b.drag(move, { button: 1 });
    expect(b.store.get()).toEqual({ tx: 100, ty: 40, zoom: 1 });
    b.setTools({ tool: 'hand' });
    b.drag(move);
    expect(b.store.get()).toEqual({ tx: 150, ty: 60, zoom: 1 });
    expect(b.writes).toEqual([]);
  });

  it('molette : défilement, Maj pour l’horizontale, Ctrl pour zoomer sous le pointeur', async () => {
    const b = await board([]);
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent('wheel', { clientX: 400, clientY: 300, ...init });
      const stop = vi.spyOn(event, 'preventDefault');
      b.engine.wheel(event);
      return stop;
    };
    wheel({ deltaY: 120 });
    expect(b.store.get()).toEqual({ tx: 0, ty: -120, zoom: 1 });
    wheel({ deltaY: 120, shiftKey: true });
    expect(b.store.get()).toEqual({ tx: -120, ty: -120, zoom: 1 });
    // Le zoom garde la page immobile (`preventDefault`) et le point sous le pointeur en place.
    const before = b.store.get();
    const world = (400 - before.tx) / before.zoom;
    const stop = wheel({ deltaY: -500, ctrlKey: true });
    expect(stop).toHaveBeenCalled();
    const after = b.store.get();
    expect(after.zoom).toBeCloseTo(2);
    expect(world * after.zoom + after.tx).toBeCloseTo(400);
  });

  it('le zoom s’arrête à 2 % et à 800 %', async () => {
    const b = await board([]);
    b.engine.zoomAround(1e-6);
    expect(b.store.get().zoom).toBe(0.02);
    b.engine.zoomAround(1e9);
    expect(b.store.get().zoom).toBe(8);
  });

  it('« tout afficher » montre les régions et les cadres, sans lire un objet de plus', async () => {
    const b = await board([frame, stroke('loin', 9000, 7000, 'a5')]);
    const reads = b.reads.length;
    const view = b.engine.fitView()!;
    expect(b.reads).toHaveLength(reads);
    // Tout tient à l'écran : du cadre (-40, -40) au tracé lointain.
    expect(-40 * view.zoom + view.tx).toBeGreaterThanOrEqual(0);
    expect(9040 * view.zoom + view.tx).toBeLessThanOrEqual(WIDTH);
    expect(7012 * view.zoom + view.ty).toBeLessThanOrEqual(HEIGHT);
    expect((await board([])).engine.fitView()).toBeNull();
  });

  it('« tout afficher » ne cadre rien sous l’en-tête posé sur le canevas (§ 7)', async () => {
    const b = await board([frame, stroke('loin', 9000, 7000, 'a5')]);
    const plain = b.engine.fitView()!;
    // La vue mesure l'en-tête de la page et le dit au moteur.
    b.engine.keepTop(120);
    expect(b.engine.size).toEqual({ width: WIDTH, height: HEIGHT, top: 120 });
    const view = b.engine.fitView()!;
    // Le haut du cadre (-40) est sous l'en-tête, le tracé lointain toujours à l'écran.
    expect(-40 * view.zoom + view.ty).toBeGreaterThanOrEqual(120);
    expect(7012 * view.zoom + view.ty).toBeLessThanOrEqual(HEIGHT);
    expect(-40 * plain.zoom + plain.ty).toBeLessThan(120);
  });

  it('animations coupées : la vue saute ; sinon elle glisse jusqu’à la cible', async () => {
    const b = await board([]);
    const target = { tx: -3000, ty: 200, zoom: 0.5 };
    b.engine.moveTo(target, 0);
    expect(b.store.get()).toEqual(target);
    // Avec une durée : des images intermédiaires, puis la cible.
    b.engine.setView({ tx: 0, ty: 0, zoom: 1 });
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    b.engine.moveTo(target, 200);
    expect(b.store.get()).toEqual({ tx: 0, ty: 0, zoom: 1 });
    now.mockReturnValue(1100);
    frames.run();
    const half = b.store.get();
    expect(half.zoom).toBeLessThan(1);
    expect(half.zoom).toBeGreaterThan(0.5);
    now.mockReturnValue(1300);
    frames.run();
    expect(b.store.get().zoom).toBeCloseTo(0.5);
    expect(b.store.get().tx).toBeCloseTo(-3000);
  });
});

describe('lecture seule (le tableau attend son journal)', () => {
  it('rien ne se dessine, ne s’efface ni ne se choisit : le glisser déplace la vue', async () => {
    for (const tool of ['pen', 'highlighter', 'eraser', 'lasso', 'select'] as const) {
      const b = await board([stroke('s1', 300, 300, 'a1')], { tool, locked: true });
      b.drag([
        [290, 290],
        [360, 330],
      ]);
      expect(b.writes, tool).toEqual([]);
      expect(b.hooks.onSelect, tool).not.toHaveBeenCalled();
      expect(b.store.get(), tool).toEqual({ tx: 70, ty: 40, zoom: 1 });
    }
  });
});

describe('gomme', () => {
  const all = [
    frame,
    note,
    sticker,
    stroke('s1', 320, 320, 'a3', 80),
    stroke('s2', 600, 600, 'a4'),
  ];

  it('par tracé : le tracé touché part en entier, au relâchement seulement', async () => {
    const b = await board(all, { tool: 'eraser' });
    b.engine.pointerDown(pointer(330, 322));
    b.engine.pointerMove(pointer(350, 328));
    expect(b.writes).toEqual([]);
    b.engine.pointerUp(pointer(350, 328, { buttons: 0 }));
    expect(b.writes).toEqual([{ items: [], removed: ['s1'] }]);
  });

  it('ne prend ni post-it, ni cadre, ni objet inconnu, même en passant dessus', async () => {
    const b = await board(all, { tool: 'eraser' });
    // De part en part du post-it (100 à 300), de l'objet inconnu (300 à 380) et du cadre.
    b.drag([
      [120, 150],
      [200, 200],
      [340, 340],
      [370, 360],
      [800, 500],
    ]);
    const removed = b.writes.flatMap((write) => write.removed ?? []);
    expect(removed).toEqual(['s1']);
    expect(b.writes.every((write) => written(write).every((item) => item.type === 'stroke'))).toBe(
      true,
    );
    await tick();
    const kept = (id: string) => b.all().find((item) => item.id === id);
    expect(kept('x1')).toEqual(sticker);
    expect(kept('n1')).toEqual(note);
    expect(kept('c1')).toEqual(frame);
    expect(kept('s2')).toBeDefined();
  });

  it('par zone : le tracé est coupé, le premier morceau garde son identifiant', async () => {
    const b = await board([stroke('long', 100, 400, 'a3', 400)], {
      tool: 'eraser',
      eraser: 'area',
    });
    b.drag([
      [300, 406],
      [302, 406],
    ]);
    expect(b.writes).toHaveLength(1);
    const pieces = written(b.writes[0]);
    expect(b.writes[0].removed).toEqual([]);
    expect(pieces).toHaveLength(2);
    expect(pieces[0].id).toBe('long');
    expect(pieces[1].id).not.toBe('long');
    // Les deux morceaux gardent la place du tracé dans l'empilement.
    expect(pieces.map((piece) => (piece as unknown as { z: string }).z)).toEqual(['a3', 'a3']);
    expect(Math.max(...pieces[0].points.map((p) => p.x))).toBeLessThan(300);
    expect(Math.min(...pieces[1].points.map((p) => p.x))).toBeGreaterThan(300);
  });

  it('un tracé dont un point est illisible n’est pris ni par la gomme ni par le lasso', async () => {
    // Le réécrire perdrait le point que cette version ne sait pas lire.
    const broken = {
      ...stroke('abîmé', 320, 320, 'a3', 80),
      points: [
        { x: 320, y: 320, p: 0.5 },
        { x: 'x', y: 0 },
        { x: 400, y: 330, p: 0.5 },
      ],
    };
    const b = await board([broken, stroke('sain', 320, 360, 'a4', 80)], { tool: 'eraser' });
    b.drag([
      [330, 300],
      [360, 380],
    ]);
    expect(b.writes).toEqual([{ items: [], removed: ['sain'] }]);
    await tick();
    b.setTools({ tool: 'lasso' });
    b.drag([
      [300, 300],
      [420, 300],
      [420, 350],
      [300, 350],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith([]);
    expect(b.all().map((item) => item.id)).toEqual(['abîmé']);
  });

  it('sans rien toucher, rien n’est écrit ; annulée, elle rend ce qu’elle cachait', async () => {
    const b = await board(all, { tool: 'eraser' });
    b.drag([
      [900, 100],
      [950, 120],
    ]);
    expect(b.writes).toEqual([]);
    b.engine.pointerDown(pointer(330, 322));
    b.engine.pointerUp(pointer(330, 322), true);
    expect(b.writes).toEqual([]);
    expect(b.session.strokesIn({ x0: 0, y0: 0, x1: 1000, y1: 1000 }).map((s) => s.id)).toEqual([
      's1',
      's2',
    ]);
  });
});

describe('lasso et sélection', () => {
  const all = [
    note,
    sticker,
    stroke('s1', 320, 320, 'a3'),
    stroke('s2', 340, 350, 'a4'),
    stroke('s3', 900, 600, 'a5'),
  ];
  const loop: [number, number][] = [
    [80, 80],
    [420, 80],
    [420, 420],
    [80, 420],
    [80, 80],
  ];

  it('le lasso prend les tracés et les objets entourés, jamais un objet inconnu', async () => {
    const b = await board(all, { tool: 'lasso' });
    b.drag(loop);
    // Le post-it et l'objet inconnu sont dans la boucle : le post-it est pris, l'inconnu non
    // (aucun outil ne le modifie, § 3).
    expect(b.hooks.onSelect).toHaveBeenCalledWith(['s1', 's2', 'n1']);
    expect(b.writes).toEqual([]);
  });

  it('la sélection, partie du vide, encadre dans un rectangle', async () => {
    const b = await board(all, { tool: 'select' });
    b.drag([
      [306, 292],
      [390, 345],
    ]);
    // Le centre de l'objet inconnu est dans le rectangle : il n'est pas pris.
    expect(b.hooks.onSelect).toHaveBeenCalledWith(['s1']);
    expect(b.hooks.onDrag).not.toHaveBeenCalled();
  });

  it('un toucher prend ce qui est dessous, le tracé avant l’objet, ou vide la sélection', async () => {
    const b = await board(all, { tool: 'select' });
    // Le tracé passe sur l'objet inconnu : l'encre est au-dessus, c'est elle qui est prise.
    b.drag([
      [340, 325],
      [341, 325],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['s1']);
    b.drag([
      [150, 150],
      [150, 151],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['n1']);
    // Un objet inconnu se prend seul, pour que sa boîte puisse être supprimée.
    b.drag([
      [310, 370],
      [310, 371],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['x1']);
    b.drag([
      [700, 600],
      [700, 601],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith([]);
    // Un toucher n'est pas un déplacement.
    expect(b.hooks.onDrag).not.toHaveBeenCalled();
  });

  it('outil Sélection sur un objet : il est pris, tiré sans rien écrire, puis rendu à la vue', async () => {
    const b = await board(all, { tool: 'select' });
    b.engine.pointerDown(pointer(150, 150));
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['n1']);
    b.engine.pointerMove(pointer(170, 160));
    b.engine.pointerMove(pointer(250, 190));
    expect(b.hooks.onDrag).toHaveBeenLastCalledWith(100, 40, false);
    expect(b.writes).toEqual([]);
    b.engine.pointerUp(pointer(250, 190, { buttons: 0 }));
    // La vue écrit le déplacement, une fois : le moteur, lui, n'écrit jamais un objet.
    expect(b.hooks.onDrag).toHaveBeenLastCalledWith(100, 40, true);
    expect(b.hooks.onDrag.mock.calls.filter(([, , done]) => done)).toHaveLength(1);
    expect(b.writes).toEqual([]);
  });

  it('geste abandonné pendant qu’un objet est tiré : il revient, rien n’est écrit', async () => {
    const b = await board(all, { tool: 'select' });
    b.engine.pointerDown(pointer(150, 150));
    b.engine.pointerMove(pointer(250, 190));
    b.engine.pointerUp(pointer(250, 190, { buttons: 0 }), true);
    expect(b.hooks.onDrag).toHaveBeenLastCalledWith(0, 0, false);
    expect(b.writes).toEqual([]);
  });

  it('de loin, les objets ne sont que des aplats : seuls les tracés se prennent', async () => {
    const b = await board(all, { tool: 'select' });
    b.engine.setView({ zoom: 0.2, tx: 0, ty: 0 });
    frames.run(2);
    // Le post-it (100 à 300) est à 20 à 60 px à l'écran.
    b.drag([
      [40, 40],
      [40, 41],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith([]);
  });

  it('de loin, une décoration est un aplat de sa teinte', async () => {
    const styles = new Set<unknown>();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      new Proxy(
        {},
        {
          get: () => () => undefined,
          set: (_, key, value) => (key === 'fillStyle' && styles.add(value), true),
        },
      ) as never,
    );
    // Chaque jeton a son nom pour valeur : le canevas dit lequel il a pris.
    vi.stubGlobal('getComputedStyle', () => ({
      color: 'encre',
      getPropertyValue: (n: string) => n,
    }));
    const star = { id: 'd', type: 'decoration', decor: 'sticker', motif: 'star', tone: 'warn' };
    const b = await board([{ ...star, z: 'a1', x: 100, y: 100, width: 110, height: 110 }]);
    b.engine.setView({ zoom: 0.2, tx: 0, ty: 0 });
    frames.run(2);
    expect(styles).toContain('--warn');
    expect(styles).not.toContain('--text-muted');
  });

  it('ombres suspendues le temps d’un zoom, pas d’un déplacement', async () => {
    const b = await board(all);
    const zooming = () => b.els.layer.classList.contains('zooming');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    b.engine.setView({ zoom: 1, tx: 50, ty: 0 });
    frames.run(2);
    expect(zooming()).toBe(false);
    b.engine.setView({ zoom: 0.9, tx: 50, ty: 0 });
    frames.run(2);
    vi.advanceTimersByTime(150);
    // Le geste continue : elles attendent sa fin.
    b.engine.setView({ zoom: 0.8, tx: 50, ty: 0 });
    frames.run(2);
    vi.advanceTimersByTime(150);
    expect(zooming()).toBe(true);
    vi.advanceTimersByTime(60);
    expect(zooming()).toBe(false);
  });

  it('pendant un geste sur la sélection, ses tracés quittent les tuiles sans rien écrire', async () => {
    const b = await board(all, { tool: 'lasso' });
    const ids = new Set(['s1', 's2']);
    const transform = { dx: 40, dy: 0, scale: 1, angle: 0, origin: { x: 350, y: 340 } };
    const before = draws.length;
    b.engine.previewSelection(ids, transform);
    expect(draws.length).toBeGreaterThan(before);
    expect(b.writes).toEqual([]);
    b.engine.previewSelection(null, null);
    expect(b.writes).toEqual([]);
  });
});

describe('tuiles et régions', () => {
  it('ne lit que les régions de l’écran et de sa couronne', async () => {
    const b = await board([
      stroke('ici', 100, 100, 'a1'),
      stroke('voisin', 2100, 100, 'a2'),
      stroke('loin', 9000, 9000, 'a3'),
    ]);
    const asked = b.reads
      .flat()
      .map((key) => `${key.rx},${key.ry}`)
      .sort();
    expect(asked).toEqual(['0,0', '1,0']);
    // En s'approchant, la région lointaine est lue à son tour.
    b.engine.setView({ tx: -8500, ty: -8500, zoom: 1 });
    frames.run();
    await tick();
    expect(b.reads.flat().map((key) => `${key.rx},${key.ry}`)).toContain('4,4');
  });

  it('monte les objets près de l’écran, et aucun de loin', async () => {
    const b = await board([frame, note, sticker, { ...note, id: 'ailleurs', x: 9000, y: 9000 }]);
    const last = () => b.hooks.onVisible.mock.lastCall![0];
    expect(last().objects.map((o) => o.id)).toEqual(['c1', 'n1', 'x1']);
    // De loin (25 % et moins), les objets sont peints dans les tuiles : aucun élément monté.
    b.engine.setView({ tx: 0, ty: 0, zoom: 0.2 });
    frames.run();
    expect(last().objects).toEqual([]);
  });

  it('`painted` attend que tout ce que montre la vue soit lu et peint', async () => {
    const b = await board([stroke('s1', 100, 100, 'a1')]);
    let done = false;
    void b.engine.painted().then(() => (done = true));
    frames.run(2);
    await tick();
    expect(done).toBe(true);
    // Une vue sur une région pas encore lue : pas avant sa lecture.
    done = false;
    const far = await board([stroke('loin', 9000, 9000, 'a1')]);
    far.engine.setView({ tx: -8500, ty: -8500, zoom: 1 });
    void far.engine.painted().then(() => (done = true));
    frames.run(2);
    expect(done).toBe(false);
    await tick();
    frames.run(3);
    await tick();
    expect(done).toBe(true);
  });

  it('une tuile ne se peint pas avant la lecture de ce qu’elle montre', async () => {
    const b = await board([stroke('loin', 9000, 9000, 'a1')]);
    const tiles = vi.spyOn(b.session, 'strokesIn');
    /** Tuiles peintes qui couvrent le tracé lointain. */
    const over = () =>
      tiles.mock.calls.filter(([r]) => r.x0 <= 9010 && r.x1 >= 9010 && r.y0 <= 9005 && r.y1 >= 9005)
        .length;
    b.engine.setView({ tx: -8500, ty: -8500, zoom: 1 });
    frames.run(2);
    // Les tuiles vides d'à côté sont peintes ; celle du tracé attend sa région.
    expect(tiles).toHaveBeenCalled();
    expect(over()).toBe(0);
    await tick();
    frames.run(2);
    // Peinte une fois, complète : pas une première fois sans le tracé.
    expect(over()).toBe(1);
  });

  it('suit la densité de l’écran quand la fenêtre change d’écran sans changer de taille', async () => {
    const queries: { media: string; change?: () => void }[] = [];
    vi.stubGlobal('matchMedia', (media: string) => {
      const query: (typeof queries)[number] = { media };
      queries.push(query);
      return {
        matches: true,
        addEventListener: (_type: string, listener: () => void) => (query.change = listener),
        removeEventListener: () => (query.change = undefined),
      };
    });
    vi.stubGlobal('devicePixelRatio', 1);
    const b = await board([stroke('s1', 100, 100, 'a1')]);
    expect(b.els.composite.width).toBe(WIDTH);
    expect(queries.at(-1)!.media).toBe('(resolution: 1dppx)');
    // Écran dense : les canevas et les tuiles passent à sa densité, et l'écoute la suit.
    vi.stubGlobal('devicePixelRatio', 2);
    queries.at(-1)!.change!();
    expect(b.els.composite.width).toBe(WIDTH * 2);
    expect(b.els.live.height).toBe(HEIGHT * 2);
    frames.run(2);
    expect(b.engine.stats().tileBudget).toBe(2 * 96 * 1024 * 1024);
    expect(queries.at(-1)!.media).toBe('(resolution: 2dppx)');
    expect(queries.at(-2)!.change).toBeUndefined();
    b.engine.destroy();
    expect(queries.at(-1)!.change).toBeUndefined();
  });

  it('garde ses tuiles sous le plafond de la plateforme', async () => {
    const b = await board([stroke('s1', 100, 100, 'a1')]);
    const stats = b.engine.stats();
    expect(stats.tiles).toBeGreaterThan(0);
    expect(stats.tileBudget).toBe(96 * 1024 * 1024);
    expect(stats.tileBytes).toBeLessThanOrEqual(stats.tileBudget);
    expect(stats.evicted).toBe(0);
  });
});

describe('outils qui posent un objet', () => {
  it('post-it : un clic donne le point, un glisser le rectangle ; le moteur n’écrit rien', async () => {
    const b = await board([], { tool: 'note' });
    b.drag([
      [200, 150],
      [201, 150],
    ]);
    expect(b.hooks.onPlace).toHaveBeenLastCalledWith('note', { x: 200, y: 150 });
    b.drag([
      [500, 300],
      [420, 240],
      [300, 200],
    ]);
    expect(b.hooks.onPlace).toHaveBeenLastCalledWith('note', {
      x0: 300,
      y0: 200,
      x1: 500,
      y1: 300,
    });
    expect(b.writes).toEqual([]);
    expect(b.hooks.onDrawn).not.toHaveBeenCalled();
  });

  it('forme, ou cadre quand l’outil Forme en pose un ; un texte se pose d’un clic', async () => {
    const b = await board([], { tool: 'shape' });
    b.drag([
      [100, 100],
      [300, 220],
    ]);
    expect(b.hooks.onPlace).toHaveBeenLastCalledWith('shape', expect.objectContaining({ x1: 300 }));
    b.setTools({ tool: 'shape', frame: true });
    b.drag([
      [100, 100],
      [300, 220],
    ]);
    expect(b.hooks.onPlace).toHaveBeenLastCalledWith('frame', expect.objectContaining({ y1: 220 }));
    b.setTools({ tool: 'text' });
    b.drag([
      [100, 100],
      [300, 220],
    ]);
    // Un texte n'a pas de hauteur à tirer : il part du point d'appui.
    expect(b.hooks.onPlace).toHaveBeenLastCalledWith('text', { x: 100, y: 100 });
  });

  it('en lecture seule, l’outil ne pose rien : le geste déplace la vue', async () => {
    const b = await board([], { tool: 'note', locked: true });
    b.drag([
      [200, 150],
      [260, 190],
    ]);
    expect(b.hooks.onPlace).not.toHaveBeenCalled();
    expect(b.store.get()).toMatchObject({ tx: 60, ty: 40 });
  });
});

describe('texte plus haut que l’écran', () => {
  const tall = {
    id: 't9',
    type: 'text',
    z: 'a1',
    x: 100,
    y: 0,
    width: 300,
    fontSize: 20,
    text: Array(90).fill('Une ligne de texte').join('\n'),
  };
  /** La vue au milieu du texte : sa première ligne est 1 000 unités plus haut. */
  const inside = { zoom: 1, tx: 0, ty: -1000 };

  it('il reste monté quand on descend dedans', async () => {
    const b = await board([tall]);
    b.engine.setView(inside);
    frames.run(2);
    expect(b.hooks.onVisible.mock.lastCall![0].objects.map((o) => o.id)).toEqual(['t9']);
    // Bien plus bas que sa dernière ligne (2 340) : il n'est plus monté.
    b.engine.setView({ zoom: 1, tx: 0, ty: -4000 });
    frames.run(2);
    expect(b.hooks.onVisible.mock.lastCall![0].objects).toEqual([]);
  });

  it('tableau rouvert au milieu du texte : sa région d’origine est lue, il est monté', async () => {
    const fake = core([tall]);
    const els = {
      root: sized(document.createElement('div'), WIDTH, HEIGHT),
      live: sized(document.createElement('canvas'), WIDTH, HEIGHT),
      composite: document.createElement('canvas'),
      layer: document.createElement('div'),
      overlay: document.createElement('div'),
      pattern: document.createElement('div'),
    };
    const onVisible = vi.fn<(visible: Visible) => void>();
    const session = new BoardSession('tableau', fake.backend);
    session.open(fake.light());
    // La vue de départ est déjà plus bas que la région du texte ne le laisse voir par sa ligne.
    const engine = new CanvasEngine(session, new ViewStore(inside), els, {
      onVisible,
      onSelect: vi.fn(),
    });
    engine.setTools(TOOLS);
    frames.run();
    await tick();
    frames.run(2);
    expect(fake.reads.flat()).toContainEqual({ rx: 0, ry: 0 });
    expect(onVisible.mock.lastCall![0].objects.map((o) => o.id)).toEqual(['t9']);
  });

  it('encadré du milieu au bas, son centre compris : il est pris', async () => {
    const b = await board([tall], { tool: 'select' });
    b.engine.setView(inside);
    frames.run(2);
    // Du plan (50, 1 050) à (450, 1 700) : le centre du texte (250, 1 170) est dedans.
    b.drag([
      [50, 50],
      [250, 400],
      [450, 700],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['t9']);
  });

  it('touché au milieu : il est pris, comme par sa première ligne', async () => {
    const b = await board([tall], { tool: 'select' });
    b.engine.setView(inside);
    frames.run(2);
    b.drag([
      [200, 300],
      [200, 301],
    ]);
    expect(b.hooks.onSelect).toHaveBeenLastCalledWith(['t9']);
  });
});

describe('objets et encre', () => {
  it('la gomme ne prend que de l’encre : passée sur un post-it, elle n’écrit rien', async () => {
    const b = await board([note, stroke('s1', 600, 600, 'a3')], { tool: 'eraser' });
    b.drag([
      [120, 120],
      [200, 200],
      [280, 280],
    ]);
    await tick();
    expect(b.writes).toEqual([]);
    expect(b.session.object('n1')).toBeDefined();
  });

  it('un objet écrit est donné à la vue dans le même tour, sans attendre une image', async () => {
    const b = await board([note]);
    b.hooks.onVisible.mockClear();
    const moved = { ...b.session.object('n1')!, x: 400 };
    void b.session.commit({ remove: [], put: [moved] });
    // Aucune image n'a été jouée : la liste montée suit déjà le tableau.
    expect(b.hooks.onVisible).toHaveBeenCalled();
    expect(b.hooks.onVisible.mock.lastCall![0].objects.map((o) => o.x)).toEqual([400]);
  });

  it('la hauteur d’un texte est celle que l’écran lui a donnée', async () => {
    const text = {
      id: 't1',
      type: 'text',
      z: 'a1',
      x: 50,
      y: 50,
      width: 200,
      text: 'Long',
      fontSize: 20,
    };
    const b = await board([text, note]);
    const object = b.session.object('t1')!;
    expect(b.engine.heightOf(object)).toBeNull();
    const element = document.createElement('div');
    element.dataset.id = 't1';
    Object.defineProperty(element, 'offsetHeight', { value: 78 });
    b.els.layer.append(element);
    expect(b.engine.heightOf(object)).toBe(78);
    // Un objet qui porte sa hauteur ne demande rien à l'écran.
    expect(b.engine.heightOf(b.session.object('n1')!)).toBe(200);
  });
});

describe('connecteurs (lot W1.4)', () => {
  const shape = {
    ...note,
    id: 'f1',
    type: 'shape',
    shape: 'rounded',
    x: 500,
    y: 100,
    width: 160,
    height: 90,
  };
  // Du côté droit du post-it (300, 200) au côté gauche de la forme (500, 145), en ligne droite.
  const link = {
    id: 'k1',
    type: 'connector',
    z: 'a9',
    from: { item: 'n1', point: { x: 300, y: 200 } },
    to: { item: 'f1', point: { x: 500, y: 145 } },
    path: 'straight',
  };
  const onLine = (x: number) => ({ x, y: 200 - ((x - 300) * 55) / 200 });

  it('se prend par son tracé ; au doigt, de plus loin, sans prendre la place d’un objet', async () => {
    const { engine } = await board([note, shape, link]);
    const mid = onLine(400);
    expect(engine.pick(mid)).toBe('k1');
    // À 12 unités du trait (zoom 100 %) : pas à la souris, oui au doigt (44 px de zone en tout).
    expect(engine.pick({ x: mid.x, y: mid.y + 12 })).toBeNull();
    expect(engine.pick({ x: mid.x, y: mid.y + 12 }, true)).toBe('k1');
    expect(engine.pick({ x: mid.x, y: mid.y + 30 }, true)).toBeNull();
    // Dans le post-it, à 14 unités du bout du trait : c'est le post-it, même au doigt.
    expect(engine.pick({ x: 290, y: 190 }, true)).toBe('n1');
    // Tout près du trait, c'est le connecteur, qui passe devant l'objet qu'il touche.
    expect(engine.pick({ x: 297, y: 200 }, true)).toBe('k1');
  });

  it('un connecteur caché sous un objet ne lui prend pas le clic ; dessiné dessus, si', async () => {
    // Un post-it posé par-dessus le trait (clé plus haute) : là où passe le trait invisible,
    // c'est le post-it.
    const cover = { ...note, id: 'dessus', z: 'b0', x: 350, y: 120, width: 100, height: 100 };
    const under = { ...link, z: 'a5' };
    const hidden = await board([note, shape, under, cover]);
    expect(hidden.engine.pick(onLine(400))).toBe('dessus');
    // Le même trait au-dessus du post-it (clé plus haute) : c'est lui.
    const shown = await board([note, shape, { ...link, z: 'c0' }, cover]);
    expect(shown.engine.pick(onLine(400))).toBe('k1');
  });

  it('outil Sélection : un connecteur déjà choisi seul, touché de nouveau, s’ouvre', async () => {
    const { engine, hooks } = await board([note, shape, link], { tool: 'select' });
    const mid = onLine(400);
    const touch = () => {
      engine.pointerDown(pointer(mid.x, mid.y));
      engine.pointerUp(pointer(mid.x, mid.y, { buttons: 0 }));
    };
    touch();
    expect(hooks.onTap).not.toHaveBeenCalled();
    engine.setSelection(['k1']);
    touch();
    expect(hooks.onTap).toHaveBeenCalledWith('k1');
  });

  it('outil Sélection : toucher le tracé le choisit ; le lasso le prend par son milieu', async () => {
    const { engine, hooks, setTools } = await board([note, shape, link], { tool: 'select' });
    const mid = onLine(400);
    engine.pointerDown(pointer(mid.x, mid.y));
    engine.pointerUp(pointer(mid.x, mid.y, { buttons: 0 }));
    expect(hooks.onSelect).toHaveBeenLastCalledWith(['k1']);
    setTools({ tool: 'lasso' });
    const loop: [number, number][] = [
      [350, 130],
      [450, 130],
      [450, 230],
      [350, 230],
      [350, 130],
    ];
    const [[x0, y0], ...rest] = loop;
    engine.pointerDown(pointer(x0, y0));
    for (const [x, y] of rest) engine.pointerMove(pointer(x, y));
    engine.pointerUp(pointer(x0, y0, { buttons: 0 }));
    expect(hooks.onSelect).toHaveBeenLastCalledWith(['k1']);
  });

  it('outil Connecteur : d’un objet à l’autre, sans rien écrire lui-même', async () => {
    const { engine, hooks, writes } = await board([note, shape], { tool: 'connector' });
    const onLink = hooks.onLink;
    engine.pointerDown(pointer(150, 150));
    engine.pointerMove(pointer(400, 150));
    engine.pointerMove(pointer(580, 150));
    engine.pointerUp(pointer(580, 150, { buttons: 0 }));
    expect(onLink.mock.calls.map(([g]) => [g.phase, g.from, g.over, g.moved])).toEqual([
      ['move', 'n1', 'n1', false],
      ['move', 'n1', null, true],
      ['move', 'n1', 'f1', true],
      ['end', 'n1', 'f1', true],
    ]);
    // Parti du vide : rien ne commence.
    onLink.mockClear();
    engine.pointerDown(pointer(1000, 700));
    engine.pointerUp(pointer(1000, 700, { buttons: 0 }));
    expect(onLink).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
  });

  it('ne monte que les connecteurs près de l’écran : un objet monté, ou un trait qui le traverse', async () => {
    const far = (id: string, x: number) => ({ ...note, id, x, y: 9000 });
    const across = {
      ...link,
      id: 'k-traverse',
      from: { item: 'g', point: { x: -9000, y: 300 } },
      to: { item: 'd', point: { x: 9000, y: 300 } },
    };
    const away = {
      ...link,
      id: 'k-loin',
      from: { item: 'g', point: { x: -9000, y: 9000 } },
      to: { item: 'd', point: { x: 9000, y: 9000 } },
    };
    const b = await board([note, shape, far('g', -9000), far('d', 9000), link, across, away]);
    const last = () => b.hooks.onVisible.mock.lastCall![0];
    expect(
      last()
        .connectors.map((c) => c.id)
        .sort(),
    ).toEqual(['k-traverse', 'k1']);
    // De loin, aucun : ils sont des traits sur le canevas.
    b.engine.setView({ tx: 0, ty: 0, zoom: 0.2 });
    frames.run();
    expect(last().connectors).toEqual([]);
  });

  it('un lien abandonné en plein geste le dit (second contact, pointeur annulé)', async () => {
    const { engine, hooks } = await board([note, shape], { tool: 'connector' });
    engine.pointerDown(pointer(150, 150));
    engine.pointerMove(pointer(400, 150));
    engine.cancel();
    expect(hooks.onLink.mock.lastCall![0]).toMatchObject({ phase: 'cancel', from: 'n1' });
  });

  it('de loin, un trait par connecteur ; en pointillés seulement si un bout a disparu', async () => {
    const lost = { ...link, id: 'k2', to: { item: 'parti', point: { x: 900, y: 900 } } };
    const b = await board([note, shape, link, lost]);
    b.engine.setView({ tx: 0, ty: 0, zoom: 0.2 });
    draws.length = 0;
    frames.run(2);
    // Deux passes (plein, puis pointillé), chacune ne trace que les siens : un trait chacun.
    expect(draws.filter((call) => call === 'lineTo')).toHaveLength(2);
    expect(draws.filter((call) => call === 'setLineDash').length).toBeGreaterThanOrEqual(2);
  });

  it('de loin, il n’est plus qu’un trait : rien à prendre', async () => {
    const { engine, store } = await board([note, shape, link]);
    store.set({ tx: 0, ty: 0, zoom: 0.2 });
    expect(engine.pick(onLine(400), true)).toBeNull();
  });
});

describe('redresser un tracé déjà posé (#702)', () => {
  /** Un tracé enregistré, fait de points dessinés à la main. */
  const sketch = (id: string, points: InkPoint[], more: Record<string, unknown> = {}) => ({
    id,
    type: 'stroke',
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
  const triangleAt = (x: number, y: number, scale = 2): Xy[] =>
    placed(TRIANGLES.quelconque, 0.4, scale, [x, y]);
  const triangle = sketch('tri', looped(polygon(triangleAt(300, 300))), { z: 'a3', tilt: 12 });
  const highlighted = sketch(
    'sur',
    looped(polygon(placed(diamond(90, 60), 0, 1, [700, 300])), { seed: 4 }),
    { z: 'a4', tool: 'highlighter', color: '#f2c94c', size: 18 },
  );
  const scribble = sketch('gri', drawn(placed(FREE.gribouillis, 0, 1, [500, 600])), { z: 'a5' });
  const all = [note, sticker, triangle, highlighted, scribble];
  const points = (b: Awaited<ReturnType<typeof board>>, id: string) =>
    (b.all().find((item) => item.id === id) as unknown as { points: InkPoint[] }).points;

  it('sélection mêlée : seuls les tracés reconnus changent, en une écriture, sous leur identifiant', async () => {
    const b = await board(all, { tool: 'select' });
    expect(b.engine.straighten(['n1', 'x1', 'tri', 'sur', 'gri']).found).toBe(2);
    await tick();
    // Une seule écriture : les deux tracés entiers, rien de retiré, ni objet ni gribouillis.
    expect(b.writes).toHaveLength(1);
    expect(b.writes[0].removed ?? []).toEqual([]);
    const items = written(b.writes[0]) as unknown as Record<string, unknown>[];
    expect(items.map((item) => item.id)).toEqual(['tri', 'sur']);
    // Même identifiant, même clé, même outil, même couleur, même épaisseur, champ inconnu gardé.
    expect(items[0]).toEqual({
      ...triangle,
      points: recognizeShape(triangle.points)!.points,
    });
    expect(items[1]).toEqual({
      ...highlighted,
      points: recognizeShape(highlighted.points)!.points,
    });
    expect(recognizeShape(triangle.points)!.kind).toBe('triangle');
    expect(recognizeShape(highlighted.points)!.kind).toBe('diamond');
    // Ce qui ne ressemble à rien reste tel quel ; aucun tracé de plus, aucun de moins.
    expect(points(b, 'gri')).toEqual(scribble.points);
    expect(
      b
        .all()
        .map((item) => item.id)
        .sort(),
    ).toEqual(['gri', 'n1', 'sur', 'tri', 'x1']);
  });

  it('200 tracés d’un coup : une seule écriture, un seul geste à annuler', async () => {
    // Trois formes sur quatre, un gribouillis sur quatre, rangés sur l'écran.
    const many = Array.from({ length: 200 }, (_, i) => {
      const at: Xy = [60 + (i % 20) * 60, 60 + Math.floor(i / 20) * 70];
      const path =
        i % 4 === 0
          ? looped(polygon(placed(TRIANGLES.quelconque, 0.4, 0.5, at)), { seed: i, step: 3 })
          : i % 4 === 1
            ? looped(polygon(placed(diamond(24, 18), 0, 1, at)), { seed: i, step: 3 })
            : i % 4 === 2
              ? looped(polygon(placed(TRIANGLES.rectangle, 2, 0.5, at)), { seed: i, step: 3 })
              : drawn(placed(FREE.gribouillis, 0, 0.3, at), { seed: i, step: 3 });
      return sketch(`t${i}`, path);
    });
    const b = await board(many, { tool: 'select' });
    const start = performance.now();
    expect(b.engine.straighten(many.map((item) => item.id)).found).toBe(150);
    const spent = performance.now() - start;
    await tick();
    expect(b.writes).toHaveLength(1);
    expect(written(b.writes[0])).toHaveLength(150);
    await b.session.undo();
    expect(b.session.canUndo).toBe(false);
    expect(points(b, 't0')).toEqual(many[0].points);
    expect(points(b, 't197')).toEqual(many[197].points);
    // Large marge : 34 à 45 ms mesurés à froid dans le conteneur (docs/PERFORMANCE.md).
    expect(spent).toBeLessThan(500);
  });

  it('un seul « Annuler » rend tous les tracés d’origine, « Rétablir » les formes', async () => {
    const b = await board(all, { tool: 'select' });
    b.engine.straighten(['tri', 'sur', 'gri']);
    await tick();
    const shaped = { tri: points(b, 'tri'), sur: points(b, 'sur') };
    expect(shaped.tri).not.toEqual(triangle.points);
    await b.session.undo();
    expect(points(b, 'tri')).toEqual(triangle.points);
    expect(points(b, 'sur')).toEqual(highlighted.points);
    // Rien d'autre à annuler : le geste n'a fait qu'une entrée d'historique.
    expect(b.session.canUndo).toBe(false);
    await b.session.redo();
    expect(points(b, 'tri')).toEqual(shaped.tri);
    expect(points(b, 'sur')).toEqual(shaped.sur);
    expect(b.writes).toHaveLength(3);
  });

  it('rien de reconnu : rien n’est écrit, rien n’entre dans l’historique', async () => {
    const b = await board(all, { tool: 'select' });
    expect(b.engine.straighten(['gri', 'n1', 'x1']).found).toBe(0);
    await tick();
    expect(b.writes).toEqual([]);
    expect(b.session.canUndo).toBe(false);
  });

  it('une forme déjà nette n’est pas réécrite : la commande lancée deux fois n’écrit qu’une fois', async () => {
    const b = await board(all, { tool: 'select' });
    expect(b.engine.straighten(['tri', 'sur']).found).toBe(2);
    await tick();
    expect(b.engine.straighten(['tri', 'sur']).found).toBe(0);
    await tick();
    expect(b.writes).toHaveLength(1);
  });

  it.each([0.25, 1, 4])(
    'à %s de zoom : reconnu tel qu’on le voit, écrit en unités du plan',
    async (zoom) => {
      // Le même triangle de 200 unités, dessiné à ce zoom (des points tous les 5 pixels à l'écran).
      const corners = triangleAt(300, 300);
      const seen = looped(polygon(corners.map(([x, y]): Xy => [x * zoom, y * zoom]))).map((p) => ({
        x: p.x / zoom,
        y: p.y / zoom,
        p: p.p,
      }));
      const stroke = sketch('tri', seen);
      const b = await board([stroke], { tool: 'select' });
      b.store.set({ tx: 0, ty: 0, zoom });
      expect(b.engine.straighten(['tri']).found).toBe(1);
      await tick();
      const next = points(b, 'tri');
      // La forme que la tenue immobile aurait faite à ce zoom, ni plus ni moins.
      expect(next).toEqual(recognizeShape(stroke.points, zoom)!.points);
      // Ses sommets sont ceux du plan, à 4 pixels d'écran près ; ses points, tous les 4 pixels.
      for (const [x, y] of corners)
        expect(Math.min(...next.map((p) => Math.hypot(p.x - x, p.y - y)))).toBeLessThan(4 / zoom);
      const gap = Math.hypot(next[1].x - next[0].x, next[1].y - next[0].y) * zoom;
      expect(gap).toBeGreaterThan(3.4);
      expect(gap).toBeLessThan(4.6);
    },
  );

  it('les seuils sont ceux de l’écran : un petit tracé vu de loin reste de l’écriture', async () => {
    const small = sketch('tri', looped(polygon(triangleAt(300, 300, 0.6)), { noise: 1, step: 2 }));
    const b = await board([small], { tool: 'select' });
    b.store.set({ tx: 0, ty: 0, zoom: 0.25 });
    expect(b.engine.straighten(['tri']).found).toBe(0);
    b.store.set({ tx: 0, ty: 0, zoom: 1 });
    expect(b.engine.straighten(['tri']).found).toBe(1);
  });

  it('lecture seule (le tableau attend son journal) : rien n’est redressé', async () => {
    const b = await board(all, { tool: 'select', locked: true });
    expect(b.engine.straighten(['tri', 'sur']).found).toBe(0);
    await tick();
    expect(b.writes).toEqual([]);
  });

  it('un tracé qui n’est pas lu ici, ou dont un point est illisible, reste tel quel', async () => {
    // Loin de l'écran : sa région n'est pas lue, la session ne le connaît pas.
    const far = sketch('loin', looped(polygon(triangleAt(60000, 60000))), { z: 'a6' });
    const broken = {
      ...sketch('cas', looped(polygon(triangleAt(300, 600))), { z: 'a7' }),
    };
    (broken.points as unknown[])[3] = { x: 'illisible', y: 0, p: 0.5 };
    const b = await board([far, broken, triangle], { tool: 'select' });
    expect(b.session.stroke('loin')).toBeUndefined();
    expect(b.engine.straighten(['loin', 'cas', 'tri']).found).toBe(1);
    await tick();
    expect(written(b.writes[0]).map((item) => item.id)).toEqual(['tri']);
  });

  it('au bord du plan, une forme qui en sortirait n’est pas écrite', async () => {
    // Une flèche dont la pointe touche le bord : ses barbes redessinées le dépasseraient.
    const edge = PLANE_LIMIT - 3;
    const arrow = sketch(
      'fle',
      drawn(
        [
          [edge - 150, 300],
          [edge - 150, 0],
          [edge - 150 - 22, 20],
          [edge - 150, 0],
          [edge - 150 + 20, 22],
        ].map(([x, y]): Xy => [x + 148, y + 100]),
        { noise: 0.5 },
      ),
    );
    expect(recognizeShape(arrow.points)?.kind).toBe('arrow');
    const b = await board([arrow], { tool: 'select' });
    b.engine.setView({ tx: -(edge - 600), ty: 0, zoom: 1 });
    frames.run();
    await tick();
    expect(b.session.stroke('fle')).toBeDefined();
    expect(b.engine.straighten(['fle']).found).toBe(0);
    await tick();
    expect(b.writes).toEqual([]);
  });

  it('le refus du cœur défait le geste à l’écran et sort de l’historique', async () => {
    const b = await board(all, { tool: 'select' });
    b.next.error = { code: 'awaitingJournal' };
    const { found, kept } = b.engine.straighten(['tri']);
    // Envoyé, mais pas gardé : c'est `kept` qui s'annonce.
    expect(found).toBe(1);
    expect(await kept).toBe(0);
    await tick();
    expect(b.session.stroke('tri')!.points).toEqual(triangle.points);
    expect(b.session.canUndo).toBe(false);
  });

  it('écriture faite : le cœur a gardé chaque tracé redressé', async () => {
    const b = await board(all, { tool: 'select' });
    const { found, kept } = b.engine.straighten(['tri', 'sur', 'gri']);
    expect(found).toBe(2);
    expect(await kept).toBe(2);
    // Rien d'envoyé : rien de gardé non plus.
    expect(await b.engine.straighten(['gri']).kept).toBe(0);
  });
});

describe('tenue immobile : triangle et losange (#702)', () => {
  /** Dessine un contour au pointeur, tient immobile, relâche : ce qui est écrit. */
  async function held(outline: Xy[], zoom = 1) {
    const b = await board([], { shapes: true });
    b.store.set({ tx: 0, ty: 0, zoom });
    vi.useFakeTimers();
    const path = looped(polygon(outline), { noise: 1, step: 6 });
    b.engine.pointerDown(pointer(path[0].x, path[0].y));
    for (const p of path.slice(1)) b.engine.pointerMove(pointer(p.x, p.y));
    vi.advanceTimersByTime(600);
    const last = path[path.length - 1];
    b.engine.pointerUp(pointer(last.x, last.y, { buttons: 0 }));
    vi.useRealTimers();
    return written(b.writes[0])[0].points;
  }
  /** Sommets d'un tracé net : les points où il tourne, et ses deux bouts. */
  const corners = (points: InkPoint[]) =>
    points.filter((b, i) => {
      if (i === 0 || i === points.length - 1) return true;
      const [a, c] = [points[i - 1], points[i + 1]];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      return (
        Math.abs(cross) > 0.05 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y)
      );
    });

  it('le trait en cours ne passe jamais par la reconnaissance : elle n’attend que la tenue immobile', async () => {
    const b = await board([], { shapes: true });
    b.store.set({ tx: 0, ty: 0, zoom: 1 });
    const calls = () =>
      vi.mocked(recognizeShape).mock.calls.length + vi.mocked(straighten).mock.calls.length;
    const before = calls();
    vi.useFakeTimers();
    // Un long triangle (plus de 400 points), dessiné, affiché image après image, puis levé.
    const path = looped(polygon(placed(TRIANGLES.quelconque, 0.4, 3, [500, 400])), { step: 1.5 });
    expect(path.length).toBeGreaterThan(400);
    b.engine.pointerDown(pointer(path[0].x, path[0].y));
    for (const [i, p] of path.slice(1).entries()) {
      b.engine.pointerMove(pointer(p.x, p.y));
      if (i % 10 === 0) frames.run();
    }
    // Juste avant la fin de la tenue : toujours rien.
    vi.advanceTimersByTime(500);
    frames.run();
    expect(calls()).toBe(before);
    const last = path[path.length - 1];
    b.engine.pointerUp(pointer(last.x, last.y, { buttons: 0 }));
    vi.advanceTimersByTime(2000);
    expect(calls()).toBe(before);
    // Le même tracé, tenu jusqu'au bout : un seul appel, celui de la minuterie.
    b.engine.pointerDown(pointer(path[0].x, path[0].y));
    for (const p of path.slice(1)) b.engine.pointerMove(pointer(p.x, p.y));
    vi.advanceTimersByTime(600);
    expect(calls()).toBe(before + 1);
    b.engine.pointerUp(pointer(last.x, last.y, { buttons: 0 }));
    expect(calls()).toBe(before + 1);
    vi.useRealTimers();
  });

  it('un triangle tenu immobile devient un triangle net : trois côtés droits', async () => {
    const points = await held(placed(TRIANGLES.quelconque, 0.4, 2, [400, 300]));
    expect(corners(points)).toHaveLength(4);
  });

  it('un losange tenu immobile devient un losange net, sur ses axes', async () => {
    const [top, right, bottom, left] = corners(
      await held(placed(diamond(120, 80), 0.08, 1, [400, 300])),
    );
    expect(top.x).toBe(bottom.x);
    expect(left.y).toBe(right.y);
  });

  it('les seuils de la tenue sont ceux de l’écran : petit de près reconnu, grand de loin non', async () => {
    // 15 unités du plan à 400 % : 60 pixels à l'écran, une forme.
    const near = await held(placed(TRIANGLES.quelconque, 0.4, 0.8, [400, 300]), 4);
    expect(Math.max(...near.map((p) => p.x)) - Math.min(...near.map((p) => p.x))).toBeLessThan(24);
    expect(corners(near)).toHaveLength(4);
    // 20 pixels à l'écran à 25 % (80 unités du plan) : de l'écriture, le tracé reste celui de la main.
    const far = await held(placed(TRIANGLES.quelconque, 0.4, 0.27, [400, 300]), 0.25);
    expect(Math.max(...far.map((p) => p.x)) - Math.min(...far.map((p) => p.x))).toBeGreaterThan(40);
    expect(corners(far).length).toBeGreaterThan(4);
  });

  it('zoomé à 400 %, la forme est reconnue à l’écran et écrite dans le plan', async () => {
    const points = await held(placed(TRIANGLES.quelconque, 0.4, 2, [400, 300]), 4);
    expect(corners(points)).toHaveLength(4);
    // Dessiné entre 300 et 500 pixels d'écran : quatre fois moins dans le plan.
    expect(Math.max(...points.map((p) => p.x))).toBeLessThan(140);
  });
});
