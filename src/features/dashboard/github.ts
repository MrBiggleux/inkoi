/**
 * Widgets GitHub d'un tableau de bord (C6.3) : dépôts, PR, issues et jalon, statistiques d'une
 * personne, projet en liste ou en Kanban. Les données passent par `githubRead`, qui lit GitHub
 * puis le cache local (C3.2) : hors ligne, le widget montre le dernier résultat. Ici, seulement
 * la lecture des réglages du widget, ses entrées de lecture et la mise en forme des résultats.
 */
import type {
  ProjectBoard,
  ProjectItem,
  PullRequestLists,
  RepoPullRequest,
  RepositoryOverview,
} from '@bestiaire/connectors';
import {
  columnsOf,
  defaultColumnField,
  valueOf,
  type ProjectColumn,
} from '@/features/github/projectsModel';

export const GITHUB_SOURCES = ['repos', 'pulls', 'issues', 'stats', 'project'] as const;
export type GitHubSource = (typeof GITHUB_SOURCES)[number];

export const PULL_LISTS = ['authored', 'reviewRequested', 'assigned'] as const;
export type PullListName = (typeof PULL_LISTS)[number];

export const STATS_WEEKS = [4, 12, 26, 52] as const;
export const PROJECT_LAYOUTS = ['list', 'board'] as const;
export type ProjectLayout = (typeof PROJECT_LAYOUTS)[number];

/** Réglages d'un widget GitHub (`view` de type `github`), champs inconnus gardés à côté. */
export interface GitHubView {
  type: 'github';
  source: GitHubSource;
  /** Compte GitHub (identifiant du réglage) ; absent : le premier compte. */
  accountId?: string | null;
  /** Dépôt `propriétaire/nom` (issues, statistiques). */
  repo?: string | null;
  /** Liste de PR (pulls). */
  list?: PullListName;
  /** Jalon (titre) dont on suit l'avancement (issues). */
  milestone?: string | null;
  /** Personne suivie (statistiques) ; absente : le compte connecté. */
  login?: string | null;
  weeks?: number;
  projectId?: string | null;
  layout?: ProjectLayout;
  /** Éléments montrés au plus dans une liste. */
  limit?: number;
}

const oneOf = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** `propriétaire/nom` valide. */
export const isRepo = (value: string | null | undefined): value is string =>
  !!value && /^[\w.-]+\/[\w.-]+$/u.test(value);

/** Réglages lus d'une vue enregistrée (champs manquants, valeurs inattendues). */
export function readGitHubView(view: Record<string, unknown>): GitHubView {
  const limit = Number(view.limit);
  const weeks = Number(view.weeks);
  return {
    type: 'github',
    source: oneOf(view.source, GITHUB_SOURCES, 'pulls'),
    accountId: text(view.accountId),
    repo: text(view.repo),
    list: oneOf(view.list, PULL_LISTS, 'reviewRequested'),
    milestone: text(view.milestone),
    login: text(view.login),
    weeks: (STATS_WEEKS as readonly number[]).includes(weeks) ? weeks : 12,
    projectId: text(view.projectId),
    layout: oneOf(view.layout, PROJECT_LAYOUTS, 'board'),
    limit: Number.isFinite(limit) && limit >= 1 ? Math.min(50, Math.round(limit)) : 8,
  };
}

/** Ce qui manque pour lire le widget (dépôt, projet), ou `null` s'il est complet. */
export function missingOf(view: GitHubView): 'repo' | 'project' | null {
  if ((view.source === 'issues' || view.source === 'stats') && !isRepo(view.repo)) return 'repo';
  if (view.source === 'project' && !view.projectId) return 'project';
  return null;
}

/** Une lecture GitHub : action et entrée (même entrée, même clé du cache). */
export interface GitHubReadSpec {
  action: string;
  input: Record<string, unknown>;
}

/**
 * Lectures d'un widget, toujours en nombre fixe (jamais une par élément) : une seule, sauf le
 * jalon d'issues qui compte aussi les issues fermées.
 */
export function readsOf(view: GitHubView, issueLimit = 50): GitHubReadSpec[] {
  const account = view.accountId ? { accountId: view.accountId } : {};
  switch (view.source) {
    case 'repos':
      return [{ action: 'repository_overview', input: { ...account, limit: 300 } }];
    case 'pulls':
      return [{ action: 'pull_request_lists', input: { ...account, owners: [] } }];
    case 'issues': {
      const base = { ...account, repo: view.repo, milestone: view.milestone ?? null };
      const open = { action: 'issues', input: { ...base, state: 'open', limit: issueLimit } };
      return view.milestone
        ? [open, { action: 'issues', input: { ...base, state: 'closed', limit: 1 } }]
        : [open];
    }
    case 'stats':
      return [
        {
          action: 'contributor_stats',
          input: {
            ...account,
            repo: view.repo,
            ...(view.login ? { login: view.login } : {}),
            weeks: view.weeks ?? 12,
          },
        },
      ];
    case 'project':
      return [{ action: 'project_board', input: { ...account, projectId: view.projectId } }];
  }
}

/** Dépôts les plus récemment poussés (archivés à part), et le nombre total. */
export function recentRepos(items: readonly RepositoryOverview[], limit: number) {
  const active = items.filter((r) => !r.archived);
  return [...active].sort((a, b) => (b.pushedAt ?? 0) - (a.pushedAt ?? 0)).slice(0, limit);
}

/** PR d'une liste et son total chez GitHub (au-delà des 50 lues). */
export function pullsOf(
  lists: PullRequestLists,
  list: PullListName,
): {
  items: RepoPullRequest[];
  total: number;
} {
  return { items: lists[list] ?? [], total: lists.totals?.[list] ?? lists[list]?.length ?? 0 };
}

/** Avancement d'un jalon : issues fermées sur le total (0 à 100). */
export function milestoneProgress(open: number, closed: number): number {
  const total = open + closed;
  return total ? Math.round((closed / total) * 100) : 0;
}

/**
 * Colonnes d'un projet en Kanban : celles de la vue Projects (C3.5), champ « Status » d'abord,
 * dans l'ordre de ses options, avec « sans statut » quand des éléments n'en ont pas. Les éléments
 * masqués par GitHub (sans droit de lecture) sont laissés de côté.
 */
export function boardColumns(board: ProjectBoard): ProjectColumn[] {
  const visible = board.items.filter((i) => i.kind !== 'redacted');
  return columnsOf(board, defaultColumnField(board), visible);
}

/** Nom de la colonne d'un élément (option du champ des colonnes), pour la vue en liste. */
export function statusOf(board: ProjectBoard, item: ProjectItem): string | null {
  const field = board.fields.find((f) => f.id === defaultColumnField(board));
  if (!field) return null;
  const value = valueOf(board, item, field.id);
  return field.options.find((o) => o.id === value)?.name ?? null;
}
