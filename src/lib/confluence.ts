import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';
import { t } from '@/i18n';
import { BackendError } from './backend/errors';
import {
  isConfluencePageUrl,
  urlBelongsTo,
  type ConfluenceConfig,
  type ConfluencePage,
  type ConfluencePageList,
  type ConfluenceSite,
} from '@bestiaire/connectors';

// Types et adresses du connecteur : kit du Bestiaire (`@bestiaire/connectors`, miroir du crate
// `bestiaire-connectors`). Les sites ont les mêmes formes d'identifiants que Jira (compte
// Atlassian) ; un site peut reprendre le jeton d'un site Jira de même hôte (`tokenFrom`).
export { isConfluencePageUrl, parseConfluenceId } from '@bestiaire/connectors';
export type {
  AtlassianAuth as ConfluenceAuth,
  ConfluenceConfig,
  ConfluencePage,
  ConfluencePageList,
  ConfluenceSite,
  Deployment as ConfluenceDeployment,
} from '@bestiaire/connectors';

/** Listes proposées par le bloc « Pages Confluence ». */
export type ConfluenceListKind = 'favourites' | 'watched';

/** Titre de chaque liste, lu dans la langue courante à chaque accès (accesseurs). */
export const LIST_TITLES: Readonly<Record<ConfluenceListKind, string>> = {
  get favourites() {
    return t('confluence.list.favourites');
  },
  get watched() {
    return t('confluence.list.watched');
  },
};

/** Plafond par défaut d'une liste (chargée par pages de 100 par le connecteur). */
export const LIST_LIMIT = 500;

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
            else waiter.reject(new BackendError('connectorPageNotFound', id));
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
export type ConfluenceChange = ConfluencePage;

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
