// Ouvrir une ligne depuis une carte (ADR 0021 §4, #518) : Entrée en volet, Ctrl / ⌘ + Entrée
// dans un nouvel onglet, touche Menu pour « Ouvrir dans un nouvel onglet » ; dans la galerie,
// Maj + Entrée et Maj + Espace ouvrent la fiche comme avant.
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
// jsdom ne mesure rien : toutes les cartes sont rendues.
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

import { useMenu } from '@/bestiaire/contextMenu';
import type { Page, PageSummary } from '@/lib/types';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseView } from './DatabaseView';
import type { DatabaseContent } from './model';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const at = '2026-11-20T08:00:00.000Z';
/**
 * Jour des lignes. Le calendrier s'ouvre sur le mois courant (ou sur celui de la prochaine
 * échéance s'il est vide) : l'horloge est figée en novembre 2026 (`mount`), sinon ses lignes
 * sortiraient du mois affiché dès décembre.
 */
const day = '2026-11-12';
type ViewType = 'board' | 'gallery' | 'calendar' | 'form';
const content = (type: ViewType): DatabaseContent => ({
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    { id: 's', name: 'Saison', type: 'select', options: [{ id: 'o', name: 'Été', color: 'gray' }] },
    { id: 'd', name: 'Diffusion', type: 'date' },
  ],
  rows: ['r1', 'r2'].map((id) => ({
    id,
    cells: { t: `Anime ${id}`, s: 'o', d: day },
    createdAt: at,
    updatedAt: at,
  })),
  views: [{ id: 'v', name: 'Vue', type, groupBy: 's', dateProperty: 'd' }],
  activeViewId: 'v',
});
const page = (type: ViewType) =>
  ({
    id: 'animes',
    kind: 'database',
    title: 'Animes',
    icon: null,
    parentId: null,
    position: 0,
    updatedAt: at,
    createdAt: at,
    cover: null,
    schema: 1,
    content: content(type),
  }) as unknown as Page;

let host: HTMLDivElement;
let unmount: () => void;

async function mount(type: ViewType) {
  // Seule la date est figée : les minuteries restent réelles (capteur tactile, appui long).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 20, 10, 0));
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  useMenu.setState({ menu: null });
  useUiStore.setState({ view: 'page', openRow: null });
  useWorkspace.setState({
    pages: [{ ...page(type), content: undefined } as unknown as PageSummary],
    currentId: 'animes',
    currentRowId: null,
  });
  useTabs.setState({ tabs: [{ pageId: 'animes' }], closed: [], ready: true, fresh: false });
  host = document.createElement('div');
  // Surface de contenu, où se pose le volet d'une ligne.
  host.innerHTML = '<main class="main"></main>';
  document.body.append(host);
  const root = createRoot(host.appendChild(document.createElement('div')));
  await act(async () => root.render(<DatabaseView page={page(type)} />));
  // Vues chargées à la demande (`React.lazy`) : le temps qu'elles arrivent.
  await act(async () => new Promise<void>((done) => setTimeout(done, 100)));
  unmount = () => act(() => root.unmount());
}
afterEach(() => {
  unmount();
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const tabs = () =>
  useTabs.getState().tabs.map((tab) => (tab.rowId ? `${tab.pageId}/${tab.rowId}` : tab.pageId));
const press = (target: Element, init: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};

describe('carte du kanban', () => {
  const card = () =>
    [...host.querySelectorAll<HTMLElement>('.board-card')].find((el) =>
      el.textContent?.includes('Anime r1'),
    )!;

  it('Entrée : la fiche en volet ; Ctrl / ⌘ + Entrée : la ligne dans un nouvel onglet', async () => {
    await mount('board');
    press(card(), { key: 'Enter' });
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'animes', rowId: 'r1' });
    act(() => useUiStore.setState({ openRow: null }));
    expect(press(card(), { key: 'Enter', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(tabs()).toEqual(['animes', 'animes/r1']);
    expect(useWorkspace.getState().currentRowId).toBe('r1');
  });

  it('touche Menu : « Ouvrir dans un nouvel onglet »', async () => {
    await mount('board');
    press(card(), { key: 'F10', shiftKey: true });
    const labels = useMenu
      .getState()
      .menu?.items.map((item) => (typeof item === 'object' && item ? item.label : item));
    expect(labels).toEqual(['Ouvrir', 'Ouvrir dans un nouvel onglet']);
  });
});

describe('carte de la galerie', () => {
  const card = () =>
    [...host.querySelectorAll<HTMLElement>('.gallery-card')].find((el) =>
      el.textContent?.includes('Anime r1'),
    )!;

  it('Maj + Entrée et Maj + Espace ouvrent la fiche, comme Entrée et Espace', async () => {
    await mount('gallery');
    for (const init of [
      { key: 'Enter', shiftKey: true },
      { key: ' ', shiftKey: true },
    ]) {
      act(() => useUiStore.setState({ openRow: null }));
      press(card(), init);
      expect(useUiStore.getState().openRow).toEqual({ pageId: 'animes', rowId: 'r1' });
    }
  });
});

/** Doigt posé sur `target` (jsdom n'a pas de `Touch` : les points sont lus tels quels). */
function touchStart(target: Element) {
  const event = new TouchEvent('touchstart', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: [{ clientX: 10, clientY: 10 }] });
  act(() => void target.dispatchEvent(event));
}
/** Doigt levé : sur l'élément, où dnd-kit écoute la fin d'un glisser tactile. */
const touchEnd = (target: Element) => {
  const event = new TouchEvent('touchend', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: [] });
  Object.defineProperty(event, 'changedTouches', { value: [{ clientX: 10, clientY: 10 }] });
  act(() => void target.dispatchEvent(event));
};
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));

