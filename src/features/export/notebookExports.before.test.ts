// Exports d'un carnet sans page à taille propre, avant et après le lot 3 de l'ADR 0022.
//
// « Découpage », lot 3 : « un carnet sans page à taille propre donne la même sortie qu'avant le
// lot ». Chaque sortie est comparée à un relevé pris sur `main` avant toute ligne du lot
// (`test-fixtures/notebookExports.before.json`, commit dans le fichier), jamais régénéré : SVG,
// HTML (impression, aperçu d'une version, page en lecture seule), définition pdfmake, PDF produit
// et PDF annoté. Seule la hauteur imprimée d'une page a changé depuis (#675, `withSheetHeight`).
import { describe, expect, it } from 'vitest';
import before from './test-fixtures/notebookExports.before.json';
import { A4_NOTEBOOKS, ANNOTATED, pdfLayout, slidesPdf } from './test-fixtures/notebookExports';
import { annotatedPdf } from './annotatedPdf';
import { pageToHtml } from './html';
import { notebookPdf, notebookToPdfDefinition, pdfBlob } from './pdf';
import { notebookToSvg } from './svg';
import { makePage } from './test-fixtures';
import { withSheetHeight } from './test-fixtures/sheetHeight';

type Recorded = {
  svg: string;
  html: string;
  pdfDefinition: unknown;
  pdfUnderDefinition: unknown;
  pdf: unknown;
};
const recorded = before as unknown as Record<string, Recorded> & { annotatedPdf: unknown };
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe('un carnet sans page à taille propre donne la même sortie qu’avant le lot 3', () => {
  it('le relevé couvre les quatre carnets, pris sur main', () => {
    expect(before.commit).toBe('bbd9014');
    expect(Object.keys(A4_NOTEBOOKS)).toEqual(['sample', 'landscape', 'annotated', 'cahier']);
  });

  for (const [name, { content, images }] of Object.entries(A4_NOTEBOOKS)) {
    describe(name, () => {
      it('SVG', () => {
        expect(notebookToSvg('Carnet', content, images)).toBe(recorded[name].svg);
      });

      it('HTML : impression, aperçu d’une version, page en lecture seule', () => {
        expect(pageToHtml(makePage('notebook', content, 'Carnet'), images)).toBe(
          withSheetHeight(recorded[name].html),
        );
      });

      it('définition pdfmake, avec et sans le PDF d’origine dessous', () => {
        expect(json(notebookToPdfDefinition('Carnet', content, images))).toEqual(
          recorded[name].pdfDefinition,
        );
        expect(
          json(notebookToPdfDefinition('Carnet', content, images, { pdfUnder: true })),
        ).toEqual(recorded[name].pdfUnderDefinition);
      });

      it(
        'PDF produit : celui de pdfmake, tel quel (pdf-lib n’y passe pas)',
        { timeout: 30_000 },
        async () => {
          const definition = () => notebookToPdfDefinition('Carnet', content, images);
          // Seuls l'identifiant et la date d'un PDF changent d'un export à l'autre. pdfkit écrit la
          // date dans un objet à part (`14 0 obj (D:…)`) : toute chaîne de date est retirée.
          const text = async (blob: Blob) =>
            new TextDecoder('latin1')
              .decode(await bytesOf(blob))
              .replace(/\(D:\d{14}[^)]*\)/g, '')
              .replace(/\/ID \[<[0-9a-f]+> <[0-9a-f]+>\]/g, '');
          const made = await text(await notebookPdf(definition(), content));
          expect(made.startsWith('%PDF-1.3')).toBe(true);
          expect(made).toBe(await text(await pdfBlob(definition())));
        },
      );

      it(
        'PDF produit : mêmes feuilles, mêmes opérations de dessin',
        { timeout: 30_000 },
        async () => {
          const definition = notebookToPdfDefinition('Carnet', content, images);
          // Le chemin de l'export : pdfmake, puis l'assemblage du lot 3 s'il y a lieu.
          const bytes = await bytesOf(await notebookPdf(definition, content));
          expect(await pdfLayout(bytes)).toEqual(recorded[name].pdf);
        },
      );
    });
  }

  it(
    'PDF annoté : mêmes feuilles, page d’origine à la même place',
    { timeout: 30_000 },
    async () => {
      const overlay = await bytesOf(
        await pdfBlob(notebookToPdfDefinition('Cours', ANNOTATED, undefined, { pdfUnder: true })),
      );
      const bytes = await annotatedPdf(
        ANNOTATED,
        overlay,
        new Map([['cours.pdf', await slidesPdf()]]),
        'Cours',
      );
      expect(await pdfLayout(bytes)).toEqual(recorded.annotatedPdf);
    },
  );
});
