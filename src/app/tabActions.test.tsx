// Raccourcis des onglets (#292, #518) : Ctrl + T ouvre l'onglet neuf, Ctrl + W ferme l'onglet
// affiché, l'onglet neuf compris.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabKey } from '@/features/tabs/model';
import type { PageSummary } from '@/lib/types';

vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: { getSetting: async () => null, setSetting: async () => undefined },
}));

// jsdom n'a pas `matchMedia`, que lisent l'Accueil et la Bibliothèque (écran étroit).
window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;

const { useTabs } = await import('@/store/tabs');
const { useUiStore } = await import('@/store/ui');
const { useWorkspace } = await import('@/store/workspace');
const { useTabShortcuts } = await import('./tabActions');

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const ids = () => useTabs.getState().tabs.map(tabKey);
const press = (init: KeyboardEventInit) =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, ...init })));

function Shortcuts() {
  useTabShortcuts();
  return null;
}

let unmount: () => void;
beforeEach(async () => {
  useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
  useUiStore.setState({ view: 'page' });
  useWorkspace.setState({ pages: ['a', 'b'].map(summary), currentId: 'a', currentRowId: null });
  await useTabs.getState().load();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(<Shortcuts />));
  unmount = () => act(() => root.unmount());
});
afterEach(() => unmount());

describe('raccourcis des onglets', () => {
  it('Ctrl + T : un onglet neuf sur l’Accueil ; Ctrl + W le ferme, la page revient', async () => {
    useTabs.getState().openInNewTab('b');
    await press({ key: 't', ctrlKey: true });
    expect(useTabs.getState().fresh).toBe(true);
    expect(useUiStore.getState().view).toBe('home');
    await press({ key: 'w', ctrlKey: true });
    expect(useTabs.getState().fresh).toBe(false);
    expect(useUiStore.getState().view).toBe('page');
    // L'onglet de la page courante est resté.
    expect(ids()).toEqual(['a', 'b']);
  });

  it('Ctrl + W sans onglet neuf : l’onglet de la page affichée se ferme', async () => {
    useTabs.getState().openInNewTab('b');
    await press({ key: 'w', ctrlKey: true });
    expect(ids()).toEqual(['a']);
    expect(useWorkspace.getState().currentId).toBe('a');
  });
});
