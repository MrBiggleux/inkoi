/**
 * Mise en forme des valeurs calculées pour l'affichage (conventions françaises).
 */
import { formatAuto, formatFixed, formatPercent } from './numbers';
import { type FormulaValue, isError } from './values';

export type ValueFormat = 'auto' | 'number' | 'currency' | 'percent';

/** Nombres à virgule décimale, booléens VRAI/FAUX, erreurs = leur code, vide = "". */
export function formatValue(value: FormulaValue, format: ValueFormat = 'auto'): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'boolean') return value ? 'VRAI' : 'FAUX';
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
