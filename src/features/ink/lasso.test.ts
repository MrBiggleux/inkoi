import { describe, expect, it } from 'vitest';
import type { InkStroke } from '@/lib/types';
import {
  copyStrokes,
  keepInside,
  pointInPolygon,
  removeStrokes,
  restyleStrokes,
  selectionBounds,
  strokesInLasso,
  transformStrokes,
} from './lasso';

const line = (id: string, points: [number, number][], tool: InkStroke['tool'] = 'pen') =>
  ({
    id,
    tool,
    color: '#111',
    size: 4,
    points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
  }) as InkStroke;
const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
];

describe('lasso : sélection', () => {
  it('teste un point dans un polygone', () => {
    expect(pointInPolygon({ x: 50, y: 50 }, square)).toBe(true);
    expect(pointInPolygon({ x: 150, y: 50 }, square)).toBe(false);
    // Concave (forme en U) : le creux n'est pas dedans.
    const u = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 70 },
      { x: 70, y: 70 },
      { x: 70, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    expect(pointInPolygon({ x: 50, y: 30 }, u)).toBe(false);
    expect(pointInPolygon({ x: 50, y: 90 }, u)).toBe(true);
  });

  it('prend les tracés dont la majorité des points est dedans', () => {
    const strokes = [
      line('dedans', [
        [10, 10],
        [20, 20],
        [30, 30],
      ]),
      line('moitie', [
        [50, 50],
        [90, 90],
        [150, 150],
        [160, 160],
      ]),
      line('effleure', [
        [90, 90],
        [150, 150],
        [160, 160],
      ]),
      line('dehors', [
        [200, 200],
        [210, 210],
      ]),
    ];
    expect(strokesInLasso(strokes, square)).toEqual(['dedans', 'moitie']);
    expect(strokesInLasso(strokes, square.slice(0, 2))).toEqual([]);
  });

  it('englobe les tracés choisis, épaisseur comprise', () => {
    const strokes = [
      line('a', [
        [10, 20],
        [30, 60],
      ]),
      line('b', [[500, 500]]),
    ];
    expect(selectionBounds(strokes, new Set(['a']))).toEqual({
      x: 8,
      y: 18,
      width: 24,
      height: 44,
    });
    expect(selectionBounds(strokes, new Set())).toBeNull();
  });
});

describe('lasso : transformations', () => {
  const strokes = [
    line('a', [
      [10, 10],
      [20, 10],
    ]),
    line('b', [[0, 0]]),
  ];
  const ids = new Set(['a']);

  it('déplace, met à l’échelle (épaisseur comprise) et fait pivoter autour du centre', () => {
    const moved = transformStrokes(strokes, ids, {
      dx: 5,
      dy: -5,
      scale: 2,
      angle: 0,
      origin: { x: 10, y: 10 },
    });
    expect(moved[0].points.map((p) => [p.x, p.y])).toEqual([
      [15, 5],
      [35, 5],
    ]);
    expect(moved[0].size).toBe(8);
    expect(moved[1]).toBe(strokes[1]);
    const turned = transformStrokes(strokes, ids, {
      dx: 0,
      dy: 0,
      scale: 1,
      angle: Math.PI / 2,
      origin: { x: 10, y: 10 },
    });
    expect(turned[0].points.map((p) => [p.x, p.y])).toEqual([
      [10, 10],
      [10, 20],
    ]);
  });

  it('recolore et change l’épaisseur (le surligneur garde son encre)', () => {
    const mixed = [line('a', [[0, 0]]), line('h', [[0, 0]], 'highlighter')];
    const out = restyleStrokes(mixed, new Set(['a', 'h']), { color: '#c00', size: 6 });
    expect(out.map((s) => [s.color, s.size])).toEqual([
      ['#c00', 6],
      ['#111', 18],
    ]);
    const marked = restyleStrokes(mixed, new Set(['a', 'h']), { highlight: '#ff0' });
    expect(marked.map((s) => s.color)).toEqual(['#111', '#ff0']);
  });

  it('copie avec de nouveaux identifiants, retire, et ramène dans la page', () => {
    let n = 0;
    const copies = copyStrokes(strokes, ids, { x: 10, y: 0 }, () => `c${++n}`);
    expect(copies).toEqual([
      {
        ...strokes[0],
        id: 'c1',
        points: [
          { x: 20, y: 10, p: 0.5 },
          { x: 30, y: 10, p: 0.5 },
        ],
      },
    ]);
    expect(removeStrokes(strokes, ids).map((s) => s.id)).toEqual(['b']);
    expect(keepInside({ x: -5, y: 990, width: 20, height: 30 }, 1000, 1000)).toEqual({
      x: 5,
      y: -20,
    });
    expect(keepInside({ x: 5, y: 5, width: 20, height: 30 }, 1000, 1000)).toEqual({ x: 0, y: 0 });
  });

  // ADR 0022 §5 : « Un collage plus haut que la page d'arrivée se cale en haut, sans être réduit. »
  it('un collage plus haut que la page d’arrivée se cale en haut', () => {
    // Copié au milieu d'une page en portrait (900 unités de haut), collé sur une page en paysage.
    expect(keepInside({ x: 100, y: 300, width: 200, height: 900 }, 1000, 707.1)).toEqual({
      x: 0,
      y: -300,
    });
    // Déjà en haut, ou au-dessus du bord : son haut vient au bord de la page.
    expect(keepInside({ x: 100, y: 0, width: 200, height: 900 }, 1000, 707.1)).toEqual({
      x: 0,
      y: 0,
    });
    expect(keepInside({ x: 100, y: -40, width: 200, height: 900 }, 1000, 707.1).y).toBe(40);
    // Un collage qui tient dans la page en paysage mais dépasse son bas est remonté, pas plus.
    const moved = keepInside({ x: 100, y: 600, width: 200, height: 300 }, 1000, 707.1);
    expect(moved.x).toBe(0);
    expect(moved.y).toBeCloseTo(-192.9);
    // Le même collage, sur une page en portrait, ne bouge pas.
    expect(keepInside({ x: 100, y: 600, width: 200, height: 300 }, 1000, 1414)).toEqual({
      x: 0,
      y: 0,
    });
  });
});
