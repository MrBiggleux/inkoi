/**
 * Bibliothèque de fonctions. Chaque fonction a ses noms anglais et français
 * (insensibles à la casse et aux accents) et une aide pour l'autocomplétion.
 */
import { partsOf, parseDate, serialOf, weekdayOf } from './dates';
import { cleanFloat, type RoundMode, roundTo } from './numbers';
import type { Node } from './parser';
import {
  compareValues,
  type EvalContext,
  fail,
  type FormulaError,
  type FormulaValue,
  isError,
  parseNumber,
  toBool,
  toNumber,
  toText,
} from './values';

/** Argument évalué : valeur simple ou plage (lignes de valeurs). */
export type Arg = FormulaValue | FormulaValue[][];

export interface FnEnv {
  ctx: EvalContext;
  evaluate: (node: Node) => Arg;
}

interface FnDef {
  names: string[];
  params: string;
  description: string;
  min: number;
  max: number;
  /** Fonction ordinaire : arguments déjà évalués. */
  fn?: (args: Arg[], env: FnEnv) => FormulaValue;
  /** Fonction paresseuse (SI, SIERREUR) : n'évalue que la branche utile. */
  lazy?: (args: Node[], env: FnEnv) => Arg;
}

// --- Aides de conversion -----------------------------------------------------

/** Valeur simple d'un argument ; une plage de plus d'une cellule donne #VALUE!. */
export function scalar(a: Arg): FormulaValue {
  if (!Array.isArray(a)) return a;
  if (a.length === 1 && a[0].length === 1) return a[0][0];
  return fail('#VALUE!', 'Plage utilisée là où une valeur est attendue');
}

const num = (a: Arg): number | FormulaError => toNumber(scalar(a));
const str = (a: Arg): string | FormulaError => toText(scalar(a));
const matrix = (a: Arg): FormulaValue[][] => (Array.isArray(a) ? a : [[a]]);

/** Parcourt les valeurs des arguments ; le booléen indique si elles viennent d'une plage. */
function* each(args: Arg[]): Generator<[FormulaValue, boolean]> {
  for (const a of args) {
    if (!Array.isArray(a)) yield [a, false];
    else for (const row of a) for (const v of row) yield [v, true];
  }
}

/** Nombres des arguments : dans les plages, textes et vides sont ignorés ; les erreurs remontent. */
function collectNumbers(args: Arg[]): number[] | FormulaError {
  const out: number[] = [];
  for (const [v, fromRange] of each(args)) {
    if (isError(v)) return v;
    if (fromRange) {
      if (typeof v === 'number') out.push(v);
    } else {
      const n = toNumber(v);
      if (isError(n)) return n;
      out.push(n);
    }
  }
  return out;
}

function numeric(f: (ns: number[]) => FormulaValue): (args: Arg[]) => FormulaValue {
  return (args) => {
    const ns = collectNumbers(args);
    return isError(ns) ? ns : f(ns);
  };
}

function unary(f: (n: number) => FormulaValue): (args: Arg[]) => FormulaValue {
  return (args) => {
    const n = num(args[0]);
    return isError(n) ? n : f(n);
  };
}

function textFn(f: (s: string) => FormulaValue): (args: Arg[]) => FormulaValue {
  return (args) => {
    const s = str(args[0]);
    return isError(s) ? s : f(s);
  };
}

/** Argument numérique facultatif. */
function optNum(args: Arg[], i: number, fallback: number): number | FormulaError {
  return i < args.length ? num(args[i]) : fallback;
}

const finite = (n: number): FormulaValue => (Number.isFinite(n) ? cleanFloat(n) : fail('#NUM!'));

/** Puissance avec les erreurs d'Excel (0^-1 → #DIV/0!, 0^0 et (-8)^0,5 → #NUM!). */
export function power(a: number, b: number): FormulaValue {
  if (a === 0 && b < 0) return fail('#DIV/0!');
  if (a === 0 && b === 0) return fail('#NUM!', "0^0 n'est pas défini");
  return finite(a ** b);
}

function round(mode: RoundMode): (args: Arg[]) => FormulaValue {
  return (args) => {
    const n = num(args[0]);
    if (isError(n)) return n;
    const d = optNum(args, 1, 0);
    return isError(d) ? d : roundTo(n, Math.trunc(d), mode);
  };
}

