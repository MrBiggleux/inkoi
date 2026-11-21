import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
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

  it('une page A4 par page du carnet, la page d’origine glissée dessous', async () => {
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

  it('SVG : image de la page PDF sous l’encre, papier autour seulement pour le PDF annoté', () => {
    const images = new Map([['pdf:cours.pdf#2', 'data:image/jpeg;base64,AAAA']]);
    const svg = notebookToSvg('Cours', NOTEBOOK, images);
    expect(svg).toContain('<g class="pdf">');
    expect(svg).toContain('data:image/jpeg;base64,AAAA');
    expect(svg.indexOf('class="pdf"')).toBeLessThan(svg.indexOf('class="ink"'));
  });
});
