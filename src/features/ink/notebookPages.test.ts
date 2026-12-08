import { describe, expect, it } from 'vitest';
import { emptyNotebook, lightNotebook, mergeNotebookPages, readNotebook } from '@/lib/notebook';
import type { InkStroke, NotebookContent } from '@/lib/types';
import {
  insertPage,
  insertPdfPages,
  movePage,
  removePage,
  savePayload,
  setPageObjects,
  setPagePaper,
  setPageStrokes,
  withLoadedStrokes,
} from './notebookPages';

const stroke = (id: string) =>
  ({ id, tool: 'pen', color: '#000', size: 3, points: [] }) as InkStroke;
const book = (): NotebookContent => ({
  paper: 'lined',
  paperColor: 'cream',
  pages: [
    { id: 'a', strokes: [stroke('1')] },
    { id: 'b', paper: 'grid', strokeCount: 2 },
    { id: 'c', strokes: [] },
  ],
});

describe('carnet : lecture', () => {
  it('un carnet d’une page (schéma 1) devient sa première page', () => {
    expect(
      readNotebook({ paper: 'dots', strokes: [stroke('1')], decorations: [{ id: 'd' }] }),
    ).toEqual({
      paper: 'dots',
      paperColor: 'cream',
      pages: [{ id: 'p1', strokes: [stroke('1')], decorations: [{ id: 'd' }] }],
    });
    expect(readNotebook(null).pages).toHaveLength(1);
    expect(readNotebook({ pages: [] }).pages).toHaveLength(1);
  });

  it('page légère et écriture du moteur de démo (mêmes règles que le cœur)', () => {
    const full = {
      pages: [
        { id: 'a', strokes: [stroke('1')] },
        { id: 'b', strokes: [stroke('2')] },
      ],
    };
    expect(lightNotebook(full)).toEqual({
      pages: [
        { id: 'a', strokes: [stroke('1')], strokeCount: 1 },
        { id: 'b', strokeCount: 1 },
      ],
    });
    expect(mergeNotebookPages(full, { pages: [{ id: 'b', strokeCount: 1 }, { id: 'n' }] })).toEqual(
      {
        pages: [
          { id: 'b', strokes: [stroke('2')] },
          { id: 'n', strokes: [] },
        ],
      },
    );
  });
});

