// Kanban groupé (#301) : répartition des cartes en sections et en colonnes, sans React.
import type { Property, Row, SelectOption } from './model';

export type BoardColumns = { option: SelectOption | null; rows: Row[] }[];

export interface BoardSection {
  option: SelectOption | null;
  count: number;
  /** Cartes de chaque colonne, dans l'ordre des colonnes. */
  cells: Row[][];
}

/**
 * Répartit les cartes en sections (options de `sub`, puis « Sans … » s'il y a lieu) et, dans
 * chaque section, en colonnes : un seul passage sur les lignes.
 */
export function boardSections(columns: BoardColumns, sub: Property): BoardSection[] {
  const options = sub.options ?? [];
  const index = new Map(options.map((o, i) => [o.id, i + 1]));
  const sections: BoardSection[] = [null, ...options].map((option) => ({
    option,
    count: 0,
    cells: columns.map(() => []),
  }));
  columns.forEach((column, c) => {
    for (const row of column.rows) {
      const section = sections[index.get(String(row.cells[sub.id] ?? '')) ?? 0];
      section.cells[c].push(row);
      section.count++;
    }
  });
  // « Sans … » en dernier, et seulement s'il contient des cartes.
  const [none, ...rest] = sections;
  return none.count ? [...rest, none] : rest;
}
