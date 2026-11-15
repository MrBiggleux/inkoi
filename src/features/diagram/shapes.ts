/*
 * Géométrie des formes en coordonnées réelles du nœud (pas d'étirement : coins et arcs gardent
 * leur forme quelle que soit la taille). Un demi-trait de marge évite de rogner le bord.
 *
 * La plupart des formes sont décrites dans un repère unitaire (0 à 1 sur chaque axe) puis mises à
 * l'échelle par `unit` ; les coins arrondis et les détails de taille fixe sont calculés en pixels.
 */

import { shapeDef } from './library';

const M = 1.5;

export interface ShapeGeometry {
  /** Contour rempli. */
  outline: string;
  /** Traits intérieurs (couvercle du cylindre, coin replié de la note, croix d'une porte…). */
  detail?: string;
  /** Formes pleines, de la couleur du trait (état initial UML, barre de synchronisation). */
  solid?: string;
  /** Marges du texte, en pixels, pour rester dans la forme (losange, hexagone…). */
  inset: { x: number; y: number };
  /** Marges propres à chaque côté, quand elles diffèrent (bulle, carte de personne). */
  pad?: { top: number; right: number; bottom: number; left: number };
  /** Zone du texte, en pixels du nœud, pour les bandeaux (en-tête, piscine, navigateur). */
  textBox?: { x: number; y: number; width: number; height: number };
  /** Contour invisible : seuls les détails se voient (acteur, annotation, texte, pictogramme). */
  ghost?: boolean;
  /** Contour en pointillés (attribut dérivé, poste vacant, conteneur). */
  dashed?: boolean;
  /** Contour épais (évènement de fin BPMN). */
  thick?: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Met à l'échelle un tracé écrit en repère unitaire. Chaque point s'écrit `x,y` ; les rayons
 * d'un arc s'écrivent `r rx,ry` (mis à l'échelle sans décalage). Seuls M, L, C, A et Z sont
 * permis : H et V prennent un seul nombre, que la mise à l'échelle ne saurait pas placer.
 */
function unit(template: string, x0: number, y0: number, w: number, h: number): string {
  return template.replace(/(r ?)?(-?\d*\.?\d+),(-?\d*\.?\d+)/g, (_, radius, a, b) =>
    radius
      ? `${r2(Number(a) * w)},${r2(Number(b) * h)}`
      : `${r2(x0 + Number(a) * w)},${r2(y0 + Number(b) * h)}`,
  );
}

/** Rectangle aux coins arrondis de rayon `r`. */
function roundedRect(x0: number, y0: number, x1: number, y1: number, r: number): string {
  return `M${x0 + r},${y0} H${x1 - r} A${r},${r} 0 0 1 ${x1},${y0 + r} V${y1 - r} A${r},${r} 0 0 1 ${x1 - r},${y1} H${x0 + r} A${r},${r} 0 0 1 ${x0},${y1 - r} V${y0 + r} A${r},${r} 0 0 1 ${x0 + r},${y0} Z`;
}

/** Ellipse inscrite dans le cadre. */
function ellipse(x0: number, y0: number, x1: number, y1: number): string {
  const rx = (x1 - x0) / 2;
  const ry = (y1 - y0) / 2;
  const cy = y0 + ry;
  return `M${x0},${cy} A${rx},${ry} 0 1 0 ${x1},${cy} A${rx},${ry} 0 1 0 ${x0},${cy} Z`;
}

/** Polygone régulier ou étoile, inscrit dans le cadre (premier sommet en haut). */
function polygon(
  x0: number,
  y0: number,
  w: number,
  h: number,
  points: number,
  inner?: number,
): string {
  const count = inner ? points * 2 : points;
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  const path = Array.from({ length: count }, (_, i) => {
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / count;
    const k = inner && i % 2 ? inner : 1;
    return `${r2(cx + (Math.cos(angle) * k * w) / 2)},${r2(cy + (Math.sin(angle) * k * h) / 2)}`;
  });
  return `M${path.join(' L')} Z`;
}

export function shapeGeometry(shape: string, width: number, height: number): ShapeGeometry {
  const x0 = M;
  const y0 = M;
  const x1 = Math.max(width - M, M * 2);
  const y1 = Math.max(height - M, M * 2);
  const w = x1 - x0;
  const h = y1 - y0;
  const cx = x0 + w / 2;
  const cy = y0 + h / 2;
  const u = (template: string) => unit(template, x0, y0, w, h);
  const rect = `M${x0},${y0} H${x1} V${y1} H${x0} Z`;
  const box = { inset: { x: 8, y: 6 } };
  const round = (r: number) => roundedRect(x0, y0, x1, y1, Math.min(r, h / 2, w / 2));
  const oval = ellipse(x0, y0, x1, y1);
  const diamond = u('M0.5,0 L1,0.5 L0.5,1 L0,0.5 Z');
  const diamondInset = { x: width * 0.22, y: height * 0.22 };

  switch (shape) {
    /* Général */
    case 'rounded':
    case 'bpmnTask':
    case 'umlActivity':
    case 'orgRole':
      return { outline: round(14), inset: { x: 10, y: 6 } };
    case 'ellipse':
    case 'circle':
    case 'umlUseCase':
    case 'erAttribute':
    case 'erKeyAttribute':
    case 'bpmnStart':
      return { outline: oval, inset: { x: width * 0.15, y: height * 0.12 } };
    case 'diamond':
    case 'erRelationship':
      return { outline: diamond, inset: diamondInset };
    case 'parallelogram': {
      const o = Math.min(width * 0.18, height * 0.6);
      return {
        outline: `M${x0 + o},${y0} H${x1} L${x1 - o},${y1} H${x0} Z`,
        inset: { x: o + 4, y: 6 },
      };
    }
    case 'hexagon': {
      const o = Math.min(width * 0.18, height / 2);
      return {
        outline: `M${x0 + o},${y0} H${x1 - o} L${x1},${cy} L${x1 - o},${y1} H${x0 + o} L${x0},${cy} Z`,
        inset: { x: o + 2, y: 6 },
      };
    }
    case 'cylinder':
    case 'bpmnDataStore': {
      const ry = Math.min(14, height * 0.16);
      const rx = w / 2;
      return {
        outline: `M${x0},${y0 + ry} A${rx},${ry} 0 0 1 ${x1},${y0 + ry} V${y1 - ry} A${rx},${ry} 0 0 1 ${x0},${y1 - ry} Z`,
        detail: `M${x0},${y0 + ry} A${rx},${ry} 0 0 0 ${x1},${y0 + ry}`,
        inset: { x: 8, y: ry * 2 + 2 },
      };
    }
    case 'document': {
      const wave = Math.min(12, height * 0.14);
      return {
        outline: `M${x0},${y0} H${x1} V${y1 - wave} C${x1 * 0.75},${y1 - wave * 2.6} ${x1 * 0.3},${y1 + wave * 0.8} ${x0},${y1 - wave} Z`,
        inset: { x: 8, y: 6 },
      };
    }
    case 'note':
    case 'umlNote':
    case 'bpmnDataObject': {
      const f = Math.min(18, width / 4, height / 4);
      return {
        outline: `M${x0},${y0} H${x1 - f} L${x1},${y0 + f} V${y1} H${x0} Z`,
        detail: `M${x1 - f},${y0} V${y0 + f} H${x1}`,
        inset: { x: 10, y: 10 },
      };
    }
    case 'text':
      return { outline: rect, ghost: true, inset: { x: 4, y: 2 } };
    case 'triangle':
      return {
        outline: u('M0.5,0 L1,1 L0,1 Z'),
        pad: { top: h * 0.45, right: w * 0.22, bottom: 6, left: w * 0.22 },
        inset: { x: 0, y: 0 },
      };
    case 'rightTriangle':
      return {
        outline: u('M0,0 L1,1 L0,1 Z'),
        pad: { top: h * 0.45, right: w * 0.4, bottom: 6, left: 8 },
        inset: { x: 0, y: 0 },
      };
    case 'pentagon':
      return {
        outline: polygon(x0, y0, w, h * 1.1, 5),
        inset: { x: width * 0.2, y: height * 0.2 },
      };
    case 'octagon': {
      const c = Math.min(w, h) * 0.29;
      return {
        outline: `M${x0 + c},${y0} H${x1 - c} L${x1},${y0 + c} V${y1 - c} L${x1 - c},${y1} H${x0 + c} L${x0},${y1 - c} V${y0 + c} Z`,
        inset: { x: c * 0.6, y: c * 0.4 },
      };
    }
    case 'trapezoid':
      return { outline: u('M0.2,0 L0.8,0 L1,1 L0,1 Z'), inset: { x: width * 0.2, y: 6 } };
    case 'star':
      return {
        outline: polygon(x0, y0, w, h * 1.05, 5, 0.42),
        inset: { x: width * 0.3, y: height * 0.3 },
      };
    case 'cross': {
      const t = Math.min(w, h) / 3;
      const ax = (w - t) / 2;
      const ay = (h - t) / 2;
      return {
        outline: `M${x0 + ax},${y0} H${x1 - ax} V${y0 + ay} H${x1} V${y1 - ay} H${x1 - ax} V${y1} H${x0 + ax} V${y1 - ay} H${x0} V${y0 + ay} H${x0 + ax} Z`,
        inset: { x: ax, y: ay },
      };
    }
    case 'cloud':
      return {
        outline: u(
          'M0.25,0.95 C0.08,0.95 0,0.78 0.08,0.64 C0,0.5 0.08,0.3 0.24,0.32 C0.26,0.12 0.46,0.02 0.6,0.14 C0.72,0.02 0.92,0.1 0.9,0.32 C1,0.4 1,0.62 0.92,0.7 C0.96,0.88 0.8,1 0.68,0.92 C0.58,1 0.38,1 0.25,0.95 Z',
        ),
        inset: { x: width * 0.16, y: height * 0.2 },
      };
    case 'callout':
      return {
        outline: u('M0,0 L1,0 L1,0.75 L0.42,0.75 L0.2,1 L0.25,0.75 L0,0.75 Z'),
        pad: { top: 6, right: 8, bottom: h * 0.25 + 6, left: 8 },
        inset: { x: 0, y: 0 },
      };
    case 'container':
      return {
        outline: round(8),
        dashed: true,
        textBox: { x: 0, y: 0, width, height: 28 },
        inset: { x: 10, y: 6 },
      };
    /* Flèches */
    case 'arrowRight':
      return {
        outline: u('M0,0.28 L0.62,0.28 L0.62,0 L1,0.5 L0.62,1 L0.62,0.72 L0,0.72 Z'),
        inset: { x: 8, y: height * 0.3 },
      };
    case 'arrowLeft':
      return {
        outline: u('M1,0.28 L0.38,0.28 L0.38,0 L0,0.5 L0.38,1 L0.38,0.72 L1,0.72 Z'),
        inset: { x: 8, y: height * 0.3 },
      };
    case 'arrowUp':
      return {
        outline: u('M0.28,1 L0.28,0.38 L0,0.38 L0.5,0 L1,0.38 L0.72,0.38 L0.72,1 Z'),
        inset: { x: width * 0.3, y: 8 },
      };
    case 'arrowDown':
      return {
        outline: u('M0.28,0 L0.28,0.62 L0,0.62 L0.5,1 L1,0.62 L0.72,0.62 L0.72,0 Z'),
        inset: { x: width * 0.3, y: 8 },
      };
    case 'arrowBoth':
      return {
        outline: u(
          'M0,0.5 L0.24,0 L0.24,0.28 L0.76,0.28 L0.76,0 L1,0.5 L0.76,1 L0.76,0.72 L0.24,0.72 L0.24,1 Z',
        ),
        inset: { x: width * 0.2, y: height * 0.3 },
      };
    case 'arrowBothVertical':
      return {
        outline: u(
          'M0.5,0 L1,0.24 L0.72,0.24 L0.72,0.76 L1,0.76 L0.5,1 L0,0.76 L0.28,0.76 L0.28,0.24 L0,0.24 Z',
        ),
        inset: { x: width * 0.3, y: height * 0.2 },
      };
    case 'chevron':
      return {
        outline: u('M0,0 L0.78,0 L1,0.5 L0.78,1 L0,1 L0.22,0.5 Z'),
        inset: { x: width * 0.22, y: 6 },
      };
    case 'step':
      return { outline: u('M0,0 L0.82,0 L1,0.5 L0.82,1 L0,1 Z'), inset: { x: 10, y: 6 } };
    /* Logigramme */
    case 'flowTerminator':
      return { outline: round(h / 2), inset: { x: h / 2, y: 6 } };
    case 'flowPredefined': {
      const d = Math.min(14, w * 0.1);
      return {
        outline: rect,
        detail: `M${x0 + d},${y0} V${y1} M${x1 - d},${y0} V${y1}`,
        inset: { x: d + 6, y: 6 },
      };
    }
    case 'flowManualInput':
      return {
        outline: u('M0,0.3 L1,0 L1,1 L0,1 Z'),
        pad: { top: h * 0.3, right: 8, bottom: 6, left: 8 },
        inset: { x: 0, y: 0 },
      };
    case 'flowManualOperation':
      return { outline: u('M0,0 L1,0 L0.82,1 L0.18,1 Z'), inset: { x: width * 0.18, y: 6 } };
    case 'flowDelay':
      return { outline: u('M0,0 L0.62,0 A r0.38,0.5 0 0 1 0.62,1 L0,1 Z'), inset: { x: 8, y: 6 } };
    case 'flowDisplay':
      return {
        outline: u('M0,0.5 L0.16,0 L0.82,0 A r0.18,0.5 0 0 1 0.82,1 L0.16,1 Z'),
        inset: { x: width * 0.16, y: 6 },
      };
    case 'flowStoredData':
      return {
        outline: u('M0.14,0 L1,0 A r0.14,0.5 0 0 0 1,1 L0.14,1 A r0.14,0.5 0 0 1 0.14,0 Z'),
        inset: { x: width * 0.16, y: 6 },
      };
    case 'flowInternalStorage': {
      const d = Math.min(16, w * 0.14, h * 0.2);
      return {
        outline: rect,
        detail: `M${x0 + d},${y0} V${y1} M${x0},${y0 + d} H${x1}`,
        pad: { top: d + 4, right: 6, bottom: 4, left: d + 6 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'flowMultiDocument': {
      const wave = Math.min(10, h * 0.12);
      const front = { x1: x0 + w * 0.88, y0: y0 + h * 0.12 };
      return {
        outline: `M${x0},${front.y0} H${front.x1} V${y1 - wave} C${front.x1 * 0.75},${y1 - wave * 2.6} ${front.x1 * 0.3},${y1 + wave * 0.8} ${x0},${y1 - wave} Z`,
        detail: u(
          'M0.06,0.12 L0.06,0.06 L0.94,0.06 L0.94,0.8 M0.12,0.06 L0.12,0 L1,0 L1,0.74 L0.94,0.74',
        ),
        pad: { top: h * 0.12 + 6, right: w * 0.12 + 6, bottom: 8, left: 8 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'flowDirectData':
      return {
        outline: u('M0.1,0 L0.9,0 A r0.1,0.5 0 0 1 0.9,1 L0.1,1 A r0.1,0.5 0 0 1 0.1,0 Z'),
        detail: u('M0.9,0 A r0.1,0.5 0 0 0 0.9,1'),
        inset: { x: width * 0.12, y: 6 },
      };
    case 'flowOffPage':
      return {
        outline: u('M0,0 L1,0 L1,0.6 L0.5,1 L0,0.6 Z'),
        pad: { top: 6, right: 6, bottom: h * 0.4, left: 6 },
        inset: { x: 0, y: 0 },
      };
    case 'flowMerge':
      return {
        outline: u('M0,0 L1,0 L0.5,1 Z'),
        pad: { top: 6, right: w * 0.22, bottom: h * 0.45, left: w * 0.22 },
        inset: { x: 0, y: 0 },
      };
    case 'flowSort':
      return { outline: diamond, detail: u('M0,0.5 L1,0.5'), inset: diamondInset };
    case 'flowCollate':
      return { outline: u('M0,0 L1,0 L0,1 L1,1 Z'), inset: { x: width * 0.3, y: height * 0.3 } };
    case 'flowSummingJunction':
      return {
        outline: oval,
        detail: u('M0.15,0.15 L0.85,0.85 M0.85,0.15 L0.15,0.85'),
        inset: { x: 4, y: 4 },
      };
    case 'flowOr':
      return { outline: oval, detail: u('M0.5,0 L0.5,1 M0,0.5 L1,0.5'), inset: { x: 4, y: 4 } };
    case 'flowLoopLimit':
      return { outline: u('M0.12,0 L0.88,0 L1,0.28 L1,1 L0,1 L0,0.28 Z'), inset: { x: 10, y: 6 } };
    case 'flowPunchedTape':
      return {
        outline: u(
          'M0,0.1 C0.25,0.3 0.25,-0.1 0.5,0.1 C0.75,0.3 0.75,-0.1 1,0.1 L1,0.9 C0.75,0.7 0.75,1.1 0.5,0.9 C0.25,0.7 0.25,1.1 0,0.9 Z',
        ),
        inset: { x: 8, y: height * 0.18 },
      };
    case 'flowCard':
      return { outline: u('M0.2,0 L1,0 L1,1 L0,1 L0,0.25 Z'), inset: { x: 10, y: 8 } };
    /* BPMN */
    case 'bpmnIntermediate': {
      const k = Math.min(w, h) * 0.1;
      return {
        outline: oval,
        detail: ellipse(x0 + k, y0 + k, x1 - k, y1 - k),
        inset: { x: 4, y: 4 },
      };
    }
    case 'bpmnEnd':
      return {
        outline: ellipse(x0 + 1.5, y0 + 1.5, x1 - 1.5, y1 - 1.5),
        thick: true,
        inset: { x: 4, y: 4 },
      };
    case 'bpmnSubprocess': {
      const s = 14;
      const bx = cx - s / 2;
      const by = y1 - s - 4;
      return {
        outline: round(14),
        detail: `M${bx},${by} h${s} v${s} h${-s} Z M${cx},${by + 3} v${s - 6} M${bx + 3},${by + s / 2} h${s - 6}`,
        pad: { top: 6, right: 10, bottom: s + 8, left: 10 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'bpmnExclusive':
      return {
        outline: diamond,
        detail: u('M0.34,0.34 L0.66,0.66 M0.66,0.34 L0.34,0.66'),
        inset: diamondInset,
      };
    case 'bpmnParallel':
      return {
        outline: diamond,
        detail: u('M0.5,0.26 L0.5,0.74 M0.26,0.5 L0.74,0.5'),
        inset: diamondInset,
      };
    case 'bpmnInclusive':
      return {
        outline: diamond,
        detail: ellipse(cx - w * 0.2, cy - h * 0.2, cx + w * 0.2, cy + h * 0.2),
        inset: diamondInset,
      };
    case 'bpmnEventBased':
      return {
        outline: diamond,
        detail: `${ellipse(cx - w * 0.24, cy - h * 0.24, cx + w * 0.24, cy + h * 0.24)} ${ellipse(cx - w * 0.19, cy - h * 0.19, cx + w * 0.19, cy + h * 0.19)} ${polygon(cx - w * 0.12, cy - h * 0.12, w * 0.24, h * 0.24, 5)}`,
        inset: diamondInset,
      };
    case 'bpmnMessage':
      return { outline: rect, detail: u('M0,0 L0.5,0.55 L1,0'), inset: { x: 4, y: 4 } };
    case 'bpmnPool': {
      const band = Math.min(32, w * 0.2);
      return {
        outline: rect,
        detail: `M${x0 + band},${y0} V${y1}`,
        textBox: { x: 0, y: 0, width: band, height },
        inset: { x: 0, y: 0 },
      };
    }
    case 'bpmnAnnotation':
      return {
        outline: rect,
        ghost: true,
        detail: `M${x0 + 14},${y0} H${x0} V${y1} H${x0 + 14}`,
        pad: { top: 4, right: 4, bottom: 4, left: 12 },
        inset: { x: 0, y: 0 },
      };
    /* UML */
    case 'umlClass':
    case 'umlInterface':
    case 'erTable':
      return { outline: rect, inset: { x: 0, y: 0 } };
    case 'umlActor': {
      const head = Math.min(w, h) * 0.22;
      const neck = y0 + head * 2;
      return {
        outline: rect,
        ghost: true,
        detail: `${ellipse(cx - head, y0, cx + head, neck)} M${cx},${neck} V${y0 + h * 0.62} M${x0 + w * 0.08},${y0 + h * 0.4} H${x1 - w * 0.08} M${cx},${y0 + h * 0.62} L${x0 + w * 0.12},${y1} M${cx},${y0 + h * 0.62} L${x1 - w * 0.12},${y1}`,
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlComponent': {
      const s = 10;
      const ix = x1 - 26;
      return {
        outline: rect,
        detail: `M${ix},${y0 + 8} h16 v20 h-16 Z M${ix - 4},${y0 + 11} h8 v4 h-8 Z M${ix - 4},${y0 + 21} h8 v4 h-8 Z`,
        pad: { top: 6, right: s + 26, bottom: 6, left: 10 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlPackage': {
      const tab = Math.min(24, h * 0.2);
      const tw = Math.min(w * 0.45, 90);
      return {
        outline: `M${x0},${y0} H${x0 + tw} V${y0 + tab} H${x1} V${y1} H${x0} Z`,
        detail: `M${x0},${y0 + tab} H${x0 + tw}`,
        pad: { top: tab + 6, right: 8, bottom: 6, left: 8 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlState':
      return { outline: round(18), inset: { x: 12, y: 6 } };
    case 'umlInitial':
      return { outline: oval, solid: oval, inset: { x: 0, y: 0 } };
    case 'umlFinal': {
      const k = Math.min(w, h) * 0.22;
      return {
        outline: oval,
        solid: ellipse(x0 + k, y0 + k, x1 - k, y1 - k),
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlFork':
      return { outline: rect, solid: rect, inset: { x: 0, y: 0 } };
    case 'umlLifeline': {
      const head = Math.min(40, h * 0.25);
      return {
        outline: `M${x0},${y0} H${x1} V${y0 + head} H${x0} Z`,
        detail: `M${cx},${y0 + head} V${y1}`,
        textBox: { x: 0, y: 0, width, height: head },
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlNode': {
      const d = Math.min(14, w * 0.1, h * 0.14);
      return {
        outline: `M${x0},${y0 + d} L${x0 + d},${y0} H${x1} V${y1 - d} L${x1 - d},${y1} H${x0} Z`,
        detail: `M${x0},${y0 + d} H${x1 - d} V${y1} M${x1 - d},${y0 + d} L${x1},${y0}`,
        pad: { top: d + 6, right: d + 6, bottom: 6, left: 8 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'umlObject':
      return { outline: rect, inset: { x: 8, y: 6 } };
    /* Entité-relation */
    case 'erWeakEntity':
      return {
        outline: rect,
        detail: `M${x0 + 5},${y0 + 5} H${x1 - 5} V${y1 - 5} H${x0 + 5} Z`,
        inset: { x: 10, y: 8 },
      };
    case 'erIdentifying':
      return {
        outline: diamond,
        detail: unit(
          'M0.5,0 L1,0.5 L0.5,1 L0,0.5 Z',
          x0 + w * 0.08,
          y0 + h * 0.08,
          w * 0.84,
          h * 0.84,
        ),
        inset: diamondInset,
      };
    case 'erMultivalued':
      return {
        outline: oval,
        detail: ellipse(x0 + 5, y0 + 5, x1 - 5, y1 - 5),
        inset: { x: width * 0.17, y: height * 0.15 },
      };
    case 'erDerived':
      return { outline: oval, dashed: true, inset: { x: width * 0.15, y: height * 0.12 } };
    /* Organigramme */
    case 'orgPerson': {
      const r = Math.min(20, h * 0.3);
      const ax = x0 + 12 + r;
      return {
        outline: round(10),
        detail: `${ellipse(ax - r * 0.45, cy - r * 0.85, ax + r * 0.45, cy - r * 0.05)} M${ax - r * 0.8},${cy + r * 0.85} A${r * 0.8},${r * 0.7} 0 0 1 ${ax + r * 0.8},${cy + r * 0.85}`,
        pad: { top: 6, right: 10, bottom: 6, left: 12 + r * 2 + 10 },
        inset: { x: 0, y: 0 },
      };
    }
    case 'orgVacant':
      return { outline: round(14), dashed: true, inset: { x: 10, y: 6 } };
    /* Maquettes */
    case 'uiBrowser': {
      const bar = Math.min(28, h * 0.2);
      return {
        outline: round(6),
        detail: `M${x0},${y0 + bar} H${x1} ${[0, 1, 2].map((i) => ellipse(x0 + 8 + i * 12, y0 + bar / 2 - 3.5, x0 + 15 + i * 12, y0 + bar / 2 + 3.5)).join(' ')}`,
        textBox: { x: 52, y: 0, width: Math.max(width - 60, 10), height: bar },
        inset: { x: 0, y: 0 },
      };
    }
    case 'uiMobile': {
      const r = Math.min(18, w * 0.15);
      return {
        outline: round(r),
        detail: `M${cx - 18},${y0 + 10} H${cx + 18} M${x0 + 6},${y0 + 22} H${x1 - 6} M${x0 + 6},${y1 - 22} H${x1 - 6} ${ellipse(cx - 5, y1 - 16, cx + 5, y1 - 6)}`,
        textBox: {
          x: 8,
          y: 24,
          width: Math.max(width - 16, 10),
          height: Math.max(height - 48, 10),
        },
        inset: { x: 0, y: 0 },
      };
    }
    case 'uiButton':
      return { outline: round(8), inset: { x: 10, y: 4 } };
    case 'uiInput':
      return { outline: round(4), inset: { x: 10, y: 4 } };
    case 'uiCheckbox':
      return {
        outline: rect,
        ghost: true,
        detail: `M${x0 + 2},${cy - 8} h16 v16 h-16 Z M${x0 + 6},${cy} l3,4 l6,-8`,
        pad: { top: 2, right: 4, bottom: 2, left: 26 },
        inset: { x: 0, y: 0 },
      };
    case 'uiImage':
      return {
        outline: rect,
        detail: `M${x0},${y0} L${x1},${y1} M${x1},${y0} L${x0},${y1}`,
        inset: { x: 8, y: 6 },
      };
    case 'uiCard':
    case 'orgUnit': {
      const head = Math.min(34, h * 0.4);
      return {
        outline: round(shape === 'uiCard' ? 10 : 8),
        detail: `M${x0},${y0 + head} H${x1}`,
        textBox: { x: 0, y: 0, width, height: head },
        inset: { x: 0, y: 0 },
      };
    }
    default:
      // Rectangle, entité, et toute forme inconnue (fichier d'une version plus récente).
      // Les pictogrammes (`icon`) ont un contour invisible : ShapeNode dessine l'icône.
      if (shapeDef(shape).layout === 'icon')
        return { outline: rect, ghost: true, inset: { x: 0, y: 0 } };
      return { outline: rect, ...box };
  }
}
