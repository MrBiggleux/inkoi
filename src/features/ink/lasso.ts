import type { InkStroke } from '@/lib/types';

/**
 * Outil lasso des carnets (#3) : sélection et transformations des tracés. Logique pure, testée
 * (`lasso.test.ts`), en unités de page comme les points. Chaque fonction rend une nouvelle liste.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Point dans un polygone (règle du nombre de croisements), bord exclu. */
export function pointInPolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

/**
 * Tracés pris au lasso : ceux dont la majorité des points est dans la boucle (un tracé qui
 * dépasse un peu reste pris, un tracé effleuré ne l'est pas).
 */
export function strokesInLasso(strokes: readonly InkStroke[], lasso: readonly Point[]): string[] {
  if (lasso.length < 3) return [];
  return strokes
    .filter((stroke) => {
      if (!stroke.points.length) return false;
      const inside = stroke.points.filter((p) => pointInPolygon(p, lasso)).length;
      return inside * 2 >= stroke.points.length;
    })
    .map((s) => s.id);
}

/** Rectangle qui englobe les tracés choisis, épaisseur comprise ; `null` sans tracé. */
export function selectionBounds(
  strokes: readonly InkStroke[],
  ids: ReadonlySet<string>,
): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    if (!ids.has(stroke.id)) continue;
    const pad = stroke.size / 2;
    for (const p of stroke.points) {
      minX = Math.min(minX, p.x - pad);
      minY = Math.min(minY, p.y - pad);
      maxX = Math.max(maxX, p.x + pad);
      maxY = Math.max(maxY, p.y + pad);
    }
  }
  if (minX === Infinity) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Transformation d'une sélection : déplacement, puis échelle et rotation autour d'un centre. */
export interface Transform {
  dx: number;
  dy: number;
  /** Échelle (1 : inchangée), la même dans les deux sens pour ne pas déformer l'écriture. */
  scale: number;
  /** Rotation en radians. */
  angle: number;
  /** Centre de l'échelle et de la rotation. */
  origin: Point;
}

export const IDENTITY: Transform = { dx: 0, dy: 0, scale: 1, angle: 0, origin: { x: 0, y: 0 } };

/** Un point transformé. */
export function transformPoint(p: Point, t: Transform): Point {
  const cos = Math.cos(t.angle);
  const sin = Math.sin(t.angle);
  const x = (p.x - t.origin.x) * t.scale;
  const y = (p.y - t.origin.y) * t.scale;
  return { x: t.origin.x + x * cos - y * sin + t.dx, y: t.origin.y + x * sin + y * cos + t.dy };
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Applique une transformation aux tracés choisis ; l'épaisseur suit l'échelle. */
export function transformStrokes(
  strokes: readonly InkStroke[],
  ids: ReadonlySet<string>,
  t: Transform,
): InkStroke[] {
  return strokes.map((stroke) => {
    if (!ids.has(stroke.id)) return stroke;
    return {
      ...stroke,
      size: Math.max(0.5, round(stroke.size * t.scale)),
      points: stroke.points.map((p) => {
        const q = transformPoint(p, t);
        return { ...p, x: round(q.x), y: round(q.y) };
      }),
    };
  });
}

/**
 * Encre ou épaisseur des tracés choisis : `color` pour l'encre, `highlight` pour le surligneur
 * (chacun garde sa famille de couleurs).
 */
export function restyleStrokes(
  strokes: readonly InkStroke[],
  ids: ReadonlySet<string>,
  style: { color?: string; highlight?: string; size?: number },
): InkStroke[] {
  return strokes.map((stroke) => {
    if (!ids.has(stroke.id)) return stroke;
    const color =
      stroke.tool === 'highlighter'
        ? (style.highlight ?? stroke.color)
        : (style.color ?? stroke.color);
    const size =
      style.size === undefined
        ? stroke.size
        : stroke.tool === 'highlighter'
          ? style.size * 3
          : style.size;
    return { ...stroke, color, size };
  });
}

/** Retire les tracés choisis. */
export const removeStrokes = (strokes: readonly InkStroke[], ids: ReadonlySet<string>) =>
  strokes.filter((s) => !ids.has(s.id));

/** Copies des tracés choisis, avec de nouveaux identifiants, décalées de `offset`. */
export function copyStrokes(
  strokes: readonly InkStroke[],
  ids: ReadonlySet<string>,
  offset: Point = { x: 0, y: 0 },
  newId: () => string = () => crypto.randomUUID(),
): InkStroke[] {
  return strokes
    .filter((s) => ids.has(s.id))
    .map((s) => ({
      ...s,
      id: newId(),
      points: s.points.map((p) => ({ ...p, x: round(p.x + offset.x), y: round(p.y + offset.y) })),
    }));
}

/**
 * Décalage qui garde des tracés collés dans la page : au même endroit si possible, sinon
 * ramenés à l'intérieur (page de `width` × `height`, celle d'arrivée : `pageSize`). Un collage
 * plus haut que la page d'arrivée se cale en haut, sans être réduit (ADR 0022 §5) : copié d'une
 * page en portrait vers une page en paysage, son bas dépasse, son haut reste à portée.
 */
export function keepInside(bounds: Bounds, width: number, height: number): Point {
  const dx =
    bounds.x < 0
      ? -bounds.x
      : bounds.x + bounds.width > width
        ? width - bounds.x - bounds.width
        : 0;
  const dy =
    bounds.y < 0 || bounds.height > height
      ? 0 - bounds.y
      : bounds.y + bounds.height > height
        ? height - bounds.y - bounds.height
        : 0;
  return { x: dx, y: dy };
}
