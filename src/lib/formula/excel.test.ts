import { describe, expect, it } from 'vitest';
import { fromExcelFormula, toExcelFormula } from './excel';

describe('formules Excel', () => {
  it('écrit pour Excel : noms anglais, virgules, sans « = »', () => {
    expect(toExcelFormula('=SOMME(A1:A3; 2)')).toBe('SUM(A1:A3, 2)');
    expect(toExcelFormula('=SI(B2>=0; "OK; bien"; FAUX)')).toBe('IF(B2>=0, "OK; bien", FALSE)');
    expect(toExcelFormula('=NB.SI(\'Ventes 2026\'!B:B; ">5")')).toBe(
      'COUNTIF(\'Ventes 2026\'!B:B, ">5")',
    );
    expect(toExcelFormula('=$A$1*2')).toBe('$A$1*2');
  });

  it('refuse ce qui n’est pas une formule valide', () => {
    expect(toExcelFormula('42')).toBeNull();
    expect(toExcelFormula('=SOMME("')).toBeNull();
  });

  it('lit une formule Excel dans la langue de l’interface', () => {
    expect(fromExcelFormula('SUM(A1:A3,2)', false)).toBe('=SOMME(A1:A3;2)');
    expect(fromExcelFormula('SUM(A1:A3,2)', true)).toBe('=SUM(A1:A3,2)');
    expect(fromExcelFormula('IF(A1,TRUE,"x,y")', false)).toBe('=SI(A1;VRAI;"x,y")');
    expect(fromExcelFormula('_xlfn.IFERROR(1/0,0)', false)).toBe('=SIERREUR(1/0;0)');
    // Fonction inconnue : gardée telle quelle (#NAME? au calcul, comme ailleurs).
    expect(fromExcelFormula('XLOOKUP(A1,B:B,C:C)', false)).toBe('=XLOOKUP(A1;B:B;C:C)');
  });
});
