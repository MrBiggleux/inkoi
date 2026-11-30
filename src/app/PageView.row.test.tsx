// Quitter l'onglet d'une ligne en pleine page pour une autre page (relecture du lot R1.2) : tant
// que la page suivante se charge, la ligne reste à l'écran telle qu'elle était.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = '2026-11-20T08:00:00.000Z';
const gate: { release?: () => void } = {};
const stored = (id: string, title: string) => ({
  id,
  kind: 'database',
  title,
  icon: null,
  parentId: null,
  position: 0,
  updatedAt: at,
  createdAt: at,
  cover: null,
  schema: 1,
  content: {
    properties: [{ id: 't', name: 'Note', type: 'title' }],
    rows: [
      { id: 'r1', cells: { t: 'Lectures' }, createdAt: at, updatedAt: at },
      { id: 'r2', cells: { t: 'Potager' }, createdAt: at, updatedAt: at },
    ],
    views: [{ id: 'v', name: 'Tableau', type: 'table' }],
    activeViewId: 'v',
  },
});

vi.mock('@/lib/backend/demo', async (original) => {
  const actual = await original<typeof import('@/lib/backend/demo')>();
  return {
    ...actual,
    demoBackend: {
      ...actual.demoBackend,
      // La page B ne se lit que lorsque le test la libère : le temps de regarder la surface.
      getPage: vi.fn((id: string) =>
        id === 'B'
          ? new Promise((resolve) => {
              gate.release = () => resolve(stored('B', 'Autre'));
            })
          : Promise.resolve(stored(id, 'Carnet')),
      ),
      updatePage: vi.fn(async (id: string, patch: object) => ({
        ...stored(id, 'Carnet'),
        ...patch,
      })),
      getRowContent: vi.fn(async () => null),
      setRowContent: vi.fn(async () => null),
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { tabKey } from '@/features/tabs/model';
import type { PageSummary } from '@/lib/types';
import { pageViewStates, useTabs } from '@/store/tabs';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { PageView } from './PageView';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let unmount: () => void;
const wait = (ms = 30) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until(test: () => unknown, label: string) {
  for (let i = 0; i < 60; i++) {
    if (test()) return;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
const title = () => host.querySelector<HTMLTextAreaElement>('textarea.page-title')?.value;
const scroller = () => host.querySelector<HTMLElement>('.page-scroll')!;

beforeEach(async () => {
  pageViewStates.clear();
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
  const summary = (id: string, name: string) =>
    ({
      id,
      kind: 'database',
      title: name,
      icon: null,
      parentId: null,
      position: 0,
      updatedAt: at,
    }) as PageSummary;
  useWorkspace.setState({
    pages: [summary('A', 'Carnet'), summary('B', 'Autre')],
    currentId: 'A',
    currentRowId: 'r1',
    revisions: {},
  });
  await useTabs.getState().load();
  useTabs.setState({ tabs: [...useTabs.getState().tabs, { pageId: 'B' }] });
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<PageView />));
  await until(() => host.querySelector('.row-page'), 'la ligne en pleine page');
});
afterEach(() => {
  unmount();
  host.remove();
});

describe('de l’onglet d’une ligne à une autre page', () => {
  it('la ligne reste affichée pendant le chargement, et retrouve sa place au retour', async () => {
    expect(useTabs.getState().tabs.map(tabKey)).toEqual(['A/r1', 'B']);
    scroller().scrollTop = 300;
    await act(async () => void scroller().dispatchEvent(new Event('scroll')));

    await act(async () => useWorkspace.getState().open('B'));
    await wait(60);
    // B n'est pas encore lue : la ligne est toujours là, la vue de sa base ne s'est pas montée.
    expect(host.querySelector('.row-page')).toBeTruthy();
    expect(host.querySelector('.database')).toBeNull();
    expect(title()).toBe('Lectures');

    gate.release!();
    await until(() => title() === 'Autre', 'la page B');
    // La place de l'onglet de la ligne est celle qu'il avait, pas celle d'une vue de passage.
    expect(pageViewStates.get('A/r1')?.scroll).toBe(300);

    await act(async () => useWorkspace.getState().open('A', 'r1'));
    await until(() => host.querySelector('.row-page'), 'le retour sur la ligne');
    await wait(250);
    expect(scroller().scrollTop).toBe(300);
  });

  it('des révisions différentes ne remontent pas la base quittée avec son contenu d’origine', async () => {
    // Comme après une case cochée dans l'agenda, un modèle instancié, une synchronisation.
    useWorkspace.setState({ revisions: { A: 0, B: 1 } });
    // Ligne neuve depuis la ligne en pleine page (Ctrl + Entrée) : elle prend l'onglet.
    await act(async () => {
      host.querySelector('.row-page')!.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await wait(60);
    const fresh = useWorkspace.getState().currentRowId!;
    expect(fresh).not.toBe('r1');
    expect(useTabs.getState().tabs.map(tabKey)).toEqual([`A/${fresh}`, 'B']);
    const page = host.querySelector('.row-page');

    useTabs.getState().openInNewTab('B');
    await wait(80);
    // Pendant le chargement de B : la même vue, pas une base remontée d'après ce qui avait été lu.
    expect(host.querySelector('.row-page')).toBe(page);
    gate.release!();
    await until(() => title() === 'Autre', 'la page B');
    // L'onglet de la ligne neuve est toujours là, et rien n'a annoncé sa disparition.
    expect(useTabs.getState().tabs.map(tabKey)).toEqual([`A/${fresh}`, 'B']);
    expect(useToasts.getState().toasts).toEqual([]);
  });
});
