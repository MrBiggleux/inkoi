/** Modèle d'un tableur (page de type `spreadsheet`). Une feuille par page. */

export interface SheetCell {
  /** Saisie brute : `42`, `Bonjour`, `=SOMME(A1:A3)`. */
  v: string;
  bold?: boolean;
  italic?: boolean;
  align?: "left" | "center" | "right";
  /** Format d'affichage des nombres. */
  format?: "auto" | "number" | "currency" | "percent";
  color?: string;
  fill?: string;
}

export type ChartType = "bar" | "line" | "area" | "pie";

export interface ChartSpec {
  id: string;
  type: ChartType;
  title: string;
  /** Plage `A1:C6` : première colonne = libellés, première ligne = noms des séries. */
  range: string;
}

export interface SheetContent {
  /** Cellules non vides, indexées par référence (`A1`, `C12`). */
  cells: Record<string, SheetCell>;
  rows: number;
  cols: number;
  /** Largeur des colonnes en px, par index (0 = A). */
  colWidths?: Record<number, number>;
  charts: ChartSpec[];
}

export const EMPTY_SHEET: SheetContent = { cells: {}, rows: 50, cols: 12, charts: [] };