describe.each([
  ['carte du kanban', 'board' as const, '.board-card'],
  ['évènement du calendrier', 'calendar' as const, '.event-chip'],
])('au doigt, %s : le glisser de dnd-kit d’abord', (_name, type, selector) => {
  it('le capteur tactile démarre le glisser, qui annule l’appui long : pas de menu', async () => {
    await mount(type);
    const target = [...host.querySelectorAll<HTMLElement>(selector)].find((el) =>
      el.textContent?.includes('Anime r1'),
    )!;
    touchStart(target);
    // Le capteur tactile de dnd-kit démarre à 180 ms ; l'appui long ouvrirait son menu à 500 ms.
    await wait(650);
    expect(target.classList.contains('dragging')).toBe(true);
    expect(useMenu.getState().menu).toBeNull();
    touchEnd(target);
    await wait(50);
    expect(target.classList.contains('dragging')).toBe(false);
  });
});

describe('formulaire : la ligne envoyée', () => {
  it('« Ouvrir » : la fiche en volet ; Ctrl / ⌘ + clic, dans un nouvel onglet', async () => {
    await mount('form');
    const input = host.querySelector<HTMLInputElement>('.db-form input.input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Neuf',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => void host.querySelector('form')!.requestSubmit());
    const open = host.querySelector<HTMLButtonElement>('.db-form-sent button')!;
    act(() => void open.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })));
    expect(tabs()).toHaveLength(2);
    expect(useWorkspace.getState().currentRowId).toBe(tabs()[1].split('/')[1]);
  });
});

describe('fiche d’une ligne : ligne précédente et suivante', () => {
  const nextButton = () => document.querySelector<HTMLButtonElement>('[data-row-nav="next"]')!;

  it('un clic montre la suivante dans le volet ; Ctrl / ⌘ + clic ou + Entrée, un nouvel onglet', async () => {
    await mount('board');
    act(() => useUiStore.setState({ openRow: { pageId: 'animes', rowId: 'r1' } }));
    await wait(50);
    act(
      () =>
        void nextButton().dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true })),
    );
    expect(tabs()).toEqual(['animes', 'animes/r2']);
    act(() => useWorkspace.getState().open('animes'));
    act(() => useUiStore.setState({ openRow: { pageId: 'animes', rowId: 'r1' } }));
    await wait(50);
    act(() => useTabs.getState().close('animes/r2'));
    expect(press(nextButton(), { key: 'Enter', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(tabs()).toEqual(['animes', 'animes/r2']);
    act(() => useWorkspace.getState().open('animes'));
    act(() => useUiStore.setState({ openRow: { pageId: 'animes', rowId: 'r1' } }));
    await wait(50);
    act(() => nextButton().click());
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'animes', rowId: 'r2' });
  });
});
