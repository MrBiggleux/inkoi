import { describe, expect, it } from 'vitest';
import type { DatabaseContent, View } from './model';
import {
  addProperty,
  addRow,
  addView,
  createDatabase,
  setCell,
  timelineDefaults,
  updateProperty,
} from './ops';
import {
  durationOf,
  isoWeek,
  progressOf,
  scheduleRow,
  shiftDate,
  shiftRow,
  spanOf,
  timelineItems,
  visibleRange,
} from './timeline';

/** Base avec « Début », « Fin » et « Avancement » (pourcentage), et une vue Chronologie. */
function plan() {
  let db: DatabaseContent = createDatabase();
  const [start, end] = (() => {
    const [a, s] = addProperty(db, 'date', 'Début');
    const [b, e] = addProperty(a, 'date', 'Fin');
    db = b;
    return [s, e];
  })();
  let progress;
  [db, progress] = addProperty(db, 'number', 'Avancement');
  db = updateProperty(db, progress.id, { numberFormat: 'percent' });
  const rows: [string, string | null, string | null, number | null][] = [
    ['Cadrage', '2026-11-02', '2026-11-06', 1],
    ['Développement', '2026-11-09T09:00', '2026-11-20T18:00', 0.4],
    ['Recette', null, null, null],
    ['Livraison', '2026-11-27', null, null],
  ];
  const ids: string[] = [];
  for (const [name, s, e, p] of rows) {
    const [next, row] = addRow(db, {
      [db.properties[0].id]: name,
      ...(s && { [start.id]: s }),
      ...(e && { [end.id]: e }),
      ...(p !== null && { [progress.id]: p }),
    });
    db = next;
    ids.push(row.id);
  }
  db = addView(db, 'timeline');
  const view = db.views.at(-1)!;
  return { db, view, ids, start, end, progress };
}

const cell = (db: DatabaseContent, rowId: string, propertyId: string) =>
  db.rows.find((r) => r.id === rowId)!.cells[propertyId];

