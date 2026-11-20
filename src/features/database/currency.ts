import { currentLocale } from '@/i18n';
import { formatValue } from '@/lib/formula/format';
import type { Property } from './model';

/**
 * Format « Monnaie » d'une propriété Nombre (#289) : toujours deux décimales et le symbole de
 * la devise choisie (code ISO 4217, euro par défaut), selon les conventions de la langue.
 */

/** Devises proposées, les plus courantes d'abord. */
export const CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'CAD',
  'RSD',
  'JPY',
  'CNY',
  'HKD',
  'SGD',
  'AUD',
  'NZD',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'HUF',
  'RON',
  'TRY',
  'RUB',
  'UAH',
  'INR',
  'IDR',
  'KRW',
  'BRL',
  'MXN',
  'ARS',
  'CLP',
  'COP',
  'PEN',
  'ZAR',
  'ILS',
  'AED',
  'SAR',
  'MAD',
  'TWD',
  'THB',
  'VND',
  'PHP',
  'MYR',
] as const;

export const DEFAULT_CURRENCY = 'EUR';

/** Code de devise valable (trois lettres connues d'`Intl`), sinon l'euro. */
export function currencyOf(property: Pick<Property, 'currency'>): string {
  const code = property.currency?.toUpperCase();
  if (!code || !/^[A-Z]{3}$/.test(code)) return DEFAULT_CURRENCY;
  try {
    new Intl.NumberFormat('en', { style: 'currency', currency: code });
    return code;
  } catch {
    return DEFAULT_CURRENCY;
  }
}

const formats = new Map<string, Intl.NumberFormat>();

/** Montant : 1234.5 en EUR → « 1 234,50 € » en français, « €1,234.50 » en anglais. */
export function formatMoney(value: number, currency: string, locale = currentLocale()): string {
  if (!Number.isFinite(value)) return '#NUM!';
  const key = `${locale}|${currency}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    formats.set(key, format);
  }
  return format.format(value);
}

/** Nom d'une devise dans la langue de l'interface, avec son symbole : « € · euro ». */
export function currencyLabel(code: string, locale = currentLocale()): string {
  let name = code;
  try {
    name = new Intl.DisplayNames(locale, { type: 'currency' }).of(code) ?? code;
  } catch {
    // Navigateur sans `DisplayNames` : le code seul.
  }
  const symbol =
    new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'narrowSymbol',
    })
      .formatToParts(0)
      .find((p) => p.type === 'currency')?.value ?? code;
  return symbol === code ? `${code} · ${name}` : `${symbol} · ${name} (${code})`;
}

/** Nombre d'une propriété selon son format (nombre, monnaie, pourcentage). */
export function formatNumberProperty(
  value: number,
  property: Pick<Property, 'numberFormat' | 'currency'>,
): string {
  switch (property.numberFormat) {
    case 'currency':
      return formatMoney(value, currencyOf(property));
    case 'percent':
      return formatValue(value, 'percent');
    default:
      return formatValue(value, 'auto');
  }
}
