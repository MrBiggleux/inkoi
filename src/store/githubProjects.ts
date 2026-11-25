import { create } from 'zustand';
import type { ProjectBoard, ProjectSummary } from '@bestiaire/connectors';
import {
  applyMove,
  defaultColumnField,
  mergeProjects,
  moveInput,
  rememberedLayout,
  rememberedProject,
  rememberLayout,
  rememberProject,
  type ProjectLayout,
} from '@/features/github/projectsModel';
import { githubRead, githubWrite, useGitHub } from '@/lib/github';
import { useGitHubIssues } from './githubIssues';

/**
 * Tableau GitHub Projects (C3.5) : projets du compte, de ses organisations et du dépôt ouvert
 * dans les issues, tableau du projet choisi, vue enregistrée, disposition et champ des colonnes.
 * Lectures gardées et écritures en file (C3.2) : hors ligne, le dernier tableau lu reste affiché
 * et un déplacement attend le retour du réseau.
 */
interface ProjectsState {
  account: string | null;
  projects: ProjectSummary[];
  projectsLoading: boolean;
  projectsError: unknown;
  projectId: string | null;
  board: ProjectBoard | null;
  offline: boolean;
  fetchedAt: string | null;
  loading: boolean;
  error: unknown;
  /** Vue enregistrée choisie (`null` : réglages libres). */
  viewId: string | null;
  layout: ProjectLayout;
  columnField: string | null;
  /** Filtre façon GitHub (celui de la vue, modifiable). */
  filter: string;
  open: () => Promise<void>;
  setAccount: (account: string) => Promise<void>;
  loadProjects: () => Promise<void>;
  selectProject: (projectId: string) => Promise<void>;
  reload: () => Promise<void>;
  selectView: (viewId: string | null) => void;
  setLayout: (layout: ProjectLayout) => void;
  setColumnField: (fieldId: string) => void;
  setFilter: (filter: string) => void;
  /** Change la colonne d'un élément ; `true` s'il attend le réseau. */
  move: (itemId: string, fieldId: string, value: string | null) => Promise<boolean>;
  /** Ajoute une issue (identifiant global) au projet ; `true` si l'ajout attend le réseau. */
  add: (contentId: string) => Promise<boolean>;
}

const accountInput = (account: string | null) => (account ? { accountId: account } : {});

/** Lecture du tableau la plus récente : une réponse plus ancienne arrivée après est ignorée. */
let boardRequest = 0;

export const useGitHubProjects = create<ProjectsState>((set, get) => ({
  account: null,
  projects: [],
  projectsLoading: false,
  projectsError: null,
  projectId: null,
  board: null,
  offline: false,
  fetchedAt: null,
  loading: false,
  error: null,
  viewId: null,
  layout: rememberedLayout(),
  columnField: null,
  filter: '',

  async open() {
    const github = useGitHub.getState();
    if (!github.loaded) await github.load();
    const accounts = useGitHub.getState().accounts;
    const wanted = get().account ?? useGitHubIssues.getState().account;
    const account = accounts.find((a) => a.id === wanted)?.id ?? accounts[0]?.id ?? null;
    if (!account) return set({ account: null, projects: [], board: null });
    if (account !== get().account) set({ account, projectId: rememberedProject(account) });
    await Promise.all([get().loadProjects(), get().projectId ? get().reload() : null]);
  },

  async setAccount(account) {
    if (account === get().account) return;
    set({
      account,
      projects: [],
      projectId: rememberedProject(account),
      board: null,
      viewId: null,
      filter: '',
    });
    await Promise.all([get().loadProjects(), get().projectId ? get().reload() : null]);
  },

  async loadProjects() {
    const { account } = get();
    set({ projectsLoading: true, projectsError: null });
    const issues = useGitHubIssues.getState();
    const repo = issues.account === account ? issues.repo : null;
    try {
      // Projets du compte et de ses organisations, et ceux du dépôt ouvert dans les issues.
      const [mine, ofRepo] = await Promise.all([
        githubRead<ProjectSummary[]>('account_projects', accountInput(account)),
        repo
          ? githubRead<ProjectSummary[]>('projects', { ...accountInput(account), repo }).catch(
              () => null,
            )
          : null,
      ]);
      if (get().account !== account) return;
      set({
        projects: mergeProjects(ofRepo?.value ?? [], mine.value),
        projectsLoading: false,
      });
    } catch (error) {
      if (get().account === account) set({ projectsError: error, projectsLoading: false });
    }
  },

  async selectProject(projectId) {
    const { account } = get();
    if (account) rememberProject(account, projectId);
    set({ projectId, board: null, viewId: null, columnField: null, filter: '' });
    await get().reload();
  },

  async reload() {
    const { account, projectId } = get();
    if (!projectId) return;
    const request = ++boardRequest;
    set({ loading: true, error: null });
    try {
      const read = await githubRead<ProjectBoard>('project_board', {
        ...accountInput(account),
        projectId,
      });
      if (request !== boardRequest) return;
      const board = read.value;
      const first = get().board === null;
      // Premier affichage : la première vue enregistrée du projet donne la disposition.
      const view = first ? (board.views?.[0] ?? null) : null;
      set({
        board,
        offline: read.offline,
        fetchedAt: read.fetchedAt,
        loading: false,
        ...(view
          ? {
              viewId: view.id,
              layout: view.layout === 'board' ? 'board' : 'table',
              filter: view.filter ?? '',
            }
          : {}),
        columnField:
          first || !board.fields.some((f) => f.id === get().columnField)
            ? defaultColumnField(board, view)
            : get().columnField,
      });
    } catch (error) {
      if (request === boardRequest) set({ error, loading: false });
    }
  },

  selectView(viewId) {
    const { board } = get();
    const view = board?.views?.find((v) => v.id === viewId) ?? null;
    if (!board || !view) return set({ viewId: null, filter: '' });
    set({
      viewId,
      layout: view.layout === 'board' ? 'board' : 'table',
      columnField: defaultColumnField(board, view),
      filter: view.filter ?? '',
    });
  },

  setLayout(layout) {
    rememberLayout(layout);
    set({ layout, viewId: null });
  },

  setColumnField(columnField) {
    set({ columnField, viewId: null });
  },

  setFilter(filter) {
    set({ filter });
  },

  async move(itemId, fieldId, value) {
    const { board, account } = get();
    if (!board) return false;
    const before = board;
    // Affiché tout de suite ; remis comme avant si GitHub refuse.
    set({ board: applyMove(board, itemId, fieldId, value) });
    try {
      const input = { ...accountInput(account), ...moveInput(board, itemId, fieldId, value) };
      const { queued } = await githubWrite('move_project_item', input);
      return !!queued;
    } catch (error) {
      if (get().board?.project.id === before.project.id) set({ board: before });
      throw error;
    }
  },

  async add(contentId) {
    const { board, account } = get();
    if (!board) return false;
    const { queued } = await githubWrite('add_to_project', {
      ...accountInput(account),
      projectId: board.project.id,
      contentId,
    });
    if (!queued) await get().reload();
    return !!queued;
  },
}));

/** Erreur de portée manquante (`read:project`) : la vue l'explique au lieu d'un message brut. */
export const isMissingScope = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === 'connectorMissingScope';
