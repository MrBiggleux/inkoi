import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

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

export const searchJira = (query: string, siteId?: string | null, limit = 8) =>
  invokeConnector<JiraIssue[]>('jira', 'search', { query, siteId: siteId ?? undefined, limit });

export const testJira = (siteId: string) =>
  invokeConnector<{
    serverTitle: string | null;
    version: string | null;
    deploymentType: string | null;
    user: string | null;
  }>('jira', 'test', { siteId });
