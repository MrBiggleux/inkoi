import { bucketOf, type AgendaItem } from '@/features/database/agenda';
import type { JiraIssue } from '@/lib/jira';
import type { PageMeta, PageSummary } from '@/lib/types';

/**
 * Accueil personnel (#88, maquette `a-light-accueil`) : quels widgets, dans quel ordre, et les
 * petits calculs qu'ils partagent. Logique pure, testée (`model.test.ts`) ; la vue est
 * `Home.tsx`.
 */

/**
 * Widgets proposés. Les habitudes et « il y a un an » viendront avec leurs sources (suivi
 * d'habitudes, journal de la phase 4).
 */
export const WIDGET_TYPES = ['today', 'quote', 'tasks', 'recents', 'pinned', 'jira'] as const;
export type WidgetType = (typeof WIDGET_TYPES)[number];

/** Widget haut (deux rangées de la grille), comme la page du jour de la maquette. */
export const TALL_WIDGETS: readonly WidgetType[] = ['today'];

export interface HomeSettings {
  /** Accueil affiché au démarrage (sinon : la dernière page ouverte). */
  startup: boolean;
  /** Widgets affichés, dans l'ordre. */
  widgets: WidgetType[];
}

export const DEFAULT_HOME: HomeSettings = {
  startup: true,
  widgets: ['today', 'quote', 'tasks', 'recents', 'pinned'],
};

/** Réglage lu tel quel : types inconnus et doublons retirés, défaut pour le reste. */
export function readHomeSettings(value: unknown): HomeSettings {
  const raw = (value ?? {}) as Partial<Record<keyof HomeSettings, unknown>>;
  const widgets = Array.isArray(raw.widgets)
    ? raw.widgets.filter(
        (w, i, all): w is WidgetType =>
          WIDGET_TYPES.includes(w as WidgetType) && all.indexOf(w) === i,
      )
    : DEFAULT_HOME.widgets;
  return {
    startup: typeof raw.startup === 'boolean' ? raw.startup : DEFAULT_HOME.startup,
    widgets,
  };
}

/** Widgets que l'on peut encore ajouter, dans l'ordre du catalogue. */
export const missingWidgets = (widgets: readonly WidgetType[]) =>
  WIDGET_TYPES.filter((w) => !widgets.includes(w));

/** Déplace un widget d'une place (`-1` : avant, `1` : après) ; sans effet aux extrémités. */
export function moveWidget(widgets: readonly WidgetType[], type: WidgetType, step: -1 | 1) {
  const from = widgets.indexOf(type);
  const to = from + step;
  if (from < 0 || to < 0 || to >= widgets.length) return [...widgets];
  const next = [...widgets];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** Moment de la journée pour la salutation. */
export function greetingOf(hour: number): 'night' | 'morning' | 'afternoon' | 'evening' {
  if (hour < 5) return 'night';
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}

/** Date du jour au format `AAAA-MM-JJ`, à l'heure locale (pas en UTC). */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Numéro du jour dans l'année (1 à 366), pour tirer la citation du jour. */
export function dayOfYear(date: Date): number {
  const start = new Date(date.getFullYear(), 0, 0);
  const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  return Math.floor((noon.getTime() - start.getTime()) / 86_400_000);
}

/** Citation du jour : la même toute la journée, une autre le lendemain. */
export const quoteIndex = (date: Date, count: number) => dayOfYear(date) % count;

/**
 * Date de journal d'une page (`page_meta.appearance.journal.date`, synchronisée avec elle) :
 * c'est ainsi que l'accueil retrouve la page du jour sur chaque appareil.
 */
export const journalDate = (appearance: unknown): string | null => {
  const date = (appearance as { journal?: { date?: unknown } } | null | undefined)?.journal?.date;
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null;
};

/** Apparence avec la date de journal posée. */
export function withJournalDate(appearance: unknown, date: string): unknown {
  return { ...((appearance as Record<string, unknown> | null) ?? {}), journal: { date } };
}

/** Page du jour : la page encore présente dont la date de journal est celle du jour. */
export function dailyPage(
  pages: readonly PageSummary[],
  metas: ReadonlyMap<string, PageMeta>,
  date: string,
): PageSummary | null {
  for (const page of pages) {
    if (journalDate(metas.get(page.id)?.appearance) === date) return page;
  }
  return null;
}

/**
 * Tâches du jour : en retard, puis du jour, et celles du jour déjà cochées (barrées, elles
 * restent en place jusqu'au lendemain). Tickets Jira compris, en lecture seule.
 */
export function todayTasks(items: readonly AgendaItem[], now: Date): AgendaItem[] {
  const today = dayKey(now);
  const rank = (item: AgendaItem) => {
    if (item.done) return item.date.slice(0, 10) === today ? 2 : -1;
    const bucket = bucketOf(item, now);
    return bucket === 'overdue' ? 0 : bucket === 'today' ? 1 : -1;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter((e) => e.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.item.date.localeCompare(b.item.date))
    .map((e) => e.item);
}

/**
 * Tickets Jira qui me sont assignés, pour le widget : ceux qui ont une échéance d'abord (la plus
 * proche en tête, retards compris), puis les autres dans l'ordre reçu (modifiés récemment).
 */
export function assignedForHome(issues: readonly JiraIssue[]): JiraIssue[] {
  const due = (issue: JiraIssue) => issue.dueDate?.slice(0, 10) ?? null;
  return issues
    .map((issue, index) => ({ issue, index, due: due(issue) }))
    .sort((a, b) =>
      a.due && b.due
        ? a.due.localeCompare(b.due) || a.index - b.index
        : a.due
          ? -1
          : b.due
            ? 1
            : a.index - b.index,
    )
    .map((e) => e.issue);
}
