/** Opérations pures sur une feuille (immutables). */
import {
  colToLetters,
  expandRange,
  isError,
  parseRef,
  toRef,
  type FormulaValue,
} from '@/lib/formula';
import type { ChartSpec, SheetCell, SheetContent } from './model';
import { EMPTY_SHEET } from './model';
import { t } from '@/i18n';

export interface CellPos {
  col: number;
  row: number;
}

export interface Selection {
  anchor: CellPos;
  focus: CellPos;
}

export function readSheet(content: unknown): SheetContent {
  const sheet = content as Partial<SheetContent> | null;
  return {
    cells: sheet?.cells ?? {},
    rows: Math.max(sheet?.rows ?? EMPTY_SHEET.rows, 1),
    cols: Math.max(sheet?.cols ?? EMPTY_SHEET.cols, 1),
    colWidths: sheet?.colWidths ?? {},
    charts: sheet?.charts ?? [],
  };
}

/** Bornes normalisées d'une sélection. */
export function bounds({ anchor, focus }: Selection) {
  return {
    top: Math.min(anchor.row, focus.row),
    bottom: Math.max(anchor.row, focus.row),
    left: Math.min(anchor.col, focus.col),
    right: Math.max(anchor.col, focus.col),
  };
}

export function selectionRange(selection: Selection): string {
  const b = bounds(selection);
  const start = toRef(b.left, b.top);
  const end = toRef(b.right, b.bottom);
  return start === end ? start : `${start}:${end}`;
}

/** Saisies brutes, pour le moteur de formules. */
export const rawCells = (sheet: SheetContent): Record<string, string> =>
  Object.fromEntries(Object.entries(sheet.cells).map(([ref, cell]) => [ref, cell.v]));

export function setCells(
  sheet: SheetContent,
  patch: Record<string, Partial<SheetCell> | null>,
): SheetContent {
  const cells = { ...sheet.cells };
  let rows = sheet.rows;
  let cols = sheet.cols;
  for (const [ref, change] of Object.entries(patch)) {
    const current = cells[ref];
    const next: SheetCell | null =
      change === null ? null : { ...current, ...change, v: change.v ?? current?.v ?? '' };
    // Une cellule sans valeur ni mise en forme disparaît : le stockage reste compact.
    if (!next || (next.v === '' && Object.keys(next).length === 1)) delete cells[ref];
    else cells[ref] = next;
    const pos = parseRef(ref);
    if (pos) {
      rows = Math.max(rows, pos.row + 1);
      cols = Math.max(cols, pos.col + 1);
    }
  }
  return { ...sheet, cells, rows, cols };
}

export function forEachInSelection(selection: Selection, fn: (ref: string, pos: CellPos) => void) {
  const b = bounds(selection);
  for (let row = b.top; row <= b.bottom; row++) {
    for (let col = b.left; col <= b.right; col++) fn(toRef(col, row), { col, row });
  }
}

/** Efface les valeurs de la sélection (la mise en forme est conservée). */
export function clearValues(sheet: SheetContent, selection: Selection): SheetContent {
  const patch: Record<string, Partial<SheetCell>> = {};
  forEachInSelection(selection, (ref) => {
    if (sheet.cells[ref]) patch[ref] = { v: '' };
  });
  return setCells(sheet, patch);
}

/** Applique une mise en forme à toute la sélection. */
export function formatSelection(
  sheet: SheetContent,
  selection: Selection,
  format: Partial<SheetCell>,
): SheetContent {
  const patch: Record<string, Partial<SheetCell>> = {};
  forEachInSelection(selection, (ref) => (patch[ref] = format));
  return setCells(sheet, patch);
}

/** Texte tabulé de la sélection (copier vers Excel, LibreOffice, Numbers…). */
export function toTsv(sheet: SheetContent, selection: Selection): string {
  const b = bounds(selection);
  const lines: string[] = [];
  for (let row = b.top; row <= b.bottom; row++) {
    const cells: string[] = [];
    for (let col = b.left; col <= b.right; col++) cells.push(sheet.cells[toRef(col, row)]?.v ?? '');
    lines.push(cells.join('\t'));
  }
  return lines.join('\n');
}

/** Colle un texte tabulé à partir d'une cellule. */
export function pasteTsv(
  sheet: SheetContent,
  at: CellPos,
  text: string,
): [SheetContent, Selection] {
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  const patch: Record<string, Partial<SheetCell>> = {};
  let width = 1;
  lines.forEach((line, r) => {
    const values = line.split('\t');
    width = Math.max(width, values.length);
    values.forEach((v, c) => (patch[toRef(at.col + c, at.row + r)] = { v }));
  });
  const focus = { col: at.col + width - 1, row: at.row + lines.length - 1 };
  return [setCells(sheet, patch), { anchor: at, focus }];
}

export function addChart(sheet: SheetContent, chart: ChartSpec): SheetContent {
  return { ...sheet, charts: [...sheet.charts, chart] };
}

export function updateChart(
  sheet: SheetContent,
  id: string,
  patch: Partial<ChartSpec>,
): SheetContent {
  return { ...sheet, charts: sheet.charts.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
}

export const deleteChart = (sheet: SheetContent, id: string): SheetContent => ({
  ...sheet,
  charts: sheet.charts.filter((c) => c.id !== id),
});

export interface ChartData {
  labels: string[];
  series: { name: string; values: (number | null)[] }[];
}

const asText = (v: FormulaValue | undefined) =>
  v === null || v === undefined || isError(v)
    ? ''
    : typeof v === 'number'
      ? String(v).replace('.', ',')
      : String(v);

/**
 * Données d'un graphique : première colonne = libellés, colonnes suivantes = séries.
 * La première ligne sert de noms de séries si elle contient du texte.
 */
export function chartData(range: string, values: Record<string, FormulaValue>): ChartData {
  const grid = expandRange(range);
  if (!grid.length || !grid[0].length) return { labels: [], series: [] };
  const header = grid[0].slice(1).some((ref) => {
    const v = values[ref];
    return typeof v === 'string' && v.trim() !== '';
  });
  const body = header ? grid.slice(1) : grid;
  const columns = grid[0].length > 1 ? grid[0].slice(1).map((_, i) => i + 1) : [0];
  const labels = body.map(
    (row, i) => (grid[0].length > 1 ? asText(values[row[0]]) : '') || String(i + 1),
  );
  const series = columns.map((c, i) => ({
    name: (header ? asText(values[grid[0][c]]) : '') || t('spreadsheet.chart.series', { n: i + 1 }),
    values: body.map((row) => {
      const v = values[row[c]];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    }),
  }));
  return { labels, series };
}

export { colToLetters };
