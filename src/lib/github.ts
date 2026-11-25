import { create } from 'zustand';
import type {
  AccountCheck,
  DeviceLogin,
  DeviceLoginResult,
  GitHubAccount,
  GitHubConfig,
  IssueDetail,
} from '@bestiaire/connectors';
import { t } from '@/i18n';
import { toast } from '@/store/toasts';
import { backend } from './backend';
import type { FlushReport, GitHubWrite, OutboxChoice, OutboxItem } from './types';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

// Types du connecteur : kit du Bestiaire (`@bestiaire/connectors`, miroir du crate
// `bestiaire-connectors`, module `github`, repris de Gitsune). Ce module garde ce qui est propre
// à Inkoi : l'état partagé, les portées voulues et l'adresse de création d'un jeton.
export type {
  AccountCheck,
  DeviceLogin,
  DeviceLoginResult,
  GitHubAccount,
  GitHubAuth,
  GitHubConfig,
  TokenKind,
} from '@bestiaire/connectors';

export const GITHUB = 'github';
export const GITHUB_COM = 'github.com';

/**
 * Portées demandées et vérifiées, comme `inkoi_connectors::github::SCOPES` : dépôts (issues,
 * PR), organisations en lecture, projets (déplacer un élément d'un tableau GitHub Projects).
 */
export const GITHUB_SCOPES = ['repo', 'read:org', 'project'] as const;

/** Adresse web d'un serveur GitHub (`github.com`, hôte GHES ou origine `http://…` interne). */
export function webUrl(host: string): string {
  const value = host.trim() || GITHUB_COM;
  return value.includes('://') ? value.replace(/\/+$/, '') : `https://${value}`;
}

/**
 * Page de création d'un jeton classique, portées et description pré-remplies : il n'y a plus
 * qu'à choisir la durée et valider.
 */
export function newTokenUrl(host: string): string {
  const query = new URLSearchParams({ scopes: GITHUB_SCOPES.join(','), description: 'Inkoi' });
  return `${webUrl(host)}/settings/tokens/new?${query.toString()}`;
}

/** Hôte affiché, sans schéma. */
export const hostName = (host: string) => host.replace(/^[a-z]+:\/\//i, '') || GITHUB_COM;

export const isDotcom = (host: string) => {
  const name = hostName(host.trim()).toLowerCase();
  return name === GITHUB_COM || name === 'www.github.com' || name === 'api.github.com';
};

interface GitHubState {
  /** Connecteur disponible (application) et activé. */
  enabled: boolean;
  accounts: GitHubAccount[];
  /**
   * Connexion par code proposée : l'application OAuth d'Inkoi existe (le cœur retire sinon les
   * actions `login_*` du manifeste).
   */
  deviceLogin: boolean;
  loaded: boolean;
  /** Modifications faites sans réseau, en attente, en conflit ou en échec (C3.2). */
  outbox: OutboxItem[];
  /** Un rejeu est en cours. */
  flushing: boolean;
  load: () => Promise<void>;
  saveAccounts: (accounts: GitHubAccount[]) => Promise<void>;
  refreshOutbox: () => Promise<void>;
  /** Rejoue les modifications en attente ; rend le bilan (ou `null` s'il n'y avait rien). */
  flush: () => Promise<FlushReport | null>;
  resolve: (id: number, choice: OutboxChoice) => Promise<void>;
}

/** État du connecteur, partagé par les réglages (et bientôt les issues, C3.3). */
export const useGitHub = create<GitHubState>((set, get) => ({
  enabled: false,
  accounts: [],
  deviceLogin: false,
  loaded: false,
  outbox: [],
  flushing: false,
  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<GitHubConfig>(GITHUB),
    ]);
    const info = connectors.find((c) => c.id === GITHUB);
    set({
      enabled: !!info?.enabled,
      deviceLogin: !!info?.actions.some((a) => a.id === 'login_start'),
      accounts: config?.accounts ?? [],
      loaded: true,
    });
    if (info?.enabled) await get().refreshOutbox();
  },
  async saveAccounts(accounts) {
    const config = await setConnectorConfig<GitHubConfig>(GITHUB, { accounts });
    set({ accounts: config?.accounts ?? [] });
  },
  async refreshOutbox() {
    if (!connectorsAvailable) return;
    const outbox = await backend.githubOutbox();
    // Astuce React : ne réécrire le store que si la file a changé évite de redessiner pour rien.
    if (JSON.stringify(outbox) !== JSON.stringify(get().outbox)) set({ outbox });
  },
  async flush() {
    if (get().flushing || !get().outbox.some((i) => i.status === 'pending')) return null;
    set({ flushing: true });
    try {
      return await backend.githubOutboxFlush();
    } finally {
      set({ flushing: false });
      await get().refreshOutbox();
    }
  },
  async resolve(id, choice) {
    await backend.githubOutboxResolve(id, choice);
    await get().refreshOutbox();
    if (choice !== 'discard') await get().flush();
  },
}));

