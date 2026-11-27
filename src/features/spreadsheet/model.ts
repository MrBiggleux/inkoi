/**
 * Modèle d'un tableur (page de type `spreadsheet`) : un classeur d'une ou plusieurs feuilles.
 *
 * Stockage : la première feuille est à la racine du contenu, comme avant les classeurs (une page
 * d'une seule feuille garde exactement son ancien format) ; les suivantes sont dans `sheets`.
 */

export interface SheetCell {
  /** Saisie brute : `42`, `Bonjour`, `=SOMME(A1:A3)`. */
  v: string;
  bold?: boolean;
  italic?: boolean;
  align?: 'left' | 'center' | 'right';
  /** Format d'affichage des nombres. */
  format?: 'auto' | 'number' | 'currency' | 'percent' | 'date';
  color?: string;
  fill?: string;
}

export type ChartType = 'bar' | 'line' | 'area' | 'pie';

export interface ChartSpec {
  id: string;
  type: ChartType;
  title: string;
  /** Plage `A1:C6` : première colonne = libellés, première ligne = noms des séries. */
  range: string;
}

export interface SheetContent {
  /** Identifiant stable de la feuille (onglets, feuille active). */
  id?: string;
  /** Nom de la feuille, cité par les formules des autres feuilles (`Ventes!B3`). */
  name?: string;
  /** Cellules non vides, indexées par référence (`A1`, `C12`). */
  cells: Record<string, SheetCell>;
  rows: number;
  cols: number;
  /** Largeur des colonnes en px, par index (0 = A). */
  colWidths?: Record<number, number>;
  charts: ChartSpec[];
}

/** Contenu enregistré : la première feuille à la racine, les suivantes dans `sheets`. */
export interface WorkbookContent extends SheetContent {
  sheets?: SheetContent[];
  /** Feuille affichée à l'ouverture (identifiant). */
  activeSheet?: string;
}

/** Une feuille du classeur en mémoire : identifiant et nom toujours présents. */
export type Sheet = SheetContent & { id: string; name: string };

/** Classeur en mémoire. */
export interface Workbook {
  sheets: Sheet[];
  active: number;
}

export const EMPTY_SHEET: SheetContent = { cells: {}, rows: 50, cols: 12, charts: [] };
