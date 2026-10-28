/**
 * Calcul d'une feuille complète : dépendances, cycles et mémoïsation.
 * Les cellules sont d'abord ordonnées (dépendances d'abord) pour limiter la récursion,
 * puis évaluées à la demande ; un cycle rencontré marque toutes ses cellules #CYCLE!.
 */
import { evaluateAst, stripEquals, toFormulaError } from './evaluate';
import { type Node, parse } from './parser';
import { normalizeRef, parseRef, rangeBounds } from './refs';
import { fail, type FormulaValue, parseLiteral } from './values';

type Parsed = { ast: Node | null; error: FormulaValue };

/** Appelle `onRef` / `onRange` pour chaque référence de l'arbre. */
function visitRefs(
  node: Node,
  onRef: (ref: string) => void,
  onRange: (from: string, to: string) => void,
): void {
  switch (node.kind) {
    case 'ref':
      onRef(node.ref);
      break;
    case 'range':
      onRange(node.from, node.to);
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

/** Calcule toutes les cellules d'une feuille (saisies brutes, clés « A1 »). */
export function evaluateSheet(cells: Record<string, string>): Record<string, FormulaValue> {
  const raw = new Map<string, string>();
  for (const [key, input] of Object.entries(cells)) {
    const ref = normalizeRef(key);
    if (ref) raw.set(ref, input);
  }

  // Analyse des formules (une seule fois).
  const formulas = new Map<string, Parsed>();
  for (const [ref, input] of raw) {
    if (!input.trimStart().startsWith('=')) continue;
    const body = stripEquals(input);
    try {
      formulas.set(ref, { ast: body.trim() === '' ? null : parse(body), error: null });
    } catch (e) {
      formulas.set(ref, { ast: null, error: toFormulaError(e) });
    }
  }

  // Graphe statique des dépendances entre formules.
  const coords = [...formulas.keys()].map((ref) => ({
    ref,
    pos: parseRef(ref) as { col: number; row: number },
  }));
  const graph = new Map<string, string[]>();
  for (const [ref, { ast }] of formulas) {
    const deps: string[] = [];
    if (ast) {
      visitRefs(
        ast,
        (r) => {
          if (formulas.has(r)) deps.push(r);
        },
        (from, to) => {
          const b = rangeBounds(from, to);
          if (!b) return;
          for (const c of coords) {
            const { col, row } = c.pos;
            if (col >= b.col0 && col <= b.col1 && row >= b.row0 && row <= b.row1) deps.push(c.ref);
          }
        },
      );
    }
    graph.set(ref, deps);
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
  const ctx = { getCell: (ref: string) => compute(ref) };

  function compute(ref: string): FormulaValue {
    if (memo.has(ref)) return memo.get(ref) as FormulaValue;
    if (onPath.has(ref)) {
      for (let i = path.lastIndexOf(ref); i < path.length; i++) inCycle.add(path[i]);
      return fail('#CYCLE!');
    }
    const input = raw.get(ref);
    if (input === undefined) return null;
    const parsed = formulas.get(ref);
    let value: FormulaValue;
    if (!parsed) value = parseLiteral(input);
    else if (!parsed.ast) value = parsed.error;
    else {
      path.push(ref);
      onPath.add(ref);
      try {
        value = evaluateAst(parsed.ast, ctx);
      } catch (e) {
        value = toFormulaError(e);
      } finally {
        path.pop();
        onPath.delete(ref);
      }
      if (inCycle.has(ref)) value = fail('#CYCLE!');
    }
    memo.set(ref, value);
    return value;
  }

  for (const ref of order) compute(ref);
  const out: Record<string, FormulaValue> = {};
  for (const ref of raw.keys()) out[ref] = compute(ref);
  return out;
}
