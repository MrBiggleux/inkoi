import { isoDate, parseLocalDate } from '@/lib/time';
import type { DatabaseContent, Property, Row, SelectOption, TimelineScale, View } from './model';
import { isRowDone } from './agenda';
import { groupRows, setCell } from './ops';
import { isSelfRelation, relationIds } from './relations';

/*
 * Vue Chronologie (Gantt, façon Microsoft Project) : fonctions pures, testées. Une ligne est
 * une tâche ; elle commence à la date de `view.dateProperty` et finit à celle de
 * `view.endProperty` (incluse). Sans date de fin, ou si les deux dates sont égales, c'est un
 * jalon. L'unité est le jour : déplacer une tâche garde l'heure de ses dates.
 */

const DAY = 86_400_000;

/** Largeur d'un jour, en pixels, selon l'échelle. */
export const DAY_WIDTH: Record<TimelineScale, number> = { day: 36, week: 14, month: 4 };

export const TIMELINE_SCALES: readonly TimelineScale[] = ['day', 'week', 'month'];

/** Minuit local du jour d'une date (`YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`). */
export const dayOf = (value: string): Date => parseLocalDate(value.slice(0, 10));

/** Jours entiers entre deux minuits locaux (insensible aux changements d'heure). */
export const daysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) -
      Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) /
      DAY,
  );

export const addDays = (date: Date, days: number): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

/** Décale une date stockée de quelques jours, en gardant son heure éventuelle. */
export function shiftDate(value: string, days: number): string {
  return isoDate(addDays(dayOf(value), days)) + value.slice(10);
}

export interface Span {
  /** Premier jour (minuit local). */
  start: Date;
  /** Dernier jour, inclus. */
  end: Date;
  milestone: boolean;
}

const dateCell = (row: Row, propertyId: string | undefined): string | null => {
  const value = propertyId ? row.cells[propertyId] : null;
  return typeof value === 'string' && value ? value : null;
};

/** Période d'une ligne, ou `null` si elle n'a pas de date de début. */
export function spanOf(row: Row, view: View): Span | null {
  const start = dateCell(row, view.dateProperty);
  if (!start) return null;
  const end = dateCell(row, view.endProperty);
  const first = dayOf(start);
  // Une fin avant le début (saisie à la main) est ramenée au début.
  const last = end && dayOf(end) > first ? dayOf(end) : first;
  return { start: first, end: last, milestone: !end || daysBetween(first, last) === 0 };
}

/** Durée en jours, bornes incluses (un jalon dure 0 jour). */
export const durationOf = (span: Span): number =>
  span.milestone ? 0 : daysBetween(span.start, span.end) + 1;

export type DragMode = 'move' | 'start' | 'end';

/**
 * Déplace (`move`) ou étire (`start`, `end`) une tâche de `days` jours. Le début ne dépasse
 * jamais la fin, ni la fin le début. Sans propriété de fin, seul le déplacement est possible.
 */
export function shiftRow(
  db: DatabaseContent,
  view: View,
  rowId: string,
  days: number,
  mode: DragMode,
): DatabaseContent {
  const row = db.rows.find((r) => r.id === rowId);
  const startId = view.dateProperty;
  if (!row || !startId || days === 0) return db;
  const start = dateCell(row, startId);
  if (!start) return db;
  const endId = view.endProperty;
  const end = dateCell(row, endId);
  const last = end ?? start;
  if (mode === 'move') {
    let next = setCell(db, rowId, startId, shiftDate(start, days));
    if (endId && end) next = setCell(next, rowId, endId, shiftDate(end, days));
    return next;
  }
  if (!endId) return db;
  if (mode === 'start') {
    const limit = daysBetween(dayOf(start), dayOf(last));
    return setCell(db, rowId, startId, shiftDate(start, Math.min(days, limit)));
  }
  const limit = -daysBetween(dayOf(start), dayOf(last));
  return setCell(db, rowId, endId, shiftDate(last, Math.max(days, limit)));
}

/**
 * Planifie une ligne sans date : elle commence le jour choisi et, s'il y a une propriété de fin,
 * dure `length` jours.
 */
export function scheduleRow(
  db: DatabaseContent,
  view: View,
  rowId: string,
  day: Date,
  length = 3,
): DatabaseContent {
  if (!view.dateProperty) return db;
  let next = setCell(db, rowId, view.dateProperty, isoDate(day));
  if (view.endProperty)
    next = setCell(next, rowId, view.endProperty, isoDate(addDays(day, length - 1)));
  return next;
}

/** Jours affichés : toutes les tâches et aujourd'hui, avec une marge, en semaines entières. */
export function visibleRange(
  spans: Span[],
  today: Date,
  scale: TimelineScale,
): { start: Date; days: number } {
  const margin = scale === 'day' ? 7 : scale === 'week' ? 21 : 60;
  let first = today;
  let last = today;
  for (const span of spans) {
    if (span.start < first) first = span.start;
    if (span.end > last) last = span.end;
  }
  // Commence un lundi, et couvre au moins un mois (jour) ou un trimestre.
  const start = addDays(first, -margin);
  const monday = addDays(start, -((start.getDay() + 6) % 7));
  const minimum = scale === 'day' ? 42 : scale === 'week' ? 120 : 365;
  const days = Math.max(minimum, daysBetween(monday, last) + margin + 1);
  return { start: monday, days };
}

/** Avancement de 0 à 1 : la propriété choisie (pourcentage ou nombre sur 100), sinon 1 si terminée. */
export function progressOf(db: DatabaseContent, row: Row, property: Property | undefined): number {
  if (property) {
    const value = row.cells[property.id];
    if (typeof value === 'number' && Number.isFinite(value)) {
      const ratio = property.numberFormat === 'percent' || value <= 1 ? value : value / 100;
      return Math.min(1, Math.max(0, ratio));
    }
  }
  return isRowDone(db, row) ? 1 : 0;
}

