import { pageSize } from '@/features/ink/pageSize';
import { readNotebook } from '@/lib/notebook';
import { fitSheetSizes } from './pdfSheetSizes';

export { sheetBox } from './pdfSheetSizes';

/**
 * Feuilles du PDF d'un carnet à la taille de chaque page (ADR 0022 §5, lot 3).
 *
 * pdfmake (0.3) ne donne qu'une taille de feuille à tout le document : `notebookToPdfDefinition`
 * prend la plus petite feuille qui contient toutes les pages, et pose chaque page en haut à
 * gauche de la sienne, à sa taille. Ce module ramène ensuite chaque feuille à la taille de sa page,
 * par pdf-lib (chargé à la demande, comme pour le carnet annoté) : le dessin est décalé vers le bas
 * (une translation posée autour du flux de la feuille, `translateContent`) et la boîte de la page
 * (`MediaBox`) devient `[0 0 largeur hauteur]`. Rien n'est redessiné ni recopié.
 *
 * Une boîte qui ne part pas de l'origine est valide, et PDFKit, pdf.js et pdf-lib la lisent juste ;
 * mais `sips`, l'outil de conversion de macOS, rend alors une page blanche (relecture du lot 3). Les
 * boîtes partent donc de l'origine, comme celles du carnet annoté, que pdf-lib crée page à page.
 *
 * Un carnet sans page à taille propre ne passe pas par ici : ses feuilles sont déjà des A4.
 */

/** PDF produit par pdfmake, chaque feuille ramenée à la taille de sa page. */
export async function fitSheets(content: unknown, pdf: Uint8Array): Promise<Uint8Array> {
  const pages = readNotebook(content).pages;
  return fitSheetSizes(
    pdf,
    pages.map((page) => pageSize(page).points),
  );
}
