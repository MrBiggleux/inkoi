import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSummary } from '@/lib/types';

// Réglages en mémoire à la place du moteur.
const settings = new Map<string, unknown>();
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));

const { useWorkspace } = await import('./workspace');
const { useTabs } = await import('./tabs');

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const ids = () => useTabs.getState().tabs.map((t) => (t.pinned ? `${t.pageId}*` : t.pageId));

describe('onglets enregistrés (#292)', () => {
  beforeEach(() => {
    settings.clear();
    useTabs.setState({ tabs: [], closed: [], ready: false });
    useWorkspace.setState({ pages: ['a', 'b', 'c'].map(summary), currentId: 'b' });
  });

  it('reprend les onglets au démarrage, sans les pages disparues, avec la page courante', async () => {
    settings.set('ui.tabs', { tabs: [{ pageId: 'a', pinned: true }, { pageId: 'zz' }] });
    await useTabs.getState().load();
    expect(ids()).toEqual(['a*', 'b']);
  });

  it('suit les ouvertures et ferme l’onglet d’une page supprimée', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['b', 'c']);
    expect(useWorkspace.getState().currentId).toBe('c');
    useWorkspace.setState({ pages: ['a', 'b'].map(summary) });
    expect(ids()).toEqual(['b']);
  });

  it('fermer l’onglet actif affiche sa voisine, et se rouvre', async () => {
    await useTabs.getState().load();
    useTabs.getState().openInNewTab('a');
    useTabs.getState().openInNewTab('c');
    expect(ids()).toEqual(['b', 'a', 'c']);
    useWorkspace.getState().open('a');
    useTabs.getState().close('a');
    expect(ids()).toEqual(['b', 'c']);
    expect(useWorkspace.getState().currentId).toBe('c');
    useTabs.getState().reopen();
    expect(ids()).toEqual(['b', 'c', 'a']);
    expect(useWorkspace.getState().currentId).toBe('a');
  });
});
