// Ce que l'interface écrit quand on ajoute des pages à un carnet, pour l'essai « un carnet créé
// d'un PDF en A4 portrait, ou sans PDF, donne exactement le même contenu qu'avant le lot »
// (ADR 0022, lot 4). Aucune donnée réelle : des fonds PDF qui n'existent pas (seule leur taille
// compte) et des identifiants comptés.
//
// Le contenu attendu (`notebookWrites.before.json`) a été produit par le code de `main` au commit
// `9011f20` (version 0.2.0-beta.15), avant toute ligne du lot : il ne se régénère pas.
import { emptyNotebook, readNotebook } from '@/lib/notebook';
import type { InkStroke, NotebookContent } from '@/lib/types';
import { insertPage, insertPdfPages, savePayload, setPagePaper } from '../notebookPages';
import type { PdfBackground } from '../pdfBackground';

/** Pages d'un PDF fabriqué, toutes à la même taille (en points). */
export const pdfPages = (ref: string, count: number, width: number, height: number) =>
  Array.from({ length: count }, (_, i): PdfBackground => ({ ref, page: i + 1, width, height }));

const stroke = (id: string): InkStroke =>
  ({ id, tool: 'pen', color: '#000', size: 3, points: [{ x: 10, y: 20, p: 0.5 }] }) as InkStroke;

/** Le carnet, puis ce qui part au cœur quand toutes ses pages viennent d'être écrites. */
const written = (notebook: NotebookContent) => ({
  notebook,
  saved: savePayload(notebook, new Set(notebook.pages.map((p) => p.id))),
});

/**
 * Chaque scénario rejoue les opérations de l'éditeur (`NotebookEditor`, `pdfNotebooks.ts`). À
 * appeler avec des identifiants comptés (`crypto.randomUUID` remplacé) : le contenu est comparé
 * au caractère près, ordre des champs compris.
 */
export const SCENARIOS: Record<string, () => unknown> = {
  // Carnet neuf, sans PDF : pages ajoutées à la fin, au milieu, après un changement de papier.
  sansPdf: () => {
    let notebook = emptyNotebook();
    let id: string;
    [notebook, id] = insertPage(notebook);
    notebook = setPagePaper(notebook, id, 'grid', 'white');
    [notebook] = insertPage(notebook, id);
    [notebook] = insertPage(notebook, notebook.pages[0].id);
    [notebook] = insertPage(notebook, 'inconnue');
    return written(notebook);
  },
  // « Importer des PDF » (Réglages) : le carnet que le cœur vient de créer reçoit un PDF en A4
  // portrait, puis une page vierge après la deuxième page et une à la fin.
  pdfA4: () => {
    let [notebook, first] = insertPdfPages(readNotebook({}), pdfPages('a4', 3, 595.28, 841.89));
    [notebook] = insertPage(notebook, notebook.pages[1].id);
    [notebook] = insertPage(notebook);
    return { first, ...written(notebook) };
  },
  // Le même, d'un outil qui arrondit l'A4 au point (595 × 842, 1 415,1 unités de haut).
  pdfA4Arrondi: () => {
    let [notebook] = insertPdfPages(emptyNotebook(), pdfPages('a4-rond', 2, 595, 842));
    [notebook] = insertPage(notebook, notebook.pages[0].id);
    return written(notebook);
  },
  // PDF en A4 portrait ajouté à un carnet qui a déjà des pages écrites, après la première.
  pdfA4DansUnCarnet: () => {
    const base: NotebookContent = {
      paper: 'dots',
      paperColor: 'gray',
      pages: [
        { id: 'un', strokes: [stroke('s1')] },
        { id: 'deux', paper: 'grid', strokeCount: 4 },
      ],
    };
    let [notebook, first] = insertPdfPages(base, pdfPages('a4', 2, 595.28, 841.89), 'un');
    [notebook] = insertPage(notebook, first!);
    [notebook] = insertPage(notebook, 'deux');
    return { first, ...written(notebook) };
  },
};

/**
 * Les scénarios, en JSON. `counted` joue chacun avec des identifiants comptés (`page-1`,
 * `page-2`…, repartis de 1 à chaque scénario).
 */
export function playScenarios(counted: (play: () => string) => string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(SCENARIOS).map(([name, play]) => [name, counted(() => JSON.stringify(play()))]),
  );
}
