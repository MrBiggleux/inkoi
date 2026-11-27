import { describe, expect, it } from 'vitest';
import { evaluateWorkbook, isError, quoteSheet, referencedCells, rewriteFormula } from './index';

describe('classeur à plusieurs feuilles', () => {
  it('lit une cellule ou une plage d’une autre feuille', () => {
    const [main, other] = evaluateWorkbook([
      {
        name: 'Synthèse',
        cells: { A1: '=Ventes!A1*2', A2: "=SOMME('Ventes 2026'!B1:B3)", A3: '=ventes!A1' },
      },
      { name: 'Ventes', cells: { A1: '21', B1: '=Synthèse!A1+1' } },
      { name: 'Ventes 2026', cells: { B1: '1', B2: '2', B3: '3' } },
    ]).slice(0, 2);
    expect(main.A1).toBe(42);
    expect(main.A2).toBe(6);
    // Le nom de la feuille ne tient pas compte de la casse.
    expect(main.A3).toBe(21);
    expect(other.B1).toBe(43);
  });

  it('signale une feuille inconnue et un cycle entre feuilles', () => {
    const [a, b] = evaluateWorkbook([
      { name: 'A', cells: { A1: '=Inconnue!A1', A2: '=B!A1' } },
      { name: 'B', cells: { A1: '=A!A2' } },
    ]);
    expect(isError(a.A1) && a.A1.code).toBe('#REF!');
    expect(isError(a.A2) && a.A2.code).toBe('#CYCLE!');
    expect(isError(b.A1) && b.A1.code).toBe('#CYCLE!');
  });

  it('refuse une plage à cheval sur deux feuilles', () => {
    const [s] = evaluateWorkbook([
      { name: 'A', cells: { A1: '=SOMME(A!B1:B!B2)', A2: '=SOMME(A!B1:A!B2)', B1: '1', B2: '2' } },
      { name: 'B', cells: {} },
    ]);
    expect(isError(s.A1) && s.A1.code).toBe('#REF!');
    expect(s.A2).toBe(3);
  });

  it('surligne les cellules d’une référence qualifiée', () => {
    expect(referencedCells('=Ventes!A1+B2')).toEqual(['A1', 'B2']);
  });

  it('cite un nom de feuille entre apostrophes s’il le faut', () => {
    expect(quoteSheet('Ventes')).toBe('Ventes');
    expect(quoteSheet('Ventes 2026')).toBe("'Ventes 2026'");
    expect(quoteSheet("L'été")).toBe("'L''été'");
    expect(quoteSheet('A1')).toBe("'A1'");
    expect(quoteSheet('2026')).toBe("'2026'");
  });
});

describe('réécriture des références', () => {
  const rows = (at: number, count: number, sheet = 'F') =>
    ({ kind: 'rows', sheet, at, count }) as const;
  const cols = (at: number, count: number, sheet = 'F') =>
    ({ kind: 'cols', sheet, at, count }) as const;

  it('décale les références après une insertion de lignes', () => {
    expect(rewriteFormula('=A1+A3', 'F', rows(1, 2))).toBe('=A1+A5');
    expect(rewriteFormula('=$B$4 * 2', 'F', rows(0, 1))).toBe('=$B$5 * 2');
    // Insertion dans une plage : elle s'agrandit ; avant elle : elle se décale.
    expect(rewriteFormula('=SOMME(A2:A5)', 'F', rows(2, 1))).toBe('=SOMME(A2:A6)');
    expect(rewriteFormula('=SOMME(A2:A5)', 'F', rows(1, 1))).toBe('=SOMME(A3:A6)');
    expect(rewriteFormula('=SOMME(A2:A5)', 'F', rows(5, 1))).toBe('=SOMME(A2:A5)');
  });

  it('supprime des lignes : #REF! pour une cellule, plage rétrécie', () => {
    expect(rewriteFormula('=A1+A3+A6', 'F', rows(1, -3))).toBe('=A1+#REF!+A3');
    expect(rewriteFormula('=SOMME(A2:A6)', 'F', rows(2, -2))).toBe('=SOMME(A2:A4)');
    expect(rewriteFormula('=SOMME(A2:A6)', 'F', rows(0, -3))).toBe('=SOMME(A1:A3)');
    expect(rewriteFormula('=SOMME(A2:A3)', 'F', rows(1, -2))).toBe('=SOMME(#REF!)');
  });

  it('traite les colonnes de la même façon', () => {
    expect(rewriteFormula('=C1+SOMME(B1:D1)', 'F', cols(1, 1))).toBe('=D1+SOMME(C1:E1)');
    expect(rewriteFormula('=C1+SOMME(B1:D1)', 'F', cols(2, -1))).toBe('=#REF!+SOMME(B1:C1)');
  });

  it('ne touche qu’aux références de la feuille modifiée', () => {
    // Formule d'une autre feuille : seules les références qualifiées vers F changent.
    expect(rewriteFormula('=A3+F!A3+G!A3', 'G', rows(0, 1))).toBe('=A3+F!A4+G!A3');
    expect(rewriteFormula("='F'!A3", 'G', rows(0, 1))).toBe("='F'!A4");
    expect(rewriteFormula('=f!A3:A4', 'G', rows(0, 1))).toBe('=f!A4:A5');
  });

  it('renomme ou supprime une feuille dans les formules', () => {
    const rename = { kind: 'renameSheet', from: 'Ventes', to: 'Ventes 2026' } as const;
    expect(rewriteFormula('=Ventes!A1+ventes!B1:Ventes!B2+A1', 'X', rename)).toBe(
      "='Ventes 2026'!A1+'Ventes 2026'!B1:'Ventes 2026'!B2+A1",
    );
    const drop = { kind: 'deleteSheet', sheet: 'Ventes' } as const;
    expect(rewriteFormula('=1+Ventes!A1:B2+Autre!A1', 'X', drop)).toBe('=1+#REF!+Autre!A1');
  });

  it('laisse les textes, les nombres et les formules invalides tels quels', () => {
    expect(rewriteFormula('A3', 'F', rows(0, 1))).toBe('A3');
    expect(rewriteFormula('=SOMME(', 'F', rows(0, 1))).toBe('=SOMME(');
    expect(rewriteFormula('="A3"&A3', 'F', rows(0, 1))).toBe('="A3"&A4');
    expect(rewriteFormula('  =A1', 'F', rows(0, 1))).toBe('  =A2');
  });
});
