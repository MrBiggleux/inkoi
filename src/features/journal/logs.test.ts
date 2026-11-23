import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import {
  bujoLogs,
  indexOutline,
  logOf,
  logPage,
  nearestLog,
  parentLog,
  readLog,
  shiftLog,
  withLog,
  type LogInfo,
} from './logs';

const page = (id: string, updatedAt = '2026-11-01T00:00:00Z') =>
  ({ id, title: id, updatedAt }) as unknown as PageSummary;
const meta = (info: unknown) =>
  ({ appearance: { accent: 'teal', bujo: info } }) as unknown as PageMeta;

const labels = {
  index: 'Bullet journal',
  future: (year: string) => `Registre futur ${year}`,
  calendar: 'Calendrier',
  tasks: 'Tâches',
};

describe('logs du bullet journal (#114)', () => {
  it('lit la marque et refuse une période mal formée', () => {
    expect(readLog({ bujo: { kind: 'index', period: '' } })).toEqual({ kind: 'index', period: '' });
    expect(readLog({ bujo: { kind: 'daily', period: '2026-11-23' } })?.period).toBe('2026-11-23');
    expect(readLog({ bujo: { kind: 'monthly', period: '2026-13' } })).toBeNull();
    expect(readLog({ bujo: { kind: 'future', period: '26' } })).toBeNull();
    expect(readLog({ bujo: { kind: 'weekly', period: '' } })).toBeNull();
    expect(readLog({ journal: { date: '2026-11-23' } })).toBeNull();
    expect(readLog(null)).toBeNull();
  });

  it('pose la marque en gardant le reste de l’apparence', () => {
    expect(withLog({ accent: 'teal' }, { kind: 'future', period: '2027' })).toEqual({
      accent: 'teal',
      bujo: { kind: 'future', period: '2027' },
    });
  });

  it('périodes, parents et voisins', () => {
    expect(logOf('daily', '2026-11-23')).toEqual({ kind: 'daily', period: '2026-11-23' });
    expect(logOf('monthly', '2026-11-23').period).toBe('2026-11');
    expect(logOf('future', '2026-11-23').period).toBe('2026');
    expect(parentLog({ kind: 'daily', period: '2026-11-23' })).toEqual({
      kind: 'monthly',
      period: '2026-11',
    });
    expect(parentLog({ kind: 'monthly', period: '2026-11' })?.kind).toBe('index');
    expect(parentLog({ kind: 'future', period: '2026' })?.kind).toBe('index');
    expect(parentLog({ kind: 'index', period: '' })).toBeNull();
    expect(shiftLog({ kind: 'daily', period: '2026-12-31' }, 1)?.period).toBe('2027-01-01');
    expect(shiftLog({ kind: 'monthly', period: '2026-01' }, -1)?.period).toBe('2025-12');
    expect(shiftLog({ kind: 'future', period: '2026' }, 1)?.period).toBe('2027');
    expect(shiftLog({ kind: 'index', period: '' }, 1)).toBeNull();
  });

  it('la page la plus récente l’emporte, et la flèche saute les jours sans log', () => {
    const pages = [
      page('a', '2026-11-01T00:00:00Z'),
      page('b', '2026-11-02T00:00:00Z'),
      page('c'),
      page('d'),
      page('plain'),
    ];
    const metas = new Map([
      ['a', meta({ kind: 'daily', period: '2026-11-20' })],
      ['b', meta({ kind: 'daily', period: '2026-11-20' })],
      ['c', meta({ kind: 'daily', period: '2026-11-23' })],
      ['d', meta({ kind: 'daily', period: '2026-11-25' })],
    ]);
    const logs = bujoLogs(pages, metas);
    expect(logs.size).toBe(3);
    expect(logs.get('daily:2026-11-20')?.page.id).toBe('b');
    const today: LogInfo = { kind: 'daily', period: '2026-11-23' };
    expect(nearestLog(logs, today, -1)?.page.id).toBe('b');
    expect(nearestLog(logs, today, 1)?.page.id).toBe('d');
    expect(nearestLog(logs, { kind: 'daily', period: '2026-11-25' }, 1)).toBeNull();
    expect(nearestLog(logs, { kind: 'monthly', period: '2026-11' }, -1)).toBeNull();
  });

  it('index : années récentes d’abord, mois et jours dans l’ordre', () => {
    const pages = ['f26', 'm11', 'm03', 'd1', 'd2', 'd0', 'm25'].map((id) => page(id));
    const metas = new Map([
      ['f26', meta({ kind: 'future', period: '2026' })],
      ['m11', meta({ kind: 'monthly', period: '2026-11' })],
      ['m03', meta({ kind: 'monthly', period: '2026-03' })],
      ['d2', meta({ kind: 'daily', period: '2026-11-23' })],
      ['d1', meta({ kind: 'daily', period: '2026-11-02' })],
      // Un jour sans registre du mois : son mois apparaît quand même.
      ['d0', meta({ kind: 'daily', period: '2025-12-31' })],
      ['m25', meta({ kind: 'index', period: '' })],
    ]);
    const outline = indexOutline(bujoLogs(pages, metas));
    expect(outline.map((y) => y.year)).toEqual(['2026', '2025']);
    expect(outline[0].future?.id).toBe('f26');
    expect(outline[0].months.map((m) => m.period)).toEqual(['2026-03', '2026-11']);
    expect(outline[0].months[1].days.map((d) => d.page.id)).toEqual(['d1', 'd2']);
    expect(outline[1].future).toBeNull();
    expect(outline[1].months[0].page).toBeNull();
    expect(outline[1].months[0].days[0].page.id).toBe('d0');
  });

  it('contenu généré : registre futur, mois et jour', () => {
    const future = logPage({ kind: 'future', period: '2027' }, labels, 'fr-FR');
    expect(future.title).toBe('Registre futur 2027');
    const blocks = (future.content as { content: { type: string }[] }).content;
    expect(blocks.filter((b) => b.type === 'heading')).toHaveLength(12);
    expect(blocks.filter((b) => b.type === 'bulletLog')).toHaveLength(12);

    const month = logPage({ kind: 'monthly', period: '2026-02' }, labels, 'fr-FR');
    expect(month.title).toBe('Février 2026');
    const [, calendar, , tasks] = (month.content as { content: { content: unknown[] }[] }).content;
    expect(calendar.content).toHaveLength(28);
    expect(JSON.stringify(calendar.content[0])).toContain('"1 dim.');
    expect(JSON.stringify(tasks)).toContain('"kind":"task"');

    const day = logPage({ kind: 'daily', period: '2026-11-23' }, labels, 'fr-FR');
    expect(day.title).toBe('Lundi 23 novembre');
    expect(logPage({ kind: 'index', period: '' }, labels, 'fr-FR').title).toBe('Bullet journal');
  });
});