function side(fromEnd: boolean): (args: Arg[]) => FormulaValue {
  return (args) => {
    const s = str(args[0]);
    if (isError(s)) return s;
    const n = optNum(args, 1, 1);
    if (isError(n)) return n;
    if (n < 0) return fail('#VALUE!', 'Nombre de caractères négatif');
    const chars = Array.from(s);
    const k = Math.min(Math.floor(n), chars.length);
    return (fromEnd ? chars.slice(chars.length - k) : chars.slice(0, k)).join('');
  };
}

function logical(combine: (bs: boolean[]) => boolean): (args: Arg[]) => FormulaValue {
  return (args) => {
    const bs: boolean[] = [];
    for (const [v, fromRange] of each(args)) {
      if (isError(v)) return v;
      if (fromRange && typeof v !== 'boolean' && typeof v !== 'number') continue;
      const b = toBool(v);
      if (isError(b)) return b;
      bs.push(b);
    }
    return bs.length ? combine(bs) : fail('#VALUE!', 'Aucune valeur logique');
  };
}

const pad = (n: number): string => String(n).padStart(2, '0');
const isoDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const now = (env: FnEnv): Date => env.ctx.now?.() ?? new Date();

/** Numéro de série d'une date : nombre (déjà un numéro), ou date écrite (`dates.ts`). */
function dayNumber(v: FormulaValue): number | FormulaError {
  if (typeof v === 'number') return Math.floor(v);
  if (isError(v)) return v;
  const serial = typeof v === 'string' ? parseDate(v) : null;
  return serial === null
    ? fail('#VALUE!', `« ${String(v ?? '')} » n'est pas une date`)
    : Math.floor(serial);
}

/** Entier d'un argument (année, mois, nombre de mois…). */
function integer(a: Arg): number | FormulaError {
  const n = toNumber(scalar(a));
  return isError(n) ? n : Math.trunc(n);
}

// --- Critères de NB.SI / SOMME.SI ----------------------------------------------

/** Transforme un motif à jokers (* et ?) en expression régulière insensible à la casse. */
function wildcard(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\*?]/g, (c) =>
    c === '*' ? '.*' : c === '?' ? '.' : `\\${c}`,
  );
  return new RegExp(`^${escaped}$`, 'is');
}

/** Critère Excel : 5, ">5", "<>x", "=", "Pomme*"… */
function criterion(c: FormulaValue): (v: FormulaValue) => boolean {
  if (isError(c)) return () => false;
  if (c === null) return (v) => v === null || v === '';
  if (typeof c !== 'string') return criterion(`=${toText(c) as string}`);
  const m = /^(<=|>=|<>|<|>|=)?([\s\S]*)$/.exec(c) as RegExpExecArray;
  const op = m[1] ?? '=';
  const rest = m[2];
  if (rest === '') {
    if (op === '=') return (v) => v === null || v === '';
    if (op === '<>') return (v) => v !== null && v !== '';
    return () => false;
  }
  const upper = rest.trim().toUpperCase();
  const n = parseNumber(rest);
  const operand: number | string | boolean =
    n ??
    (upper === 'VRAI' || upper === 'TRUE'
      ? true
      : upper === 'FAUX' || upper === 'FALSE'
        ? false
        : rest);
  const test = (cmp: number): boolean => {
    if (op === '=') return cmp === 0;
    if (op === '<>') return cmp !== 0;
    if (op === '<') return cmp < 0;
    if (op === '>') return cmp > 0;
    return op === '<=' ? cmp <= 0 : cmp >= 0;
  };

  if (typeof operand === 'number') {
    return (v) => {
      const x = typeof v === 'number' ? v : typeof v === 'string' ? parseNumber(v) : null;
      if (x === null) return op === '<>';
      return test(compareValues(x, operand) as number);
    };
  }
  if (typeof operand === 'boolean') {
    return (v) => (typeof v === 'boolean' ? test(Number(v) - Number(operand)) : op === '<>');
  }
  if (op === '=' || op === '<>') {
    const re = wildcard(rest);
    return (v) => (typeof v === 'string' && re.test(v)) === (op === '=');
  }
  return (v) => typeof v === 'string' && test(compareValues(v, operand) as number);
}

// --- Catalogue -------------------------------------------------------------

const ANY = Infinity;

