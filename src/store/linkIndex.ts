import { create } from 'zustand';

/**
 * Révision de l'index des liens du cœur (ADR 0021 §5), vue de l'interface : augmentée quand une
 * écriture qui ne rend pas sa page a pu changer ce qui cite quoi (le contenu d'une fiche,
 * `setRowContent`). Les rétroliens affichés la suivent et se relisent (`useBacklinkSources`).
 *
 * Pas la date de la page dans `useWorkspace.pages` : une base ouverte qui a une relation vers
 * celle-ci la relirait en entier (`useRelatedDatabases`) à chaque enregistrement d'une fiche.
 */
export const useLinkIndex = create<{ revision: number }>(() => ({ revision: 0 }));

/** Ce qui cite quoi a pu changer : les rétroliens affichés se relisent. */
export function linksMayHaveChanged() {
  useLinkIndex.setState((state) => ({ revision: state.revision + 1 }));
}
