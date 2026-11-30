import type { Row } from './model';

/*
 * Une ligne réécrite par le cœur hors des vues de sa base (image déplacée entre son contenu et sa
 * couverture, `useRowImageMove.ts`), et les vues de cette base ouvertes en même temps : la page
 * elle-même, une vue de la même base dans un document, le volet, la pleine page.
 *
 * Chaque vue tient sa base en mémoire et l'enregistre en entier à la moindre modification
 * (`usePageSaver`). Une vue restée sur l'ancienne ligne la remettrait donc par-dessus, couverture
 * comprise. Deux règles l'empêchent :
 * - **pendant** la réécriture, les enregistrements de ces vues attendent (`holdBase`), puis
 *   partent avec l'état le plus récent de la vue, pas avec celui du moment où ils ont été
 *   demandés ;
 * - **après**, chaque vue reçoit la ligne telle que le cœur l'a écrite (`rowWritten`), sans
 *   l'enregistrer : elle vient de l'être.
 */

type Listener = (row: Row) => void;

const listeners = new Map<string, Set<Listener>>();
const holds = new Map<string, { count: number; over: Promise<void>; release: () => void }>();

/** Suit les lignes réécrites de cette base ; rend le désabonnement. */
export function onRowWritten(pageId: string, listener: Listener): () => void {
  const set = listeners.get(pageId) ?? new Set<Listener>();
  listeners.set(pageId, set);
  set.add(listener);
  return () => {
    set.delete(listener);
    if (!set.size && listeners.get(pageId) === set) listeners.delete(pageId);
  };
}

/** Donne à toutes les vues ouvertes de la base la ligne telle que le cœur l'a écrite. */
export function rowWritten(pageId: string, row: Row): void {
  for (const listener of [...(listeners.get(pageId) ?? [])]) listener(row);
}

/**
 * Retient les enregistrements des vues de la base jusqu'au retour de la fonction rendue.
 * Plusieurs retenues peuvent se chevaucher : les enregistrements partent à la dernière.
 */
export function holdBase(pageId: string): () => void {
  let hold = holds.get(pageId);
  if (!hold) {
    let release = () => {};
    const over = new Promise<void>((resolve) => (release = resolve));
    hold = { count: 0, over, release };
    holds.set(pageId, hold);
  }
  hold.count += 1;
  const held = hold;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    held.count -= 1;
    if (held.count > 0) return;
    if (holds.get(pageId) === held) holds.delete(pageId);
    held.release();
  };
}

/** Fin de la retenue des enregistrements de la base ; `null` si rien ne les retient. */
export const baseHeld = (pageId: string): Promise<void> | null => holds.get(pageId)?.over ?? null;

/**
 * La ligne d'une vue, avec ce que le geste a écrit : sa couverture (les deux champs, ou leur
 * absence), sa date et l'aperçu de son contenu. Le reste de la ligne est celui de la vue.
 */
export function withGesture(row: Row, written: Row): Row {
  const next: Row = { ...row, updatedAt: written.updatedAt, preview: written.preview };
  delete next.cover;
  delete next.coverLook;
  if (written.cover !== undefined) next.cover = written.cover;
  if (written.coverLook !== undefined) next.coverLook = written.coverLook;
  return next;
}
