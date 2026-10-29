import { describe, expect, it } from 'vitest';
import type { JiraIssue } from '@/lib/jira';
import { nextSort, normalizeColumns, priorityRank, sortIssues } from './columns';

const issue = (key: string, over: Partial<JiraIssue> = {}): JiraIssue => ({
  key,
  siteId: 'a',
  siteName: 'A',
  url: '',
  summary: key,
  status: null,
  issueType: null,
  priority: null,
  assignee: null,
  reporter: null,
  project: null,
  created: null,
  updated: null,
  dueDate: null,
  resolution: null,
  labels: [],
  description: null,
  ...over,
});

describe('colonnes des listes Jira', () => {
  it('clé et résumé toujours visibles, ordre de référence', () => {
    expect(normalizeColumns(['dueDate', 'status', 'inconnue'])).toEqual([
      'key',
      'summary',
      'status',
      'dueDate',
    ]);
    expect(normalizeColumns(undefined)).toContain('assignee');
  });

  it('clés triées par numéro, sans tri : ordre de Jira', () => {
    const issues = [issue('PAY-10'), issue('PAY-9'), issue('ABC-100')];
    expect(sortIssues(issues, null)).toBe(issues);
    expect(sortIssues(issues, { by: 'key', desc: false }).map((i) => i.key)).toEqual([
      'ABC-100',
      'PAY-9',
      'PAY-10',
    ]);
  });

  it('priorités dans leur ordre, échéances absentes en dernier', () => {
    expect(priorityRank('Highest')).toBeLessThan(priorityRank('High'));
    expect(priorityRank('Haute')).toBeLessThan(priorityRank('Moyenne'));
    expect(priorityRank('Lowest')).toBeGreaterThan(priorityRank('Low'));
    const issues = [
      issue('A-1', { dueDate: null }),
      issue('A-2', { dueDate: '2026-11-03' }),
      issue('A-3', { dueDate: '2026-10-30' }),
    ];
    expect(sortIssues(issues, { by: 'dueDate', desc: false }).map((i) => i.key)).toEqual([
      'A-3',
      'A-2',
      'A-1',
    ]);
  });

  it('clic sur un en-tête : croissant, décroissant, puis ordre de Jira', () => {
    const asc = nextSort(null, 'status');
    expect(asc).toEqual({ by: 'status', desc: false });
    const desc = nextSort(asc, 'status');
    expect(desc).toEqual({ by: 'status', desc: true });
    expect(nextSort(desc, 'status')).toBeNull();
    expect(nextSort(desc, 'key')).toEqual({ by: 'key', desc: false });
  });
});
