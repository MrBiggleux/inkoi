import type { PageMeta, PageSummary } from '@/lib/types';

/**
 * Journal intime (#110, maquette `a-light-journal`) : une entrée par jour. Chaque entrée est une
 * page ordinaire (un document) ; sa date, son humeur et sa météo vivent dans
 * `page_meta.appearance.journal`, synchronisé avec elle. Logique pure, testée (`model.test.ts`).
 */

/** Humeur, de 1 (mauvaise journée) à 5 (excellente). */
export const MOODS = [1, 2, 3, 4, 5] as const;
export type Mood = (typeof MOODS)[number];

export interface JournalInfo {
  /** Jour de l'entrée, `AAAA-MM-JJ` (heure locale). */
  date: string;
  mood?: Mood;
  /** Météo saisie à la main (« 12 °C, nuageux »). */
  weather?: string;
}

/** Longueur gardée pour la météo : une ligne, pas un récit. */
export const WEATHER_MAX = 80;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Date au format `AAAA-MM-JJ`, à l'heure locale (pas en UTC). */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Jour `AAAA-MM-JJ` en date locale, à midi (aucun décalage d'heure d'été ne change le jour). */
export function dayDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

/** Informations de journal d'une page, ou `null` si elle n'en est pas une entrée. */
export function readJournal(appearance: unknown): JournalInfo | null {
  const raw = (appearance as { journal?: Record<string, unknown> } | null | undefined)?.journal;
  if (!raw || typeof raw.date !== 'string' || !DATE.test(raw.date)) return null;
  const info: JournalInfo = { date: raw.date };
  if (MOODS.includes(raw.mood as Mood)) info.mood = raw.mood as Mood;
  if (typeof raw.weather === 'string' && raw.weather.trim())
    info.weather = raw.weather.trim().slice(0, WEATHER_MAX);
  return info;
}

/**
 * Apparence avec ses informations de journal changées. `null` retire un champ ; la date reste
 * celle de l'entrée si le changement n'en donne pas.
 */
export function withJournal(
  appearance: unknown,
  patch: { date?: string; mood?: Mood | null; weather?: string | null },
): unknown {
  const base = (appearance as Record<string, unknown> | null) ?? {};
  const current = readJournal(appearance);
  const date = patch.date ?? current?.date;
  if (!date) return base;
  const next: JournalInfo = { ...current, date };
  if (patch.mood === null) delete next.mood;
  else if (patch.mood !== undefined) next.mood = patch.mood;
  if (patch.weather !== undefined) {
    const weather = patch.weather?.trim().slice(0, WEATHER_MAX);
    if (weather) next.weather = weather;
    else delete next.weather;
  }
  return { ...base, journal: next };
}

/** Date d'une entrée du journal fermée (#111 : titre scellé), sinon `null`. */
export function lockedEntryDate(appearance: unknown): string | null {
  const raw = (appearance as { journal?: { locked?: unknown } } | null | undefined)?.journal;
  return raw?.locked === true ? (readJournal(appearance)?.date ?? null) : null;
}

/** Entrées du journal par jour (la plus récemment modifiée si deux pages portent la même date). */
export function journalEntries(
  pages: readonly PageSummary[],
  metas: ReadonlyMap<string, PageMeta>,
): Map<string, PageSummary> {
  const entries = new Map<string, PageSummary>();
  for (const page of pages) {
    const info = readJournal(metas.get(page.id)?.appearance);
    if (!info) continue;
    const other = entries.get(info.date);
    if (!other || page.updatedAt > other.updatedAt) entries.set(info.date, page);
  }
  return entries;
}

/**
 * « Ce jour-là » : les entrées des années passées au même jour, la plus proche en premier. Le
 * 28 février d'une année non bissextile montre aussi les 29 février.
 */
export function onThisDay(entries: ReadonlyMap<string, PageSummary>, date: string) {
  const year = Number(date.slice(0, 4));
  const monthDay = date.slice(5);
  const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = monthDay === '02-28' && !leap(year) ? ['02-28', '02-29'] : [monthDay];
  const found: { date: string; years: number; page: PageSummary }[] = [];
  for (const [key, page] of entries) {
    const y = Number(key.slice(0, 4));
    if (y < year && days.includes(key.slice(5))) found.push({ date: key, years: year - y, page });
  }
  return found.sort((a, b) => a.years - b.years);
}

/** Semaines du mois (lundi en premier), complétées par les jours des mois voisins. */
export function monthGrid(year: number, month: number): { key: string; inMonth: boolean }[][] {
  const first = new Date(year, month, 1, 12);
  // Lundi = 0 … dimanche = 6.
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(year, month, 1 - offset, 12);
  const weeks: { key: string; inMonth: boolean }[][] = [];
  const day = new Date(start);
  do {
    const week = [];
    for (let i = 0; i < 7; i++) {
      week.push({ key: dayKey(day), inMonth: day.getMonth() === month });
      day.setDate(day.getDate() + 1);
    }
    weeks.push(week);
  } while (day.getMonth() === month);
  return weeks;
}

/** Jour décalé de `days` (flèches du calendrier), en restant à l'heure locale. */
export function addDays(key: string, days: number): string {
  const date = dayDate(key);
  date.setDate(date.getDate() + days);
  return dayKey(date);
}

/** Premier mois affiché après `month` (± 1), en passant d'une année à l'autre. */
export function shiftMonth(year: number, month: number, step: number) {
  const date = new Date(year, month + step, 1, 12);
  return { year: date.getFullYear(), month: date.getMonth() };
}
