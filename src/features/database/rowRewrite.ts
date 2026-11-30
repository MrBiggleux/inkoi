import { freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { linksMayHaveChanged } from '@/store/linkIndex';
import { useWorkspace } from '@/store/workspace';

/** Au plus autant de reprises quand une fiche ouverte a écrit par-dessus la réécriture. */
const ATTEMPTS = 3;

/**
 * Les reprises sont épuisées : la fiche ouverte sur la ligne a écrit par-dessus à chaque fois. Le
 * changement demandé n'est pas enregistré ; la vue Tâches relit ce qui l'est (`toggleOrReport`).
 */
export class RowRewriteConflict extends Error {
  constructor() {
    super(t('database.row.taskConflict'));
  }
}

/**
 * Attente la plus longue d'une étape de la réécriture (écriture en cours des fiches, lecture,
 * écriture) : au-delà, la base est dégelée et l'échec rendu, plutôt que de laisser ses fiches en
 * lecture seule et les réécritures suivantes en attente pour toujours. Large : le cœur peut être
 * tenu quelques secondes par une synchronisation, un import ou un allègement. Réglable par les
 * essais.
 */
export const rewriteTimeout = { ms: 20_000 };

/** Une étape de la réécriture qui ne finit pas dans le délai. */
export class RowRewriteTimeout extends Error {
  constructor() {
    super(t('database.row.taskTimeout'));
  }
}

/** Une étape bornée par `rewriteTimeout` ; sert aussi au déplacement d'une image (`useRowImageMove`). */
export function bounded<T>(step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RowRewriteTimeout()), rewriteTimeout.ms);
  });
  return Promise.race([step, limit]).finally(() => clearTimeout(timer));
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
 * Les réécritures d'une même base passent l'une après l'autre, chacune avec toutes ses reprises :
 * deux coches de suite gardent leur ordre. Rend le contenu écrit ; rejette avec
 * `RowRewriteConflict` après trois reprises sans succès, avec `RowRewriteTimeout` si une étape ne
 * finit pas (la base est alors dégelée).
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
      // Chaque étape a son délai (`rewriteTimeout`). Une écriture lente qui aboutit après lui
      // passe encore avant ce que les fiches avaient retenu : les écritures d'une page partent
      // dans l'ordre (`backend/readAfterWrite.ts`), leurs enregistrements la suivent au dégel et
      // rien de ce qui y a été saisi n'est écrasé. Une écriture qui ne finit jamais retient les
      // suivantes de la base : chaque coche suivante échoue alors à son tour, dite, sans geler.
      await bounded(frozen.settled());
      written = change(await bounded(backend.getRowContent(pageId, rowId)));
      await bounded(backend.setRowContent(pageId, rowId, written));
      useWorkspace.getState().rowContentSaved(pageId);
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
    if (attempt === ATTEMPTS) throw new RowRewriteConflict();
  }
}
