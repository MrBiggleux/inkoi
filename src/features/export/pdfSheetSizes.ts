import type { PageBoundingBox } from 'pdf-lib';

/*
 * Feuilles d'un PDF de pdfmake ramenées à la taille de leur page (`pdfSheets.ts`), sans autre
 * dépendance que pdf-lib : le worker du PDF d'un tableau blanc (`pdfWorker.ts`) s'en sert aussi.
 */

/**
 * Place d'une page sur sa feuille, en points, origine en bas à gauche : le coin haut gauche de la
 * feuille, à la taille de la page. Sert aussi à découper la feuille du carnet annoté.
 */
export function sheetBox(
  sheet: { width: number; height: number },
  page: { width: number; height: number },
): PageBoundingBox {
  return { left: 0, bottom: sheet.height - page.height, right: page.width, top: sheet.height };
}

/**
 * Même chose pour des pages dont on donne la taille en points, dans l'ordre : les pages d'un
 * tableau blanc (lot W1.5), chacune à la taille de son cadre.
 */
export async function fitSheetSizes(
  pdf: Uint8Array,
  sizes: readonly { width: number; height: number }[],
): Promise<Uint8Array> {
  const { PDFDocument } = await import('pdf-lib');
  // Titre, auteur et dates restent ceux que pdfmake a écrits (pdf-lib signerait sinon le PDF).
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  for (const [index, sheet] of doc.getPages().entries()) {
    const box = sheetBox(sheet.getSize(), sizes[index] ?? sheet.getSize());
    // Le coin bas gauche de la page vient à l'origine ; la boîte s'arrête à sa taille.
    sheet.translateContent(-box.left, -box.bottom);
    sheet.setMediaBox(0, 0, box.right - box.left, box.top - box.bottom);
  }
  return doc.save();
}
