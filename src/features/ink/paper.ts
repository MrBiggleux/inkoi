/**
 * Papiers d'écriture manuscrite (façon GoodNotes) : fond + motif générés en SVG,
 * en unités de page. Uniquement des chemins explicites (pas de <pattern>) pour
 * un rendu identique en <img> et dans pdfmake (svg-to-pdfkit).
 */
import type { PaperColor, PaperStyle } from '@/lib/types';

export type PaperCategory = 'ecriture' | 'quadrillage' | 'musique' | 'organisation' | 'dessin';

export interface PaperInfo {
  id: PaperStyle;
  label: string;
  category: PaperCategory;
  description: string;
}

export const PAPER_CATEGORIES: { id: PaperCategory; label: string }[] = [
  { id: 'ecriture', label: 'Écriture' },
  { id: 'quadrillage', label: 'Quadrillages' },
  { id: 'musique', label: 'Musique' },
  { id: 'organisation', label: 'Organisation' },
  { id: 'dessin', label: 'Dessin' },
];

export const PAPERS: PaperInfo[] = [
  { id: 'blank', label: 'Vierge', category: 'dessin', description: 'Page unie, sans motif.' },
  {
    id: 'lined',
    label: 'Lignée',
    category: 'ecriture',
    description: 'Lignes horizontales régulières.',
  },
  {
    id: 'linedWide',
    label: 'Grands interlignes',
    category: 'ecriture',
    description: 'Lignes espacées pour écrire gros.',
  },
  {
    id: 'college',
    label: 'Cahier (marge)',
    category: 'ecriture',
    description: 'Lignes, en-tête et marge rouge.',
  },
  {
    id: 'calligraphy',
    label: 'Calligraphie / Seyès',
    category: 'ecriture',
    description: 'Réglure française : interlignes fins, verticales et marge.',
  },
  {
    id: 'grid',
    label: 'Carreaux',
    category: 'quadrillage',
    description: 'Grands carreaux réguliers.',
  },
  {
    id: 'gridSmall',
    label: 'Petits carreaux',
    category: 'quadrillage',
    description: 'Quadrillage fin de 5 mm.',
  },
  {
    id: 'dots',
    label: 'Pointillés',
    category: 'quadrillage',
    description: 'Grille de points discrète.',
  },
  {
    id: 'graph',
    label: 'Millimétré',
    category: 'quadrillage',
    description: 'Graduations fines et repères forts.',
  },
  {
    id: 'isometric',
    label: 'Isométrique',
    category: 'dessin',
    description: 'Trame à 30° pour la perspective.',
  },
  {
    id: 'hexagon',
    label: 'Hexagones',
    category: 'dessin',
    description: "Nid d'abeille pour schémas et cartes.",
  },
  { id: 'music', label: 'Partition', category: 'musique', description: 'Portées de cinq lignes.' },
  {
    id: 'tablature',
    label: 'Tablature guitare',
    category: 'musique',
    description: 'Portées de six cordes.',
  },
  {
    id: 'tasks',
    label: 'Liste de tâches',
    category: 'organisation',
    description: 'Case à cocher sur chaque ligne.',
  },
  {
    id: 'cornell',
    label: 'Cornell',
    category: 'organisation',
    description: "En-tête, colonne d'indices, notes et résumé.",
  },
  {
    id: 'storyboard',
    label: 'Storyboard',
    category: 'dessin',
    description: 'Six cases 16:9 avec légendes.',
  },
];

export interface PaperPalette {
  background: string;
  line: string;
  strongLine: string;
  /** Marge / ligne rouge. */
  accent: string;
  defaultInk: string;
}

export const PAPER_COLORS: { id: PaperColor; label: string; palette: PaperPalette }[] = [
  {
    id: 'white',
    label: 'Blanc',
    palette: {
      background: '#ffffff',
      line: '#cbd7e8',
      strongLine: '#a7b9d1',
      accent: '#e8a3a3',
      defaultInk: '#1f2937',
    },
  },
  {
    id: 'cream',
    label: 'Crème',
    palette: {
      background: '#fffdf6',
      line: '#d3dae3',
      strongLine: '#b2bfcf',
      accent: '#e6a59c',
      defaultInk: '#2b2926',
    },
  },
  {
    id: 'gray',
    label: 'Gris',
    palette: {
      background: '#f3f4f6',
      line: '#cdd4de',
      strongLine: '#aab4c3',
      accent: '#e3a0a0',
      defaultInk: '#1f2937',
    },
  },
  {
    id: 'dark',
    label: 'Ardoise',
    palette: {
      background: '#1e2230',
      line: '#373f55',
      strongLine: '#4f5a76',
      accent: '#8c5560',
      defaultInk: '#f1f3f9',
    },
  },
];