const DEFS: FnDef[] = [
  // Statistiques
  {
    names: ['SOMME', 'SUM'],
    params: 'nombre1; [nombre2]; …',
    description: 'Additionne des nombres ou des plages.',
    min: 1,
    max: ANY,
    fn: numeric((ns) => cleanFloat(ns.reduce((s, n) => s + n, 0))),
  },
  {
    names: ['MOYENNE', 'AVERAGE'],
    params: 'nombre1; [nombre2]; …',
    description: 'Moyenne arithmétique des nombres.',
    min: 1,
    max: ANY,
    fn: numeric((ns) =>
      ns.length ? cleanFloat(ns.reduce((s, n) => s + n, 0) / ns.length) : fail('#DIV/0!'),
    ),
  },
  {
    names: ['MIN'],
    params: 'nombre1; [nombre2]; …',
    description: 'Plus petite valeur (0 si aucune).',
    min: 1,
    max: ANY,
    fn: numeric((ns) => (ns.length ? ns.reduce((a, b) => (b < a ? b : a)) : 0)),
  },
  {
    names: ['MAX'],
    params: 'nombre1; [nombre2]; …',
    description: 'Plus grande valeur (0 si aucune).',
    min: 1,
    max: ANY,
    fn: numeric((ns) => (ns.length ? ns.reduce((a, b) => (b > a ? b : a)) : 0)),
  },
  {
    names: ['NB', 'COUNT'],
    params: 'valeur1; [valeur2]; …',
    description: 'Compte les valeurs numériques.',
    min: 1,
    max: ANY,
    fn: (args) => {
      let count = 0;
      for (const [v, fromRange] of each(args)) {
        if (typeof v === 'number') count++;
        else if (!fromRange && v !== null && !isError(v) && !isError(toNumber(v))) count++;
      }
      return count;
    },
  },
  {
    names: ['NBVAL', 'COUNTA'],
    params: 'valeur1; [valeur2]; …',
    description: 'Compte les cellules non vides.',
    min: 1,
    max: ANY,
    fn: (args) => {
      let count = 0;
      for (const [v] of each(args)) if (v !== null) count++;
      return count;
    },
  },
  {
    names: ['PRODUIT', 'PRODUCT'],
    params: 'nombre1; [nombre2]; …',
    description: 'Multiplie les nombres entre eux.',
    min: 1,
    max: ANY,
    fn: numeric((ns) => (ns.length ? finite(ns.reduce((p, n) => p * n, 1)) : 0)),
  },
  {
    names: ['MEDIANE', 'MEDIAN'],
    params: 'nombre1; [nombre2]; …',
    description: 'Valeur médiane.',
    min: 1,
    max: ANY,
    fn: numeric((ns) => {
      if (!ns.length) return fail('#NUM!', 'Aucun nombre');
      const s = [...ns].sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : cleanFloat((s[mid - 1] + s[mid]) / 2);
    }),
  },
  {
    names: ['NB.SI', 'COUNTIF'],
    params: 'plage; critère (ex. ">5", "Pomme*")',
    description: "Compte les cellules d'une plage qui satisfont un critère.",
    min: 2,
    max: 2,
    fn: (args) => {
      const c = scalar(args[1]);
      if (isError(c)) return c;
      const test = criterion(c);
      let count = 0;
      for (const row of matrix(args[0])) for (const v of row) if (test(v)) count++;
      return count;
    },
  },
  {
    names: ['SOMME.SI', 'SUMIF'],
    params: 'plage; critère; [plage_somme]',
    description: 'Additionne les cellules dont la plage satisfait un critère.',
    min: 2,
    max: 3,
    fn: (args) => {
      const c = scalar(args[1]);
      if (isError(c)) return c;
      const test = criterion(c);
      const range = matrix(args[0]);
      const target = args.length > 2 ? matrix(args[2]) : range;
      let sum = 0;
      for (let r = 0; r < range.length; r++) {
        for (let k = 0; k < range[r].length; k++) {
          if (!test(range[r][k])) continue;
          const v = target[r]?.[k] ?? null;
          if (isError(v)) return v;
          if (typeof v === 'number') sum += v;
        }
      }
      return cleanFloat(sum);
    },
  },
  // Mathématiques
  {
    names: ['ARRONDI', 'ROUND'],
    params: 'nombre; [décimales]',
    description: 'Arrondit au plus proche.',
    min: 1,
    max: 2,
    fn: round('near'),
  },
  {
    names: ['ARRONDI.SUP', 'ROUNDUP'],
    params: 'nombre; [décimales]',
    description: "Arrondit en s'éloignant de zéro.",
    min: 1,
    max: 2,
    fn: round('up'),
  },
  {
    names: ['ARRONDI.INF', 'ROUNDDOWN'],
    params: 'nombre; [décimales]',
    description: 'Arrondit en se rapprochant de zéro.',
    min: 1,
    max: 2,
    fn: round('down'),
  },
  {
    names: ['ABS'],
    params: 'nombre',
    description: 'Valeur absolue.',
    min: 1,
    max: 1,
    fn: unary((n) => Math.abs(n)),
  },
  {
    names: ['RACINE', 'SQRT'],
    params: 'nombre',
    description: 'Racine carrée.',
    min: 1,
    max: 1,
    fn: unary((n) => (n < 0 ? fail('#NUM!', "Racine d'un nombre négatif") : Math.sqrt(n))),
  },
  {
    names: ['PUISSANCE', 'POWER'],
    params: 'nombre; exposant',
    description: 'Élève un nombre à une puissance.',
    min: 2,
    max: 2,
    fn: (args) => {
      const a = num(args[0]);
      if (isError(a)) return a;
      const b = num(args[1]);
      return isError(b) ? b : power(a, b);
    },
  },
  {
    names: ['MOD'],
    params: 'nombre; diviseur',
    description: 'Reste de la division (du signe du diviseur).',
    min: 2,
    max: 2,
    fn: (args) => {
      const a = num(args[0]);
      if (isError(a)) return a;
      const b = num(args[1]);
      if (isError(b)) return b;
      return b === 0 ? fail('#DIV/0!') : cleanFloat(a - b * Math.floor(a / b));
    },
  },
  {
    names: ['ENT', 'INT'],
    params: 'nombre',
    description: 'Partie entière (arrondi vers le bas).',
    min: 1,
    max: 1,
    fn: unary((n) => Math.floor(n) + 0),
  },
  {
    names: ['PI'],
    params: '',
    description: 'Le nombre π.',
    min: 0,
    max: 0,
    fn: () => Math.PI,
  },
  {
    names: ['ALEA', 'RAND'],
    params: '',
    description: 'Nombre aléatoire entre 0 et 1.',
    min: 0,
    max: 0,
    fn: () => Math.random(),
  },
  // Logique
  {
    names: ['SI', 'IF'],
    params: 'condition; si_vrai; [si_faux]',
    description: 'Renvoie une valeur selon une condition.',
    min: 2,
    max: 3,
    lazy: (args, env) => {
      const c = toBool(scalar(env.evaluate(args[0])));
      if (isError(c)) return c;
      if (c) return env.evaluate(args[1]);
      return args.length > 2 ? env.evaluate(args[2]) : false;
    },
  },
  {
    names: ['SIERREUR', 'IFERROR'],
    params: 'valeur; valeur_si_erreur',
    description: 'Remplace une erreur par une autre valeur.',
    min: 2,
    max: 2,
    lazy: (args, env) => {
      const v = env.evaluate(args[0]);
      return isError(scalar(v)) ? env.evaluate(args[1]) : v;
    },
  },
  {
    names: ['ET', 'AND'],
    params: 'condition1; [condition2]; …',
    description: 'VRAI si toutes les conditions sont vraies.',
    min: 1,
    max: ANY,
    fn: logical((bs) => bs.every(Boolean)),
  },
  {
    names: ['OU', 'OR'],
    params: 'condition1; [condition2]; …',
    description: 'VRAI si au moins une condition est vraie.',
    min: 1,
    max: ANY,
    fn: logical((bs) => bs.some(Boolean)),
  },
  {
    names: ['NON', 'NOT'],
    params: 'condition',
    description: 'Inverse une valeur logique.',
    min: 1,
    max: 1,
    fn: (args) => {
      const b = toBool(scalar(args[0]));
      return isError(b) ? b : !b;
    },
  },
  {
    names: ['VRAI', 'TRUE'],
    params: '',
    description: 'La valeur logique VRAI.',
    min: 0,
    max: 0,
    fn: () => true,
  },
  {
    names: ['FAUX', 'FALSE'],
    params: '',
    description: 'La valeur logique FAUX.',
    min: 0,
    max: 0,
    fn: () => false,
  },
  {
    names: ['ESTVIDE', 'ISBLANK'],
    params: 'valeur',
    description: 'VRAI si la valeur est vide.',
    min: 1,
    max: 1,
    fn: (args) => scalar(args[0]) === null,
  },
  {
    names: ['ESTNUM', 'ISNUMBER'],
    params: 'valeur',
    description: 'VRAI si la valeur est un nombre.',
    min: 1,
    max: 1,
    fn: (args) => typeof scalar(args[0]) === 'number',
  },
  {
    names: ['ESTTEXTE', 'ISTEXT'],
    params: 'valeur',
    description: 'VRAI si la valeur est du texte.',
    min: 1,
    max: 1,
    fn: (args) => typeof scalar(args[0]) === 'string',
  },
  {
    names: ['ESTERREUR', 'ISERROR'],
    params: 'valeur',
    description: 'VRAI si la valeur est une erreur.',
    min: 1,
    max: 1,
    fn: (args) => isError(scalar(args[0])),
  },
  // Texte
  {
    names: ['CONCATENER', 'CONCAT', 'CONCATENATE'],
    params: 'texte1; [texte2]; …',
    description: 'Assemble des textes.',
    min: 1,
    max: ANY,
    fn: (args) => {
      let out = '';
      for (const [v] of each(args)) {
        const s = toText(v);
        if (isError(s)) return s;
        out += s;
      }
      return out;
    },
  },
  {
    names: ['NBCAR', 'LEN'],
    params: 'texte',
    description: 'Nombre de caractères.',
    min: 1,
    max: 1,
    fn: textFn((s) => Array.from(s).length),
  },
  {
    names: ['MAJUSCULE', 'UPPER'],
    params: 'texte',
    description: 'Met en majuscules.',
    min: 1,
    max: 1,
    fn: textFn((s) => s.toLocaleUpperCase('fr')),
  },
  {
    names: ['MINUSCULE', 'LOWER'],
    params: 'texte',
    description: 'Met en minuscules.',
    min: 1,
    max: 1,
    fn: textFn((s) => s.toLocaleLowerCase('fr')),
  },
  {
    names: ['SUPPRESPACE', 'TRIM'],
    params: 'texte',
    description: 'Supprime les espaces superflus.',
    min: 1,
    max: 1,
    fn: textFn((s) => s.trim().replace(/ {2,}/g, ' ')),
  },
  {
    names: ['GAUCHE', 'LEFT'],
    params: 'texte; [nb_caractères]',
    description: "Premiers caractères d'un texte.",
    min: 1,
    max: 2,
    fn: side(false),
  },
  {
    names: ['DROITE', 'RIGHT'],
    params: 'texte; [nb_caractères]',
    description: "Derniers caractères d'un texte.",
    min: 1,
    max: 2,
    fn: side(true),
  },
  {
    names: ['STXT', 'MID'],
    params: 'texte; début; nb_caractères',
    description: "Extrait une partie d'un texte (début à 1).",
    min: 3,
    max: 3,
    fn: (args) => {
      const s = str(args[0]);
      if (isError(s)) return s;
      const start = num(args[1]);
      if (isError(start)) return start;
      const len = num(args[2]);
      if (isError(len)) return len;
      if (start < 1 || len < 0) return fail('#VALUE!', 'Position ou longueur invalide');
      const from = Math.floor(start) - 1;
      return Array.from(s)
        .slice(from, from + Math.floor(len))
        .join('');
    },
  },
  // Dates
  {
    names: ['AUJOURDHUI', 'TODAY'],
    params: '',
    description: 'Date du jour (AAAA-MM-JJ).',
    min: 0,
    max: 0,
    fn: (_args, env) => isoDate(now(env)),
  },
  {
    names: ['MAINTENANT', 'NOW'],
    params: '',
    description: 'Date et heure actuelles (AAAA-MM-JJTHH:mm).',
    min: 0,
    max: 0,
    fn: (_args, env) => {
      const d = now(env);
      return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    },
  },
  {
    names: ['JOURS', 'DAYS'],
    params: 'date_fin; date_début',
    description: 'Nombre de jours entre deux dates.',
    min: 2,
    max: 2,
    fn: (args) => {
      const end = dayNumber(scalar(args[0]));
      if (isError(end)) return end;
      const start = dayNumber(scalar(args[1]));
      return isError(start) ? start : end - start;
    },
  },
  {
    names: ['DATE'],
    params: 'année; mois; jour',
    description: 'Date (numéro de série) ; mois et jours au-delà des bornes reportés.',
    min: 3,
    max: 3,
    fn: (args) => {
      const [y, m, d] = args.map(integer);
      for (const v of [y, m, d]) if (isError(v)) return v;
      return serialOf(y as number, m as number, d as number);
    },
  },
  {
    names: ['DATEVAL', 'DATEVALUE'],
    params: '"texte"',
    description: 'Numéro de série d’une date écrite (AAAA-MM-JJ ou JJ/MM/AAAA).',
    min: 1,
    max: 1,
    fn: (args) => dayNumber(scalar(args[0])),
  },
  {
    names: ['ANNEE', 'YEAR'],
    params: 'date',
    description: 'Année d’une date.',
    min: 1,
    max: 1,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      return isError(n) ? n : partsOf(n).year;
    },
  },
  {
    names: ['MOIS', 'MONTH'],
    params: 'date',
    description: 'Mois d’une date (1 à 12).',
    min: 1,
    max: 1,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      return isError(n) ? n : partsOf(n).month;
    },
  },
  {
    names: ['JOUR', 'DAY'],
    params: 'date',
    description: 'Jour du mois d’une date (1 à 31).',
    min: 1,
    max: 1,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      return isError(n) ? n : partsOf(n).day;
    },
  },
  {
    names: ['JOURSEM', 'WEEKDAY'],
    params: 'date; [type]',
    description: 'Jour de la semaine : 1 = dimanche (type 1), ou 1 = lundi (type 2).',
    min: 1,
    max: 2,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      if (isError(n)) return n;
      const kind = args.length > 1 && scalar(args[1]) !== null ? integer(args[1]) : 1;
      if (isError(kind)) return kind;
      const day = weekdayOf(n);
      if (kind === 1) return day + 1;
      if (kind === 2) return day === 0 ? 7 : day;
      if (kind === 3) return day === 0 ? 6 : day - 1;
      return fail('#NUM!', 'Type 1, 2 ou 3');
    },
  },
  {
    names: ['MOIS.DECALER', 'EDATE'],
    params: 'date; mois',
    description: 'Même jour, quelques mois plus tard (ou plus tôt) ; fin de mois ramenée.',
    min: 2,
    max: 2,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      if (isError(n)) return n;
      const months = integer(args[1]);
      if (isError(months)) return months;
      const { year, month, day } = partsOf(n);
      const last = partsOf(serialOf(year, month + months + 1, 0)).day;
      return serialOf(year, month + months, Math.min(day, last));
    },
  },
  {
    names: ['FIN.MOIS', 'EOMONTH'],
    params: 'date; mois',
    description: 'Dernier jour du mois, quelques mois plus tard (0 : ce mois-ci).',
    min: 2,
    max: 2,
    fn: (args) => {
      const n = dayNumber(scalar(args[0]));
      if (isError(n)) return n;
      const months = integer(args[1]);
      if (isError(months)) return months;
      const { year, month } = partsOf(n);
      return serialOf(year, month + months + 1, 0);
    },
  },
  // Bases de données
  {
    names: ['PROP'],
    params: '"nom"',
    description: "Valeur d'une propriété de la ligne (bases de données).",
    min: 1,
    max: 1,
    fn: (args, env) => {
      if (!env.ctx.getProp)
        return fail('#NAME?', "prop() n'est disponible que dans une base de données");
      const name = str(args[0]);
      return isError(name) ? name : (env.ctx.getProp(name) ?? null);
    },
  },
];

