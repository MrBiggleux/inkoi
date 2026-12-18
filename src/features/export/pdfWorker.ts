import type { TDocumentDefinitions } from 'pdfmake/interfaces';
import { loadPdfMake } from './pdfMake';
import { fitSheetSizes } from './pdfSheetSizes';

/*
 * PDF d'un tableau blanc rendu hors du fil de l'interface (lot W1.5) : pdfmake met en page et
 * écrit tout d'un tenant, puis pdf-lib ramène chaque feuille à la taille de sa page. Pour le tableau de référence (51 pages, 20 000 tracés), c'est une
 * tâche de 10 s qui gèlerait l'interface ; ici, elle ne la voit pas. La définition arrive toute
 * prête (SVG des pages, images en données), le PDF repart en octets transférés sans copie.
 */

interface Job {
  definition: TDocumentDefinitions;
  /** Taille de chaque page, en points : chaque feuille y est ramenée (`fitSheetSizes`). */
  sizes: { width: number; height: number }[];
}

self.onmessage = async (event: MessageEvent<Job>) => {
  try {
    const pdfMake = await loadPdfMake();
    const buffer = await pdfMake.createPdf(event.data.definition).getBuffer();
    const made = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    const bytes = await fitSheetSizes(made, event.data.sizes);
    self.postMessage({ bytes }, { transfer: [bytes.buffer] });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
