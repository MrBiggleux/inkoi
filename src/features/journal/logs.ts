import type { PageMeta, PageSummary } from '@/lib/types';
import { addDays, dayDate, dayKey } from './model';

/**
 * Logs du bullet journal (#114) : l'index, le registre futur d'une année, le registre d'un mois et
 * celui d'un jour. Chacun est une page ordinaire (un document) marquée dans
 * `page_meta.appearance.bujo` (`{ kind, period }`), synchronisée avec elle, comme la date d'une
 * entrée du journal (#110). Les liens entre logs se déduisent de ces marques : ils restent justes
 * quand on renomme ou déplace une page, et l'index se tient à jour tout seul. Logique pure, testée
 * (`logs.test.ts`).
 */

export const LOG_KINDS = ['index', 'future', 'monthly', 'daily'] as const;
export type LogKind = (typeof LOG_KINDS)[number];

export interface LogInfo {
  kind: LogKind;
  /** `''` (index), `AAAA` (registre futur), `AAAA-MM` (mois), `AAAA-MM-JJ` (jour). */
  period: string;
}

/** Clé de la marque dans `page_meta.appearance`. */
export const LOG_KEY = 'bujo';

const PERIOD: Record<LogKind, RegExp> = {
  index: /^$/,
  future: /^\d{4}$/,
  monthly: /^\d{4}-(0[1-9]|1[0-2])$/,
  daily: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
};

export const INDEX_LOG: LogInfo = { kind: 'index', period: '' };

/** Marque de log d'une page, ou `null` si elle n'en est pas un. */
export function readLog(appearance: unknown): LogInfo | null {
  const raw = (appearance as Record<string, unknown> | null | undefined)?.[LOG_KEY] as
    { kind?: unknown; period?: unknown } | undefined;
  if (!raw || !LOG_KINDS.includes(raw.kind as LogKind)) return null;
  const kind = raw.kind as LogKind;
  const period = typeof raw.period === 'string' ? raw.period : '';
  return PERIOD[kind].test(period) ? { kind, period } : null;
}

/** Apparence avec la marque de log posée (le reste de l'apparence est gardé). */
export function withLog(appearance: unknown, info: LogInfo): Record<string, unknown> {
  const base = (appearance as Record<string, unknown> | null) ?? {};
  return { ...base, [LOG_KEY]: { kind: info.kind, period: info.period } };
}

export const logKey = (info: LogInfo) => `${info.kind}:${info.period}`;

/** Log d'une sorte qui contient le jour `AAAA-MM-JJ`. */
export function logOf(kind: LogKind, day: string): LogInfo {
  switch (kind) {
    case 'index':
      return INDEX_LOG;
    case 'future':
      return { kind, period: day.slice(0, 4) };
    case 'monthly':
      return { kind, period: day.slice(0, 7) };
    default:
      return { kind, period: day.slice(0, 10) };
  }
}

/** Log parent dans l'arborescence : jour → mois, mois et registre futur → index. */
export function parentLog(info: LogInfo): LogInfo | null {
  if (info.kind === 'daily') return { kind: 'monthly', period: info.period.slice(0, 7) };
  return info.kind === 'index' ? null : INDEX_LOG;
}

/** Log de même sorte décalé de `step` jours, mois ou années ; l'index n'a pas de voisin. */
export function shiftLog(info: LogInfo, step: number): LogInfo | null {
  switch (info.kind) {
    case 'index':
      return null;
    case 'future':
      return { kind: 'future', period: String(Number(info.period) + step) };
    case 'monthly': {
      const [y, m] = info.period.split('-').map(Number);
      return { kind: 'monthly', period: dayKey(new Date(y, m - 1 + step, 1, 12)).slice(0, 7) };
    }
    default:
      return { kind: 'daily', period: addDays(info.period, step) };
  }
}

/**
 * Logs par clé (`logKey`) ; si deux pages portent la même marque (deux appareils hors ligne), la
 * plus récemment modifiée l'emporte, comme pour les entrées du journal.
 */
export function bujoLogs(
  pages: readonly PageSummary[],
  metas: ReadonlyMap<string, PageMeta>,
): Map<string, { info: LogInfo; page: PageSummary }> {
  const logs = new Map<string, { info: LogInfo; page: PageSummary }>();
  for (const page of pages) {
    const info = readLog(metas.get(page.id)?.appearance);
    if (!info) continue;
    const key = logKey(info);
    const other = logs.get(key);
    if (!other || page.updatedAt > other.page.updatedAt) logs.set(key, { info, page });
  }
  return logs;
}

/**
 * Log existant le plus proche avant (`step` = -1) ou après (+1) dans la même sorte : la flèche
 * saute les jours sans log au lieu d'en créer un vide.
 */
export function nearestLog(
  logs: ReadonlyMap<string, { info: LogInfo; page: PageSummary }>,
  info: LogInfo,
  step: -1 | 1,
): { info: LogInfo; page: PageSummary } | null {
  let best: { info: LogInfo; page: PageSummary } | null = null;
  for (const log of logs.values()) {
    if (log.info.kind !== info.kind || log.info.period === info.period) continue;
    const after = log.info.period > info.period;
    if (after !== step > 0) continue;
    if (
      !best ||
      (step > 0 ? log.info.period < best.info.period : log.info.period > best.info.period)
    )
      best = log;
  }
  return best;
}

