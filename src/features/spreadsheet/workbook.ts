/**
 * Classeur : feuilles, lecture et écriture du contenu, changements de structure (feuilles,
 * lignes, colonnes) qui réécrivent les formules de tout le classeur, comme Excel. Opérations
 * pures (immuables), testées dans `workbook.test.ts`.
 */
import {
  evaluateWorkbook,
  parseRef,
  rewriteFormula,
  toRef,
  type FormulaValue,
  type StructureEdit,
} from '@/lib/formula';
import { uid } from '@/lib/id';
import { conditionalLooks, type CellLook } from './conditional';
import type {
  ChartSpec,
  ConditionalRule,
  Sheet,
  SheetCell,
  SheetContent,
  Workbook,
  WorkbookContent,
} from './model';
import { EMPTY_SHEET } from './model';

/** Caractères refusés dans un nom de feuille (ceux d'Excel). */
const FORBIDDEN = /[[\]:*?/\\]/;
export const MAX_SHEET_NAME = 31;

function readOne(content: Partial<SheetContent> | null | undefined, name: string): Sheet {
  return {
    id: content?.id || uid(),
    name: content?.name?.trim() || name,
    cells: content?.cells ?? {},
    rows: Math.max(content?.rows ?? EMPTY_SHEET.rows, 1),
    cols: Math.max(content?.cols ?? EMPTY_SHEET.cols, 1),
    colWidths: content?.colWidths ?? {},
    charts: content?.charts ?? [],
    ...(content?.rules?.length ? { rules: content.rules } : {}),
  };
}

/**
 * Classeur d'une page. `defaultName(n)` nomme une feuille qui n'a pas encore de nom (« Feuille1 »
 * dans la langue de l'interface) ; le nom est enregistré à la première modification.
 */
export function readWorkbook(content: unknown, defaultName: (n: number) => string): Workbook {
  const root = (content ?? null) as WorkbookContent | null;
  const sheets = [readOne(root, defaultName(1))];
  for (const extra of Array.isArray(root?.sheets) ? root.sheets : [])
    sheets.push(readOne(extra, defaultName(sheets.length + 1)));
  // Noms en double (contenu abîmé, fusion de deux appareils) : rendus uniques.
  const seen = new Set<string>();
  for (const sheet of sheets) {
    let name = sheet.name;
    for (let n = 2; seen.has(name.toLocaleLowerCase()); n++) name = `${sheet.name} (${n})`;
    sheet.name = name;
    seen.add(name.toLocaleLowerCase());
  }
  const active = Math.max(
    0,
    sheets.findIndex((s) => s.id === root?.activeSheet),
  );
  return { sheets, active };
}

/** Contenu à enregistrer : la première feuille à la racine (ancien format), les autres à côté. */
export function workbookContent({ sheets, active }: Workbook): WorkbookContent {
  const [first, ...rest] = sheets;
  return rest.length ? { ...first, sheets: rest, activeSheet: sheets[active]?.id } : { ...first };
}

/** Valeurs calculées de chaque feuille (formules entre feuilles comprises). */
export function workbookValues(workbook: Workbook): Record<string, FormulaValue>[] {
  return evaluateWorkbook(
    workbook.sheets.map((s) => ({
      name: s.name,
      cells: Object.fromEntries(Object.entries(s.cells).map(([ref, cell]) => [ref, cell.v])),
    })),
  );
}

export const activeSheet = (workbook: Workbook): Sheet => workbook.sheets[workbook.active];

/**
 * Mise en forme conditionnelle d'une feuille (`index`), à partir des valeurs de tout le classeur
 * (`workbookValues`) : les formules des règles peuvent lire les autres feuilles.
 */
export function sheetLooks(
  workbook: Workbook,
  values: Record<string, FormulaValue>[],
  index: number,
): Map<string, CellLook> {
  const sheet = workbook.sheets[index];
  if (!sheet.rules?.length) return new Map();
  const byName = new Map(workbook.sheets.map((s, i) => [s.name.toLocaleLowerCase(), i]));
  const getCell = (ref: string, name?: string): FormulaValue => {
    const at = name === undefined ? index : byName.get(name.toLocaleLowerCase());
    return at === undefined ? null : (values[at][ref] ?? null);
  };
  return conditionalLooks(sheet, values[index], { getCell });
}

