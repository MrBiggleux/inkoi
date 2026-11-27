/**
 * Mise en forme des valeurs calculées pour l'affichage (conventions françaises).
 */
import { formatDate, parseDate } from './dates';
import { formatAuto, formatFixed, formatPercent } from './numbers';
import { type FormulaValue, isError } from './values';

export type ValueFormat = 'auto' | 'number' | 'currency' | 'percent' | 'date';

/**
 * Nombres à virgule décimale, booléens VRAI/FAUX, erreurs = leur code, vide = "". Format
 * « date » : un numéro de série (ou une date écrite) dans la langue `locale`.
 */
export function formatValue(
  value: FormulaValue,
  format: ValueFormat = 'auto',
  locale?: string,
): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'boolean') return value ? 'VRAI' : 'FAUX';
  if (format === 'date') {
    const serial = typeof value === 'number' ? value : parseDate(value);
    if (serial !== null) return formatDate(serial, locale);
  }
  if (typeof value === 'string') return value;
  switch (format) {
    case 'number':
      return formatFixed(value, 2);
    case 'currency':
      return `${formatFixed(value, 2)} €`;
    case 'percent':
      return formatPercent(value);
    default:
      return formatAuto(value);
  }
}
