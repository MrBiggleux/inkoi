/**
 * Analyse syntaxique : jetons → arbre. Priorités Excel, de la plus faible à la plus forte :
 * comparaisons, &, + -, * /, ^, % (suffixe), signe (- unaire : -2^2 = 4 comme Excel).
 */
import { colToLetters, lettersToCol, normalizeRef } from './refs';
import { COLUMN, FormulaSyntaxError, ROW, type Token, tokenize } from './tokenizer';
import type { ErrorCode } from './values';

export type BinaryOp = '+' | '-' | '*' | '/' | '^' | '&' | '=' | '<>' | '<' | '>' | '<=' | '>=';

export type Node =
  | { kind: 'num'; value: number }
  | { kind: 'str'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'err'; code: ErrorCode }
  /** Argument omis : « ARRONDI(A1;) ». */
  | { kind: 'empty' }
  /** `sheet` : feuille nommée dans la référence (`Feuille2!A1`) ; absente, celle de la formule. */
  | { kind: 'ref'; ref: string; sheet?: string }
  /**
   * `whole` : colonnes (`A:C`) ou lignes (`2:5`) entières ; `from` / `to` vont jusqu'au bout de
   * la feuille, et l'évaluation s'arrête à sa zone remplie.
   */
  | { kind: 'range'; from: string; to: string; sheet?: string; whole?: 'cols' | 'rows' }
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

/** Dernière ligne et dernière colonne d'une feuille, comme Excel (index à partir de 0). */
export const MAX_ROW = 1_048_575;
export const MAX_COL = 16_383;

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
        if (t.sheet !== undefined || (ROW.test(t.value) && this.peek()?.type === ':'))
          return this.wholeRange(t, 'rows');
        return { kind: 'num', value: Number(t.value) };
      case 'string':
        return { kind: 'str', value: t.value };
      case 'error':
        return { kind: 'err', code: t.value as ErrorCode };
      case 'ref':
        return this.refOrRange(t);
      case 'name': {
        if (this.peek()?.type === ':' && COLUMN.test(t.value)) return this.wholeRange(t, 'cols');
        if (t.sheet !== undefined) {
          if (ROW.test(t.value) && this.peek()?.type === ':') return this.wholeRange(t, 'rows');
          throw new FormulaSyntaxError('Plage attendue après le nom de la feuille');
        }
        if (ROW.test(t.value) && this.peek()?.type === ':') return this.wholeRange(t, 'rows');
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
    const sheet = t.sheet === undefined ? {} : { sheet: t.sheet };
    if (this.peek()?.type !== ':') {
      const ref = normalizeRef(t.value);
      return ref ? { kind: 'ref', ref, ...sheet } : { kind: 'err', code: '#REF!' };
    }
    this.i++;
    const end = this.next();
    if (end.type !== 'ref') throw new FormulaSyntaxError('Plage invalide');
    // `Feuille2!A1:Feuille2!B3` est permis ; une plage à cheval sur deux feuilles ne l'est pas.
    if (end.sheet !== undefined && !sameSheet(end.sheet, t.sheet))
      return { kind: 'err', code: '#REF!' };
    const from = normalizeRef(t.value);
    const to = normalizeRef(end.value);
    return from && to ? { kind: 'range', from, to, ...sheet } : { kind: 'err', code: '#REF!' };
  }

  /** Colonnes (`A:C`) ou lignes (`2:5`) entières, éventuellement d'une autre feuille. */
  private wholeRange(t: Token, whole: 'cols' | 'rows'): Node {
    if (this.next().type !== ':') throw new FormulaSyntaxError('Plage invalide');
    const end = this.next();
    const pattern = whole === 'cols' ? COLUMN : ROW;
    if ((end.type !== 'name' && end.type !== 'number') || !pattern.test(end.value))
      throw new FormulaSyntaxError('Plage invalide');
    if (end.sheet !== undefined && !sameSheet(end.sheet, t.sheet))
      return { kind: 'err', code: '#REF!' };
    const sheet = t.sheet === undefined ? {} : { sheet: t.sheet };
    const strip = (v: string) => v.replace('$', '');
    let from: string;
    let to: string;
    if (whole === 'cols') {
      const [a, b] = [lettersToCol(strip(t.value)), lettersToCol(strip(end.value))].sort(
        (x, y) => x - y,
      );
      if (a < 0 || b > MAX_COL) return { kind: 'err', code: '#REF!' };
      from = `${colToLetters(a)}1`;
      to = `${colToLetters(b)}${MAX_ROW + 1}`;
    } else {
      const [a, b] = [Number(strip(t.value)), Number(strip(end.value))].sort((x, y) => x - y);
      if (a < 1 || b > MAX_ROW + 1) return { kind: 'err', code: '#REF!' };
      from = `A${a}`;
      to = `${colToLetters(MAX_COL)}${b}`;
    }
    return { kind: 'range', from, to, whole, ...sheet };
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

/** Deux noms de feuille désignent-ils la même ? (sans tenir compte de la casse, comme Excel) */
export function sameSheet(a: string | undefined, b: string | undefined): boolean {
  return a !== undefined && b !== undefined && a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

/** Analyse une formule (sans « = »). Lève FormulaSyntaxError si elle est mal formée. */
export function parse(src: string): Node {
  return new Parser(tokenize(src)).parse();
}