/** Remplace la feuille active (après une modification de ses cellules). */
export function withActive(workbook: Workbook, sheet: SheetContent): Workbook {
  const sheets = [...workbook.sheets];
  const current = sheets[workbook.active];
  sheets[workbook.active] = { ...sheet, id: current.id, name: current.name };
  return { ...workbook, sheets };
}

export type NameProblem = 'empty' | 'tooLong' | 'forbidden' | 'taken';

/** Nom de feuille refusé, et pourquoi ; `null` s'il convient. */
export function sheetNameProblem(
  workbook: Workbook,
  name: string,
  except?: number,
): NameProblem | null {
  const trimmed = name.trim();
  if (!trimmed) return 'empty';
  if (trimmed.length > MAX_SHEET_NAME) return 'tooLong';
  if (FORBIDDEN.test(trimmed) || trimmed.startsWith("'") || trimmed.endsWith("'"))
    return 'forbidden';
  const lower = trimmed.toLocaleLowerCase();
  if (workbook.sheets.some((s, i) => i !== except && s.name.toLocaleLowerCase() === lower))
    return 'taken';
  return null;
}

/** Premier nom libre de la forme `defaultName(n)`. */
export function freeSheetName(workbook: Workbook, defaultName: (n: number) => string): string {
  for (let n = workbook.sheets.length + 1; ; n++) {
    const name = defaultName(n);
    if (!sheetNameProblem(workbook, name)) return name;
  }
}

/** Ajoute une feuille vide après la feuille active et l'affiche. */
export function addSheet(workbook: Workbook, name: string): Workbook {
  const sheet: Sheet = { ...EMPTY_SHEET, id: uid(), name: name.trim(), colWidths: {} };
  const at = workbook.active + 1;
  const sheets = [...workbook.sheets.slice(0, at), sheet, ...workbook.sheets.slice(at)];
  return { sheets, active: at };
}

/** Applique une réécriture à toutes les formules du classeur. */
function rewriteAll(
  sheets: Sheet[],
  edit: StructureEdit,
  homeName: (sheet: Sheet) => string = (s) => s.name,
): Sheet[] {
  return sheets.map((sheet) => {
    const home = homeName(sheet);
    let changed = false;
    const cells: Record<string, SheetCell> = {};
    for (const [ref, cell] of Object.entries(sheet.cells)) {
      const v = rewriteFormula(cell.v, home, edit);
      if (v !== cell.v) changed = true;
      cells[ref] = v === cell.v ? cell : { ...cell, v };
    }
    const rules = sheet.rules && rewriteRules(sheet.rules, home, edit);
    if (rules !== sheet.rules) changed = true;
    return changed ? { ...sheet, cells, ...(rules ? { rules } : {}) } : sheet;
  });
}

/**
 * Règles de mise en forme conditionnelle d'une feuille après un changement de structure : leur
 * plage et leurs formules suivent, comme les cellules ; une règle dont la plage disparaît est
 * retirée.
 */
function rewriteRules(
  rules: ConditionalRule[],
  home: string,
  edit: StructureEdit,
): ConditionalRule[] {
  let changed = false;
  const next: ConditionalRule[] = [];
  for (const rule of rules) {
    const range = rewriteFormula(`=${rule.range}`, home, edit).slice(1);
    if (range.includes('#REF!')) {
      changed = true;
      continue;
    }
    const formula = (v?: string) => (v?.trim().startsWith('=') ? rewriteFormula(v, home, edit) : v);
    const updated = { ...rule, range, value: formula(rule.value), value2: formula(rule.value2) };
    if (rule.kind === 'formula' && rule.value && !rule.value.trim().startsWith('='))
      updated.value = rewriteFormula(`=${rule.value}`, home, edit).slice(1);
    if (
      updated.range !== rule.range ||
      updated.value !== rule.value ||
      updated.value2 !== rule.value2
    ) {
      changed = true;
      next.push(updated);
    } else next.push(rule);
  }
  return changed ? next : rules;
}

