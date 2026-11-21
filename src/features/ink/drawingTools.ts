import type { InkStroke } from '@/lib/types';
import { PAPER_PALETTES, PRINT_INK } from '@/features/theme/contentColors';
import { drawingSvg, DRAWING_WIDTH } from './drawingSvg';

/**
 * Bloc dessin des documents aligné sur les carnets (#10) : même encre, même gomme (tracé ou zone),
 * mêmes formes reconnues, même lasso. Ce module garde ce qui est propre au bloc et se teste seul :
 * papiers (motifs sur toute la hauteur du bloc), noms des encres, clavier de la sélection.
 */

/** Papiers du bloc : un dessin de document reste léger, quatre motifs suffisent. */
export type DrawingPaper = 'blank' | 'lined' | 'grid' | 'dots';
export const DRAWING_PAPERS: DrawingPaper[] = ['blank', 'lined', 'grid', 'dots'];

/** Pas des motifs, en unités du dessin (1 000 de large, comme un carnet). */
export const PAPER_STEP = 40;

export const readPaper = (value: unknown): DrawingPaper =>
  DRAWING_PAPERS.includes(value as DrawingPaper) ? (value as DrawingPaper) : 'blank';

export interface PaperMarks {
  /** Traits : `[x1, y1, x2, y2]`. */
  lines: [number, number, number, number][];
  /** Points : `[x, y]`. */
  dots: [number, number][];
}

/** Motif du papier sur toute la hauteur du dessin (lignes, quadrillage ou points). */
export function paperMarks(paper: DrawingPaper, height: number, step = PAPER_STEP): PaperMarks {
  const marks: PaperMarks = { lines: [], dots: [] };
  if (paper === 'blank' || height <= 0) return marks;
  for (let y = step; y < height; y += step) {
    if (paper === 'dots') {
      for (let x = step; x < DRAWING_WIDTH; x += step) marks.dots.push([x, y]);
    } else marks.lines.push([0, y, DRAWING_WIDTH, y]);
  }
  if (paper === 'grid')
    for (let x = step; x < DRAWING_WIDTH; x += step) marks.lines.push([x, 0, x, height]);
  return marks;
}

/** Motif du papier en SVG pour les exports (sur fond blanc, lignes du papier blanc des carnets). */
export function paperSvg(paper: DrawingPaper, height: number): string {
  const { lines, dots } = paperMarks(paper, height);
  if (!lines.length && !dots.length) return '';
  const color = PAPER_PALETTES.white.line;
  const path = lines.map(([x1, y1, x2, y2]) => `M${x1} ${y1}L${x2} ${y2}`).join('');
  return (
    (path ? `<path d="${path}" stroke="${color}" stroke-width="1.2" fill="none"/>` : '') +
    dots.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" fill="${color}"/>`).join('')
  );
}

/** Noms des encres du bloc (`DRAWING_INKS`, dans le même ordre), pour les textes et l'accessibilité. */
export const DRAWING_INK_NAMES = ['red', 'ochre', 'green', 'blue', 'violet'] as const;
/** Noms des surligneurs (`HIGHLIGHTERS`, dans le même ordre). */
export const HIGHLIGHTER_NAMES = ['yellow', 'green', 'pink', 'blue'] as const;

/** Déplacement d'une sélection au clavier : flèches (10 unités), Maj + flèches (50). */
export function arrowNudge(key: string, shift: boolean): { dx: number; dy: number } | null {
  const step = shift ? 50 : 10;
  switch (key) {
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: -step };
    case 'ArrowDown':
      return { dx: 0, dy: step };
    default:
      return null;
  }
}

/** Hauteur nécessaire pour garder des tracés déplacés dans le dessin (le bloc grandit vers le bas). */
export function heightFor(strokes: readonly InkStroke[], height: number, max: number): number {
  let bottom = 0;
  for (const s of strokes) for (const p of s.points) bottom = Math.max(bottom, p.y + s.size);
  return Math.min(max, Math.max(height, Math.ceil(bottom + 16)));
}

/** Dessin d'un nœud `drawing` en SVG autonome pour les exports (papier compris) ; `null` s'il est vide. */
export function drawingNodeSvg(attrs: Record<string, unknown> | undefined): string | null {
  const strokes = (attrs?.strokes ?? []) as InkStroke[];
  if (!strokes.length) return null;
  const height = Number(attrs?.height) || 360;
  return drawingSvg(strokes, height, PRINT_INK, paperSvg(readPaper(attrs?.paper), height));
}
