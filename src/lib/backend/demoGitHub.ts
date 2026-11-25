import type {
  AccountCheck,
  ActionSpec,
  DeviceLogin,
  DeviceLoginResult,
  GitHubAccount,
  GitHubConfig,
  TokenKind,
} from '@bestiaire/connectors';
import { BackendError } from './errors';

/*
 * GitHub simulé pour le moteur de démonstration (`demo.ts`), mêmes règles que le connecteur du
 * kit (`bestiaire_connectors::github`) et son réglage pour Inkoi (`inkoi_connectors::github`) :
 * les jetons ne reviennent jamais vers l'interface (`hasToken`), un jeton vide garde l'ancien,
 * le test signale les portées manquantes. Aucune requête ne part vers GitHub.
 *
 * La démo propose la connexion par code, que l'application ne montre qu'une fois son
 * application OAuth créée : elle se teste ainsi sans compte.
 *
 * Chargé avec `demo.ts` : n'importe que des types et `errors.ts` (scripts/check-bundle.mjs).
 */

const action = (id: string): ActionSpec => ({ id, title: id, description: '', inputSchema: {} });

/** Actions du manifeste (titres inutiles à l'interface). */
export const GITHUB_DEMO_ACTIONS: ActionSpec[] = [
  'test',
  'rate_limit',
  'login_start',
  'login_wait',
  'login_cancel',
  'repositories',
  'issues',
  'issue',
].map(action);

const WANTED = ['repo', 'read:org', 'project'];

const kindOf = (token: string): TokenKind =>
  token.startsWith('github_pat_')
    ? 'fineGrained'
    : token.startsWith('ghp_')
      ? 'classic'
      : token.startsWith('gho_')
        ? 'oauth'
        : 'unknown';

/** Hôte normalisé comme le kit : sans schéma https, en minuscules, github.com par défaut. */
function normalizeHost(host: string): string {
  const value = host
    .trim()
    .replace(/^https:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!value || value === 'api.github.com' || value === 'www.github.com') return 'github.com';
  return value;
}

const hostName = (host: string) => host.replace(/^[a-z]+:\/\//i, '');

export function createDemoGitHub(wait: (ms: number) => Promise<unknown>) {
  let accounts: GitHubAccount[] = [];
  // Nature du jeton « au trousseau » de chaque compte : seule elle compte en démo.
  const kinds = new Map<string, TokenKind>();
  const flows = new Map<string, { host: string; name: string; cancelled: boolean }>();
  let nextFlow = 1;

  const shown = (): GitHubConfig => ({
    accounts: accounts.map((a) => ({
      ...a,
      auth: a.auth.type === 'none' ? a.auth : { ...a.auth, token: '', hasToken: kinds.has(a.id) },
    })),
  });

  function setConfig(input: GitHubConfig): GitHubConfig {
    const next = (input.accounts ?? []).map((account, index): GitHubAccount => {
      const host = normalizeHost(account.host);
      const id = account.id.trim() || `${hostName(host)}-${index}`;
      const auth = account.auth;
      if (auth.type === 'none') kinds.delete(id);
      else if (auth.token) kinds.set(id, auth.type === 'oauth' ? 'oauth' : kindOf(auth.token));
      else if (!kinds.has(id)) throw new BackendError('invalidInput', 'token');
      return {
        ...account,
        id,
        host,
        name: account.name.trim() || hostName(host),
        auth: auth.type === 'none' ? auth : { ...auth, token: '' },
      };
    });
    const ids = new Set(next.map((a) => a.id));
    if (ids.size !== next.length) throw new BackendError('connectorDuplicateSite');
    for (const id of [...kinds.keys()]) if (!ids.has(id)) kinds.delete(id);
    accounts = next;
    return shown();
  }

  function check(account: GitHubAccount): AccountCheck {
    const kind = account.auth.type === 'none' ? 'unknown' : (kinds.get(account.id) ?? 'unknown');
    const anonymous = account.auth.type === 'none';
    // Un jeton classique de démo n'a pas `project` : l'avertissement se voit.
    const scopes =
      kind === 'fineGrained'
        ? null
        : kind === 'classic'
          ? ['repo', 'read:org']
          : anonymous
            ? []
            : WANTED;
    return {
      login: anonymous ? '' : (account.login ?? 'camille-demo'),
      name: anonymous ? null : 'Camille Martin',
      avatarUrl: null,
      email: null,
      tokenKind: kind,
      scopes,
      missingScopes: scopes && !anonymous ? WANTED.filter((s) => !scopes.includes(s)) : [],
      rateLimit: {
        limit: anonymous ? 60 : 5000,
        remaining: anonymous ? 57 : 4987,
        used: anonymous ? 3 : 13,
        reset: Math.floor(Date.now() / 1000) + 3600,
        resource: 'core',
      },
    };
  }

  const account = (id: unknown) => {
    const found = typeof id === 'string' && id ? accounts.find((a) => a.id === id) : accounts[0];
    if (!found) throw new BackendError('connectorNoSite', 'github');
    return found;
  };

  async function invoke(name: string, input: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case 'test': {
        const found = account(input.accountId);
        const result = check(found);
        // Comme le cœur : l'identifiant GitHub lu au test est gardé.
        if (result.login && !found.login) found.login = result.login;
        return result;
      }
      case 'login_start': {
        const flowId = `login-${nextFlow++}`;
        flows.set(flowId, {
          host: normalizeHost(String(input.host ?? '')),
          name: String(input.name ?? ''),
          cancelled: false,
        });
        const login: DeviceLogin = {
          flowId,
          userCode: 'WDJB-MJHT',
          verificationUri: 'https://github.com/login/device',
          expiresIn: 900,
          interval: 5,
        };
        return login;
      }
      case 'login_wait': {
        const flow = flows.get(String(input.flowId));
        if (!flow) throw new BackendError('invalidInput', 'flowId');
        // Le temps d'« entrer le code » sur GitHub ; une annulation l'interrompt.
        for (let i = 0; i < 30 && !flow.cancelled; i++) await wait(100);
        flows.delete(String(input.flowId));
        if (flow.cancelled) throw new BackendError('cancelled');
        const login = 'camille-demo';
        const id = `${hostName(flow.host)}-${login}`;
        const added: GitHubAccount = {
          id,
          name: flow.name.trim() || hostName(flow.host),
          host: flow.host,
          login,
          auth: { type: 'oauth', token: '', scopes: WANTED },
        };
        kinds.set(id, 'oauth');
        accounts = [...accounts.filter((a) => a.id !== id), added];
        const result: DeviceLoginResult = {
          account: shown().accounts.find((a) => a.id === id)!,
          check: check(added),
        };
        return result;
      }
      case 'login_cancel': {
        const flow = flows.get(String(input.flowId));
        if (flow) flow.cancelled = true;
        return null;
      }
      default:
        account(input.accountId);
        throw new BackendError('connectorActionNotFound', name);
    }
  }

  return { config: shown, setConfig, invoke };
}