/** Vérifie un compte : profil, nature du jeton, portées manquantes, limite de débit. */
export const testGitHub = (accountId: string) =>
  invokeConnector<AccountCheck>(GITHUB, 'test', { accountId });

/** Connexion par code : demande le code à afficher. */
export const startGitHubLogin = (input: { host: string; name?: string; localNetwork?: boolean }) =>
  invokeConnector<DeviceLogin>(GITHUB, 'login_start', input);

/** Attend que l'utilisateur ait entré le code ; le compte est alors enregistré par le cœur. */
export async function waitGitHubLogin(flowId: string): Promise<DeviceLoginResult> {
  const result = await invokeConnector<DeviceLoginResult>(GITHUB, 'login_wait', { flowId });
  // Le cœur a enregistré le compte (jeton au trousseau) : on relit la liste.
  await useGitHub.getState().load();
  return result;
}

export const cancelGitHubLogin = (flowId: string) =>
  invokeConnector<null>(GITHUB, 'login_cancel', { flowId });

/** Ce que le test dit des droits du jeton, pour l'affichage. */
export type ScopeStatus =
  | { kind: 'ok' }
  | { kind: 'missing'; scopes: string[] }
  /** Jeton à granularité fine : GitHub ne dit pas ses droits. */
  | { kind: 'unknown' }
  | { kind: 'anonymous' };

export function scopeStatus(check: AccountCheck, account?: GitHubAccount): ScopeStatus {
  if (account?.auth.type === 'none') return { kind: 'anonymous' };
  if (check.missingScopes.length) return { kind: 'missing', scopes: check.missingScopes };
  if (check.scopes === null) return { kind: 'unknown' };
  return { kind: 'ok' };
}

/* ── Hors ligne (C3.2) ─────────────────────────────────────────────────────── */

/**
 * Lecture gardée pour la consultation hors ligne : sans réseau, la dernière réponse revient,
 * avec sa date et `offline`.
 */
export const githubRead = <T>(action: string, input: Record<string, unknown>) =>
  backend.githubRead<T>(action, input);

/**
 * Écriture ; sans réseau, elle attend dans la file (`queued`) et partira au retour du réseau.
 * `base` : ce que l'utilisateur avait sous les yeux en modifiant une issue ([`issueBase`]).
 */
export async function githubWrite<T>(
  action: string,
  input: Record<string, unknown>,
  base?: Record<string, unknown>,
): Promise<GitHubWrite<T>> {
  const result = await backend.githubWrite<T>(action, input, base);
  if (result.queued) await useGitHub.getState().refreshOutbox();
  return result;
}

/** Valeurs d'une issue affichée, dans la forme de `update_issue` : la base d'une modification. */
export function issueBase(detail: IssueDetail): Record<string, unknown> {
  return {
    title: detail.issue.title,
    body: detail.body,
    state: detail.issue.state,
    labels: detail.issue.labels.map((l) => l.name),
    assignees: detail.issue.assignees.map((a) => a.login),
  };
}

/** Champs modifiés d'une modification en attente (`update_issue`), dans l'ordre d'affichage. */
export const changedFields = (item: OutboxItem): string[] =>
  ['title', 'body', 'state', 'labels', 'assignees'].filter(
    (f) => (item.input as Record<string, unknown> | null)?.[f] !== undefined,
  );

/** Attente après le retour du réseau avant de rejouer (le réseau revient souvent par à-coups). */
export const FLUSH_DELAY = 2000;

/**
 * Rejoue la file au retour du réseau et au lancement. Rend la fonction d'arrêt.
 *
 * Astuce React : ce n'est pas un composant ni un hook, juste une fonction appelée par l'effet de
 * démarrage d'`App` ; elle s'abonne à l'évènement `online` du navigateur et rend de quoi se
 * désabonner, comme le nettoyage d'un `useEffect`.
 */
export function startGitHubOutbox(): () => void {
  if (!connectorsAvailable) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const { enabled, flush } = useGitHub.getState();
      if (!enabled) return;
      void flush()
        .then((report) => {
          // Rejeu automatique : ce qui attend un choix est signalé (sinon, rien à dire).
          if (report && (report.conflicts || report.failed))
            toast(
              t('github.outbox.needsReview', { count: report.conflicts + report.failed }),
              'info',
            );
        })
        .catch(() => {});
    }, FLUSH_DELAY);
  };
  void useGitHub
    .getState()
    .load()
    .then(later)
    .catch(() => {});
  window.addEventListener('online', later);
  return () => {
    clearTimeout(timer);
    window.removeEventListener('online', later);
  };
}
