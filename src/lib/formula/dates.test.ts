import { describe, expect, it } from 'vitest';
import {
  evaluateExpression,
  evaluateWorkbook,
  formatValue,
  isError,
  offsetFormula,
  parseDate,
  rewriteFormula,
  serialOf,
} from './index';

const at = (y: number, m: number, d: number) => serialOf(y, m, d);

describe('dates du tableur', () => {
  it('suit les numéros de série d’Excel', () => {
    expect(at(1900, 1, 1)).toBe(2);
    expect(at(2026, 11, 27)).toBe(46353);
    expect(parseDate('27/11/2026')).toBe(46353);
    expect(parseDate('2026-11-27')).toBe(46353);
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('2026-11-27T12:00')).toBe(46353.5);
  });

  it('calcule avec les dates écrites et les fonctions de date', () => {
    const ctx = { now: () => new Date(2026, 10, 27, 10) };
    expect(evaluateExpression('=AUJOURDHUI()+7', ctx)).toBe(46360);
    expect(evaluateExpression('=DATE(2026;11;27)')).toBe(46353);
    expect(evaluateExpression('=DATE(2026;13;1)')).toBe(at(2027, 1, 1));
    expect(evaluateExpression('=ANNEE("27/11/2026")')).toBe(2026);
    expect(evaluateExpression('=MOIS(46353)')).toBe(11);
    expect(evaluateExpression('=JOUR("2026-11-27")')).toBe(27);
    // Vendredi : 6 (type 1, dimanche = 1), 5 (type 2, lundi = 1).
    expect(evaluateExpression('=JOURSEM(46353)')).toBe(6);
    expect(evaluateExpression('=WEEKDAY(46353; 2)')).toBe(5);
    expect(evaluateExpression('=FIN.MOIS("2026-01-15"; 1)')).toBe(at(2026, 2, 28));
    expect(evaluateExpression('=MOIS.DECALER("31/01/2026"; 1)')).toBe(at(2026, 2, 28));
    expect(evaluateExpression('=DATEVAL("27/11/2026")')).toBe(46353);
    expect(evaluateExpression('=JOURS("2026-12-25"; "2026-11-27")')).toBe(28);
    expect(isError(evaluateExpression('=ANNEE("demain")'))).toBe(true);
  });

  it('affiche un numéro de série au format date', () => {
    expect(formatValue(46353, 'date', 'fr-FR')).toBe('27/11/2026');
    expect(formatValue(46353, 'date', 'en-US')).toBe('11/27/2026');
    expect(formatValue('2026-11-27', 'date', 'fr-FR')).toBe('27/11/2026');
    expect(formatValue('bonjour', 'date', 'fr-FR')).toBe('bonjour');
  });
});

describe('plages entières', () => {
  it('additionne une colonne ou une ligne entière, d’une feuille ou d’une autre', () => {
    const [main] = evaluateWorkbook([
      {
        name: 'F',
        cells: {
          A1: '1',
          A2: '2',
          A10: '3',
          B1: '=SOMME(A:A)',
          C5: '=SOMME(2:2)',
          C6: '=SOMME(Autre!B:C)',
          C7: '=NB(A:A)',
        },
      },
      { name: 'Autre', cells: { B1: '10', C3: '5', D1: '100' } },
    ]);
    expect(main.B1).toBe(6);
    expect(main.C5).toBe(2);
    expect(main.C6).toBe(15);
    expect(main.C7).toBe(3);
  });

  it('suit les insertions et les renommages', () => {
    expect(rewriteFormula('=SOMME(B:D)', 'F', { kind: 'cols', sheet: 'F', at: 1, count: 1 })).toBe(
      '=SOMME(C:E)',
    );
    expect(rewriteFormula('=SOMME(B:D)', 'F', { kind: 'cols', sheet: 'F', at: 2, count: -1 })).toBe(
      '=SOMME(B:C)',
    );
    expect(rewriteFormula('=SOMME(2:4)', 'F', { kind: 'rows', sheet: 'F', at: 0, count: 2 })).toBe(
      '=SOMME(4:6)',
    );
    expect(
      rewriteFormula('=SOMME(Ventes!A:A)', 'F', {
        kind: 'renameSheet',
        from: 'Ventes',
        to: 'Ventes 2026',
      }),
    ).toBe("=SOMME('Ventes 2026'!A:A)");
  });
});

describe('références relatives et absolues', () => {
  it('décale les références relatives, garde les $', () => {
    expect(offsetFormula('=A1*$B$1+B$2+$C3', 0, 1)).toBe('=A2*$B$1+B$2+$C4');
    expect(offsetFormula('=A1*$B$1+B$2+$C3', 1, 0)).toBe('=B1*$B$1+C$2+$C3');
    expect(offsetFormula('=SOMME(A1:A3)+Ventes!B2', 0, 2)).toBe('=SOMME(A3:A5)+Ventes!B4');
    expect(offsetFormula('=SOMME(A:A)', 1, 5)).toBe('=SOMME(B:B)');
    expect(offsetFormula('=A1', 0, -1)).toBe('=#REF!');
    expect(offsetFormula('42', 3, 3)).toBe('42');
  });
});
