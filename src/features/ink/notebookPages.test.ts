import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyNotebook, lightNotebook, mergeNotebookPages, readNotebook } from '@/lib/notebook';
import type { InkStroke, NotebookContent } from '@/lib/types';
import {
  duplicatePage,
  insertPage,
  insertPdfPages,
  movePage,
  putPageBack,
  removePage,
  savePayload,
  setPageDecorations,
  setPageObjects,
  setPagePaper,
  setPageStrokes,
  takePage,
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

describe('dupliquer une page (#666)', () => {
  const pdf = { ref: 'planificateur.pdf', page: 4, width: 841.89, height: 595.28 };
  const size = { width: 841.89, height: 595.28 };
  /** Une semaine remplie d'un planificateur : fond PDF, taille, encre, objets, décorations. */
  const week = (): NotebookContent => ({
    paper: 'lined',
    paperColor: 'cream',
    pages: [
      { id: 'sommaire', strokes: [] },
      {
        id: 'semaine',
        paper: 'blank',
        paperColor: 'white',
        size,
        pdf,
        strokes: [stroke('s1'), stroke('s2')],
        images: [{ id: 'i1', ref: 'photo.png', x: 10, y: 20, width: 100, ratio: 1, rotate: 0 }],
        texts: [{ id: 't1', text: 'Lundi : soupe', x: 5, y: 6, width: 200, size: 24 }],
        decorations: [{ id: 'd1', type: 'sticker', ref: 'star', tone: 'accent', x: 1, y: 2 }],
      },
      { id: 'notes', strokes: [stroke('n1')] },
    ],
  });
  /** Identifiants dans l'ordre 1, 2, 3… : ceux d'une copie se reconnaissent. */
  const counter = () => {
    let n = 0;
    return () => `neuf-${++n}`;
  };
  const made = (result: ReturnType<typeof duplicatePage>) => {
    if ('refused' in result) throw new Error(`refusé : ${result.refused}`);
    return result;
  };
  const idsOf = (list: unknown[] | undefined) => (list ?? []).map((o) => (o as { id: string }).id);

  it('copie entière : juste après, avec papier, taille, fond PDF, tracés, objets et décorations', () => {
    const before = week();
    const { notebook, pageId } = made(duplicatePage(before, 'semaine', 'full', counter()));
    expect(notebook.pages.map((p) => p.id)).toEqual(['sommaire', 'semaine', pageId, 'notes']);
    const [source, copy] = [notebook.pages[1], notebook.pages[2]];
    // La page d'origine n'est pas réécrite : c'est le même objet.
    expect(source).toBe(before.pages[1]);
    expect(copy).toEqual({
      id: 'neuf-1',
      paper: 'blank',
      paperColor: 'white',
      size,
      pdf,
      strokes: [
        { ...stroke('s1'), id: 'neuf-2' },
        { ...stroke('s2'), id: 'neuf-3' },
      ],
      images: [{ ...(source.images![0] as object), id: 'neuf-4' }],
      texts: [{ ...(source.texts![0] as object), id: 'neuf-5' }],
      decorations: [{ ...(source.decorations![0] as object), id: 'neuf-6' }],
    });
  });

  it('la copie a ses propres identifiants : page, tracés, images, textes, décorations', () => {
    const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
    const [source, copy] = [notebook.pages[1], notebook.pages[2]];
    const all = (page: NotebookContent['pages'][number]) => [
      page.id,
      ...idsOf(page.strokes),
      ...idsOf(page.images),
      ...idsOf(page.texts),
      ...idsOf(page.decorations),
    ];
    expect(copy.id).toBe(pageId);
    expect(all(copy)).toHaveLength(all(source).length);
    // Aucun identifiant de la copie n'est déjà pris dans le carnet, et aucun n'y est en double.
    const taken = new Set(notebook.pages.filter((p) => p !== copy).flatMap(all));
    expect(all(copy).filter((id) => taken.has(id))).toEqual([]);
    expect(new Set(all(copy)).size).toBe(all(copy).length);
  });

  it('copie vierge : le papier, la taille et le fond PDF, rien d’autre', () => {
    const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'blank', counter()));
    expect(notebook.pages.map((p) => p.id)).toEqual(['sommaire', 'semaine', pageId, 'notes']);
    expect(notebook.pages[2]).toEqual({
      id: 'neuf-1',
      paper: 'blank',
      paperColor: 'white',
      size,
      pdf,
      strokes: [],
    });
  });

  it('le PDF de fond n’est pas recopié : même pièce jointe, même page du PDF', () => {
    for (const mode of ['full', 'blank'] as const) {
      const { notebook } = made(duplicatePage(week(), 'semaine', mode));
      expect(notebook.pages[2].pdf).toBe(notebook.pages[1].pdf);
    }
  });

  it('une page dont les tracés ne sont pas chargés n’est pas copiée en entier', () => {
    const light: NotebookContent = {
      paper: 'lined',
      pages: [
        { id: 'a', strokes: [] },
        { id: 'b', pdf, strokeCount: 40 },
      ],
    };
    // Copiée telle quelle, elle arriverait au cœur sans tracés : une page neuve et vide.
    expect(duplicatePage(light, 'b', 'full')).toEqual({ refused: 'unloaded' });
    // Une fois ses tracés lus, elle se copie avec eux.
    const loaded = withLoadedStrokes(light, { b: [stroke('1'), stroke('2')] });
    expect(made(duplicatePage(loaded, 'b', 'full')).notebook.pages[2].strokes).toHaveLength(2);
    // La copie vierge n'en a pas besoin.
    expect(made(duplicatePage(light, 'b', 'blank')).notebook.pages[2]).toMatchObject({
      pdf,
      strokes: [],
    });
  });

  it('la taille est recopiée telle quelle, jamais inventée', () => {
    const sized = made(duplicatePage(week(), 'semaine', 'blank')).notebook;
    expect(sized.pages[2].size).toBe(sized.pages[1].size);
    // Une page sans taille propre (un A4) donne une copie sans `size`.
    const plain = made(duplicatePage(week(), 'notes', 'full')).notebook;
    expect('size' in plain.pages[3]).toBe(false);
  });

  it('une taille que le cœur refuserait sur une page neuve n’est pas recopiée : la copie est refusée', () => {
    // Reçue d'un autre appareil ou d'une archive, tolérée sur la page qui la porte déjà (ADR 0022
    // §1) ; sur une page neuve, le cœur refuserait tout l'enregistrement du carnet.
    for (const bad of [{ width: 100, height: 1000 }, { width: 100 }, 'A4', 12]) {
      const notebook: NotebookContent = {
        paper: 'lined',
        pages: [{ id: 'a', strokes: [], size: bad }],
      };
      for (const mode of ['full', 'blank'] as const)
        expect(duplicatePage(notebook, 'a', mode)).toEqual({ refused: 'size' });
    }
    // `null` vaut « pas de taille » pour le cœur comme pour l'écran.
    const none: NotebookContent = { paper: 'lined', pages: [{ id: 'a', strokes: [], size: null }] };
    expect(made(duplicatePage(none, 'a', 'full')).notebook.pages).toHaveLength(2);
  });

  it('un champ que cette version ne connaît pas n’est pas recopié', () => {
    // Il pourrait porter des identifiants, que la copie partagerait avec la page d'origine.
    const notebook = readNotebook({
      pages: [{ id: 'a', strokes: [], calques: [{ id: 'c1' }] }],
    });
    const { notebook: next } = made(duplicatePage(notebook, 'a', 'full'));
    expect(next.pages[0]).toHaveProperty('calques');
    expect(next.pages[1]).not.toHaveProperty('calques');
  });

  it('une page absente n’est pas copiée', () => {
    expect(duplicatePage(week(), 'ailleurs', 'full')).toEqual({ refused: 'missing' });
  });

  it('modifier la copie ne change pas la page d’origine, et inversement', () => {
    const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
    const source = structuredClone(notebook.pages[1]);
    const copy = structuredClone(notebook.pages[2]);
    // Sur la copie : un tracé effacé, un texte retiré, une décoration de plus.
    let next = setPageStrokes(notebook, pageId, notebook.pages[2].strokes!.slice(1));
    next = setPageObjects(next, pageId, { texts: [] });
    next = setPageDecorations(next, pageId, [...notebook.pages[2].decorations!, { id: 'd9' }]);
    expect(next.pages[1]).toEqual(source);
    // Sur la page d'origine : tout est effacé.
    let other = setPageStrokes(notebook, 'semaine', []);
    other = setPageObjects(other, 'semaine', { images: [], texts: [] });
    other = setPageDecorations(other, 'semaine', []);
    expect(other.pages[2]).toEqual(copy);
  });

  it('s’enregistre avec ses tracés ; la page d’origine part sans les siens', () => {
    const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
    const payload = savePayload(notebook, new Set([pageId]));
    expect(payload.pages[2].strokes).toHaveLength(2);
    expect(payload.pages[1]).not.toHaveProperty('strokes');
    expect(payload.pages[1].strokeCount).toBe(2);
    // Le moteur de démonstration, comme le cœur, garde alors les tracés de la page d'origine.
    const stored = mergeNotebookPages(week(), payload) as NotebookContent;
    expect(idsOf(stored.pages[1].strokes)).toEqual(['s1', 's2']);
    expect(stored.pages[2].strokes).toHaveLength(2);
  });

  describe('annuler et rétablir', () => {
    it('la page retirée revient à sa place, la même', () => {
      const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
      const taken = takePage(notebook, pageId)!;
      expect(taken.notebook.pages.map((p) => p.id)).toEqual(['sommaire', 'semaine', 'notes']);
      const back = putPageBack(taken.notebook, taken.taken)!;
      expect(back.pages.map((p) => p.id)).toEqual(['sommaire', 'semaine', pageId, 'notes']);
      expect(back.pages[2]).toBe(notebook.pages[2]);
    });

    it('elle revient après la page qui la précédait, même déplacée ; sinon à son rang', () => {
      const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
      const { notebook: without, taken } = takePage(notebook, pageId)!;
      const moved = movePage(without, 'semaine', 2);
      expect(putPageBack(moved, taken)!.pages.map((p) => p.id)).toEqual([
        'sommaire',
        'notes',
        'semaine',
        pageId,
      ]);
      // La page qui la précédait a été supprimée : au même rang, borné au carnet.
      const gone = removePage(without, 'semaine');
      expect(putPageBack(gone, taken)!.pages.map((p) => p.id)).toEqual([
        'sommaire',
        'notes',
        pageId,
      ]);
      // Première du carnet : elle le redevient.
      const first = takePage(notebook, 'sommaire')!;
      expect(putPageBack(first.notebook, first.taken)!.pages[0].id).toBe('sommaire');
    });

    it('ne retire ni la dernière page, ni une page absente, ni une page aux tracés non chargés', () => {
      const single: NotebookContent = { paper: 'lined', pages: [{ id: 'x', strokes: [] }] };
      expect(takePage(single, 'x')).toBeNull();
      expect(takePage(week(), 'ailleurs')).toBeNull();
      // Retirée, sa ligne disparaît du cœur avec ses tracés : rétablir la rendrait vide.
      const light: NotebookContent = {
        paper: 'lined',
        pages: [
          { id: 'a', strokes: [] },
          { id: 'b', strokeCount: 3 },
        ],
      };
      expect(takePage(light, 'b')).toBeNull();
    });

    it('ne remet pas une page déjà dans le carnet', () => {
      const { notebook, pageId } = made(duplicatePage(week(), 'semaine', 'full'));
      const { taken } = takePage(notebook, pageId)!;
      expect(putPageBack(notebook, taken)).toBeNull();
    });
  });
});

