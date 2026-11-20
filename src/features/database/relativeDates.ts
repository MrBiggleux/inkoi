/**
 * Dates relatives des filtres (import Notion) : même calcul que `resolve_date` et `period` du cœur
 * (`inkoi-core/src/database.rs`), vérifié par la suite de cas partagée. Jours en `AAAA-MM-JJ`,
 * calculés en UTC pour ne pas dépendre du fuseau.
 */

export const RELATIVE_DATES = [
  'today',
  'tomorrow',
  'yesterday',
  'oneWeekAgo',
  'oneWeekFromNow',
  'oneMonthAgo',
  'oneMonthFromNow',
] as const;
export type RelativeDate = (typeof RELATIVE_DATES)[number];

export const PERIODS = [
  'thisWeek',
  'pastWeek',
  'pastMonth',
  'pastYear',
  'nextWeek',
  'nextMonth',
  'nextYear',
] as const;
export type Period = (typeof PERIODS)[number];

const iso = (d: Date) => d.toISOString().slice(0, 10);
const parse = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`);

/** Jour local de l'appareil (`AAAA-MM-JJ`). */
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(day: string, days: number): string {
  const d = parse(day);
  d.setUTCDate(d.getUTCDate() + days);
  return iso(d);
}

/** Mois ajoutés, jour ramené au dernier du mois au besoin (31 janvier + 1 mois = 28 février). */
export function addMonths(day: string, months: number): string {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(year, month, Math.min(d, last))));
}

export const isRelativeDate = (value: string): value is RelativeDate =>
  (RELATIVE_DATES as readonly string[]).includes(value);

/** Valeur d'un filtre de date → jour ISO (une date est rendue telle quelle). */
export function resolveDate(value: string, today: string): string {
  switch (value) {
    case 'today':
      return today;
    case 'tomorrow':
      return addDays(today, 1);
    case 'yesterday':
      return addDays(today, -1);
    case 'oneWeekAgo':
      return addDays(today, -7);
    case 'oneWeekFromNow':
      return addDays(today, 7);
    case 'oneMonthAgo':
      return addMonths(today, -1);
    case 'oneMonthFromNow':
      return addMonths(today, 1);
    default:
      return value;
  }
}

/** Période d'un filtre `within`, bornes comprises (semaine du lundi au dimanche). */
export function period(value: string, today: string): [string, string] | null {
  switch (value) {
    case 'pastWeek':
      return [addDays(today, -7), today];
    case 'pastMonth':
      return [addMonths(today, -1), today];
    case 'pastYear':
      return [addMonths(today, -12), today];
    case 'nextWeek':
      return [today, addDays(today, 7)];
    case 'nextMonth':
      return [today, addMonths(today, 1)];
    case 'nextYear':
      return [today, addMonths(today, 12)];
    case 'thisWeek': {
      const monday = addDays(today, -((parse(today).getUTCDay() + 6) % 7));
      return [monday, addDays(monday, 6)];
    }
    default:
      return null;
  }
}
