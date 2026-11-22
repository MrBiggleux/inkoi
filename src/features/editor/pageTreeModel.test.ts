import { describe, expect, it } from 'vitest';
import type { PageSummary } from '@/lib/types';
import { countItems, expandPageTrees, pageTreeOf, readPageTree, rootIdOf } from './pageTreeModel';

const page = (id: string, parentId: string | null, position: number): PageSummary =>
  ({
    id,
    parentId,
    position,
    title: id.toUpperCase(),
    icon: null,
    kind: 'document',
  }) as PageSummary;

// a ─ a2, a1 ─ a1x ; b
const PAGES = [
  page('b', null, 2),
  page('a', null, 1),
  page('a2', 'a', 2),
  page('a1', 'a', 1),
  page('a1x', 'a1', 1),
];
const ids = (items: ReturnType<typeof pageTreeOf>): unknown =>
  items.map((i) => (i.children.length ? [i.page.id, ids(i.children)] : i.page.id));

describe('sommaire des pages (E1.2)', () => {
  it('attributs lus avec leurs valeurs par défaut', () => {
    expect(readPageTree(undefined)).toEqual({ root: 'self', depth: 2 });
    expect(readPageTree({ root: 'p1', depth: 0 })).toEqual({ root: 'p1', depth: 0 });
    expect(readPageTree({ root: '', depth: 9 })).toEqual({ root: 'self', depth: 2 });
  });

  it('branche dans l’ordre de l’arbre, limitée en profondeur', () => {
    expect(ids(pageTreeOf(PAGES, 'a', 1))).toEqual(['a1', 'a2']);
    expect(ids(pageTreeOf(PAGES, 'a', 0))).toEqual([['a1', ['a1x']], 'a2']);
    expect(ids(pageTreeOf(PAGES, null, 2))).toEqual([['a', ['a1', 'a2']], 'b']);
    const [a1] = pageTreeOf(PAGES, 'a', 1);
    expect(a1.hasChildren).toBe(true);
    expect(countItems(pageTreeOf(PAGES, null, 0))).toBe(5);
  });

  it('racine : la page du bloc, tout l’espace, une page choisie ou disparue', () => {
    expect(rootIdOf('self', 'a', PAGES)).toBe('a');
    expect(rootIdOf('all', 'a', PAGES)).toBeNull();
    expect(rootIdOf('a1', 'b', PAGES)).toBe('a1');
    expect(rootIdOf('supprimee', 'a', PAGES)).toBeUndefined();
  });

  it('un cycle (base abîmée) ne boucle pas', () => {
    const cycle = [page('x', 'y', 1), page('y', 'x', 1)];
    expect(countItems(pageTreeOf(cycle, 'x', 0))).toBe(2);
  });

  it('exports : le bloc devient une liste imbriquée des titres', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Avant' }] },
        { type: 'pageTree', attrs: { root: 'self', depth: 0 } },
      ],
    };
    const out = expandPageTrees(doc, PAGES, 'a', 'Sans titre') as typeof doc;
    expect(out.content[1].type).toBe('bulletList');
    expect(JSON.stringify(out)).toContain('"A1X"');
    const plain = { type: 'doc', content: [{ type: 'paragraph' }] };
    expect(expandPageTrees(plain, PAGES, 'a', '')).toBe(plain);
  });
});
