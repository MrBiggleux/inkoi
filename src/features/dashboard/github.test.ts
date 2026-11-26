import { describe, expect, it } from 'vitest';
import type { ProjectBoard, PullRequestLists, RepositoryOverview } from '@bestiaire/connectors';
import {
  boardColumns,
  statusOf,
  milestoneProgress,
  missingOf,
  pullsOf,
  readGitHubView,
  readsOf,
  recentRepos,
} from './github';

describe('widgets GitHub (C6.3)', () => {
  it('lit les réglages d’un widget, valeurs inattendues comprises', () => {
    const view = readGitHubView({ type: 'github', source: 'stats', weeks: 7, limit: 999 });
    expect(view).toMatchObject({ source: 'stats', weeks: 12, limit: 50, layout: 'board' });
    expect(readGitHubView({ source: 'autre' }).source).toBe('pulls');
    expect(missingOf(view)).toBe('repo');
    expect(missingOf({ ...view, repo: 'org/app' })).toBeNull();
    expect(missingOf(readGitHubView({ source: 'project' }))).toBe('project');
  });

  it('fait une lecture par widget, deux pour un jalon', () => {
    expect(readsOf(readGitHubView({ source: 'pulls', accountId: 'a1' }))).toEqual([
      { action: 'pull_request_lists', input: { accountId: 'a1', owners: [] } },
    ]);
    const milestone = readsOf(
      readGitHubView({ source: 'issues', repo: 'org/app', milestone: 'v2' }),
    );
    expect(milestone.map((r) => r.input.state)).toEqual(['open', 'closed']);
    expect(readsOf(readGitHubView({ source: 'issues', repo: 'org/app' }))).toHaveLength(1);
    expect(readsOf(readGitHubView({ source: 'stats', repo: 'org/app', login: 'ana' }))[0]).toEqual({
      action: 'contributor_stats',
      input: { repo: 'org/app', login: 'ana', weeks: 12 },
    });
  });

  it('met en forme dépôts, PR et jalon', () => {
    const repo = (name: string, pushedAt: number, archived = false) =>
      ({ fullName: `org/${name}`, pushedAt, archived }) as RepositoryOverview;
    expect(
      recentRepos([repo('a', 1), repo('b', 3), repo('c', 9, true), repo('d', 2)], 2).map(
        (r) => r.fullName,
      ),
    ).toEqual(['org/b', 'org/d']);
    const lists = {
      authored: [],
      reviewRequested: [{ number: 1 }],
      assigned: [],
      watched: [],
      totals: { authored: 0, reviewRequested: 63, assigned: 0, watched: 0 },
    } as unknown as PullRequestLists;
    expect(pullsOf(lists, 'reviewRequested').total).toBe(63);
    expect(milestoneProgress(3, 9)).toBe(75);
    expect(milestoneProgress(0, 0)).toBe(0);
  });

  it('range les éléments d’un projet dans les colonnes de son statut', () => {
    const item = (id: string, status: string | null, kind = 'issue') => ({
      id,
      status,
      kind,
      values: status ? { f1: status } : {},
    });
    const status = {
      id: 'f1',
      name: 'Status',
      options: [
        { id: 'o1', name: 'À faire', color: 'gray' },
        { id: 'o2', name: 'Fait', color: 'green' },
      ],
    };
    const board = {
      statusField: status,
      fields: [status],
      items: [item('1', 'o2'), item('2', null), item('3', 'o1'), item('4', 'o2', 'redacted')],
    } as unknown as ProjectBoard;
    expect(boardColumns(board).map((c) => [c.id, c.items.map((i) => i.id)])).toEqual([
      [null, ['2']],
      ['o1', ['3']],
      ['o2', ['1']],
    ]);
    expect(statusOf(board, board.items[0])).toBe('Fait');
    expect(statusOf(board, board.items[1])).toBeNull();
  });
});
