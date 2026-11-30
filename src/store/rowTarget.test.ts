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
const { openAgendaItem } = await import('./agenda');
const { openBlock, openSearchHit, useSearchTarget } = await import('./searchTarget');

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

  it('ouvrir une ligne ailleurs ferme le volet, quelle que soit sa base', () => {
    // Volet d'une vue de la base `b`, intégrée à la page affichée.
    useUiStore.getState().setOpenRow({ pageId: 'b', rowId: 'x' });
    openRowInTab('a', 'r');
    expect(drawer()).toBeNull();
  });

  it('quitter la page ferme le volet : il ne se rouvre pas au retour', () => {
    openRowInDrawer('a', 'r');
    // Rouvrir la page où l'on est déjà (son onglet, son entrée dans l'arbre) ne le ferme pas.
    useWorkspace.getState().open('a');
    expect(drawer()).toEqual({ pageId: 'a', rowId: 'r' });
    // Une autre page (onglet ou arbre, cliquables volet ouvert) : le volet n'est plus noté ouvert,
    // ni pour le retour sur la base, ni pour un document qui l'intègre.
    useWorkspace.getState().open('b');
    expect(drawer()).toBeNull();
    useWorkspace.getState().open('a');
    expect(drawer()).toBeNull();
  });

  it('écrit ce qui attendait avant de changer de page', async () => {
    const { usePendingEdit } = await import('@/lib/hooks');
    const { renderHook } = await import('./testHooks');
    const commit = vi.fn();
    const unmount = renderHook(() => usePendingEdit(commit));
    // Même page, même ligne : rien à écrire.
    useWorkspace.getState().open('a');
    expect(commit).not.toHaveBeenCalled();
    useWorkspace.getState().open('b');
    expect(commit).toHaveBeenCalledTimes(1);
    // De la base à l'une de ses lignes aussi.
    useWorkspace.getState().open('b', 'r');
    expect(commit).toHaveBeenCalledTimes(2);
    unmount();
    useWorkspace.getState().open('a');
    expect(commit).toHaveBeenCalledTimes(2);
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

  it('Ctrl / ⌘ + clic depuis la recherche ou l’agenda : la ligne dans un nouvel onglet (#518)', () => {
    openRow('b', 'r', true);
    expect(shown()).toBe('b/r');
    expect(drawer()).toBeNull();
    expect(tabs()).toEqual(['a', 'b/r']);
    // Déjà en onglet : il est montré, sans doublon.
    useWorkspace.getState().open('a');
    openRow('b', 'r', true);
    expect(tabs()).toEqual(['a', 'b/r']);
    expect(shown()).toBe('b/r');
  });

  it('une tâche du panneau Tâches dans un nouvel onglet : sa ligne sur la case, ou son document', () => {
    useWorkspace.setState({ pages: ['a', 'b', 'c'].map(summary) });
    openAgendaItem({ pageId: 'b', rowId: 'n1', propertyId: 'task', sourceRow: 'r' }, true);
    expect(shown()).toBe('b/r');
    expect(useSearchTarget.getState().rowTarget).toEqual({ pageId: 'b', rowId: 'r', nodeId: 'n1' });
    openAgendaItem({ pageId: 'c', rowId: 'x', propertyId: 'task' }, true);
    expect(tabs()).toEqual(['a', 'b/r', 'c']);
    expect(shown()).toBe('c');
    // Un clic simple, comme avant : la page dans l'onglet courant, ou dans le sien si elle en a un.
    openAgendaItem({ pageId: 'a', rowId: 'x', propertyId: 'mention' });
    expect(shown()).toBe('a');
    expect(tabs()).toEqual(['a', 'b/r', 'c']);
  });

  it('un résultat de recherche ou un bloc cité dans un nouvel onglet, sur l’endroit trouvé', () => {
    useWorkspace.setState({ pages: ['a', 'b', 'c'].map(summary) });
    openSearchHit({ pageId: 'c', spaceId: 's', block: 'b2', snippet: '' }, true);
    expect(tabs()).toEqual(['a', 'c']);
    expect(shown()).toBe('c');
    expect(useSearchTarget.getState().target).toEqual({ pageId: 'c', index: 2 });
    openBlock('b', 'bloc', true);
    expect(tabs()).toEqual(['a', 'c', 'b']);
    expect(useSearchTarget.getState().target).toEqual({ pageId: 'b', blockId: 'bloc' });
    openSearchHit({ pageId: 'b', spaceId: 's', block: 'r:r1', snippet: '' }, true);
    expect(tabs()).toEqual(['a', 'c', 'b', 'b/r1']);
    expect(shown()).toBe('b/r1');
    // Sans le geste, comme avant : à la place de l'onglet courant.
    openBlock('c', 'autre');
    expect(shown()).toBe('c');
    expect(tabs()).toEqual(['a', 'c', 'b', 'b/r1']);
  });
});
