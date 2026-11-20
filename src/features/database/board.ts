// Kanban groupé (#301) : répartition des cartes en sections et en colonnes, sans React.
import { groupIdsOf, groupsOf } from './groups';
import type { DatabaseContent, Property, Row, SelectOption } from './model';

export type BoardColumns = { option: SelectOption | null; rows: Row[] }[];

export interface BoardSection {
  option: SelectOption | null;
  count: number;
  /** Cartes de chaque colonne, dans l'ordre des colonnes. */
  cells: Row[][];
}

/**
 * Répartit les cartes en sections (groupes de `sub`, puis « Sans … » s'il y a lieu) et, dans
 * chaque section, en colonnes : un seul passage sur les lignes. Une carte à plusieurs étiquettes
 * est dans chacune de leurs sections. `hideEmpty` : sections sans carte retirées.
 */
export function boardSections(
  db: DatabaseContent,
  columns: BoardColumns,
  sub: Property,
  hideEmpty = false,
): BoardSection[] {
  const options = groupsOf(
    db,
    columns.flatMap((c) => c.rows),
    sub,
  )
    .slice(1)
    .map((g) => g.option as SelectOption);
  const index = new Map(options.map((o, i) => [o.id, i + 1]));
  const known = new Set(index.keys());
  const sections: BoardSection[] = [null, ...options].map((option) => ({
    option,
    count: 0,
    cells: columns.map(() => []),
  }));
  columns.forEach((column, c) => {
    for (const row of column.rows) {
      for (const id of groupIdsOf(sub, row, known)) {
        const section = sections[id === null ? 0 : (index.get(id) ?? 0)];
        section.cells[c].push(row);
        section.count++;
      }
    }
  });
  // « Sans … » en dernier, et seulement s'il contient des cartes.
  const [none, ...rest] = sections;
  const shown = hideEmpty ? rest.filter((s) => s.count > 0) : rest;
  return none.count ? [...shown, none] : shown;
}
