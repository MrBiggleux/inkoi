import { describe, expect, it } from 'vitest';
import {
  addSheet,
  deleteSheet,
  freeSheetName,
  moveSheet,
  readWorkbook,
  renameSheet,
  sheetNameProblem,
  shiftStructure,
  workbookContent,
  workbookValues,
} from './workbook';

const name = (n: number) => `Feuille${n}`;
const cell = (v: string) => ({ v });

describe('classeur', () => {
  it('lit l’ancien format d’une seule feuille et le réécrit tel quel', () => {
    const legacy = { cells: { A1: cell('1') }, rows: 50, cols: 12, charts: [] };
    const wb = readWorkbook(legacy, name);
    expect(wb.sheets).toHaveLength(1);
    expect(wb.sheets[0].name).toBe('Feuille1');
    const saved = workbookContent(wb);
    expect(saved.cells).toEqual(legacy.cells);
    expect(saved.sheets).toBeUndefined();
    // Relu : même identifiant, même nom.
    const again = readWorkbook(saved, name);
    expect(again.sheets[0].id).toBe(wb.sheets[0].id);
    expect(again.sheets[0].name).toBe('Feuille1');
  });

  it('garde la première feuille à la racine et les suivantes à côté', () => {
    let wb = readWorkbook({ cells: { A1: cell('2') } }, name);
    wb = addSheet(wb, 'Ventes');
    expect(wb.active).toBe(1);
    const saved = workbookContent(wb);
    expect(saved.cells).toEqual({ A1: cell('2') });
    expect(saved.sheets?.map((s) => s.name)).toEqual(['Ventes']);
    expect(saved.activeSheet).toBe(wb.sheets[1].id);
    const back = readWorkbook(saved, name);
    expect(back.sheets.map((s) => s.name)).toEqual(['Feuille1', 'Ventes']);
    expect(back.active).toBe(1);
  });

  it('rend uniques les noms en double', () => {
    const wb = readWorkbook({ name: 'A', sheets: [{ name: 'a' }, { name: 'A' }] }, name);
    expect(wb.sheets.map((s) => s.name)).toEqual(['A', 'a (2)', 'A (3)']);
  });

  it('vérifie les noms de feuilles', () => {
    const wb = addSheet(readWorkbook(null, name), 'Ventes');
    expect(sheetNameProblem(wb, '  ')).toBe('empty');
    expect(sheetNameProblem(wb, 'ventes')).toBe('taken');
    expect(sheetNameProblem(wb, 'Ventes', 1)).toBeNull();
    expect(sheetNameProblem(wb, 'a/b')).toBe('forbidden');
    expect(sheetNameProblem(wb, "'x")).toBe('forbidden');
    expect(sheetNameProblem(wb, 'x'.repeat(32))).toBe('tooLong');
    expect(sheetNameProblem(wb, 'Ventes 2026')).toBeNull();
    expect(freeSheetName(wb, name)).toBe('Feuille3');
  });

  it('calcule les formules entre feuilles', () => {
    let wb = readWorkbook({ cells: { A1: cell('=Ventes!B2*2') } }, name);
    wb = addSheet(wb, 'Ventes');
    wb.sheets[1] = { ...wb.sheets[1], cells: { B2: cell('21') } };
    expect(workbookValues(wb)[0].A1).toBe(42);
  });

  it('renomme une feuille dans toutes les formules', () => {
    let wb = readWorkbook({ cells: { A1: cell('=Ventes!B2') } }, name);
    wb = addSheet(wb, 'Ventes');
    wb = renameSheet(wb, 1, 'Ventes 2026');
    expect(wb.sheets[1].name).toBe('Ventes 2026');
    expect(wb.sheets[0].cells.A1.v).toBe("='Ventes 2026'!B2");
  });

  it('supprime une feuille : #REF! dans les formules, feuille active voisine', () => {
    let wb = readWorkbook({ cells: { A1: cell('=Ventes!B2+1') } }, name);
    wb = addSheet(wb, 'Ventes');
    wb = deleteSheet(wb, 1);
    expect(wb.sheets).toHaveLength(1);
    expect(wb.active).toBe(0);
    expect(wb.sheets[0].cells.A1.v).toBe('=#REF!+1');
    // Jamais la dernière feuille.
    expect(deleteSheet(wb, 0)).toBe(wb);
  });

  it('déplace une feuille sans changer la feuille active', () => {
    let wb = readWorkbook(null, name);
    wb = addSheet(wb, 'B');
    wb = addSheet(wb, 'C');
    expect(wb.active).toBe(2);
    wb = moveSheet(wb, 2, 0);
    expect(wb.sheets.map((s) => s.name)).toEqual(['C', 'Feuille1', 'B']);
    expect(wb.active).toBe(0);
  });
});

