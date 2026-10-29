import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';
import { BackendError } from './backend/errors';

// Miroir des types du connecteur Rust `notylus-connectors::jira` (sérialisés en camelCase).

export type JiraDeployment = 'cloud' | 'server';

export type JiraAuth =
  | { type: 'none' }
  /** Cloud : e-mail + jeton d'API ; auto-hébergé : identifiant + mot de passe. */
  | { type: 'basic'; username: string; token: string; hasToken?: boolean }
  /** Auto-hébergé : jeton d'accès personnel. */
  | { type: 'bearer'; token: string; hasToken?: boolean };

export interface JiraSite {
  id: string;
  name: string;
  baseUrl: string;
  deployment: JiraDeployment;
  auth: JiraAuth;
  defaultProject?: string | null;
}

export interface JiraConfig {
  sites: JiraSite[];
}

export interface JiraIssue {
  key: string;
  siteId: string;
  siteName: string;
  url: string;
  summary: string;
  status: { name: string; category: 'new' | 'indeterminate' | 'done' | string } | null;
  issueType: { name: string; iconUrl: string | null } | null;
  priority: { name: string; iconUrl: string | null } | null;
  assignee: { name: string; avatarUrl: string | null } | null;
  reporter: { name: string; avatarUrl: string | null } | null;
  project: string | null;
  created: string | null;
  updated: string | null;
  dueDate: string | null;
  resolution: string | null;
  labels: string[];
  description: string | null;
}

/** Clé de ticket (`PROJ-123`) en majuscules, ou `null`. Même règle que le connecteur Rust. */
export function parseJiraKey(input: string): string | null {
  const key = input.trim().toUpperCase();
  return /^[A-Z][A-Z0-9_]*-\d+$/.test(key) ? key : null;
}

/** Clé désignée par une adresse Jira : `/browse/KEY`, `?selectedIssue=KEY`, `/issues/KEY`. */
export function jiraKeyFromUrl(url: URL): string | null {
  const selected = url.searchParams.get('selectedIssue');
  if (selected && parseJiraKey(selected)) return parseJiraKey(selected);
  const segments = url.pathname.split('/');
  for (let i = 0; i < segments.length - 1; i++) {
    if (['browse', 'issues', 'issue'].includes(segments[i])) {
      const key = parseJiraKey(segments[i + 1]);
      if (key) return key;
    }
  }
  return null;
}

/** L'adresse appartient au site : même hôte et même début de chemin. */
export function urlBelongsTo(url: URL, baseUrl: string): boolean {
  try {
    const base = new URL(baseUrl);
    return (
      url.host.toLowerCase() === base.host.toLowerCase() &&
      url.pathname.startsWith(base.pathname.replace(/\/$/, ''))
    );
  } catch {
    return false;
  }
}

/** `*.atlassian.net` et `*.jira.com` sont des sites Cloud ; le reste est auto-hébergé. */
export function guessDeployment(baseUrl: string): JiraDeployment {
  try {
    const host = new URL(/:\/\//.test(baseUrl) ? baseUrl : `https://${baseUrl}`).hostname;
    return /\.(atlassian\.net|jira\.com)$/i.test(host) ? 'cloud' : 'server';
  } catch {
    return 'cloud';
  }
}

/** Date Jira (`2015-09-17T06:00:01.025+0000`) en ISO standard, lisible par tous les moteurs. */
export const jiraDate = (value: string) => value.replace(/([+-]\d\d)(\d\d)$/, '$1:$2');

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
            else
              waiter.reject(
                new BackendError(
                  'connectorFailed',
                  'jira',
                  `ticket ${key} introuvable ou invisible pour ce compte`,
                ),
              );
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
  invokeConnector<{
    serverTitle: string | null;
    version: string | null;
    deploymentType: string | null;
    user: string | null;
  }>('jira', 'test', { siteId });

// --- Listes, filtres, tableaux et mentions -------------------------------------------------

/** Requête de « Mes tickets Jira » : assignés à l'utilisateur, non terminés. */
export const MY_ISSUES_JQL =
  'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';

/** Plafond par défaut d'une liste (chargée par pages de 100 par le connecteur). */
export const LIST_LIMIT = 500;

export interface JiraFilter {
  id: string;
  name: string;
  jql: string | null;
  favourite: boolean;
  owner: string | null;
}

export interface JiraIssueList {
  issues: JiraIssue[];
  /** Il restait des tickets au-delà du plafond demandé. */
  truncated: boolean;
}

export interface JiraBoardInfo {
  id: number;
  name: string;
  kind: 'scrum' | 'kanban' | 'simple' | string;
  project: string | null;
}

export interface JiraBoard {
  id: number;
  name: string;
  kind: JiraBoardInfo['kind'];
  sprint: { id: number; name: string; endDate: string | null } | null;
  columns: { name: string; issues: JiraIssue[] }[];
  truncated: boolean;
}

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

/**
 * Ticket réduit à ce qu'affichent les listes et tableaux, pour garder le document léger
 * quand il garde en cache des centaines de tickets (affichage hors ligne, exports).
 */
export function compactIssue(issue: JiraIssue): JiraIssue {
  return {
    ...issue,
    issueType: issue.issueType && { name: issue.issueType.name, iconUrl: null },
    priority: issue.priority && { name: issue.priority.name, iconUrl: null },
    reporter: null,
    created: null,
    resolution: null,
    labels: [],
    description: null,
  };
}
