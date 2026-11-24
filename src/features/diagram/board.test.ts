import { describe, expect, it } from 'vitest';
import type { InkStroke } from '@/lib/types';
import { frameContents, moveItems, nodesInLasso, readInk, withInk } from './board';
import type { DiagramContent, DiagramNode } from './model';
import { emptyDiagram } from './ops';

const stroke = (id: string, ...xy: [number, number][]): InkStroke => ({
  id,
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: xy.map(([x, y]) => ({ x, y, p: 0.5 })),
});
const node = (id: string, x: number, y: number, width = 100, height = 60): DiagramNode => ({
  id,
  shape: id === 'frame' ? 'container' : 'note',
  x,
  y,
  width,
  height,
  text: id,
});

const board = (nodes: DiagramNode[], ink: unknown[]): DiagramContent => ({
  ...emptyDiagram('board'),
  nodes,
  ink,
});

describe('calque d’encre', () => {
  it('lit les tracés valides et garde le reste en remplaçant', () => {
    const odd = { id: 'futur', kind: 'laser' };
    const d = board([], [odd, stroke('a', [0, 0]), { id: 'b', points: [] }]);
    expect(readInk(d.ink).map((s) => s.id)).toEqual(['a']);
    const next = withInk(d, [stroke('c', [1, 1])]);
    expect(next.ink).toEqual([odd, { id: 'b', points: [] }, stroke('c', [1, 1])]);
  });
});

describe('lasso et cadres', () => {
  it('le lasso prend les formes dont le centre est dans la boucle', () => {
    const lasso = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ];
    expect(nodesInLasso([node('a', 10, 10), node('b', 120, 120)], lasso)).toEqual(['a', 'b']);
    expect(nodesInLasso([node('c', 180, 180)], lasso)).toEqual([]);
  });

  it('un cadre emporte les formes et les tracés qu’il contient entièrement', () => {
    const d = board(
      [node('frame', 0, 0, 400, 300), node('in', 20, 20), node('out', 380, 20)],
      [stroke('s1', [10, 10], [50, 50]), stroke('s2', [390, 290], [450, 320])],
    );
    const contents = frameContents(d, 'frame');
    expect(contents).toEqual({ nodes: ['in'], strokes: ['s1'] });
    const moved = moveItems(d, ['frame', ...contents.nodes], contents.strokes, 30, -10);
    const at = (id: string) => moved.nodes.find((n) => n.id === id)!;
    expect([at('frame').x, at('in').x, at('out').x]).toEqual([30, 50, 380]);
    const ink = readInk(moved.ink);
    expect(ink.find((s) => s.id === 's1')!.points[0]).toMatchObject({ x: 40, y: 0 });
    expect(ink.find((s) => s.id === 's2')!.points[0]).toMatchObject({ x: 390, y: 290 });
    expect(moveItems(d, [], [], 5, 5)).toBe(d);
  });
});
