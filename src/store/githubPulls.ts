import { create } from 'zustand';
import type { PullRequestLists } from '@bestiaire/connectors';
import {
  cleanOwners,
  rememberedOwners,
  rememberOwners,
  type PullList,
} from '@/features/github/pullsModel';
import { githubRead, useGitHub } from '@/lib/github';
import { useGitHubIssues } from './githubIssues';

/**
 * Pull requests (C3.8) : les miennes, à relire, assignées et celles des dépôts suivis, lues par
 * `pull_request_lists` (une recherche par liste, en une requête), gardées pour la consultation
 * hors ligne (C3.2). Les propriétaires suivis sont mémorisés par compte.
 */
interface PullsState {
  account: string | null;
  lists: PullRequestLists | null;
  offline: boolean;
  fetchedAt: string | null;
  loading: boolean;
  error: unknown;
  list: PullList;
  owners: string[];
  search: string;
  open: () => Promise<void>;
  setAccount: (account: string) => Promise<void>;
  reload: () => Promise<void>;
  setList: (list: PullList) => void;
  setOwners: (owners: string[]) => Promise<void>;
  setSearch: (search: string) => void;
}

/** Entrée de `pull_request_lists` : compte et propriétaires suivis (même clé de cache partout). */
export function pullListsInput(account: string | null, owners: readonly string[]) {
  return { ...(account ? { accountId: account } : {}), owners: [...owners] };
}

/** Propriétaires suivis par défaut : l'identifiant GitHub du compte, s'il est connu. */
function defaultOwners(account: string): string[] {
  const remembered = rememberedOwners(account);
  if (remembered) return remembered;
  const login = useGitHub.getState().accounts.find((a) => a.id === account)?.login;
  return login ? cleanOwners([login]) : [];
}

let request = 0;

export const useGitHubPulls = create<PullsState>((set, get) => ({
  account: null,
  lists: null,
  offline: false,
  fetchedAt: null,
  loading: false,
  error: null,
  list: 'review',
  owners: [],
  search: '',

  async open() {
    const github = useGitHub.getState();
    if (!github.loaded) await github.load();
    const accounts = useGitHub.getState().accounts;
    const wanted = get().account ?? useGitHubIssues.getState().account;
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0]?.id ?? null;
    if (!account) return set({ account: null, lists: null });
    if (account !== get().account) set({ account, owners: defaultOwners(account), lists: null });
    await get().reload();
  },

  async setAccount(account) {
    if (account === get().account) return;
    set({ account, owners: defaultOwners(account), lists: null });
    await get().reload();
  },

  async reload() {
    const { account, owners } = get();
    const mine = ++request;
    set({ loading: true, error: null });
    try {
      const read = await githubRead<PullRequestLists>(
        'pull_request_lists',
        pullListsInput(account, owners),
      );
      if (mine !== request) return;
      set({ lists: read.value, offline: read.offline, fetchedAt: read.fetchedAt, loading: false });
    } catch (error) {
      if (mine === request) set({ error, loading: false });
    }
  },

  setList(list) {
    set({ list });
  },

  async setOwners(owners) {
    const clean = cleanOwners(owners);
    const { account } = get();
    if (account) rememberOwners(account, clean);
    set({ owners: clean });
    await get().reload();
  },

  setSearch(search) {
    set({ search });
  },
}));