/** Normalise un nom de fonction : majuscules, sans accents (« médiane » → « MEDIANE »). */
function normalizeName(name: string): string {
  return name.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
}

const BY_NAME = new Map<string, FnDef>(DEFS.flatMap((d) => d.names.map((n) => [n, d] as const)));

export function lookupFunction(name: string): FnDef | undefined {
  return BY_NAME.get(normalizeName(name));
}

/** Liste des fonctions disponibles avec description FR, pour l'autocomplétion. */
export const FUNCTIONS_HELP: { name: string; signature: string; description: string }[] =
  DEFS.flatMap((d) =>
    d.names.map((name) => ({
      name,
      signature: `${name}(${d.params})`,
      description: d.description,
    })),
  );

/**
 * Écrit une formule avec les noms français (`SOMME`) ou anglais (`SUM`) de ses fonctions :
 * modèles et exemples suivent la langue de l'interface. Le moteur comprend les deux ; une
 * fonction sans nom anglais garde son nom. Les textes entre guillemets ne sont pas touchés.
 */
export function localizeFormula(expr: string, english: boolean): string {
  return expr.replace(/"[^"]*"|([A-ZÀ-Ü][A-ZÀ-Ü0-9._]*)(?=\s*\()/g, (match, name?: string) => {
    if (!name) return match;
    const def = lookupFunction(name);
    if (!def) return match;
    return english ? (def.names[1] ?? def.names[0]) : def.names[0];
  });
}
