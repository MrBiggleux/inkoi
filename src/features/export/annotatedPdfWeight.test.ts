// Poids du PDF annoté (#664) : ce que les pages d'un PDF ont en commun n'est écrit qu'une fois,
// une page n'emmène pas celles que visent ses liens, et rien n'est écrit en double.
//
// Avant : chaque page était posée d'un seul `embedPage`, qui recopiait à chaque fois ses polices,
// ses images, les pages liées et son propre contenu. Mesures sur un PDF fabriqué de 100 pages dans
// docs/ARCHITECTURE.md (« PDF à annoter »).
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import type { NotebookContent } from '@/lib/types';
import { annotatedPdf } from './annotatedPdf';
import { rgbaPng } from './test-fixtures/decorations';
import { line } from './test-fixtures/notebookExports';

const A4: [number, number] = [595.28, 841.89];
const PAGES = 12;

/** Image commune à toutes les pages (un en-tête de planificateur), reconnaissable à sa taille. */
const LOGO = rgbaPng(
  24,
  16,
  Uint8Array.from({ length: 24 * 16 * 4 }, (_, i) => (i * 37) % 251),
);

/** Planificateur fabriqué : le même en-tête sur chaque page, et des onglets vers les autres pages. */
async function planner(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const logo = await doc.embedPng(LOGO);
  for (let i = 0; i < PAGES; i++) {
    const page = doc.addPage(A4);
    page.drawImage(logo, { x: 40, y: 760, width: 48, height: 32 });
    page.drawText(`Semaine ${i + 1}`, { x: 40, y: 700 });
  }
  const all = doc.getPages();
  for (const [i, page] of all.entries()) {
    const links = all
      .filter((_, target) => target !== i)
      .map((target, tab) =>
        doc.context.register(
          doc.context.obj({
            Type: 'Annot',
            Subtype: 'Link',
            Rect: [40 + tab * 40, 810, 76 + tab * 40, 830],
            Dest: [target.ref, 'Fit'],
          }),
        ),
      );
    page.node.set(PDFName.of('Annots'), doc.context.obj(links));
  }
  return doc.save();
}

/** Calque de pdfmake simulé : un trait par page, et le même autocollant sur chacune. */
async function overlay(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const sticker = await doc.embedPng(LOGO);
  for (let i = 0; i < PAGES; i++) {
    const page = doc.addPage(A4);
    page.drawLine({ start: { x: 100, y: 300 + i }, end: { x: 300, y: 320 } });
    page.drawImage(sticker, { x: 400, y: 100, width: 60, height: 40 });
  }
  return doc.save();
}

const NOTEBOOK: NotebookContent = {
  paper: 'blank',
  pages: Array.from({ length: PAGES }, (_, i) => ({
    id: `p${i + 1}`,
    pdf: { ref: 'agenda.pdf', page: i + 1, width: A4[0], height: A4[1] },
    strokes: [line(`s${i}`, 100, 100, 300)],
  })),
};

/**
 * Flux d'un PDF, par sorte : images, pages posées (formulaires), contenus de page, le reste. Deux
 * flux de dix octets ne comptent pas : « q » et « Q », que pdf-lib garde une fois par document pour
 * encadrer un contenu.
 */
async function streams(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const contents = new Set(
    doc.getPages().flatMap((page) => {
      const value = page.node.get(PDFName.of('Contents'));
      const refs = value instanceof PDFArray ? value.asArray() : value ? [value] : [];
      return refs.map((ref) => ref.toString());
    }),
  );
  const count = { images: 0, forms: 0, contents: 0, other: 0, pages: doc.getPageCount() };
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream)) continue;
    const subtype = object.dict.get(PDFName.of('Subtype'))?.toString();
    if (subtype === '/Image') count.images++;
    else if (subtype === '/Form') count.forms++;
    else if (contents.has(ref.toString())) count.contents++;
    else if (object.contents.length > 16) count.other++;
  }
  return count;
}

describe('poids du PDF annoté', () => {
  it('ressources communes écrites une fois, aucune page liée emmenée, rien en double', async () => {
    const [source, above] = [await planner(), await overlay()];
    const bytes = await annotatedPdf(NOTEBOOK, above, new Map([['agenda.pdf', source]]), 'Agenda');
    expect(await streams(bytes)).toEqual({
      pages: PAGES,
      // L'en-tête du planificateur et l'autocollant du calque (un masque d'opacité chacun) : une
      // fois chacun, pas une fois par page.
      images: 4,
      // Par page : la page d'origine et son calque, posés.
      forms: 2 * PAGES,
      // Par page : son contenu (deux appels de dessin).
      contents: PAGES,
      // Ni contenu d'origine gardé en double, ni page liée copiée avec la sienne.
      other: 0,
    });
    // Le PDF annoté pèse ses deux sources, plus l'assemblage (moins de 500 octets par page) :
    // rien n'y est écrit deux fois.
    expect(bytes.length).toBeLessThan(source.length + above.length + 500 * PAGES);
  });

  it('une page d’origine reprise par deux pages du carnet n’est posée qu’une fois', async () => {
    const twice: NotebookContent = {
      ...NOTEBOOK,
      pages: NOTEBOOK.pages.slice(0, 2).map((page) => ({
        ...page,
        pdf: { ref: 'agenda.pdf', page: 3, width: A4[0], height: A4[1] },
      })),
    };
    const two = await PDFDocument.create();
    for (let i = 0; i < 2; i++)
      two.addPage(A4).drawLine({ start: { x: 0, y: i }, end: { x: 9, y: 9 } });
    const bytes = await annotatedPdf(
      twice,
      await two.save(),
      new Map([['agenda.pdf', await planner()]]),
      'Agenda',
    );
    // Deux calques, une seule page d'origine.
    expect(await streams(bytes)).toMatchObject({ pages: 2, forms: 3, images: 2, other: 0 });
  });
});
