import { describe, expect, it } from 'vitest';
import type { Issue, IssueMeta } from '@bestiaire/connectors';
import type { OutboxItem } from '@/lib/types';
import {
  applyPatch,
  DEFAULT_FILTERS,
  hasFilters,
  issueQuery,
  milestonesOf,
  parseRepo,
  pendingNumbers,
  replaceIssue,
  toggleIn,
} from './issuesModel';

const issue = (number: number, patch: Partial<Issue> = {}): Issue => ({
  id: `I_${number}`,
  number,
  title: `Issue ${number}`,
  state: 'open',
  stateReason: null,
  author: null,
  labels: [],
  assignees: [],
  comments: 0,
  milestone: null,
  url: '',
  createdAt: 0,
  updatedAt: 0,
  closedAt: null,
  ...patch,
});

describe('issues GitHub : règles de la vue', () => {
  it('demande envoyée au connecteur : 1 000 au plus, texte nettoyé, compte facultatif', () => {
    const filters = { ...DEFAULT_FILTERS, labels: ['bug'], search: '  export  ' };
    expect(issueQuery('moi', 'o/r', filters)).toEqual({
      accountId: 'moi',
      repo: 'o/r',
      state: 'open',
      labels: ['bug'],
      assignee: null,
      milestone: null,
      search: 'export',
      limit: 1000,
    });
    expect(issueQuery(null, 'o/r', DEFAULT_FILTERS)).not.toHaveProperty('accountId');
    expect(hasFilters(DEFAULT_FILTERS)).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, state: 'closed' })).toBe(false);
    expect(hasFilters({ ...DEFAULT_FILTERS, milestone: 'v1' })).toBe(true);
  });

  it('modification affichée tout de suite : état, étiquettes et personnes retrouvées', () => {
    const meta: IssueMeta = {
      labels: [{ name: 'Bug', color: 'd73a4a', description: null }],
      assignees: [{ login: 'zoe', avatarUrl: 'a' }],
      viewer: 'moi',
    };
    const closed = applyPatch(
      issue(1),
      { state: 'closed', stateReason: 'not-planned', labels: ['bug', 'neuve'], assignees: ['ZOE'] },
      meta,
      100,
    );
    expect(closed).toMatchObject({ state: 'closed', stateReason: 'not-planned', closedAt: 100 });
    expect(closed.labels).toEqual([
      { name: 'Bug', color: 'd73a4a', description: null },
      { name: 'neuve', color: '8b949e', description: null },
    ]);
    expect(closed.assignees).toEqual([{ login: 'zoe', avatarUrl: 'a' }]);
    const reopened = applyPatch(closed, { state: 'open', stateReason: 'reopened' }, meta, 200);
    expect(reopened).toMatchObject({ state: 'open', stateReason: null, closedAt: null });
    expect(replaceIssue([issue(1), issue(2)], reopened).map((i) => i.state)).toEqual([
      'open',
      'open',
    ]);
  });

  it('jalons connus, numéros en attente, dépôt saisi, bascule sans casse', () => {
    expect(
      milestonesOf([issue(1, { milestone: 'v10' }), issue(2, { milestone: 'v2' })], ['v1']),
    ).toEqual(['v1', 'v2', 'v10']);
    const item = (repo: string, number?: number) =>
      ({ input: { repo, number } }) as unknown as OutboxItem;
    expect([...pendingNumbers([item('o/r', 3), item('o/x', 4), item('o/r')], 'o/r')]).toEqual([3]);
    expect(parseRepo(' https://github.com/acme/api.git ')).toBe('acme/api');
    expect(parseRepo('acme/api')).toBe('acme/api');
    expect(parseRepo('acme')).toBeNull();
    expect(parseRepo('acme/api/issues')).toBeNull();
    expect(toggleIn(['Bug'], 'bug')).toEqual([]);
    expect(toggleIn(['Bug'], 'ui')).toEqual(['Bug', 'ui']);
  });
});
