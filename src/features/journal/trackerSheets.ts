import { INKS } from '@/features/theme/contentColors';
import { newPageId } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage } from '@/lib/types';

/**
 * Gabarits manuscrits des suivis (#115) : un carnet sur papier pointillé, trois pages tracées pour
 * remplir au stylet (habitudes du mois, humeur de l'année « en pixels », lectures). Les traits
 * suivent les points du papier (pas de 30 unités) ; ce sont des tracés ordinaires, que l'on peut
 * gommer ou recolorer. Logique pure, testée (`trackerSheets.test.ts`).
 */

/** Pas du papier pointillé et origine des points sur une page A4 en portrait (`paper.ts`). */
export const DOT = 30;
const X0 = 5;
const Y0 = 2;
const INK = INKS[0];

export interface SheetLabels {
  habits: string;
  mood: string;
  reading: string;
  /** Titres des colonnes de la page de lecture. */
  book: string;
  author: string;
  started: string;
  finished: string;
  rating: string;
  /** Légende de l'humeur, de 1 (mauvaise) à 5 (excellente). */
  moods: [string, string, string, string, string];
  hint: string;
}

let counter = 0;
const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/** Trait droit d'un point du papier à un autre (colonne, rangée). */
function line(c1: number, r1: number, c2: number, r2: number): InkStroke {
  const at = (c: number, r: number) => ({ x: X0 + c * DOT, y: Y0 + r * DOT, p: 0.5 });
  return { id: id('s'), tool: 'pen', color: INK, size: 1.6, points: [at(c1, r1), at(c2, r2)] };
}

function text(value: string, c: number, r: number, size: number, width = 300) {
  return {
    id: id('t'),
    text: value,
    x: X0 + c * DOT + 4,
    y: Y0 + r * DOT + 2,
    width,
    size,
    color: INK,
    rotate: 0,
  };
}

/** Quadrillage : traits aux colonnes `cols` (bornes) et aux rangées `rows`. */
function grid(cols: number[], rows: number[]): InkStroke[] {
  const left = cols[0];
  const right = cols.at(-1)!;
  const top = rows[0];
  const bottom = rows.at(-1)!;
  return [...rows.map((r) => line(left, r, right, r)), ...cols.map((c) => line(c, top, c, bottom))];
}

const range = (from: number, count: number, step: number) =>
  Array.from({ length: count + 1 }, (_, i) => from + i * step);

/** Habitudes du mois : un jour par rangée, neuf habitudes en colonnes, noms écrits à la main. */
export function habitsSheet(labels: SheetLabels, month: string): NotebookPage {
  // Colonne des jours (2 points), puis 9 habitudes de 3 points ; rangée des noms sur 4 points.
  const cols = [2, 4, ...range(7, 8, 3)];
  const rows = [5, ...range(9, 31, 1)];
  return {
    id: newPageId(),
    paper: 'dots',
    strokes: grid(cols, rows),
    texts: [
      text(`${labels.habits} · ${month}`, 2, 1, 54, 800),
      ...Array.from({ length: 31 }, (_, d) => text(String(d + 1), 2, 9 + d, 20, 50)),
      text(labels.hint, 2, 41, 24, 800),
    ],
  };
}

/** Humeur de l'année « en pixels » : douze mois en colonnes, un jour par rangée, une légende. */
export function moodSheet(labels: SheetLabels, year: string, months: string[]): NotebookPage {
  const cols = [2, ...range(4, 12, 2)];
  const rows = range(6, 32, 1);
  // Légende : une case vide par niveau, à colorer comme celles de la grille.
  const legend = labels.moods.flatMap((_, i) => grid([2 + i * 6, 3 + i * 6], [40, 41]));
  return {
    id: newPageId(),
    paper: 'dots',
    strokes: [...grid(cols, rows), ...legend],
    texts: [
      text(`${labels.mood} · ${year}`, 2, 1, 54, 800),
      ...months.map((m, i) => text(m, 4 + i * 2, 4, 26, 60)),
      ...Array.from({ length: 31 }, (_, d) => text(String(d + 1), 2, 6 + d, 20, 50)),
      ...labels.moods.map((name, i) => text(`${i + 1} ${name}`, 3 + i * 6, 40, 20, 150)),
      text(labels.hint, 2, 43, 24, 800),
    ],
  };
}

/** Lectures : une rangée de deux points par livre, cinq colonnes titrées. */
export function readingSheet(labels: SheetLabels, year: string): NotebookPage {
  const cols = [2, 16, 24, 27, 30, 32];
  const rows = [5, ...range(7, 16, 2)];
  const heads = [labels.book, labels.author, labels.started, labels.finished, labels.rating];
  return {
    id: newPageId(),
    paper: 'dots',
    strokes: grid(cols, rows),
    texts: [
      text(`${labels.reading} · ${year}`, 2, 1, 54, 800),
      ...heads.map((h, i) => text(h, cols[i], 5, 22, (cols[i + 1] - cols[i]) * DOT - 8)),
    ],
  };
}

/** Carnet des trois suivis, sur papier pointillé crème. */
export function trackerSheets(
  labels: SheetLabels,
  { month, year, months }: { month: string; year: string; months: string[] },
): NotebookContent {
  return {
    paper: 'dots',
    paperColor: 'cream',
    pages: [
      habitsSheet(labels, month),
      moodSheet(labels, year, months),
      readingSheet(labels, year),
    ],
  };
}
