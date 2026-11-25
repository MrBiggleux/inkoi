import { describe, expect, it } from 'vitest';
import type { AccountCheck, GitHubAccount } from './github';
import { hostName, isDotcom, newTokenUrl, scopeStatus, webUrl } from './github';
import { createDemoGitHub } from './backend/demoGitHub';

const check = (patch: Partial<AccountCheck>): AccountCheck => ({
  login: 'moi',
  name: null,
  avatarUrl: null,
  email: null,
  tokenKind: 'classic',
  scopes: ['repo', 'read:org', 'project'],
  missingScopes: [],
  rateLimit: null,
  ...patch,
});

describe('comptes GitHub', () => {
  it('adresse de création d’un jeton, portées pré-remplies, GHES compris', () => {
    expect(newTokenUrl('github.com')).toBe(
      'https://github.com/settings/tokens/new?scopes=repo%2Cread%3Aorg%2Cproject&description=Inkoi',
    );
    expect(newTokenUrl('ghes.interne')).toMatch(
      /^https:\/\/ghes\.interne\/settings\/tokens\/new\?/,
    );
    expect(webUrl('http://ghes.local:8080/')).toBe('http://ghes.local:8080');
    expect(webUrl('')).toBe('https://github.com');
    expect(hostName('http://ghes.local:8080')).toBe('ghes.local:8080');
    expect(isDotcom('API.github.com')).toBe(true);
    expect(isDotcom('ghes.interne')).toBe(false);
  });

  it('portées : manquantes, illisibles (granularité fine), lecture anonyme', () => {
    expect(scopeStatus(check({}))).toEqual({ kind: 'ok' });
    expect(scopeStatus(check({ missingScopes: ['project'] }))).toEqual({
      kind: 'missing',
      scopes: ['project'],
    });
    expect(scopeStatus(check({ tokenKind: 'fineGrained', scopes: null }))).toEqual({
      kind: 'unknown',
    });
    const anonymous = { auth: { type: 'none' } } as GitHubAccount;
    expect(scopeStatus(check({ scopes: [] }), anonymous)).toEqual({ kind: 'anonymous' });
  });
});

describe('GitHub de la démo, mêmes règles que le cœur', () => {
  const instant = () => Promise.resolve();

  it('le jeton ne revient jamais ; vide, il garde l’ancien ; le test signale les portées', async () => {
    const github = createDemoGitHub(instant);
    const shown = github.setConfig({
      accounts: [
        { id: '', name: '', host: 'https://GitHub.com/', auth: { type: 'pat', token: 'ghp_x' } },
      ],
    });
    const [account] = shown.accounts;
    expect(account).toMatchObject({ id: 'github.com-0', name: 'github.com', host: 'github.com' });
    expect(account.auth).toEqual({ type: 'pat', token: '', hasToken: true });
    // Renommé sans ressaisir le jeton : il est gardé.
    github.setConfig({ accounts: [{ ...account, name: 'Perso' }] });
    const result = (await github.invoke('test', { accountId: account.id })) as AccountCheck;
    expect(result.missingScopes).toEqual(['project']);
    expect(() =>
      github.setConfig({
        accounts: [{ id: 'neuf', name: '', host: 'github.com', auth: { type: 'pat', token: '' } }],
      }),
    ).toThrow();
  });

  it('connexion par code : le compte est ajouté sans jeton visible ; annulable', async () => {
    const github = createDemoGitHub(instant);
    const start = (await github.invoke('login_start', { host: 'github.com' })) as {
      flowId: string;
    };
    await github.invoke('login_wait', { flowId: start.flowId });
    const [account] = github.config().accounts;
    expect(account).toMatchObject({ login: 'camille-demo', auth: { type: 'oauth', token: '' } });
    const again = (await github.invoke('login_start', {})) as { flowId: string };
    await github.invoke('login_cancel', { flowId: again.flowId });
    await expect(github.invoke('login_wait', { flowId: again.flowId })).rejects.toMatchObject({
      code: 'cancelled',
    });
  });
});
