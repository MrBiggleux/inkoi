import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';
import { BackendError } from './backend/errors';
import { urlBelongsTo, type JiraAuth, type JiraDeployment } from './jira';

// Miroir des types du connecteur Rust `notylus-connectors::confluence` (sérialisés en camelCase).
// Les sites ont les mêmes formes d'identifiants que Jira (compte Atlassian).

export type ConfluenceDeployment = JiraDeployment;
export type ConfluenceAuth = JiraAuth;

export interface ConfluenceSite {
  id: string;
  name: string;
  /** Adresse du site, sans `/wiki` sur Cloud. */
  baseUrl: string;
  deployment: ConfluenceDeployment;
  auth: ConfluenceAuth;
  /**
   * À l'enregistrement seulement : identifiant d'un site Jira de même adresse dont le jeton est
   * repris. Le cœur le lit au trousseau et retire ce champ ; l'interface ne voit jamais le jeton.
   */
  tokenFrom?: string;
}

export interface ConfluenceConfig {
  sites: ConfluenceSite[];
}

export interface ConfluencePage {
  id: string;
  siteId: string;
  siteName: string;
  url: string;
  title: string;
  /** `page` ou `blogpost`. */
  kind: 'page' | 'blogpost' | string;
  space: { key: string; name: string | null } | null;
  /** Auteur de la dernière modification. */
  author: string | null;
  /** Date de la dernière modification (ISO 8601). */
  modified: string | null;
  version: number | null;
}

export interface ConfluencePageList {
  pages: ConfluencePage[];
  /** Il restait des pages au-delà du plafond demandé. */
  truncated: boolean;
}

/** Listes proposées par le bloc « Pages Confluence ». */
export type ConfluenceListKind = 'favourites' | 'watched';

export const LIST_TITLES: Record<ConfluenceListKind, string> = {
  favourites: 'Pages Confluence favorites',
  watched: 'Pages Confluence suivies',
};

/** Plafond par défaut d'une liste (chargée par pages de 100 par le connecteur). */
export const LIST_LIMIT = 500;

/** Identifiant de page seul (`123456`). Même règle que le connecteur Rust. */
export const parseConfluenceId = (input: string): string | null =>
  /^\d+$/.test(input.trim()) ? input.trim() : null;

/**
 * Adresse d'une page Confluence : `…/pages/123`, `…/pages/edit-v2/123`, `…/blog/a/m/j/123`,
 * `?pageId=123` ou `/display/ESPACE/Titre`. Même reconnaissance que `refs.rs`.
 */
export function isConfluencePageUrl(url: URL): boolean {
  if (/^\d+$/.test(url.searchParams.get('pageId') ?? '')) return true;
  const segments = url.pathname.split('/');
  const at = (name: string) => segments.indexOf(name);
  const pages = at('pages');
  if (pages >= 0) return segments.slice(pages + 1, pages + 3).some((s) => /^\d+$/.test(s));
  const blog = at('blog');
  if (blog >= 0) return /^\d+$/.test(segments[blog + 4] ?? '');
  const display = at('display');
  return display >= 0 && !!segments[display + 1] && !!segments[display + 2];
}

interface ConfluenceState {
  /** Connecteur disponible (application ou démo) et activé. */
  enabled: boolean;
  sites: ConfluenceSite[];
  loaded: boolean;
  load: () => Promise<void>;
  saveSites: (sites: ConfluenceSite[]) => Promise<void>;
}

/** État du connecteur, partagé par l'éditeur (collage, commande « / ») et les réglages. */
export const useConfluence = create<ConfluenceState>((set) => ({
  enabled: false,
  sites: [],
  loaded: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<ConfluenceConfig>('confluence'),
    ]);
    set({
      enabled: connectors.some((c) => c.id === 'confluence' && c.enabled),
      sites: config?.sites ?? [],
      loaded: true,
    });
  },
  async saveSites(sites) {
    const config = await setConnectorConfig<ConfluenceConfig>('confluence', { sites });
    set({ sites: config?.sites ?? [] });
  },
}));

/** Confluence utilisable dans l'éditeur : connecteur activé et au moins un site. */
export const confluenceReady = () => {
  const { enabled, sites } = useConfluence.getState();
  return enabled && sites.length > 0;
};

