import { describe, expect, it } from 'vitest';
import {
  addOption,
  addProperty,
  addRow,
  aggregate,
  createDatabase,
  duplicateView,
  moveView,
  databaseFromCsv,
  deleteOption,
  deleteProperty,
  groupRows,
  moveRow,
  parseCsv,
  setCell,
  updateProperty,
  visibleRows,
} from './ops';
import { cellText } from './values';

function sample() {
  let db = createDatabase();
  const [title, status, tags, due] = db.properties;
  let price;
  [db, price] = addProperty(db, 'number', 'Prix');
  const rows: [string, number, string, string][] = [
    ['Pommes', 3, status.options![0].id, '2026-10-22'],
    ['Bananes', 12.5, status.options![2].id, '2026-10-20'],
    ['Cerises', 7, status.options![1].id, ''],
  ];
  for (const [name, p, s, d] of rows) {
    db = addRow(db, { [title.id]: name, [price.id]: p, [status.id]: s, [due.id]: d || null })[0];
  }
  return { db, title, status, tags, due, price };
}

describe('vues', () => {
  it('filtre, cherche et trie', () => {
    const { db, title, price } = sample();
    const view = { id: 'v', name: '', type: 'table' as const };
    expect(
      visibleRows(db, {
        ...view,
        filters: [{ id: 'f', propertyId: price.id, operator: 'greater', value: '5' }],
      }).length,
    ).toBe(2);
    expect(visibleRows(db, view, 'cer').map((r) => r.cells[title.id])).toEqual(['Cerises']);
    const sorted = visibleRows(db, {
      ...view,
      sorts: [{ propertyId: price.id, direction: 'desc' }],
    });
    expect(sorted.map((r) => r.cells[title.id])).toEqual(['Bananes', 'Cerises', 'Pommes']);
  });

  it("trie les statuts dans l'ordre des colonnes et les dates vides en dernier", () => {
    const { db, title, status, due } = sample();
    const view = { id: 'v', name: '', type: 'table' as const };
    expect(
      visibleRows(db, { ...view, sorts: [{ propertyId: status.id, direction: 'asc' }] }).map(
        (r) => r.cells[title.id],
      ),
    ).toEqual(['Pommes', 'Cerises', 'Bananes']);
    expect(
      visibleRows(db, { ...view, sorts: [{ propertyId: due.id, direction: 'asc' }] }).map(
        (r) => r.cells[title.id],
      ),
    ).toEqual(['Bananes', 'Pommes', 'Cerises']);
  });

  it('regroupe par option pour le kanban', () => {
    const { db, status } = sample();
    const groups = groupRows(db.rows, status);
    expect(groups.map((g) => g.rows.length)).toEqual([0, 1, 1, 1]);
  });

  it('calcule les agrégats', () => {
    const { db, price, due } = sample();
    expect(aggregate(db, db.rows, price, 'sum')).toBe(22.5);
    expect(aggregate(db, db.rows, price, 'average')).toBe(7.5);
    expect(aggregate(db, db.rows, due, 'filled')).toBe(2);
  });
});

