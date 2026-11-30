// Arbre des pages (#292, #518) : Entrée ouvre la page ici, Ctrl / ⌘ + Entrée dans un nouvel
// onglet, comme Ctrl / ⌘ + clic ; le clic du milieu ne colle rien.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSummary } from '@/lib/types';

vi.mock('@/lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      getSetting: async () => null,
      setSetting: async () => undefined,
      listPageMeta: async () => [],
    },
  };
});
// jsdom ne mesure rien : toutes les lignes de l'arbre sont rendues.
vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 28,
        end: (index + 1) * 28,
        size: 28,
        lane: 0,
      })),
    getTotalSize: () => count * 28,
    measureElement: () => undefined,
    scrollToIndex: () => undefined,
  }),
}));
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

const { useTabs } = await import('@/store/tabs');
const { useUiStore } = await import('@/store/ui');
const { useWorkspace } = await import('@/store/workspace');
const { PagesPanel } = await import('./PagesPanel');

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string, position: number): PageSummary =>
  ({
    id,
    kind: 'document',
    title: `Page ${id}`,
    icon: null,
    parentId: null,
    position,
    spaceId: 'perso',
  }) as PageSummary;
const tabs = () => useTabs.getState().tabs.map((tab) => tab.pageId);
const item = (id: string) => document.querySelector<HTMLElement>(`[data-tree-id="${id}"]`)!;
const press = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};

let unmount: () => void;
beforeEach(async () => {
  document.body.replaceChildren();
  useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
  useUiStore.setState({ view: 'page' });
  useWorkspace.setState({
    pages: [summary('a', 0), summary('b', 1), summary('c', 2)],
    currentId: 'a',
    currentRowId: null,
  });
  await useTabs.getState().load();
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<PagesPanel />));
  unmount = () => act(() => root.unmount());
});
afterEach(() => unmount());

describe('arbre : nouvel onglet au clavier et au clic du milieu', () => {
  it('Ctrl / ⌘ + Entrée : un nouvel onglet ; Entrée seule, ici', () => {
    act(() => item('b').focus());
    expect(press(item('b'), { key: 'Enter', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(tabs()).toEqual(['a', 'b']);
    expect(useWorkspace.getState().currentId).toBe('b');
    act(() => item('c').focus());
    press(item('c'), { key: 'Enter', metaKey: true });
    expect(tabs()).toEqual(['a', 'b', 'c']);
    act(() => item('a').focus());
    press(item('a'), { key: 'Enter' });
    expect(useWorkspace.getState().currentId).toBe('a');
    expect(tabs()).toEqual(['a', 'b', 'c']);
  });

  it('clic du milieu : ni défilement automatique ni collage, puis le nouvel onglet', () => {
    const fire = (type: string) => {
      const event = new MouseEvent(type, { button: 1, bubbles: true, cancelable: true });
      act(() => void item('c').dispatchEvent(event));
      return event;
    };
    expect(fire('mousedown').defaultPrevented).toBe(true);
    expect(fire('mouseup').defaultPrevented).toBe(true);
    fire('auxclick');
    expect(tabs()).toEqual(['a', 'c']);
  });
});
