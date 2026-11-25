/**
 * Résumés des widgets (C6.2) pour le moteur de démonstration : miroir de `summarize_rows`
 * (`crates/inkoi-core/src/database/summary.rs`), vérifié sur la même suite de cas
 * (`dashboard_summaries.json`). L'application, elle, laisse ce calcul au cœur (ADR 0006).
 */
import { parseNumber } from '@/lib/formula/values';
import type { SummaryColumn, SummaryGroup, SummaryRow } from '@/lib/types';
import type { CellValue, DatabaseContent, Property, Row } from '@/features/database/model';
import { fileNames } from '@/features/database/files';
import { compareNatural, optionName } from '@/features/database/values';
import type { SummarySpec } from './model';

/** Lignes rendues au plus (liste, frise), comme le cœur. */
export const MAX_ROWS = 200;

export interface Summary {
  count: number;
  value?: number;
  groups?: SummaryGroup[];
  rows?: SummaryRow[];
  columns?: SummaryColumn[];
  aggregated?: SummaryColumn;
  grouped?: SummaryColumn;
}

/** Demande refusée, avec le code rendu au widget (`propertyNotFound`, `unsupportedQuery`). */
export class SummaryError extends Error {
  constructor(readonly code: 'propertyNotFound' | 'unsupportedQuery') {
    super(code);
  }
}

const COMPUTED = new Set(['formula', 'relation', 'rollup']);

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

const isEmpty = (raw: unknown) =>
  raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0);

/** `cell_number` du cœur, cellules vides exclues. */
function number(raw: unknown): number | null {
  if (isEmpty(raw)) return null;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string') return raw.trim() === '' ? null : parseNumber(raw);
  return null;
}

/** Texte affiché d'une cellule, tel que le cœur le calcule (`Property::text`). */
function text(property: Property, raw: unknown): string {
  if (raw === null || raw === undefined || raw === '') return '';
  switch (property.type) {
    case 'select':
      return optionName(property, String(raw));
    case 'multiSelect':
      return Array.isArray(raw)
        ? raw
            .map((id) => optionName(property, String(id)))
            .filter(Boolean)
            .join(', ')
        : '';
    case 'checkbox':
      return typeof raw === 'boolean' && !raw ? '' : '✓';
    case 'files':
      return fileNames(raw as CellValue).join(', ');
    default:
      return String(raw);
  }
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})/;