describe('carnet : opérations sur les pages', () => {
  it('insère après une page, au même papier', () => {
    const [next, id] = insertPage(book(), 'b');
    expect(next.pages.map((p) => p.id)).toEqual(['a', 'b', id, 'c']);
    expect(next.pages[2]).toMatchObject({ paper: 'grid', paperColor: 'cream', strokes: [] });
    expect(insertPage(book())[0].pages).toHaveLength(4);
  });

  it('déplace, retire (jamais la dernière) et change le papier', () => {
    expect(movePage(book(), 'c', 0).pages.map((p) => p.id)).toEqual(['c', 'a', 'b']);
    expect(movePage(book(), 'a', 99).pages.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    expect(removePage(book(), 'b').pages.map((p) => p.id)).toEqual(['a', 'c']);
    const single: NotebookContent = { paper: 'lined', pages: [{ id: 'x', strokes: [] }] };
    expect(removePage(single, 'x')).toBe(single);
    const papered = setPagePaper(book(), 'c', 'music', 'white');
    expect(papered.pages[2]).toMatchObject({ paper: 'music', paperColor: 'white' });
    expect(papered.paper).toBe('music');
  });

  it('tracés : chargés sans écraser, modifiés, enregistrés seulement s’ils ont changé', () => {
    const loaded = withLoadedStrokes(book(), { b: [stroke('2'), stroke('3')], a: [] });
    expect(loaded.pages[0].strokes).toEqual([stroke('1')]);
    expect(loaded.pages[1]).toEqual({
      id: 'b',
      paper: 'grid',
      strokes: [stroke('2'), stroke('3')],
    });
    expect(withLoadedStrokes(loaded, {})).toBe(loaded);
    const drawn = setPageStrokes(loaded, 'c', [stroke('4')]);
    expect(savePayload(drawn, new Set(['c'])).pages).toEqual([
      { id: 'a', strokeCount: 1 },
      { id: 'b', paper: 'grid', strokeCount: 2 },
      { id: 'c', strokes: [stroke('4')] },
    ]);
  });
});

describe('images et textes des pages (#107)', () => {
  it('les pose, les retire, et garde la police du carnet', () => {
    const withObjects = setPageObjects(book(), 'a', { images: [{ id: 'i' }], texts: [] });
    expect(withObjects.pages[0].images).toEqual([{ id: 'i' }]);
    expect('texts' in withObjects.pages[0]).toBe(false);
    expect('images' in setPageObjects(withObjects, 'a', { images: [] }).pages[0]).toBe(false);
    expect(readNotebook({ font: 'kalam', pages: [{ id: 'a' }] }).font).toBe('kalam');
    expect('font' in readNotebook({ pages: [{ id: 'a' }] })).toBe(false);
  });
});

describe("pages d'un PDF importé (#108)", () => {
  const bg = (page: number) => ({ ref: 'cours.pdf', page, width: 595, height: 842 });

  it("remplace la page vierge d'un carnet neuf", () => {
    const [next, first] = insertPdfPages(emptyNotebook(), [bg(1), bg(2)]);
    expect(next.pages.map((p) => (p.pdf as { page: number }).page)).toEqual([1, 2]);
    expect(next.pages[0]).toMatchObject({ id: first, paper: 'blank', paperColor: 'white' });
  });

  it('insère après la page donnée sans rien retirer', () => {
    const [start] = insertPdfPages(emptyNotebook(), [bg(1)]);
    const [next] = insertPdfPages(start, [bg(1), bg(2)], start.pages[0].id);
    expect(next.pages).toHaveLength(3);
    expect(next.pages[0]).toBe(start.pages[0]);
  });
});

describe('taille propre d’une page (ADR 0022, lot 1)', () => {
  // Rien ne lit ni n'écrit encore `size` à l'écran : un carnet qui en porte (reçu d'un autre
  // appareil, d'une archive) doit le garder tel quel à chaque enregistrement, sinon cette version
  // l'effacerait sans le dire. Le cœur, lui, valide la taille et pose le schéma.
  const size = { width: 841.89, height: 595.28 };
  const received = () =>
    readNotebook({
      paper: 'lined',
      pages: [
        { id: 'a', strokes: [stroke('1')] },
        { id: 'b', size, strokeCount: 2 },
        { id: 'c', size, strokes: [stroke('2')] },
      ],
    });

  it('survit à la lecture, aux opérations sur les pages et à l’enregistrement', () => {
    let notebook = received();
    expect(notebook.pages.map((p) => p.size)).toEqual([undefined, size, size]);
    notebook = withLoadedStrokes(notebook, { b: [stroke('3'), stroke('4')] });
    notebook = setPageStrokes(notebook, 'c', [stroke('2'), stroke('5')]);
    notebook = setPagePaper(notebook, 'b', 'grid', 'white');
    notebook = setPageObjects(notebook, 'c', { images: [{ id: 'i' }] });
    notebook = movePage(notebook, 'c', 0);
    [notebook] = insertPage(notebook, 'c');
    expect(notebook.pages.find((p) => p.id === 'b')?.size).toEqual(size);
    expect(notebook.pages.find((p) => p.id === 'c')?.size).toEqual(size);

    // Page modifiée (avec ses tracés) ou non (sans eux) : la taille part avec les champs.
    const payload = savePayload(notebook, new Set(['c']));
    const sent = (id: string) => payload.pages.find((p) => p.id === id);
    expect(sent('c')).toMatchObject({ size, strokes: [stroke('2'), stroke('5')] });
    expect(sent('b')).toEqual({
      id: 'b',
      size,
      paper: 'grid',
      paperColor: 'white',
      strokeCount: 2,
    });
  });

  it('est gardée par la page allégée et par l’écriture du moteur de démonstration', () => {
    const stored = {
      paper: 'lined',
      pages: [{ id: 'a' }, { id: 'b', size, strokes: [stroke('1')] }],
    };
    expect(lightNotebook(stored)).toMatchObject({ pages: [{ id: 'a' }, { size, strokeCount: 1 }] });
    const merged = mergeNotebookPages(stored, {
      paper: 'lined',
      pages: [{ id: 'a' }, { id: 'b', size, strokeCount: 1 }],
    });
    expect(merged).toMatchObject({
      pages: [{ id: 'a' }, { id: 'b', size, strokes: [stroke('1')] }],
    });
  });
});
