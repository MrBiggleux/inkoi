import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tabKey } from '@/features/tabs/model';
import type { PageSummary } from '@/lib/types';

vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: { getSetting: async () => null, setSetting: async () => undefined },
}));

const { useWorkspace } = await import('./workspace');
const { useTabs } = await import('./tabs');
const { useUiStore } = await import('./ui');
const { openRow, openRowAsPage, openRowInDrawer, openRowInTab } = await import('./rowTarget');

const summary = (id: string): PageSummary =>
  ({ id, kind: 'database', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const tabs = () => useTabs.getState().tabs.map(tabKey);
const shown = () => {
  const { currentId, currentRowId } = useWorkspace.getState();
  return currentId && tabKey({ pageId: currentId, rowId: currentRowId });
};
const drawer = () => useUiStore.getState().openRow;

beforeEach(async () => {
  useTabs.setState({ tabs: [], closed: [], ready: false });
  useUiStore.setState({ openRow: null });
  useWorkspace.setState({ pages: ['a', 'b'].map(summary), currentId: 'a', currentRowId: null });
  await useTabs.getState().load();
});

describe('trois façons d’ouvrir une ligne (ADR 0021 §4)', () => {
  it('en volet : sa base s’affiche, la ligne par-dessus', () => {
    openRowInDrawer('b', 'r');
    expect(shown()).toBe('b');
    expect(drawer()).toEqual({ pageId: 'b', rowId: 'r' });
    expect(tabs()).toEqual(['b']);
  });

  it('en pleine page : à la place de la base dans son onglet, le volet fermé', () => {
    openRowInDrawer('a', 'r');
    openRowAsPage('a', 'r');
    expect(shown()).toBe('a/r');
    expect(drawer()).toBeNull();
    expect(tabs()).toEqual(['a/r']);
  });

  it('dans un onglet : à droite de celui de la base, le volet fermé', () => {
    openRowInDrawer('a', 'r');
    openRowInTab('a', 'r');
    expect(shown()).toBe('a/r');
    expect(drawer()).toBeNull();
    expect(tabs()).toEqual(['a', 'a/r']);
  });

  it('le volet ouvert sur une autre base n’est pas touché', () => {
    useUiStore.getState().setOpenRow({ pageId: 'b', rowId: 'x' });
    openRowInTab('a', 'r');
    expect(drawer()).toEqual({ pageId: 'b', rowId: 'x' });
  });

  it('depuis la recherche ou l’agenda : en volet, sauf si la ligne a déjà son onglet', () => {
    openRow('b', 'r');
    expect(shown()).toBe('b');
    expect(drawer()).toEqual({ pageId: 'b', rowId: 'r' });
    // La ligne passe dans un onglet, puis on la retrouve par la recherche depuis une autre page.
    openRowInTab('b', 'r');
    useTabs.getState().openInNewTab('a');
    expect(tabs()).toEqual(['b', 'b/r', 'a']);
    openRow('b', 'r');
    expect(shown()).toBe('b/r');
    expect(drawer()).toBeNull();
    expect(tabs()).toEqual(['b', 'b/r', 'a']);
  });
});
