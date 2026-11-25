import { create } from 'zustand';
import type { ContributorStats } from '@bestiaire/connectors';
import {
  isRepoName,
  RETRY_DELAYS,
  rememberedStats,
  rememberStats,
  STATS_PERIODS,
  type StatsPeriod,
} from '@/features/github/statsModel';
import { githubRead, useGitHub } from '@/lib/github';
import { useGitHubIssues } from './githubIssues';

/**
 * Statistiques d'une personne sur un dépôt (C3.9), lues par `contributor_stats` : gardées
 * (consultation hors ligne) et relues au plus une fois par heure par le cœur. Tant que GitHub
 * calcule (réponse 202, `computing`), de nouveaux essais partent, de plus en plus espacés.
 */
interface StatsState {
  account: string | null;
  repo: string;
  /** Personne choisie ; `null` : le compte lui-même. */
  login: string | null;
  weeks: StatsPeriod;
  stats: ContributorStats | null;
  offline: boolean;
  fetchedAt: string | null;
  loading: boolean;
  error: unknown;
  open: () => Promise<void>;
  setAccount: (account: string) => Promise<void>;
  setRepo: (repo: string) => Promise<void>;
  setLogin: (login: string | null) => Promise<void>;
  setWeeks: (weeks: StatsPeriod) => Promise<void>;
  reload: () => Promise<void>;
}

let request = 0;
let retry: ReturnType<typeof setTimeout> | null = null;

const stopRetry = () => {
  if (retry) clearTimeout(retry);
  retry = null;
};

/** Entrée de `contributor_stats` (même clé de cache pour les mêmes choix). */
export function statsInput(
  account: string | null,
  repo: string,
  login: string | null,
  weeks: number,
) {
  return {
    ...(account ? { accountId: account } : {}),
    repo,
    ...(login ? { login } : {}),
    weeks,
  };
}

const periodOf = (weeks: number | undefined): StatsPeriod =>
  (STATS_PERIODS as readonly number[]).includes(weeks ?? 0) ? (weeks as StatsPeriod) : 12;

export const useGitHubStats = create<StatsState>((set, get) => ({
  account: null,
  repo: '',
  login: null,
  weeks: 12,
  stats: null,
  offline: false,
  fetchedAt: null,
  loading: false,
  error: null,
  async open() {
    const github = useGitHub.getState();
    if (!github.loaded) await github.load();
    const accounts = useGitHub.getState().accounts;
    const wanted = get().account ?? useGitHubIssues.getState().account;
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0]?.id ?? null;
    if (!account) return set({ account: null, stats: null });
    if (account !== get().account) {
      const memory = rememberedStats(account);
      const issues = useGitHubIssues.getState();
      set({
        account,
        repo: memory.repo ?? (issues.account === account ? (issues.repo ?? '') : ''),
        weeks: periodOf(memory.weeks),
        login: null,
        stats: null,
      });
    }
    await get().reload();
  },

  async setAccount(account) {
    if (account === get().account) return;
    const memory = rememberedStats(account);
    set({
      account,
      repo: memory.repo ?? '',
      weeks: periodOf(memory.weeks),
      login: null,
      stats: null,
    });
    await get().reload();
  },

  async setRepo(repo) {
    const clean = repo.trim();
    if (clean === get().repo) return;
    const { account } = get();
    if (account && isRepoName(clean)) rememberStats(account, { repo: clean });
    set({ repo: clean, login: null, stats: null });
    await get().reload();
  },

  async setLogin(login) {
    set({ login });
    await get().reload();
  },

  async setWeeks(weeks) {
    const { account } = get();
    if (account) rememberStats(account, { weeks });
    set({ weeks });
    await get().reload();
  },

  async reload() {
    stopRetry();
    const { account, repo, login, weeks } = get();
    if (!isRepoName(repo)) return set({ stats: null, loading: false, error: null });
    const mine = ++request;
    set({ loading: true, error: null });
    const attempt = async (tries: number) => {
      try {
        const read = await githubRead<ContributorStats>(
          'contributor_stats',
          statsInput(account, repo, login, weeks),
        );
        if (mine !== request) return;
        set({ stats: read.value, offline: read.offline, fetchedAt: read.fetchedAt });
        // GitHub calcule encore : nouvel essai espacé (pas hors ligne : rien ne viendrait).
        if (read.value.computing && !read.offline && tries < RETRY_DELAYS.length) {
          retry = setTimeout(() => void attempt(tries + 1), RETRY_DELAYS[tries]);
          return;
        }
        set({ loading: false });
      } catch (error) {
        if (mine === request) set({ error, loading: false });
      }
    };
    await attempt(0);
  },
}));
