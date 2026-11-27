/**
 * Mise en forme conditionnelle d'une feuille (#20), comme Excel : chaque règle vise une plage et
 * colore les cellules qui remplissent sa condition. Les règles sont lues dans l'ordre : pour
 * chaque propriété (fond, texte, gras), la première règle vraie l'emporte. Module pur, testé dans
 * `conditional.test.ts` ; la vue n'a plus qu'à poser le style calculé.
 */
import { contrastRatio } from '@/features/theme/contrast';
import { SHEET_ON_FILL } from '@/features/theme/contentColors';
import {
  evaluateExpression,
  isError,
  lettersToCol,
  offsetFormula,
  parseDate,
  parseLiteral,
  parseRef,
  toRef,
  type EvalContext,
  type FormulaValue,
} from '@/lib/formula';
import type { ConditionalRule, RuleKind } from './model';

/** Apparence calculée d'une cellule. */
export interface CellLook {
  fill?: string;
  color?: string;
  bold?: boolean;
  /** Barre de données : sa couleur et sa longueur (0 à 1). */
  bar?: { color: string; ratio: number };
}

export interface Area {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Règles qui comparent la cellule à une valeur (champ `value`). */
export const VALUE_KINDS: RuleKind[] = [
  'greater',
  'greaterOrEqual',
  'less',
  'lessOrEqual',
  'between',
  'equal',
  'notEqual',
  'contains',
  'formula',
];

/**
 * Cellules d'une plage écrite (`B2:C9`, `B:B`, `2:5`, `C4`), bornées à la feuille ; `null` si
 * le texte n'est pas une plage.
 */
export function ruleArea(range: string, rows: number, cols: number): Area | null {
  const text = range.replace(/\$/g, '').trim().toUpperCase();
  const [a, b = a] = text.split(':');
  if (!a || text.split(':').length > 2) return null;
  let area: Area | null = null;
  if (/^[A-Z]{1,3}$/.test(a) && /^[A-Z]{1,3}$/.test(b))
    area = { left: lettersToCol(a), right: lettersToCol(b), top: 0, bottom: rows - 1 };
  else if (/^\d+$/.test(a) && /^\d+$/.test(b))
    area = { left: 0, right: cols - 1, top: Number(a) - 1, bottom: Number(b) - 1 };
  else {
    const p = parseRef(a);
    const q = parseRef(b);
    if (p && q) area = { left: p.col, right: q.col, top: p.row, bottom: q.row };
  }
  if (!area) return null;
  const left = Math.max(0, Math.min(area.left, area.right));
  const right = Math.min(cols - 1, Math.max(area.left, area.right));
  const top = Math.max(0, Math.min(area.top, area.bottom));
  const bottom = Math.min(rows - 1, Math.max(area.top, area.bottom));
  return left > right || top > bottom ? null : { left, top, right, bottom };
}

/** Encre lisible sur un fond (texte de la cellule sans couleur choisie). */
export function inkOn(fill: string): string {
  const dark = contrastRatio(SHEET_ON_FILL.dark, fill) ?? 21;
  const light = contrastRatio(SHEET_ON_FILL.light, fill) ?? 1;
  return dark >= light ? SHEET_ON_FILL.dark : SHEET_ON_FILL.light;
}

/** Couleur entre `low` et `high` (`#rrggbb`), à la position `t` (0 à 1). */
export function mixColor(low: string, high: string, t: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const parts = [0, 1, 2].map((i) =>
    Math.round(channel(low, i) + (channel(high, i) - channel(low, i)) * t),
  );
  return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** Nombre d'une valeur (texte numérique ou date écrite compris), `null` sinon. */
function numeric(v: FormulaValue): number | null {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || v.trim() === '') return null;
  const literal = parseLiteral(v);
  return typeof literal === 'number' ? literal : parseDate(v);
}

const isBlank = (v: FormulaValue) => v === null || v === undefined || v === '';
const text = (v: FormulaValue) => (v === null || isError(v) ? '' : String(v)).toLocaleLowerCase();

/** Valeur d'un champ de règle : une formule (`=$B$1`) est calculée, le reste lu tel quel. */
function operand(input: string | undefined, ctx: EvalContext): FormulaValue {
  const s = input?.trim() ?? '';
  return s.startsWith('=') ? evaluateExpression(s, ctx) : parseLiteral(s);
}

/** Égalité à la manière d'Excel : nombres comparés en nombres, textes sans la casse. */
function same(a: FormulaValue, b: FormulaValue): boolean {
  const x = numeric(a);
  const y = numeric(b);
  if (x !== null && y !== null) return x === y;
  if (typeof a === 'boolean' || typeof b === 'boolean') return a === b;
  return text(a) === text(b);
}

/** Résultat d'une formule de règle : vrai, ou un nombre non nul (comme Excel). */
const truthy = (v: FormulaValue) => v === true || (typeof v === 'number' && v !== 0);

/** La condition d'une règle (hors échelle et barres) est-elle vraie pour cette valeur ? */
function matches(
  rule: ConditionalRule,
  value: FormulaValue,
  at: { dc: number; dr: number },
  ctx: EvalContext,
): boolean {
  if (rule.kind === 'empty') return isBlank(value);
  if (rule.kind === 'notEmpty') return !isBlank(value);
  if (rule.kind === 'formula') {
    const formula = rule.value?.trim() ?? '';
    if (!formula) return false;
    const source = formula.startsWith('=') ? formula : `=${formula}`;
    return truthy(evaluateExpression(offsetFormula(source, at.dc, at.dr), ctx));
  }
  if (isError(value)) return false;
  const target = operand(rule.value, ctx);
  if (isError(target)) return false;
  if (rule.kind === 'contains') {
    const needle = text(target);
    return needle !== '' && text(value).includes(needle);
  }
  if (rule.kind === 'equal') return !isBlank(value) && same(value, target);
  if (rule.kind === 'notEqual') return !same(value, target);
  const n = numeric(value);
  const m = numeric(target);
  if (n === null || m === null) return false;
  switch (rule.kind) {
    case 'greater':
      return n > m;
    case 'greaterOrEqual':
      return n >= m;
    case 'less':
      return n < m;
    case 'lessOrEqual':
      return n <= m;
    case 'between': {
      const upper = operand(rule.value2, ctx);
      const k = isError(upper) ? null : numeric(upper);
      return k !== null && n >= Math.min(m, k) && n <= Math.max(m, k);
    }
    default:
      return false;
  }
}

interface SheetLike {
  rows: number;
  cols: number;
  rules?: ConditionalRule[];
}

/**
 * Apparence de chaque cellule touchée par une règle. `values` : valeurs calculées de la feuille ;
 * `ctx` : contexte des formules (cellules du classeur), pour les champs `=…` et les règles
 * « formule ».
 */
export function conditionalLooks(
  sheet: SheetLike,
  values: Record<string, FormulaValue>,
  ctx: EvalContext,
): Map<string, CellLook> {
  const looks = new Map<string, CellLook>();
  const look = (ref: string) => {
    let l = looks.get(ref);
    if (!l) looks.set(ref, (l = {}));
    return l;
  };
  for (const rule of sheet.rules ?? []) {
    const area = ruleArea(rule.range, sheet.rows, sheet.cols);
    if (!area) continue;

    if (rule.kind === 'scale' || rule.kind === 'bars') {
      // Bornes de la plage : plus petit et plus grand nombre.
      const numbers: [string, number][] = [];
      for (let r = area.top; r <= area.bottom; r++)
        for (let c = area.left; c <= area.right; c++) {
          const ref = toRef(c, r);
          const n = numeric(values[ref] ?? null);
          if (n !== null) numbers.push([ref, n]);
        }
      if (numbers.length === 0) continue;
      const min = Math.min(...numbers.map(([, n]) => n));
      const max = Math.max(...numbers.map(([, n]) => n));
      for (const [ref, n] of numbers) {
        const t = max === min ? 1 : (n - min) / (max - min);
        const l = look(ref);
        if (rule.kind === 'scale' && rule.low && rule.high && l.fill === undefined)
          l.fill = mixColor(rule.low, rule.high, t);
        if (rule.kind === 'bars' && rule.bar && l.bar === undefined) {
          // Barres partant de zéro quand tout est positif, comme Excel.
          const floor = Math.min(0, min);
          const ratio = max === floor ? 1 : (n - floor) / (max - floor);
          l.bar = { color: rule.bar, ratio: Math.max(0, Math.min(1, ratio)) };
        }
      }
      continue;
    }

    for (let r = area.top; r <= area.bottom; r++)
      for (let c = area.left; c <= area.right; c++) {
        const ref = toRef(c, r);
        if (!matches(rule, values[ref] ?? null, { dc: c - area.left, dr: r - area.top }, ctx))
          continue;
        const l = look(ref);
        if (rule.fill && l.fill === undefined) l.fill = rule.fill;
        if (rule.color && l.color === undefined) l.color = rule.color;
        if (rule.bold && l.bold === undefined) l.bold = true;
      }
  }
  return looks;
}
