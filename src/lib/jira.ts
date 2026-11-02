import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';
import { BackendError } from './backend/errors';
import {
  jiraKeyFromUrl,
  parseJiraKey,
  urlBelongsTo,
  type JiraBoard,
  type JiraBoardInfo,
  type JiraConfig,
  type JiraFilter,
  type JiraIssue,
  type JiraIssueList,
  type JiraSite,
  type JiraTestResult,
} from '@bestiaire/connectors';

// Types et règles du connecteur : kit du Bestiaire (`@bestiaire/connectors`, miroir du crate
// `bestiaire-connectors`, docs/ARCHITECTURE.md). Ce module garde ce qui est propre à Notylus :
// l'état partagé, le collage dans l'éditeur, les demandes groupées.
export {
  atlassianDate as jiraDate,
  compactIssue,
  jiraKeyFromUrl,
  MY_ISSUES_JQL,
  parseJiraKey,
  suggestDeployment,
  urlBelongsTo,
} from '@bestiaire/connectors';
export type {
  AtlassianAuth as JiraAuth,
  Deployment as JiraDeployment,
  JiraBoard,
  JiraBoardInfo,
  JiraConfig,
  JiraFilter,
  JiraIssue,
  JiraIssueList,
  JiraSite,
  JiraTestResult,
} from '@bestiaire/connectors';

interface JiraState {
  /** Connecteur disponible (application) et activé. */
  enabled: boolean;
  sites: JiraSite[];
  loaded: boolean;
  load: () => Promise<void>;
  saveSites: (sites: JiraSite[]) => Promise<void>;
}

/** État du connecteur, partagé par l'éditeur (collage, commande « / ») et les réglages. */
export const useJira = create<JiraState>((set) => ({
  enabled: false,
  sites: [],
  loaded: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<JiraConfig>('jira'),
    ]);
    set({
      enabled: connectors.some((c) => c.id === 'jira' && c.enabled),
      sites: config?.sites ?? [],
      loaded: true,
    });
  },
  async saveSites(sites) {
    const config = await setConnectorConfig<JiraConfig>('jira', { sites });
    set({ sites: config?.sites ?? [] });
  },
}));

/** Jira utilisable dans l'éditeur : application, connecteur activé et au moins un site. */
export const jiraReady = () => {
  const { enabled, sites } = useJira.getState();
  return enabled && sites.length > 0;
};

/**
 * Référence Jira reconnue dans un texte collé : adresse d'un ticket d'un site configuré,
 * ou clé seule (`PROJ-123`). `null` sinon, ou si Jira n'est pas prêt.
 */
export function jiraReferenceIn(text: string): string | null {
  if (!jiraReady()) return null;
  const trimmed = text.trim();
  const key = parseJiraKey(trimmed);
  if (key) return key;
  try {
    const url = new URL(trimmed);
    const sites = useJira.getState().sites;
    return jiraKeyFromUrl(url) && sites.some((s) => urlBelongsTo(url, s.baseUrl)) ? trimmed : null;
  } catch {
    return null;
  }
}

export const resolveJira = (reference: string, siteId?: string | null) =>
  invokeConnector<JiraIssue>('jira', 'resolve', { reference, siteId: siteId ?? undefined });

/** Tickets d'un même site en une requête JQL `key in (…)` ; les introuvables sont omis. */
export const getJiraIssues = (keys: string[], siteId?: string | null) =>
  invokeConnector<JiraIssue[]>('jira', 'get_issues', { keys, siteId: siteId ?? undefined });

/** Délai pendant lequel les demandes de tickets sont regroupées (montage d'une page). */
const BATCH_DELAY = 40;

interface Waiter {
  resolve: (issue: JiraIssue) => void;
  reject: (error: unknown) => void;
}

/** Demandes en attente : site (`''` pour le site par défaut) → clé → appelants. */
const pending = new Map<string, Map<string, Waiter[]>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushJiraBatch() {
  flushTimer = null;
  const batches = [...pending];
  pending.clear();
  for (const [siteId, waiters] of batches) {
    getJiraIssues([...waiters.keys()], siteId || null).then(
      (issues) => {
        const found = new Map(issues.map((issue) => [issue.key, issue]));
        for (const [key, list] of waiters) {
          const issue = found.get(key);
          for (const waiter of list) {
            if (issue) waiter.resolve(issue);
            else waiter.reject(new BackendError('connectorIssueNotFound', key));
          }
        }
      },
      (error) => waiters.forEach((list) => list.forEach((waiter) => waiter.reject(error))),
    );
  }
}

/**
 * Un ticket par sa clé. Les demandes faites dans le même instant (tous les blocs d'une page qui
 * se montent, « Rafraîchir les tickets de la page ») partent en une seule requête par site.
 */
export function fetchJiraIssue(key: string, siteId?: string | null): Promise<JiraIssue> {
  return new Promise((resolve, reject) => {
    const site = siteId ?? '';
    const waiters = pending.get(site) ?? new Map<string, Waiter[]>();
    pending.set(site, waiters);
    waiters.set(key, [...(waiters.get(key) ?? []), { resolve, reject }]);
    flushTimer ??= setTimeout(flushJiraBatch, BATCH_DELAY);
  });
}

export const searchJira = (query: string, siteId?: string | null, limit = 8) =>
  invokeConnector<JiraIssue[]>('jira', 'search', { query, siteId: siteId ?? undefined, limit });

export const testJira = (siteId: string) =>
  invokeConnector<JiraTestResult>('jira', 'test', { siteId });

// --- Listes, filtres, tableaux et mentions -------------------------------------------------

/** Plafond par défaut d'une liste (chargée par pages de 100 par le connecteur). */
export const LIST_LIMIT = 500;

export const queryJira = (
  source: { jql?: string; filterId?: string },
  siteId?: string | null,
  limit = LIST_LIMIT,
) =>
  invokeConnector<JiraIssueList>('jira', 'query', {
    ...source,
    siteId: siteId ?? undefined,
    limit,
  });

export const jiraFilters = (siteId?: string | null) =>
  invokeConnector<JiraFilter[]>('jira', 'filters', { siteId: siteId ?? undefined });

export const jiraBoards = (project: string, siteId?: string | null) =>
  invokeConnector<JiraBoardInfo[]>('jira', 'boards', {
    project: project.trim() || undefined,
    siteId: siteId ?? undefined,
  });

export const jiraBoard = (boardId: number, siteId?: string | null) =>
  invokeConnector<JiraBoard>('jira', 'board', { boardId, siteId: siteId ?? undefined });

/** Tickets en cours où l'utilisateur est mentionné (lecture seule). */
export const jiraMentions = (siteId?: string | null) =>
  invokeConnector<JiraIssue[]>('jira', 'mentions', { siteId: siteId ?? undefined });
