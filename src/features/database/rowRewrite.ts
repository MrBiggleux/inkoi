import { freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';

/** Au plus autant de reprises quand une fiche ouverte a écrit par-dessus la réécriture. */
const ATTEMPTS = 3;

/**
 * Réécrit le contenu d'une ligne hors de sa fiche (une tâche cochée depuis la vue Tâches,
 * ADR 0021 §5), sans rien perdre de ce qu'une fiche ouverte sur cette ligne est en train
 * d'écrire, et sans qu'elle remette ensuite l'ancien contenu.
 *
 * C'est le gel des éditeurs d'« Alléger les pages » (`editorFreeze.ts`), appliqué à une seule
 * ligne : les fiches de la base passent en lecture seule et leur écriture en cours est attendue ;
 * le contenu est relu, changé, écrit ; puis elles relisent le leur. Une saisie retenue pendant le
 * gel repart après, avec le contenu d'avant : la réécriture est alors refaite sur ce qu'elle a
 * écrit (`change` doit poser un état, pas l'inverser : cocher, pas basculer).
 *
 * Rend le contenu écrit.
 */
export async function rewriteRowContent(
  pageId: string,
  rowId: string,
  change: (content: unknown) => unknown,
): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    // Une autre réécriture de la base en cours (conversion des images) : elle passe d'abord.
    if (isFrozen(pageId)) await freezeEnd(pageId);
    const frozen = freezePage(pageId);
    let written: unknown;
    try {
      await frozen.settled();
      written = change(await backend.getRowContent(pageId, rowId));
      await backend.setRowContent(pageId, rowId, written);
    } catch (error) {
      frozen.thaw();
      throw error;
    }
    const redo = await frozen.rewritten();
    // La base a changé : rétroliens, libellés et récents qui la suivent sont relus.
    useWorkspace.getState().touched(pageId);
    if (!redo || attempt === ATTEMPTS) return written;
  }
}
