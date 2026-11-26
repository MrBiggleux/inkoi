/**
 * Widgets Jira d'un tableau de bord (C6.5) : mes tickets, un filtre enregistré, une requête JQL
 * ou le tableau d'un projet, en liste ou en compteurs par statut, priorité, personne ou type.
 *
 * Jira n'a pas de cache dans le cœur : comme les blocs Jira de l'éditeur (C7), le dernier
 * résultat est gardé dans le widget (`view.last`), résumé (compteurs, premiers tickets
 * compactés). Hors ligne, il s'affiche avec sa date ; il est relu quand il a plus de dix minutes
 * ou sur « Actualiser ». Ici, seulement les réglages, la requête et le résumé, sans React.
 */
import type { JiraBoard, JiraIssue } from '@bestiaire/connectors';
import { compactIssue, MY_ISSUES_JQL } from '@/lib/jira';

export const JIRA_SOURCES = ['mine', 'filter', 'jql', 'board'] as const;
export type JiraSource = (typeof JIRA_SOURCES)[number];

export const JIRA_GROUPS = ['status', 'priority', 'assignee', 'type'] as const;
export type JiraGroup = (typeof JIRA_GROUPS)[number];

export const JIRA_DISPLAYS = ['list', 'chart'] as const;
export type JiraDisplay = (typeof JIRA_DISPLAYS)[number];

export const JIRA_CHARTS = ['bar', 'donut'] as const;
export type JiraChart = (typeof JIRA_CHARTS)[number];

/** Dernier résultat relu au bout de ce délai (comme les blocs Jira). */
export const STALE_AFTER = 10 * 60 * 1000;

/** Tickets lus au plus pour les compteurs (pages de 100 côté connecteur). */
export const COUNT_LIMIT = 500;

/** Un groupe de tickets : nom affiché (vide : sans valeur) et nombre. */
export interface JiraCount {
  name: string;
  count: number;
}

/** Dernier résultat gardé dans le widget. */
export interface JiraSnapshot {
  /** Réglages qui l'ont produit ([`sourceKey`]) : un autre réglage le rend caduc. */
  key: string;
  fetchedAt: number;
  /** Tickets lus (au plus [`COUNT_LIMIT`]). */
  total: number;
  /** Il en restait au-delà. */
  truncated: boolean;
  /** Compteurs par regroupement, du plus grand au plus petit. */
  groups: Record<JiraGroup, JiraCount[]>;
  /** Colonnes du tableau, dans son ordre (source `board`). */
  columns?: JiraCount[];
  /** Sprint en cours du tableau. */
  sprint?: string | null;
  /** Premiers tickets, compactés (autant que la liste en montre). */
  issues: JiraIssue[];
}

export interface JiraView {
  type: 'jira';
  source: JiraSource;
  /** Site Jira ; absent : le premier site. */
  siteId?: string | null;
  filterId?: string | null;
  /** Nom du filtre au moment du choix (affiché sans réseau). */
  filterName?: string | null;
  jql?: string | null;
  boardId?: number | null;
  boardName?: string | null;
  display?: JiraDisplay;
  groupBy?: JiraGroup;
  chart?: JiraChart;
  /** Tickets montrés au plus dans la liste. */
  limit?: number;
  last?: JiraSnapshot | null;
}

const oneOf = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

function readSnapshot(value: unknown): JiraSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const s = value as Partial<JiraSnapshot>;
  if (typeof s.key !== 'string' || typeof s.fetchedAt !== 'number' || !s.groups) return null;
  return {
    key: s.key,
    fetchedAt: s.fetchedAt,
    total: Number(s.total) || 0,
    truncated: !!s.truncated,
    groups: Object.fromEntries(
      JIRA_GROUPS.map((g) => [g, Array.isArray(s.groups?.[g]) ? s.groups[g] : []]),
    ) as Record<JiraGroup, JiraCount[]>,
    columns: Array.isArray(s.columns) ? s.columns : undefined,
    sprint: s.sprint ?? null,
    issues: Array.isArray(s.issues) ? s.issues : [],
  };
}

