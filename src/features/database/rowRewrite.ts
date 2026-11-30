import { freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { linksMayHaveChanged } from '@/store/linkIndex';

/** Au plus autant de reprises quand une fiche ouverte a écrit par-dessus la réécriture. */
const ATTEMPTS = 3;

/**
 * Les reprises sont épuisées : la fiche ouverte sur la ligne a écrit par-dessus à chaque fois.
 * `stored` est ce qui est enregistré, sans le changement demandé.
 */
export class RowRewriteConflict extends Error {
  constructor(readonly stored: unknown) {
    super(t('database.row.taskConflict'));
  }
}

/**
 * Réécritures de chaque base, en cours ou en attente : une à la fois. Deux réécritures en même
 * temps gèleraient la base chacune de son côté, liraient le même contenu et écriraient chacune le
 * sien : la seconde effacerait la première (trois cases cochées coup sur coup).
 */
const queues = new Map<string, Promise<unknown>>();

/**
 * Réécrit le contenu d'une ligne hors de sa fiche (une tâche cochée depuis la vue Tâches,
 * ADR 0021 §5), sans rien perdre de ce qu'une fiche ouverte sur cette ligne est en train
 * d'écrire, et sans qu'elle remette ensuite l'ancien contenu.
 *
 * C'est le gel des éditeurs d'« Alléger les pages » (`editorFreeze.ts`), appliqué à une seule
 * ligne : les fiches de la base passent en lecture seule et leur écriture en cours est attendue ;
 * le contenu est relu, changé, écrit ; puis les fiches de cette ligne relisent le leur. Une saisie
 * retenue pendant le gel dans une fiche de cette ligne repart après, avec le contenu d'avant : la
 * réécriture est alors refaite sur ce qu'elle a écrit (`change` doit poser un état, toujours le
 * même : cocher, pas basculer). Une saisie dans la fiche d'une autre ligne ne demande rien.
 *
 * Les réécritures d'une même base passent l'une après l'autre. Rend le contenu écrit ; après
 * trois reprises sans succès, rejette avec `RowRewriteConflict`, qui porte ce qui est enregistré.
 */
export function rewriteRowContent(
  pageId: string,
  rowId: string,
  change: (content: unknown) => unknown,
): Promise<unknown> {
  const previous = queues.get(pageId) ?? Promise.resolve();
  const run = previous.then(() => rewriteNow(pageId, rowId, change));
  // La file ne s'arrête pas sur un échec : il est rendu à l'appelant, la suivante part.
  const tail = run.catch(() => undefined);
  queues.set(pageId, tail);
  void tail.then(() => {
    if (queues.get(pageId) === tail) queues.delete(pageId);
  });
  return run;
}

async function rewriteNow(
  pageId: string,
  rowId: string,
  change: (content: unknown) => unknown,
): Promise<unknown> {
  for (let attempt = 1; ; attempt++) {
    // Une autre réécriture de la base en cours (conversion des images) : elle passe d'abord. Une
    // autre a pu commencer pendant l'attente : on attend aussi celle-là.
    while (isFrozen(pageId)) await freezeEnd(pageId);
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
    const redo = await frozen.rewritten(rowId);
    // Ce qui cite quoi a pu changer : les rétroliens affichés se relisent.
    linksMayHaveChanged();
    if (!redo) return written;
    // La fiche de cette ligne a remis son contenu à chaque fois : ce qui est enregistré est le
    // sien, sans le changement. L'appelant le montre tel quel et le dit.
    if (attempt === ATTEMPTS) {
      throw new RowRewriteConflict(await backend.getRowContent(pageId, rowId));
    }
  }
}
