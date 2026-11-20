import { describe, expect, it } from 'vitest';
import { boardSections } from './board';
import type { Property, Row } from './model';

const status: Property = {
  id: 's',
  name: 'Note',
  type: 'select',
  options: [
    { id: 'a', name: '★', color: 'yellow' },
    { id: 'b', name: '★★', color: 'orange' },
  ],
};
const kind: Property = {
  id: 'k',
  name: 'Type',
  type: 'select',
  options: [
    { id: 'm', name: 'Maison', color: 'blue' },
    { id: 'v', name: 'Voyage', color: 'green' },
  ],
};
const row = (id: string, s: string | null, k: string | null): Row => ({
  id,
  cells: { s, k },
  createdAt: '',
  updatedAt: '',
});

describe('kanban groupé (#301)', () => {
  it('répartit les cartes par section puis par colonne, « Sans … » en dernier', () => {
    const rows = [row('1', 'a', 'm'), row('2', 'b', 'v'), row('3', 'a', null), row('4', 'b', 'm')];
    const columns = status.options!.map((option) => ({
      option,
      rows: rows.filter((r) => r.cells.s === option.id),
    }));
    const sections = boardSections(columns, kind);
    expect(sections.map((s) => s.option?.id ?? null)).toEqual(['m', 'v', null]);
    expect(sections.map((s) => s.count)).toEqual([2, 1, 1]);
    expect(sections[0].cells.map((c) => c.map((r) => r.id))).toEqual([['1'], ['4']]);
    expect(sections[2].cells.map((c) => c.map((r) => r.id))).toEqual([['3'], []]);
  });

  it('garde les sections vides des options, pour y déposer des cartes', () => {
    const columns = [{ option: status.options![0], rows: [row('1', 'a', 'm')] }];
    const sections = boardSections(columns, kind);
    expect(sections.map((s) => [s.option?.id, s.count])).toEqual([
      ['m', 1],
      ['v', 0],
    ]);
  });
});
