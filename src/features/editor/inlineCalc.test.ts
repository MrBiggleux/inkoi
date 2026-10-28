import { describe, expect, it } from 'vitest';
import { formatValue, normalizeInline } from '@/lib/formula';
import { evaluateInline } from './inlineCalc';

describe('calcul en ligne', () => {
  it('écriture française : ×, x, ÷, virgule décimale, espaces des milliers', () => {
    expect(normalizeInline('12 × 3')).toBe('12 * 3');
    expect(normalizeInline('3 x 4')).toBe('3*4');
    expect(normalizeInline('10 ÷ 4')).toBe('10 / 4');
    expect(normalizeInline('1 250,5 * 2')).toBe('1250.5 * 2');
    expect(normalizeInline('SOMME(1,5; 2)')).toBe('SOMME(1.5; 2)');
  });

  it("trouve l'expression à la fin du texte", () => {
    expect(evaluateInline('Total : 12 * 3 + 4 ')).toEqual({
      expr: '12 * 3 + 4',
      result: formatValue(40),
    });
    expect(evaluateInline('1 250 * 12 ')?.result).toBe(formatValue(15000));
    expect(evaluateInline('Prix TTC (100 + 20) * 1,2 ')?.result).toBe(formatValue(144));
    expect(evaluateInline('moyenne(4; 8; 15) ')?.result).toBe(formatValue(9));
    expect(evaluateInline('20 % de 50 ')).toBeNull();
    expect(evaluateInline('50 * 20 % ')?.result).toBe(formatValue(10));
  });

  it('ignore le texte ordinaire', () => {
    expect(evaluateInline('a ')).toBeNull();
    expect(evaluateInline('x - 1 ')).toBeNull();
    expect(evaluateInline('Le 3 mars ')).toBeNull();
    expect(evaluateInline('42 ')).toBeNull();
  });
});
