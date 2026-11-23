import type { WritingStats } from '@/lib/types';

/**
 * Mots écrits par jour (L1.8) : même règle que le cœur (`writing.rs`), pour le moteur de
 * démonstration. Pour chaque page et chaque jour local, les mots avant la première écriture du
 * jour (`start`) et après la dernière (`words`) ; les mots écrits sont la différence, jamais
 * négative.
 */
export interface WritingRecord {
  pageId: string;
  day: string;
  start: number;
  words: number;
}

/** Jour local `AAAA-MM-JJ`. */
export function localDay(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return localDay(new Date(y, m - 1, d + delta));
}

/** Enregistre une écriture : `before` (mots avant) ne sert qu'à la première du jour. */
export function recordWriting(
  records: Map<string, WritingRecord>,
  pageId: string,
  day: string,
  before: number,
  words: number,
) {
  const key = `${pageId}|${day}`;
  const known = records.get(key);
  records.set(key, { pageId, day, start: known?.start ?? before, words });
}

/** Avancement sur les `days` derniers jours jusqu'à `today`, pour les pages de `scope` (toutes si `null`). */
export function writingStats(
  records: Iterable<WritingRecord>,
  scope: ReadonlySet<string> | null,
  today: string,
  days: number,
): WritingStats {
  const span = Math.min(366, Math.max(1, days));
  const perDay = new Map<string, number>();
  for (const r of records) {
    if (scope && !scope.has(r.pageId)) continue;
    perDay.set(r.day, (perDay.get(r.day) ?? 0) + Math.max(0, r.words - r.start));
  }
  const list = Array.from({ length: span }, (_, i) => {
    const day = shiftDay(today, i - span + 1);
    return { day, words: perDay.get(day) ?? 0 };
  });
  // Série : jours consécutifs écrits, jusqu'à aujourd'hui, ou hier si rien encore aujourd'hui.
  let streak = 0;
  let day = (perDay.get(today) ?? 0) > 0 ? today : shiftDay(today, -1);
  while ((perDay.get(day) ?? 0) > 0) {
    streak += 1;
    day = shiftDay(day, -1);
  }
  return {
    today: list[list.length - 1].words,
    days: list,
    streak,
    best: Math.max(0, ...list.map((d) => d.words)),
  };
}

/** Temps de lecture en minutes (238 mots par minute, moyenne des lecteurs adultes). */
export const readingMinutes = (words: number) => (words ? Math.max(1, Math.round(words / 238)) : 0);
