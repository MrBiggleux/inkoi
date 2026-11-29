import { describe, expect, it } from 'vitest';
import {
  groupCells,
  groupKey,
  groupProperty,
  groupRowKey,
  NO_GROUP,
  shownGroups,
  tableItems,
  toggleGroup,
  viewGroups,
  type TableItem,
} from './groups';
import type { DatabaseContent, Property, Row, View } from './model';
import { addRow, visibleRows } from './ops';

// Base « Animes » : une saison (sélection), des plateformes (étiquettes), un studio (texte), une
// note (nombre), « vu » (case à cocher) et une date, qui ne se regroupe pas.
const title: Property = { id: 'n', name: 'Nom', type: 'title' };
const season: Property = {
  id: 's',
  name: 'Saison',
  type: 'select',
  // Ordre des options, voulu différent de l'ordre alphabétique.
  options: [
    { id: 'win', name: 'Hiver', color: 'blue' },
    { id: 'spr', name: 'Printemps', color: 'green' },
    { id: 'aut', name: 'Automne', color: 'orange' },
  ],
};
const platforms: Property = {
  id: 'p',
  name: 'Plateforme',
  type: 'multiSelect',
  options: [
    { id: 'cr', name: 'Crunchyroll', color: 'orange' },
    { id: 'nf', name: 'Netflix', color: 'red' },
  ],
};
const studio: Property = { id: 'st', name: 'Studio', type: 'text' };
const score: Property = { id: 'sc', name: 'Note', type: 'number' };
const seen: Property = { id: 'v', name: 'Vu', type: 'checkbox' };
const aired: Property = { id: 'd', name: 'Sortie', type: 'date' };

const r = (id: string, cells: Row['cells']): Row => ({ id, cells, createdAt: '', updatedAt: '' });
const rows = [
  r('1', { n: 'Frieren', s: 'aut', p: ['cr', 'nf'], st: 'Madhouse', sc: 10, v: true }),
  r('2', { n: 'Dandadan', s: 'aut', p: ['nf'], st: 'Science SARU', sc: 8 }),
  r('3', { n: 'Solo Leveling', s: 'win', p: ['cr'], st: 'A-1 Pictures', sc: 7, v: true }),
  r('4', { n: 'Kaiju n° 8', s: 'spr', p: [], st: 'Production I.G', sc: 8 }),
  r('5', { n: 'Sans saison', s: null, p: ['cr'], st: '', sc: null }),
];
const table = (patch: Partial<View> = {}): View => ({
  id: 'v1',
  name: 'Tableau',
  type: 'table',
  ...patch,
});
const base = (view: View): DatabaseContent => ({
  properties: [title, season, platforms, studio, score, seen, aired],
  rows,
  views: [view],
  activeViewId: view.id,
});
/** Groupes du tableau : lignes visibles de la vue (filtres, tris), puis regroupement. */
const grouped = (view: View, db = base(view)) => viewGroups(db, view, visibleRows(db, view));
const names = (groups: ReturnType<typeof viewGroups>['groups']) =>
  groups.map((g) => [g.option?.name ?? null, g.rows.map((x) => x.id)]);
const shape = (items: TableItem[]) =>
  items.map((i) => (i.kind === 'row' ? i.row.id : i.kind === 'group' ? `[${i.count}]` : '+'));

