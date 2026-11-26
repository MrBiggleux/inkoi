import { describe, expect, it } from 'vitest';
import type { JiraBoard, JiraIssue } from '@bestiaire/connectors';
import { MY_ISSUES_JQL } from '@/lib/jira';
import {
  boardSnapshotOf,
  countBy,
  listQuery,
  missingOf,
  readJiraView,
  snapshotOf,
  snapshotState,
  sourceKey,
  STALE_AFTER,
} from './jira';

const issue = (
  key: string,
  status: string,
  assignee: string | null = null,
  priority = 'Moyenne',
): JiraIssue => ({
  key,
  siteId: 's1',
  siteName: 'Acme',
  url: `https://acme.atlassian.net/browse/${key}`,
  summary: `Ticket ${key}`,
  status: { name: status, category: 'new' },
  issueType: { name: 'Tâche', iconUrl: 'https://x/icon.svg' },
  priority: { name: priority, iconUrl: null },
  assignee: assignee ? { name: assignee, avatarUrl: null } : null,
  reporter: { name: 'Ana', avatarUrl: null },
  project: 'ACME',
  created: '2026-11-01',
  updated: '2026-11-20',
  dueDate: null,
  resolution: null,
  labels: ['a'],
  description: 'Longue description',
});

describe('widgets Jira (C6.5)', () => {
  it('lit les réglages d’un widget, valeurs inattendues comprises', () => {
    const view = readJiraView({ type: 'jira', source: 'board', boardId: '7', limit: 0, last: 3 });
    expect(view).toMatchObject({
      source: 'board',
      boardId: 7,
      limit: 8,
      display: 'list',
      last: null,
    });
    expect(readJiraView({ source: 'autre', groupBy: 'x' })).toMatchObject({
      source: 'mine',
      groupBy: 'status',
    });
    expect(missingOf(readJiraView({ source: 'filter' }))).toBe('filter');
    expect(missingOf(readJiraView({ source: 'jql', jql: ' ' }))).toBe('jql');
    expect(missingOf(readJiraView({ source: 'mine' }))).toBeNull();
  });

  it('interroge Jira selon la source', () => {
    expect(listQuery(readJiraView({ source: 'mine' }))).toEqual({ jql: MY_ISSUES_JQL });
    expect(listQuery(readJiraView({ source: 'filter', filterId: '42' }))).toEqual({
      filterId: '42',
    });
    expect(listQuery(readJiraView({ source: 'jql', jql: 'project = A' }))).toEqual({
      jql: 'project = A',
    });
  });

  it('compte par regroupement, « sans valeur » à la fin', () => {
    const issues = [
      issue('A-1', 'À faire', 'Zoé'),
      issue('A-2', 'En cours', null),
      issue('A-3', 'À faire', 'Ana'),
      issue('A-4', 'En cours', 'Zoé'),
      issue('A-5', 'Fait', null),
    ];
    expect(countBy(issues, 'status')).toEqual([
      { name: 'À faire', count: 2 },
      { name: 'En cours', count: 2 },
      { name: 'Fait', count: 1 },
    ]);
    expect(countBy(issues, 'assignee').map((c) => c.name)).toEqual(['Zoé', 'Ana', '']);
  });

  it('garde un résumé léger : compteurs et premiers tickets compactés', () => {
    const view = readJiraView({ source: 'mine', limit: 2 });
    const issues = Array.from({ length: 5 }, (_, i) => issue(`A-${i}`, 'À faire'));
    const snap = snapshotOf(view, issues, true, 1000);
    expect(snap).toMatchObject({ total: 5, truncated: true, fetchedAt: 1000 });
    expect(snap.issues).toHaveLength(2);
    expect(snap.issues[0]).toMatchObject({ description: null, labels: [], reporter: null });
    expect(snap.groups.status).toEqual([{ name: 'À faire', count: 5 }]);
  });

  it('résume un tableau par colonne', () => {
    const view = readJiraView({ source: 'board', boardId: 1 });
    const board = {
      id: 1,
      name: 'Tableau',
      kind: 'scrum',
      sprint: { id: 3, name: 'Sprint 12', endDate: null },
      truncated: false,
      columns: [
        { name: 'À faire', issues: [issue('A-1', 'À faire')] },
        { name: 'En cours', issues: [] },
        { name: 'Fait', issues: [issue('A-2', 'Fait'), issue('A-3', 'Fait')] },
      ],
    } as JiraBoard;
    const snap = boardSnapshotOf(view, board, 5);
    expect(snap.columns).toEqual([
      { name: 'À faire', count: 1 },
      { name: 'En cours', count: 0 },
      { name: 'Fait', count: 2 },
    ]);
    expect(snap).toMatchObject({ total: 3, sprint: 'Sprint 12' });
  });

  it('ne garde le résultat que pour les mêmes réglages, relu après dix minutes', () => {
    const view = readJiraView({ source: 'jql', jql: 'project = A' });
    const last = snapshotOf(view, [], false, 0);
    expect(snapshotState({ ...view, last }, 1000)).toEqual({ last, stale: false });
    expect(snapshotState({ ...view, last }, STALE_AFTER + 1).stale).toBe(true);
    const other = { ...view, jql: 'project = B', last };
    expect(snapshotState(other, 1000)).toEqual({ last: null, stale: true });
    // L'affichage ne change pas la source.
    expect(sourceKey({ ...view, display: 'chart' })).toBe(sourceKey(view));
  });
});
