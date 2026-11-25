import { create } from 'zustand';
import type {
  Issue,
  IssueComment,
  IssueDetail,
  IssueList,
  IssueMeta,
  NewIssue,
  Repository,
  RepositoryList,
} from '@bestiaire/connectors';
import {
  applyDetailPatch,
  DEFAULT_FILTERS,
  issueQuery,
  milestonesOf,
  remember,
  rememberedAccount,
  rememberedRepo,
  replaceIssue,
  type IssueFilters,
  type IssuePatch,
} from '@/features/github/issuesModel';
import { githubRead, githubWrite, issueBase, useGitHub } from '@/lib/github';
import type { OutboxItem } from '@/lib/types';

/**
 * Issues GitHub (C3.3) : dépôt choisi, filtres, liste (jusqu'à 1 000), issue ouverte et ses
 * modifications. Lectures et écritures passent par `githubRead` / `githubWrite` : sans réseau,
 * la liste et le détail viennent du cache et les modifications attendent dans la file (C3.2).
 */
interface IssuesState {
  account: string | null;
  repo: string | null;
  filters: IssueFilters;
  items: Issue[];
  total: number;
  /** Réponse du cache, faute de réseau, et sa date. */
  offline: boolean;
  fetchedAt: string | null;
  loading: boolean;
  error: unknown;
  /** Jalons vus dans ce dépôt (le kit ne les liste pas). */
  milestones: string[];
  meta: IssueMeta | null;
  repos: Repository[];
  selected: number | null;
  detail: IssueDetail | null;
  detailOffline: boolean;
  detailLoading: boolean;
  detailError: unknown;

  /** Ouvre la vue : compte et dépôt retenus, puis la liste. */
  open: () => Promise<void>;
  setAccount: (account: string) => Promise<void>;
  setRepo: (repo: string) => Promise<void>;
  setFilters: (patch: Partial<IssueFilters>) => void;
  reload: () => Promise<void>;
  select: (number: number | null) => Promise<void>;
  /** Ouvre une issue d'un compte et d'un dépôt donnés (bloc d'issue de l'éditeur). */
  reveal: (account: string, repo: string, number: number) => Promise<void>;
  /** Modifie l'issue ouverte ; rend l'élément mis en attente faute de réseau. */
  update: (patch: IssuePatch) => Promise<OutboxItem | null>;
  comment: (body: string) => Promise<OutboxItem | null>;
  create: (issue: NewIssue) => Promise<{ issue: Issue | null; queued: OutboxItem | null }>;
}

// Les réponses d'une demande dépassée (filtre changé entre-temps) sont ignorées.
let listRequest = 0;
let detailRequest = 0;

const accountInput = (account: string | null) => (account ? { accountId: account } : {});

/** Commentaire affiché en attente du réseau (identifiant `pending:<file>`). */
export const isPendingComment = (comment: IssueComment) => comment.id.startsWith('pending:');

