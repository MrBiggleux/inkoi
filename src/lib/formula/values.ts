/**
 * Valeurs du moteur de formules : erreurs, coercitions « à la Excel »
 * et lecture des saisies brutes (formats français).
 */
import { parseDate } from './dates';
import { cleanFloat, formatAuto } from './numbers';

export type ErrorCode =
  '#DIV/0!' | '#REF!' | '#NAME?' | '#VALUE!' | '#CYCLE!' | '#ERROR!' | '#N/A' | '#NUM!';

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  '#DIV/0!': 'Division par zéro',
  '#REF!': 'Référence invalide',
  '#NAME?': 'Nom inconnu',
  '#VALUE!': 'Type de valeur incorrect',
  '#CYCLE!': 'Référence circulaire',
  '#ERROR!': 'Formule invalide',
  '#N/A': 'Valeur non disponible',
  '#NUM!': 'Nombre invalide',
};

/** Erreur de formule : c'est une valeur (affichée « #DIV/0! »…), jamais levée. */
export class FormulaError {
  constructor(
    readonly code: ErrorCode,
    readonly message?: string,
  ) {}

  toString(): string {
    return this.code;
  }
}

export type FormulaValue = number | string | boolean | null | FormulaError;

export interface EvalContext {
  /**
   * Valeur d'une cellule (`A1`) — tableur ; `sheet` : feuille nommée dans la référence
   * (`Feuille2!A1`), absente pour la feuille de la formule.
   */
  getCell?: (ref: string, sheet?: string) => FormulaValue;
  /**
   * Zone remplie d'une feuille (nombre de lignes et de colonnes depuis A1) : les plages entières
   * (`A:A`, `2:5`) s'y arrêtent.
   */
  extent?: (sheet?: string) => { rows: number; cols: number };
  /** Valeur d'une propriété — bases de données : `prop("Prix")`. */
  getProp?: (name: string) => FormulaValue;
  now?: () => Date;
}

export function isError(v: unknown): v is FormulaError {
  return v instanceof FormulaError;
}

/** Fabrique une erreur, avec un message français par défaut. */
export function fail(code: ErrorCode, message?: string): FormulaError {
  return new FormulaError(code, message ?? DEFAULT_MESSAGES[code]);
}

const SPACES = /[ \u00A0\u202F]/g;
const PLAIN_NUMBER = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i;
// « 1 234 567,89 » : groupes de trois chiffres séparés par des espaces (y compris insécables).
const GROUPED_NUMBER = /^[+-]?\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?:[.,]\d+)?$/;

/** Lit un nombre saisi à la française (« 3,5 », « 1 234,5 », « 12 % ») ; null si ce n'en est pas un. */
export function parseNumber(input: string): number | null {
  let s = input.trim();
  let percent = false;
  if (s.endsWith('%')) {
    percent = true;
    s = s.slice(0, -1).trimEnd();
  }
  if (!PLAIN_NUMBER.test(s) && !GROUPED_NUMBER.test(s)) return null;
  const n = Number(s.replace(SPACES, '').replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return percent ? cleanFloat(n / 100) : n;
}

/** Convertit une saisie brute non-formule : vide → null, nombre, booléen, sinon texte. */
export function parseLiteral(input: string): FormulaValue {
  // Une apostrophe initiale force le texte (« '42 »), comme dans Excel.
  if (input.startsWith("'")) return input.slice(1);
  const s = input.trim();
  if (s === '') return null;
  const upper = s.toUpperCase();
  if (upper === 'VRAI' || upper === 'TRUE') return true;
  if (upper === 'FAUX' || upper === 'FALSE') return false;
  return parseNumber(s) ?? input;
}

/**
 * Coercition numérique : booléen → 0/1, vide → 0, texte numérique → nombre, date écrite
 * (`2026-11-27`, `27/11/2026`) → son numéro de série (`dates.ts`), sinon #VALUE!.
 */
export function toNumber(v: FormulaValue): number | FormulaError {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null) return 0;
  if (isError(v)) return v;
  const n = v.trim() === '' ? null : (parseNumber(v) ?? parseDate(v));
  return n ?? fail('#VALUE!', `« ${v} » n'est pas un nombre`);
}

/** Coercition texte : nombres à la française, booléens VRAI/FAUX. */
export function toText(v: FormulaValue): string | FormulaError {
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return formatAuto(v);
  if (typeof v === 'boolean') return v ? 'VRAI' : 'FAUX';
  if (v === null) return '';
  return v;
}

/** Coercition booléenne : nombre ≠ 0, texte VRAI/FAUX/TRUE/FALSE, vide → faux. */
export function toBool(v: FormulaValue): boolean | FormulaError {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (v === null) return false;
  if (isError(v)) return v;
  const upper = v.trim().toUpperCase();
  if (upper === 'VRAI' || upper === 'TRUE') return true;
  if (upper === 'FAUX' || upper === 'FALSE') return false;
  return fail('#VALUE!', `« ${v} » n'est pas une valeur logique`);
}

/** Vide comparé à une valeur : se comporte comme 0, "" ou FAUX selon l'autre opérande. */
function emptyLike(v: number | string | boolean): number | string | boolean {
  return typeof v === 'number' ? 0 : typeof v === 'string' ? '' : false;
}

/** Ordre Excel entre types : nombres < textes < booléens. */
function typeRank(v: number | string | boolean): number {
  return typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
}

/** Compare deux valeurs (-1, 0, 1). Textes insensibles à la casse ; erreurs propagées. */
export function compareValues(a: FormulaValue, b: FormulaValue): number | FormulaError {
  if (isError(a)) return a;
  if (isError(b)) return b;
  if (a === null && b === null) return 0;
  const x = a ?? emptyLike(b as number | string | boolean);
  const y = b ?? emptyLike(x);
  if (typeRank(x) !== typeRank(y)) return Math.sign(typeRank(x) - typeRank(y));
  if (typeof x === 'number') {
    const [p, q] = [cleanFloat(x), cleanFloat(y as number)];
    return p < q ? -1 : p > q ? 1 : 0;
  }
  if (typeof x === 'string')
    return Math.sign(x.localeCompare(y as string, 'fr', { sensitivity: 'accent' }));
  return Number(x) - Number(y);
}
