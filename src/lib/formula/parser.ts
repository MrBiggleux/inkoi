/**
 * Analyse syntaxique : jetons → arbre. Priorités Excel, de la plus faible à la plus forte :
 * comparaisons, &, + -, * /, ^, % (suffixe), signe (- unaire : -2^2 = 4 comme Excel).
 */
import { normalizeRef } from './refs';
import { FormulaSyntaxError, type Token, tokenize } from './tokenizer';
import type { ErrorCode } from './values';

export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

export type Node =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'err'; code: ErrorCode }
  /** Argument omis : « ARRONDI(A1;) ». */
  | { kind: 'empty' }
  | { kind: 'ref'; ref: string }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'name'; name: string }
  | { kind: 'unary'; op: '-' | '+'; arg: Node }
  | { kind: 'percent'; arg: Node }
  | { kind: 'binary'; op: BinaryOp; left: Node; right: Node }
  | { kind: 'call'; name: string; args: Node[] };

const LEVELS: string[][] = [
  ['=', '<>', '<', '>', '<=', '>='],
  ['&'],
  ['+', '-'],
  ['*', '/'],
  ['^'],
];
const TRUE_NAMES = new Set(['TRUE', 'VRAI']);
const FALSE_NAMES = new Set(['FALSE', 'FAUX']);

class Parser {
  private i = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): Node {
    const node = this.binary(0);
    const extra = this.peek();
    if (extra) throw new FormulaSyntaxError(`Élément inattendu « ${extra.value} »`);
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.i];
  }

  private next(): Token {
    const t = this.tokens[this.i++];
    if (!t) throw new FormulaSyntaxError('Formule incomplète');
    return t;
  }

  /** Opérateurs binaires, associatifs à gauche, niveau par niveau. */
  private binary(level: number): Node {
    if (level >= LEVELS.length) return this.postfix();
    let left = this.binary(level + 1);
    for (;;) {
      const t = this.peek();
      if (t?.type !== 'op' || !LEVELS[level].includes(t.value)) return left;
      this.i++;
      left = { kind: 'binary', op: t.value as BinaryOp, left, right: this.binary(level + 1) };
    }
  }

  private postfix(): Node {
    let node = this.unary();
    while (this.peek()?.type === 'op' && this.peek()?.value === '%') {
      this.i++;
      node = { kind: 'percent', arg: node };
    }
    return node;
  }

  private unary(): Node {
    const t = this.peek();
    if (t?.type === 'op' && (t.value === '-' || t.value === '+')) {
      this.i++;
      return { kind: 'unary', op: t.value, arg: this.unary() };
    }
    return this.primary();
  }

  private primary(): Node {
    const t = this.next();
    switch (t.type) {
      case 'number':
        return { kind: 'num', value: Number(t.value) };
      case 'string':
        return { kind: 'str', value: t.value };
      case 'error':
        return { kind: 'err', code: t.value as ErrorCode };
      case 'ref':
        return this.refOrRange(t);
      case 'name': {
        const upper = t.value.toUpperCase();
        if (TRUE_NAMES.has(upper)) return { kind: 'bool', value: true };
        if (FALSE_NAMES.has(upper)) return { kind: 'bool', value: false };
        return { kind: 'name', name: t.value };
      }
      case 'func':
        return this.call(t.value);
      case '(': {
        const node = this.binary(0);
        if (this.next().type !== ')') throw new FormulaSyntaxError('Parenthèse fermante attendue');
        return node;
      }
      default:
        throw new FormulaSyntaxError(`Élément inattendu « ${t.value} »`);
    }
  }

  private refOrRange(t: Token): Node {
    if (this.peek()?.type !== ':') {
      const ref = normalizeRef(t.value);
      return ref ? { kind: 'ref', ref } : { kind: 'err', code: '#REF!' };
    }
    this.i++;
    const end = this.next();
    if (end.type !== 'ref') throw new FormulaSyntaxError('Plage invalide');
    const from = normalizeRef(t.value);
    const to = normalizeRef(end.value);
    return from && to ? { kind: 'range', from, to } : { kind: 'err', code: '#REF!' };
  }

  private call(name: string): Node {
    this.next(); // « ( »
    const args: Node[] = [];
    if (this.peek()?.type === ')') {
      this.i++;
      return { kind: 'call', name, args };
    }
    for (;;) {
      const p = this.peek();
      args.push(p?.type === 'sep' || p?.type === ')' ? { kind: 'empty' } : this.binary(0));
      const t = this.next();
      if (t.type === ')') return { kind: 'call', name, args };
      if (t.type !== 'sep') throw new FormulaSyntaxError('« ; » ou « ) » attendu');
    }
  }
}

/** Analyse une formule (sans « = »). Lève FormulaSyntaxError si elle est mal formée. */
export function parse(src: string): Node {
  return new Parser(tokenize(src)).parse();
}
