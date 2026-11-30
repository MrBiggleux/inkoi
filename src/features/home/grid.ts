/**
 * Grille de l'accueil : colonnes et rangées à l'écran, lues sur l'élément de la grille.
 */
/** Mesures de la grille, lues au début d'un geste (pas à chaque mouvement). */
export interface GridMetrics {
  columns: number;
  column: number;
  row: number;
  columnGap: number;
  rowGap: number;
}

/**
 * Colonnes de la grille à l'écran. Calculées comme `repeat(auto-fill, minmax(--home-col, 1fr))`
 * les pose : `grid-template-columns`, une fois lu, compterait aussi les colonnes qu'un widget trop
 * large ajouterait.
 */
export function gridMetrics(grid: HTMLElement): GridMetrics {
  const style = getComputedStyle(grid);
  const columnGap = parseFloat(style.columnGap) || 0;
  const rowGap = parseFloat(style.rowGap) || 0;
  const min = parseFloat(style.getPropertyValue('--home-col')) || 250;
  const width = grid.clientWidth;
  const columns = Math.max(1, Math.floor((width + columnGap) / (min + columnGap)));
  return {
    columns,
    column: (width - (columns - 1) * columnGap) / columns,
    row: parseFloat(style.gridAutoRows) || 130,
    columnGap,
    rowGap,
  };
}