export function paletteOf(color: PaperColor | undefined): PaperPalette {
  const found = PAPER_COLORS.find((c) => c.id === (color ?? 'cream'));
  return (found ?? PAPER_COLORS[1]).palette;
}

/** Taille par défaut = PAGE_WIDTH × PAGE_HEIGHT (strokes.ts), dupliquée pour rester sans dépendance. */
const DEFAULT_SIZE = { width: 1000, height: 1414 };
/** Marge haute commune aux papiers lignés. */
const TOP = 90;
const BOTTOM = 60;
/** Épaisseurs : trait normal, trait fort, trait fin. */
const THIN = 0.6;
const NORMAL = 1.2;
const STRONG = 2;

interface Ctx {
  w: number;
  h: number;
  p: PaperPalette;
}

/** Nombre compact (2 décimales max). */
const n = (v: number) => String(Math.round(v * 100) / 100);

/** Valeurs de `from` à `to` inclus, par pas de `step`. */
function steps(from: number, to: number, step: number): number[] {
  const out: number[] = [];
  for (let v = from; v <= to + 1e-6; v += step) out.push(v);
  return out;
}

const hLines = (ys: number[], x1: number, x2: number) =>
  ys.map((y) => `M${n(x1)} ${n(y)}H${n(x2)}`).join('');
const vLines = (xs: number[], y1: number, y2: number) =>
  xs.map((x) => `M${n(x)} ${n(y1)}V${n(y2)}`).join('');

function path(d: string, color: string, width: number, extra = ''): string {
  if (!d) return '';
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}"${extra}/>`;
}

/** Décalage pour centrer une grille de pas `step` sur une longueur. */
const centered = (length: number, step: number) => (length % step) / 2;

