import { describe, expect, it } from 'vitest';
import { evaluateSheet } from '@/lib/formula';
import { EMPTY_SHEET } from './model';
import {
  chartData,
  clearValues,
  formatSelection,
  pasteTsv,
  rawCells,
  selectionRange,
  setCells,
  toTsv,
} from './ops';

const sel = (a: [number, number], f: [number, number]) => ({
  anchor: { col: a[0], row: a[1] },
  focus: { col: f[0], row: f[1] },
});

describe('cellules', () => {
  it('agrandit la feuille et supprime les cellules vides sans format', () => {
    let sheet = setCells(EMPTY_SHEET, { Z80: { v: 'x' } });
    expect(sheet.rows).toBe(80);
    expect(sheet.cols).toBe(26);
    sheet = setCells(sheet, { Z80: { v: '' } });
    expect(sheet.cells.Z80).toBeUndefined();
  });

  it('efface les valeurs en gardant la mise en forme', () => {
    let sheet = setCells(EMPTY_SHEET, { A1: { v: '1' }, B1: { v: '2' } });
    sheet = formatSelection(sheet, sel([0, 0], [1, 0]), { bold: true });
    sheet = clearValues(sheet, sel([0, 0], [1, 0]));
    expect(sheet.cells.A1).toEqual({ v: '', bold: true });
  });

  it('copie et colle en texte tabulé', () => {
    const sheet = setCells(EMPTY_SHEET, {
      A1: { v: 'a' },
      B1: { v: '1' },
      A2: { v: 'b' },
      B2: { v: '=B1*2' },
    });
    const tsv = toTsv(sheet, sel([0, 0], [1, 1]));
    expect(tsv).toBe('a\t1\nb\t=B1*2');
    const [pasted, selection] = pasteTsv(EMPTY_SHEET, { col: 2, row: 4 }, `${tsv}\n`);
    expect(pasted.cells.D6.v).toBe('=B1*2');
    expect(selectionRange(selection)).toBe('C5:D6');
  });
});

describe('chartData', () => {
  it('lit libellés, noms de séries et valeurs calculées', () => {
    const sheet = setCells(EMPTY_SHEET, {
      A1: { v: 'Mois' },
      B1: { v: 'Ventes' },
      C1: { v: 'Coûts' },
      A2: { v: 'Jan' },
      B2: { v: '10' },
      C2: { v: '4' },
      A3: { v: 'Fév' },
      B3: { v: '=B2*2' },
      C3: { v: 'x' },
    });
    const data = chartData('A1:C3', evaluateSheet(rawCells(sheet)));
    expect(data.labels).toEqual(['Jan', 'Fév']);
    expect(data.series).toEqual([
      { name: 'Ventes', values: [10, 20] },
      { name: 'Coûts', values: [4, null] },
    ]);
  });

  it('numérote les lignes sans en-tête', () => {
    const sheet = setCells(EMPTY_SHEET, { A1: { v: '1' }, A2: { v: '3' } });
    const data = chartData('A1:A2', evaluateSheet(rawCells(sheet)));
    expect(data.labels).toEqual(['1', '2']);
    expect(data.series[0].values).toEqual([1, 3]);
  });
});
