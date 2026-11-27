import { describe, expect, it } from 'vitest';
import { fillRange, fillValue, pasteTsv } from './ops';
import type { SheetContent } from './model';

const sheet = (cells: Record<string, string>): SheetContent => ({
  cells: Object.fromEntries(Object.entries(cells).map(([k, v]) => [k, { v }])),
  rows: 20,
  cols: 10,
  charts: [],
});

describe('recopie', () => {
  it('continue les suites et recopie le reste', () => {
    expect([2, 3, 4].map((i) => fillValue(['1', '2'], i, 'row'))).toEqual(['3', '4', '5']);
    expect(fillValue(['10', '20'], -1, 'row')).toBe('0');
    expect(fillValue(['0,5', '1'], 2, 'row')).toBe('1,5');
    expect(fillValue(['7'], 3, 'row')).toBe('7');
    expect(fillValue(['1', '5', '6'], 3, 'row')).toBe('1');
    expect(fillValue(['Semaine 1'], 2, 'row')).toBe('Semaine 3');
    expect(fillValue(['T1', 'T3'], 2, 'row')).toBe('T5');
    expect(fillValue(['27/11/2026'], 5, 'row')).toBe('02/12/2026');
    expect(fillValue(['2026-01-31', '2026-02-07'], 2, 'row')).toBe('2026-02-14');
    expect(fillValue(['Lun', 'Mar'], 3, 'row')).toBe('Mar');
    expect(fillValue(['=A1*$B$1'], 2, 'row')).toBe('=A3*$B$1');
    expect(fillValue(['=A1*$B$1'], 2, 'col')).toBe('=C1*$B$1');
    // Ctrl+D : recopie exacte (formules décalées tout de même).
    expect(fillValue(['Semaine 1'], 2, 'row', true)).toBe('Semaine 1');
  });

  it('recopie une zone vers le bas avec sa mise en forme', () => {
    const base = sheet({ A1: '1', A2: '2', B1: '=A1*2' });
    base.cells.B1.bold = true;
    const next = fillRange(
      base,
      { top: 0, bottom: 1, left: 0, right: 1 },
      { top: 0, bottom: 3, left: 0, right: 1 },
    );
    expect(next.cells.A3.v).toBe('3');
    expect(next.cells.A4.v).toBe('4');
    expect(next.cells.B3).toEqual({ v: '=A3*2', bold: true });
    expect(next.cells.B4).toBeUndefined();
  });

  it('recopie vers la gauche ou vers le haut', () => {
    const next = fillRange(
      sheet({ C1: '5', D1: '6' }),
      { top: 0, bottom: 0, left: 2, right: 3 },
      { top: 0, bottom: 0, left: 0, right: 3 },
    );
    expect(next.cells.A1.v).toBe('3');
    expect(next.cells.B1.v).toBe('4');
  });

  it('colle des formules copiées dans Inkoi en décalant leurs références', () => {
    const [next] = pasteTsv(sheet({}), { col: 2, row: 4 }, '=A1+$B$1\tx', { col: 0, row: 0 });
    expect(next.cells.C5.v).toBe('=C5+$B$1');
    expect(next.cells.D5.v).toBe('x');
    // Texte venu d'ailleurs : tel quel.
    const [raw] = pasteTsv(sheet({}), { col: 2, row: 4 }, '=A1');
    expect(raw.cells.C5.v).toBe('=A1');
  });
});
