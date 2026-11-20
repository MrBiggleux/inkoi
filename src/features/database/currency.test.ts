import { describe, expect, it } from 'vitest';
import { currencyLabel, currencyOf, formatMoney, formatNumberProperty } from './currency';

// Espaces fines et insécables produites par `Intl`, ramenées à une espace simple.
const plain = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');

describe('format Monnaie', () => {
  it('affiche toujours deux décimales et le symbole', () => {
    expect(plain(formatMoney(1234.5, 'EUR', 'fr'))).toBe('1 234,50 €');
    expect(formatMoney(3, 'USD', 'en')).toBe('$3.00');
    expect(formatMoney(1000, 'JPY', 'en')).toBe('¥1,000.00');
    expect(plain(formatMoney(-0.456, 'CHF', 'fr'))).toBe('-0,46 CHF');
  });

  it('retombe sur l’euro pour un code inconnu', () => {
    expect(currencyOf({})).toBe('EUR');
    expect(currencyOf({ currency: 'usd' })).toBe('USD');
    expect(currencyOf({ currency: 'euro' })).toBe('EUR');
  });

  it('formate selon le format de la propriété', () => {
    expect(plain(formatNumberProperty(12, { numberFormat: 'currency', currency: 'GBP' }))).toMatch(
      /12,00 £|£12\.00/,
    );
    expect(formatNumberProperty(0.25, { numberFormat: 'percent' })).toBe('25 %');
    expect(formatNumberProperty(2.5, { numberFormat: 'number' })).toBe('2,5');
  });

  it('nomme une devise avec son symbole', () => {
    expect(currencyLabel('EUR', 'fr')).toBe('€ · euro (EUR)');
  });
});
