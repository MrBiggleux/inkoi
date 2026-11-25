import { create } from 'zustand';
import type {
  AccountCheck,
  DeviceLogin,
  DeviceLoginResult,
  GitHubAccount,
  GitHubConfig,
} from '@bestiaire/connectors';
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
  load: () => Promise<void>;
  saveAccounts: (accounts: GitHubAccount[]) => Promise<void>;
}

/** État du connecteur, partagé par les réglages (et bientôt les issues, C3.3). */
export const useGitHub = create<GitHubState>((set) => ({
  enabled: false,
  accounts: [],
  deviceLogin: false,
  loaded: false,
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
  },
  async saveAccounts(accounts) {
    const config = await setConnectorConfig<GitHubConfig>(GITHUB, { accounts });
    set({ accounts: config?.accounts ?? [] });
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
