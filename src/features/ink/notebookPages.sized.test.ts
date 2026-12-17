// Écriture de la taille des pages (ADR 0022 §1 et §6, lot 4), par les opérations pures de
// `notebookPages.ts` : les pages d'un PDF importé prennent la taille de leur page de PDF, une page
// vierge celle de la page qu'elle suit. L'import en carnets (`pdfNotebooks.ts`), le PDF choisi et
// le PDF déposé (`NotebookEditor`) passent tous par `insertPdfPages` ; toute page vierge par
// `insertPage`.
//
// Ce que l'interface écrit alors est aussi une donnée d'essai (`importedPdf.json`), rejouée par
// le cœur (`page_size_tests.rs`) et entre deux appareils (`notebook_pdf_sizes.rs`).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { emptyNotebook, lightNotebook, readNotebook } from '@/lib/notebook';
import type { InkStroke, NotebookContent, NotebookPage } from '@/lib/types';
import { demoPageSizeError } from '@/lib/backend/demoSchema';
import { insertPage, insertPdfPages, savePayload } from './notebookPages';
import { MAX_PAGE_HEIGHT, MIN_PAGE_HEIGHT, pageSize, sizeCanBeCopied } from './pageSize';
import type { PdfBackground } from './pdfBackground';
import { pdfPages } from './test-fixtures/notebookWrites';

const A4 = [595.28, 841.89] as const;
const LANDSCAPE = [841.89, 595.28] as const;
const LETTER = [612, 792] as const;
/** Ticket de caisse : plus haut que la borne (10 000 unités). */
const TALL = [300, 3000] as const;
/** Frise : plus large que la borne (100 unités de haut). */
const WIDE = [3000, 300] as const;

const pdf = (ref: string, count: number, [width, height]: readonly [number, number]) =>
  pdfPages(ref, count, width, height);
const heights = (notebook: NotebookContent) => notebook.pages.map((p) => pageSize(p).height);
const sizes = (notebook: NotebookContent) => notebook.pages.map((p) => p.size);

/** Identifiants comptés (`page-1`, `page-2`…), pour une donnée d'essai stable. */
function counted<T>(play: () => T): T {
  let n = 0;
  const spy = vi
    .spyOn(crypto, 'randomUUID')
    .mockImplementation(() => `page-${++n}` as ReturnType<typeof crypto.randomUUID>);
  try {
    return play();
  } finally {
    spy.mockRestore();
  }
}

