// Fond PDF illisible dans les exports d'un carnet (#669) : avant, la page sortait blanche sans un
// mot (export SVG : `notebookPdfImageData` taisait l'échec ; export PDF : `annotatedPdf` laissait
// la zone vide). Maintenant, la page sort toujours, et l'utilisateur est prévenu par le même
// mécanisme que les décorations manquantes (#664).
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToasts } from '@/store/toasts';
import { annotatedPdf } from './annotatedPdf';
import { reportMissing, reportPreparingPrint } from './decorNotice';
import { notebookToPdfDefinition, pdfBlob } from './pdf';
import { makePage } from './test-fixtures';

/** PDF de l'essai : trois pages A4, la deuxième vierge (sans contenu). */
async function planPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([595.28, 841.89]).drawText('Semaine 1');
  doc.addPage([595.28, 841.89]);
  doc.addPage([595.28, 841.89]).drawText('Semaine 3');
  return doc.save();
}

vi.mock('@/features/ink/pdfDocument', () => ({
  attachmentBytes: async (ref: string) => {
    if (ref === 'plan.pdf') return planPdf();
    if (ref === 'abime.pdf') return new TextEncoder().encode('pas un PDF');
    throw new Error(ref);
  },
  // Export SVG : une image par page lisible, un échec pour le reste.
  pdfPageImage: async (bg: { ref: string; page: number }) => {
    if (bg.ref === 'plan.pdf' && bg.page <= 3) return 'data:image/jpeg;base64,AAAA';
    throw new Error(bg.ref);
  },
}));

const { exportPage } = await import('./index');

const A4 = { width: 595.28, height: 841.89 };
const pdf = (ref: string, page: number) => ({ ref, page, ...A4 });
/** Six pages : lisible, vierge, page au-delà du PDF, PDF absent (deux fois), PDF abîmé. */
const NOTEBOOK = {
  pages: [
    { id: 'lisible', pdf: pdf('plan.pdf', 1) },
    { id: 'vierge', pdf: pdf('plan.pdf', 2) },
    { id: 'au-dela', pdf: pdf('plan.pdf', 9) },
    { id: 'absent-1', pdf: pdf('absent.pdf', 1) },
    { id: 'absent-2', pdf: pdf('absent.pdf', 2) },
    { id: 'abime', pdf: pdf('abime.pdf', 1) },
    { id: 'sans-pdf' },
  ],
};

beforeEach(() => useToasts.setState({ toasts: [] }));
afterEach(() => useToasts.setState({ toasts: [] }));

describe('un fond PDF illisible est compté dans les exports', () => {
  it('PDF annoté : chaque page sort, celles sans fond sont comptées, pas la page vierge', async () => {
    const overlay = new Uint8Array(
      await (
        await pdfBlob(notebookToPdfDefinition('Plan', NOTEBOOK, undefined, { pdfUnder: true }))
      ).arrayBuffer(),
    );
    const report = { missingPdfPages: 0 };
    const sources = new Map([
      ['plan.pdf', await planPdf()],
      ['abime.pdf', new TextEncoder().encode('pas un PDF')],
    ]);
    const bytes = await annotatedPdf(NOTEBOOK, overlay, sources, 'Plan', report);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(7);
    // Au-delà du PDF, absent (deux pages), abîmé : quatre. La page vierge n'a rien à montrer.
    expect(report.missingPdfPages).toBe(4);
  });

  it('PDF annoté sans relevé demandé : rien ne change pour l’appelant', async () => {
    const overlay = new Uint8Array(
      await (
        await pdfBlob(notebookToPdfDefinition('Plan', NOTEBOOK, undefined, { pdfUnder: true }))
      ).arrayBuffer(),
    );
    await expect(annotatedPdf(NOTEBOOK, overlay, new Map(), 'Plan')).resolves.toBeInstanceOf(
      Uint8Array,
    );
  });

  it('par exportPage, en PDF', { timeout: 30_000 }, async () => {
    const result = await exportPage(makePage('notebook', NOTEBOOK, 'Plan'), 'pdf');
    expect(result.missingPdfPages).toBe(4);
    expect(result.missingDecorations).toBe(0);
  });

  it('par exportPage, en SVG', async () => {
    const result = await exportPage(makePage('notebook', NOTEBOOK, 'Plan'), 'svg');
    // Les pages au-delà du PDF, absentes et abîmée : leur image n'a pas pu être faite.
    expect(result.missingPdfPages).toBe(4);
    const svg = await result.data.text();
    expect(svg.split('data:image/jpeg').length - 1).toBe(2 * 2);
  });

  it('sans fond PDF : rien à compter', async () => {
    const content = { pages: [{ id: 'a' }, { id: 'b' }] };
    for (const format of ['pdf', 'svg'] as const)
      expect(
        (await exportPage(makePage('notebook', content, 'Cahier'), format)).missingPdfPages,
      ).toBe(0);
  });
});

describe('l’utilisateur en est prévenu', () => {
  const messages = () => useToasts.getState().toasts.map((t) => t.message);

  it('par le même mécanisme que les décorations manquantes', () => {
    reportMissing({ missingDecorations: 1, missingPdfPages: 3 });
    expect(messages()).toEqual([
      '1 décoration manque : son image est introuvable.',
      '3 pages n’ont pas leur fond PDF : le PDF est introuvable ou ces pages sont illisibles. Elles restent blanches à leur place.',
    ]);
    useToasts.setState({ toasts: [] });
    reportMissing({ missingDecorations: 0, missingPdfPages: 1 });
    expect(messages()).toEqual([
      '1 page n’a pas son fond PDF : le PDF est introuvable ou la page illisible. Elle reste blanche à sa place.',
    ]);
  });

  it('rien quand rien ne manque', () => {
    reportMissing({ missingDecorations: 0, missingPdfPages: 0 });
    expect(messages()).toEqual([]);
  });

  it('l’impression d’un carnet à fond PDF depuis le menu de la page est annoncée', () => {
    reportPreparingPrint(makePage('notebook', { pages: [{ id: 'a' }] }, 'Cahier'));
    reportPreparingPrint(makePage('document', { type: 'doc', content: [] }, 'Note'));
    expect(messages()).toEqual([]);
    reportPreparingPrint(makePage('notebook', NOTEBOOK, 'Plan'));
    expect(messages()).toEqual(['Préparation de l’impression…']);
  });
});
