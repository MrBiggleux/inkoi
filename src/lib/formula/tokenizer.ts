/**
 * Découpage lexical d'une formule (sans le « = » initial).
 */

export type TokenType =
  'number' | 'string' | 'ref' | 'name' | 'func' | 'error' | 'op' | '(' | ')' | 'sep' | ':';

export interface Token {
  type: TokenType;
  value: string;
  /** Position du jeton dans la source (pour les messages). */
  pos: number;
}

/** Erreur de syntaxe : convertie en #ERROR! par l'évaluateur. */
export class FormulaSyntaxError extends Error {}

const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
// Noms de fonctions (NB.SI, ARRONDI.SUP…), booléens et références ($A$1).
const IDENT = /[A-Za-z_$À-ɏ][\w.$À-ɏ]*/y;
const ERROR = /#(?:DIV\/0!|REF!|NAME\?|VALUE!|CYCLE!|ERROR!|N\/A|NUM!)/iy;
const REF = /^\$?[A-Za-z]{1,3}\$?\d+$/;
const TWO_CHAR_OPS = new Set(['<=', '>=', '<>']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '^', '&', '%', '=', '<', '>']);

function match(re: RegExp, src: string, at: number): string | null {
  re.lastIndex = at;
  return re.exec(src)?.[0] ?? null;
}

/**
 * Découpe `src` en jetons. En mode tolérant (surlignage pendant la saisie),
 * s'arrête au premier caractère invalide au lieu de lever une erreur.
 */
export function tokenize(src: string, tolerant = false): Token[] {
  const tokens: Token[] = [];
  const stop = (message: string): Token[] => {
    if (tolerant) return tokens;
    throw new FormulaSyntaxError(message);
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if (ch === '"') {
      // Chaîne : "" représente un guillemet.
      let value = '';
      let j = i + 1;
      for (;;) {
        if (j >= src.length) return stop('Texte non terminé : guillemet fermant manquant');
        if (src[j] === '"') {
          if (src[j + 1] !== '"') break;
          value += '"';
          j += 2;
        } else {
          value += src[j++];
        }
      }
      tokens.push({ type: 'string', value, pos: start });
      i = j + 1;
      continue;
    }
    const num = match(NUMBER, src, i);
    if (num) {
      tokens.push({ type: 'number', value: num, pos: start });
      i += num.length;
      continue;
    }
    const ident = match(IDENT, src, i);
    if (ident) {
      i += ident.length;
      let k = i;
      while (k < src.length && /\s/.test(src[k])) k++;
      const type = src[k] === '(' ? 'func' : REF.test(ident) ? 'ref' : 'name';
      tokens.push({ type, value: ident, pos: start });
      continue;
    }
    const err = match(ERROR, src, i);
    if (err) {
      tokens.push({ type: 'error', value: err.toUpperCase(), pos: start });
      i += err.length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      tokens.push({ type: 'op', value: two, pos: start });
      i += 2;
      continue;
    }
    if (ONE_CHAR_OPS.has(ch)) tokens.push({ type: 'op', value: ch, pos: start });
    else if (ch === '(' || ch === ')' || ch === ':')
      tokens.push({ type: ch, value: ch, pos: start });
    else if (ch === ',' || ch === ';') tokens.push({ type: 'sep', value: ch, pos: start });
    else return stop(`Caractère inattendu « ${ch} »`);
    i++;
  }
  return tokens;
}