describe('pages d’un PDF importé : à la taille de leur page de PDF (ADR 0022 §1)', () => {
  it('PDF en A4 portrait : aucune page ne porte de taille, aucun champ de plus', () => {
    const [notebook] = insertPdfPages(emptyNotebook(), pdf('a4', 3, A4));
    for (const page of notebook.pages) {
      expect('size' in page).toBe(false);
      expect(Object.keys(page)).toEqual(['id', 'paper', 'paperColor', 'strokes', 'pdf']);
    }
    expect(heights(notebook)).toEqual([1414, 1414, 1414]);
  });

  it.each([
    ['A4 en paysage', LANDSCAPE, 707.1],
    ['Letter', LETTER, 1294.1],
  ] as const)('%s : chaque page prend la taille de sa page de PDF', (_, size, units) => {
    const backgrounds = pdf('doc', 2, size);
    const [notebook, first] = insertPdfPages(emptyNotebook(), backgrounds);
    expect(first).toBe(notebook.pages[0].id);
    for (const [i, page] of notebook.pages.entries()) {
      expect(page.size).toEqual({ width: size[0], height: size[1] });
      // Le fond est gardé tel que lu : la taille ne le remplace pas.
      expect(page.pdf).toBe(backgrounds[i]);
      expect(page).toMatchObject({ paper: 'blank', paperColor: 'white', strokes: [] });
    }
    expect(heights(notebook)).toEqual([units, units]);
  });

  it('page très haute, page très large : une page à la borne, jamais un refus', () => {
    const [tall] = insertPdfPages(emptyNotebook(), pdf('ticket', 1, TALL));
    expect(heights(tall)).toEqual([MAX_PAGE_HEIGHT]);
    expect(tall.pages[0].size).toEqual({ width: 1060.83, height: 3000 });
    const [wide] = insertPdfPages(emptyNotebook(), pdf('frise', 1, WIDE));
    expect(heights(wide)).toEqual([MIN_PAGE_HEIGHT]);
    expect(wide.pages[0].size).toEqual({ width: 3000, height: 1062 });
    // Le fond garde la vraie taille du PDF : c'est la page qui est à la borne, pas lui.
    expect(tall.pages[0].pdf).toMatchObject({ width: 300, height: 3000 });
    expect(wide.pages[0].pdf).toMatchObject({ width: 3000, height: 300 });
    for (const page of [...tall.pages, ...wide.pages]) expect(sizeCanBeCopied(page)).toBe(true);
  });

  it('PDF mêlé : chaque page à sa taille, les pages A4 sans taille', () => {
    const backgrounds: PdfBackground[] = [A4, LANDSCAPE, A4, LETTER, TALL, WIDE].map(
      ([width, height], i) => ({ ref: 'mele', page: i + 1, width, height }),
    );
    const [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
    expect(sizes(notebook)).toEqual([
      undefined,
      { width: 841.89, height: 595.28 },
      undefined,
      { width: 612, height: 792 },
      { width: 1060.83, height: 3000 },
      { width: 3000, height: 1062 },
    ]);
    expect(heights(notebook)).toEqual([1414, 707.1, 1414, 1294.1, 2828, 354]);
    expect(notebook.pages.map((p) => 'size' in p)).toEqual([false, true, false, true, true, true]);
  });

  it('PDF tourné : la taille est celle affichée, comme le fond (pdf.width × pdf.height)', () => {
    // `importPdf` lit la taille affichée, rotation comprise (`pdfDocument.sizes.test.ts`) : un
    // A4 en portrait tourné de 90° arrive ici en 841,89 × 595,28.
    const [notebook] = insertPdfPages(emptyNotebook(), pdf('tourne', 1, LANDSCAPE));
    expect(notebook.pages[0].size).toEqual({ width: 841.89, height: 595.28 });
    expect(notebook.pages[0].size).toEqual({
      width: (notebook.pages[0].pdf as PdfBackground).width,
      height: (notebook.pages[0].pdf as PdfBackground).height,
    });
  });

  it('PDF ajouté à un carnet qui a des pages : après la page donnée, sans toucher aux autres', () => {
    const base: NotebookContent = {
      paper: 'dots',
      paperColor: 'cream',
      pages: [
        { id: 'a', strokes: [] },
        { id: 'b', strokeCount: 3 },
      ],
    };
    const [notebook, first] = insertPdfPages(base, pdf('plan', 2, LANDSCAPE), 'a');
    expect(notebook.pages.map((p) => p.id)).toEqual(['a', first, notebook.pages[2].id, 'b']);
    expect(heights(notebook)).toEqual([1414, 707.1, 707.1, 1414]);
    expect(notebook.pages[0]).toBe(base.pages[0]);
    expect(notebook.pages[3]).toBe(base.pages[1]);
  });
});

describe('page vierge : la taille de la page qu’elle suit (ADR 0022 §6)', () => {
  const after = (notebook: NotebookContent, afterId?: string) => {
    const [next, id] = insertPage(notebook, afterId);
    return {
      next,
      page: next.pages.find((p) => p.id === id)!,
      index: next.pages.findIndex((p) => p.id === id),
    };
  };

  it('carnet sans PDF, ou PDF en A4 portrait : un A4 en portrait, sans taille, comme avant', () => {
    for (const notebook of [
      emptyNotebook(),
      insertPdfPages(emptyNotebook(), pdf('a4', 2, A4))[0],
    ]) {
      const { page } = after(notebook, notebook.pages[0].id);
      expect('size' in page).toBe(false);
      expect(pageSize(page).height).toBe(1414);
    }
  });

  it.each([
    ['A4 en paysage', LANDSCAPE, 707.1],
    ['Letter', LETTER, 1294.1],
    ['page très haute', TALL, MAX_PAGE_HEIGHT],
    ['page très large', WIDE, MIN_PAGE_HEIGHT],
  ] as const)(
    'après une page de PDF en %s : la même taille, son papier, pas son fond',
    (_, size, units) => {
      const [notebook] = insertPdfPages(emptyNotebook(), pdf('doc', 2, size));
      const model = notebook.pages[0];
      const { page, index } = after(notebook, model.id);
      expect(index).toBe(1);
      expect(page.size).toEqual(model.size);
      // Un objet à elle : rien n'est partagé entre deux pages.
      expect(page.size).not.toBe(model.size);
      expect(pageSize(page).height).toBe(units);
      expect(page).toMatchObject({ paper: 'blank', paperColor: 'white', strokes: [] });
      expect(page.pdf).toBeUndefined();
      expect(Object.keys(page)).toEqual(['id', 'paper', 'paperColor', 'size', 'strokes']);
      // Et la page vierge ajoutée après elle : toujours la même taille.
      const again = after(notebook, undefined).page;
      expect(again.size).toEqual(model.size);
    },
  );

  it('PDF mêlé : chaque page vierge suit sa voisine, pas le carnet', () => {
    const backgrounds: PdfBackground[] = [A4, LANDSCAPE, LETTER].map(([width, height], i) => ({
      ref: 'mele',
      page: i + 1,
      width,
      height,
    }));
    const [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
    const [a4, landscape, letter] = notebook.pages;
    expect(pageSize(after(notebook, a4.id).page).height).toBe(1414);
    expect('size' in after(notebook, a4.id).page).toBe(false);
    expect(pageSize(after(notebook, landscape.id).page).height).toBe(707.1);
    expect(pageSize(after(notebook, letter.id).page).height).toBe(1294.1);
    // À la fin sans page donnée, ou après une page inconnue : comme la dernière page.
    expect(pageSize(after(notebook).page).height).toBe(1294.1);
    expect(pageSize(after(notebook, 'inconnue').page).height).toBe(1294.1);
  });

  it('après une page en paysage d’avant l’ADR, sans taille : un A4, comme elle', () => {
    // Un PDF en paysage importé avant le lot : « contenu en haut » d'une page A4 (§2).
    const old: NotebookContent = {
      paper: 'lined',
      pages: [{ id: 'diapo', paper: 'blank', strokes: [], pdf: pdf('vieux', 1, LANDSCAPE)[0] }],
    };
    const { page } = after(old, 'diapo');
    expect('size' in page).toBe(false);
  });

  it('carnet sans aucune page : une page au papier du carnet, sans taille', () => {
    const { next, page } = after({ paper: 'grid', paperColor: 'gray', pages: [] });
    expect(next.pages).toHaveLength(1);
    expect(page).toEqual({ id: page.id, paper: 'grid', paperColor: 'gray', strokes: [] });
  });

  it('la taille part au cœur avec la page, écrite sans ses tracés ou non', () => {
    const [notebook] = insertPdfPages(emptyNotebook(), pdf('plan', 1, LANDSCAPE));
    const { next, page } = after(notebook);
    const saved = savePayload(next, new Set([page.id]));
    expect(saved.pages.map((p) => [p.size, p.strokes, p.strokeCount])).toEqual([
      [{ width: 841.89, height: 595.28 }, undefined, 0],
      [{ width: 841.89, height: 595.28 }, [], undefined],
    ]);
  });
});

describe('page vierge après une page dont la taille ne se recopie pas', () => {
  /** Carnet reçu d'ailleurs : une page à la taille hors bornes, une à la taille illisible. */
  const received = (): NotebookContent => ({
    paper: 'lined',
    paperColor: 'cream',
    pages: [
      { id: 'haute', size: { width: 300, height: 3000 }, strokes: [] },
      { id: 'basse', size: { width: 3000, height: 300 }, strokes: [] },
      { id: 'illisible', size: 'A3', strokes: [] },
    ],
  });

  it('taille hors bornes : la page vierge a la taille dessinée, à la borne', () => {
    const notebook = received();
    for (const [id, units] of [
      ['haute', MAX_PAGE_HEIGHT],
      ['basse', MIN_PAGE_HEIGHT],
    ] as const) {
      const model = notebook.pages.find((p) => p.id === id)!;
      expect(sizeCanBeCopied(model)).toBe(false);
      const [next, added] = insertPage(notebook, id);
      const page = next.pages.find((p) => p.id === added)!;
      expect(sizeCanBeCopied(page)).toBe(true);
      expect(pageSize(page).height).toBe(units);
      expect(pageSize(page).height).toBe(pageSize(model).height);
      // La page d'origine garde la sienne telle quelle : rien n'est corrigé dans le contenu.
      expect(next.pages.find((p) => p.id === id)).toBe(model);
    }
  });

  it('taille illisible, lue comme un A4 : la page vierge n’en porte aucune', () => {
    const [next, added] = insertPage(received(), 'illisible');
    expect('size' in next.pages.find((p) => p.id === added)!).toBe(false);
  });

  it('l’enregistrement du carnet n’est pas refusé, là où une taille recopiée telle quelle le serait', () => {
    const notebook = received();
    for (const id of ['haute', 'basse', 'illisible']) {
      const [next, added] = insertPage(notebook, id);
      // La règle du cœur, telle que le moteur de démonstration la tient : les tailles refusées
      // sont tolérées sur les pages qui les portaient déjà, pas sur une page neuve.
      expect(demoPageSizeError(notebook, savePayload(next, new Set([added])))).toBeNull();
      const naive: NotebookContent = {
        ...next,
        pages: next.pages.map((p) =>
          p.id === added ? { ...p, size: notebook.pages.find((m) => m.id === id)!.size } : p,
        ),
      };
      expect(demoPageSizeError(notebook, naive)).toContain(added);
    }
  });
});

describe('moteur de démonstration : mêmes règles que le cœur pour ce que l’interface écrit', () => {
  const create = async () =>
    (await backend.createPage({ parentId: null, title: 'Carnet', kind: 'notebook' })).id;

  it('PDF en A4 portrait : le carnet reste au schéma 2 ; PDF en paysage : il passe au 3', async () => {
    const a4 = await create();
    const [plain] = insertPdfPages(emptyNotebook(), pdf('a4', 2, A4));
    expect((await backend.updatePage(a4, { content: insertPage(plain)[0] })).schema).toBe(2);
    const planner = await create();
    const [sized] = insertPdfPages(emptyNotebook(), pdf('plan', 2, LANDSCAPE));
    expect((await backend.updatePage(planner, { content: insertPage(sized)[0] })).schema).toBe(3);
    // Il n'en redescend pas quand la dernière page à taille propre disparaît.
    const back = await backend.updatePage(planner, { content: emptyNotebook() });
    expect(back.schema).toBe(3);
  });

  it('une taille hors bornes sur une page neuve est refusée, rien n’est écrit', async () => {
    const id = await create();
    const [sized] = insertPdfPages(emptyNotebook(), pdf('plan', 1, LANDSCAPE));
    await backend.updatePage(id, { content: sized });
    const refused: NotebookContent = {
      ...sized,
      pages: [...sized.pages, { id: 'neuve', size: { width: 300, height: 3000 }, strokes: [] }],
    };
    const error = await backend.updatePage(id, { content: refused }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BackendError);
    expect((error as BackendError).code).toBe('invalidContent');
    expect(readNotebook((await backend.getPage(id)).content).pages).toHaveLength(1);
    // Mal formée : refusée de même.
    const malformed = { ...sized, pages: [{ ...sized.pages[0], size: 'A3' }] };
    await expect(backend.updatePage(id, { content: malformed })).rejects.toMatchObject({
      code: 'invalidContent',
    });
  });

  it('chaque taille de la suite partagée s’enregistre', async () => {
    const backgrounds: PdfBackground[] = [A4, LANDSCAPE, LETTER, TALL, WIDE].map(
      ([width, height], i) => ({ ref: 'mele', page: i + 1, width, height }),
    );
    let [notebook] = insertPdfPages(emptyNotebook(), backgrounds);
    for (const page of [...notebook.pages]) [notebook] = insertPage(notebook, page.id);
    const id = await create();
    const saved = await backend.updatePage(id, { content: notebook });
    expect(saved.schema).toBe(3);
    expect(readNotebook(saved.content).pages.map((p) => pageSize(p).height)).toEqual([
      1414, 1414, 707.1, 707.1, 1294.1, 1294.1, 2828, 2828, 354, 354,
    ]);
  });
});

describe('ce que l’interface écrit, rejoué par le cœur et entre deux appareils', () => {
  // Donnée partagée avec `crates/inkoi-core/src/page_size_tests.rs` et
  // `crates/inkoi-sync/tests/notebook_pdf_sizes.rs`, qui la rejouent : ils portent donc sur ce
  // que ces fonctions produisent, pas sur une imitation. À refaire avec `SIZES_FIXTURE=write`.
  const file = path.resolve(__dirname, 'test-fixtures/importedPdf.json');
  const ink = (id: string, y: number): InkStroke => ({
    id,
    tool: 'pen',
    color: '#23324d',
    size: 3,
    points: [
      { x: 100, y, p: 0.5 },
      { x: 140, y: y + 20, p: 0.6 },
    ],
  });

  /**
   * Les gestes de l'interface : un PDF importé dans le carnet que le cœur vient de créer
   * (`imported` : toutes ses pages partent avec leurs tracés), puis, à une autre ouverture du
   * carnet, une page vierge ajoutée après la deuxième page (`withBlank` : elle seule part avec
   * ses tracés, les autres avec leur nombre).
   */
  function gestures(ref: string, backgrounds: PdfBackground[]) {
    const [imported] = insertPdfPages(
      readNotebook({ pages: [{ id: 'p1', strokes: [] }] }),
      backgrounds,
    );
    const reopened = readNotebook(lightNotebook(structuredClone(imported)));
    const [next, blank] = insertPage(reopened, reopened.pages[1].id);
    return {
      pdf: ref,
      imported: savePayload(imported, new Set(imported.pages.map((p) => p.id))),
      withBlank: savePayload(next, new Set([blank])),
      blank,
    };
  }

  const build = () =>
    counted(() => ({
      // Planificateur fabriqué, trois pages en A4 paysage.
      landscape: gestures('planificateur.pdf', pdf('planificateur.pdf', 3, LANDSCAPE)),
      // Le même en A4 portrait : aucune taille, le carnet doit rester au schéma 2.
      a4: gestures('cours.pdf', pdf('cours.pdf', 3, A4)),
      // PDF mêlé : A4, paysage, Letter, très haute, très large.
      mixed: gestures(
        'mele.pdf',
        [A4, LANDSCAPE, LETTER, TALL, WIDE].map(([width, height], i) => ({
          ref: 'mele.pdf',
          page: i + 1,
          width,
          height,
        })),
      ),
      // Tracé posé ensuite sur la page vierge d'un planificateur, près de son bord bas (707,1).
      stroke: ink('trait-1', 650),
    }));

  it('est la donnée rejouée par les essais Rust', () => {
    const fixture = build();
    if (process.env.SIZES_FIXTURE === 'write' || !existsSync(file))
      writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(fixture)));
  });

  it('planificateur en paysage : trois pages à leur taille, puis une page vierge comme elles', () => {
    const { landscape } = build();
    expect(landscape.imported.pages.map((p: NotebookPage) => [p.size, p.strokes])).toEqual(
      Array.from({ length: 3 }, () => [{ width: 841.89, height: 595.28 }, []]),
    );
    expect(landscape.withBlank.pages.map((p: NotebookPage) => p.id)).toEqual([
      'page-1',
      'page-2',
      landscape.blank,
      'page-3',
    ]);
    const blank = landscape.withBlank.pages[2];
    expect(blank).toEqual({
      id: 'page-4',
      paper: 'blank',
      paperColor: 'white',
      size: { width: 841.89, height: 595.28 },
      strokes: [],
    });
    // Les pages du PDF repartent sans leurs tracés, avec leur taille et leur fond.
    for (const page of landscape.withBlank.pages.filter((p: NotebookPage) => p.pdf)) {
      expect(page.strokes).toBeUndefined();
      expect(page.size).toEqual({ width: 841.89, height: 595.28 });
    }
  });

  it('PDF en A4 portrait : rien ne porte de taille, d’un bout à l’autre', () => {
    const { a4 } = build();
    expect(JSON.stringify([a4.imported, a4.withBlank])).not.toMatch(/"size":\s*[{[n"]/);
  });

  it('PDF mêlé : cinq hauteurs, la page vierge suit la page en paysage', () => {
    const { mixed } = build();
    expect(mixed.withBlank.pages.map((p: NotebookPage) => pageSize(p).height)).toEqual([
      1414, 707.1, 707.1, 1294.1, 2828, 354,
    ]);
  });
});
