import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { readKeep } from './demoKeep';

const note = (value: object) => strToU8(JSON.stringify(value));
const ZIP = zipSync({
  'Takeout/Keep/Idées.json': note({ title: 'Idées', textContent: 'Un\n\nDeux', isTrashed: false }),
  'Takeout/Keep/Courses.json': note({
    title: 'Courses',
    listContent: [
      { text: 'Lait', isChecked: true },
      { text: 'Pain', isChecked: false },
    ],
  }),
  'Takeout/Keep/Vieille.json': note({ title: 'Vieille', textContent: 'x', isTrashed: true }),
  'Takeout/Agenda/infos.json': note({ name: 'pas une note' }),
});

describe('import Google Keep (démo)', () => {
  it('convertit texte et listes, ignore la corbeille et les doublons', () => {
    const first = readKeep(ZIP, new Set());
    expect(first.pages.map((p) => p.title).sort()).toEqual(['Courses', 'Idées']);
    const courses = first.pages.find((p) => p.title === 'Courses')!;
    expect(JSON.stringify(courses.content)).toContain('"checked":true');
    const idees = first.pages.find((p) => p.title === 'Idées')!;
    expect((idees.content as { content: unknown[] }).content).toHaveLength(3);
    const again = readKeep(ZIP, new Set(first.pages.map((p) => p.id)));
    expect(again.pages).toHaveLength(0);
    expect(again.report.skipped).toBe(2);
  });
});