export type TimelineItem =
  | { kind: 'group'; key: string; option: SelectOption | null; span: Span | null; count: number }
  | { kind: 'row'; key: string; row: Row; span: Span | null };

/** Période couverte par un ensemble de tâches (barre récapitulative d'un groupe). */
export function summarySpan(spans: (Span | null)[]): Span | null {
  const known = spans.filter((s): s is Span => !!s);
  if (!known.length) return null;
  const start = known.reduce((a, s) => (s.start < a ? s.start : a), known[0].start);
  const end = known.reduce((a, s) => (s.end > a ? s.end : a), known[0].end);
  return { start, end, milestone: false };
}

/**
 * Lignes de la chronologie, dans l'ordre des lignes visibles : regroupées par une propriété
 * `select` (un en-tête par option, groupes vides omis), les tâches datées avant celles à planifier
 * quand la vue n'a pas de tri.
 */
export function timelineItems(db: DatabaseContent, view: View, rows: Row[]): TimelineItem[] {
  const ordered = view.sorts?.length
    ? rows
    : [...rows].sort((a, b) => {
        const sa = spanOf(a, view);
        const sb = spanOf(b, view);
        if (!sa || !sb) return sa ? -1 : sb ? 1 : 0;
        return sa.start.getTime() - sb.start.getTime();
      });
  const asItems = (list: Row[]): TimelineItem[] =>
    list.map((row) => ({ kind: 'row', key: row.id, row, span: spanOf(row, view) }));
  const group = db.properties.find((p) => p.id === view.groupBy && p.type === 'select');
  if (!group) return asItems(ordered);
  return groupRows(ordered, group)
    .filter((g) => g.rows.length > 0)
    .flatMap(({ option, rows: members }) => {
      const items = asItems(members);
      const spans = items.map((i) => (i.kind === 'row' ? i.span : null));
      return [
        {
          kind: 'group' as const,
          key: `group:${option?.id ?? ''}`,
          option,
          span: summarySpan(spans),
          count: members.length,
        },
        ...items,
      ];
    });
}

/* ── Dépendances entre tâches (#128) ─────────────────────────────────────── */

/** Premier jour où une tâche qui suit `span` peut commencer : le lendemain de sa fin (jalon : le jour même). */
const earliestAfter = (span: Span): Date => (span.milestone ? span.start : addDays(span.end, 1));

/** Relation de la vue qui donne les tâches précédentes, si elle vise bien la même base. */
export function dependencyProperty(
  db: DatabaseContent,
  view: View,
  pageId: string,
): Property | undefined {
  return db.properties.find(
    (p) => p.id === view.dependency && p.type === 'relation' && isSelfRelation(p, pageId),
  );
}

/** Lien entre deux tâches de la frise : indices des lignes, et si la suivante commence trop tôt. */
export interface DependencyLink {
  from: number;
  to: number;
  /** La tâche suivante commence avant la fin de la précédente. */
  conflict: boolean;
}

/** Flèches de la chronologie : de chaque tâche précédente datée vers la tâche qui en dépend. */
export function dependencyLinks(items: TimelineItem[], dependency: string): DependencyLink[] {
  const index = new Map<string, number>();
  items.forEach((item, i) => {
    if (item.kind === 'row' && item.span) index.set(item.row.id, i);
  });
  const links: DependencyLink[] = [];
  items.forEach((item, to) => {
    if (item.kind !== 'row' || !item.span) return;
    for (const id of relationIds(item.row.cells[dependency])) {
      const from = index.get(id);
      const before = from === undefined ? null : items[from];
      if (from === undefined || before?.kind !== 'row' || !before.span || from === to) continue;
      links.push({ from, to, conflict: item.span.start < earliestAfter(before.span) });
    }
  });
  return links;
}

/**
 * Après le déplacement ou l'allongement d'une tâche, décale d'autant les tâches qui en dépendent
 * et commenceraient trop tôt (durée gardée), puis les leurs, comme Microsoft Project. Rien
 * n'est avancé : une tâche suivante déjà plus tard ne bouge pas. Une boucle de dépendances
 * s'arrête d'elle-même (nombre de passes borné).
 */
export function rescheduleSuccessors(
  db: DatabaseContent,
  view: View,
  rowId: string,
  dependency: string | undefined,
): DatabaseContent {
  if (!dependency || !view.dateProperty) return db;
  const successors = new Map<string, string[]>();
  for (const row of db.rows)
    for (const id of relationIds(row.cells[dependency]))
      successors.set(id, [...(successors.get(id) ?? []), row.id]);
  let next = db;
  const queue = [rowId];
  for (let pass = 0; queue.length && pass < db.rows.length * 4; pass++) {
    const id = queue.shift()!;
    const before = next.rows.find((r) => r.id === id);
    const span = before && spanOf(before, view);
    if (!span) continue;
    for (const after of successors.get(id) ?? []) {
      if (after === rowId) continue;
      const row = next.rows.find((r) => r.id === after);
      const own = row && spanOf(row, view);
      if (!own) continue;
      const delay = daysBetween(own.start, earliestAfter(span));
      if (delay > 0) {
        next = shiftRow(next, view, after, delay, 'move');
        queue.push(after);
      }
    }
  }
  return next;
}

/** Numéro de semaine ISO 8601. */
export function isoWeek(date: Date): number {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const firstDay = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d.getTime() - firstDay.getTime()) / 86_400_000 + 1) / 7);
}
