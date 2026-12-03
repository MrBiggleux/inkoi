import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { reminderTime, type AgendaItem } from '@/features/database/agenda';
import { createDemoBackend } from './backend/demo';
import { databaseTasks, documentTasks, type TaskItem } from './tasks';

interface Case {
  pageId: string;
  content: unknown;
  expected: TaskItem[];
}

/** Suite de cas partagée avec le cœur (`tasks.rs`, #98) : mêmes tâches, même ordre. */
const suite = JSON.parse(
  readFileSync(resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/tasks_cases.json'), 'utf8'),
) as {
  database: Case;
  document: Case;
  taskDetails: Case;
  cardTasks: Case;
  bulletLog: Case & { day: string; expectedWithoutDay: TaskItem[] };
  reminders: { cases: { date: string; reminder: string; at: string | null }[] };
};

const pad = (n: number) => String(n).padStart(2, '0');
const local = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

describe('tâches partagées avec le cœur (#98)', () => {
  it('bases de données', () => {
    const { pageId, content, expected } = suite.database;
    expect(databaseTasks(pageId, content)).toEqual(expected);
  });

  it('documents', () => {
    const { pageId, content, expected } = suite.document;
    expect(documentTasks(pageId, content)).toEqual(expected);
  });

  it('détails des cases à cocher : échéance, rappel, priorité, indicateur, répétition', () => {
    const { pageId, content, expected } = suite.taskDetails;
    expect(documentTasks(pageId, content)).toEqual(expected);
  });

  it('tâche qui ne contient qu’une carte : le titre de la carte, sinon son adresse', () => {
    const { pageId, content, expected } = suite.cardTasks;
    expect(documentTasks(pageId, content)).toEqual(expected);
  });

  it('puces du bullet journal : registre du jour et dates écrites (#116)', () => {
    const { pageId, content, day, expected, expectedWithoutDay } = suite.bulletLog;
    expect(documentTasks(pageId, content, day)).toEqual(expected);
    expect(documentTasks(pageId, content)).toEqual(expectedWithoutDay);
  });

  it('heure des rappels', () => {
    for (const c of suite.reminders.cases) {
      const at = reminderTime({ date: c.date, reminder: c.reminder } as AgendaItem);
      expect(at && local(at)).toBe(c.at);
    }
  });

  it('le moteur de démo liste les tâches de ses pages', async () => {
    const demo = createDemoBackend();
    const page = await demo.createPage({ parentId: null, title: 'Doc', kind: 'document' });
    await demo.updatePage(page.id, { content: suite.document.content });
    const tasks = (await demo.listTasks()).filter((task) => task.pageId === page.id);
    expect(tasks.map((task) => task.rowId)).toEqual(['m1', 'm3', 'm4', 'm5', 'm6']);
    expect(await demo.backgroundSettings()).toBeNull();
  });
});
