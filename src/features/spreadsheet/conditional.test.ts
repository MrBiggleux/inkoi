import { describe, expect, it } from 'vitest';
import { SHEET_ON_FILL } from '@/features/theme/contentColors';
import { evaluateSheet, type FormulaValue } from '@/lib/formula';
import { conditionalLooks, inkOn, mixColor, ruleArea } from './conditional';
import type { ConditionalRule } from './model';

const rule = (r: Partial<ConditionalRule>): ConditionalRule => ({
  id: 'r',
  range: 'A1:A5',
  kind: 'greater',
  fill: '#f6d3cf',
  ...r,
});

/** Feuille de test : saisies → valeurs, et contexte des formules sur la même feuille. */
function looks(cells: Record<string, string>, rules: ConditionalRule[], rows = 10, cols = 5) {
  const values = evaluateSheet(cells);
  return conditionalLooks({ rows, cols, rules }, values, {
    getCell: (ref) => (values[ref] ?? null) as FormulaValue,
  });
}

describe('ruleArea', () => {
  it('lit une plage, une cellule, des colonnes ou des lignes entières', () => {
    expect(ruleArea('B2:C4', 10, 5)).toEqual({ left: 1, top: 1, right: 2, bottom: 3 });
    expect(ruleArea('c4', 10, 5)).toEqual({ left: 2, top: 3, right: 2, bottom: 3 });
    expect(ruleArea('$B:$B', 10, 5)).toEqual({ left: 1, top: 0, right: 1, bottom: 9 });
    expect(ruleArea('2:3', 10, 5)).toEqual({ left: 0, top: 1, right: 4, bottom: 2 });
  });

  it('borne à la feuille et refuse le reste', () => {
    expect(ruleArea('D8:Z99', 10, 5)).toEqual({ left: 3, top: 7, right: 4, bottom: 9 });
    expect(ruleArea('Z1:Z2', 10, 5)).toBeNull();
    expect(ruleArea('pas une plage', 10, 5)).toBeNull();
    expect(ruleArea('A1:B2:C3', 10, 5)).toBeNull();
  });
});

describe('couleurs', () => {
  it('choisit une encre lisible sur le fond', () => {
    expect(inkOn('#fbf0c4')).toBe(SHEET_ON_FILL.dark);
    expect(inkOn('#3d659c')).toBe(SHEET_ON_FILL.light);
  });

  it('mélange deux couleurs', () => {
    expect(mixColor('#000000', '#ffffff', 0)).toBe('#000000');
    expect(mixColor('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(mixColor('#000000', '#ff0080', 0.5)).toBe('#800040');
  });
});

describe('conditionalLooks', () => {
  const cells = { A1: '5', A2: '12', A3: 'texte', A4: '', A5: '=A1*4' };

  it('compare aux nombres (formules comprises)', () => {
    const got = looks(cells, [rule({ kind: 'greater', value: '10' })]);
    expect([...got.keys()].sort()).toEqual(['A2', 'A5']);
    expect(got.get('A2')).toEqual({ fill: '#f6d3cf' });
  });

  it('entre deux bornes, dans un ordre ou dans l’autre', () => {
    const got = looks(cells, [rule({ kind: 'between', value: '20', value2: '5' })]);
    expect([...got.keys()].sort()).toEqual(['A1', 'A2', 'A5']);
  });

  it('égal, différent, contient, vide', () => {
    expect([...looks(cells, [rule({ kind: 'equal', value: 'TEXTE' })]).keys()]).toEqual(['A3']);
    expect([...looks(cells, [rule({ kind: 'equal', value: '12,0' })]).keys()]).toEqual(['A2']);
    expect([...looks(cells, [rule({ kind: 'contains', value: 'ext' })]).keys()]).toEqual(['A3']);
    expect([...looks(cells, [rule({ kind: 'empty' })]).keys()]).toEqual(['A4']);
    expect(looks(cells, [rule({ kind: 'notEmpty' })]).size).toBe(4);
    expect(looks(cells, [rule({ kind: 'notEqual', value: '5' })]).has('A1')).toBe(false);
  });

  it('une valeur peut être une formule (`=$C$1`)', () => {
    const got = looks({ ...cells, C1: '11' }, [rule({ kind: 'less', value: '=$C$1' })]);
    expect([...got.keys()].sort()).toEqual(['A1']);
  });

  it('formule : références relatives au coin de la plage', () => {
    const data = { A1: '1', B1: '2', A2: '5', B2: '3', A3: '0', B3: '0' };
    const got = looks(data, [rule({ range: 'A1:A3', kind: 'formula', value: '=A1>B1' })]);
    expect([...got.keys()]).toEqual(['A2']);
    // Sans « = » : accepté aussi ; une colonne figée par `$` ne bouge pas.
    const fixed = looks(data, [rule({ range: 'A1:B3', kind: 'formula', value: '$A1>$B1' })]);
    expect([...fixed.keys()].sort()).toEqual(['A2', 'B2']);
  });

  it('la première règle vraie l’emporte, propriété par propriété', () => {
    const got = looks(cells, [
      rule({ kind: 'greater', value: '10', fill: '#aaaaaa' }),
      rule({ kind: 'greater', value: '0', fill: '#bbbbbb', color: '#111111', bold: true }),
    ]);
    expect(got.get('A2')).toEqual({ fill: '#aaaaaa', color: '#111111', bold: true });
    expect(got.get('A1')).toEqual({ fill: '#bbbbbb', color: '#111111', bold: true });
  });

  it('échelle de couleurs du plus petit au plus grand nombre', () => {
    const got = looks({ A1: '0', A2: '50', A3: '100' }, [
      rule({ range: 'A:A', kind: 'scale', low: '#000000', high: '#ffffff', fill: undefined }),
    ]);
    expect(got.get('A1')?.fill).toBe('#000000');
    expect(got.get('A2')?.fill).toBe('#808080');
    expect(got.get('A3')?.fill).toBe('#ffffff');
  });

  it('barres de données depuis zéro', () => {
    const got = looks({ A1: '25', A2: '50', A3: '100' }, [
      rule({ range: 'A1:A3', kind: 'bars', bar: '#7fa7d9', fill: undefined }),
    ]);
    expect(got.get('A1')?.bar).toEqual({ color: '#7fa7d9', ratio: 0.25 });
    expect(got.get('A3')?.bar?.ratio).toBe(1);
  });

  it('ignore une règle sans plage valide ou une valeur en erreur', () => {
    expect(looks(cells, [rule({ range: '??' })]).size).toBe(0);
    expect(looks({ A1: '=1/0' }, [rule({ kind: 'notEmpty' })]).size).toBe(1);
    expect(looks({ A1: '=1/0' }, [rule({ kind: 'greater', value: '0' })]).size).toBe(0);
  });
});
