import { describe, expect, it } from 'vitest';
import {
  cellValue,
  monthDays,
  moodAverage,
  moveCell,
  newTracker,
  nextValue,
  readTracker,
  renamedRow,
  rowCount,
  trackerTable,
  withCells,
  withMonth,
  withoutRow,
  withRow,
} from './trackers';

const now = new Date(2026, 10, 23, 12);

describe('grilles de suivi (#115)', () => {
  it('nouvelles grilles : habitudes, humeur, lecture', () => {
    expect(newTracker('habit', now).rows).toHaveLength(3);
    expect(newTracker('reading', now).rows).toHaveLength(2);
    const mood = newTracker('mood', now);
    expect(mood.rows).toEqual([{ id: 'mood', label: '' }]);
    expect(mood.month).toBe('2026-11');
  });

  it('écarte ce qui est mal formé', () => {
    const tracker = readTracker(
      {
        kind: 'zzz',
        month: '2026-13',
        rows: [
          { id: 'a', label: 'Sport' },
          { id: 'a', label: 'doublon' },
          { label: 'sans id' },
          null,
        ],
        marks: {
          a: { '2026-11-02': 1, '2026-11-03': 4, nope: 1, '2026-11-04': 0 },
          ghost: { '2026-11-02': 1 },
        },
      },
      now,
    );
    expect(tracker.kind).toBe('habit');
    expect(tracker.month).toBe('2026-11');
    expect(tracker.rows).toEqual([{ id: 'a', label: 'Sport' }]);
    expect(tracker.marks).toEqual({ a: { '2026-11-02': 1 } });
  });

  it('cocher, décocher, peindre une plage (même donnée au stylet et au clavier)', () => {
    let t = readTracker({ kind: 'habit', month: '2026-11', rows: [{ id: 'a', label: '' }] });
    t = withCells(t, 'a', ['2026-11-01', '2026-11-02', '2026-11-03'], 1);
    expect(rowCount(t, 'a')).toBe(3);
    t = withCells(t, 'a', ['2026-11-02'], nextValue('habit', cellValue(t, 'a', '2026-11-02')));
    expect(cellValue(t, 'a', '2026-11-02')).toBe(0);
    t = withCells(t, 'a', ['2026-11-01', '2026-11-03'], 0);
    expect(t.marks).toEqual({});
    expect(withCells(t, 'inconnue', ['2026-11-01'], 1)).toBe(t);
  });

  it('l’humeur passe d’un niveau au suivant, puis se vide ; moyenne du mois', () => {
    expect([0, 1, 4, 5].map((v) => nextValue('mood', v))).toEqual([1, 2, 5, 0]);
    let t = newTracker('mood', now);
    t = withCells(t, 'mood', ['2026-11-01'], 4);
    t = withCells(t, 'mood', ['2026-11-02'], 9);
    t = withCells(t, 'mood', ['2026-10-31'], 1);
    expect(cellValue(t, 'mood', '2026-11-02')).toBe(5);
    expect(moodAverage(t, 'mood')).toBe(4.5);
    expect(withoutRow(t, 'mood')).toBe(t);
    expect(withRow(t)).toBe(t);
  });

  it('changer de mois garde les cases ; lignes ajoutées, renommées, retirées', () => {
    let t = readTracker({ kind: 'reading', month: '2026-12', rows: [{ id: 'b', label: '' }] });
    t = withCells(t, 'b', ['2026-12-31'], 1);
    t = withMonth(t, 1);
    expect(t.month).toBe('2027-01');
    expect(rowCount(t, 'b')).toBe(0);
    t = withMonth(t, -1);
    expect(rowCount(t, 'b')).toBe(1);
    t = renamedRow(withRow(t, 'Le Horla'), 'b', 'Les Misérables');
    expect(t.rows.map((r) => r.label)).toEqual(['Les Misérables', 'Le Horla']);
    t = withoutRow(t, 'b');
    expect(t.rows).toHaveLength(1);
    expect(t.marks).toEqual({});
  });

  it('jours du mois et déplacement au clavier', () => {
    expect(monthDays('2028-02')).toHaveLength(29);
    expect(monthDays('2026-11').at(-1)).toBe('2026-11-30');
    expect(moveCell({ row: 0, col: 0 }, 'ArrowLeft', 3, 30)).toEqual({ row: 0, col: 0 });
    expect(moveCell({ row: 0, col: 5 }, 'ArrowDown', 3, 30)).toEqual({ row: 1, col: 5 });
    expect(moveCell({ row: 2, col: 5 }, 'ArrowDown', 3, 30)).toEqual({ row: 2, col: 5 });
    expect(moveCell({ row: 1, col: 5 }, 'End', 3, 30)).toEqual({ row: 1, col: 29 });
    expect(moveCell({ row: 1, col: 5 }, 'x', 3, 30)).toBeNull();
  });

  it('export en tableau', () => {
    let t = readTracker({
      kind: 'habit',
      month: '2026-02',
      rows: [
        { id: 'a', label: 'Eau' },
        { id: 'b', label: '' },
      ],
    });
    t = withCells(t, 'a', ['2026-02-01', '2026-02-28'], 1);
    const table = trackerTable(t, { row: 'Habitude', total: 'Total', untitled: 'Sans titre' });
    expect(table.headers).toHaveLength(30);
    expect(table.rows[0][1]).toBe('✓');
    expect(table.rows[0][2]).toBe('');
    expect(table.rows[0].at(-1)).toBe('2/28');
    expect(table.rows[1][0]).toBe('Sans titre');
    const mood = withCells(newTracker('mood', now), 'mood', ['2026-11-01'], 3);
    expect(trackerTable(mood, { row: '', total: '', untitled: '' }).rows[0].slice(1, 3)).toEqual([
      '3',
      '',
    ]);
  });
});

describe('export du bloc de suivi (#115)', () => {
  it('devient un titre et un tableau', async () => {
    const { docBlocks } = await import('@/features/export/prosemirror');
    const tracker = withCells(
      readTracker({
        kind: 'habit',
        title: 'Routine',
        month: '2026-11',
        rows: [{ id: 'a', label: 'Eau' }],
      }),
      'a',
      ['2026-11-02'],
      1,
    );
    const blocks = docBlocks({
      type: 'doc',
      content: [{ type: 'tracker', attrs: { ...tracker } }],
    });
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'dataTable']);
    expect(JSON.stringify(blocks[0])).toContain('Routine · ');
    const table = blocks[1].attrs?.table as { headers: string[]; rows: string[][] };
    expect(table.rows[0].slice(0, 3)).toEqual(['Eau', '', '✓']);
  });
});
