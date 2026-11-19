import type { InkPoint, InkStroke } from '@/lib/types';
import { strokeHit } from './strokes';

/**
 * Gomme par zone (#106) : seule la partie d'un tracé sous la gomme disparaît, le reste est coupé
 * en morceaux qui deviennent des tracés à part. Logique pure, testée (`eraser.test.ts`), en unités
 * de page comme les points.
 */

export type EraserMode = 'stroke' | 'area';

const round = (n: number) => Math.round(n * 10) / 10;

/** Points ajoutés entre deux points trop espacés, pour que la gomme coupe aussi leur segment. */
function densify(points: readonly InkPoint[], step: number): InkPoint[] {
  const out: InkPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const n = Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / step);
    for (let k = 1; k <= n; k++) {
      const t = k / (n + 1);
      out.push({
        x: round(a.x + (b.x - a.x) * t),
        y: round(a.y + (b.y - a.y) * t),
        p: Math.round((a.p + (b.p - a.p) * t) * 100) / 100,
      });
    }
    out.push(b);
  }
  return out;
}

/**
 * Efface la zone d'un cercle (centre `point`, rayon `radius`) : les tracés intacts sont rendus
 * tels quels (même objet), un tracé touché perd ses points sous la gomme et se coupe. Le premier
 * morceau garde l'identifiant du tracé, les suivants en reçoivent un nouveau ; un morceau d'un seul
 * point est oublié.
 */
export function eraseArea(
  strokes: readonly InkStroke[],
  point: InkPoint,
  radius: number,
  newId: () => string = () => crypto.randomUUID(),
): InkStroke[] {
  const out: InkStroke[] = [];
  for (const stroke of strokes) {
    if (!strokeHit(stroke, point, radius)) {
      out.push(stroke);
      continue;
    }
    const reach = radius + stroke.size / 2;
    const points =
      stroke.points.length > 1 ? densify(stroke.points, Math.max(1, reach / 2)) : stroke.points;
    const runs: InkPoint[][] = [];
    let run: InkPoint[] = [];
    for (const p of points) {
      if (Math.hypot(p.x - point.x, p.y - point.y) <= reach) {
        if (run.length) runs.push(run);
        run = [];
      } else run.push(p);
    }
    if (run.length) runs.push(run);
    runs
      .filter((r) => r.length > 1)
      .forEach((r, i) => out.push({ ...stroke, id: i ? newId() : stroke.id, points: r }));
  }
  return out;
}
