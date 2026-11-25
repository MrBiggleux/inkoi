import {
  evaluateExpression,
  formatValue,
  isError,
  parseLiteral,
  type FormulaValue,
} from '@/lib/formula';
import { formatNumberProperty } from './currency';
import type { CellValue, DatabaseContent, Property, Row } from './model';
import { fileNames } from './files';
import { relationTitles, rollupValue } from './relations';
import { currentLocale } from '@/i18n';

/** Profondeur des cumuls en cours : des cumuls qui se suivent d'une base à l'autre s'arrêtent là. */
let rollupDepth = 0;
const MAX_ROLLUP_DEPTH = 4;

/** Valeur brute d'une ligne pour une propriété (les formules et les cumuls sont calculés). */
export function cellValue(
  db: DatabaseContent,
  row: Row,
  property: Property,
): CellValue | FormulaValue {
  if (property.type === 'rollup') {
    if (rollupDepth >= MAX_ROLLUP_DEPTH) return null;
    rollupDepth++;
    try {
      return rollupValue(db, row, property, cellValue);
    } finally {
      rollupDepth--;
    }
  }
  if (property.type !== 'formula') return row.cells[property.id] ?? null;
  return evaluateExpression(property.formula ?? '', {
    getProp: (name) => {
      const target = db.properties.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (!target || target.id === property.id) return null;
      return toFormulaValue(db, cellValue(db, row, target), target);
    },
  });
}

/** Convertit une valeur de cellule pour le moteur de formules. */
function toFormulaValue(
  db: DatabaseContent,
  value: CellValue | FormulaValue,
  property: Property,
): FormulaValue {
  if (value === null || value === undefined) return null;
  if (property.type === 'files') return fileNames(value as CellValue).join(', ');
  if (property.type === 'relation')
    return relationTitles(db, property, value as CellValue).join(', ');
  if (Array.isArray(value))
    return (value as string[]).map((id) => optionName(property, id)).join(', ');
  if (property.type === 'select' && typeof value === 'string') return optionName(property, value);
  if (property.type === 'text' && typeof value === 'string') return parseLiteral(value);
  return value as FormulaValue;
}

export function optionName(property: Property, id: string): string {
  return property.options?.find((o) => o.id === id)?.name ?? '';
}

/** Formateurs de dates gardés par langue : en créer un par cellule coûte cher (filtres, exports). */
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function dateFormat(withTime: boolean): Intl.DateTimeFormat {
  const key = `${currentLocale()}|${withTime}`;
  let format = dateFormats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(currentLocale(), {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      ...(withTime && { hour: '2-digit', minute: '2-digit' }),
    });
    dateFormats.set(key, format);
  }
  return format;
}

/** Formate une date ISO locale (`2026-10-21` ou `2026-10-21T09:30`) dans la langue de l'interface. */
export function formatDate(value: string, withTime = value.includes('T')): string {
  const date = new Date(value.length === 10 ? `${value}T00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return dateFormat(withTime).format(date);
}

const isDigit = (code: number) => code >= 48 && code <= 57;

/**
 * Comparaison « naturelle » de deux textes déjà normalisés : les suites de chiffres se comparent
 * comme des nombres (« réunion 9 » avant « réunion 10 »), le reste unité par unité (UTF-16).
 * Identique côté cœur (`compare_natural`, inkoi-core) : même ordre dans l'interface et en Rust.
 * Sans allocation : appelée des centaines de milliers de fois pour trier 20 000 lignes.
 */
export function compareNatural(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const [ca, cb] = [a.charCodeAt(i), b.charCodeAt(j)];
    if (isDigit(ca) && isDigit(cb)) {
      // Zéros de tête ignorés, puis la suite la plus longue est le plus grand nombre.
      while (i < a.length && a.charCodeAt(i) === 48) i++;
      while (j < b.length && b.charCodeAt(j) === 48) j++;
      const [si, sj] = [i, j];
      while (i < a.length && isDigit(a.charCodeAt(i))) i++;
      while (j < b.length && isDigit(b.charCodeAt(j))) j++;
      if (i - si !== j - sj) return i - si - (j - sj);
      for (let k = 0; k < i - si; k++) {
        const d = a.charCodeAt(si + k) - b.charCodeAt(sj + k);
        if (d) return d;
      }
    } else {
      if (ca !== cb) return ca - cb;
      i++;
      j++;
    }
  }
  return a.length - i - (b.length - j);
}

/** Texte affiché pour une cellule (exports, recherche, cartes). */
export function cellText(db: DatabaseContent, row: Row, property: Property): string {
  const value = cellValue(db, row, property);
  if (value === null || value === undefined || value === '') return '';
  switch (property.type) {
    case 'select':
      return optionName(property, String(value));
    case 'multiSelect':
      return (value as string[])
        .map((id) => optionName(property, id))
        .filter(Boolean)
        .join(', ');
    case 'checkbox':
      return value ? '✓' : '';
    case 'date':
      return formatDate(String(value), property.withTime);
    case 'number':
      return typeof value === 'number' ? formatNumberProperty(value, property) : '';
    case 'files':
      return fileNames(value as CellValue).join(', ');
    case 'relation':
      return relationTitles(db, property, value as CellValue).join(', ');
    case 'rollup':
      return typeof value === 'number' ? formatValue(value) : '';
    case 'formula':
      return isError(value) ? value.code : formatValue(value as FormulaValue);
    default:
      return String(value);
  }
}

/** Propriété titre (toujours la première de type `title`). */
export function titleProperty(db: DatabaseContent): Property {
  return db.properties.find((p) => p.type === 'title') ?? db.properties[0];
}