/** Renomme une feuille, et toutes les formules qui la citent. */
export function renameSheet(workbook: Workbook, index: number, name: string): Workbook {
  const from = workbook.sheets[index].name;
  const to = name.trim();
  if (from === to) return workbook;
  const renamed = workbook.sheets.map((s, i) => (i === index ? { ...s, name: to } : s));
  return {
    ...workbook,
    sheets: rewriteAll(renamed, { kind: 'renameSheet', from, to }, (s) =>
      s === renamed[index] ? to : s.name,
    ),
  };
}

/** Supprime une feuille (jamais la dernière) ; les formules qui la citent valent #REF!. */
export function deleteSheet(workbook: Workbook, index: number): Workbook {
  if (workbook.sheets.length <= 1) return workbook;
  const name = workbook.sheets[index].name;
  const sheets = rewriteAll(
    workbook.sheets.filter((_, i) => i !== index),
    { kind: 'deleteSheet', sheet: name },
  );
  const active =
    workbook.active > index || workbook.active === sheets.length
      ? workbook.active - 1
      : workbook.active;
  return { sheets, active: Math.max(0, active) };
}

/** Déplace une feuille (ordre des onglets) ; la feuille active reste la même. */
export function moveSheet(workbook: Workbook, from: number, to: number): Workbook {
  if (from === to || to < 0 || to >= workbook.sheets.length) return workbook;
  const sheets = [...workbook.sheets];
  const [moved] = sheets.splice(from, 1);
  sheets.splice(to, 0, moved);
  const activeId = workbook.sheets[workbook.active].id;
  return { sheets, active: sheets.findIndex((s) => s.id === activeId) };
}

/** Plage d'un graphique réécrite comme une formule ; `#REF!` si elle disparaît. */
function chartRange(range: string, home: string, edit: StructureEdit): string {
  return rewriteFormula(`=${range}`, home, edit).slice(1);
}

/**
 * Insère (`count` > 0) ou supprime (`count` < 0) des lignes ou des colonnes de la feuille
 * active, à partir de `at` : cellules, largeurs, graphiques et formules de tout le classeur.
 */
export function shiftStructure(
  workbook: Workbook,
  kind: 'rows' | 'cols',
  at: number,
  count: number,
): Workbook {
  if (count === 0) return workbook;
  const sheet = activeSheet(workbook);
  const edit: StructureEdit = { kind, sheet: sheet.name, at, count };
  const axis = kind === 'rows' ? 'row' : 'col';

  // Formules de toutes les feuilles (avant de déplacer les cellules : leurs références visent
  // encore les anciennes positions).
  const sheets = rewriteAll(workbook.sheets, edit);
  const current = sheets[workbook.active];
  const cells: Record<string, SheetCell> = {};
  for (const [ref, cell] of Object.entries(current.cells)) {
    const pos = parseRef(ref);
    if (!pos) continue;
    const index = pos[axis];
    let next = index;
    if (count > 0 && index >= at) next = index + count;
    if (count < 0) {
      if (index >= at && index < at - count) continue; // Supprimée.
      if (index >= at - count) next = index + count;
    }
    const moved = { ...pos, [axis]: next };
    cells[toRef(moved.col, moved.row)] = cell;
  }

  let colWidths = current.colWidths ?? {};
  if (kind === 'cols') {
    colWidths = {};
    for (const [key, width] of Object.entries(current.colWidths ?? {})) {
      const col = Number(key);
      if (count > 0) colWidths[col >= at ? col + count : col] = width;
      else if (col < at) colWidths[col] = width;
      else if (col >= at - count) colWidths[col + count] = width;
    }
  }
  const size = kind === 'rows' ? 'rows' : 'cols';
  const charts: ChartSpec[] = current.charts.map((c) => ({
    ...c,
    range: chartRange(c.range, current.name, edit),
  }));
  sheets[workbook.active] = {
    ...current,
    cells,
    colWidths,
    charts,
    [size]: Math.max(1, current[size] + count),
  };
  return { ...workbook, sheets };
}
