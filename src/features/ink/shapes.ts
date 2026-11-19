import type { InkPoint } from '@/lib/types';

/**
 * Formes reconnues (#106) : un tracé tenu immobile un instant à la fin devient un trait, un
 * rectangle, un cercle, une ellipse ou une flèche nets. Logique pure, testée (`shapes.test.ts`),
 * en unités de page. Le résultat reste un tracé ordinaire (points denses), que la gomme par zone,
 * le lasso et les exports traitent comme les autres.
 */

export type ShapeKind = 'line' | 'arrow' | 'rectangle' | 'circle' | 'ellipse';

export interface RecognizedShape {
  kind: ShapeKind;
  points: InkPoint[];
}

interface Pt {
  x: number;
  y: number;
}

/** Taille minimale d'une forme : en deçà, c'est de l'écriture. */
const MIN_SIZE = 24;
/** Espacement des points d'une forme dessinée. */
const STEP = 4;
/** Écart moyen toléré entre le tracé et la forme, rapporté à sa taille. */
const TOLERANCE = 0.11;
/** Un trait presque horizontal ou vertical (moins de 4°) est redressé. */
const SNAP_ANGLE = (4 * Math.PI) / 180;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (n: number) => Math.round(n * 10) / 10;

function pathLength(points: readonly Pt[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += dist(points[i - 1], points[i]);
  return length;
}

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Simplification de Ramer-Douglas-Peucker : les sommets qui comptent. */
export function simplify(points: readonly Pt[], epsilon: number): Pt[] {
  if (points.length < 3) return [...points];
  let index = 0;
  let max = 0;
  const last = points.length - 1;
  for (let i = 1; i < last; i++) {
    const d = distanceToSegment(points[i], points[0], points[last]);
    if (d > max) {
      max = d;
      index = i;
    }
  }
  if (max <= epsilon) return [points[0], points[last]];
  const left = simplify(points.slice(0, index + 1), epsilon);
  return [...left.slice(0, -1), ...simplify(points.slice(index), epsilon)];
}

/** Points réguliers le long d'une polyligne (sommets gardés, pour des angles nets). */
function along(vertices: readonly Pt[], pressure: number): InkPoint[] {
  const out: InkPoint[] = [];
  const push = (p: Pt) => out.push({ x: round(p.x), y: round(p.y), p: pressure });
  push(vertices[0]);
  for (let i = 1; i < vertices.length; i++) {
    const a = vertices[i - 1];
    const b = vertices[i];
    const n = Math.max(1, Math.round(dist(a, b) / STEP));
    for (let k = 1; k <= n; k++)
      push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

function line(points: readonly InkPoint[], length: number): Pt[] | null {
  const a = points[0];
  let b: Pt = points[points.length - 1];
  const span = dist(a, b);
  if (span < MIN_SIZE || span < 0.85 * length) return null;
  let total = 0;
  let worst = 0;
  for (const p of points) {
    const d = distanceToSegment(p, a, b);
    total += d;
    worst = Math.max(worst, d);
  }
  if (total / points.length > 0.04 * span || worst > 0.1 * span) return null;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const flat = Math.abs(Math.sin(angle)) < Math.sin(SNAP_ANGLE);
  const upright = Math.abs(Math.cos(angle)) < Math.sin(SNAP_ANGLE);
  if (flat) b = { x: b.x, y: a.y };
  else if (upright) b = { x: a.x, y: b.y };
  return [a, b];
}

/**
 * Flèche d'un seul geste : un long trait droit, puis une pointe griffonnée autour de son bout. La
 * pointe est redessinée : deux barbes à 28° de part et d'autre du trait.
 */
function arrow(points: readonly InkPoint[], diagonal: number): Pt[] | null {
  const vertices = simplify(points, Math.max(3, 0.06 * diagonal));
  if (vertices.length < 3) return null;
  const [tail, tip] = vertices;
  const shaft = dist(tail, tip);
  if (shaft < MIN_SIZE * 2) return null;
  const rest = vertices.slice(2);
  const near = rest.every((p) => dist(p, tip) <= 0.45 * shaft);
  const head = rest.some((p) => dist(p, tip) >= 0.08 * shaft);
  if (!near || !head || pathLength(vertices) - shaft > 1.6 * shaft) return null;
  const back = Math.atan2(tail.y - tip.y, tail.x - tip.x);
  const barb = Math.min(60, Math.max(12, 0.22 * shaft));
  const wing = (side: number) => ({
    x: tip.x + barb * Math.cos(back + side * 0.49),
    y: tip.y + barb * Math.sin(back + side * 0.49),
  });
  return [tail, tip, wing(1), tip, wing(-1)];
}

/** Rectangle ou ellipse dans le cadre du tracé, selon celui qui colle le mieux. */
function closed(points: readonly InkPoint[]): { kind: ShapeKind; vertices: Pt[] } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const a = (maxX - minX) / 2;
  const b = (maxY - minY) / 2;
  if (Math.min(a, b) * 2 < MIN_SIZE || Math.min(a, b) < 0.15 * Math.max(a, b)) return null;
  const cx = minX + a;
  const cy = minY + b;
  // Le tracé doit faire le tour : chacun des huit secteurs autour du centre est visité.
  const sectors = new Set(
    points.map(
      (p) => Math.floor(((Math.atan2(p.y - cy, p.x - cx) + Math.PI) / (2 * Math.PI)) * 8) % 8,
    ),
  );
  if (sectors.size < 8) return null;
  const mean = (a + b) / 2;
  let rectError = 0;
  let ellipseError = 0;
  for (const p of points) {
    const dx = Math.abs(p.x - cx) - a;
    const dy = Math.abs(p.y - cy) - b;
    rectError +=
      dx < 0 && dy < 0 ? Math.min(-dx, -dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    ellipseError += Math.abs(Math.hypot((p.x - cx) / a, (p.y - cy) / b) - 1) * mean;
  }
  rectError /= points.length * mean;
  ellipseError /= points.length * mean;
  if (Math.min(rectError, ellipseError) > TOLERANCE) return null;
  if (rectError < ellipseError)
    return {
      kind: 'rectangle',
      vertices: [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
        { x: minX, y: minY },
      ],
    };
  const circular = Math.abs(a - b) <= 0.2 * Math.max(a, b);
  const rx = circular ? mean : a;
  const ry = circular ? mean : b;
  const n = Math.max(24, Math.round((2 * Math.PI * Math.max(rx, ry)) / STEP));
  // Départ en haut, sens horaire, et retour au point de départ.
  const vertices = Array.from({ length: n + 1 }, (_, i) => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
  return { kind: circular ? 'circle' : 'ellipse', vertices };
}

/**
 * Reconnaît une forme dans un tracé, ou rend `null` (écriture, gribouillis, forme trop petite).
 * La pression de la forme est la moyenne de celle du tracé.
 */
export function recognizeShape(points: readonly InkPoint[]): RecognizedShape | null {
  if (points.length < 5) return null;
  const length = pathLength(points);
  if (length < MIN_SIZE) return null;
  const pressure = Math.round((points.reduce((s, p) => s + p.p, 0) / points.length) * 100) / 100;
  const straight = line(points, length);
  if (straight) return { kind: 'line', points: along(straight, pressure) };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  const gap = dist(points[0], points[points.length - 1]);
  if (gap <= 0.25 * diagonal) {
    const shape = closed(points);
    if (shape) return { kind: shape.kind, points: along(shape.vertices, pressure) };
    return null;
  }
  const pointed = arrow(points, diagonal);
  return pointed ? { kind: 'arrow', points: along(pointed, pressure) } : null;
}
