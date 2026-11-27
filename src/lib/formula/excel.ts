/**
 * Formules d'un fichier Excel (#20) : un classeur `.xlsx` les enregistre sans « = », avec les
 * noms anglais des fonctions (`SUM`), la virgule comme séparateur et le préfixe `_xlfn.` des
 * fonctions récentes. Ces deux fonctions passent d'une écriture à l'autre jeton par jeton : les
 * textes entre guillemets, les références et les noms de feuilles ne changent pas.
 */
import { lookupFunction } from './functions';
import { type Token, tokenize } from './tokenizer';

/** Remplace des jetons dans `src` (de la fin vers le début, pour garder les positions). */
function replaceTokens(src: string, tokens: Token[], text: (t: Token) => string | null): string {
  let out = src;
  for (const token of [...tokens].reverse()) {
    const next = text(token);
    if (next !== null) out = out.slice(0, token.pos) + next + out.slice(token.end);
  }
  return out;
}

/** Booléens écrits comme des noms (`VRAI`, `FAUX`) : leur nom anglais pour Excel. */
const BOOLEANS: Record<string, string> = { VRAI: 'TRUE', FAUX: 'FALSE' };

/**
 * Formule d'Inkoi (`=SOMME(A1:A3; 2)`) écrite pour Excel (`SUM(A1:A3,2)`, sans « = ») ; `null`
 * si la saisie n'est pas une formule ou ne s'analyse pas (gardée alors en texte).
 */
export function toExcelFormula(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('=')) return null;
  const src = trimmed.slice(1);
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return null;
  }
  return replaceTokens(src, tokens, (token) => {
    if (token.type === 'sep') return ',';
    if (token.type === 'func') {
      const def = lookupFunction(token.value);
      return def ? (def.names[1] ?? def.names[0]) : null;
    }
    if (token.type === 'name' && token.sheet === undefined)
      return BOOLEANS[token.value.toUpperCase()] ?? null;
    return null;
  });
}

/**
 * Formule lue dans un fichier Excel, écrite pour Inkoi : « = » ajouté, préfixes `_xlfn.` /
 * `_xlws.` retirés, noms des fonctions et séparateur dans la langue de l'interface (`english` :
 * `SUM` et `,` ; sinon `SOMME` et `;`). Une fonction inconnue garde son nom (elle vaudra
 * `#NAME?`, comme dans un tableur qui ne la connaît pas).
 */
export function fromExcelFormula(formula: string, english: boolean): string {
  const src = formula.replace(/_xl(?:fn|ws)\./gi, '');
  let tokens: Token[];
  try {
    tokens = tokenize(src);
  } catch {
    return `=${src}`;
  }
  const body = replaceTokens(src, tokens, (token) => {
    if (token.type === 'sep') return english ? ',' : ';';
    if (token.type === 'func') {
      const def = lookupFunction(token.value);
      return def ? (english ? (def.names[1] ?? def.names[0]) : def.names[0]) : null;
    }
    if (token.type === 'name' && token.sheet === undefined && !english) {
      const upper = token.value.toUpperCase();
      if (upper === 'TRUE') return 'VRAI';
      if (upper === 'FALSE') return 'FAUX';
    }
    return null;
  });
  return `=${body}`;
}
