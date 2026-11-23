import { describe, expect, it } from 'vitest';
import { readTexts } from '@/features/ink/pageObjects';
import { PAGE_HEIGHT, PAGE_WIDTH } from '@/features/ink/strokes';
import { DOT, trackerSheets, type SheetLabels } from './trackerSheets';

const labels: SheetLabels = {
  habits: 'Habitudes',
  mood: 'Humeur',
  reading: 'Lectures',
  book: 'Livre',
  author: 'Auteur',
  started: 'Début',
  finished: 'Fin',
  rating: 'Note',
  moods: ['Mauvaise', 'Difficile', 'Ordinaire', 'Bonne', 'Excellente'],
  hint: 'Cochez au stylet.',
};
const months = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];

describe('gabarits manuscrits des suivis (#115)', () => {
  const notebook = trackerSheets(labels, { month: 'Novembre 2026', year: '2026', months });

  it('trois pages sur papier pointillé', () => {
    expect(notebook.paper).toBe('dots');
    expect(notebook.pages).toHaveLength(3);
    expect(new Set(notebook.pages.map((p) => p.id)).size).toBe(3);
  });

  it('traits droits sur les points du papier, dans la page', () => {
    const strokes = notebook.pages.flatMap((p) => p.strokes ?? []);
    expect(new Set(strokes.map((s) => s.id)).size).toBe(strokes.length);
    for (const s of strokes) {
      expect(s.points).toHaveLength(2);
      for (const { x, y } of s.points) {
        expect((x - 5) % DOT).toBe(0);
        expect((y - 2) % DOT).toBe(0);
        expect(x).toBeLessThanOrEqual(PAGE_WIDTH);
        expect(y).toBeLessThanOrEqual(PAGE_HEIGHT);
      }
    }
  });

  it('textes lisibles par le carnet : titres, jours, mois, légende', () => {
    const [habits, mood, reading] = notebook.pages.map((p) =>
      readTexts(p.texts).map((t) => t.text),
    );
    expect(habits[0]).toBe('Habitudes · Novembre 2026');
    expect(habits).toContain('31');
    expect(mood).toEqual(expect.arrayContaining(['Humeur · 2026', 'N', '5 Excellente']));
    expect(reading).toEqual(expect.arrayContaining(['Lectures · 2026', 'Livre', 'Note']));
    for (const page of notebook.pages)
      expect(readTexts(page.texts)).toHaveLength(page.texts!.length);
  });
});
