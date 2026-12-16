import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { unplacedDecorations } from './decorImages';

/**
 * Décorations qu'une sortie n'a pas reprises (#664) : aucune ne disparaît sans que l'utilisateur
 * en soit prévenu. Deux cas : une image introuvable (pièce jointe absente), dans toute sortie ; et
 * la place libre d'une décoration de document, qu'une feuille imprimée n'a pas.
 */

/** Après un export ou une impression : les décorations dont l'image est introuvable. */
export function reportMissingDecorations(missing: number): void {
  if (missing > 0) toast(t('exporting.decorations.missing', { count: missing }), 'info');
}

/**
 * Après une impression lancée hors de la fenêtre d'export (menu de la page), qui n'a pas montré
 * son avis : les décorations que la feuille ne porte pas, puis celles dont l'image manque.
 */
export function reportPrinted(page: Page, printed: { missingDecorations: number }): void {
  const unplaced = unplacedDecorations(page);
  if (unplaced > 0) toast(t('exporting.decorations.printed', { count: unplaced }), 'info');
  reportMissingDecorations(printed.missingDecorations);
}