describe('groupes d’une vue (tableau, galerie, liste, blog)', () => {
  it('sans regroupement : un seul groupe sans titre, les lignes telles quelles', () => {
    const view = table();
    const visible = visibleRows(base(view), view);
    const { property, groups } = viewGroups(base(view), view, visible);
    expect(property).toBeNull();
    expect(groups).toEqual([{ option: null, rows: visible }]);
    expect(groups[0].rows).toBe(visible);
  });

  it('propriété supprimée ou qui ne se regroupe pas : aucun regroupement', () => {
    expect(groupProperty(base(table()), table({ groupBy: 'absente' }))).toBeUndefined();
    expect(grouped(table({ groupBy: 'absente' })).property).toBeNull();
    expect(grouped(table({ groupBy: aired.id })).property).toBeNull();
    expect(grouped(table({ groupBy: season.id })).property).toBe(season);
  });

  it('sélection : groupes dans l’ordre des options, « Sans … » en tête s’il a des lignes', () => {
    expect(names(grouped(table({ groupBy: season.id })).groups)).toEqual([
      [null, ['5']],
      ['Hiver', ['3']],
      ['Printemps', ['4']],
      ['Automne', ['1', '2']],
    ]);
    // Toutes les lignes ont une saison : pas de groupe « Sans saison ».
    const view = table({ groupBy: season.id });
    const db = { ...base(view), rows: rows.slice(0, 4) };
    expect(names(grouped(view, db).groups).map(([name]) => name)).toEqual([
      'Hiver',
      'Printemps',
      'Automne',
    ]);
  });

  it('étiquettes : une ligne dans chacun de ses groupes, dans l’ordre des options', () => {
    expect(names(grouped(table({ groupBy: platforms.id })).groups)).toEqual([
      [null, ['4']],
      ['Crunchyroll', ['1', '3', '5']],
      ['Netflix', ['1', '2']],
    ]);
  });

  it('texte, nombre et case à cocher : groupes calculés, dans leur ordre naturel', () => {
    expect(names(grouped(table({ groupBy: studio.id })).groups).map(([name]) => name)).toEqual([
      null,
      'A-1 Pictures',
      'Madhouse',
      'Production I.G',
      'Science SARU',
    ]);
    expect(names(grouped(table({ groupBy: score.id })).groups)).toEqual([
      [null, ['5']],
      ['7', ['3']],
      ['8', ['2', '4']],
      ['10', ['1']],
    ]);
    expect(names(grouped(table({ groupBy: seen.id })).groups)).toEqual([
      ['Coché', ['1', '3']],
      ['Non coché', ['2', '4', '5']],
    ]);
  });

  it('groupes vides : gardés (pour y créer une ligne), masqués sur demande', () => {
    const filter = [
      { id: 'f', propertyId: season.id, operator: 'equals' as const, value: 'Automne' },
    ];
    // Le filtre s'applique avant le regroupement : les autres saisons sont vides.
    expect(names(grouped(table({ groupBy: season.id, filters: filter })).groups)).toEqual([
      ['Hiver', []],
      ['Printemps', []],
      ['Automne', ['1', '2']],
    ]);
    expect(
      names(grouped(table({ groupBy: season.id, filters: filter, hideEmptyGroups: true })).groups),
    ).toEqual([['Automne', ['1', '2']]]);
    const view = table({ groupBy: season.id });
    expect(shownGroups(base(view), [], season, true)).toEqual([]);
  });

  it('recherche et filtres avant le regroupement : le compte de chaque groupe les suit', () => {
    const view = table({ groupBy: platforms.id });
    const db = base(view);
    const found = viewGroups(db, view, visibleRows(db, view, 'madhouse'));
    expect(names(found.groups)).toEqual([
      ['Crunchyroll', ['1']],
      ['Netflix', ['1']],
    ]);
  });

  it('tri à l’intérieur de chaque groupe, sans changer l’ordre des groupes', () => {
    const byScore = table({
      groupBy: platforms.id,
      sorts: [{ propertyId: score.id, direction: 'asc' }],
    });
    expect(names(grouped(byScore).groups)).toEqual([
      [null, ['4']],
      // Note croissante, la ligne sans note en dernier.
      ['Crunchyroll', ['3', '1', '5']],
      ['Netflix', ['2', '1']],
    ]);
    const byName = table({ groupBy: season.id, sorts: [{ propertyId: 'n', direction: 'desc' }] });
    expect(names(grouped(byName).groups)).toEqual([
      [null, ['5']],
      ['Hiver', ['3']],
      ['Printemps', ['4']],
      ['Automne', ['1', '2']],
    ]);
  });
});

