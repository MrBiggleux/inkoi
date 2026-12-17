/*
 * Tracé d'un connecteur entre deux points d'accroche : droit, à angles droits ou courbe. La seule
 * géométrie de connecteur de l'application : les diagrammes (`edgePath`, `svg.ts` : aperçu et
 * exports) et le tableau blanc (`features/whiteboard/connectors.ts`, ADR 0023 § 8 : « comme
 * `edgePath` des diagrammes ») dessinent le même tracé à partir des mêmes accroches.
 *
 * Sans dépendance : le morceau du tableau blanc le charge sans emporter le reste de `svg.ts`.
 */

/** Point d'accroche, et direction dans laquelle le tracé le quitte (vers l'extérieur de la forme). */
export interface Anchor {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

export type LinkPath = 'straight' | 'step' | 'curve';

export interface LinkPoint {
  x: number;
  y: number;
}

export interface Link {
  /** Attribut `d` d'un `<path>` SVG. */
  d: string;
  /** Milieu du tracé : la place de l'étiquette. */
  mid: LinkPoint;
  /** Bouts du tracé et angle d'arrivée, pour une pointe de flèche. */
  end: LinkPoint & { angle: number };
  start: LinkPoint & { angle: number };
  /**
   * Points qui portent le tracé : ses sommets (droit, à angles droits), ou les quatre points de
   * contrôle d'une courbe de Bézier (`curve`).
   */
  via: LinkPoint[];
}

const n2 = (v: number) => Math.round(v * 100) / 100;
const angleOf = (dx: number, dy: number) => Math.atan2(dy, dx);

/**
 * Tracé de `a` à `b`. Tout tracé qui n'est ni droit ni courbe est à angles droits, comme le lit
 * un diagramme. Le tracé à angles droits suppose des directions le long des axes.
 */
export function linkPath(a: Anchor, b: Anchor, path: LinkPath | string | undefined): Link {
  if (path === 'straight') {
    const angle = angleOf(b.x - a.x, b.y - a.y);
    return {
      d: `M${n2(a.x)},${n2(a.y)} L${n2(b.x)},${n2(b.y)}`,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      end: { x: b.x, y: b.y, angle },
      start: { x: a.x, y: a.y, angle: angle + Math.PI },
      via: [
        { x: a.x, y: a.y },
        { x: b.x, y: b.y },
      ],
    };
  }
  if (path === 'curve') {
    const reach = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 3);
    const c1 = { x: a.x + a.dx * reach, y: a.y + a.dy * reach };
    const c2 = { x: b.x + b.dx * reach, y: b.y + b.dy * reach };
    return {
      d: `M${n2(a.x)},${n2(a.y)} C${n2(c1.x)},${n2(c1.y)} ${n2(c2.x)},${n2(c2.y)} ${n2(b.x)},${n2(b.y)}`,
      mid: {
        x: (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8,
        y: (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8,
      },
      end: { x: b.x, y: b.y, angle: angleOf(-b.dx, -b.dy) },
      start: { x: a.x, y: a.y, angle: angleOf(-a.dx, -a.dy) },
      via: [{ x: a.x, y: a.y }, c1, c2, { x: b.x, y: b.y }],
    };
  }
  // À angles droits : on sort de chaque forme de 20 px, puis on se rejoint à mi-chemin.
  const out = 20;
  const p1 = { x: a.x + a.dx * out, y: a.y + a.dy * out };
  const p2 = { x: b.x + b.dx * out, y: b.y + b.dy * out };
  const horizontalFirst = a.dx !== 0;
  const points = horizontalFirst
    ? [a, p1, { x: (p1.x + p2.x) / 2, y: p1.y }, { x: (p1.x + p2.x) / 2, y: p2.y }, p2, b]
    : [a, p1, { x: p1.x, y: (p1.y + p2.y) / 2 }, { x: p2.x, y: (p1.y + p2.y) / 2 }, p2, b];
  return {
    d: `M${points.map((p) => `${n2(p.x)},${n2(p.y)}`).join(' L')}`,
    mid: { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 },
    end: { x: b.x, y: b.y, angle: angleOf(-b.dx, -b.dy) },
    start: { x: a.x, y: a.y, angle: angleOf(-a.dx, -a.dy) },
    via: points.map((p) => ({ x: p.x, y: p.y })),
  };
}
