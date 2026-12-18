import { describe, expect, it } from 'vitest';
import type { DatabaseContent } from '@/features/database/model';
import { cellValue } from '@/features/database/values';
import { readTexts } from '@/features/ink/pageObjects';
import { readPortfolio } from '@/features/portfolio/ops';
import { readItems } from '@/features/whiteboard/model';
import { documentTasks } from '@/lib/tasks';
import type { NotebookContent } from '@/lib/types';
import { TEMPLATES } from './catalog';

const build = (id: string) => TEMPLATES.find((t) => t.id === id)!.build();
const json = (value: unknown) => JSON.stringify(value);

describe('modèles par usage (#118)', () => {
  it('réunion : les actions datées rejoignent le panneau Tâches', () => {
    const meeting = build('reunion');
    const tasks = documentTasks('reunion', meeting.content);
    expect(tasks).toHaveLength(3);
    expect(tasks.map((task) => task.done)).toEqual([false, false, true]);
    expect(tasks.every((task) => /^\d{4}-\d{2}-\d{2}$/.test(task.date))).toBe(true);
    // Le titre de la tâche est le texte de l'action, sans la date.
    expect(tasks[0].title).not.toContain('@');
  });

  it('lecture : avancement calculé et fiche de chaque livre', () => {
    const reading = build('lecture');
    const db = reading.content as DatabaseContent & { rows: { content?: unknown }[] };
    const progress = db.properties.find((p) => p.type === 'formula')!;
    // Dune : 312 pages lues sur 896.
    expect(cellValue(db, db.rows[1], progress)).toBe(35);
    expect(cellValue(db, db.rows[0], progress)).toBe(100);
    for (const row of db.rows) expect(json(row.content)).toContain('"blockquote"');
  });

  it('voyage : photos et carte simplifiée lisibles', () => {
    const trip = build('voyage');
    const photos = trip.children!.find((c) => c.kind === 'portfolio')!;
    expect(readPortfolio(photos.content).ok).toBe(true);
    // La carte : une page Tableau blanc (ADR 0023 § 5), plus un diagramme en mode tableau.
    expect(trip.children!.some((c) => c.kind === 'diagram')).toBe(false);
    const map = trip.children!.find((c) => c.kind === 'whiteboard')!;
    const items = (map.content as { items: Record<string, unknown>[] }).items;
    // Les liens sous les formes, dans l'ordre du diagramme, sans clé : le cœur les empile.
    expect(items.map((item) => item.type)).toEqual([
      ...Array<string>(4).fill('connector'),
      ...Array<string>(5).fill('shape'),
      'note',
    ]);
    expect(items.some((item) => 'z' in item)).toBe(false);
    const { objects, connectors, strokes } = readItems(items);
    expect(objects).toHaveLength(6);
    expect(connectors.every((c) => c.dashed && c.from.point && c.to.point)).toBe(true);
    expect(strokes).toEqual([]);
  });

  it('Cornell : zones nommées dans le carnet, résumé encadré dans le document', () => {
    const notebook = build('cornell').content as NotebookContent;
    expect(readTexts(notebook.pages[0].texts)).toHaveLength(3);
    const document = build('cornellDoc');
    expect(document.kind).toBe('document');
    expect(json(document.content)).toContain('"widths":[1,2]');
    expect(json(document.content)).toContain('"type":"callout"');
  });
});
