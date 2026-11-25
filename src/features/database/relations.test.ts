import { afterEach, describe, expect, it } from 'vitest';
import type { DatabaseContent, Property, View } from './model';
import {
  addProperty,
  addRow,
  addView,
  createDatabase,
  retargetRelation,
  setCell,
  timelineDefaults,
  updateProperty,
  updateView,
  visibleRows,
} from './ops';
import {
  clearRelatedDatabases,
  linkedRows,
  relationTitles,
  setRelatedDatabase,
  toggleRelation,
} from './relations';
import { dependencyLinks, rescheduleSuccessors, spanOf, timelineItems } from './timeline';
import { cellText, cellValue, titleProperty } from './values';

afterEach(() => clearRelatedDatabases());

/** Base « Tâches » : titre et heures estimées, avec quelques lignes. */
function tasks() {
  let db: DatabaseContent = createDatabase();
  db = { ...db, rows: [] };
  let hours: Property;
  let done: Property;
  [db, hours] = addProperty(db, 'number', 'Heures');
  [db, done] = addProperty(db, 'checkbox', 'Faite');
  const title = titleProperty(db);
  const ids: string[] = [];
  for (const [name, h, d] of [
    ['Maquettes', 6, true],
    ['Intégration', 10, false],
    ['Recette', 4, false],
  ] as const) {
    [db] = addRow(db, { [title.id]: name, [hours.id]: h, [done.id]: d });
    ids.push(db.rows[db.rows.length - 1].id);
  }
  return { db, hours, done, ids };
}

/** Base « Projets » liée aux tâches, avec un cumul. */
function projects(fn: 'count' | 'sum' | 'average' | 'min' | 'max', propertyId?: string) {
  let db: DatabaseContent = { ...createDatabase(), rows: [] };
  let relation: Property;
  let rollup: Property;
  [db, relation] = addProperty(db, 'relation', 'Tâches', { relation: { databaseId: 'tasks' } });
  [db, rollup] = addProperty(db, 'rollup', 'Cumul', {
    rollup: { relationId: relation.id, propertyId, fn },
  });
  [db] = addRow(db, { [titleProperty(db).id]: 'Site' });
  return { db, relation, rollup, row: db.rows[0] };
}

describe('relations', () => {
  it('lignes liées, titres, ajout et retrait', () => {
    const base = tasks();
    setRelatedDatabase('tasks', base.db);
    const p = projects('count');
    let db = setCell(p.db, p.row.id, p.relation.id, [base.ids[0], 'disparue', base.ids[2]]);
    const row = db.rows[0];
    expect(linkedRows(db, p.relation, row.cells[p.relation.id]).map((r) => r.id)).toEqual([
      base.ids[0],
      base.ids[2],
    ]);
    expect(relationTitles(db, p.relation, row.cells[p.relation.id])).toEqual([
      'Maquettes',
      'Recette',
    ]);
    expect(cellText(db, row, p.relation)).toBe('Maquettes, Recette');
    expect(toggleRelation(row.cells[p.relation.id], base.ids[0])).toEqual([
      'disparue',
      base.ids[2],
    ]);
    expect(toggleRelation(null, 'x')).toEqual(['x']);
    // Recherche et filtre « contient » sur le titre des lignes liées.
    const view = db.views[0];
    expect(visibleRows(db, view, 'recette')).toHaveLength(1);
    // Changer de base vide les cellules et ramène le cumul au comptage.
    db = retargetRelation(db, p.relation.id, 'autre');
    expect(db.rows[0].cells[p.relation.id]).toEqual([]);
    expect(db.properties.find((x) => x.id === p.rollup.id)?.rollup).toEqual({
      relationId: p.relation.id,
      fn: 'count',
    });
  });

  it('cumuls : nombre, somme, moyenne, min, max ; cases cochées comptées', () => {
    const base = tasks();
    setRelatedDatabase('tasks', base.db);
    const value = (fn: 'count' | 'sum' | 'average' | 'min' | 'max', propertyId?: string) => {
      const p = projects(fn, propertyId);
      const db = setCell(p.db, p.row.id, p.relation.id, base.ids);
      return cellValue(db, db.rows[0], p.rollup);
    };
    expect(value('count')).toBe(3);
    expect(value('sum', base.hours.id)).toBe(20);
    expect(value('average', base.hours.id)).toBeCloseTo(20 / 3);
    expect(value('min', base.hours.id)).toBe(4);
    expect(value('max', base.hours.id)).toBe(10);
    expect(value('sum', base.done.id)).toBe(1);
    // Sans ligne liée : somme nulle, moyenne vide.
    const empty = projects('average', base.hours.id);
    expect(cellValue(empty.db, empty.row, empty.rollup)).toBeNull();
    // Base liée pas encore chargée : rien n'est inventé.
    clearRelatedDatabases();
    expect(value('count')).toBeNull();
  });

  it('tri sur un cumul et changement de type', () => {
    const base = tasks();
    setRelatedDatabase('tasks', base.db);
    const p = projects('sum', base.hours.id);
    let [db] = addRow(p.db, { [titleProperty(p.db).id]: 'Appli' });
    db = setCell(db, db.rows[0].id, p.relation.id, [base.ids[2]]);
    db = setCell(db, db.rows[1].id, p.relation.id, [base.ids[1]]);
    const view = {
      ...db.views[0],
      sorts: [{ propertyId: p.rollup.id, direction: 'desc' as const }],
    };
    expect(visibleRows(db, view).map((r) => cellText(db, r, titleProperty(db)))).toEqual([
      'Appli',
      'Site',
    ]);
    // Une relation devenue texte garde le texte de ses titres ; un texte devenu relation est vide.
    const asText = updateProperty(db, p.relation.id, { type: 'text' });
    expect(asText.rows[0].cells[p.relation.id]).toBe('Recette');
    expect(
      updateProperty(asText, p.relation.id, { type: 'relation' }).rows[0].cells[p.relation.id],
    ).toEqual([]);
  });
});

