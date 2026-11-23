import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import {
  addDays,
  journalEntries,
  monthGrid,
  onThisDay,
  readJournal,
  shiftMonth,
  withJournal,
} from './model';

const page = (id: string, updatedAt = '2026-01-01'): PageSummary => ({
  id,
  parentId: null,
  title: id,
  icon: null,
  kind: 'document',
  position: 0,
  updatedAt,
  spaceId: 'personal',
});
const meta = (pageId: string, appearance: unknown): PageMeta => ({
  pageId,
  pinned: false,
  tags: [],
  appearance,
});

describe('journal (#110)', () => {
  it('humeur et météo s’ajoutent à la date sans toucher au reste de l’apparence', () => {
    const base = withJournal({ cover: { style: 'color' } }, { date: '2026-10-28' });
    const rich = withJournal(base, { mood: 4, weather: '  12 °C, nuageux ' });
    expect(rich).toEqual({
      cover: { style: 'color' },
      journal: { date: '2026-10-28', mood: 4, weather: '12 °C, nuageux' },
    });
    expect(readJournal(withJournal(rich, { mood: null, weather: '' }))).toEqual({
      date: '2026-10-28',
    });
    // Sans date, rien n'est posé : ce n'est pas une entrée.
    expect(withJournal({ a: 1 }, { mood: 3 })).toEqual({ a: 1 });
  });

  it('une humeur ou une date inconnue est ignorée à la lecture', () => {
    expect(readJournal({ journal: { date: 'hier' } })).toBeNull();
    expect(readJournal({ journal: { date: '2026-10-28', mood: 9, weather: 3 } })).toEqual({
      date: '2026-10-28',
    });
    expect(
      readJournal({ journal: { date: '2026-10-28', weather: 'x'.repeat(200) } })?.weather,
    ).toHaveLength(80);
  });

  it('entrées par jour : la plus récemment modifiée l’emporte, les pages supprimées non', () => {
    const metas = new Map([
      ['a', meta('a', { journal: { date: '2026-10-28' } })],
      ['b', meta('b', { journal: { date: '2026-10-28' } })],
      ['gone', meta('gone', { journal: { date: '2026-10-29' } })],
    ]);
    const entries = journalEntries([page('a', '2026-10-28'), page('b', '2026-10-30')], metas);
    expect([...entries.keys()]).toEqual(['2026-10-28']);
    expect(entries.get('2026-10-28')?.id).toBe('b');
  });

  it('ce jour-là : les années passées, la plus proche en premier ; 29 février le 28', () => {
    const entries = new Map(
      ['2024-10-28', '2025-10-28', '2026-10-28', '2023-10-27', '2024-02-29', '2023-02-28'].map(
        (d) => [d, page(d)],
      ),
    );
    expect(onThisDay(entries, '2026-10-28').map((e) => [e.date, e.years])).toEqual([
      ['2025-10-28', 1],
      ['2024-10-28', 2],
    ]);
    expect(onThisDay(entries, '2025-02-28').map((e) => e.date)).toEqual([
      '2024-02-29',
      '2023-02-28',
    ]);
  });

  it('calendrier : semaines du lundi au dimanche, mois voisins compris', () => {
    // Octobre 2026 commence un jeudi.
    const weeks = monthGrid(2026, 9);
    expect(weeks[0][0]).toEqual({ key: '2026-09-28', inMonth: false });
    expect(weeks[0][3]).toEqual({ key: '2026-10-01', inMonth: true });
    expect(weeks.at(-1)!.at(-1)).toEqual({ key: '2026-11-01', inMonth: false });
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.flat().filter((d) => d.inMonth)).toHaveLength(31);
  });

  it('navigation : jours et mois voisins, d’une année à l’autre', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 });
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 });
  });
});
