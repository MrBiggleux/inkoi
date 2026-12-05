import { describe, expect, it } from 'vitest';
import type { RepositoryOverview } from '@bestiaire/connectors';
import { DEFAULT_REPO_FILTERS, filterRepos, ownersOf, totalsOf } from './reposModel';

const repo = (fullName: string, patch: Partial<RepositoryOverview> = {}): RepositoryOverview => ({
  fullName,
  name: fullName.split('/')[1],
  owner: fullName.split('/')[0],
  description: null,
  webUrl: '',
  private: false,
  fork: false,
  archived: false,
  language: null,
  languageColor: null,
  stars: 0,
  openIssues: 0,
  openPullRequests: 0,
  pushedAt: null,
  updatedAt: null,
  ...patch,
});

const items = [
  repo('moi/carnet', { pushedAt: 300, openIssues: 4, openPullRequests: 1, language: 'Rust' }),
  repo('acme/api', { pushedAt: 100, updatedAt: 400, stars: 9, description: 'API publique' }),
  repo('acme/vieux', { archived: true, pushedAt: 50 }),
  repo('moi/fork-de-x', { fork: true, pushedAt: 200, openIssues: 4 }),
];

describe('vue d’ensemble des dépôts', () => {
  it('filtres : archivés masqués, forks au choix, propriétaire, recherche', () => {
    const names = (patch: Partial<typeof DEFAULT_REPO_FILTERS>) =>
      filterRepos(items, { ...DEFAULT_REPO_FILTERS, ...patch }).map((r) => r.fullName);
    expect(names({})).toEqual(['acme/api', 'moi/carnet', 'moi/fork-de-x']);
    expect(names({ archived: true, forks: false })).toEqual([
      'acme/api',
      'moi/carnet',
      'acme/vieux',
    ]);
    expect(names({ owner: 'moi' })).toEqual(['moi/carnet', 'moi/fork-de-x']);
    expect(names({ search: 'api publ' })).toEqual(['acme/api']);
    expect(names({ search: 'rust' })).toEqual(['moi/carnet']);
    // Règle commune du repli (#520) : le tiret du nom s'écrit ou non.
    expect(names({ search: 'fork de x' })).toEqual(['moi/fork-de-x']);
    expect(names({ search: 'API PUBLIQUE' })).toEqual(['acme/api']);
    const special = [repo('moi/x', { description: 'Œuvre complète de Đorđe' })];
    const found = (search: string) =>
      filterRepos(special, { ...DEFAULT_REPO_FILTERS, search }).map((r) => r.fullName);
    expect(found('oeuvre dorde')).toEqual(['moi/x']);
    expect(found('ŒUVRE')).toEqual(['moi/x']);
    expect(names({ sort: 'issues' })).toEqual(['moi/carnet', 'moi/fork-de-x', 'acme/api']);
    expect(names({ sort: 'stars' })[0]).toBe('acme/api');
    expect(names({ sort: 'name' })).toEqual(['acme/api', 'moi/carnet', 'moi/fork-de-x']);
  });

  it('propriétaires et totaux', () => {
    expect(ownersOf(items)).toEqual([
      { owner: 'acme', count: 2 },
      { owner: 'moi', count: 2 },
    ]);
    expect(totalsOf(items)).toEqual({ issues: 8, pullRequests: 1 });
  });
});