describe('dépendances dans la chronologie', () => {
  function plan() {
    let db: DatabaseContent = { ...createDatabase(), rows: [] };
    let start: Property;
    let end: Property;
    let after: Property;
    [db, start] = addProperty(db, 'date', 'Début');
    [db, end] = addProperty(db, 'date', 'Fin');
    [db, after] = addProperty(db, 'relation', 'Dépend de', { relation: {} });
    const title = titleProperty(db);
    for (const [name, s, e] of [
      ['Cadrage', '2026-11-02', '2026-11-06'],
      ['Développement', '2026-11-09', '2026-11-20'],
      ['Recette', '2026-11-23', '2026-11-25'],
      ['Livraison', '2026-11-26', '2026-11-26'],
    ]) {
      [db] = addRow(db, { [title.id]: name, [start.id]: s, [end.id]: e });
    }
    const [a, b, c, d] = db.rows.map((r) => r.id);
    db = setCell(db, b, after.id, [a]);
    db = setCell(db, c, after.id, [b]);
    db = setCell(db, d, after.id, [c, b]);
    db = addView(db, 'timeline');
    let view: View = db.views[db.views.length - 1];
    db = updateView(db, view.id, { ...timelineDefaults(db), dependency: after.id });
    view = db.views.find((v) => v.id === view.id)!;
    return { db, view, after, ids: [a, b, c, d] };
  }

  it('flèches entre tâches datées, conflit quand la suivante commence trop tôt', () => {
    const { db, view, after, ids } = plan();
    const items = timelineItems(db, view, db.rows);
    const links = dependencyLinks(items, after.id);
    expect(links).toHaveLength(4);
    expect(links.every((l) => !l.conflict)).toBe(true);
    const late = setCell(db, ids[2], view.dateProperty!, '2026-11-20');
    const conflicts = dependencyLinks(timelineItems(late, view, late.rows), after.id).filter(
      (l) => l.conflict,
    );
    expect(conflicts).toHaveLength(1);
  });

  it('allonger une tâche décale les suivantes, en cascade, sans rien avancer', () => {
    const { db, view, after, ids } = plan();
    // Le développement finit 3 jours plus tard.
    const longer = setCell(db, ids[1], view.endProperty!, '2026-11-23');
    const next = rescheduleSuccessors(longer, view, ids[1], after.id);
    const span = (id: string) => {
      const s = spanOf(
        next.rows.find((r) => r.id === id)!,
        view,
      )!;
      return [s.start.getDate(), s.end.getDate()];
    };
    expect(span(ids[2])).toEqual([24, 26]);
    expect(span(ids[3])).toEqual([27, 27]);
    expect(span(ids[0])).toEqual([2, 6]);
    // Raccourcir ne ramène rien en arrière.
    const shorter = setCell(db, ids[1], view.endProperty!, '2026-11-13');
    expect(rescheduleSuccessors(shorter, view, ids[1], after.id)).toBe(shorter);
    // Une boucle (A dépend de D) s'arrête.
    const loop = setCell(longer, ids[0], after.id, [ids[3]]);
    expect(() => rescheduleSuccessors(loop, view, ids[1], after.id)).not.toThrow();
  });
});
