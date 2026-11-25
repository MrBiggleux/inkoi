import { t } from '@/i18n';
import { colToLetters, evaluateSheet, formatValue, isError, parseRef } from '@/lib/formula';
import type { Page } from '@/lib/types';
import type { DatabaseContent, Property } from '@/features/database/model';
import { cellText, titleProperty } from '@/features/database/values';
import type { SheetCell, SheetContent } from '@/features/spreadsheet/model';

export type CellAlign = 'left' | 'center' | 'right';

/** Tableau neutre, commun aux bases de données et aux tableurs, prêt pour tous les formats. */
export interface TableData {
  headers: string[];
  rows: string[][];
  /** Mise en gras par cellule (`rows`). */
  bold?: boolean[][];
  /** Alignement par cellule (`rows`). */
  align?: CellAlign[][];
}

function propertyAlign(property: Property): CellAlign {
  if (property.type === 'number' || property.type === 'formula' || property.type === 'rollup')
    return 'right';
  return property.type === 'checkbox' ? 'center' : 'left';
}

function readDatabase(content: unknown): DatabaseContent {
  const db = content as Partial<DatabaseContent> | null;
  return {
    properties: db?.properties ?? [],
    rows: db?.rows ?? [],
    views: db?.views ?? [],
    activeViewId: db?.activeViewId,
  };
}

/** Toutes les lignes, propriétés visibles dans la vue active, dans l'ordre des propriétés. */
export function databaseTable(content: unknown): TableData {
  const db = readDatabase(content);
  const view = db.views.find((v) => v.id === db.activeViewId) ?? db.views[0];
  const hidden = new Set(view?.hidden ?? []);
  const properties = db.properties.filter((p) => p.type === 'title' || !hidden.has(p.id));
  return {
    headers: properties.map((p) => p.name),
    rows: db.rows.map((row) => properties.map((p) => cellText(db, row, p))),
    align: db.rows.map(() => properties.map(propertyAlign)),
  };
}

function readSheet(content: unknown): SheetContent {
  const sheet = content as Partial<SheetContent> | null;
  return {
    cells: sheet?.cells ?? {},
    rows: sheet?.rows ?? 0,
    cols: sheet?.cols ?? 0,
    charts: sheet?.charts ?? [],
  };
}

/**
 * Plage utilisée depuis A1 jusqu'à la dernière cellule non vide (lignes/colonnes vides finales retirées).
 * La première ligne sert d'en-tête.
 */
export function spreadsheetTable(content: unknown): TableData {
  const sheet = readSheet(content);
  const raw: Record<string, string> = {};
  for (const [ref, cell] of Object.entries(sheet.cells)) if (cell?.v) raw[ref] = cell.v;
  const values = evaluateSheet(raw);

  const grid: string[][] = [];
  const cells: (SheetCell | undefined)[][] = [];
  let lastRow = -1;
  let lastCol = -1;
  for (const ref of Object.keys(raw)) {
    const pos = parseRef(ref);
    if (!pos) continue;
    const cell = sheet.cells[ref];
    const value = values[ref];
    const text = isError(value) ? value.code : formatValue(value ?? null, cell.format);
    if (text === '') continue;
    (grid[pos.row] ??= [])[pos.col] = text;
    (cells[pos.row] ??= [])[pos.col] = cell;
    lastRow = Math.max(lastRow, pos.row);
    lastCol = Math.max(lastCol, pos.col);
  }

  const rows: string[][] = [];
  const bold: boolean[][] = [];
  const align: CellAlign[][] = [];
  for (let r = 0; r <= lastRow; r++) {
    const row: string[] = [];
    const rowBold: boolean[] = [];
    const rowAlign: CellAlign[] = [];
    for (let c = 0; c <= lastCol; c++) {
      const text = grid[r]?.[c] ?? '';
      const cell = cells[r]?.[c];
      row.push(text);
      rowBold.push(!!cell?.bold);
      rowAlign.push(
        cell?.align ??
          (typeof values[`${colToLetters(c)}${r + 1}`] === 'number' ? 'right' : 'left'),
      );
    }
    rows.push(row);
    bold.push(rowBold);
    align.push(rowAlign);
  }
  const [headers = [], ...body] = rows;
  return { headers, rows: body, bold: bold.slice(1), align: align.slice(1) };
}

/**
 * Base dont des lignes ont un contenu riche (#163, `rows[i].content`, joint par
 * `withRowContents`) : un document fait du tableau puis, pour chaque fiche, son titre et son
 * contenu. `null` sans contenu de ligne (le tableau seul s'exporte comme avant).
 */
export function databaseDocument(page: Page): { type: 'doc'; content: unknown[] } | null {
  if (page.kind !== 'database') return null;
  const db = readDatabase(page.content);
  const title = titleProperty(db);
  const sections = db.rows.flatMap((row) => {
    const content = row.content as { content?: unknown[] } | undefined;
    if (!content?.content?.length) return [];
    const name = String(row.cells[title.id] ?? '') || t('database.untitled');
    return [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: name }] },
      ...content.content,
    ];
  });
  if (!sections.length) return null;
  return {
    type: 'doc',
    content: [{ type: 'dataTable', attrs: { table: databaseTable(page.content) } }, ...sections],
  };
}

export function pageTable(page: Page): TableData {
  if (page.kind === 'database') return databaseTable(page.content);
  if (page.kind === 'spreadsheet') return spreadsheetTable(page.content);
  throw new Error(t('exporting.noTable', { kind: page.kind }));
}
