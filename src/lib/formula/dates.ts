/**
 * Dates du tableur, comme Excel : un numéro de série, le nombre de jours depuis le 30/12/1899
 * (le 1er janvier 1900 vaut 2 ; 46 353 = 27 novembre 2026). Une date écrite en texte
 * (`2026-11-27`, `27/11/2026`) se convertit dès qu'un calcul en a besoin : `AUJOURDHUI()+7`,
 * `ANNEE("2026-11-27")`. Le format « Date » des cellules affiche un numéro de série en date.
 */

/** Écart entre le numéro de série d'Excel et les jours depuis 1970. */
const EPOCH_1970 = 25_569;
const DAY = 86_400_000;

/** Numéro de série d'une date du calendrier (mois de 1 à 12 ; débordements reportés, comme DATE). */
export function serialOf(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) / DAY + EPOCH_1970;
}

/** Date du calendrier d'un numéro de série (partie entière). */
export function partsOf(serial: number): { year: number; month: number; day: number } {
  const d = new Date((Math.floor(serial) - EPOCH_1970) * DAY);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** Jour de la semaine, 0 = dimanche. */
export const weekdayOf = (serial: number): number =>
  new Date((Math.floor(serial) - EPOCH_1970) * DAY).getUTCDay();

const ISO = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?$/;
const FRENCH = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

/**
 * Numéro de série d'une date écrite (`2026-11-27`, `2026-11-27T14:30`, `27/11/2026`) ; `null`
 * si le texte n'est pas une date valide (31/02 refusé).
 */
export function parseDate(text: string): number | null {
  const s = text.trim();
  const iso = ISO.exec(s);
  const fr = iso ? null : FRENCH.exec(s);
  if (!iso && !fr) return null;
  const [year, month, day] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(fr![3]), Number(fr![2]), Number(fr![1])];
  if (month < 1 || month > 12 || day < 1) return null;
  const serial = serialOf(year, month, day);
  const back = partsOf(serial);
  if (back.month !== month || back.day !== day) return null;
  const time = iso?.[4] ? (Number(iso[4]) * 60 + Number(iso[5])) / 1440 : 0;
  return serial + time;
}

/** Date affichée d'un numéro de série, dans la langue de l'interface (`locale`). */
export function formatDate(serial: number, locale?: string): string {
  if (!Number.isFinite(serial)) return String(serial);
  const { year, month, day } = partsOf(serial);
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)));
}
