import { describe, expect, it } from 'vitest';
import type { PageSummary } from '@/lib/types';
import {
  dropPlace,
  dropZone,
  expandAll,
  expandedByDefault,
  keyMovePlace,
  rowRange,
  topLevelSelection,
  typeAhead,
  visibleRows,
  type TreeRow,
} from './tree';

const page = (id: string, parentId: string | null, position: number): PageSummary =>
  ({
    id,
    parentId,
    position,
    title: id.toUpperCase(),
    icon: null,
    kind: 'document',
    updatedAt: '',
  }) as PageSummary;

// a ─ a1, a2 ; b ; c ─ c1
const PAGES = [
  page('a', null, 1),
  page('b', null, 2),
  page('c', null, 3),
  page('a2', 'a', 2),
  page('a1', 'a', 1),
  page('c1', 'c', 1),
];
const all = () => true;
const rowOf = (rows: TreeRow[], id: string) => rows.find((r) => r.page.id === id)!;

describe('arbre des pages', () => {
  it('lignes visibles dans l’ordre, avec profondeur et rang', () => {
    const rows = visibleRows(PAGES, all);
    expect(rows.map((r) => r.page.id)).toEqual(['a', 'a1', 'a2', 'b', 'c', 'c1']);
    expect(rowOf(rows, 'a2')).toMatchObject({ depth: 1, index: 2, count: 2 });
    // Repliée : ses sous-pages disparaissent.
    const folded = visibleRows(PAGES, (p) => p.id !== 'a');
    expect(folded.map((r) => r.page.id)).toEqual(['a', 'b', 'c', 'c1']);
    expect(rowOf(folded, 'a')).toMatchObject({ hasChildren: true, expanded: false });
    expect(expandedByDefault(PAGES[0], 0)).toBe(true);
  });

  it('zone de dépôt selon la hauteur dans la ligne', () => {
    expect(dropZone(2, 30)).toBe('before');
    expect(dropZone(15, 30)).toBe('inside');
    expect(dropZone(28, 30)).toBe('after');
  });

  it('destination d’un dépôt', () => {
    const rows = visibleRows(PAGES, all);
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'a1'), 'before')).toEqual({
      parentId: 'a',
      beforeId: 'a1',
    });
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'c1'), 'inside')).toEqual({
      parentId: 'c1',
      beforeId: null,
    });
    // Après une page dépliée : en tête de ses sous-pages.
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'a'), 'after')).toEqual({
      parentId: 'a',
      beforeId: 'a1',
    });
    // Après la dernière sœur : à la fin.
    expect(dropPlace(PAGES, 'a1', rowOf(rows, 'c'), 'before')).toEqual({
      parentId: null,
      beforeId: 'c',
    });
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'a2'), 'after')).toEqual({
      parentId: 'a',
      beforeId: null,
    });
  });

  it('refuse un dépôt sur soi, dans sa descendance ou sans effet', () => {
    const rows = visibleRows(PAGES, all);
    expect(dropPlace(PAGES, 'a', rowOf(rows, 'a'), 'inside')).toBeNull();
    expect(dropPlace(PAGES, 'a', rowOf(rows, 'a1'), 'inside')).toBeNull();
    expect(dropPlace(PAGES, 'a', rowOf(rows, 'a2'), 'before')).toBeNull();
    // b est déjà juste avant c.
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'c'), 'before')).toBeNull();
    expect(dropPlace(PAGES, 'b', rowOf(rows, 'b'), 'before')).toBeNull();
  });

  it('déplacements au clavier', () => {
    expect(keyMovePlace(PAGES, 'b', 'up')).toEqual({ parentId: null, beforeId: 'a' });
    expect(keyMovePlace(PAGES, 'b', 'down')).toEqual({ parentId: null, beforeId: null });
    expect(keyMovePlace(PAGES, 'a', 'down')).toEqual({ parentId: null, beforeId: 'c' });
    expect(keyMovePlace(PAGES, 'a', 'up')).toBeNull();
    expect(keyMovePlace(PAGES, 'c', 'down')).toBeNull();
    expect(keyMovePlace(PAGES, 'b', 'indent')).toEqual({ parentId: 'a', beforeId: null });
    expect(keyMovePlace(PAGES, 'a', 'indent')).toBeNull();
    expect(keyMovePlace(PAGES, 'a1', 'outdent')).toEqual({ parentId: null, beforeId: 'b' });
    expect(keyMovePlace(PAGES, 'b', 'outdent')).toBeNull();
  });

  it('recherche à la frappe, sans accents et en boucle', () => {
    const rows = visibleRows(PAGES, all);
    const title = (p: PageSummary) => (p.id === 'c1' ? 'Élan' : p.title);
    expect(typeAhead(rows, 0, 'b', title)).toBe(3);
    expect(typeAhead(rows, 0, 'el', title)).toBe(5);
    expect(typeAhead(rows, 5, 'a', title)).toBe(0);
    expect(typeAhead(rows, 0, 'z', title)).toBe(-1);
    // Règle commune du repli (#520) : « oe » pour « œ », une espace pour une apostrophe.
    const special = (p: PageSummary) =>
      p.id === 'b' ? 'Œuvres' : p.id === 'c1' ? 'L’été' : p.title;
    expect(typeAhead(rows, 0, 'oeu', special)).toBe(3);
    expect(typeAhead(rows, 0, 'l et', special)).toBe(5);
    expect(typeAhead(rows, 0, "l'ét", special)).toBe(5);
  });
});

describe('sélection et menu de l’arbre (E1.1)', () => {
  it('pages à traiter : ordre de l’arbre, sans les descendantes d’une page choisie', () => {
    const ids = new Set(['c1', 'a1', 'a', 'b']);
    expect(topLevelSelection(PAGES, ids).map((p) => p.id)).toEqual(['a', 'b', 'c1']);
  });

  it('plage de lignes visibles dans les deux sens', () => {
    const rows = visibleRows(PAGES, all);
    expect(rowRange(rows, 'a2', 'c')).toEqual(['a2', 'b', 'c']);
    expect(rowRange(rows, 'c', 'a2')).toEqual(['a2', 'b', 'c']);
    expect(rowRange(rows, 'absente', 'b')).toEqual(['b']);
  });

  it('tout déplier ou replier : seulement les pages qui ont des enfants', () => {
    expect([...expandAll(PAGES, null, false)]).toEqual([
      ['a', false],
      ['c', false],
    ]);
    expect([...expandAll(PAGES, 'c', true)]).toEqual([['c', true]]);
    expect([...expandAll(PAGES, 'b', true)]).toEqual([]);
  });
});