describe('ce que l’interface écrit pour une copie (#666)', () => {
  // Donnée partagée avec l'essai de synchronisation du cœur
  // (`crates/inkoi-sync/tests/notebook_duplicate.rs`) : `stored` est le carnet tel que le cœur le
  // garde, `written` ce que l'interface lui envoie après « Dupliquer la page » sur une page
  // jamais affichée. L'essai Rust rejoue `written` entre deux appareils : il porte donc sur ce
  // que cette fonction produit, pas sur une imitation. À refaire avec `DUPLICATE_FIXTURE=write`.
  const file = path.resolve(__dirname, 'test-fixtures/duplicatedPage.json');
  const ref = '5f0c7a52-8a41-4c0b-9d53-2f7f6f0f1c11.pdf';
  const photo = '0d7b1c3e-6a2f-4e58-b1c9-7e0a4d5c2b90.png';
  const ink = (id: string, x: number): InkStroke => ({
    id,
    tool: 'pen',
    color: '#23324d',
    size: 3,
    points: [
      { x, y: 120, p: 0.5 },
      { x: x + 40, y: 160, p: 0.6 },
    ],
  });
  const stored: NotebookContent = {
    paper: 'lined',
    paperColor: 'cream',
    pages: [
      { id: 'sommaire', strokes: [ink('s0', 10)] },
      {
        id: 'semaine',
        paper: 'blank',
        paperColor: 'white',
        size: { width: 841.89, height: 595.28 },
        pdf: { ref, page: 4, width: 841.89, height: 595.28 },
        strokes: [ink('a', 100), ink('b', 300)],
        images: [{ id: 'i1', ref: photo, x: 500, y: 300, width: 200, ratio: 1, rotate: 0 }],
        texts: [
          {
            id: 't1',
            text: 'Lundi : soupe',
            x: 60,
            y: 80,
            width: 240,
            size: 24,
            color: '#23324d',
            rotate: 0,
          },
        ],
        decorations: [
          {
            id: 'd1',
            type: 'sticker',
            ref: 'star',
            tone: 'accent',
            x: 800,
            y: 90,
            size: 120,
            rotate: 0,
          },
        ],
      },
      { id: 'notes', strokes: [ink('n1', 50)] },
    ],
  };

  /** Le geste de l'éditeur : carnet ouvert allégé, tracés lus, copie, enregistrement. */
  function written() {
    let n = 0;
    const opened = readNotebook(lightNotebook(structuredClone(stored)));
    expect(opened.pages[1].strokes).toBeUndefined();
    const loaded = withLoadedStrokes(opened, { semaine: stored.pages[1].strokes! });
    const result = duplicatePage(loaded, 'semaine', 'full', () => `copie-${++n}`);
    if ('refused' in result) throw new Error(result.refused);
    return savePayload(result.notebook, new Set([result.pageId]));
  }

  it('est la donnée rejouée par l’essai de synchronisation', () => {
    const fixture = { stored, written: written() };
    if (process.env.DUPLICATE_FIXTURE === 'write' || !existsSync(file))
      writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(fixture);
    // La copie, juste après sa page, avec ses tracés ; les autres pages partent sans les leurs.
    expect(fixture.written.pages.map((p) => [p.id, p.strokes?.length])).toEqual([
      ['sommaire', undefined],
      ['semaine', undefined],
      ['copie-1', 2],
      ['notes', undefined],
    ]);
  });
});
