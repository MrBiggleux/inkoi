import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { unplacedDecorations } from './decorImages';
import { notebookPdfPages } from './notebookImages';

/**
 * Décorations qu'une sortie n'a pas reprises (#664) : aucune ne disparaît sans que l'utilisateur
 * en soit prévenu. Deux cas : une image introuvable (pièce jointe absente), dans toute sortie ; et
 * la place libre d'une décoration de document, qu'une feuille imprimée n'a pas.
 *
 * Les fonds PDF d'un carnet (#669) suivent la même règle et passent par le même mécanisme : une
 * page sortie sans le sien (PDF absent, page illisible) est dite, et une impression qui se fait
 * attendre est annoncée.
 */

/** Après un export ou une impression : les décorations dont l'image est introuvable. */
export function reportMissingDecorations(missing: number): void {
  if (missing > 0) toast(t('exporting.decorations.missing', { count: missing }), 'info');
}

/**
 * Après un export ou une impression : ce que la sortie n'a pas pu reprendre. Les décorations
 * dont l'image est introuvable (#664), et les pages d'un carnet sorties sans leur fond PDF (#669,
 * PDF absent ou page illisible), dites par le même mécanisme.
 */
export function reportMissing(result: {
  missingDecorations: number;
  missingPdfPages: number;
  /** Images d'un tableau blanc introuvables ou illisibles (lot W1.5). */
  missingImages?: number;
  /** Blocs « Tableau blanc » d'un document sortis sans image (lot W1.7). */
  missingBoardViews?: number;
}) {
  reportMissingDecorations(result.missingDecorations);
  if (result.missingPdfPages > 0)
    toast(t('exporting.pdfBackground.missing', { count: result.missingPdfPages }), 'info');
  if (result.missingImages)
    toast(t('exporting.whiteboard.missingImages', { count: result.missingImages }), 'info');
  if (result.missingBoardViews)
    toast(t('exporting.whiteboardView.missing', { count: result.missingBoardViews }), 'info');
}

/**
 * Après une impression lancée hors de la fenêtre d'export (menu de la page), qui n'a pas montré
 * son avis : les décorations que la feuille ne porte pas, puis celles dont l'image manque.
 */
export function reportPrinted(
  page: Page,
  printed: {
    missingDecorations: number;
    missingPdfPages: number;
    missingImages?: number;
    missingBoardViews?: number;
  },
): void {
  const unplaced = unplacedDecorations(page);
  if (unplaced > 0) toast(t('exporting.decorations.printed', { count: unplaced }), 'info');
  reportMissing(printed);
}

/**
 * Avant une impression lancée hors de la fenêtre d'export (menu de la page), qui n'a pas de
 * bouton où montrer l'attente : un carnet à fond PDF voit ses pages rendues avant la fenêtre
 * d'impression (#669), ce qui se voit sur un gros carnet ; c'est dit.
 */
export function reportPreparingPrint(page: Page): void {
  if (page.kind === 'notebook' && notebookPdfPages(page.content).length)
    toast(t('exporting.preparingPrint'), 'info');
}
