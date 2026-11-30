import type { MouseEvent } from 'react';

/**
 * Props de ce qui ouvre une ligne dans une vue (carte, bouton d'une ligne du tableau) : un clic
 * l'ouvre en volet ; Ctrl/⌘ + clic ou le clic du milieu, dans un nouvel onglet, comme une page
 * dans l'arbre (ADR 0021 §4).
 *
 * À poser après les props d'un glisser-déposer (`{...listeners}`) : elles ne portent ni clic ni
 * `onMouseDown`, rien n'est écrasé.
 */
export function rowOpener(openRow: (rowId: string, how?: 'tab') => void, rowId: string) {
  return {
    onClick: (event: MouseEvent) =>
      openRow(rowId, event.ctrlKey || event.metaKey ? 'tab' : undefined),
    // Clic du milieu : pas de défilement automatique (Windows, Linux).
    onMouseDown: (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault();
    },
    onAuxClick: (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      openRow(rowId, 'tab');
    },
  };
}
