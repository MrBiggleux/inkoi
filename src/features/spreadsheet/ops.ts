/** Opérations pures sur une feuille (immutables). */
import {
  colToLetters,
  dateParts,
  expandRange,
  isError,
  offsetFormula,
  parseDate,
  parseRef,
  toRef,
  type FormulaValue,
} from '@/lib/formula';
import { cleanFloat } from '@/lib/formula/numbers';
import { parseNumber } from '@/lib/formula/values';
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
    // Une mise en forme retirée (`fill: undefined`) ne laisse pas de clé vide.
    if (next)
      for (const key of Object.keys(next) as (keyof SheetCell)[])
        if (next[key] === undefined) delete next[key];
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

/**
 * Colle un texte tabulé à partir d'une cellule. `from` : cellule d'origine d'une copie faite dans
 * Inkoi ; les références relatives des formules suivent alors le déplacement, comme dans Excel.
 */
export function pasteTsv(
  sheet: SheetContent,
  at: CellPos,
  text: string,
  from?: CellPos,
): [SheetContent, Selection] {
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n');
  const patch: Record<string, Partial<SheetCell>> = {};
  let width = 1;
  lines.forEach((line, r) => {
    const values = line.split('\t');
    width = Math.max(width, values.length);
    values.forEach(
      (v, c) =>
        (patch[toRef(at.col + c, at.row + r)] = {
          v: from ? offsetFormula(v, at.col - from.col, at.row - from.row) : v,
        }),
    );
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

export type Bounds = ReturnType<typeof bounds>;

/** Une date écrite (`27/11/2026`, `2026-11-27`) : son numéro de série et sa forme. */
function writtenDate(v: string): { serial: number; iso: boolean } | null {
  const serial = /^\s*(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4})\s*$/.test(v)
    ? parseDate(v)
    : null;
  return serial === null ? null : { serial, iso: v.includes('-') };
}

function writeDate(serial: number, iso: boolean): string {
  const { year, month, day } = dateParts(serial);
  const two = (n: number) => String(n).padStart(2, '0');
  return iso ? `${year}-${two(month)}-${two(day)}` : `${two(day)}/${two(month)}/${year}`;
}

/** Texte terminé par un nombre (« Semaine 3 », « T1 ») : le préfixe et le nombre. */
const NUMBERED = /^(.*?)(\d+)$/;

/**
 * Valeurs d'une ligne (ou colonne) recopiée : `source` est la saisie des cellules d'origine,
 * `at` la position voulue comptée depuis la première d'entre elles (négative avant elle).
 * Comme la poignée de recopie d'Excel : une suite de nombres continue son pas, un nombre seul
 * est recopié ; un texte qui finit par un nombre et une date avancent de un ; une formule
 * décale ses références relatives ; le reste se répète. `copy` : recopie sans suite (Ctrl+D).
 */
export function fillValue(source: string[], at: number, axis: 'row' | 'col', copy = false): string {
  const k = source.length;
  const index = ((at % k) + k) % k;
  const base = source[index];
  const shift = at - index;
  if (base.trimStart().startsWith('=')) {
    return axis === 'row' ? offsetFormula(base, 0, shift) : offsetFormula(base, shift, 0);
  }
  if (copy || base.trim() === '') return base;

  const numbers = source.map((v) => (v.trim() === '' ? null : parseNumber(v)));
  if (numbers.every((n) => n !== null)) {
    if (k === 1) return base;
    const step = (numbers[1] as number) - (numbers[0] as number);
    const arithmetic = numbers.every(
      (n, i) => Math.abs((n as number) - (numbers[0] as number) - step * i) < 1e-9,
    );
    if (!arithmetic) return base;
    return formatNumberLike(cleanFloat((numbers[0] as number) + step * at), source[0]);
  }

  const dates = source.map(writtenDate);
  if (dates.every((d) => d !== null)) {
    const first = dates[0]!;
    const step = k === 1 ? 1 : dates[1]!.serial - first.serial;
    const arithmetic = dates.every((d, i) => d!.serial - first.serial === step * i);
    return arithmetic ? writeDate(first.serial + step * at, first.iso) : base;
  }

  const numbered = source.map((v) => NUMBERED.exec(v));
  if (numbered.every((m) => m !== null) && numbered.every((m) => m![1] === numbered[0]![1])) {
    const values = numbered.map((m) => Number(m![2]));
    const step = k === 1 ? 1 : values[1] - values[0];
    if (values.every((v, i) => v - values[0] === step * i)) {
      const n = values[0] + step * at;
      if (n >= 0) return `${numbered[0]![1]}${n}`;
    }
  }
  return base;
}

/** Nombre écrit comme l'original (virgule décimale si l'original en a une). */
function formatNumberLike(n: number, like: string): string {
  const text = String(n);
  return like.includes(',') || (!like.includes('.') && text.includes('.'))
    ? text.replace('.', ',')
    : text;
}

/**
 * Recopie la zone `source` dans `target` (qui la contient et la prolonge d'un seul côté) :
 * valeurs et formules par `fillValue`, mise en forme recopiée.
 */
export function fillRange(
  sheet: SheetContent,
  source: Bounds,
  target: Bounds,
  copy = false,
): SheetContent {
  const vertical = target.top !== source.top || target.bottom !== source.bottom;
  const patch: Record<string, Partial<SheetCell> | null> = {};
  if (vertical) {
    for (let col = source.left; col <= source.right; col++) {
      const cells = [];
      for (let row = source.top; row <= source.bottom; row++)
        cells.push(sheet.cells[toRef(col, row)]);
      const values = cells.map((c) => c?.v ?? '');
      for (let row = target.top; row <= target.bottom; row++) {
        if (row >= source.top && row <= source.bottom) continue;
        const at = row - source.top;
        const k = cells.length;
        const model = cells[((at % k) + k) % k];
        const v = fillValue(values, at, 'row', copy);
        patch[toRef(col, row)] = model || v ? { ...model, v } : null;
      }
    }
  } else {
    for (let row = source.top; row <= source.bottom; row++) {
      const cells = [];
      for (let col = source.left; col <= source.right; col++)
        cells.push(sheet.cells[toRef(col, row)]);
      const values = cells.map((c) => c?.v ?? '');
      for (let col = target.left; col <= target.right; col++) {
        if (col >= source.left && col <= source.right) continue;
        const at = col - source.left;
        const k = cells.length;
        const model = cells[((at % k) + k) % k];
        const v = fillValue(values, at, 'col', copy);
        patch[toRef(col, row)] = model || v ? { ...model, v } : null;
      }
    }
  }
  return setCells(sheet, patch);
}