/** Découpe un segment au rectangle de la page (Liang-Barsky). */
function clip(x1: number, y1: number, x2: number, y2: number, w: number, h: number): string {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const edges: [number, number][] = [
    [-dx, x1],
    [dx, w - x1],
    [-dy, y1],
    [dy, h - y1],
  ];
  for (const [pp, q] of edges) {
    if (pp === 0) {
      if (q < 0) return '';
      continue;
    }
    const r = q / pp;
    if (pp < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
  }
  if (t0 >= t1) return '';
  return `M${n(x1 + t0 * dx)} ${n(y1 + t0 * dy)}L${n(x1 + t1 * dx)} ${n(y1 + t1 * dy)}`;
}

// --- Écriture ---

function ruled({ w, h, p }: Ctx, spacing: number): string {
  return path(hLines(steps(TOP + spacing, h - BOTTOM, spacing), 0, w), p.line, NORMAL);
}

function college({ w, h, p }: Ctx): string {
  const header = 150;
  return (
    path(hLines([header], 0, w), p.strongLine, STRONG) +
    path(hLines(steps(header + 34, h - BOTTOM, 34), 0, w), p.line, NORMAL) +
    path(vLines([120], 0, h), p.accent, 1.5)
  );
}

/** Réglure Seyès : ligne forte tous les 32, trois interlignes fins, verticales tous les 32. */
function calligraphy({ w, h, p }: Ctx): string {
  const unit = 32;
  const margin = 160;
  const top = TOP + 8;
  const bottom = top + Math.floor((h - BOTTOM - top) / unit) * unit;
  const thin: number[] = [];
  for (const y of steps(top, bottom - unit, unit)) thin.push(y + 8, y + 16, y + 24);
  return (
    path(hLines(thin, 0, w), p.line, THIN) +
    path(vLines(steps(margin + unit, w, unit), top, bottom), p.line, THIN) +
    path(hLines(steps(top, bottom, unit), 0, w), p.strongLine, 1.1) +
    path(vLines([margin], 0, h), p.accent, 1.5)
  );
}

// --- Quadrillages ---

function grid({ w, h, p }: Ctx, step: number, width: number): string {
  const xs = steps(centered(w, step), w, step);
  const ys = steps(centered(h, step), h, step);
  return path(vLines(xs, 0, h) + hLines(ys, 0, w), p.line, width);
}

function dots({ w, h, p }: Ctx): string {
  const step = 30;
  const x0 = centered(w, step) || step;
  const y0 = centered(h, step) || step;
  const cols = steps(x0, w - 1, step).length;
  // Points = segments quasi nuls à bouts ronds : bien plus compact que des cercles.
  const row = (y: number) => `M${n(x0)} ${n(y)}h.1` + `m${n(step - 0.1)} 0h.1`.repeat(cols - 1);
  const d = steps(y0, h - 1, step)
    .map(row)
    .join('');
  return path(d, p.strongLine, 3.2, ' stroke-linecap="round"');
}

/** Millimétré : fin tous les 10, fort tous les 50, dans un cadre centré. */
function graph({ w, h, p }: Ctx): string {
  const major = 50;
  const gw = Math.floor((w - 80) / major) * major;
  const gh = Math.floor((h - 140) / major) * major;
  const x0 = (w - gw) / 2;
  const y0 = (h - gh) / 2;
  const fine = (v: number, origin: number) => Math.round(v - origin) % major !== 0;
  const fx = steps(x0, x0 + gw, 10).filter((x) => fine(x, x0));
  const fy = steps(y0, y0 + gh, 10).filter((y) => fine(y, y0));
  return (
    path(vLines(fx, y0, y0 + gh) + hLines(fy, x0, x0 + gw), p.line, THIN) +
    path(
      vLines(steps(x0, x0 + gw, major), y0, y0 + gh) +
        hLines(steps(y0, y0 + gh, major), x0, x0 + gw),
      p.strongLine,
      1.1,
    )
  );
}

// --- Dessin ---

/** Trame isométrique : verticales et obliques à ±30°, triangles de côté 40. */
function isometric({ w, h, p }: Ctx): string {
  const side = 40;
  const dx = (side * Math.sqrt(3)) / 2;
  const slope = Math.tan(Math.PI / 6);
  const x0 = centered(w, dx);
  let d = vLines(steps(x0, w, dx), 0, h);
  const rise = slope * w;
  // Obliques passant par (x0, c) : y = c ± pente·(x − x0), avec c multiple du côté.
  for (let c = -Math.ceil(rise / side) * side; c <= h + rise; c += side) {
    d += clip(0, c - slope * x0, w, c + slope * (w - x0), w, h);
    d += clip(0, c + slope * x0, w, c - slope * (w - x0), w, h);
  }
  return path(d, p.line, 1);
}

/** Nid d'abeille (hexagones pointe en haut), bloc centré entre les marges. */
function hexagon({ w, h, p }: Ctx): string {
  const r = 26;
  const hw = (Math.sqrt(3) * r) / 2;
  const cols = Math.floor((w - 80) / (2 * hw));
  const rows = Math.floor((h - TOP - BOTTOM - 2 * r) / (1.5 * r)) + 1;
  const left = (w - cols * 2 * hw) / 2;
  const top = TOP + (h - TOP - BOTTOM - (rows - 1) * 1.5 * r - 2 * r) / 2;
  const cell = `l${n(hw)} ${n(-r / 2)}l${n(hw)} ${n(r / 2)}v${r}l${n(-hw)} ${n(r / 2)}l${n(-hw)} ${n(-r / 2)}z`;
  let d = '';
  for (let j = 0; j < rows; j++) {
    const odd = j % 2 === 1;
    const y = top + j * 1.5 * r + r / 2;
    for (let i = 0; i < (odd ? cols - 1 : cols); i++)
      d += `M${n(left + (odd ? hw : 0) + i * 2 * hw)} ${n(y)}${cell}`;
  }
  return path(d, p.line, 1.1, ' stroke-linejoin="round"');
}

function storyboard({ w, h, p }: Ctx): string {
  const side = 56;
  const gutter = 36;
  const fw = (w - 2 * side - gutter) / 2;
  const fh = (fw * 9) / 16;
  const caption = [34, 68];
  const block = fh + caption[1];
  const gap = 64;
  const header = 120;
  const top = header + (h - BOTTOM - header - (3 * block + 2 * gap)) / 2;
  let frames = '';
  let lines = '';
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 2; col++) {
      const x = side + col * (fw + gutter);
      const y = top + row * (block + gap);
      frames += `<rect x="${n(x)}" y="${n(y)}" width="${n(fw)}" height="${n(fh)}" rx="10" fill="none"/>`;
      lines += hLines(
        caption.map((c) => y + fh + c),
        x,
        x + fw,
      );
    }
  }
  return (
    path(hLines([header], side, w - side), p.strongLine, STRONG) +
    `<g stroke="${p.strongLine}" stroke-width="${STRONG}">${frames}</g>` +
    path(lines, p.line, NORMAL)
  );
}

