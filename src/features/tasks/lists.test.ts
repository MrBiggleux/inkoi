import { describe, expect, it } from 'vitest';
import type { AgendaItem } from '@/features/database/agenda';
import { groupList, listCounts } from './lists';

const now = new Date(2026, 10, 23, 10, 0);
const task = (rowId: string, date: string, over: Partial<AgendaItem> = {}): AgendaItem => ({
  pageId: 'p1',
  rowId,
  propertyId: 'task',
  title: rowId,
  date,
  reminder: 'none',
  done: false,
  ...over,
});

const items = [
  task('retard', '2026-11-20', { priority: 'low' }),
  task('midi', '2026-11-23T12:00', { flagged: true }),
  task('demain', '2026-11-24', { pageId: 'p2', priority: 'high', repeat: 'weekly' }),
  task('plus tard', '2026-12-15', { pageId: 'p2' }),
  task('faite', '2026-11-23', { done: true, flagged: true, priority: 'high' }),
];
const ids = (groups: ReturnType<typeof groupList>) =>
  groups.map((g) => [g.key, g.items.map((i) => i.rowId)]);

describe('listes du panneau Tâches', () => {
  it('compte les tâches à faire de chaque liste', () => {
    expect(listCounts(items, now)).toEqual({
      all: 4,
      today: 2,
      upcoming: 2,
      flagged: 1,
      priority: 2,
      repeating: 1,
      byPage: 4,
    });
  });

  it('Aujourd’hui : en retard et du jour, sans les faites', () => {
    expect(ids(groupList(items, 'today', now, true))).toEqual([
      ['bucket:overdue', ['retard']],
      ['bucket:today', ['midi']],
    ]);
  });

  it('À venir, Avec indicateur, Répétées', () => {
    expect(ids(groupList(items, 'upcoming', now, false))).toEqual([
      ['bucket:tomorrow', ['demain']],
      ['bucket:later', ['plus tard']],
    ]);
    expect(ids(groupList(items, 'flagged', now, true))).toEqual([
      ['bucket:today', ['midi']],
      ['bucket:done', ['faite']],
    ]);
    expect(ids(groupList(items, 'repeating', now, false))).toEqual([
      ['bucket:tomorrow', ['demain']],
    ]);
  });

  it('Prioritaires : élevée, moyenne, faible, puis les faites', () => {
    expect(ids(groupList(items, 'priority', now, true))).toEqual([
      ['priority:high', ['demain']],
      ['priority:low', ['retard']],
      ['bucket:done', ['faite']],
    ]);
  });

  it('Par page : pages dans l’ordre de leur prochaine échéance', () => {
    expect(ids(groupList(items, 'byPage', now, true))).toEqual([
      ['page:p1', ['retard', 'midi', 'faite']],
      ['page:p2', ['demain', 'plus tard']],
    ]);
  });
});
