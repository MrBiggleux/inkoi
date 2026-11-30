import { opener, type OpenerOptions } from '@/app/pageOpener';

/**
 * Props de ce qui ouvre une ligne dans une vue (carte, bouton d'une ligne du tableau) : un clic
 * l'ouvre en volet ; Ctrl/⌘ + clic, le clic du milieu ou Ctrl/⌘ + Entrée, dans un nouvel onglet,
 * comme une page dans l'arbre (ADR 0021 §4) ; clic droit, appui long ou touche Menu : « Ouvrir »,
 * « Ouvrir dans un nouvel onglet ». Le même geste que partout ailleurs (#518, `opener`).
 *
 * À poser après les props d'un glisser-déposer (`{...listeners}`), qu'elles remplacent pour
 * `onTouchStart` (capteur tactile de dnd-kit) et `onKeyDown` (capteur clavier) : l'élément les
 * compose à la main, et annule l'appui long au début du glisser (`cancelLongPress`), comme le
 * kanban et le calendrier. `onPointerDown` reste au glisser.
 */
export function rowOpener(
  openRow: (rowId: string, how?: 'tab') => void,
  rowId: string,
  options?: OpenerOptions,
) {
  return opener((newTab) => openRow(rowId, newTab ? 'tab' : undefined), options);
}