/** Adresse de page d'un site Confluence configuré, collée dans l'éditeur ; `null` sinon. */
export function confluenceReferenceIn(text: string): string | null {
  if (!confluenceReady()) return null;
  const trimmed = text.trim();
  try {
    const url = new URL(trimmed);
    const sites = useConfluence.getState().sites;
    return isConfluencePageUrl(url) && sites.some((s) => urlBelongsTo(url, s.baseUrl))
      ? trimmed
      : null;
  } catch {
    return null;
  }
}

export const confluenceList = (
  kind: ConfluenceListKind,
  siteId?: string | null,
  limit = LIST_LIMIT,
) =>
  invokeConnector<ConfluencePageList>('confluence', kind, { siteId: siteId ?? undefined, limit });

export const resolveConfluence = (reference: string, siteId?: string | null) =>
  invokeConnector<ConfluencePage>('confluence', 'resolve', {
    reference,
    siteId: siteId ?? undefined,
  });

/** Pages d'un même site en une requête CQL `id in (…)` ; les introuvables sont omises. */
export const getConfluencePages = (ids: string[], siteId?: string | null) =>
  invokeConnector<ConfluencePage[]>('confluence', 'get_pages', {
    ids,
    siteId: siteId ?? undefined,
  });

export const testConfluence = (siteId: string) =>
  invokeConnector<{ user: string | null }>('confluence', 'test', { siteId });

/** Délai pendant lequel les demandes de pages sont regroupées (montage d'une page Notylus). */
const BATCH_DELAY = 40;

interface Waiter {
  resolve: (page: ConfluencePage) => void;
  reject: (error: unknown) => void;
}

/** Demandes en attente : site → identifiant → appelants. */
const pending = new Map<string, Map<string, Waiter[]>>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flush() {
  flushTimer = null;
  const batches = [...pending];
  pending.clear();
  for (const [siteId, waiters] of batches) {
    getConfluencePages([...waiters.keys()], siteId || null).then(
      (pages) => {
        const found = new Map(pages.map((page) => [page.id, page]));
        for (const [id, list] of waiters) {
          const page = found.get(id);
          for (const waiter of list) {
            if (page) waiter.resolve(page);
            else
              waiter.reject(
                new BackendError(
                  'connectorFailed',
                  'confluence',
                  'page introuvable ou invisible pour ce compte',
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
 * Une page par son identifiant. Les cartes qui se montent ensemble partent en une seule
 * requête par site, comme les tickets Jira (`fetchJiraIssue`).
 */
export function fetchConfluencePage(id: string, siteId?: string | null): Promise<ConfluencePage> {
  return new Promise((resolve, reject) => {
    const site = siteId ?? '';
    const waiters = pending.get(site) ?? new Map<string, Waiter[]>();
    pending.set(site, waiters);
    waiters.set(id, [...(waiters.get(id) ?? []), { resolve, reject }]);
    flushTimer ??= setTimeout(flush, BATCH_DELAY);
  });
}

/** Hôte d'une adresse (sans le schéma), pour comparer un site Confluence à un site Jira. */
export function hostOf(baseUrl: string): string | null {
  try {
    return new URL(/:\/\//.test(baseUrl) ? baseUrl : `https://${baseUrl}`).host.toLowerCase();
  } catch {
    return null;
  }
}

// --- Suivi des pages (#193) ---------------------------------------------------------------

/** Page relue par l'interrogation du suivi : `byMe` si l'utilisateur l'a modifiée lui-même. */
export type ConfluenceChange = ConfluencePage & { byMe?: boolean };

/**
 * Dernière version de pages suivies d'un site, en une requête CQL `id in (…)` ; `since`
 * (AAAA-MM-JJ) limite aux pages modifiées depuis ce jour.
 */
export const confluenceChanges = (ids: string[], siteId: string, since?: string | null) =>
  invokeConnector<ConfluenceChange[]>('confluence', 'changes', {
    ids,
    siteId,
    since: since ?? undefined,
  });

/** Ajoute ou retire l'utilisateur des observateurs de la page dans Confluence (écriture). */
export const setConfluenceWatching = (id: string, siteId: string, watching: boolean) =>
  invokeConnector<{ watching: boolean }>('confluence', watching ? 'watch' : 'unwatch', {
    id,
    siteId,
  });
