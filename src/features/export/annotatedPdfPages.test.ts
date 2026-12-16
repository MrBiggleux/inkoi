// Pages d'origine du PDF annoté (#664, relecture de #667) : depuis que chaque page est réduite à
// son dessin avant d'être copiée (`importPages`, `DRAWN`), sa rotation (`/Rotate`) et son
// rognage (`/CropBox`) doivent survivre à la réduction, qu'ils soient portés par la page ou
// hérités du nœud `Pages` ; et une page qui ne se copie pas ne prive pas les autres de leur fond.
//
// La place de la page d'origine est relue dans le PDF produit : les coins de la page posée
// (`BBox` de la page incorporée, passés par sa `Matrix` puis par les `cm` de la page) doivent
// remplir la page du carnet, le coin qui s'affiche en haut à gauche en haut à gauche.
import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  decodePDFRawStream,
  type PDFPage,
} from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NotebookContent, NotebookPage } from '@/lib/types';
import { annotatedPdf } from './annotatedPdf';

afterEach(() => vi.restoreAllMocks());

type Matrix = [number, number, number, number, number, number];
type Point = [number, number];

/** Point passé par une matrice PDF (`a b c d e f`, vecteurs en ligne). */
const apply = ([a, b, c, d, e, f]: Matrix, [x, y]: Point): Point => [
  a * x + c * y + e,
  b * x + d * y + f,
];

const numbers = (array: unknown) =>
  (array as PDFArray).asArray().map((n) => (n as PDFNumber).asNumber());

/** Contenu décodé d'une page. */
function operations(doc: PDFDocument, page: PDFPage): string {
  const contents = page.node.get(PDFName.of('Contents'));
  const list = contents instanceof PDFArray ? contents.asArray() : [contents];
  return list
    .map((ref) => doc.context.lookup(ref))
    .map((s) =>
      s instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(s).decode()) : '',
    )
    .join('\n');
}

/** Pages incorporées dessinées sur une page, dans l'ordre : leur nom et leur transformation. */
function drawn(doc: PDFDocument, page: PDFPage) {
  const found: { name: string; ctm: Matrix[] }[] = [];
  let stack: Matrix[] = [];
  for (const line of operations(doc, page).split('\n')) {
    const words = line.trim().split(/\s+/);
    const op = words.at(-1);
    if (op === 'q') stack = [];
    if (op === 'cm') stack.push(words.slice(0, 6).map(Number) as Matrix);
    if (op === 'Do') found.push({ name: words[0].slice(1), ctm: [...stack] });
  }
  return found;
}

/**
 * Coins de la page d'origine posée sur la page de sortie, en points : chaque coin de son `BBox`
 * (repère de la page d'origine) passé par la `Matrix` de la page incorporée, puis par les `cm`
 * posés par `drawPage`, du dernier au premier.
 */
function placedCorners(doc: PDFDocument, page: PDFPage) {
  const [original] = drawn(doc, page);
  const xobjects = (page.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict) as PDFDict)!;
  const form = doc.context.lookup(xobjects.get(PDFName.of(original.name))) as PDFRawStream;
  const [left, bottom, right, top] = numbers(form.dict.lookup(PDFName.of('BBox')));
  const matrix = numbers(form.dict.lookup(PDFName.of('Matrix'))) as Matrix;
  const place = (p: Point) =>
    [...original.ctm].reverse().reduce((q, m) => apply(m, q), apply(matrix, p));
  return {
    box: [left, bottom, right, top],
    topLeft: place([left, top]),
    topRight: place([right, top]),
    bottomLeft: place([left, bottom]),
    bottomRight: place([right, bottom]),
  };
}

/** Le rectangle couvert par quatre points. */
function bounds(points: Point[]) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Calque de pdfmake simulé : une feuille par page du carnet, à sa taille, avec un trait. */
async function overlay(sizes: [number, number][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const size of sizes)
    doc.addPage(size).drawLine({ start: { x: 10, y: 10 }, end: { x: 40, y: 40 } });
  return doc.save();
}

/** Page du carnet qui montre la page `page` du PDF `ref`, affichée en `width` × `height`. */
const notebookPage = (id: string, ref: string, page: number, width: number, height: number) =>
  ({ id, size: { width, height }, pdf: { ref, page, width, height } }) as NotebookPage;

const near = (actual: number[], expected: number[]) =>
  actual.forEach((n, i) => expect(n, `${i}`).toBeCloseTo(expected[i], 1));

