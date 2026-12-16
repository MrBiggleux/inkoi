// Exports d'un carnet dont les pages portent leur taille (ADR 0022 §5, lot 3).
//
// - PDF : « Chaque page à sa taille en points » ; pdfmake ne change pas la taille d'une page à
//   l'autre, l'assemblage final passe par pdf-lib. Tailles relues par pdf-lib, carnet annoté
//   compris.
// - SVG : « Pages l'une sous l'autre, à la même largeur, chacune à sa hauteur ».
// - HTML et impression : « Une page par feuille, ajustée à la feuille, en paysage pour une page
//   plus large que haute ».
import { PDFDocument, PDFPage } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import type { NotebookContent } from '@/lib/types';
import { line, pdfLayout } from './test-fixtures/notebookExports';
import { annotatedPdf } from './annotatedPdf';
import { pageToHtml } from './html';
import { exportPage } from './index';
import { notebookPdf, notebookToPdfDefinition, pdfBlob } from './pdf';
import { notebookToSvg } from './svg';
import { makePage } from './test-fixtures';

// L'export annoté lit le PDF d'origine dans les pièces jointes : ici, celui de l'essai.
vi.mock('@/features/ink/pdfDocument', () => ({
  attachmentBytes: async (ref: string) => {
    if (ref === 'plan.pdf') return planPdf();
    throw new Error(ref);
  },
}));

const LANDSCAPE = { width: 841.89, height: 595.28 };
/** Carnet mêlé : un A4 sans taille, un A4 en paysage, une page haute, une hors bornes, une illisible. */
const MIXED: NotebookContent = {
  paper: 'lined',
  paperColor: 'white',
  pages: [
    { id: 'a4', strokes: [line('a', 100, 1300, 700)] },
    { id: 'paysage', size: LANDSCAPE, strokes: [line('b', 100, 650, 700)] },
    // 2 000 unités : au-delà d'un A4, ce que les exports coupaient avant le lot.
    { id: 'haute', size: { width: 595.28, height: 1190.56 }, strokes: [line('c', 100, 1950, 700)] },
    // 10 000 unités, que le cœur tolère sur un contenu reçu : dessinée à la borne (2 828).
    { id: 'hors', size: { width: 100, height: 1000 } },
    // Taille illisible : un A4.
    { id: 'illisible', size: { width: -1, height: 2 } },
  ],
};
/** Ce que chaque page de `MIXED` doit mesurer : en unités, et en points. */
const HEIGHTS = [1414, 707.1, 2000, 2828, 1414];
const POINTS = [
  [595.28, 841.89],
  [841.89, 595.28],
  [595.28, 1190.56],
  [100, 282.8],
  [595.28, 841.89],
];

/** PDF d'origine du carnet annoté : un plan en paysage, puis une page en A4 portrait. */
async function planPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([841.89, 595.28]).drawText('Plan');
  doc.addPage([595.28, 841.89]).drawText('Semaine');
  return doc.save();
}

/** Carnet annoté : le plan remplit sa page en paysage ; la semaine, une page sans taille. */
const ANNOTATED_MIXED: NotebookContent = {
  paper: 'blank',
  pages: [
    {
      id: 'plan',
      size: LANDSCAPE,
      pdf: { ref: 'plan.pdf', page: 1, ...LANDSCAPE },
      strokes: [line('p', 100, 600, 500)],
    },
    {
      id: 'semaine',
      pdf: { ref: 'plan.pdf', page: 2, width: 595.28, height: 841.89 },
      strokes: [line('s', 100, 100, 500)],
    },
    { id: 'haute', size: { width: 595.28, height: 1190.56 }, strokes: [line('h', 100, 1950, 700)] },
  ],
};

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const sizes = async (bytes: Uint8Array) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => {
    const { width, height } = p.getSize();
    return [Math.round(width * 100) / 100, Math.round(height * 100) / 100];
  });

