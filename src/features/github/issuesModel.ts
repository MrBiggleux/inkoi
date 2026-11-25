import { MAX_ISSUE_SEARCH } from '@bestiaire/connectors';
import type {
  Issue,
  IssueDetail,
  IssueLabel,
  IssueMeta,
  IssueUser,
  PrFilter,
} from '@bestiaire/connectors';
import type { OutboxItem } from '@/lib/types';

/*
 * Issues GitHub (C3.3) : règles pures de la vue (filtres, demande envoyée au connecteur,
 * modification affichée avant la réponse, jalons connus, dépôt retenu). Aucune requête ici :
 * le store (`store/githubIssues.ts`) passe par `githubRead` / `githubWrite` (cache et file hors
 * ligne, C3.2).
 */

export interface IssueFilters {
  state: PrFilter;
  /** Étiquettes demandées (toutes à la fois). */
  labels: string[];
  /** Personne assignée (identifiant GitHub). */
  assignee: string | null;
  /** Jalon (titre). */
  milestone: string | null;
  /** Texte libre (titre, description, commentaires : recherche de GitHub). */
  search: string;
}

export const DEFAULT_FILTERS: IssueFilters = {
  state: 'open',
  labels: [],
  assignee: null,
  milestone: null,
  search: '',
};

/** Filtres actifs, hors état (pour « Effacer les filtres »). */
export const hasFilters = (f: IssueFilters) =>
  f.labels.length > 0 || !!f.assignee || !!f.milestone || f.search.trim() !== '';

/**
 * Paramètres de l'action `issues` : jusqu'à 1 000 issues (plafond de la recherche de GitHub),
 * lues par pages de 100 par le kit, jamais une requête par issue.
 */
export function issueQuery(
  accountId: string | null,
  repo: string,
  f: IssueFilters,
): Record<string, unknown> {
  return {
    ...(accountId && { accountId }),
    repo,
    state: f.state,
    labels: f.labels,
    assignee: f.assignee,
    milestone: f.milestone,
    search: f.search.trim(),
    limit: MAX_ISSUE_SEARCH,
  };
}

/** Jalons connus, triés : ceux déjà vus et ceux des issues chargées (le kit ne les liste pas). */
export function milestonesOf(issues: readonly Issue[], known: readonly string[]): string[] {
  const all = new Set(known);
  for (const issue of issues) if (issue.milestone) all.add(issue.milestone);
  return [...all].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Champs que la vue sait modifier (forme de `update_issue`). */
export interface IssuePatch {
  title?: string;
  body?: string;
  state?: 'open' | 'closed';
  stateReason?: 'completed' | 'not-planned' | 'reopened';
  labels?: string[];
  assignees?: string[];
}

/**
 * Issue telle qu'elle sera après la modification, affichée tout de suite (ou en attente du
 * réseau). Étiquettes et personnes retrouvées dans les métadonnées du dépôt.
 */
export function applyPatch(
  issue: Issue,
  patch: IssuePatch,
  meta: IssueMeta | null,
  now = Math.floor(Date.now() / 1000),
): Issue {
  const next: Issue = { ...issue, updatedAt: now };
  if (patch.title !== undefined) next.title = patch.title;
  if (patch.state !== undefined) {
    next.state = patch.state;
    next.stateReason = patch.state === 'closed' ? (patch.stateReason ?? 'completed') : null;
    next.closedAt = patch.state === 'closed' ? now : null;
  }
  if (patch.labels) {
    const known = new Map<string, IssueLabel>(
      [...(meta?.labels ?? []), ...issue.labels].map((l) => [l.name.toLowerCase(), l]),
    );
    next.labels = patch.labels.map(
      (name) => known.get(name.toLowerCase()) ?? { name, color: '8b949e', description: null },
    );
  }
  if (patch.assignees) {
    const known = new Map<string, IssueUser>(
      [...(meta?.assignees ?? []), ...issue.assignees].map((u) => [u.login.toLowerCase(), u]),
    );
    next.assignees = patch.assignees.map(
      (login) => known.get(login.toLowerCase()) ?? { login, avatarUrl: null },
    );
  }
  return next;
}

/** Détail après la modification (corps compris). */
export function applyDetailPatch(
  detail: IssueDetail,
  patch: IssuePatch,
  meta: IssueMeta | null,
): IssueDetail {
  return {
    ...detail,
    issue: applyPatch(detail.issue, patch, meta),
    body: patch.body ?? detail.body,
  };
}

/** Remplace une issue de la liste (même numéro), sans toucher aux autres. */
export const replaceIssue = (issues: readonly Issue[], issue: Issue): Issue[] =>
  issues.map((i) => (i.number === issue.number ? issue : i));

/** Numéros des issues du dépôt qui ont une modification en attente (file hors ligne, C3.2). */
export function pendingNumbers(outbox: readonly OutboxItem[], repo: string): Set<number> {
  const numbers = new Set<number>();
  for (const item of outbox) {
    const input = (item.input ?? {}) as { repo?: unknown; number?: unknown };
    if (input.repo === repo && typeof input.number === 'number') numbers.add(input.number);
  }
  return numbers;
}

/** Ajoute ou retire une valeur d'une liste (étiquette, personne). */
export const toggleIn = (list: readonly string[], value: string): string[] =>
  list.some((v) => v.toLowerCase() === value.toLowerCase())
    ? list.filter((v) => v.toLowerCase() !== value.toLowerCase())
    : [...list, value];

/* ── Dépôt retenu par compte (rouvert au retour dans la vue) ────────────────── */

const MEMORY_KEY = 'notylus.github.issues';

interface Memory {
  account?: string;
  repos?: Record<string, string>;
}

function readMemory(): Memory {
  try {
    return JSON.parse(localStorage.getItem(MEMORY_KEY) ?? '{}') as Memory;
  } catch {
    return {};
  }
}

export function rememberedRepo(account: string): string | null {
  return readMemory().repos?.[account] ?? null;
}

export function rememberedAccount(): string | null {
  return readMemory().account ?? null;
}

export function remember(account: string, repo: string) {
  const memory = readMemory();
  memory.account = account;
  memory.repos = { ...memory.repos, [account]: repo };
  try {
    localStorage.setItem(MEMORY_KEY, JSON.stringify(memory));
  } catch {
    // Stockage indisponible : le dépôt n'est pas retenu.
  }
}

/** `propriétaire/nom` lisible ; `null` sinon. */
export function parseRepo(input: string): string | null {
  const value = input
    .trim()
    .replace(/^https?:\/\/[^/]+\//i, '')
    .replace(/\.git$/, '');
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(value);
  return match ? `${match[1]}/${match[2]}` : null;
}
