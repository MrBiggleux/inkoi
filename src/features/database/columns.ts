/**
 * Colonnes des vues en cartes (galerie) : le nombre suit la largeur, avec une marge de stabilité.
 */

/** Largeur d'une barre de défilement classique, avec un peu de marge. */
const SCROLLBAR_SLACK = 24;

/** Vrai si `count` colonnes restent justes pour `width` (à une barre de défilement près). */
export function keepsColumns(count: number, columns: (width: number) => number, width: number) {
  const narrow = Math.max(1, columns(width));
  const wide = Math.max(1, columns(width + SCROLLBAR_SLACK));
  return count >= narrow && count <= wide;
}
