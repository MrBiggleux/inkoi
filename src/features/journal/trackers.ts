import { uid } from '@/lib/id';
import { dayDate, dayKey, shiftMonth } from './model';

/**
 * Grilles de suivi du bullet journal (#115) : habitudes, humeur et lecture. Une grille couvre un
 * mois : une ligne par habitude (ou par livre, ou une seule pour l'humeur), une colonne par jour.
 * Les cases sont rangées par date complète (`AAAA-MM-JJ`) : changer de mois garde ce qui est
 * coché. Le clic, le doigt, le stylet et le clavier écrivent la même donnée (attributs du bloc).
 * Logique pure, testée (`trackers.test.ts`).
 */

export const TRACKER_KINDS = ['habit', 'mood', 'reading'] as const;
export type TrackerKind = (typeof TRACKER_KINDS)[number];

export interface TrackerRow {
  id: string;
  label: string;
}

export interface Tracker {
  kind: TrackerKind;
  title: string;
  /** Mois affiché, `AAAA-MM`. */
  month: string;
  rows: TrackerRow[];
  /** Cases remplies : ligne → jour (`AAAA-MM-JJ`) → valeur (1 pour coché, 1 à 5 pour l'humeur). */
  marks: Record<string, Record<string, number>>;
}

/** Humeur de 1 (mauvaise journée) à 5 (excellente), comme dans le journal (#110). */
export const MOOD_MAX = 5;
/** Lignes au plus : au-delà, une seconde grille se lit mieux. */
export const MAX_ROWS = 20;
export const LABEL_MAX = 60;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

const maxValue = (kind: TrackerKind) => (kind === 'mood' ? MOOD_MAX : 1);

