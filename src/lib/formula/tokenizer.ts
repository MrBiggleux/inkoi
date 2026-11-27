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
  /** Fin du jeton dans la source (exclue) : réécriture des références. */
  end: number;
  /** Feuille d'une référence qualifiée (`Feuille2!A1`, `'Ventes 2026'!B3`). */
  sheet?: string;
}

/** Erreur de syntaxe : convertie en #ERROR! par l'évaluateur. */
export class FormulaSyntaxError extends Error {}

const NUMBER = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
// Noms de fonctions (NB.SI, ARRONDI.SUP…), booléens et références ($A$1).
const IDENT = /[A-Za-z_$À-ɏ][\w.$À-ɏ]*/y;
const ERROR = /#(?:DIV\/0!|REF!|NAME\?|VALUE!|CYCLE!|ERROR!|N\/A|NUM!)/iy;
const REF = /^\$?[A-Za-z]{1,3}\$?\d+$/;
/** Colonne seule (`A`, `$C`) ou ligne seule (`12`, `$4`) d'une plage entière (`A:C`, `2:5`). */
export const COLUMN = /^\$?[A-Za-z]{1,3}$/;
export const ROW = /^\$?\d+$/;
const AFTER_SHEET = /\$?[A-Za-z]{1,3}\$?\d+|\$?[A-Za-z]{1,3}|\$?\d+/y;
const TWO_CHAR_OPS = new Set(['<=', '>=', '<>']);
const ONE_CHAR_OPS = new Set(['+', '-', '*', '/', '^', '&', '%', '=', '<', '>']);

function match(re: RegExp, src: string, at: number): string | null {
  re.lastIndex = at;
  return re.exec(src)?.[0] ?? null;
}

/** Type du jeton qui suit un nom de feuille : cellule, colonne ou ligne d'une plage entière. */
const refType = (text: string): TokenType =>
  REF.test(text) ? 'ref' : COLUMN.test(text) ? 'name' : 'number';

/**
 * Découpe `src` en jetons. En mode tolérant (surlignage pendant la saisie),
 * s'arrête au premier caractère invalide au lieu de lever une erreur.
 */
export function tokenize(src: string, tolerant = false): Token[] {
  const tokens: Token[] = [];
  const push = (token: Omit<Token, 'end'>, end: number) => tokens.push({ ...token, end });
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
      push({ type: 'string', value, pos: start }, j + 1);
      i = j + 1;
      continue;
    }
    const num = match(NUMBER, src, i);
    if (num) {
      i += num.length;
      push({ type: 'number', value: num, pos: start }, i);
      continue;
    }
    if (ch === "'") {
      // Feuille entre apostrophes : 'Ventes 2026'!A1 ('' représente une apostrophe).
      let sheet = '';
      let j = i + 1;
      for (;;) {
        if (j >= src.length) return stop('Nom de feuille non terminé : apostrophe manquante');
        if (src[j] === "'") {
          if (src[j + 1] !== "'") break;
          sheet += "'";
          j += 2;
        } else {
          sheet += src[j++];
        }
      }
      const ref = src[j + 1] === '!' ? match(AFTER_SHEET, src, j + 2) : null;
      if (!ref) return stop('Référence attendue après le nom de la feuille');
      i = j + 2 + ref.length;
      push({ type: refType(ref), value: ref, sheet, pos: start }, i);
      continue;
    }
    const ident = match(IDENT, src, i);
    if (ident) {
      i += ident.length;
      if (src[i] === '!') {
        // Feuille sans espace : Feuille2!A1.
        const ref = match(AFTER_SHEET, src, i + 1);
        if (!ref) return stop('Référence attendue après le nom de la feuille');
        i += 1 + ref.length;
        push({ type: refType(ref), value: ref, sheet: ident, pos: start }, i);
        continue;
      }
      let k = i;
      while (k < src.length && /\s/.test(src[k])) k++;
      const type = src[k] === '(' ? 'func' : REF.test(ident) ? 'ref' : 'name';
      push({ type, value: ident, pos: start }, i);
      continue;
    }
    const err = match(ERROR, src, i);
    if (err) {
      i += err.length;
      push({ type: 'error', value: err.toUpperCase(), pos: start }, i);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR_OPS.has(two)) {
      i += 2;
      push({ type: 'op', value: two, pos: start }, i);
      continue;
    }
    if (ONE_CHAR_OPS.has(ch)) push({ type: 'op', value: ch, pos: start }, i + 1);
    else if (ch === '(' || ch === ')' || ch === ':')
      push({ type: ch, value: ch, pos: start }, i + 1);
    else if (ch === ',' || ch === ';') push({ type: 'sep', value: ch, pos: start }, i + 1);
    else return stop(`Caractère inattendu « ${ch} »`);
    i++;
  }
  return tokens;
}
