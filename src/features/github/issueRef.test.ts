import { describe, expect, it } from 'vitest';
import type { GitHubAccount } from '@bestiaire/connectors';
import { accountFor, formatIssueRef, parseIssueRef } from './issueRef';

const account = (id: string, host: string) =>
  ({ id, name: id, host, auth: { type: 'none' } }) as unknown as GitHubAccount;

describe('bloc d’issue GitHub : références', () => {
  it('lit owner/repo#n et les adresses, refuse le reste', () => {
    expect(parseIssueRef(' acme/api#42 ')).toEqual({ repo: 'acme/api', number: 42, host: null });
    expect(parseIssueRef('https://github.com/acme/api/issues/42#issuecomment-1?x=1')).toEqual({
      repo: 'acme/api',
      number: 42,
      host: 'github.com',
    });
    expect(parseIssueRef('https://git.acme.fr/acme/api/pull/7/')).toEqual({
      repo: 'acme/api',
      number: 7,
      host: 'git.acme.fr',
    });
    for (const text of [
      'acme/api',
      'acme#4',
      'acme/api#0',
      'https://github.com/acme/api',
      'https://github.com/acme/api/issues/x',
      'https://github.com/acme/api/blob/main/a.ts',
      'ftp://github.com/acme/api/issues/1',
      'voir acme/api#4',
    ])
      expect(parseIssueRef(text), text).toBeNull();
    expect(formatIssueRef({ repo: 'acme/api', number: 3 })).toBe('acme/api#3');
  });

  it('choisit le compte de l’hôte, github.com par défaut', () => {
    const accounts = [account('ghes', 'https://git.acme.fr'), account('moi', 'github.com')];
    expect(accountFor(parseIssueRef('acme/api#1')!, accounts)?.id).toBe('moi');
    expect(accountFor(parseIssueRef('https://www.github.com/a/b/issues/1')!, accounts)?.id).toBe(
      'moi',
    );
    expect(accountFor(parseIssueRef('https://git.acme.fr/a/b/issues/1')!, accounts)?.id).toBe(
      'ghes',
    );
    expect(accountFor(parseIssueRef('https://autre.fr/a/b/issues/1')!, accounts)).toBeNull();
    expect(accountFor(parseIssueRef('a/b#1')!, [accounts[0]])?.id).toBe('ghes');
  });
});