/** Jour ISO valide d'une cellule, ou null. */
function day(raw: unknown): Date | null {
  const m = typeof raw === 'string' ? DAY.exec(raw) : null;
  if (!m) return null;
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return date.getUTCMonth() === +m[2] - 1 ? date : null;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

function groupKeys(property: Property, raw: unknown, bucket?: string | null): [string, string][] {
  const none: [string, string][] = [['', '']];
  if (property.type !== 'checkbox' && isEmpty(raw)) return none;
  switch (property.type) {
    case 'checkbox': {
      const on = String(raw === true);
      return [[on, on]];
    }
    case 'select':
      return [[String(raw), optionName(property, String(raw))]];
    case 'multiSelect':
      return Array.isArray(raw)
        ? raw.map((id) => [String(id), optionName(property, String(id))])
        : none;
    case 'date': {
      const date = day(raw);
      if (!date) return none;
      let key = iso(date);
      if (bucket === 'week') {
        const monday = new Date(date);
        monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
        key = iso(monday);
      } else if (bucket === 'month') key = key.slice(0, 7);
      else if (bucket === 'year') key = key.slice(0, 4);
      return [[key, key]];
    }
    default: {
      const label = text(property, raw).trim();
      return label ? [[normalize(label), label]] : none;
    }
  }
}

interface Acc {
  count: number;
  sum: number;
  numbers: number;
  min: number;
  max: number;
}

const acc = (): Acc => ({ count: 0, sum: 0, numbers: 0, min: 0, max: 0 });

function add(a: Acc, n: number | null) {
  a.count++;
  if (n === null) return;
  a.min = a.numbers ? Math.min(a.min, n) : n;
  a.max = a.numbers ? Math.max(a.max, n) : n;
  a.numbers++;
  a.sum += n;
}

function merge(a: Acc, b: Acc) {
  if (b.numbers) {
    a.min = a.numbers ? Math.min(a.min, b.min) : b.min;
    a.max = a.numbers ? Math.max(a.max, b.max) : b.max;
  }
  a.count += b.count;
  a.numbers += b.numbers;
  a.sum += b.sum;
}

function valueOf(a: Acc, op: string): number | undefined {
  if (op === 'count') return a.count;
  if (op === 'sum') return a.sum;
  if (!a.numbers) return undefined;
  if (op === 'avg') return a.sum / a.numbers;
  return op === 'min' ? a.min : a.max;
}

const group = (key: string, label: string, a: Acc, op: string, other = false): SummaryGroup => {
  const value = valueOf(a, op);
  return {
    key,
    label,
    count: a.count,
    ...(value !== undefined && { value }),
    ...(other && { other: true as const }),
  };
};

function orderedGroups(
  property: Property,
  groups: Map<string, [string, Acc]>,
  limit: number,
  op: string,
): SummaryGroup[] {
  let list = [...groups].map(([key, [label, a]]) => ({ key, label, a }));
  const options = property.options ?? [];
  const rank = (key: string) => {
    if (!key) return Number.MAX_SAFE_INTEGER;
    const i = options.findIndex((o) => o.id === key);
    return i < 0 ? Number.MAX_SAFE_INTEGER - 1 : i;
  };
  const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  switch (property.type) {
    case 'select':
    case 'multiSelect':
      list.sort((a, b) => rank(a.key) - rank(b.key) || compareNatural(a.key, b.key));
      break;
    case 'checkbox':
      list.sort((a, b) => byKey(b.key, a.key));
      break;
    case 'date':
      list.sort((a, b) => Number(!a.key) - Number(!b.key) || byKey(a.key, b.key));
      break;
    default:
      list.sort(
        (a, b) =>
          Number(!a.key) - Number(!b.key) || b.a.count - a.a.count || compareNatural(a.key, b.key),
      );
  }
  if (limit > 0 && list.length > limit) {
    if (property.type === 'date') {
      list = list.filter((g) => g.key).slice(-limit);
    } else {
      const rest = list.splice(Math.max(0, limit - 1));
      const other = acc();
      for (const g of rest) merge(other, g.a);
      return [...list.map((g) => group(g.key, g.label, g.a, op)), group('', '', other, op, true)];
    }
  }
  return list.map((g) => group(g.key, g.label, g.a, op));
}

/**
 * Résumé de `rows` (déjà filtrées et triées) pour un widget. Lève `SummaryError` comme le cœur :
 * propriété introuvable, agrégat d'une propriété non numérique, propriété calculée.
 */
export function summarize(db: DatabaseContent, rows: Row[], spec: SummarySpec): Summary {
  const find = (id: string | null | undefined) => db.properties.find((p) => p.id === id);
  const op = spec.aggregate?.op ?? 'count';
  let numeric: Property | undefined;
  if (spec.aggregate && op !== 'count') {
    numeric = find(spec.aggregate.propertyId);
    if (!numeric) throw new SummaryError('propertyNotFound');
    if (COMPUTED.has(numeric.type) || numeric.type !== 'number')
      throw new SummaryError('unsupportedQuery');
  }
  const by = spec.groupBy ? find(spec.groupBy.propertyId) : undefined;
  if (spec.groupBy && !by) throw new SummaryError('propertyNotFound');
  if (by && COMPUTED.has(by.type)) throw new SummaryError('unsupportedQuery');

  const n = (row: Row) => (numeric ? number(row.cells[numeric.id]) : null);
  const result: Summary = { count: rows.length };
  const column = (p: Property): SummaryColumn => ({ id: p.id, name: p.name, kind: p.type });
  if (spec.aggregate) {
    const total = acc();
    for (const row of rows) add(total, n(row));
    const value = valueOf(total, op);
    if (value !== undefined) result.value = value;
  }
  if (by) {
    const groups = new Map<string, [string, Acc]>();
    for (const row of rows) {
      const value = n(row);
      for (const [key, label] of groupKeys(by, row.cells[by.id], spec.groupBy!.bucket)) {
        let entry = groups.get(key);
        if (!entry) groups.set(key, (entry = [label, acc()]));
        add(entry[1], value);
      }
    }
    result.groups = orderedGroups(by, groups, spec.groupBy!.limit ?? 0, op);
  }
  if (spec.rows) {
    const title = db.properties.find((p) => p.type === 'title');
    const columns = (spec.rows.propertyIds ?? [])
      .map((id) => find(id))
      .filter((p): p is Property => !!p && !COMPUTED.has(p.type) && p.type !== 'title');
    const limit = Math.min(MAX_ROWS, Math.max(1, spec.rows.limit ?? 10));
    result.rows = rows.slice(0, limit).map((row) => ({
      id: row.id,
      title: title ? text(title, row.cells[title.id]) : '',
      cells: Object.fromEntries(columns.map((p) => [p.id, text(p, row.cells[p.id])])),
    }));
    result.columns = columns.map(column);
  }
  if (numeric) result.aggregated = column(numeric);
  if (by) result.grouped = column(by);
  return result;
}