export interface IndexMonth {
  period: string;
  page: PageSummary | null;
  days: { period: string; page: PageSummary }[];
}

export interface IndexYear {
  year: string;
  future: PageSummary | null;
  months: IndexMonth[];
}

/**
 * Index tenu à jour (#114) : les années, de la plus récente à la plus ancienne ; dans chacune, le
 * registre futur puis les mois et leurs jours dans l'ordre du calendrier. Un mois sans registre
 * mais avec des jours apparaît quand même (un jour créé avant son mois sur un autre appareil).
 */
export function indexOutline(
  logs: ReadonlyMap<string, { info: LogInfo; page: PageSummary }>,
): IndexYear[] {
  const years = new Map<string, IndexYear>();
  const yearOf = (year: string) => {
    let entry = years.get(year);
    if (!entry) years.set(year, (entry = { year, future: null, months: [] }));
    return entry;
  };
  const months = new Map<string, IndexMonth>();
  const monthOf = (period: string) => {
    let entry = months.get(period);
    if (!entry) {
      months.set(period, (entry = { period, page: null, days: [] }));
      yearOf(period.slice(0, 4)).months.push(entry);
    }
    return entry;
  };
  for (const { info, page } of logs.values()) {
    if (info.kind === 'future') yearOf(info.period).future = page;
    else if (info.kind === 'monthly') monthOf(info.period).page = page;
    else if (info.kind === 'daily')
      monthOf(info.period.slice(0, 7)).days.push({ period: info.period, page });
  }
  const sorted = [...years.values()].sort((a, b) => b.year.localeCompare(a.year));
  for (const year of sorted) {
    year.months.sort((a, b) => a.period.localeCompare(b.period));
    for (const month of year.months) month.days.sort((a, b) => a.period.localeCompare(b.period));
  }
  return sorted;
}

/** Date locale du premier jour d'un mois `AAAA-MM` (à midi). */
export const monthDate = (period: string) => dayDate(`${period}-01`);

const capitalize = (value: string) => value.charAt(0).toLocaleUpperCase() + value.slice(1);

/** Nom d'un mois avec son année : « Novembre 2026 ». */
export const monthTitle = (period: string, locale: string) =>
  capitalize(monthDate(period).toLocaleDateString(locale, { month: 'long', year: 'numeric' }));

// --- Contenu généré --------------------------------------------------------------------

type Node = Record<string, unknown>;

const paragraph = (text = ''): Node =>
  text ? { type: 'paragraph', content: [{ type: 'text', text }] } : { type: 'paragraph' };

const entry = (kind: 'task' | 'event' | 'note', text = ''): Node => ({
  type: 'bulletEntry',
  attrs: { kind, state: 'open', mark: 'none' },
  content: [paragraph(text)],
});

const log = (...entries: Node[]): Node => ({ type: 'bulletLog', content: entries });

const heading = (level: number, text: string): Node => ({
  type: 'heading',
  attrs: { level },
  content: [{ type: 'text', text }],
});

export interface LogLabels {
  /** Titre de la page d'index. */
  index: string;
  /** Titre d'un registre futur, l'année déjà insérée. */
  future: (year: string) => string;
  calendar: string;
  tasks: string;
}

/**
 * Titre et contenu d'un nouveau log, à la façon du bullet journal : le registre futur a une
 * section par mois, le mois un calendrier (un jour par ligne, à compléter d'événements) et ses
 * tâches, le jour une liste à puces prête à la saisie rapide. L'index n'a qu'une ligne vide : sa
 * table se dessine d'après les marques (voir `BujoIndex`).
 */
export function logPage(
  info: LogInfo,
  labels: LogLabels,
  locale: string,
): { title: string; content: Node } {
  switch (info.kind) {
    case 'index':
      return { title: labels.index, content: { type: 'doc', content: [paragraph()] } };
    case 'future': {
      const year = Number(info.period);
      const months = Array.from({ length: 12 }, (_, m) => [
        heading(
          2,
          capitalize(new Date(year, m, 1, 12).toLocaleDateString(locale, { month: 'long' })),
        ),
        log(entry('event')),
      ]).flat();
      return { title: labels.future(info.period), content: { type: 'doc', content: months } };
    }
    case 'monthly': {
      const first = monthDate(info.period);
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
      const days = Array.from({ length: last }, (_, d) => {
        const day = new Date(first.getFullYear(), first.getMonth(), d + 1, 12);
        return entry('event', `${d + 1} ${day.toLocaleDateString(locale, { weekday: 'short' })}`);
      });
      return {
        title: monthTitle(info.period, locale),
        content: {
          type: 'doc',
          content: [
            heading(2, labels.calendar),
            log(...days),
            heading(2, labels.tasks),
            log(entry('task')),
          ],
        },
      };
    }
    default:
      return {
        title: capitalize(
          dayDate(info.period).toLocaleDateString(locale, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }),
        ),
        content: { type: 'doc', content: [log(entry('task'))] },
      };
  }
}
