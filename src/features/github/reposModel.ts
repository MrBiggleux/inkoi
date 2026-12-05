import type { RepositoryOverview } from '@bestiaire/connectors';
import { foldTerms, foldText } from '@/lib/fold';

/** Tri de la vue d'ensemble : dernière activité, nom, issues ouvertes, étoiles. */
export type RepoSort = 'activity' | 'name' | 'issues' | 'stars';

export interface RepoFilters {
  /** Propriétaire (compte ou organisation) ; `null` : tous. */
  owner: string | null;
  archived: boolean;
  forks: boolean;
  search: string;
  sort: RepoSort;
}

export const DEFAULT_REPO_FILTERS: RepoFilters = {
  owner: null,
  archived: false,
  forks: true,
  search: '',
  sort: 'activity',
};

/** Propriétaires des dépôts lus, par nombre de dépôts puis par nom. */
export function ownersOf(items: readonly RepositoryOverview[]): { owner: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of items) counts.set(r.owner, (counts.get(r.owner) ?? 0) + 1);
  return [...counts]
    .map(([owner, count]) => ({ owner, count }))
    .sort((a, b) => b.count - a.count || a.owner.localeCompare(b.owner));
}

const activity = (r: RepositoryOverview) => Math.max(r.pushedAt ?? 0, r.updatedAt ?? 0);

/**
 * Dépôts affichés : propriétaire, archivés et forks masqués à la demande, recherche dans le nom,
 * la description et le langage (tous les mots), puis tri.
 */
export function filterRepos(
  items: readonly RepositoryOverview[],
  filters: RepoFilters,
): RepositoryOverview[] {
  // Règle commune du repli (`foldText`, #520).
  const words = foldTerms(filters.search);
  const kept = items.filter((r) => {
    if (filters.owner && r.owner !== filters.owner) return false;
    if (!filters.archived && r.archived) return false;
    if (!filters.forks && r.fork) return false;
    if (!words.length) return true;
    const text = foldText(`${r.fullName} ${r.description ?? ''} ${r.language ?? ''}`);
    return words.every((w) => text.includes(w));
  });
  const byName = (a: RepositoryOverview, b: RepositoryOverview) =>
    a.fullName.localeCompare(b.fullName);
  const compare: Record<RepoSort, (a: RepositoryOverview, b: RepositoryOverview) => number> = {
    activity: (a, b) => activity(b) - activity(a) || byName(a, b),
    name: byName,
    issues: (a, b) => b.openIssues - a.openIssues || byName(a, b),
    stars: (a, b) => b.stars - a.stars || byName(a, b),
  };
  return kept.sort(compare[filters.sort]);
}

/** Totaux des dépôts affichés : issues et PR ouvertes. */
export function totalsOf(items: readonly RepositoryOverview[]) {
  return items.reduce(
    (t, r) => ({
      issues: t.issues + r.openIssues,
      pullRequests: t.pullRequests + r.openPullRequests,
    }),
    { issues: 0, pullRequests: 0 },
  );
}