describe('vue Chronologie', () => {
  it('nouvelle vue : début, fin et avancement trouvés par leur nom', () => {
    const { view, start, end, progress } = plan();
    expect(view).toMatchObject({
      type: 'timeline',
      dateProperty: start.id,
      endProperty: end.id,
      progressProperty: progress.id,
      scale: 'week',
    });
    // Une seule date : pas de fin, chaque tâche est un jalon.
    expect(timelineDefaults(createDatabase()).endProperty).toBeUndefined();
  });

  it('périodes, durées et jalons', () => {
    const { db, view, ids } = plan();
    const [cadrage, dev, recette, livraison] = ids.map((id) => db.rows.find((r) => r.id === id)!);
    expect(durationOf(spanOf(cadrage, view)!)).toBe(5);
    expect(durationOf(spanOf(dev, view)!)).toBe(12);
    expect(spanOf(recette, view)).toBeNull();
    expect(spanOf(livraison, view)).toMatchObject({ milestone: true });
    expect(durationOf(spanOf(livraison, view)!)).toBe(0);
  });

  it('déplacer garde la durée et l’heure ; étirer ne croise jamais les bornes', () => {
    const { db, view, ids, start, end } = plan();
    const dev = ids[1];
    const moved = shiftRow(db, view, dev, 3, 'move');
    expect(cell(moved, dev, start.id)).toBe('2026-11-12T09:00');
    expect(cell(moved, dev, end.id)).toBe('2026-11-23T18:00');
    // Le début ne dépasse pas la fin, ni la fin le début.
    expect(cell(shiftRow(db, view, dev, 30, 'start'), dev, start.id)).toBe('2026-11-20T09:00');
    expect(cell(shiftRow(db, view, dev, -30, 'end'), dev, end.id)).toBe('2026-11-09T18:00');
    expect(cell(shiftRow(db, view, dev, 2, 'end'), dev, end.id)).toBe('2026-11-22T18:00');
    // Jalon sans fin : on peut lui donner une fin en l'étirant.
    const milestone = shiftRow(db, view, ids[3], 2, 'end');
    expect(cell(milestone, ids[3], end.id)).toBe('2026-11-29');
    // Sans propriété de fin, seul le déplacement est permis.
    const noEnd: View = { ...view, endProperty: undefined };
    expect(shiftRow(db, noEnd, dev, 2, 'end')).toBe(db);
    expect(shiftRow(db, view, dev, 0, 'move')).toBe(db);
  });

  it('planifier une tâche sans date', () => {
    const { db, view, ids, start, end } = plan();
    const next = scheduleRow(db, view, ids[2], new Date(2026, 10, 30));
    expect([cell(next, ids[2], start.id), cell(next, ids[2], end.id)]).toEqual([
      '2026-11-30',
      '2026-12-02',
    ]);
  });

  it('avancement : pourcentage, nombre sur 100, sinon statut terminé', () => {
    const { db, ids, progress } = plan();
    const row = (id: string) => db.rows.find((r) => r.id === id)!;
    const percent = db.properties.find((p) => p.id === progress.id);
    expect(progressOf(db, row(ids[1]), percent)).toBe(0.4);
    const over100 = setCell(db, ids[1], progress.id, 75);
    const plain = { ...percent!, numberFormat: 'number' as const };
    expect(
      progressOf(
        over100,
        over100.rows.find((r) => r.id === ids[1])!,
        plain,
      ),
    ).toBe(0.75);
    expect(progressOf(db, row(ids[2]), percent)).toBe(0);
    const status = db.properties.find((p) => p.name === 'Statut')!;
    const done = setCell(db, ids[2], status.id, status.options!.find((o) => o.done)!.id);
    expect(
      progressOf(
        done,
        done.rows.find((r) => r.id === ids[2])!,
        percent,
      ),
    ).toBe(1);
  });

  it('lignes triées par début, regroupées avec une barre récapitulative', () => {
    const { db, view, ids } = plan();
    const items = timelineItems(db, view, db.rows);
    expect(items.map((i) => (i.kind === 'row' ? i.row.id : i.kind))).toEqual([
      ids[0],
      ids[1],
      ids[3],
      ids[2],
    ]);
    const status = db.properties.find((p) => p.name === 'Statut')!;
    const grouped = timelineItems(db, { ...view, groupBy: status.id }, db.rows);
    expect(grouped[0]).toMatchObject({ kind: 'group', option: null, count: 4 });
    const summary = grouped[0].kind === 'group' ? grouped[0].span : null;
    expect(summary?.start).toEqual(new Date(2026, 10, 2));
    expect(summary?.end).toEqual(new Date(2026, 10, 27));
  });

  it('plage affichée : commence un lundi et couvre aujourd’hui et toutes les tâches', () => {
    const { db, view } = plan();
    const spans = db.rows.flatMap((r) => spanOf(r, view) ?? []);
    const range = visibleRange(spans, new Date(2026, 9, 15), 'week');
    expect(range.start.getDay()).toBe(1);
    expect(range.start <= new Date(2026, 9, 15)).toBe(true);
    const last = new Date(range.start);
    last.setDate(last.getDate() + range.days);
    expect(last > new Date(2026, 10, 27)).toBe(true);
  });

  it('dates et semaines', () => {
    expect(shiftDate('2026-10-24T08:30', 2)).toBe('2026-10-26T08:30');
    // Changement d'heure (25 octobre 2026) : toujours des jours entiers.
    expect(shiftDate('2026-10-24', 1)).toBe('2026-10-25');
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(isoWeek(new Date(2026, 0, 1))).toBe(1);
    expect(isoWeek(new Date(2026, 10, 16))).toBe(47);
    expect(isoWeek(new Date(2027, 0, 1))).toBe(53);
  });
});