describe('lignes et colonnes', () => {
  const base = () => {
    let wb = readWorkbook(
      {
        cells: { A1: cell('1'), A2: cell('2'), A3: cell('3'), A4: cell('=SOMME(A1:A3)') },
        rows: 10,
        cols: 4,
        colWidths: { 0: 80, 2: 150 },
        charts: [{ id: 'c', type: 'bar', title: '', range: 'A1:B3' }],
      },
      name,
    );
    wb = addSheet(wb, 'Autre');
    wb.sheets[1] = { ...wb.sheets[1], cells: { A1: cell('=Feuille1!A3') } };
    return { ...wb, active: 0 };
  };

  it('insère des lignes : cellules déplacées, formules et graphiques suivis', () => {
    const wb = shiftStructure(base(), 'rows', 1, 2);
    const s = wb.sheets[0];
    expect(Object.keys(s.cells).sort()).toEqual(['A1', 'A4', 'A5', 'A6']);
    expect(s.cells.A6.v).toBe('=SOMME(A1:A5)');
    expect(s.rows).toBe(12);
    expect(s.charts[0].range).toBe('A1:B5');
    expect(wb.sheets[1].cells.A1.v).toBe('=Feuille1!A5');
    expect(workbookValues(wb)[0].A6).toBe(6);
  });

  it('supprime des lignes : #REF! pour les cellules disparues', () => {
    const wb = shiftStructure(base(), 'rows', 2, -1);
    const s = wb.sheets[0];
    expect(s.cells.A3.v).toBe('=SOMME(A1:A2)');
    expect(wb.sheets[1].cells.A1.v).toBe('=#REF!');
    expect(s.rows).toBe(9);
    expect(workbookValues(wb)[0].A3).toBe(3);
  });

  it('insère et supprime des colonnes avec leurs largeurs', () => {
    let wb = shiftStructure(base(), 'cols', 1, 1);
    let s = wb.sheets[0];
    expect(s.colWidths).toEqual({ 0: 80, 3: 150 });
    expect(s.cols).toBe(5);
    expect(s.charts[0].range).toBe('A1:C3');
    wb = shiftStructure(wb, 'cols', 0, -1);
    s = wb.sheets[0];
    expect(s.colWidths).toEqual({ 2: 150 });
    expect(s.cells.A4).toBeUndefined();
    expect(s.charts[0].range).toBe('A1:B3');
  });
});

describe('mise en forme conditionnelle et structure', () => {
  const withRules = () =>
    readWorkbook(
      {
        cells: { A1: cell('1') },
        rows: 10,
        cols: 5,
        charts: [],
        rules: [
          { id: 'a', range: 'B2:B5', kind: 'greater', value: '=$D$1' },
          { id: 'b', range: 'C:C', kind: 'formula', value: 'C2>D2' },
          { id: 'c', range: 'A3:A3', kind: 'empty' },
        ],
      },
      name,
    );

  it('garde les règles à la lecture et à l’enregistrement', () => {
    const wb = withRules();
    expect(wb.sheets[0].rules).toHaveLength(3);
    expect(workbookContent(wb).rules).toHaveLength(3);
  });

  it('les plages et formules suivent une insertion ; une plage supprimée retire sa règle', () => {
    let wb = shiftStructure(withRules(), 'rows', 0, 1);
    expect(wb.sheets[0].rules?.map((r) => r.range)).toEqual(['B3:B6', 'C:C', 'A4:A4']);
    expect(wb.sheets[0].rules?.[0].value).toBe('=$D$2');
    expect(wb.sheets[0].rules?.[1].value).toBe('C3>D3');
    wb = shiftStructure(wb, 'rows', 3, -1);
    expect(wb.sheets[0].rules?.map((r) => r.id)).toEqual(['a', 'b']);
    wb = shiftStructure(wb, 'cols', 0, 1);
    expect(wb.sheets[0].rules?.map((r) => r.range)).toEqual(['C3:C5', 'D:D']);
  });
});
