import { currentLocale, t } from '@/i18n';
import { isoDate } from './time';

/** Date (et heure) comprise dans une saisie libre : « demain 9h », « lundi », « 25 déc. »… */
export interface NaturalDate {
  /** `YYYY-MM-DD`. */
  date: string;
  /** `HH:mm`, ou `null` pour une journée entière. */
  time: string | null;
}

const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
const MONTHS = [
  'janvier',
  'fevrier',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'aout',
  'septembre',
  'octobre',
  'novembre',
  'decembre',
];

const clean = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const pad = (n: number) => String(n).padStart(2, '0');

/** Mois désigné par son nom complet ou abrégé (« déc », « sept. »). */
function monthIndex(word: string): number {
  const w = word.replace(/\.$/, '');
  if (w.length < 3) return -1;
  return MONTHS.findIndex((m) => m.startsWith(w));
}

/** Extrait l'heure (« 9h », « 9h30 », « 14:30 », « à 9 h », « midi ») et renvoie le reste. */
function extractTime(text: string): { time: string | null; rest: string } {
  const named = text.match(/(?:^|\s)(?:a\s)?(midi|minuit)(?:\s|$)/);
  if (named)
    return {
      time: named[1] === 'midi' ? '12:00' : '00:00',
      rest: text.replace(named[0], ' ').trim(),
    };
  const m = text.match(/(?:^|\s)(?:a\s)?(\d{1,2})\s?(?:h|:)\s?(\d{2})?(?:\s|$)/);
  if (!m) return { time: null, rest: text };
  const hours = Number(m[1]);
  const minutes = Number(m[2] ?? 0);
  if (hours > 23 || minutes > 59) return { time: null, rest: text };
  return { time: `${pad(hours)}:${pad(minutes)}`, rest: text.replace(m[0], ' ').trim() };
}

/** Jour désigné par la saisie (sans l'heure), ou `null`. */
function parseDay(text: string, now: Date): Date | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (!text || text === "aujourd'hui" || text === 'aujourdhui' || text === 'auj')
    return text ? today : null;
  if (text === 'demain') return addDays(today, 1);
  if (text === 'apres-demain' || text === 'apres demain') return addDays(today, 2);
  if (text === 'hier') return addDays(today, -1);

  const relative = text.match(/^dans (\d+|un|une) (jour|jours|semaine|semaines|mois)$/);
  if (relative) {
    const n = /^\d+$/.test(relative[1]) ? Number(relative[1]) : 1;
    if (relative[2].startsWith('jour')) return addDays(today, n);
    if (relative[2].startsWith('semaine')) return addDays(today, 7 * n);
    return new Date(today.getFullYear(), today.getMonth() + n, today.getDate());
  }

  const weekday = text.match(
    /^(?:(?:ce|le) )?(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)( prochain)?$/,
  );
  if (weekday) {
    const target = WEEKDAYS.indexOf(weekday[1]);
    let delta = (target - today.getDay() + 7) % 7;
    if (delta === 0 || weekday[2]) delta = delta === 0 ? 7 : delta;
    return addDays(today, delta);
  }

  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return validDate(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));

  // 25/12, 25/12/2026, 25.12.26
  const numeric = text.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (numeric) return withYear(Number(numeric[1]), Number(numeric[2]) - 1, numeric[3], today);

  // 25 décembre, 1er mars 2027, le 3 févr.
  const named = text.match(/^(?:le )?(\d{1,2})(?:er)? ([a-z.]+)(?: (\d{4}))?$/);
  if (named) {
    const month = monthIndex(named[2]);
    if (month >= 0) return withYear(Number(named[1]), month, named[3], today);
  }
  return null;
}

function validDate(year: number, month: number, day: number): Date | null {
  const d = new Date(year, month, day);
  return d.getMonth() === month && d.getDate() === day ? d : null;
}

/** Sans année : la prochaine occurrence (le 5 janvier, saisi en décembre, est l'an prochain). */
function withYear(day: number, month: number, year: string | undefined, today: Date): Date | null {
  if (year) return validDate(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const thisYear = validDate(today.getFullYear(), month, day);
  if (thisYear && thisYear >= today) return thisYear;
  return validDate(today.getFullYear() + 1, month, day);
}

/** Interprète une saisie libre ; `null` si elle ne désigne pas une date. */
export function parseNaturalDate(input: string, now = new Date()): NaturalDate | null {
  const text = clean(input);
  if (!text) return null;
  const { time, rest } = extractTime(text);
  // Une heure seule désigne aujourd'hui (ou demain si elle est passée).
  if (!rest && time) {
    const [h, m] = time.split(':').map(Number);
    const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    return { date: isoDate(at < now ? addDays(at, 1) : at), time };
  }
  const day = parseDay(rest, now);
  return day ? { date: isoDate(day), time } : null;
}

// Formats créés à chaque appel : ils suivent la langue de l'interface (`currentLocale()`).
const dayFormat = (withYear: boolean) =>
  new Intl.DateTimeFormat(currentLocale(), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(withYear && { year: 'numeric' as const }),
  });

/** « Aujourd'hui », « Demain », « Hier », sinon « mar. 21 oct. » (année si différente). */
export function formatDay(date: string, now = new Date()): string {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const delta = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (delta === 0) return t('common.days.today');
  if (delta === 1) return t('common.days.tomorrow');
  if (delta === -1) return t('common.days.yesterday');
  return dayFormat(y !== now.getFullYear()).format(day);
}

/** Libellé complet : « Demain à 9:00 ». */
export function formatNaturalDate({ date, time }: NaturalDate, now = new Date()): string {
  return time ? t('common.days.at', { day: formatDay(date, now), time }) : formatDay(date, now);
}

/** Date absolue pour les exports : « jeudi 22 octobre 2026 à 09:00 ». */
export function formatAbsoluteDate({ date, time }: NaturalDate): string {
  const [y, m, d] = date.split('-').map(Number);
  const day = new Intl.DateTimeFormat(currentLocale(), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(y, m - 1, d));
  return time ? t('common.days.at', { day, time }) : day;
}
