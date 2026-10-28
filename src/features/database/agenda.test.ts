import { describe, expect, it } from 'vitest';
import {
  agendaItems,
  bucketOf,
  dueReminders,
  isRowDone,
  reminderKey,
  reminderTime,
  setRowDone,
} from './agenda';
import type { DatabaseContent } from './model';

const now = new Date(2026, 9, 21, 10, 0); // 21 oct. 2026, 10:00

function db(overrides: Partial<DatabaseContent> = {}): DatabaseContent {
  return {
    properties: [
      { id: 't', name: 'Tâche', type: 'title' },
      { id: 'd', name: 'Échéance', type: 'date', withTime: true, reminder: '15' },
      {
        id: 's',
        name: 'Statut',
        type: 'select',
        options: [
          { id: 'todo', name: 'À faire', color: 'gray' },
          { id: 'ok', name: 'Terminé', color: 'green', done: true },
        ],
      },
    ],
    rows: [
      {
        id: 'r1',
        cells: { t: 'Appeler Paul', d: '2026-10-21T10:10', s: 'todo' },
        createdAt: '',
        updatedAt: '',
      },
      { id: 'r2', cells: { t: 'Rapport', d: '2026-10-20', s: 'ok' }, createdAt: '', updatedAt: '' },
      { id: 'r3', cells: { t: 'Sans date' }, createdAt: '', updatedAt: '' },
    ],
    views: [],
    ...overrides,
  };
}

describe('agendaItems', () => {
  it('extrait les lignes datées avec leur état', () => {
    const items = agendaItems('p', db());
    expect(items.map((i) => [i.rowId, i.done])).toEqual([
      ['r1', false],
      ['r2', true],
    ]);
  });
});

describe('rappels', () => {
  it("calcule l'heure du rappel, 9 h pour une date sans heure", () => {
    const [timed, dateOnly] = agendaItems('p', db());
    expect(reminderTime(timed)).toEqual(new Date(2026, 9, 21, 9, 55));
    expect(reminderTime(dateOnly)).toEqual(new Date(2026, 9, 20, 8, 45));
  });

  it('ne déclenche que les rappels échus, non terminés et non envoyés', () => {
    const items = agendaItems('p', db());
    expect(dueReminders(items, now, new Set()).map((i) => i.rowId)).toEqual(['r1']);
    expect(dueReminders(items, now, new Set([reminderKey(items[0])]))).toEqual([]);
    expect(dueReminders(items, new Date(2026, 9, 21, 9, 0), new Set())).toEqual([]);
  });
});

describe('état terminé', () => {
  it("utilise une option « terminé » quand il n'y a pas de case à cocher", () => {
    const updated = setRowDone(db(), 'r1', true);
    expect(updated.rows[0].cells.s).toBe('ok');
    expect(isRowDone(updated, updated.rows[0])).toBe(true);
    expect(setRowDone(updated, 'r1', false).rows[0].cells.s).toBe('todo');
  });

  it('préfère une case à cocher', () => {
    const base = db();
    const withCheckbox = {
      ...base,
      properties: [...base.properties, { id: 'c', name: 'Fait', type: 'checkbox' as const }],
    };
    expect(setRowDone(withCheckbox, 'r1', true).rows[0].cells.c).toBe(true);
  });
});

describe('bucketOf', () => {
  it('classe les échéances', () => {
    const item = {
      pageId: 'p',
      rowId: 'r',
      propertyId: 'd',
      title: '',
      reminder: 'none' as const,
      done: false,
    };
    expect(bucketOf({ ...item, date: '2026-10-20' }, now)).toBe('overdue');
    expect(bucketOf({ ...item, date: '2026-10-21T09:00' }, now)).toBe('overdue');
    expect(bucketOf({ ...item, date: '2026-10-21T18:00' }, now)).toBe('today');
    expect(bucketOf({ ...item, date: '2026-10-22' }, now)).toBe('tomorrow');
    expect(bucketOf({ ...item, date: '2026-10-25' }, now)).toBe('week');
    expect(bucketOf({ ...item, date: '2026-12-01' }, now)).toBe('later');
    expect(bucketOf({ ...item, date: '2026-12-01', done: true }, now)).toBe('done');
  });
});