describe('export PDF : chaque page à sa taille en points', () => {
  it('la définition pdfmake : chaque dessin à la taille de sa page, sur une feuille qui les contient toutes', () => {
    const def = notebookToPdfDefinition('Carnet', MIXED);
    expect(def.pageSize).toEqual({ width: 841.89, height: 1190.56 });
    const nodes = def.content as { svg: string; width: number; height: number }[];
    expect(nodes.map((n) => /viewBox="0 0 1000 ([\d.]+)"/.exec(n.svg)![1])).toEqual(
      HEIGHTS.map(String),
    );
    expect(nodes.map((n) => [n.width, n.height])).toEqual(POINTS);
  });

  it('tailles des pages du PDF produit, relues par pdf-lib', { timeout: 30_000 }, async () => {
    const bytes = await bytesOf(await notebookPdf(notebookToPdfDefinition('Carnet', MIXED), MIXED));
    expect(await sizes(bytes)).toEqual(POINTS);
    // Le titre et l'auteur écrits par pdfmake sont gardés.
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect([doc.getTitle(), doc.getCreator(), doc.getProducer()]).toEqual([
      'Carnet',
      'Inkoi',
      'Inkoi',
    ]);
  });

  it(
    'chaque boîte part de l’origine, et le dessin de la page y est descendu entier',
    { timeout: 30_000 },
    async () => {
      const bytes = await bytesOf(
        await notebookPdf(notebookToPdfDefinition('Carnet', MIXED), MIXED),
      );
      const pages = (await PDFDocument.load(bytes)).getPages();
      const layout = await pdfLayout(bytes);
      // pdfmake pose chaque dessin en haut à gauche d'une feuille de 841,89 × 1 190,56 points.
      // Chaque page est ramenée à `[0 0 largeur hauteur]` (un outil comme `sips` rend blanche une
      // boîte qui ne part pas de l'origine), et son dessin est descendu d'autant que la feuille
      // dépasse la page : il occupe alors exactement la boîte, rien n'est coupé ni montré en plus.
      for (const [i, page] of pages.entries()) {
        const [width, height] = POINTS[i];
        const box = page.getMediaBox();
        expect([box.x, box.y]).toEqual([0, 0]);
        expect(box.width).toBeCloseTo(width, 2);
        expect(box.height).toBeCloseTo(height, 2);
        const shift = /^q\n1 0 0 1 (-?[\d.]+) (-?[\d.]+) cm\n/.exec(layout[i].ops);
        expect(shift, `page ${i + 1}`).not.toBeNull();
        expect(Number(shift![1])).toBeCloseTo(0, 5);
        expect(Number(shift![2])).toBeCloseTo(-(1190.56 - height), 2);
        // La translation enveloppe tout le dessin de la feuille : elle se referme en dernier.
        expect(layout[i].ops.trimEnd().endsWith('Q')).toBe(true);
      }
    },
  );

  it('un carnet dont la seule taille est illisible : la feuille A4 d’avant', () => {
    const notebook: NotebookContent = { paper: 'blank', pages: [MIXED.pages[0], MIXED.pages[4]] };
    expect(notebookToPdfDefinition('Carnet', notebook).pageSize).toBe('A4');
  });

  it('par l’export lui-même (exportPage)', { timeout: 30_000 }, async () => {
    const result = await exportPage(makePage('notebook', MIXED, 'Carnet'), 'pdf');
    expect(await sizes(await bytesOf(result.data))).toEqual(POINTS);
  });
});

