import { describe, expect, it } from 'vitest';
import { nextOccurrence } from '@/lib/tasks';
import {
  hasDetails,
  readTaskDetails,
  reminderIn,
  rolledOver,
  setTaskAttrs,
  setTaskDone,
  taskDonePatch,
  type TaskDetails,
} from './taskDetails';

const details = (over: Partial<TaskDetails>): TaskDetails => ({
  ...readTaskDetails({}),
  ...over,
});

describe('détails des tâches', () => {
  it('lit des attributs quelconques sans planter', () => {
    expect(
      readTaskDetails({
        id: 't1',
        due: '2026-13-01',
        time: '9h',
        reminder: '42',
        repeat: 'hourly',
        priority: 'urgent',
        flagged: 'oui',
      }),
    ).toEqual({
      id: 't1',
      due: null,
      time: null,
      reminder: 'none',
      repeat: null,
      priority: null,
      flagged: false,
    });
    expect(readTaskDetails({ reminder: 'at:2026-11-24T14:00' }).reminder).toBe(
      'at:2026-11-24T14:00',
    );
    expect(hasDetails(readTaskDetails({}))).toBe(false);
    expect(hasDetails(details({ flagged: true }))).toBe(true);
  });

  it('calcule l’échéance suivante', () => {
    expect(nextOccurrence('2026-11-23', 'daily')).toBe('2026-11-24');
    expect(nextOccurrence('2026-11-27', 'weekdays')).toBe('2026-11-30');
    expect(nextOccurrence('2026-11-23', 'weekly')).toBe('2026-11-30');
    expect(nextOccurrence('2026-01-31', 'monthly')).toBe('2026-02-28');
    expect(nextOccurrence('2026-12-15', 'monthly')).toBe('2027-01-15');
    expect(nextOccurrence('2028-02-29', 'yearly')).toBe('2029-02-28');
  });

  it('fait avancer une tâche répétée et son rappel', () => {
    expect(rolledOver(details({ due: '2026-11-23' }))).toBeNull();
    expect(
      rolledOver(details({ due: '2026-11-23', repeat: 'weekly', reminder: 'at:2026-11-22T18:30' })),
    ).toEqual({ due: '2026-11-30', reminder: 'at:2026-11-29T18:30' });
    expect(rolledOver(details({ due: '2026-11-23', repeat: 'daily', reminder: '15' }))).toEqual({
      due: '2026-11-24',
      reminder: '15',
    });
  });

  it('pose un rappel dans N minutes', () => {
    const now = new Date(2026, 10, 23, 23, 30);
    expect(reminderIn(details({}), 60, now)).toEqual({
      due: '2026-11-24',
      reminder: 'at:2026-11-24T00:30',
    });
    expect(reminderIn(details({ due: '2026-12-01' }), 240, now).due).toBe('2026-12-01');
  });

  it('coche depuis le panneau, ou fait avancer une tâche répétée', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { id: 'a', checked: false, due: '2026-11-23' } },
            {
              type: 'taskItem',
              attrs: { id: 'b', checked: false, due: '2026-11-23', repeat: 'daily' },
            },
          ],
        },
      ],
    };
    const items = (c: unknown) =>
      (c as typeof doc).content[0].content.map((i) => i.attrs as Record<string, unknown>);
    const a = items(setTaskDone(doc, 'a', true));
    expect(a[0].checked).toBe(true);
    const b = items(setTaskDone(doc, 'b', true));
    expect(b[1]).toMatchObject({ checked: false, due: '2026-11-24' });
    expect(items(setTaskDone(doc, 'zzz', true))).toEqual(items(doc));

    // Relecture de la PR 511 : l'état calculé une fois et posé deux fois (réécriture reprise)
    // ne fait avancer une tâche répétée que d'une échéance ; `setTaskDone` deux fois l'avancerait.
    const patch = taskDonePatch(doc, 'b', true)!;
    const twice = setTaskAttrs(setTaskAttrs(doc, 'b', patch), 'b', patch);
    expect(items(twice)[1]).toMatchObject({ checked: false, due: '2026-11-24' });
    expect(items(setTaskDone(setTaskDone(doc, 'b', true), 'b', true))[1].due).toBe('2026-11-25');
    expect(taskDonePatch(doc, 'zzz', true)).toBeNull();
  });
});
