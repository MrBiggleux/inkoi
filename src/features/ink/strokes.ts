import { getStroke } from 'perfect-freehand';
import type { InkPoint, InkStroke } from '@/lib/types';

// Largeur d'une page de carnet, et hauteur d'une page sans taille propre : définies dans
// `pageSize.ts` (ADR 0022 §1), redonnées ici pour les essais d'avant l'ADR, que son § 2 garde tels
// quels (`pdfBackground.test.ts`). Aucun autre code ne lit la hauteur fixe : la hauteur d'une page
// se demande à `pageSize` (`pageSize.guard.test.ts`).
export { PAGE_HEIGHT, PAGE_WIDTH } from './pageSize';

/** Sans capteur de pression (souris, doigt), la pression est fixée à 0.5. */
const hasRealPressure = (points: InkPoint[]) => points.some((p) => p.p !== 0.5);

/** Contour lissé du tracé, calculé par perfect-freehand. */
export function strokeOutline(stroke: InkStroke, complete = true): number[][] {
  const highlighter = stroke.tool === 'highlighter';
  return getStroke(
    stroke.points.map((p) => [p.x, p.y, p.p]),
    {
      size: stroke.size,
      thinning: highlighter ? 0 : 0.6,
      smoothing: 0.5,
      streamline: highlighter ? 0.6 : 0.45,
      simulatePressure: !hasRealPressure(stroke.points),
      last: complete,
    },
  );
}

/** Polygone → chemin SVG avec courbes quadratiques (méthode du README perfect-freehand). */
export function outlineToSvgPath(outline: number[][]): string {
  if (outline.length < 2) return '';
  const avg = (a: number, b: number) => ((a + b) / 2).toFixed(2);
  let d = `M${outline[0][0].toFixed(2)},${outline[0][1].toFixed(2)} Q`;
  for (let i = 0; i < outline.length; i++) {
    const [x0, y0] = outline[i];
    const [x1, y1] = outline[(i + 1) % outline.length];
    d += `${x0.toFixed(2)},${y0.toFixed(2)} ${avg(x0, x1)},${avg(y0, y1)} `;
  }
  return `${d}Z`;
}

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: InkStroke, complete = true) {
  const path = new Path2D(outlineToSvgPath(strokeOutline(stroke, complete)));
  ctx.save();
  ctx.fillStyle = stroke.color;
  if (stroke.tool === 'highlighter') {
    ctx.globalAlpha = 0.35;
    ctx.globalCompositeOperation = 'multiply';
  }
  ctx.fill(path);
  ctx.restore();
}

/** Distance d'un point au segment [a, b]. */
function distanceToSegment(p: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Vrai si la gomme (cercle de rayon `radius`) touche le tracé. */
export function strokeHit(stroke: InkStroke, point: InkPoint, radius: number): boolean {
  const reach = radius + stroke.size / 2;
  const pts = stroke.points;
  if (pts.length === 1) return Math.hypot(point.x - pts[0].x, point.y - pts[0].y) <= reach;
  for (let i = 1; i < pts.length; i++) {
    if (distanceToSegment(point, pts[i - 1], pts[i]) <= reach) return true;
  }
  return false;
}

/**
 * Ordre de peinture (#106) : le surligneur passe sous l'encre, comme un vrai feutre fluo posé
 * avant l'écriture. L'ordre d'écriture est gardé dans chaque groupe ; sans surligneur, la même
 * liste est rendue (aucune copie).
 */
export function paintOrder<T extends Pick<InkStroke, 'tool'>>(strokes: readonly T[]): readonly T[] {
  if (!strokes.some((s) => s.tool === 'highlighter')) return strokes;
  return [
    ...strokes.filter((s) => s.tool === 'highlighter'),
    ...strokes.filter((s) => s.tool !== 'highlighter'),
  ];
}
