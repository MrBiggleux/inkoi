import { PDFDocument, PDFPage } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { annotatedPdf } from './annotatedPdf';
import { notebookPdfPages } from './notebookImages';
import { notebookToSvg, pdfImageKey } from './svg';

/** Carnet de deux pages : une page de diapositive PDF annotée, puis une page vierge. */
const NOTEBOOK = {
  paper: 'lined',
  paperColor: 'cream',
  pages: [
    {
      id: 'p1',
      paper: 'blank',
      paperColor: 'white',
      pdf: { ref: 'cours.pdf', page: 2, width: 960, height: 540 },
      strokes: [
        {
          id: 's1',
          tool: 'pen',
          color: '#1f2937',
          size: 3,
          points: [
            [100, 100, 0.5],
            [300, 200, 0.5],
          ],
        },
      ],
    },
    { id: 'p2', strokes: [] },
  ],
};

async function sourcePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([960, 540]).drawText(`Diapositive ${i + 1}`);
  return doc.save();
}

async function a4Overlay(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  // La seconde page reste vierge, comme une page sans encre exportée par pdfmake.
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595.28, 841.89]);
    if (i === 0) page.drawText('Annotation');
  }
  return doc.save();
}

describe('carnet annoté exporté en PDF (#108)', () => {
  it('liste les pages PDF sans doublon', () => {
    expect(notebookPdfPages(NOTEBOOK).map(pdfImageKey)).toEqual(['pdf:cours.pdf#2']);
  });

  it('une page A4 par page du carnet sans taille propre, la page d’origine dessous', async () => {
    const bytes = await annotatedPdf(
      NOTEBOOK,
      await a4Overlay(2),
      new Map([['cours.pdf', await sourcePdf(3)]]),
      'Cours',
    );
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(2);
    expect(out.getTitle()).toBe('Cours');
    expect(out.getPage(0).getSize().width).toBeCloseTo(595.28);
  });

  it('un PDF d’origine absent laisse sa zone blanche, sans erreur', async () => {
    const bytes = await annotatedPdf(NOTEBOOK, await a4Overlay(2), new Map(), 'Cours');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  });

  // ADR 0022 : le dessin de la page (`notebookPageSvgBody`) place le PDF dans la page à sa taille
  // (lot 2). La page d'origine glissée dessous prend la même place, sinon l'encre ne serait plus
  // sur ce qu'elle annote ; depuis le lot 3, la page du PDF produit est elle aussi à sa taille.
  it('la page d’origine prend la place que le dessin de la page lui laisse', async () => {
    const drawn = vi.spyOn(PDFPage.prototype, 'drawPage');
    const place = async (size?: { width: number; height: number }) => {
      drawn.mockClear();
      const notebook = { ...NOTEBOOK, pages: [{ ...NOTEBOOK.pages[0], size }, NOTEBOOK.pages[1]] };
      const bytes = await annotatedPdf(
        notebook,
        await a4Overlay(2),
        new Map([['cours.pdf', await sourcePdf(3)]]),
        'Cours',
      );
      const sheet = (await PDFDocument.load(bytes)).getPage(0).getSize();
      // Premier dessin de la première feuille : la page d'origine, sous l'encre. Ramenée en
      // unités de page, origine en haut à gauche, pour comparer des pages de tailles diverses.
      const at = drawn.mock.calls[0][1] as { x: number; y: number; width: number; height: number };
      const k = sheet.width / 1000;
      return {
        x: at.x / k,
        top: (sheet.height - at.y - at.height) / k,
        width: at.width / k,
        height: at.height / k,
        sheet,
      };
    };
    // Page sans taille : la diapositive en haut d'une feuille A4, sur toute la largeur (comme avant).
    const plain = await place();
    expect(plain.sheet.width).toBeCloseTo(595.28, 2);
    expect(plain.sheet.height).toBeCloseTo(841.89, 2);
    expect(plain.x).toBeCloseTo(0, 1);
    expect(plain.top).toBeCloseTo(0, 1);
    expect(plain.width).toBeCloseTo(1000, 1);
    expect(plain.height).toBeCloseTo(562.5, 1);
    // Page en portrait étroit (500 × 1000 points : 2 000 unités) : une feuille à sa taille, la
    // diapositive à la même place, qui touche toujours les deux bords.
    const narrow = await place({ width: 500, height: 1000 });
    expect(narrow.sheet).toEqual({ width: 500, height: 1000 });
    expect(narrow.x).toBeCloseTo(0, 1);
    expect(narrow.top).toBeCloseTo(0, 1);
    expect(narrow.width).toBeCloseTo(1000, 1);
    expect(narrow.height).toBeCloseTo(562.5, 1);
    // Page plus basse que la diapositive (1000 × 400 points : 400 unités) : le PDF est contenu
    // dans cette hauteur et centré en largeur, comme à l'écran.
    const low = await place({ width: 1000, height: 400 });
    expect(low.sheet).toEqual({ width: 1000, height: 400 });
    expect(low.height).toBeCloseTo(400, 1);
    expect(low.width).toBeCloseTo(711.1, 1);
    expect(low.x).toBeCloseTo((1000 - 711.1) / 2, 0);
    expect(low.top).toBeCloseTo(0, 1);
    drawn.mockRestore();
  });

  it('SVG : image de la page PDF sous l’encre, papier autour seulement pour le PDF annoté', () => {
    const images = new Map([['pdf:cours.pdf#2', 'data:image/jpeg;base64,AAAA']]);
    const svg = notebookToSvg('Cours', NOTEBOOK, images);
    expect(svg).toContain('<g class="pdf">');
    expect(svg).toContain('data:image/jpeg;base64,AAAA');
    expect(svg.indexOf('class="pdf"')).toBeLessThan(svg.indexOf('class="ink"'));
  });
});
