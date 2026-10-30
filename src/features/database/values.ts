import {
  evaluateExpression,
  formatValue,
  isError,
  parseLiteral,
  type FormulaValue,
} from '@/lib/formula';
import type { CellValue, DatabaseContent, Property, Row } from './model';
import { currentLocale } from '@/i18n';

/** Valeur brute d'une ligne pour une propriété (les formules sont calculées). */
export function cellValue(
  db: DatabaseContent,
  row: Row,
  property: Property,
): CellValue | FormulaValue {
  if (property.type !== 'formula') return row.cells[property.id] ?? null;
  return evaluateExpression(property.formula ?? '', {
    getProp: (name) => {
      const target = db.properties.find((p) => p.name.toLowerCase() === name.toLowerCase());
      if (!target || target.id === property.id) return null;
      return toFormulaValue(cellValue(db, row, target), target);
    },
  });
}

/** Convertit une valeur de cellule pour le moteur de formules. */
function toFormulaValue(value: CellValue | FormulaValue, property: Property): FormulaValue {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map((id) => optionName(property, id)).join(', ');
  if (property.type === 'select' && typeof value === 'string') return optionName(property, value);
  if (property.type === 'text' && typeof value === 'string') return parseLiteral(value);
  return value as FormulaValue;
}

export function optionName(property: Property, id: string): string {
  return property.options?.find((o) => o.id === id)?.name ?? '';
}

/** Formate une date ISO locale (`2026-10-21` ou `2026-10-21T09:30`) dans la langue de l'interface. */
export function formatDate(value: string, withTime = value.includes('T')): string {
  const date = new Date(value.length === 10 ? `${value}T00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(currentLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime && { hour: '2-digit', minute: '2-digit' }),
  });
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
      return typeof value === 'number'
        ? formatValue(value, property.numberFormat === 'number' ? 'auto' : property.numberFormat)
        : '';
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