describe('export PDF d’un carnet annoté : chaque page à sa taille, la page d’origine dessous', () => {
  it('tailles relues par pdf-lib, par l’export lui-même', { timeout: 30_000 }, async () => {
    const result = await exportPage(makePage('notebook', ANNOTATED_MIXED, 'Plans'), 'pdf');
    expect(await sizes(await bytesOf(result.data))).toEqual([
      [841.89, 595.28],
      [595.28, 841.89],
      [595.28, 1190.56],
    ]);
  });

  it(
    'le plan remplit sa page ; l’encre, dessinée par pdfmake, la couvre entière',
    {
      timeout: 30_000,
    },
    async () => {
      const drawn = vi.spyOn(PDFPage.prototype, 'drawPage');
      const overlay = await bytesOf(
        await pdfBlob(
          notebookToPdfDefinition('Plans', ANNOTATED_MIXED, undefined, { pdfUnder: true }),
        ),
      );
      await annotatedPdf(
        ANNOTATED_MIXED,
        overlay,
        new Map([['plan.pdf', await planPdf()]]),
        'Plans',
      );
      const placed = drawn.mock.calls.map(
        ([, at]) => at as { x: number; y: number; width: number; height: number },
      );
      drawn.mockRestore();
      // Page 1 : le plan, puis l'encre ; page 2 : la semaine, puis l'encre ; page 3 : l'encre.
      expect(placed).toHaveLength(5);
      const round = (r: { x: number; y: number; width: number; height: number }) =>
        // `+ 0` : un -0 arrondi se lit 0.
        [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10 + 0);
      expect(round(placed[0])).toEqual([0, 0, 841.9, 595.3]);
      expect(round(placed[1])).toEqual([0, 0, 841.9, 595.3]);
      // La semaine, sans taille propre : comme avant le lot, contenue dans une page de 1 414
      // unités (un A4 en mesure 1 414,3 : la marge est d'un dixième de point).
      for (const [i, n] of round(placed[2]).entries())
        expect(n).toBeCloseTo([0, 0, 595.3, 841.9][i], 0);
      expect(round(placed[3])).toEqual([0, 0, 595.3, 841.9]);
      expect(round(placed[4])).toEqual([0, 0, 595.3, 1190.6]);
    },
  );

  it(
    'de chaque feuille de pdfmake, seule la place de la page est reprise',
    { timeout: 30_000 },
    async () => {
      const embedded = vi.spyOn(PDFDocument.prototype, 'embedPage');
      const overlay = await bytesOf(
        await pdfBlob(
          notebookToPdfDefinition('Plans', ANNOTATED_MIXED, undefined, { pdfUnder: true }),
        ),
      );
      await annotatedPdf(ANNOTATED_MIXED, overlay, new Map(), 'Plans');
      // Une feuille par page (841,89 × 1 190,56 points), coin haut gauche à la taille de la page.
      const boxes = embedded.mock.calls.map(([, box]) => box);
      embedded.mockRestore();
      const sheet = 1190.56;
      expect(boxes).toEqual([
        { left: 0, bottom: sheet - 595.28, right: 841.89, top: sheet },
        { left: 0, bottom: sheet - 841.89, right: 595.28, top: sheet },
        { left: 0, bottom: 0, right: 595.28, top: sheet },
      ]);
    },
  );

  it('les tailles se relisent aussi sans le PDF d’origine', { timeout: 30_000 }, async () => {
    const overlay = await bytesOf(
      await pdfBlob(
        notebookToPdfDefinition('Plans', ANNOTATED_MIXED, undefined, { pdfUnder: true }),
      ),
    );
    expect(await sizes(await annotatedPdf(ANNOTATED_MIXED, overlay, new Map(), 'Plans'))).toEqual([
      [841.89, 595.28],
      [595.28, 841.89],
      [595.28, 1190.56],
    ]);
  });
});

