/**
 * Calcul d'une feuille ou d'un classeur complet : dépendances (entre feuilles comprises),
 * cycles et mémoïsation. Les cellules sont d'abord ordonnées (dépendances d'abord) pour limiter
 * la récursion, puis évaluées à la demande ; un cycle rencontré marque toutes ses cellules
 * #CYCLE!. Une référence vers une feuille absente du classeur vaut #REF!.
 */
import { evaluateAst, stripEquals, toFormulaError } from './evaluate';
import { type Node, parse } from './parser';
import { normalizeRef, parseRef, rangeBounds } from './refs';
import { fail, type FormulaValue, parseLiteral } from './values';

type Parsed = { ast: Node | null; error: FormulaValue };

/** Appelle `onRef` / `onRange` pour chaque référence de l'arbre (avec sa feuille éventuelle). */
function visitRefs(
  node: Node,
  onRef: (ref: string, sheet?: string) => void,
  onRange: (from: string, to: string, sheet?: string) => void,
): void {
  switch (node.kind) {
    case 'ref':
      onRef(node.ref, node.sheet);
      break;
    case 'range':
      onRange(node.from, node.to, node.sheet);
      break;
    case 'unary':
    case 'percent':
      visitRefs(node.arg, onRef, onRange);
      break;
    case 'binary':
      visitRefs(node.left, onRef, onRange);
      visitRefs(node.right, onRef, onRange);
      break;
    case 'call':
      for (const a of node.args) visitRefs(a, onRef, onRange);
      break;
    default:
      break;
  }
}

/** Une feuille d'un classeur : son nom (cité dans `Feuille2!A1`) et ses saisies brutes. */
export interface WorkbookSheet {
  name: string;
  cells: Record<string, string>;
}

/** Clé interne d'une cellule : rang de la feuille et référence (« 1!B3 »). */
const keyOf = (sheet: number, ref: string) => `${sheet}!${ref}`;

/**
 * Calcule toutes les cellules d'un classeur. Renvoie, pour chaque feuille (dans l'ordre), ses
 * valeurs par référence.
 */
export function evaluateWorkbook(sheets: WorkbookSheet[]): Record<string, FormulaValue>[] {
  const byName = new Map<string, number>();
  sheets.forEach((s, i) => {
    const name = s.name.toLocaleLowerCase();
    if (!byName.has(name)) byName.set(name, i);
  });
  /** Rang de la feuille citée (`undefined` : celle de la formule ; -1 : inconnue). */
  const sheetOf = (home: number, sheet?: string) =>
    sheet === undefined ? home : (byName.get(sheet.toLocaleLowerCase()) ?? -1);

  const raw = new Map<string, string>();
  // Zone remplie de chaque feuille, pour les plages entières (`A:A`).
  const extents = sheets.map(() => ({ rows: 0, cols: 0 }));
  sheets.forEach((s, i) => {
    for (const [key, input] of Object.entries(s.cells)) {
      const ref = normalizeRef(key);
      if (!ref) continue;
      raw.set(keyOf(i, ref), input);
      const pos = parseRef(ref) as { col: number; row: number };
      extents[i].rows = Math.max(extents[i].rows, pos.row + 1);
      extents[i].cols = Math.max(extents[i].cols, pos.col + 1);
    }
  });

  // Analyse des formules (une seule fois).
  const formulas = new Map<string, Parsed & { sheet: number }>();
  for (const [key, input] of raw) {
    if (!input.trimStart().startsWith('=')) continue;
    const sheet = Number(key.slice(0, key.indexOf('!')));
    const body = stripEquals(input);
    try {
      formulas.set(key, { ast: body.trim() === '' ? null : parse(body), error: null, sheet });
    } catch (e) {
      formulas.set(key, { ast: null, error: toFormulaError(e), sheet });
    }
  }

  // Graphe statique des dépendances entre formules.
  const coords = [...formulas.entries()].map(([key, { sheet }]) => ({
    key,
    sheet,
    pos: parseRef(key.slice(key.indexOf('!') + 1)) as { col: number; row: number },
  }));
  const graph = new Map<string, string[]>();
  for (const [key, { ast, sheet: home }] of formulas) {
    const deps: string[] = [];
    if (ast) {
      visitRefs(
        ast,
        (r, sheet) => {
          const dep = keyOf(sheetOf(home, sheet), r);
          if (formulas.has(dep)) deps.push(dep);
        },
        (from, to, sheet) => {
          const b = rangeBounds(from, to);
          const target = sheetOf(home, sheet);
          if (!b || target < 0) return;
          for (const c of coords) {
            const { col, row } = c.pos;
            if (
              c.sheet === target &&
              col >= b.col0 &&
              col <= b.col1 &&
              row >= b.row0 &&
              row <= b.row1
            )
              deps.push(c.key);
          }
        },
      );
    }
    graph.set(key, deps);
  }

  // Ordre topologique itératif (les arcs retour des cycles sont ignorés ici).
  const order: string[] = [];
  const seen = new Set<string>();
  for (const root of formulas.keys()) {
    if (seen.has(root)) continue;
    seen.add(root);
    const stack: [string, number][] = [[root, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const deps = graph.get(top[0]) ?? [];
      if (top[1] < deps.length) {
        const dep = deps[top[1]++];
        if (!seen.has(dep)) {
          seen.add(dep);
          stack.push([dep, 0]);
        }
      } else {
        stack.pop();
        order.push(top[0]);
      }
    }
  }

  // Évaluation à la demande, mémoïsée, avec détection dynamique des cycles.
  const memo = new Map<string, FormulaValue>();
  const path: string[] = [];
  const onPath = new Set<string>();
  const inCycle = new Set<string>();

  function compute(key: string): FormulaValue {
    if (memo.has(key)) return memo.get(key) as FormulaValue;
    if (onPath.has(key)) {
      for (let i = path.lastIndexOf(key); i < path.length; i++) inCycle.add(path[i]);
      return fail('#CYCLE!');
    }
    const input = raw.get(key);
    if (input === undefined) return null;
    const parsed = formulas.get(key);
    let value: FormulaValue;
    if (!parsed) value = parseLiteral(input);
    else if (!parsed.ast) value = parsed.error;
    else {
      const home = parsed.sheet;
      const ctx = {
        getCell: (ref: string, sheet?: string) => {
          const target = sheetOf(home, sheet);
          return target < 0
            ? fail('#REF!', `Feuille inconnue : ${sheet}`)
            : compute(keyOf(target, ref));
        },
        extent: (sheet?: string) => extents[sheetOf(home, sheet)] ?? { rows: 0, cols: 0 },
      };
      path.push(key);
      onPath.add(key);
      try {
        value = evaluateAst(parsed.ast, ctx);
      } catch (e) {
        value = toFormulaError(e);
      } finally {
        path.pop();
        onPath.delete(key);
      }
      if (inCycle.has(key)) value = fail('#CYCLE!');
    }
    memo.set(key, value);
    return value;
  }

  for (const key of order) compute(key);
  const out: Record<string, FormulaValue>[] = sheets.map(() => ({}));
  for (const key of raw.keys()) {
    const at = key.indexOf('!');
    out[Number(key.slice(0, at))][key.slice(at + 1)] = compute(key);
  }
  return out;
}

/** Calcule toutes les cellules d'une feuille seule (saisies brutes, clés « A1 »). */
export function evaluateSheet(cells: Record<string, string>): Record<string, FormulaValue> {
  return evaluateWorkbook([{ name: '', cells }])[0];
}
