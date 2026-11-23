import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import type { JiraIssue } from '@/lib/jira';
import {
  assignedForHome,
  dailyPage,
  dayKey,
  dayOfYear,
  DEFAULT_HOME,
  greetingOf,
  journalDate,
  missingWidgets,
  moveWidget,
  quoteIndex,
  readHomeSettings,
  todayTasks,
  withJournalDate,
} from './model';

describe('réglages de l’accueil', () => {
  it('reprend le défaut et nettoie les widgets inconnus ou en double', () => {
    expect(readHomeSettings(null)).toEqual(DEFAULT_HOME);
    expect(
      readHomeSettings({ startup: false, widgets: ['tasks', 'météo', 'tasks', 'quote'] }),
    ).toEqual({
      startup: false,
      widgets: ['tasks', 'quote'],
    });
    expect(readHomeSettings({ widgets: [] }).widgets).toEqual([]);
  });

  it('propose les widgets absents et déplace d’une place', () => {
    expect(missingWidgets(['quote', 'today'])).toEqual([
      'tasks',
      'recents',
      'pinned',
      'jira',
      'onThisDay',
      'writing',
    ]);
    expect(moveWidget(['today', 'quote', 'tasks'], 'quote', -1)).toEqual([
      'quote',
      'today',
      'tasks',
    ]);
    expect(moveWidget(['today', 'quote'], 'quote', 1)).toEqual(['today', 'quote']);
    expect(moveWidget(['today'], 'tasks', 1)).toEqual(['today']);
  });
});

describe('jour et salutation', () => {
  it('salue selon l’heure', () => {
    expect([3, 9, 14, 20].map(greetingOf)).toEqual(['night', 'morning', 'afternoon', 'evening']);
  });

  it('date à l’heure locale, citation stable sur la journée', () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(dayOfYear(new Date(2026, 0, 1, 0, 5))).toBe(1);
    expect(dayOfYear(new Date(2026, 11, 31, 23, 0))).toBe(365);
    const morning = quoteIndex(new Date(2026, 10, 17, 7), 9);
    expect(quoteIndex(new Date(2026, 10, 17, 22), 9)).toBe(morning);
    expect(quoteIndex(new Date(2026, 10, 18, 7), 9)).toBe((morning + 1) % 9);
  });
});

describe('page du jour', () => {
  const page = (id: string): PageSummary => ({
    id,
    parentId: null,
    title: id,
    icon: null,
    kind: 'document',
    position: 0,
    updatedAt: '2026-11-17',
    spaceId: 'personal',
  });
  const meta = (pageId: string, appearance: unknown): PageMeta => ({
    pageId,
    pinned: false,
    tags: [],
    appearance,
  });

  it('se retrouve par sa date de journal, sans toucher au reste de l’apparence', () => {
    const appearance = withJournalDate({ cover: { style: 'color' } }, '2026-11-17');
    expect(appearance).toEqual({ cover: { style: 'color' }, journal: { date: '2026-11-17' } });
    expect(journalDate(appearance)).toBe('2026-11-17');
    expect(journalDate({ journal: { date: 'hier' } })).toBeNull();
    const metas = new Map([
      ['hier', meta('hier', withJournalDate(null, '2026-11-16'))],
      ['jour', meta('jour', appearance)],
      ['supprimée', meta('supprimée', withJournalDate(null, '2026-11-18'))],
    ]);
    const pages = [page('hier'), page('jour')];
    expect(dailyPage(pages, metas, '2026-11-17')?.id).toBe('jour');
    expect(dailyPage(pages, metas, '2026-11-18')).toBeNull();
  });
});

describe('tâches du jour', () => {
  const item = (rowId: string, date: string, done = false) => ({
    pageId: 'p',
    rowId,
    propertyId: 'due',
    title: rowId,
    date,
    reminder: 'none' as const,
    done,
  });

  it('en retard, puis du jour, puis cochées du jour ; rien des autres jours', () => {
    const now = new Date(2026, 10, 17, 10);
    const items = [
      item('demain', '2026-11-18'),
      item('cochée', '2026-11-17', true),
      item('midi', '2026-11-17T12:00'),
      item('hier', '2026-11-16'),
      item('ancienne cochée', '2026-11-10', true),
      item('matin', '2026-11-17T08:00'),
    ];
    expect(todayTasks(items, now).map((i) => i.rowId)).toEqual(['hier', 'matin', 'midi', 'cochée']);
  });
});

describe('tickets Jira assignés', () => {
  const issue = (key: string, dueDate: string | null) => ({ key, dueDate }) as JiraIssue;
  it('met les échéances en tête, la plus proche d’abord, puis garde l’ordre reçu', () => {
    const sorted = assignedForHome([
      issue('A-1', null),
      issue('A-2', '2026-11-30'),
      issue('A-3', null),
      issue('A-4', '2026-11-02T00:00:00Z'),
    ]);
    expect(sorted.map((i) => i.key)).toEqual(['A-4', 'A-2', 'A-1', 'A-3']);
  });
});
