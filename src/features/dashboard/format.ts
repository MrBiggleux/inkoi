/**
 * Mise en forme des résultats des widgets (C6.2) : libellés des groupes (dates par période,
 * cases à cocher, vides, « autres »), données du graphique et points de la frise. Fonctions
 * pures : le calcul vient du cœur, seule la présentation se fait ici.
 */
import { formatDate } from '@/features/database/values';
import type { MessageKey } from '@/i18n';
import type { SummaryColumn, SummaryGroup, SummaryRow, WidgetResult } from '@/lib/types';
import type { AggregateOp, Bucket } from './model';

type Translate = (key: MessageKey, values?: Record<string, string | number>) => string;

/** Formateurs gardés par langue (un par appel coûterait cher sur 30 groupes). */
const formats = new Map<string, Intl.NumberFormat>();

export function formatNumber(value: number, locale: string): string {
  let format = formats.get(locale);
  if (!format)
    formats.set(locale, (format = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })));
  return format.format(value);
}

const months = new Map<string, Intl.DateTimeFormat>();

function monthLabel(key: string, locale: string): string {
  let format = months.get(locale);
  if (!format)
    months.set(
      locale,
      (format = new Intl.DateTimeFormat(locale, { month: 'short', year: 'numeric' })),
    );
  const [year, month] = key.split('-').map(Number);
  return Number.isFinite(year) && Number.isFinite(month)
    ? format.format(new Date(year, month - 1, 1))
    : key;
}

/** Libellé affiché d'un groupe, selon le type de la propriété de regroupement. */
export function groupLabel(
  group: SummaryGroup,
  grouped: SummaryColumn | undefined,
  bucket: Bucket | null | undefined,
  t: Translate,
  locale: string,
): string {
  if (group.other) return t('dashboard.groups.other');
  if (!group.key) return t('dashboard.groups.empty');
  switch (grouped?.kind) {
    case 'checkbox':
      return t(group.key === 'true' ? 'dashboard.groups.yes' : 'dashboard.groups.no');
    case 'date':
      switch (bucket ?? 'day') {
        case 'year':
          return group.key;
        case 'month':
          return monthLabel(group.key, locale);
        case 'week':
          return t('dashboard.weekOf', { date: formatDate(group.key, false) });
        default:
          return formatDate(group.key, false);
      }
    default:
      return group.label || group.key;
  }
}

/** Nom de ce que mesure un widget : « Nombre de lignes », « Somme de « Budget » »… */
export const measureName = (op: AggregateOp, result: WidgetResult, t: Translate): string =>
  op === 'count'
    ? t('dashboard.aggregates.count')
    : t(`dashboard.captions.${op}`, { property: result.aggregated?.name ?? '' });

/** Message d'un widget que le cœur n'a pas pu calculer (`WidgetResult.error`). */
export function errorKey(code: string): MessageKey {
  return Object.hasOwn(ERRORS, code) ? ERRORS[code] : 'dashboard.errors.failed';
}
const ERRORS: Record<string, MessageKey> = {
  pageNotFound: 'dashboard.errors.pageNotFound',
  notDatabase: 'dashboard.errors.notDatabase',
  viewNotFound: 'dashboard.errors.viewNotFound',
  propertyNotFound: 'dashboard.errors.propertyNotFound',
  unsupportedQuery: 'dashboard.errors.unsupportedQuery',
  unknownSource: 'dashboard.errors.unknownSource',
};

/** Données du graphique : un libellé et une valeur par groupe (une seule série). */
export function chartData(
  result: WidgetResult,
  name: string,
  bucket: Bucket | null | undefined,
  t: Translate,
  locale: string,
) {
  const groups = result.groups ?? [];
  return {
    labels: groups.map((g) => groupLabel(g, result.grouped, bucket, t, locale)),
    series: [{ name, values: groups.map((g) => g.value ?? null) }],
  };
}

/** Texte d'une cellule d'une liste : dates et nombres dans la langue de l'interface. */
export function cellDisplay(column: SummaryColumn, text: string, locale: string): string {
  if (!text) return '';
  if (column.kind === 'date') return formatDate(text);
  if (column.kind === 'number') {
    const n = Number(text);
    return Number.isFinite(n) ? formatNumber(n, locale) : text;
  }
  return text;
}

export interface TimelineItem {
  row: SummaryRow;
  /** Jour ISO (`AAAA-MM-JJ`). */
  day: string;
  past: boolean;
}

/**
 * Points de la frise : lignes datées (les autres sont ignorées), dans l'ordre reçu (le cœur les
 * a triées par date), et la place du repère « aujourd'hui » (avant le premier point à venir).
 */
export function timelineItems(
  rows: SummaryRow[],
  propertyId: string,
  today: string,
): { items: TimelineItem[]; todayAt: number } {
  const items = rows
    .map((row) => ({ row, day: (row.cells[propertyId] ?? '').slice(0, 10) }))
    .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.day))
    .map((item) => ({ ...item, past: item.day < today }));
  const next = items.findIndex((item) => !item.past);
  return { items, todayAt: next < 0 ? items.length : next };
}