describe('tableau regroupé : éléments à faire défiler', () => {
  it('en-tête, lignes puis « Nouvelle ligne » de chaque groupe', () => {
    const { groups } = grouped(table({ groupBy: season.id }));
    const items = tableItems(groups, new Set());
    expect(shape(items)).toEqual(['[1]', '5', '+', '[1]', '3', '+', '[1]', '4', '+', '[2]', '1', '2', '+']); // prettier-ignore
    expect(items[0]).toMatchObject({ kind: 'group', option: null, open: true });
    expect(items.at(-1)).toMatchObject({ kind: 'add', option: { id: 'aut' } });
  });

  it('groupe replié : son en-tête seul, avec son compte', () => {
    const { groups } = grouped(table({ groupBy: season.id }));
    const items = tableItems(groups, new Set(['aut', NO_GROUP]));
    expect(shape(items)).toEqual(['[1]', '[1]', '3', '+', '[1]', '4', '+', '[2]']);
    expect(items.filter((i) => i.kind === 'group').map((i) => i.open)).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });

  it('une clé par élément : la ligne à deux étiquettes en a une par groupe', () => {
    const { groups } = grouped(table({ groupBy: platforms.id }));
    const items = tableItems(groups, new Set());
    const keys = items.map((i) => i.key);
    expect(new Set(keys).size).toBe(keys.length);
    const twice = items.filter((i) => i.kind === 'row' && i.row.id === '1');
    expect(twice.map((i) => i.key)).toEqual([
      groupRowKey(platforms.options![0], '1'),
      groupRowKey(platforms.options![1], '1'),
    ]);
    // Clés stables : replier un groupe ne change pas celles des autres.
    const folded = tableItems(groups, new Set(['cr'])).map((i) => i.key);
    expect(folded.every((key) => keys.includes(key))).toBe(true);
  });

  it('groupe vide déplié : son en-tête et « Nouvelle ligne »', () => {
    const view = table({ groupBy: season.id });
    const groups = shownGroups(base(view), [], season);
    expect(shape(tableItems(groups, new Set()))).toEqual(['[0]', '+', '[0]', '+', '[0]', '+']);
  });
});

describe('groupes repliés et ligne créée dans un groupe', () => {
  it('replier puis déplier, sous l’identifiant de l’option (« none » : sans valeur)', () => {
    const view = table({ groupBy: season.id });
    let db = toggleGroup(base(view), view.id, groupKey(season.options![0]));
    db = toggleGroup(db, view.id, groupKey(null));
    expect(db.views[0].collapsed).toEqual(['win', 'none']);
    db = toggleGroup(db, view.id, 'win');
    expect(db.views[0].collapsed).toEqual(['none']);
    // Vue inconnue : rien ne change.
    expect(toggleGroup(db, 'autre', 'win')).toBe(db);
  });

  it('une ligne créée dans un groupe reçoit sa valeur', () => {
    expect(groupCells(season, season.options![2])).toEqual({ s: 'aut' });
    expect(groupCells(platforms, platforms.options![1])).toEqual({ p: ['nf'] });
    // « Sans … » et tableau non regroupé : aucune valeur.
    expect(groupCells(season, null)).toEqual({});
    expect(groupCells(null, null)).toEqual({});
  });

  it('valeur relue des groupes calculés : texte, nombre, case à cocher', () => {
    const option = (property: Property, name: string) =>
      grouped(table({ groupBy: property.id })).groups.find((g) => g.option?.name === name)!.option;
    expect(groupCells(studio, option(studio, 'Madhouse'))).toEqual({ st: 'Madhouse' });
    expect(groupCells(score, option(score, '8'))).toEqual({ sc: 8 });
    expect(groupCells(seen, option(seen, 'Coché'))).toEqual({ v: true });
    expect(groupCells(seen, option(seen, 'Non coché'))).toEqual({ v: false });
  });

  it('la ligne créée apparaît dans son groupe, sous la clé attendue', () => {
    const view = table({ groupBy: platforms.id });
    const netflix = platforms.options![1];
    const [db, row] = addRow(base(view), groupCells(platforms, netflix));
    const items = tableItems(grouped(view, db).groups, new Set());
    const index = items.findIndex((i) => i.key === groupRowKey(netflix, row.id));
    // Dernière ligne du groupe, juste avant son « Nouvelle ligne ».
    expect(items[index]).toMatchObject({ kind: 'row', row: { id: row.id } });
    expect(items[index + 1]).toMatchObject({ kind: 'add', option: netflix });
    expect(items.filter((i) => i.kind === 'row' && i.row.id === row.id)).toHaveLength(1);
  });
});
