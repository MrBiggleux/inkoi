const relative = new Intl.RelativeTimeFormat("fr", { numeric: "auto" });

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
];

/** « il y a 5 minutes », « hier », « dans 2 jours »… */
export function relativeTime(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000;
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return relative.format(Math.round(seconds / size), unit);
  }
  return "à l'instant";
}

/** Date locale au format ISO `YYYY-MM-DD` (sans décalage UTC). */
export function isoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Date et heure locales au format `YYYY-MM-DDTHH:mm`. */
export function isoDateTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${isoDate(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** Interprète une date ISO locale (`YYYY-MM-DD` = minuit). */
export function parseLocalDate(value: string): Date {
  return new Date(value.length === 10 ? `${value}T00:00` : value);
}