/** Grille lue depuis les attributs du bloc : tout ce qui est mal formé est écarté. */
export function readTracker(
  attrs: Record<string, unknown> | null | undefined,
  now = new Date(),
): Tracker {
  const kind = TRACKER_KINDS.includes(attrs?.kind as TrackerKind)
    ? (attrs!.kind as TrackerKind)
    : 'habit';
  const month =
    typeof attrs?.month === 'string' && MONTH.test(attrs.month)
      ? attrs.month
      : dayKey(now).slice(0, 7);
  const seen = new Set<string>();
  const rows: TrackerRow[] = [];
  for (const raw of Array.isArray(attrs?.rows) ? attrs.rows : []) {
    const row = raw as Partial<TrackerRow> | null;
    if (!row || typeof row.id !== 'string' || !row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push({
      id: row.id,
      label: typeof row.label === 'string' ? row.label.slice(0, LABEL_MAX) : '',
    });
    if (rows.length === MAX_ROWS) break;
  }
  if (kind === 'mood' && rows.length === 0) rows.push({ id: 'mood', label: '' });
  const max = maxValue(kind);
  const marks: Tracker['marks'] = {};
  const rawMarks = (attrs?.marks ?? {}) as Record<string, unknown>;
  for (const row of rows) {
    const days = rawMarks[row.id];
    if (!days || typeof days !== 'object') continue;
    const kept: Record<string, number> = {};
    for (const [day, value] of Object.entries(days as Record<string, unknown>)) {
      const n = Number(value);
      if (DAY.test(day) && Number.isInteger(n) && n >= 1 && n <= max) kept[day] = n;
    }
    if (Object.keys(kept).length) marks[row.id] = kept;
  }
  return {
    kind,
    title: typeof attrs?.title === 'string' ? attrs.title.slice(0, LABEL_MAX) : '',
    month,
    rows,
    marks,
  };
}

/** Nouvelle grille : trois habitudes, une ligne d'humeur ou deux livres, à nommer. */
export function newTracker(kind: TrackerKind, now = new Date()): Tracker {
  const count = kind === 'habit' ? 3 : kind === 'reading' ? 2 : 0;
  return readTracker(
    {
      kind,
      month: dayKey(now).slice(0, 7),
      rows: Array.from({ length: count }, () => ({ id: uid(), label: '' })),
    },
    now,
  );
}

/** Jours du mois, `AAAA-MM-JJ`. */
export function monthDays(month: string): string[] {
  const first = dayDate(`${month}-01`);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return Array.from({ length: last }, (_, d) =>
    dayKey(new Date(first.getFullYear(), first.getMonth(), d + 1, 12)),
  );
}

export const cellValue = (tracker: Tracker, rowId: string, day: string) =>
  tracker.marks[rowId]?.[day] ?? 0;

/** Grille avec des cases changées ; 0 vide la case. */
export function withCells(
  tracker: Tracker,
  rowId: string,
  days: readonly string[],
  value: number,
): Tracker {
  if (!tracker.rows.some((r) => r.id === rowId)) return tracker;
  const v = Math.max(0, Math.min(maxValue(tracker.kind), Math.round(value)));
  const row = { ...tracker.marks[rowId] };
  for (const day of days) {
    if (!DAY.test(day)) continue;
    if (v) row[day] = v;
    else delete row[day];
  }
  const marks = { ...tracker.marks };
  if (Object.keys(row).length) marks[rowId] = row;
  else delete marks[rowId];
  return { ...tracker, marks };
}

/**
 * Valeur après un clic ou un appui sur Espace : une habitude se coche et se décoche, l'humeur
 * passe au niveau suivant puis redevient vide après le dernier.
 */
export const nextValue = (kind: TrackerKind, current: number) =>
  current >= maxValue(kind) ? 0 : current + 1;

/** Jours remplis de la ligne, dans le mois affiché. */
export function rowCount(tracker: Tracker, rowId: string): number {
  const row = tracker.marks[rowId];
  if (!row) return 0;
  return Object.keys(row).filter((day) => day.startsWith(`${tracker.month}-`)).length;
}

/** Humeur moyenne du mois affiché (une décimale), ou `null` sans humeur notée. */
export function moodAverage(tracker: Tracker, rowId: string): number | null {
  const values = Object.entries(tracker.marks[rowId] ?? {})
    .filter(([day]) => day.startsWith(`${tracker.month}-`))
    .map(([, v]) => v);
  if (!values.length) return null;
  return Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
}

export const withMonth = (tracker: Tracker, step: number): Tracker => {
  const [y, m] = tracker.month.split('-').map(Number);
  const next = shiftMonth(y, m - 1, step);
  return { ...tracker, month: `${next.year}-${String(next.month + 1).padStart(2, '0')}` };
};

export function withRow(tracker: Tracker, label = ''): Tracker {
  if (tracker.kind === 'mood' || tracker.rows.length >= MAX_ROWS) return tracker;
  return { ...tracker, rows: [...tracker.rows, { id: uid(), label: label.slice(0, LABEL_MAX) }] };
}

export const renamedRow = (tracker: Tracker, rowId: string, label: string): Tracker => ({
  ...tracker,
  rows: tracker.rows.map((r) => (r.id === rowId ? { ...r, label: label.slice(0, LABEL_MAX) } : r)),
});

/** Retire une ligne et ses cases ; l'humeur garde toujours sa ligne. */
export function withoutRow(tracker: Tracker, rowId: string): Tracker {
  if (tracker.kind === 'mood') return tracker;
  const marks = { ...tracker.marks };
  delete marks[rowId];
  return { ...tracker, rows: tracker.rows.filter((r) => r.id !== rowId), marks };
}

/** Case voisine au clavier (grille WAI-ARIA) : flèches, Début, Fin ; bornée à la grille. */
export function moveCell(
  at: { row: number; col: number },
  key: string,
  rows: number,
  cols: number,
): { row: number; col: number } | null {
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max - 1, v));
  switch (key) {
    case 'ArrowLeft':
      return { row: at.row, col: clamp(at.col - 1, cols) };
    case 'ArrowRight':
      return { row: at.row, col: clamp(at.col + 1, cols) };
    case 'ArrowUp':
      return { row: clamp(at.row - 1, rows), col: at.col };
    case 'ArrowDown':
      return { row: clamp(at.row + 1, rows), col: at.col };
    case 'Home':
      return { row: at.row, col: 0 };
    case 'End':
      return { row: at.row, col: cols - 1 };
    default:
      return null;
  }
}

/** Ce que le bloc devient dans les exports : un tableau (une ligne par habitude, un jour par colonne). */
export function trackerTable(
  tracker: Tracker,
  labels: { row: string; total: string; untitled: string },
): { headers: string[]; rows: string[][] } {
  const days = monthDays(tracker.month);
  return {
    headers: [labels.row, ...days.map((d) => String(Number(d.slice(8)))), labels.total],
    rows: tracker.rows.map((row) => {
      const total =
        tracker.kind === 'mood'
          ? String(moodAverage(tracker, row.id) ?? '')
          : `${rowCount(tracker, row.id)}/${days.length}`;
      return [
        row.label || labels.untitled,
        ...days.map((d) => {
          const v = cellValue(tracker, row.id, d);
          return !v ? '' : tracker.kind === 'mood' ? String(v) : '✓';
        }),
        total,
      ];
    }),
  };
}

/** Contenu d'un nouveau bloc de suivi (menu « / », panneau Insérer, modèles). */
export function trackerNode(kind: TrackerKind, now = new Date()) {
  return { type: 'tracker', attrs: { ...newTracker(kind, now) } };
}
