import { describe, expect, it } from 'vitest';
import {
  closeOthers,
  closeRight,
  closeTab,
  cycle,
  moveTab,
  navigate,
  neighbour,
  prune,
  readActiveRow,
  readTabs,
  sameTarget,
  syncRows,
  tabKey,
  targetOf,
  togglePin,
  type Tab,
} from './model';

/** Onglets en clair : `a` une page, `a/r` la ligne `r` de la base `a`, `*` un onglet épinglé. */
const ids = (tabs: Tab[]) => tabs.map((t) => (t.pinned ? `${tabKey(t)}*` : tabKey(t))).join(' ');
const tabs = (spec: string): Tab[] =>
  spec.split(' ').map((s) => {
    const pinned = s.endsWith('*');
    const { pageId, rowId } = targetOf(pinned ? s.slice(0, -1) : s);
    return { pageId, ...(rowId ? { rowId } : {}), ...(pinned ? { pinned } : {}) };
  });
const at = targetOf;

describe('onglets (#292)', () => {
  it('ouvrir une page remplace l’onglet courant, sauf épinglé ou nouvel onglet', () => {
    expect(ids(navigate(tabs('a b'), at('a'), at('c')))).toBe('c b');
    expect(ids(navigate(tabs('a b'), at('a'), at('c'), true))).toBe('a c b');
    expect(ids(navigate(tabs('a* b'), at('a'), at('c')))).toBe('a* c b');
    expect(ids(navigate(tabs('a b'), at('a'), at('b')))).toBe('a b');
    expect(ids(navigate([], null, at('a')))).toBe('a');
  });

  it('un nouvel onglet ne se glisse jamais parmi les épinglés', () => {
    expect(ids(navigate(tabs('a* b* c'), null, at('d'), true))).toBe('a* b* c d');
    expect(ids(navigate(tabs('a* b* c'), at('a'), at('d'), true))).toBe('a* b* d c');
  });

  it('fermer active la voisine de droite, sinon de gauche', () => {
    expect(neighbour(tabs('a b c'), 'b')).toEqual({ pageId: 'c' });
    expect(neighbour(tabs('a b c'), 'c')).toEqual({ pageId: 'b' });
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
    expect(cycle(tabs('a b c'), 'c', 1)).toEqual({ pageId: 'a' });
    expect(cycle(tabs('a b c'), 'a', -1)).toEqual({ pageId: 'c' });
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

describe('onglet d’une ligne de base (ADR 0021 §4)', () => {
  it('une ligne se désigne par sa base et son identifiant', () => {
    expect(tabKey({ pageId: 'a' })).toBe('a');
    expect(tabKey({ pageId: 'a', rowId: null })).toBe('a');
    expect(tabKey({ pageId: 'a', rowId: 'r' })).toBe('a/r');
    // L'identifiant d'une ligne peut porter une barre : seule la première sépare.
    expect(targetOf('a/r/1')).toEqual({ pageId: 'a', rowId: 'r/1' });
    expect(sameTarget({ pageId: 'a' }, { pageId: 'a', rowId: null })).toBe(true);
    expect(sameTarget({ pageId: 'a', rowId: 'r' }, { pageId: 'a' })).toBe(false);
    // Le même identifiant dans deux bases : deux lignes.
    expect(sameTarget({ pageId: 'a', rowId: 'r' }, { pageId: 'b', rowId: 'r' })).toBe(false);
  });

  it('ouvrir une ligne en pleine page remplace la base dans son onglet, et le fil d’Ariane y ramène', () => {
    expect(ids(navigate(tabs('a b'), at('a'), at('a/r')))).toBe('a/r b');
    expect(ids(navigate(tabs('a/r b'), at('a/r'), at('a')))).toBe('a b');
    // Ligne suivante : à la place de la précédente.
    expect(ids(navigate(tabs('a/r b'), at('a/r'), at('a/s')))).toBe('a/s b');
  });

  it('ouvrir une ligne dans un onglet garde celui de sa base, à sa gauche', () => {
    expect(ids(navigate(tabs('a b'), at('a'), at('a/r'), true))).toBe('a a/r b');
    // Déjà ouverte : son onglet est gardé, rien n'est ajouté.
    expect(ids(navigate(tabs('a a/r b'), at('b'), at('a/r'), true))).toBe('a a/r b');
    // Depuis un onglet épinglé : toujours un nouvel onglet.
    expect(ids(navigate(tabs('a* b'), at('a'), at('a/r')))).toBe('a* a/r b');
  });

  it('fermer l’onglet de la base ne ferme pas celui de ses lignes', () => {
    expect(ids(closeTab(tabs('a a/r a/s b'), 'a'))).toBe('a/r a/s b');
    expect(ids(closeTab(tabs('a a/r a/s b'), 'a/r'))).toBe('a a/s b');
    expect(neighbour(tabs('a a/r b'), 'a')).toEqual({ pageId: 'a', rowId: 'r' });
  });

  it('l’onglet d’une ligne part avec sa base mise à la corbeille', () => {
    expect(ids(prune(tabs('a a/r b b/r'), (id) => id !== 'a'))).toBe('b b/r');
  });

  it('se déplace, s’épingle et se parcourt comme un autre', () => {
    expect(ids(moveTab(tabs('a a/r b'), 'a/r', 0))).toBe('a/r a b');
    expect(ids(togglePin(tabs('a a/r b'), 'a/r'))).toBe('a/r* a b');
    expect(cycle(tabs('a a/r b'), 'a', 1)).toEqual({ pageId: 'a', rowId: 'r' });
    // Le libellé suit l'onglet épinglé puis détaché.
    const labelled: Tab[] = [{ pageId: 'a', rowId: 'r', title: 'Potager', icon: '🌱' }];
    expect(togglePin(labelled, 'a/r')).toEqual([{ ...labelled[0], pinned: true }]);
    expect(togglePin(togglePin(labelled, 'a/r'), 'a/r')).toEqual(labelled);
  });

  it('prend le titre et l’icône de la ligne, et se ferme si elle a disparu', () => {
    const rows: Record<string, { title: string; icon?: string }> = {
      r: { title: 'Potager', icon: '🌱' },
      s: { title: 'Courses' },
    };
    const label = (rowId: string) => rows[rowId] ?? null;
    const open = tabs('a a/r a/s a/t b/r');
    const synced = syncRows(open, 'a', label);
    expect(synced).toEqual([
      { pageId: 'a' },
      { pageId: 'a', rowId: 'r', title: 'Potager', icon: '🌱' },
      { pageId: 'a', rowId: 's', title: 'Courses' },
      // La ligne `t` n'existe plus : son onglet est retiré. Celui de l'autre base n'est pas lu.
      { pageId: 'b', rowId: 'r' },
    ]);
    // Rien n'a changé : le même tableau, pour ne rien redessiner ni réenregistrer.
    expect(syncRows(synced, 'a', label)).toBe(synced);
    // L'icône retirée de la ligne quitte l'onglet.
    rows.r = { title: 'Potager' };
    expect(syncRows(synced, 'a', label)[1]).toEqual({ pageId: 'a', rowId: 'r', title: 'Potager' });
  });

  it('se relit avec son libellé, et l’onglet d’une version d’avant se relit tel quel', () => {
    // Forme d'avant le lot R1.2 : `{ pageId }`, sans ligne.
    expect(readTabs({ tabs: [{ pageId: 'a' }, { pageId: 'b', pinned: true }] })).toEqual([
      { pageId: 'b', pinned: true },
      { pageId: 'a' },
    ]);
    expect(
      readTabs({
        tabs: [
          { pageId: 'a' },
          { pageId: 'a', rowId: 'r', title: 'Potager', icon: '🌱' },
          { pageId: 'a', rowId: 's', pinned: true },
          // Doublon, ligne sans base, valeurs d'un autre type : écartés.
          { pageId: 'a', rowId: 'r', title: 'Autre' },
          { rowId: 'x' },
          { pageId: 'a', rowId: 7, title: 4 },
        ],
      }),
    ).toEqual([
      { pageId: 'a', rowId: 's', pinned: true },
      { pageId: 'a' },
      { pageId: 'a', rowId: 'r', title: 'Potager', icon: '🌱' },
    ]);
  });

  it('retrouve au lancement la ligne affichée, si c’est une ligne de la page rouverte', () => {
    const saved = { tabs: [], active: { pageId: 'a', rowId: 'r' } };
    expect(readActiveRow(saved, 'a')).toBe('r');
    // La dernière page ouverte est une autre : la ligne notée n'est pas la sienne.
    expect(readActiveRow(saved, 'b')).toBeNull();
    expect(readActiveRow({ tabs: [] }, 'a')).toBeNull();
    expect(readActiveRow({ active: { pageId: 'a' } }, 'a')).toBeNull();
    expect(readActiveRow(null, 'a')).toBeNull();
  });
});
