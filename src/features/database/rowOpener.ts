import { opener, type OpenerOptions } from '@/app/pageOpener';

/**
 * Props de ce qui ouvre une ligne dans une vue (carte, bouton d'une ligne du tableau) : un clic
 * l'ouvre en volet ; Ctrl/⌘ + clic, le clic du milieu ou Ctrl/⌘ + Entrée, dans un nouvel onglet,
 * comme une page dans l'arbre (ADR 0021 §4) ; clic droit, appui long ou touche Menu : « Ouvrir »,
 * « Ouvrir dans un nouvel onglet ». Le même geste que partout ailleurs (#518, `opener`).
 *
 * À poser après les props d'un glisser-déposer (`{...listeners}`) : l'appui long passe par les
 * évènements tactiles, `onPointerDown` reste au glisser. Un `onKeyDown` de dnd-kit (clavier) se
 * compose à la main.
 */
export function rowOpener(
  openRow: (rowId: string, how?: 'tab') => void,
  rowId: string,
  options?: OpenerOptions,
) {
  return opener((newTab) => openRow(rowId, newTab ? 'tab' : undefined), options);
}
