import { describe, expect, it } from 'vitest';
import type { InkStroke } from '@/lib/types';
import { eraseArea } from './eraser';

const stroke = (id: string, points: [number, number][]): InkStroke => ({
  id,
  tool: 'pen',
  color: '#111',
  size: 2,
  points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
});

describe('gomme par zone', () => {
  it('coupe un tracé en deux et garde les tracés intacts', () => {
    const a = stroke('a', [
      [0, 0],
      [100, 0],
    ]);
    const b = stroke('b', [
      [0, 50],
      [100, 50],
    ]);
    let n = 0;
    const out = eraseArea([a, b], { x: 50, y: 0, p: 0.5 }, 10, () => `n${++n}`);
    expect(out.map((s) => s.id)).toEqual(['a', 'n1', 'b']);
    expect(out[2]).toBe(b);
    // Rien ne reste sous la gomme (rayon + demi-épaisseur).
    for (const s of out.slice(0, 2))
      for (const p of s.points) expect(Math.abs(p.x - 50)).toBeGreaterThan(11);
    expect(out[0].points[0]).toEqual({ x: 0, y: 0, p: 0.5 });
    expect(out[1].points.at(-1)).toEqual({ x: 100, y: 0, p: 0.5 });
  });

  it('retire un tracé entièrement couvert, et un bout trop court', () => {
    const dot = stroke('dot', [[5, 5]]);
    const short = stroke('court', [
      [0, 0],
      [14, 0],
    ]);
    expect(eraseArea([dot, short], { x: 4, y: 4, p: 0.5 }, 10)).toEqual([]);
  });
});
