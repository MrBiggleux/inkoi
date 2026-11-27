/**
 * Évaluation d'un arbre de formule. Ne lève jamais vers l'appelant :
 * toute anomalie devient une FormulaError (valeur).
 */
import { type Arg, type FnEnv, lookupFunction, power, scalar } from './functions';
import { cleanFloat } from './numbers';
import { type BinaryOp, type Node, parse } from './parser';
import { expandRange, normalizeRef, rangeBounds, toRef } from './refs';
import { FormulaSyntaxError, tokenize } from './tokenizer';
import {
  compareValues,
  type EvalContext,
  fail,
  FormulaError,
  type FormulaValue,
  isError,
  toNumber,
  toText,
} from './values';

/** Au-delà, une plage est refusée (#REF!) pour ne pas figer l'interface. */
const MAX_RANGE_CELLS = 1_000_000;
/** Plafond du surlignage : au-delà, seuls les coins d'une plage sont renvoyés. */
const MAX_HIGHLIGHT_CELLS = 10_000;

/** Retire le « = » initial éventuel. */
export function stripEquals(expr: string): string {
  const t = expr.trimStart();
  return t.startsWith('=') ? t.slice(1) : t;
}

function readCell(ref: string, ctx: EvalContext, sheet?: string): FormulaValue {
  if (!ctx.getCell) return fail('#REF!', "Aucune cellule n'est accessible ici");
  return ctx.getCell(ref, sheet) ?? null;
}

function readRange(
  from: string,
  to: string,
  ctx: EvalContext,
  sheet?: string,
  whole?: 'cols' | 'rows',
): Arg {
  const b = rangeBounds(from, to);
  if (!b) return fail('#REF!');
  if (whole) {
    // Plage entière : seulement la partie remplie de la feuille.
    const extent = ctx.extent?.(sheet) ?? { rows: 0, cols: 0 };
    if (whole === 'cols') b.row1 = Math.min(b.row1, extent.rows - 1);
    else b.col1 = Math.min(b.col1, extent.cols - 1);
    if (b.row1 < b.row0 || b.col1 < b.col0) return [];
  }
  if ((b.col1 - b.col0 + 1) * (b.row1 - b.row0 + 1) > MAX_RANGE_CELLS)
    return fail('#REF!', 'Plage trop grande');
  if (!ctx.getCell) return fail('#REF!', "Aucune cellule n'est accessible ici");
  const rows: FormulaValue[][] = [];
  for (let r = b.row0; r <= b.row1; r++) {
    const row: FormulaValue[] = [];
    for (let c = b.col0; c <= b.col1; c++) row.push(readCell(toRef(c, r), ctx, sheet));
    rows.push(row);
  }
  return rows;
}

const finite = (n: number): FormulaValue => (Number.isFinite(n) ? cleanFloat(n) : fail('#NUM!'));

function binary(op: BinaryOp, l: FormulaValue, r: FormulaValue): FormulaValue {
  if (op === '&') {
    const a = toText(l);
    if (isError(a)) return a;
    const b = toText(r);
    return isError(b) ? b : a + b;
  }
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    const c = compareValues(l, r);
    if (isError(c)) return c;
    switch (op) {
      case '=':
        return c === 0;
      case '<>':
        return c !== 0;
      case '<':
        return c < 0;
      case '>':
        return c > 0;
      case '<=':
        return c <= 0;
      default:
        return c >= 0;
    }
  }
  const a = toNumber(l);
  if (isError(a)) return a;
  const b = toNumber(r);
  if (isError(b)) return b;
  switch (op) {
    case '+':
      return finite(a + b);
    case '-':
      return finite(a - b);
    case '*':
      return finite(a * b);
    case '/':
      return b === 0 ? fail('#DIV/0!') : finite(a / b);
    default:
      return power(a, b);
  }
}

function evalNode(node: Node, env: FnEnv): Arg {
  switch (node.kind) {
    case 'num':
    case 'str':
    case 'bool':
      return node.value;
    case 'err':
      return fail(node.code);
    case 'empty':
      return null;
    // Une référence seule se comporte comme une plage 1×1 (les agrégats ignorent alors le texte).
    case 'ref':
      return [[readCell(node.ref, env.ctx, node.sheet)]];
    case 'range':
      return readRange(node.from, node.to, env.ctx, node.sheet, node.whole);
    case 'name':
      return fail('#NAME?', `Nom inconnu : ${node.name}`);
    case 'unary': {
      const v = toNumber(scalar(evalNode(node.arg, env)));
      if (isError(v)) return v;
      return node.op === '-' ? 0 - v : v;
    }
    case 'percent': {
      const v = toNumber(scalar(evalNode(node.arg, env)));
      return isError(v) ? v : cleanFloat(v / 100);
    }
    case 'binary':
      return binary(node.op, scalar(evalNode(node.left, env)), scalar(evalNode(node.right, env)));
    case 'call': {
      const def = lookupFunction(node.name);
      if (!def) return fail('#NAME?', `Fonction inconnue : ${node.name}`);
      const n = node.args.length;
      if (n < def.min || n > def.max) {
        return fail('#ERROR!', `Nombre d'arguments incorrect pour ${node.name.toUpperCase()}`);
      }
      if (def.lazy) return def.lazy(node.args, env);
      return (
        def.fn?.(
          node.args.map((a) => env.evaluate(a)),
          env,
        ) ?? null
      );
    }
  }
}

/** Évalue un arbre déjà analysé (peut lever en cas de récursion excessive). */
export function evaluateAst(node: Node, ctx: EvalContext): FormulaValue {
  const env: FnEnv = { ctx, evaluate: (n) => evalNode(n, env) };
  return scalar(env.evaluate(node));
}

/** Convertit une exception imprévue en erreur de formule. */
export function toFormulaError(e: unknown): FormulaError {
  if (e instanceof FormulaError) return e;
  if (e instanceof FormulaSyntaxError) return fail('#ERROR!', e.message);
  if (e instanceof RangeError) return fail('#ERROR!', 'Formule trop complexe');
  return fail('#ERROR!', e instanceof Error ? e.message : undefined);
}

/** Évalue une expression (avec ou sans « = » initial). Ne lève jamais : renvoie une FormulaError. */
export function evaluateExpression(expr: string, ctx: EvalContext = {}): FormulaValue {
  try {
    const body = stripEquals(expr);
    if (body.trim() === '') return null;
    return evaluateAst(parse(body), ctx);
  } catch (e) {
    return toFormulaError(e);
  }
}

/** Références utilisées par une formule (pour le surlignage), même incomplète. */
export function referencedCells(expr: string): string[] {
  const tokens = tokenize(stripEquals(expr), true);
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'ref') continue;
    const start = normalizeRef(tokens[i].value);
    if (!start) continue;
    const end =
      tokens[i + 1]?.type === ':' && tokens[i + 2]?.type === 'ref'
        ? normalizeRef(tokens[i + 2].value)
        : null;
    if (!end) {
      seen.add(start);
      continue;
    }
    i += 2;
    const b = rangeBounds(start, end);
    if (b && (b.col1 - b.col0 + 1) * (b.row1 - b.row0 + 1) <= MAX_HIGHLIGHT_CELLS) {
      for (const row of expandRange(`${start}:${end}`)) for (const ref of row) seen.add(ref);
    } else {
      seen.add(start).add(end);
    }
  }
  return [...seen];
}