describe('modifications', () => {
  it('déplace une carte dans une autre colonne', () => {
    const { db, status } = sample();
    const [first, second] = db.rows;
    const moved = moveRow(db, second.id, first.id, {
      propertyId: status.id,
      value: status.options![0].id,
    });
    expect(moved.rows[0].id).toBe(second.id);
    expect(moved.rows[0].cells[status.id]).toBe(status.options![0].id);
  });

  it('déplace une carte dans une autre case du kanban groupé (#301)', () => {
    const { db, status, price } = sample();
    const [first, , third] = db.rows;
    const moved = moveRow(db, first.id, null, [
      { propertyId: status.id, value: status.options![2].id },
      { propertyId: price.id, value: 42 },
    ]);
    expect(moved.rows.at(-1)!.id).toBe(first.id);
    expect(moved.rows.at(-1)!.cells[status.id]).toBe(status.options![2].id);
    expect(moved.rows.at(-1)!.cells[price.id]).toBe(42);
    expect(moved.rows.at(-2)!.id).toBe(third.id);
  });

  it('supprime une option et nettoie les cellules', () => {
    let { db, tags } = sample();
    let urgent;
    [db, urgent] = addOption(db, tags.id, 'Urgent');
    db = setCell(db, db.rows[0].id, tags.id, [urgent.id]);
    db = deleteOption(db, tags.id, urgent.id);
    expect(db.rows[0].cells[tags.id]).toEqual([]);
  });

  it("convertit les valeurs lors d'un changement de type", () => {
    const { db, title } = sample();
    let [withText, text] = addProperty(db, 'text', 'Catégorie');
    withText = setCell(withText, withText.rows[0].id, text.id, 'Fruit, Rouge');
    const converted = updateProperty(withText, text.id, { type: 'multiSelect' });
    const property = converted.properties.find((p) => p.id === text.id)!;
    expect(property.options!.map((o) => o.name)).toEqual(['Fruit', 'Rouge']);
    expect(cellText(converted, converted.rows[0], property)).toBe('Fruit, Rouge');
    expect(converted.rows[0].cells[title.id]).toBe('Pommes');
  });

  it('ne supprime jamais la propriété titre', () => {
    const { db, title, price } = sample();
    expect(deleteProperty(db, title.id).properties).toHaveLength(db.properties.length);
    expect(deleteProperty(db, price.id).properties).toHaveLength(db.properties.length - 1);
  });

  it('calcule les formules par ligne', () => {
    let { db, price } = sample();
    let total;
    [db, total] = addProperty(db, 'formula', 'TTC');
    db = updateProperty(db, total.id, {
      formula: 'ARRONDI(prop("Prix") * 1,2; 2)'.replace('1,2', '1.2'),
    });
    const property = db.properties.find((p) => p.id === total.id)!;
    expect(cellText(db, db.rows[1], property)).toBe('15');
    expect(price.name).toBe('Prix');
  });
});

describe('CSV', () => {
  it('lit les guillemets et détecte le séparateur', () => {
    expect(parseCsv('a;b\n"x;y";"dit ""oui"""\n')).toEqual([
      ['a', 'b'],
      ['x;y', 'dit "oui"'],
    ]);
    expect(parseCsv('a,b\r\n1,2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('crée une base et reconnaît les colonnes numériques', () => {
    const db = databaseFromCsv('Produit;Prix;Note\nPomme;3,5;bon\nPoire;2;\n');
    expect(db.properties.map((p) => p.type)).toEqual(['title', 'number', 'text']);
    expect(db.rows[0].cells[db.properties[1].id]).toBe(3.5);
  });
});

describe('onglets des vues', () => {
  const base = () => {
    const db = createDatabase();
    return { ...db, views: db.views.map((v, i) => ({ ...v, name: `V${i}` })) };
  };
  it('déplacer une vue (bornes respectées)', () => {
    const db = base();
    const [a, b, c] = db.views.map((v) => v.id);
    expect(moveView(db, c, 0).views.map((v) => v.id)).toEqual([c, a, b]);
    expect(moveView(db, a, 9).views.map((v) => v.id)).toEqual([b, c, a]);
    expect(moveView(db, a, 0)).toBe(db);
  });
  it('dupliquer une vue : copie juste après, ouverte', () => {
    const db = base();
    const next = duplicateView(
      {
        ...db,
        views: [
          { ...db.views[0], filters: [{ id: 'f', propertyId: 'x', operator: 'isEmpty' }] },
          ...db.views.slice(1),
        ],
      },
      db.views[0].id,
    );
    expect(next.views).toHaveLength(4);
    expect(next.views[1].name).toContain('V0');
    expect(next.views[1].filters).toHaveLength(1);
    expect(next.views[1].id).not.toBe(db.views[0].id);
    expect(next.activeViewId).toBe(next.views[1].id);
  });
});