/** Réglages lus d'une vue enregistrée (champs manquants, valeurs inattendues). */
export function readJiraView(view: Record<string, unknown>): JiraView {
  const limit = Number(view.limit);
  const boardId = Number(view.boardId);
  return {
    type: 'jira',
    source: oneOf(view.source, JIRA_SOURCES, 'mine'),
    siteId: text(view.siteId),
    filterId: text(view.filterId),
    filterName: text(view.filterName),
    jql: text(view.jql),
    boardId: Number.isInteger(boardId) && boardId > 0 ? boardId : null,
    boardName: text(view.boardName),
    display: oneOf(view.display, JIRA_DISPLAYS, 'list'),
    groupBy: oneOf(view.groupBy, JIRA_GROUPS, 'status'),
    chart: oneOf(view.chart, JIRA_CHARTS, 'bar'),
    limit: Number.isFinite(limit) && limit >= 1 ? Math.min(50, Math.round(limit)) : 8,
    last: readSnapshot(view.last),
  };
}

/** Ce qui manque pour lire le widget, ou `null` s'il est complet. */
export function missingOf(view: JiraView): 'filter' | 'jql' | 'board' | null {
  if (view.source === 'filter' && !view.filterId) return 'filter';
  if (view.source === 'jql' && !view.jql) return 'jql';
  if (view.source === 'board' && !view.boardId) return 'board';
  return null;
}

/** Requête d'une liste (sources autres que `board`). */
export function listQuery(view: JiraView): { jql?: string; filterId?: string } {
  if (view.source === 'filter') return { filterId: view.filterId ?? '' };
  if (view.source === 'jql') return { jql: view.jql ?? '' };
  return { jql: MY_ISSUES_JQL };
}

/** Ce qui détermine le résultat : site et source (pas l'affichage ni le regroupement). */
export function sourceKey(view: JiraView): string {
  const source =
    view.source === 'board'
      ? view.boardId
      : view.source === 'filter'
        ? view.filterId
        : view.source === 'jql'
          ? view.jql
          : '';
  return JSON.stringify([view.siteId ?? '', view.source, source ?? '']);
}

/** Valeur d'un ticket pour un regroupement (`''` : sans valeur). */
export function groupValue(issue: JiraIssue, group: JiraGroup): string {
  switch (group) {
    case 'status':
      return issue.status?.name ?? '';
    case 'priority':
      return issue.priority?.name ?? '';
    case 'assignee':
      return issue.assignee?.name ?? '';
    case 'type':
      return issue.issueType?.name ?? '';
  }
}

/** Compteurs d'un regroupement, du plus grand au plus petit puis par nom ; « sans valeur » à la fin. */
export function countBy(issues: readonly JiraIssue[], group: JiraGroup): JiraCount[] {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    const name = groupValue(issue, group);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => ({ name, count }))
    .sort(
      (a, b) =>
        Number(a.name === '') - Number(b.name === '') ||
        b.count - a.count ||
        a.name.localeCompare(b.name),
    );
}

/** Résumé d'une liste de tickets, gardé dans le widget. */
export function snapshotOf(
  view: JiraView,
  issues: readonly JiraIssue[],
  truncated: boolean,
  now = Date.now(),
): JiraSnapshot {
  return {
    key: sourceKey(view),
    fetchedAt: now,
    total: issues.length,
    truncated,
    groups: Object.fromEntries(JIRA_GROUPS.map((g) => [g, countBy(issues, g)])) as Record<
      JiraGroup,
      JiraCount[]
    >,
    // Seulement ce que la liste montre : la page n'enfle pas.
    issues: issues.slice(0, view.limit ?? 8).map(compactIssue),
  };
}

/** Résumé d'un tableau : compteurs par colonne en plus, tickets dans l'ordre des colonnes. */
export function boardSnapshotOf(view: JiraView, board: JiraBoard, now = Date.now()): JiraSnapshot {
  const issues = board.columns.flatMap((c) => c.issues);
  return {
    ...snapshotOf(view, issues, board.truncated, now),
    columns: board.columns.map((c) => ({ name: c.name, count: c.issues.length })),
    sprint: board.sprint?.name ?? null,
  };
}

/** Résultat gardé encore valable pour ces réglages, et s'il faut le relire. */
export function snapshotState(view: JiraView, now = Date.now()) {
  const last = view.last && view.last.key === sourceKey(view) ? view.last : null;
  return { last, stale: !last || now - last.fetchedAt > STALE_AFTER };
}
