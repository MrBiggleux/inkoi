import { create } from 'zustand';
import type { RepositoryOverview, RepositoryOverviewList } from '@bestiaire/connectors';
import { DEFAULT_REPO_FILTERS, type RepoFilters } from '@/features/github/reposModel';
import { githubRead, useGitHub } from '@/lib/github';
import { useGitHubIssues } from './githubIssues';

/** Dépôts lus pour la vue d'ensemble (le kit en lit 300 par défaut). */
const LIMIT = 300;

/**
 * Vue d'ensemble des dépôts (C3.7) : dépôts du compte et de ses organisations, lus en une
 * requête GraphQL par page de 100 (`repository_overview`), gardés pour la consultation hors
 * ligne (C3.2). Les filtres s'appliquent dans l'interface, sans relire GitHub.
 */
interface ReposState {
  account: string | null;
  items: RepositoryOverview[];
  total: number;
  truncated: boolean;
  offline: boolean;
  fetchedAt: string | null;
  loading: boolean;
  error: unknown;
  filters: RepoFilters;
  open: () => Promise<void>;
  setAccount: (account: string) => Promise<void>;
  reload: () => Promise<void>;
  setFilters: (patch: Partial<RepoFilters>) => void;
}

let request = 0;

export const useGitHubRepos = create<ReposState>((set, get) => ({
  account: null,
  items: [],
  total: 0,
  truncated: false,
  offline: false,
  fetchedAt: null,
  loading: false,
  error: null,
  filters: DEFAULT_REPO_FILTERS,

  async open() {
    const github = useGitHub.getState();
    if (!github.loaded) await github.load();
    const accounts = useGitHub.getState().accounts;
    const wanted = get().account ?? useGitHubIssues.getState().account;
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0]?.id ?? null;
    if (!account) return set({ account: null, items: [] });
    if (account !== get().account || !get().items.length) {
      set({ account });
      await get().reload();
    }
  },

  async setAccount(account) {
    if (account === get().account) return;
    set({ account, items: [], total: 0, filters: { ...get().filters, owner: null } });
    await get().reload();
  },

  async reload() {
    const { account } = get();
    const mine = ++request;
    set({ loading: true, error: null });
    try {
      const read = await githubRead<RepositoryOverviewList>('repository_overview', {
        ...(account ? { accountId: account } : {}),
        limit: LIMIT,
      });
      if (mine !== request) return;
      set({
        items: read.value.items,
        total: read.value.total,
        truncated: read.value.truncated,
        offline: read.offline,
        fetchedAt: read.fetchedAt,
        loading: false,
      });
    } catch (error) {
      if (mine === request) set({ error, loading: false });
    }
  },

  setFilters(patch) {
    set({ filters: { ...get().filters, ...patch } });
  },
}));
