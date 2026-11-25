import type { WeekActivity } from '@bestiaire/connectors';

/** Périodes proposées, en semaines (un mois, un trimestre, un semestre, un an). */
export const STATS_PERIODS = [4, 12, 26, 52] as const;
export type StatsPeriod = (typeof STATS_PERIODS)[number];

/** Délais des nouveaux essais quand GitHub calcule encore (réponse 202), en millisecondes. */
export const RETRY_DELAYS = [2000, 4000, 8000, 16000, 30000];

/** Maximum « rond » de l'axe (1, 2, 5 × 10ⁿ), au moins `value` ; 1 pour une série vide. */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * power >= value) ?? 10;
  return step * power;
}

export interface Bar {
  x: number;
  width: number;
  /** Haut de la barre (y croît vers le bas). */
  y: number;
  height: number;
}

/**
 * Barres verticales posées sur `baseline`, `height` pour la valeur `max`, réparties sur
 * `width` avec un écart de 2 px entre deux barres (repères minces, lisibles).
 */
export function bars(
  values: readonly number[],
  width: number,
  height: number,
  max: number,
  baseline = height,
  upward = true,
): Bar[] {
  const n = values.length;
  if (!n) return [];
  const slot = width / n;
  const gap = Math.min(2, slot / 4);
  return values.map((v, i) => {
    const h = max > 0 ? (Math.max(0, v) / max) * height : 0;
    return {
      x: i * slot + gap / 2,
      width: slot - gap,
      y: upward ? baseline - h : baseline,
      height: h,
    };
  });
}

/** Totaux d'une série de semaines. */
export function totals(weeks: readonly WeekActivity[]) {
  return weeks.reduce(
    (t, w) => ({
      commits: t.commits + w.commits,
      additions: t.additions + w.additions,
      deletions: t.deletions + w.deletions,
    }),
    { commits: 0, additions: 0, deletions: 0 },
  );
}

/** Semaine la plus active (la plus récente à égalité) ; `null` sans commit. */
export function busiestWeek(weeks: readonly WeekActivity[]): WeekActivity | null {
  let best: WeekActivity | null = null;
  for (const w of weeks) if (w.commits > 0 && (!best || w.commits >= best.commits)) best = w;
  return best;
}

/** Dépôt « owner/nom » valide (lettres, chiffres, `.`, `_`, `-`). */
export const isRepoName = (repo: string) => /^[\w.-]+\/[\w.-]+$/.test(repo.trim());

const KEY = 'notylus.github.stats';

interface Memory {
  repo?: string;
  weeks?: number;
}

function read(): Record<string, Memory> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Memory>;
  } catch {
    return {};
  }
}

/** Dépôt et période choisis pour un compte (mémorisés d'une séance à l'autre). */
export function rememberedStats(account: string): Memory {
  return read()[account] ?? {};
}

export function rememberStats(account: string, memory: Memory) {
  try {
    const all = read();
    all[account] = { ...all[account], ...memory };
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // Stockage indisponible : le choix vaut pour la séance.
  }
}