export const useGitHubIssues = create<IssuesState>((set, get) => ({
  account: null,
  repo: null,
  filters: DEFAULT_FILTERS,
  items: [],
  total: 0,
  offline: false,
  fetchedAt: null,
  loading: false,
  error: null,
  milestones: [],
  meta: null,
  repos: [],
  selected: null,
  detail: null,
  detailOffline: false,
  detailLoading: false,
  detailError: null,

  async open() {
    const github = useGitHub.getState();
    if (!github.loaded) await github.load();
    const accounts = useGitHub.getState().accounts;
    const wanted = get().account ?? rememberedAccount();
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0]?.id ?? null;
    if (!account) return set({ account: null, repo: null, items: [], total: 0 });
    const repo = get().account === account ? get().repo : rememberedRepo(account);
    set({ account, repo });
    void loadRepos(account);
    if (repo) await Promise.all([get().reload(), loadMeta()]);
  },

  async setAccount(account) {
    if (account === get().account) return;
    set({
      account,
      repo: rememberedRepo(account),
      items: [],
      total: 0,
      repos: [],
      selected: null,
      detail: null,
    });
    void loadRepos(account);
    if (get().repo) await Promise.all([get().reload(), loadMeta()]);
  },

  async setRepo(repo) {
    const { account } = get();
    if (account) remember(account, repo);
    set({
      repo,
      filters: { ...DEFAULT_FILTERS, state: get().filters.state },
      items: [],
      total: 0,
      milestones: [],
      meta: null,
      selected: null,
      detail: null,
    });
    await Promise.all([get().reload(), loadMeta()]);
  },

  setFilters(patch) {
    set({ filters: { ...get().filters, ...patch } });
    void get().reload();
  },

  async reload() {
    const { account, repo, filters } = get();
    if (!repo) return;
    const request = ++listRequest;
    set({ loading: true, error: null });
    try {
      const read = await githubRead<IssueList>('issues', issueQuery(account, repo, filters));
      if (request !== listRequest) return;
      set({
        items: read.value.items,
        total: read.value.total,
        offline: read.offline,
        fetchedAt: read.fetchedAt,
        milestones: milestonesOf(read.value.items, get().milestones),
        loading: false,
      });
    } catch (error) {
      if (request === listRequest) set({ error, loading: false });
    }
  },

  async reveal(account, repo, number) {
    remember(account, repo);
    if (get().account !== account || get().repo !== repo)
      set({
        account,
        repo,
        filters: { ...DEFAULT_FILTERS, state: get().filters.state },
        items: [],
        total: 0,
        milestones: [],
        meta: null,
        selected: null,
        detail: null,
      });
    await get().select(number);
  },

  async select(number) {
    const { account, repo } = get();
    const request = ++detailRequest;
    if (number === null || !repo) return set({ selected: null, detail: null });
    set({ selected: number, detailLoading: true, detailError: null });
    try {
      const read = await githubRead<IssueDetail>('issue', {
        ...accountInput(account),
        repo,
        number,
      });
      if (request !== detailRequest) return;
      set({ detail: read.value, detailOffline: read.offline, detailLoading: false });
    } catch (detailError) {
      if (request === detailRequest) set({ detail: null, detailError, detailLoading: false });
    }
  },

  async update(patch) {
    const { account, repo, detail, meta } = get();
    if (!repo || !detail) return null;
    const number = detail.issue.number;
    const result = await githubWrite<Issue>(
      'update_issue',
      { ...accountInput(account), repo, number, ...patch },
      issueBase(detail),
    );
    // Affichée tout de suite, réponse de GitHub ou non (file hors ligne).
    const after = applyDetailPatch(detail, patch, meta);
    const issue = result.value ?? after.issue;
    if (get().detail?.issue.number === number) set({ detail: { ...after, issue } });
    set({ items: replaceIssue(get().items, issue) });
    return result.queued;
  },

  async comment(body) {
    const { account, repo, detail } = get();
    if (!repo || !detail) return null;
    const number = detail.issue.number;
    const result = await githubWrite<IssueComment>('comment_issue', {
      ...accountInput(account),
      repo,
      number,
      body,
    });
    const comment: IssueComment = result.value ?? {
      id: `pending:${result.queued?.id ?? Date.now()}`,
      author: get().meta?.viewer ? { login: get().meta!.viewer!, avatarUrl: null } : null,
      body,
      url: detail.issue.url,
      createdAt: Math.floor(Date.now() / 1000),
    };
    const current = get().detail;
    if (current?.issue.number === number) {
      const issue = { ...current.issue, comments: current.issue.comments + 1 };
      set({
        detail: { ...current, issue, comments: [...current.comments, comment] },
        items: replaceIssue(get().items, issue),
      });
    }
    return result.queued;
  },

  async create(input) {
    const { account, repo } = get();
    if (!repo) return { issue: null, queued: null };
    const result = await githubWrite<Issue>('create_issue', {
      ...accountInput(account),
      repo,
      ...input,
    });
    if (result.value) {
      set({ items: [result.value, ...get().items], total: get().total + 1 });
      void get().select(result.value.number);
    }
    return { issue: result.value, queued: result.queued };
  },
}));

/** Dépôts du compte (Combobox du choix de dépôt) : en arrière-plan, cache compris. */
async function loadRepos(account: string) {
  try {
    const read = await githubRead<RepositoryList>('repositories', { accountId: account });
    if (useGitHubIssues.getState().account === account) {
      useGitHubIssues.setState({ repos: read.value.items });
    }
  } catch {
    // Sans réseau ni cache : le dépôt se tape à la main.
  }
}

/** Étiquettes et personnes du dépôt (filtres, choix dans le détail). */
async function loadMeta() {
  const { account, repo } = useGitHubIssues.getState();
  if (!repo) return;
  try {
    const read = await githubRead<IssueMeta>('issue_meta', { ...accountInput(account), repo });
    if (useGitHubIssues.getState().repo === repo) useGitHubIssues.setState({ meta: read.value });
  } catch {
    // Les filtres d'étiquettes et de personnes restent vides.
  }
}
