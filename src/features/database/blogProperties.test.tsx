// Vue Blog : un billet montre les propriétés affichées de la vue, comme une carte de la galerie.
// Le menu de la vue les proposait (« Propriétés affichées ») sans que le billet en dessine aucune.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
      updatePage: vi.fn(async (id: string, patch: object) => ({ id, ...patch })),
    },
  };
});
// jsdom ne mesure rien : tous les billets sont rendus.
vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        start: index * 80,
        end: (index + 1) * 80,
        size: 80,
        lane: 0,
      })),
    getTotalSize: () => count * 80,
    measureElement: () => undefined,
    scrollToIndex: () => undefined,
  }),
}));

import type { Page, PageSummary } from '@/lib/types';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseView } from './DatabaseView';
import type { DatabaseContent, View } from './model';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const at = '2026-11-20T08:00:00.000Z';
const content = (view: Partial<View>): DatabaseContent => ({
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    { id: 'k', name: 'Clé', type: 'text' },
    { id: 'n', name: 'Résumé', type: 'text' },
    { id: 'p', name: 'Plateforme', type: 'text' },
    { id: 'd', name: 'Reçue le', type: 'date' },
    { id: 'v', name: 'Vide', type: 'text' },
  ],
  rows: [
    {
      id: 'r1',
      cells: { t: 'Jeu', k: 'AAAA-BBBB', n: 'Offert en mars', p: 'PC', d: '2026-11-12', v: '' },
      createdAt: at,
      updatedAt: at,
    },
  ],
  views: [{ id: 'vue', name: 'Blog', type: 'blog', ...view }],
  activeViewId: 'vue',
});
const page = (view: Partial<View>) =>
  ({
    id: 'cles',
    kind: 'database',
    title: 'Clés',
    icon: null,
    parentId: null,
    position: 0,
    updatedAt: at,
    createdAt: at,
    cover: null,
    schema: 1,
    content: content(view),
  }) as unknown as Page;

let host: HTMLDivElement;
let unmount: () => void;

async function mount(view: Partial<View> = {}) {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  useUiStore.setState({ view: 'page', openRow: null });
  useWorkspace.setState({
    pages: [{ ...page(view), content: undefined } as unknown as PageSummary],
    currentId: 'cles',
    currentRowId: null,
  });
  useTabs.setState({ tabs: [{ pageId: 'cles' }], closed: [], ready: true, fresh: false });
  host = document.createElement('div');
  host.innerHTML = '<main class="main"></main>';
  document.body.append(host);
  const root = createRoot(host.appendChild(document.createElement('div')));
  await act(async () => root.render(<DatabaseView page={page(view)} />));
  // Vues chargées à la demande (`React.lazy`) : le temps qu'elles arrivent.
  await act(async () => new Promise<void>((done) => setTimeout(done, 100)));
  unmount = () => act(() => root.unmount());
}
afterEach(() => {
  unmount();
  host.remove();
  vi.unstubAllGlobals();
});

const post = () => host.querySelector<HTMLElement>('.blog-post')!;
/** Textes des propriétés dessinées au bas du billet, dans l'ordre. */
const shown = () =>
  [...post().querySelectorAll<HTMLElement>('.card-props > *')].map((cell) =>
    (cell.textContent ?? '').trim(),
  );

describe('vue Blog : propriétés affichées', () => {
  it('montre les propriétés renseignées de la vue, sans le titre ni les vides', async () => {
    await mount();
    expect(post().querySelector('.blog-title')?.textContent).toBe('Jeu');
    // « Résumé » est le résumé du billet : il n'est pas répété parmi les propriétés. La date n'a
    // pas été choisie pour dater le billet : elle reste une propriété comme une autre.
    expect(post().querySelector('.blog-summary')?.textContent).toBe('Offert en mars');
    expect(shown()).toHaveLength(3);
    expect(shown().slice(0, 2)).toEqual(['AAAA-BBBB', 'PC']);
  });

  it('respecte les propriétés masquées de la vue', async () => {
    await mount({ hidden: ['k', 'd'] });
    expect(shown()).toEqual(['PC']);
  });

  it('ne répète pas la date du billet', async () => {
    await mount({ dateProperty: 'd' });
    expect(post().querySelector('.blog-date')).not.toBeNull();
    expect(shown()).toEqual(['AAAA-BBBB', 'PC']);
  });

  it('ne dessine aucune zone quand tout est masqué', async () => {
    await mount({ hidden: ['k', 'p', 'd'] });
    expect(post().querySelector('.card-props')).toBeNull();
  });
});