describe('export SVG : pages l’une sous l’autre, à la même largeur, chacune à sa hauteur', () => {
  const svg = notebookToSvg('Carnet', MIXED);
  const tops = [...svg.matchAll(/<g transform="translate\(0 ([\d.]+)\)">/g)].map((m) =>
    Number(m[1]),
  );

  it('hauteur totale : les pages et les quatre intervalles', () => {
    const total = HEIGHTS.reduce((a, b) => a + b, 0) + 4 * 40;
    expect(svg).toContain(`viewBox="0 0 1000 ${Math.round(total * 10) / 10}"`);
  });

  it('chaque page commence sous la précédente : une page haute ne recouvre plus la suivante', () => {
    expect(tops).toEqual([0, 1454, 2201.1, 4241.1, 7109.1]);
    for (let i = 1; i < tops.length; i++)
      expect(tops[i]).toBeCloseTo(tops[i - 1] + HEIGHTS[i - 1] + 40, 5);
  });

  it('dimensions physiques : la largeur de la page la plus large, la hauteur à la même échelle', () => {
    // Le paysage A4 mesure 297 mm de large ; la hauteur suit le rapport du `viewBox`.
    const [, width, height] = /width="(\d+)mm" height="(\d+)mm"/.exec(svg)!;
    expect(width).toBe('297');
    const total = HEIGHTS.reduce((a, b) => a + b, 0) + 4 * 40;
    expect(Number(height) / Number(width)).toBeCloseTo(total / 1000, 2);
  });

  it('un carnet tout en paysage : chaque page à son format réel', () => {
    const landscape: NotebookContent = {
      paper: 'blank',
      pages: [
        { id: '1', size: LANDSCAPE },
        { id: '2', size: LANDSCAPE },
      ],
    };
    const out = notebookToSvg('Plans', landscape);
    expect(out).toContain('viewBox="0 0 1000 1454.2"');
    // 297 mm de large ; deux pages de 210 mm et un intervalle de 40 unités (11,9 mm).
    expect(out).toContain('width="297mm" height="432mm"');
  });
});

describe('export HTML et impression : une page par feuille, ajustée à la feuille', () => {
  const html = pageToHtml(makePage('notebook', MIXED, 'Carnet'));
  const sheets = [...html.matchAll(/<svg [^>]*>/g)].map((m) => m[0]);

  it('chaque page à sa taille : plus de page coupée', () => {
    expect(sheets.map((s) => /viewBox="0 0 1000 ([\d.]+)"/.exec(s)![1])).toEqual(
      HEIGHTS.map(String),
    );
  });

  it('en paysage pour une page plus large que haute, et pour elle seule', () => {
    expect(sheets.map((s) => s.includes('class="landscape"'))).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  it('feuille A4 en portrait, ou en paysage par une page nommée là où elle est comprise', () => {
    // Chaque dessin occupe sa feuille ; son `viewBox` l'y ajuste et le centre. Un demi-millimètre
    // de moins que les 297 mm : à 297, le WebKit de macOS sort une feuille blanche après chaque
    // page en portrait (#675). Un essai ne peut pas l'imprimer : la valeur est tenue ici.
    expect(html).toContain('svg { width: 210mm; height: 296.5mm; break-after: page; }');
    expect(html).toContain('@page landscape { size: A4 landscape; margin: 0; }');
    // Sans pages nommées (« Ce qui n'a pas été vérifié ») : la page en paysage reste dans la
    // largeur d'une feuille en portrait et s'y ajuste, au lieu de déborder de ses 210 mm.
    expect(html).toContain(
      '@media print { svg.landscape { page: landscape; width: 297mm; height: 210mm; max-width: 100%; } }',
    );
  });

  it('une page carrée n’est pas plus large que haute : feuille en portrait', () => {
    const square = pageToHtml(
      makePage(
        'notebook',
        { pages: [{ id: 'carre', size: { width: 500, height: 500 } }] },
        'Carré',
      ),
    );
    expect(square).toContain('viewBox="0 0 1000 1000" role="img"');
    expect(square).not.toContain('landscape');
  });

  it('un carnet sans page en paysage n’a pas de règle de plus', () => {
    const portrait = pageToHtml(
      makePage('notebook', { pages: [MIXED.pages[0], MIXED.pages[2]] }, 'Carnet'),
    );
    expect(portrait).not.toContain('landscape');
    expect(portrait).toContain('viewBox="0 0 1000 2000"');
  });
});
