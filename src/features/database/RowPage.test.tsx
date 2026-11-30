// Ligne d'une base en pleine page (ADR 0021 §4) : rendue par la vue de sa base, avec l'en-tête
// d'une page. Fil d'Ariane, lignes voisines, menu et ligne disparue, sans que le focus retombe
// sur <body>.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      getRowContent: vi.fn(async () => null),
      setRowContent: vi.fn(async () => null),
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
      updatePage: vi.fn(async (id: string, patch: object) => ({ id, ...patch })),
    },
  };
});
vi.mock('@/bestiaire/confirm', () => ({ askConfirm: vi.fn(async () => true) }));

import type { Page, PageSummary } from '@/lib/types';
import { useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { tabKey } from '@/features/tabs/model';
import { DatabaseView } from './DatabaseView';
import type { DatabaseContent } from './model';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const at = '2026-11-20T08:00:00.000Z';
const content: DatabaseContent = {
  properties: [{ id: 't', name: 'Note', type: 'title' }],
  rows: [
    { id: 'r1', cells: { t: 'Lectures' }, createdAt: at, updatedAt: at },
    { id: 'r2', cells: { t: 'Potager' }, icon: '🌱', createdAt: at, updatedAt: at },
    { id: 'r3', cells: { t: 'Courses' }, createdAt: at, updatedAt: at },
  ],
  views: [{ id: 'v', name: 'Tableau', type: 'table' }],
  activeViewId: 'v',
};
const summary = (id: string, title: string, parentId: string | null, kind: string) =>
  ({ id, kind, title, icon: null, parentId, position: 0, updatedAt: at }) as PageSummary;
const base = {
  ...summary('base', 'Carnet', 'folder', 'database'),
  content,
  cover: null,
  createdAt: at,
  schema: 1,
} as unknown as Page;

/** Comme `PageView` : la base affiche sa ligne tant qu'une ligne est l'adresse courante. */
function Shell() {
  const rowId = useWorkspace((s) => (s.currentId === 'base' ? s.currentRowId : null));
  return rowId ? <DatabaseView page={base} rowId={rowId} /> : <div data-base tabIndex={-1} />;
}

let host: HTMLDivElement;
let unmount: () => void;
const shown = () => {
  const { currentId, currentRowId } = useWorkspace.getState();
  return currentId && tabKey({ pageId: currentId, rowId: currentRowId });
};
const title = () => host.querySelector<HTMLTextAreaElement>('textarea.page-title')?.value;
const click = (target: Element | null | undefined) =>
  act(async () => (target as HTMLElement).click());
const entry = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.popover .menu-item')].find((b) =>
    b.textContent?.includes(text),
  );
const openMenu = () => click(host.querySelector('.row-page button[aria-haspopup="menu"]'));

beforeEach(async () => {
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
  useWorkspace.setState({
    pages: [
      summary('folder', 'Démo', null, 'folder'),
      summary('base', 'Carnet', 'folder', 'database'),
    ],
    currentId: 'base',
    currentRowId: 'r2',
  });
  await useTabs.getState().load();
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<Shell />));
});

afterEach(() => {
  unmount();
  host.remove();
  document.querySelectorAll('.popover').forEach((p) => p.remove());
});

describe('ligne en pleine page', () => {
  it('a l’en-tête d’une page : fil d’Ariane jusqu’à sa base, pastille, titre, place dans la vue', () => {
    expect(host.querySelector('.row-drawer')).toBeNull();
    expect([...host.querySelectorAll('.breadcrumb .crumb')].map((c) => c.textContent)).toEqual([
      'Démo',
      'Carnet',
    ]);
    expect(host.querySelector('.kind-pill')?.textContent).toBe('Fiche');
    expect(host.querySelector('.row-position')?.textContent).toBe('2 / 3');
    // Les voisines : la commande de ligne de liste du système, pas une taille propre à l'écran.
    expect(
      [...host.querySelectorAll('.row-crumbs [data-row-nav]')].map((b) => b.className),
    ).toEqual(['icon-btn small', 'icon-btn small']);
    expect(title()).toBe('Potager');
    expect(host.querySelector('.page.page-row .page-header')).toBeTruthy();
    // L'onglet porte la ligne, son titre et son icône.
    expect(useTabs.getState().tabs).toEqual([
      { pageId: 'base', rowId: 'r2', title: 'Potager', icon: '🌱' },
    ]);
  });

  it('passe à la ligne suivante à sa place, le focus sur le même bouton', async () => {
    const next = host.querySelector<HTMLButtonElement>('[data-row-nav="next"]')!;
    act(() => next.focus());
    await click(next);
    expect(shown()).toBe('base/r3');
    expect(title()).toBe('Courses');
    expect(useTabs.getState().tabs.map(tabKey)).toEqual(['base/r3']);
    // Dernière ligne : « suivante » est éteinte, le focus passe à « précédente ».
    const previous = host.querySelector<HTMLButtonElement>('[data-row-nav="previous"]');
    expect(host.querySelector<HTMLButtonElement>('[data-row-nav="next"]')!.disabled).toBe(true);
    expect(document.activeElement).toBe(previous);
  });

  it('le fil d’Ariane ramène à la base', async () => {
    await click([...host.querySelectorAll('.breadcrumb .crumb')].at(-1));
    expect(shown()).toBe('base');
    expect(host.querySelector('[data-base]')).toBeTruthy();
    expect(useTabs.getState().tabs.map(tabKey)).toEqual(['base']);
  });

  it('son menu se parcourt au clavier et la rouvre en volet', async () => {
    await openMenu();
    // La première entrée a le focus ; les flèches passent de l'une à l'autre.
    expect(document.activeElement).toBe(entry('Ouvrir en volet'));
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
      );
    });
    expect(document.activeElement).toBe(entry('Supprimer'));
    await click(entry('Ouvrir en volet'));
    expect(shown()).toBe('base');
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'base', rowId: 'r2' });
  });

  it('supprimée depuis son menu, elle laisse la place à sa base, sans avis', async () => {
    await openMenu();
    await click(entry('Supprimer'));
    expect(shown()).toBe('base');
    expect(useTabs.getState().tabs.map(tabKey)).toEqual(['base']);
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('une ligne qui n’existe plus : sa base s’affiche, avec un avis', async () => {
    await act(async () => useWorkspace.getState().open('base', 'fantôme'));
    expect(shown()).toBe('base');
    expect(useTabs.getState().tabs.map(tabKey)).toEqual(['base']);
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toEqual([
      'Cette ligne n’existe plus.',
    ]);
  });
});
