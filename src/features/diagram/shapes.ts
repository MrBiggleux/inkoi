import type { ShapeKind } from './model';

/*
 * Géométrie des formes en coordonnées réelles du nœud (pas d'étirement : coins et arcs gardent
 * leur forme quelle que soit la taille). Un demi-trait de marge évite de rogner le bord.
 */

const M = 1.5;

export interface ShapeGeometry {
  /** Contour rempli. */
  outline: string;
  /** Traits intérieurs (couvercle du cylindre, coin replié de la note). */
  detail?: string;
  /** Marges du texte, en pixels, pour rester dans la forme (losange, hexagone…). */
  inset: { x: number; y: number };
}

export function shapeGeometry(shape: ShapeKind, width: number, height: number): ShapeGeometry {
  const w = Math.max(width - M, M * 2);
  const h = Math.max(height - M, M * 2);
  const rect = `M${M},${M} H${w} V${h} H${M} Z`;
  switch (shape) {
    case 'rounded': {
      const r = Math.min(14, (h - M) / 3, (w - M) / 3);
      return {
        outline: `M${M + r},${M} H${w - r} A${r},${r} 0 0 1 ${w},${M + r} V${h - r} A${r},${r} 0 0 1 ${w - r},${h} H${M + r} A${r},${r} 0 0 1 ${M},${h - r} V${M + r} A${r},${r} 0 0 1 ${M + r},${M} Z`,
        inset: { x: 10, y: 6 },
      };
    }
    case 'ellipse': {
      const rx = (w - M) / 2;
      const ry = (h - M) / 2;
      const cy = M + ry;
      return {
        outline: `M${M},${cy} A${rx},${ry} 0 1 0 ${w},${cy} A${rx},${ry} 0 1 0 ${M},${cy} Z`,
        inset: { x: width * 0.15, y: height * 0.12 },
      };
    }
    case 'diamond': {
      const cx = (M + w) / 2;
      const cy = (M + h) / 2;
      return {
        outline: `M${cx},${M} L${w},${cy} L${cx},${h} L${M},${cy} Z`,
        inset: { x: width * 0.22, y: height * 0.22 },
      };
    }
    case 'parallelogram': {
      const o = Math.min(width * 0.18, height * 0.6);
      return {
        outline: `M${M + o},${M} H${w} L${w - o},${h} H${M} Z`,
        inset: { x: o + 4, y: 6 },
      };
    }
    case 'hexagon': {
      const o = Math.min(width * 0.18, height / 2);
      const cy = (M + h) / 2;
      return {
        outline: `M${M + o},${M} H${w - o} L${w},${cy} L${w - o},${h} H${M + o} L${M},${cy} Z`,
        inset: { x: o + 2, y: 6 },
      };
    }
    case 'cylinder': {
      const ry = Math.min(14, height * 0.16);
      const rx = (w - M) / 2;
      return {
        outline: `M${M},${M + ry} A${rx},${ry} 0 0 1 ${w},${M + ry} V${h - ry} A${rx},${ry} 0 0 1 ${M},${h - ry} Z`,
        detail: `M${M},${M + ry} A${rx},${ry} 0 0 0 ${w},${M + ry}`,
        inset: { x: 8, y: ry * 2 + 2 },
      };
    }
    case 'document': {
      const wave = Math.min(12, height * 0.14);
      return {
        outline: `M${M},${M} H${w} V${h - wave} C${w * 0.75},${h - wave * 2.6} ${w * 0.3},${h + wave * 0.8} ${M},${h - wave} Z`,
        inset: { x: 8, y: 6 },
      };
    }
    case 'note': {
      const f = Math.min(18, width / 4, height / 4);
      return {
        outline: `M${M},${M} H${w - f} L${w},${M + f} V${h} H${M} Z`,
        detail: `M${w - f},${M} V${M + f} H${w}`,
        inset: { x: 10, y: 10 },
      };
    }
    case 'text':
      return { outline: rect, inset: { x: 4, y: 2 } };
    default:
      return { outline: rect, inset: { x: 8, y: 6 } };
  }
}