describe('page d’origine tournée (/Rotate)', () => {
  /** PDF d'origine : une page de 400 × 600 points, tournée de `rotate` (sur la page ou héritée). */
  async function rotated(rotate: number, inherited = false): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 600]);
    page.drawRectangle({ x: 20, y: 20, width: 100, height: 50 });
    if (inherited) doc.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(rotate));
    else page.setRotation(degrees(rotate));
    return doc.save();
  }

  /**
   * Coin de la page non tournée qui s'affiche en haut à gauche : une rotation de 90° (sens
   * horaire) y amène le coin bas gauche, 180° le coin bas droit, 270° le coin haut droit.
   */
  const SHOWN_TOP_LEFT = {
    0: 'topLeft',
    90: 'bottomLeft',
    180: 'bottomRight',
    270: 'topRight',
  } as const;

  for (const inherited of [false, true])
    for (const rotate of [0, 90, 180, 270] as const)
      it(`${rotate}°${inherited ? ', héritée du nœud Pages' : ''} : à sa place, dans son sens`, async () => {
        // Affichée, une page tournée d'un quart de tour échange sa largeur et sa hauteur.
        const [width, height] = rotate % 180 ? [600, 400] : [400, 600];
        const notebook: NotebookContent = {
          paper: 'blank',
          pages: [notebookPage('p', 'plan.pdf', 1, width, height)],
        };
        const bytes = await annotatedPdf(
          notebook,
          await overlay([[width, height]]),
          new Map([['plan.pdf', await rotated(rotate, inherited)]]),
          'Plan',
        );
        const doc = await PDFDocument.load(bytes);
        const page = doc.getPage(0);
        near([page.getWidth(), page.getHeight()], [width, height]);
        const placed = placedCorners(doc, page);
        // La page d'origine remplit la page du carnet…
        near(bounds([placed.topLeft, placed.topRight, placed.bottomLeft, placed.bottomRight]), [
          0,
          0,
          width,
          height,
        ]);
        // … et le coin qui s'affiche en haut à gauche y est.
        near(placed[SHOWN_TOP_LEFT[rotate]], [0, height]);
      });
});

describe('page d’origine rognée (/CropBox)', () => {
  /** PDF d'origine : une page de 600 × 800 points, rognée à 500 × 600 (sur la page ou héritée). */
  async function cropped(inherited: boolean): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const page = doc.addPage([600, 800]);
    page.drawRectangle({ x: 60, y: 110, width: 100, height: 50 });
    const crop = doc.context.obj([50, 100, 550, 700]);
    if (inherited) doc.catalog.Pages().set(PDFName.of('CropBox'), crop);
    else page.node.set(PDFName.of('CropBox'), crop);
    return doc.save();
  }

  for (const inherited of [false, true])
    it(`seule la partie rognée est posée${inherited ? ' (rognage hérité du nœud Pages)' : ''}`, async () => {
      const notebook: NotebookContent = {
        paper: 'blank',
        pages: [notebookPage('p', 'agenda.pdf', 1, 500, 600)],
      };
      const bytes = await annotatedPdf(
        notebook,
        await overlay([[500, 600]]),
        new Map([['agenda.pdf', await cropped(inherited)]]),
        'Agenda',
      );
      const doc = await PDFDocument.load(bytes);
      const placed = placedCorners(doc, doc.getPage(0));
      // La page incorporée s'arrête au rognage, et ce rognage remplit la page du carnet.
      expect(placed.box).toEqual([50, 100, 550, 700]);
      near(
        bounds([placed.topLeft, placed.topRight, placed.bottomLeft, placed.bottomRight]),
        [0, 0, 500, 600],
      );
      near(placed.topLeft, [0, 600]);
    });
});

describe('une page d’origine qui ne se copie pas', () => {
  it('sa place reste blanche, les autres gardent leur fond, l’export se fait', async () => {
    const source = await PDFDocument.create();
    // Quatre pages, le calque en a trois : la copie qui échoue est bien celle du PDF d'origine.
    for (let i = 0; i < 4; i++)
      source.addPage([400, 600]).drawRectangle({ x: 20, y: 20 + i * 60, width: 50, height: 50 });
    // La page 2 du PDF ne se copie pas : la copie en lot échoue, puis la sienne seule.
    const copy = PDFDocument.prototype.copyPages;
    vi.spyOn(PDFDocument.prototype, 'copyPages').mockImplementation(function (
      this: PDFDocument,
      src: PDFDocument,
      indices: number[],
    ) {
      if (src.getPageCount() === 4 && indices.includes(1))
        return Promise.reject(new Error('page illisible'));
      return copy.call(this, src, indices);
    });
    const notebook: NotebookContent = {
      paper: 'blank',
      pages: [1, 2, 3].map((n) => notebookPage(`p${n}`, 'agenda.pdf', n, 400, 600)),
    };
    const bytes = await annotatedPdf(
      notebook,
      await overlay([
        [400, 600],
        [400, 600],
        [400, 600],
      ]),
      new Map([['agenda.pdf', await source.save()]]),
      'Agenda',
    );
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(3);
    // Pages dessinées sur chaque page : le fond d'origine puis le calque ; le calque seul pour
    // la page qui ne s'est pas copiée.
    expect(doc.getPages().map((page) => drawn(doc, page).length)).toEqual([2, 1, 2]);
    // Les fonds gardés sont à leur place.
    for (const index of [0, 2]) {
      const placed = placedCorners(doc, doc.getPage(index));
      near(placed.topLeft, [0, 600]);
      near(placed.bottomRight, [400, 0]);
    }
  });
});
