import { describe, expect, it } from 'vitest';
import { boardSections } from './board';
import { groupsOf, groupValue, movedValue } from './groups';
import type { DatabaseContent, Property, Row } from './model';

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
const db = { properties: [status, kind], rows: [], views: [] } as DatabaseContent;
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
    const sections = boardSections(db, columns, kind);
    expect(sections.map((s) => s.option?.id ?? null)).toEqual(['m', 'v', null]);
    expect(sections.map((s) => s.count)).toEqual([2, 1, 1]);
    expect(sections[0].cells.map((c) => c.map((r) => r.id))).toEqual([['1'], ['4']]);
    expect(sections[2].cells.map((c) => c.map((r) => r.id))).toEqual([['3'], []]);
  });

  it('garde les sections vides des options, pour y déposer des cartes', () => {
    const columns = [{ option: status.options![0], rows: [row('1', 'a', 'm')] }];
    const sections = boardSections(db, columns, kind);
    expect(sections.map((s) => [s.option?.id, s.count])).toEqual([
      ['m', 1],
      ['v', 0],
    ]);
  });
});

describe('groupes sur toute propriété (Notion)', () => {
  const tags: Property = {
    id: 't',
    name: 'Plateformes',
    type: 'multiSelect',
    options: [
      { id: 'pc', name: 'PC', color: 'blue' },
      { id: 'ps', name: 'PS5', color: 'purple' },
    ],
  };
  const owned: Property = { id: 'o', name: 'Possédé', type: 'checkbox' };
  const url: Property = { id: 'u', name: 'URL', type: 'url' };
  const base = { properties: [tags, owned, url], rows: [], views: [] } as DatabaseContent;
  const r = (id: string, cells: Row['cells']): Row => ({ id, cells, createdAt: '', updatedAt: '' });
  const rows = [
    r('1', { t: ['pc', 'ps'], o: true, u: 'https://b.fr' }),
    r('2', { t: ['ps'], u: 'https://a.fr' }),
    r('3', { t: [], o: false }),
  ];
  const ids = (groups: ReturnType<typeof groupsOf>) =>
    groups.map((g) => [g.option?.name ?? null, g.rows.map((x) => x.id)]);

  it('étiquettes : une ligne dans chacun de ses groupes', () => {
    expect(ids(groupsOf(base, rows, tags))).toEqual([
      [null, ['3']],
      ['PC', ['1']],
      ['PS5', ['1', '2']],
    ]);
  });

  it('case à cocher, puis texte trié, valeur relue pour une nouvelle carte', () => {
    const checks = groupsOf(base, rows, owned);
    expect(ids(checks)).toEqual([
      [null, []],
      ['Coché', ['1']],
      ['Non coché', ['2', '3']],
    ]);
    expect(groupValue(owned, checks[1].option!.id)).toBe(true);
    const links = groupsOf(base, rows, url);
    expect(ids(links)).toEqual([
      [null, ['3']],
      ['https://a.fr', ['2']],
      ['https://b.fr', ['1']],
    ]);
    expect(groupValue(url, links[1].option!.id)).toBe('https://a.fr');
  });

  it('déplacer une étiquette remplace celle du groupe quitté', () => {
    expect(movedValue(tags, ['pc', 'ps'], 'pc', null)).toEqual(['ps']);
    expect(movedValue(tags, ['ps'], null, 'pc')).toEqual(['ps', 'pc']);
    expect(movedValue(owned, true, 'true', 'false')).toBe(false);
  });

  it('sections vides masquées sur demande', () => {
    const columns = [{ option: status.options![0], rows: [row('1', 'a', 'm')] }];
    expect(boardSections(db, columns, kind, true).map((s) => s.option?.id)).toEqual(['m']);
  });
});
