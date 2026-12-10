import type { PDFDocument as PdfDoc, PDFPage, PageBoundingBox } from 'pdf-lib';
import { pdfFrame, pdfPlacement, readPdfBackground } from '@/features/ink/pdfBackground';
import { pageSize } from '@/features/ink/pageSize';
import { PAGE_WIDTH } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import { sheetBox } from './pdfSheets';

/**
 * Export PDF d'un carnet annoté (#108) : chaque page de carnet qui porte une page PDF reçoit la
 * page d'origine, vectorielle (texte, images et liens de mise en page gardés), à sa place ; par
 * dessus, l'export habituel du carnet (papier autour, objets et encre), fait par pdfmake. La mise
 * en page est faite par pdf-lib, chargé au premier export de ce genre.
 *
 * Chaque page du PDF produit est à la taille de sa page de carnet (`pageSize`, ADR 0022 §5).
 *
 * `overlay` : le PDF de pdfmake, une feuille par page du carnet, dans l'ordre, chaque page en
 * haut à gauche de sa feuille (`notebookToPdfDefinition`). `sources` : octets des PDF d'origine,
 * par pièce jointe (un PDF absent laisse sa zone blanche).
 */
export async function annotatedPdf(
  content: unknown,
  overlay: Uint8Array,
  sources: ReadonlyMap<string, Uint8Array>,
  title: string,
): Promise<Uint8Array> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const above = await PDFDocument.load(overlay);
  const out = await PDFDocument.create();
  out.setTitle(title);
  out.setCreator('Inkoi');
  out.setProducer('Inkoi');

  const originals = new Map<string, PdfDoc | null>();
  for (const [ref, bytes] of sources) {
    try {
      // Un PDF protégé contre la modification reste lisible : on n'en change rien.
      originals.set(ref, await PDFDocument.load(bytes, { ignoreEncryption: true }));
    } catch {
      originals.set(ref, null);
    }
  }

  const pages = readNotebook(content).pages;
  // Une page sans contenu (vierge) ne s'embarque pas : elle n'a rien à montrer.
  // (pdf-lib ne le signale qu'à l'enregistrement : on le vérifie avant.)
  const embed = async (page: PDFPage, box?: PageBoundingBox) => {
    if (!page.node.Contents()) return null;
    try {
      return await out.embedPage(page, box);
    } catch {
      return null;
    }
  };
  for (const [index, sheet] of above.getPages().entries()) {
    const size = pageSize(pages[index]);
    const { width, height } = size.points;
    // Feuille plus grande que la page (un carnet à pages de tailles diverses) : seule la place de
    // la page est reprise. Une feuille à la taille de sa page est reprise entière, comme avant.
    const full = sheet.getSize();
    const fits = full.width === width && full.height === height;
    const layer = await embed(sheet, fits ? undefined : sheetBox(full, size.points));
    const page = out.addPage([width, height]);
    const bg = readPdfBackground(pages[index]?.pdf);
    const original = bg ? originals.get(bg.ref) : null;
    if (bg && original && bg.page <= original.getPageCount()) {
      const source = original.getPage(bg.page - 1);
      const crop = source.getCropBox();
      const embedded = await embed(source, {
        left: crop.x,
        bottom: crop.y,
        right: crop.x + crop.width,
        top: crop.y + crop.height,
      });
      // Unités de page → points, origine en bas à gauche.
      const k = width / PAGE_WIDTH;
      // À la place que le dessin de la page lui a laissée (`notebookPageSvgBody`) : dans la page à
      // sa taille.
      const f = pdfFrame(bg, size);
      const at = pdfPlacement(source.getRotation().angle, {
        x: f.x * k,
        y: height - (f.y + f.height) * k,
        width: f.width * k,
        height: f.height * k,
      });
      if (embedded) page.drawPage(embedded, { ...at, rotate: degrees(at.rotate) });
    }
    if (layer) page.drawPage(layer, { x: 0, y: 0, width, height });
  }
  return out.save();
}