// --- Musique ---

/** Portées de `count` lignes, réparties et centrées verticalement. */
function staves(
  { w, h, p }: Ctx,
  count: number,
  gap: number,
  pitch: number,
  label?: string,
): string {
  const height = (count - 1) * gap;
  const n0 = Math.floor((h - TOP - BOTTOM - height) / pitch) + 1;
  const top = (h - (n0 - 1) * pitch - height) / 2;
  const x1 = 70;
  const x2 = w - 70;
  let lines = '';
  let bars = '';
  let labels = '';
  for (let s = 0; s < n0; s++) {
    const y = top + s * pitch;
    lines += hLines(steps(y, y + height, gap), x1, x2);
    bars += vLines([x1, x2], y, y + height);
    if (label) {
      // Lettres empilées « T A B » sur un cache de la couleur du fond, comme sur une vraie tablature.
      const size = 15;
      labels += `<rect x="${x1 + 8}" y="${n(y + 3)}" width="18" height="${n(height - 6)}" fill="${p.background}"/>`;
      [...label].forEach((ch, i) => {
        const cy = y + ((i + 1) * height) / (label.length + 1) + size * 0.36;
        labels += `<text x="${x1 + 17}" y="${n(cy)}">${ch}</text>`;
      });
    }
  }
  const text = labels
    ? `<g font-family="sans-serif" font-size="15" font-weight="bold" text-anchor="middle" fill="${p.strongLine}">` +
      `${labels}</g>`
    : '';
  return path(lines, p.strongLine, 1.1) + path(bars, p.strongLine, 1.5) + text;
}

// --- Organisation ---

function tasks({ w, h, p }: Ctx): string {
  const row = 48;
  const header = TOP + 40;
  const ys = steps(header + row, h - BOTTOM, row);
  const boxes = ys
    .map((y) => `<rect x="56" y="${n(y - 31)}" width="22" height="22" rx="4"/>`)
    .join('');
  return (
    path(hLines([header], 56, w - 56), p.strongLine, STRONG) +
    path(hLines(ys, 96, w - 56), p.line, NORMAL) +
    `<g fill="none" stroke="${p.strongLine}" stroke-width="1.5">${boxes}</g>`
  );
}

function cornell({ w, h, p }: Ctx): string {
  const header = 120;
  const cue = 280;
  const summary = h - 260;
  const ys = steps(header + 34, summary - 20, 34);
  return (
    path(hLines(ys, cue, w), p.line, NORMAL) +
    path(hLines([header, summary], 0, w) + vLines([cue], header, summary), p.strongLine, STRONG)
  );
}

function pattern(style: PaperStyle, ctx: Ctx): string {
  switch (style) {
    case 'blank':
      return '';
    case 'lined':
      return ruled(ctx, 34);
    case 'linedWide':
      return ruled(ctx, 46);
    case 'college':
      return college(ctx);
    case 'calligraphy':
      return calligraphy(ctx);
    case 'grid':
      return grid(ctx, 40, 1);
    case 'gridSmall':
      return grid(ctx, 20, 0.8);
    case 'dots':
      return dots(ctx);
    case 'graph':
      return graph(ctx);
    case 'isometric':
      return isometric(ctx);
    case 'hexagon':
      return hexagon(ctx);
    case 'music':
      return staves(ctx, 5, 10, 110);
    case 'tablature':
      return staves(ctx, 6, 12, 124, 'TAB');
    case 'tasks':
      return tasks(ctx);
    case 'cornell':
      return cornell(ctx);
    case 'storyboard':
      return storyboard(ctx);
  }
}

/** SVG complet (chaîne) de la page : fond + motif, en unités de page. */
export function paperSvg(style: PaperStyle, color?: PaperColor, size = DEFAULT_SIZE): string {
  const { width: w, height: h } = size;
  const p = paletteOf(color);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" ` +
    `preserveAspectRatio="none"><rect x="0" y="0" width="${w}" height="${h}" fill="${p.background}"/>` +
    `${pattern(style, { w, h, p })}</svg>`
  );
}

/** `data:image/svg+xml;utf8,...` encodé pour un usage en <img src> / background-image. */
export function paperDataUri(
  style: PaperStyle,
  color?: PaperColor,
  size?: { width: number; height: number },
): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(paperSvg(style, color, size))}`;
}
