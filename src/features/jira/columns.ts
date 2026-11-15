import { t } from '@/i18n';
import type { JiraIssue } from '@/lib/jira';

/** Colonnes d'une liste Jira, dans l'ordre d'affichage. */
export const LIST_COLUMNS = [
  'key',
  'summary',
  'status',
  'assignee',
  'priority',
  'dueDate',
  'updated',
] as const;

export type ListColumn = (typeof LIST_COLUMNS)[number];

export const DEFAULT_COLUMNS: ListColumn[] = [
  'key',
  'summary',
  'status',
  'assignee',
  'priority',
  'dueDate',
];

/**
 * Titre de chaque colonne, lu dans la langue courante à chaque accès (accesseurs), sans changer
 * les appels `COLUMN_LABELS[column]`.
 */
export const COLUMN_LABELS = Object.defineProperties(
  {},
  Object.fromEntries(
    LIST_COLUMNS.map((column) => [
      column,
      { enumerable: true, get: () => t(`jira.columns.${column}`) },
    ]),
  ),
) as Readonly<Record<ListColumn, string>>;

/** Largeur de chaque colonne dans la grille CSS (le résumé prend la place restante). */
export const COLUMN_WIDTHS: Record<ListColumn, string> = {
  key: '92px',
  summary: 'minmax(160px, 1fr)',
  status: '112px',
  assignee: '136px',
  priority: '80px',
  dueDate: '76px',
  updated: '104px',
};

export interface ListSort {
  by: ListColumn;
  desc: boolean;
}

/** Colonnes valides, dans l'ordre de référence ; la clé et le résumé restent toujours visibles. */
export function normalizeColumns(columns: unknown): ListColumn[] {
  const wanted = Array.isArray(columns) ? columns : DEFAULT_COLUMNS;
  return LIST_COLUMNS.filter((c) => c === 'key' || c === 'summary' || wanted.includes(c));
}

const STATUS_ORDER: Record<string, number> = { new: 0, indeterminate: 1, done: 2 };

/** Rang d'une priorité Jira (anglais ou français), de la plus haute à la plus basse. */
export function priorityRank(name = ''): number {
  const n = name.toLowerCase();
  if (/highest|blocker|bloquant|critique|critical|plus haute|très haute/.test(n)) return 0;
  if (/high|haute|majeure|major/.test(n)) return 1;
  if (/medium|moyenne|normal/.test(n)) return 2;
  if (/lowest|trivial|plus basse|très basse/.test(n)) return 4;
  if (/low|basse|mineure|minor/.test(n)) return 3;
  return 5;
}

/** Valeur de tri d'un ticket pour une colonne : nombres et dates restent comparables. */
function sortValue(issue: JiraIssue, by: ListColumn): string | number {
  switch (by) {
    case 'key': {
      const [project, number] = issue.key.split('-');
      return `${project}-${number.padStart(9, '0')}`;
    }
    case 'summary':
      return issue.summary.toLocaleLowerCase('fr');
    case 'status':
      return `${STATUS_ORDER[issue.status?.category ?? ''] ?? 3}${issue.status?.name ?? ''}`;
    case 'assignee':
      return issue.assignee?.name.toLocaleLowerCase('fr') ?? '￿';
    case 'priority':
      return priorityRank(issue.priority?.name);
    case 'dueDate':
      return issue.dueDate ?? '￿';
    case 'updated':
      return issue.updated ?? '';
  }
}

/** Tickets triés (copie) ; sans tri, l'ordre de Jira (celui du filtre ou du `ORDER BY`). */
export function sortIssues(issues: JiraIssue[], sort: ListSort | null): JiraIssue[] {
  if (!sort) return issues;
  const keyed = issues.map((issue) => ({ issue, value: sortValue(issue, sort.by) }));
  keyed.sort((a, b) => {
    const order =
      typeof a.value === 'number' && typeof b.value === 'number'
        ? a.value - b.value
        : String(a.value).localeCompare(String(b.value), 'fr');
    return sort.desc ? -order : order;
  });
  return keyed.map((k) => k.issue);
}

/** Tri suivant au clic sur un en-tête : croissant, décroissant, puis ordre de Jira. */
export function nextSort(current: ListSort | null, by: ListColumn): ListSort | null {
  if (current?.by !== by) return { by, desc: false };
  return current.desc ? null : { by, desc: true };
}
