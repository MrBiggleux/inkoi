import { describe, expect, it } from 'vitest';
import type { InkPoint } from '@/lib/types';
import { recognizeShape, simplify } from './shapes';

/** Tremblement régulier de la main (déterministe). */
const wobble = (i: number) => Math.sin(i * 1.7) * 1.5;
const pts = (list: [number, number][]): InkPoint[] =>
  list.map(([x, y], i) => ({ x: x + wobble(i), y: y + wobble(i + 3), p: 0.5 }));
/** Points tous les `step` le long d'une polyligne. */
function walk(vertices: [number, number][], step = 5): [number, number][] {
  const out: [number, number][] = [vertices[0]];
  for (let i = 1; i < vertices.length; i++) {
    const [ax, ay] = vertices[i - 1];
    const [bx, by] = vertices[i];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}
const ellipse = (cx: number, cy: number, rx: number, ry: number, turns = 1.05) =>
  Array.from({ length: 80 }, (_, i): [number, number] => {
    const t = (2 * Math.PI * turns * i) / 79;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  });

describe('formes reconnues', () => {
  it('redresse un trait presque horizontal', () => {
    const shape = recognizeShape(
      pts(
        walk([
          [100, 100],
          [400, 108],
        ]),
      ),
    )!;
    expect(shape.kind).toBe('line');
    const first = shape.points[0];
    const last = shape.points[shape.points.length - 1];
    expect(Math.abs(last.y - first.y)).toBe(0);
    expect(Math.abs(last.x - 400)).toBeLessThan(2);
  });

  it('garde un trait en biais', () => {
    const shape = recognizeShape(
      pts(
        walk([
          [100, 100],
          [300, 300],
        ]),
      ),
    )!;
    expect(shape.kind).toBe('line');
    expect(Math.abs(shape.points.at(-1)!.y - 300)).toBeLessThan(2);
  });

  it('reconnaît un rectangle, aux angles nets', () => {
    const shape = recognizeShape(
      pts(
        walk([
          [100, 100],
          [400, 100],
          [400, 250],
          [100, 250],
          [100, 104],
        ]),
      ),
    )!;
    expect(shape.kind).toBe('rectangle');
    const xs = shape.points.map((p) => p.x);
    const ys = shape.points.map((p) => p.y);
    expect(Math.min(...xs)).toBeLessThan(101);
    expect(Math.max(...ys)).toBeGreaterThan(249);
    expect(shape.points).toContainEqual({ x: Math.max(...xs), y: Math.min(...ys), p: 0.5 });
  });

  it('distingue cercle et ellipse', () => {
    expect(recognizeShape(pts(ellipse(300, 300, 100, 95)))!.kind).toBe('circle');
    expect(recognizeShape(pts(ellipse(300, 300, 200, 80)))!.kind).toBe('ellipse');
  });

  it('reconnaît une flèche et redessine sa pointe', () => {
    const shape = recognizeShape(
      pts(
        walk([
          [100, 300],
          [400, 300],
          [370, 280],
          [400, 300],
          [372, 322],
        ]),
      ),
    )!;
    expect(shape.kind).toBe('arrow');
    const tip = shape.points.filter((p) => Math.abs(p.x - 400) < 3 && Math.abs(p.y - 300) < 3);
    expect(tip.length).toBeGreaterThanOrEqual(2);
  });

  it('laisse l’écriture et les gribouillis tels quels', () => {
    // Trop petit.
    expect(
      recognizeShape(
        pts(
          walk(
            [
              [0, 0],
              [10, 0],
            ],
            1,
          ),
        ),
      ),
    ).toBeNull();
    // Un « U » ouvert n'est ni un trait ni une forme fermée.
    expect(
      recognizeShape(
        pts(
          walk([
            [100, 100],
            [100, 300],
            [300, 300],
            [300, 100],
          ]),
        ),
      ),
    ).toBeNull();
    // Zigzag.
    expect(
      recognizeShape(
        pts(
          walk([
            [100, 100],
            [150, 200],
            [200, 100],
            [250, 200],
            [300, 100],
            [350, 200],
          ]),
        ),
      ),
    ).toBeNull();
    // Un demi-cercle fermé par sa corde ne fait pas le tour.
    expect(recognizeShape(pts([...ellipse(300, 300, 100, 100, 0.5), [200, 300]]))).toBeNull();
  });

  it('simplifie une polyligne à ses sommets', () => {
    const v = simplify(
      walk([
        [0, 0],
        [100, 0],
        [100, 100],
      ]).map(([x, y]) => ({ x, y })),
      1,
    );
    expect(v).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ]);
  });
});
