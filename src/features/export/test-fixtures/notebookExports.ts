// Carnets fabriqués pour les essais des exports (ADR 0022, lot 3). Aucune donnée réelle : des
// fonds PDF fabriqués par pdf-lib, des tracés calculés, des images d'un pixel.
//
// `A4_NOTEBOOKS` sont des carnets **sans page à taille propre**, comme tous les carnets d'avant
// l'ADR. Leurs exports (SVG, HTML, définition pdfmake, PDF produit, PDF annoté) ont été relevés
// sur `main` au commit `00baba3` (version 0.2.0-beta.13 et lots 1 et 2), avant toute ligne du
// lot 3, dans `notebookExports.before.json` : ce relevé ne se régénère pas.
import { PDFDocument } from 'pdf-lib';
import { landscapeNotebook } from '@/features/ink/test-fixtures/landscapePage';
import type { InkStroke, NotebookContent, PaperStyle } from '@/lib/types';
import { SAMPLE_NOTEBOOK } from '../test-fixtures';

/** Image PNG d'un pixel, sans canal alpha : lisible par pdfmake dans jsdom, sans Worker. */
export const PIXEL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOI7rkGAAMDAb6MdQ/yAAAAAElFTkSuQmCC';

/** Trait en escalier de `length` unités vers la droite. */
export function line(
  id: string,
  x: number,
  y: number,
  length: number,
  color = '#23324d',
): InkStroke {
  return {
    id,
    tool: 'pen',
    color,
    size: 4,
    points: Array.from({ length: 8 }, (_, i) => ({
      x: x + (length * i) / 7,
      y: y + (i % 2) * 12,
      p: 0.5,
    })),
  };
}

/** Carnet annoté de l'essai #108 : une diapositive PDF (960 × 540 points), puis une page vierge. */
export const ANNOTATED: NotebookContent = {
  paper: 'lined',
  paperColor: 'cream',
  pages: [
    {
      id: 'p1',
      paper: 'blank',
      paperColor: 'white',
      pdf: { ref: 'cours.pdf', page: 2, width: 960, height: 540 },
      strokes: [line('s1', 100, 100, 300)],
    },
    { id: 'p2', strokes: [line('s2', 200, 900, 400)] },
  ],
};

/** Cahier de trois pages : papiers différents, un texte, une image. */
export const CAHIER: NotebookContent = {
  paper: 'grid',
  paperColor: 'white',
  pages: [
    {
      id: 'c1',
      paper: 'lined',
      strokes: [line('c1a', 120, 200, 500), line('c1b', 120, 1300, 600, '#9b2c2c')],
      // i18n-ignore : donnée d'essai, jamais affichée.
      texts: [{ id: 't1', text: 'Liste des courses', x: 100, y: 80, width: 500, size: 32 }],
    },
    {
      id: 'c2',
      // Papier qu'aucune version ne connaît (le relevé a été pris ainsi) : dessiné sans motif.
      paper: 'dotted' as PaperStyle,
      paperColor: 'cream',
      images: [{ id: 'i1', ref: 'pixel.png', x: 500, y: 700, width: 300, ratio: 1 }],
    },
    { id: 'c3', strokes: [line('c3a', 50, 1380, 900)] },
  ],
};

export interface ExportCase {
  content: NotebookContent | typeof SAMPLE_NOTEBOOK;
  images?: Map<string, string>;
}

/** Carnets sans page à taille propre, dont les exports d'avant le lot 3 sont relevés. */
export const A4_NOTEBOOKS: Record<string, ExportCase> = {
  // Une page, au format d'avant les carnets de plusieurs pages.
  sample: { content: SAMPLE_NOTEBOOK },
  // Page « contenue en haut » d'un PDF en paysage, sans `size`, puis une page ordinaire (lot 2).
  landscape: {
    content: landscapeNotebook,
    images: new Map([
      ['photo.png', PIXEL],
      ['pdf:plan-fabrique.pdf#3', PIXEL],
    ]),
  },
  annotated: { content: ANNOTATED, images: new Map([['pdf:cours.pdf#2', PIXEL]]) },
  cahier: { content: CAHIER, images: new Map([['pixel.png', PIXEL]]) },
};

/** PDF d'origine de `ANNOTATED` : trois diapositives de 960 × 540 points. */
export async function slidesPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < 3; i++) doc.addPage([960, 540]).drawText(`Diapositive ${i + 1}`);
  return doc.save();
}

/**
 * Pages d'un PDF produit, lues par pdf-lib : taille et opérations de dessin décodées. Deux suites
 * varient d'un export à l'autre sans changer le dessin, et sont ramenées à une seule forme :
 *
 * - le nom des pages glissées dessous (`EmbeddedPdfPage-<hasard>`, pdf-lib), numérotées dans
 *   l'ordre où elles paraissent ;
 * - les suites d'espaces que pdfmake écrit pour caler un texte SVG (`[<2020…> 0] TJ`) : pdfmake
 *   complète la définition qu'il reçoit, et la même définition rendue une seconde fois n'en écrit
 *   pas autant (vu sur `main` en préparant le relevé). Chaque essai rend une définition neuve.
 */
export async function pdfLayout(bytes: Uint8Array) {
  const { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } = await import('pdf-lib');
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((page) => {
    const { width, height } = page.getSize();
    const contents = page.node.Contents();
    const streams =
      contents instanceof PDFArray
        ? contents.asArray().map((ref) => doc.context.lookup(ref))
        : [contents];
    const ops = streams
      .map((s) =>
        s instanceof PDFRawStream ? new TextDecoder().decode(decodePDFRawStream(s).decode()) : '',
      )
      .join('\n');
    let n = 0;
    const names = new Map<string, string>();
    const normalized = ops
      .replace(/\[<(20)+> 0\] TJ/g, '[<20…> 0] TJ')
      .replace(/EmbeddedPdfPage-\d+/g, (m) => {
        if (!names.has(m)) names.set(m, `EmbeddedPdfPage-${++n}`);
        return names.get(m)!;
      });
    return { width, height, ops: normalized };
  });
}
