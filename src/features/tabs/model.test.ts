import { describe, expect, it } from 'vitest';
import {
  closeOthers,
  closeRight,
  cycle,
  moveTab,
  navigate,
  neighbour,
  prune,
  readTabs,
  togglePin,
  type Tab,
} from './model';

const ids = (tabs: Tab[]) => tabs.map((t) => (t.pinned ? `${t.pageId}*` : t.pageId)).join(' ');
const tabs = (spec: string): Tab[] =>
  spec
    .split(' ')
    .map((s) => (s.endsWith('*') ? { pageId: s.slice(0, -1), pinned: true } : { pageId: s }));

describe('onglets (#292)', () => {
  it('ouvrir une page remplace l’onglet courant, sauf épinglé ou nouvel onglet', () => {
    expect(ids(navigate(tabs('a b'), 'a', 'c'))).toBe('c b');
    expect(ids(navigate(tabs('a b'), 'a', 'c', true))).toBe('a c b');
    expect(ids(navigate(tabs('a* b'), 'a', 'c'))).toBe('a* c b');
    expect(ids(navigate(tabs('a b'), 'a', 'b'))).toBe('a b');
    expect(ids(navigate([], null, 'a'))).toBe('a');
  });

  it('un nouvel onglet ne se glisse jamais parmi les épinglés', () => {
    expect(ids(navigate(tabs('a* b* c'), null, 'd', true))).toBe('a* b* c d');
    expect(ids(navigate(tabs('a* b* c'), 'a', 'd', true))).toBe('a* b* d c');
  });

  it('fermer active la voisine de droite, sinon de gauche', () => {
    expect(neighbour(tabs('a b c'), 'b')).toBe('c');
    expect(neighbour(tabs('a b c'), 'c')).toBe('b');
    expect(neighbour(tabs('a'), 'a')).toBeNull();
    expect(ids(closeOthers(tabs('a* b c d'), 'c'))).toBe('a* c');
    expect(ids(closeRight(tabs('a b c d'), 'b'))).toBe('a b');
  });

  it('déplacer et épingler gardent les épinglés en tête', () => {
    expect(ids(moveTab(tabs('a b c'), 'a', 2))).toBe('b c a');
    expect(ids(moveTab(tabs('a* b c'), 'c', 0))).toBe('a* c b');
    expect(ids(moveTab(tabs('a* b* c'), 'a', 5))).toBe('b* a* c');
    expect(ids(togglePin(tabs('a b c'), 'c'))).toBe('c* a b');
    expect(ids(togglePin(tabs('a* b* c'), 'a'))).toBe('b* a c');
  });

  it('retire les pages disparues et parcourt en boucle', () => {
    expect(ids(prune(tabs('a b c'), (id) => id !== 'b'))).toBe('a c');
    expect(cycle(tabs('a b c'), 'c', 1)).toBe('a');
    expect(cycle(tabs('a b c'), 'a', -1)).toBe('c');
  });

  it('lit un réglage abîmé sans échouer', () => {
    expect(readTabs(null)).toEqual([]);
    expect(
      ids(
        readTabs({
          tabs: [{ pageId: 'a' }, { pageId: 'b', pinned: true }, { pageId: 'a' }, 3, null],
        }),
      ),
    ).toBe('b* a');
  });
});
