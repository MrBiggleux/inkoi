import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentAgendaItems, setBulletDone, setMentionDone } from './docAgenda';

/** Registre d'un jour de la suite partagée avec le cœur (`tasks_cases.json`, #116). */
const { bulletLog } = JSON.parse(
  readFileSync(resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/tasks_cases.json'), 'utf8'),
) as { bulletLog: { pageId: string; day: string; content: unknown } };
const { pageId, day, content } = bulletLog;
const done = (doc: unknown, rowId: string) =>
  documentAgendaItems(pageId, doc, day).find((i) => i.rowId === rowId)?.done;

describe('puces du bullet journal dans le panneau Tâches (#116)', () => {
  it('cocher dans le panneau fait la puce, décocher la rouvre', () => {
    const checked = setBulletDone(content, 'bullet:0', true);
    expect(done(checked, 'bullet:0')).toBe(true);
    expect(JSON.stringify(checked)).toContain('"state":"done"');
    const reopened = setBulletDone(checked, 'bullet:1', false);
    expect(done(reopened, 'bullet:1')).toBe(false);
    // Les autres puces ne bougent pas.
    expect(done(reopened, 'bullet:0')).toBe(true);
    expect(done(reopened, 'bullet:5')).toBe(false);
  });

  it('une sous-tâche se coche seule', () => {
    const checked = setBulletDone(content, 'bullet:5', true);
    expect(done(checked, 'bullet:5')).toBe(true);
    expect(done(checked, 'bullet:4')).toBe(true);
  });

  it('une puce datée se coche par sa date', () => {
    const checked = setMentionDone(content, 'm7', true);
    expect(done(checked, 'm7')).toBe(true);
    expect(done(setMentionDone(content, 'm8', false), 'm8')).toBe(false);
  });

  it('rang inconnu ou identifiant étranger : contenu inchangé', () => {
    expect(JSON.stringify(setBulletDone(content, 'bullet:99', true))).toBe(JSON.stringify(content));
    expect(setBulletDone(content, 'm7', true)).toBe(content);
  });
});
