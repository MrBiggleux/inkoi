// Panneau Rétroliens (ADR 0021 §5) : devant une ligne ouverte, ce sont les siens ; et la ligne
// d'une base qui cite la page ouverte est nommée, avec sa base.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let sources: { pageId: string; rowId?: string }[] = [];

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      linkSources: vi.fn(async () => sources),
      rowLabels: vi.fn(async (rows: { rowId: string }[]) =>
        rows.map(({ rowId }) => (rowId === 'r1' ? { title: 'Sido', icon: '🦊' } : { title: '' })),
      ),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { resetRowLabels } from '@/store/rowLabels';
import { useTabs } from '@/store/tabs';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { BacklinksPanel } from './BacklinksPanel';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string, kind: PageSummary['kind'], title: string, icon: string | null) =>
  ({ id, kind, title, icon, parentId: null, position: 1, updatedAt: 'jour-1' }) as PageSummary;
const pages = [
  summary('B', 'database', 'Lectures', '📚'),
  summary('D', 'document', 'Notes', null),
  summary('C', 'document', 'Carnet', '📓'),
];

let host: HTMLElement;
let unmount: () => void;

async function mount() {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<BacklinksPanel />));
  await act(async () => new Promise<void>((done) => setTimeout(done, 20)));
}
const entries = () =>
  [...host.querySelectorAll<HTMLButtonElement>('.backlinks-entry')].map(
    (entry) => entry.textContent,
  );
const asked = () => vi.mocked(backend.linkSources).mock.calls.at(-1);

beforeEach(() => {
  sources = [];
  resetRowLabels();
  vi.mocked(backend.linkSources).mockClear();
  useWorkspace.setState({ pages, currentId: 'C', currentRowId: null });
  useTabs.setState({ tabs: [{ pageId: 'C' }], closed: [], ready: true });
  useUiStore.setState({ openRow: null, view: 'page' });
});
afterEach(() => {
  unmount();
  host.remove();
});

describe('panneau Rétroliens', () => {
  it('nomme la ligne qui cite la page, avec sa base, et l’ouvre', async () => {
    sources = [{ pageId: 'D' }, { pageId: 'B', rowId: 'r1' }, { pageId: 'B', rowId: 'r2' }];
    await mount();
    expect(asked()).toEqual(['C', null]);
    // L'icône de la ligne, sinon celle de sa base ; son titre ; puis le nom de sa base.
    expect(entries()).toEqual(['Notes', '🦊SidoLectures', '📚Sans titreLectures']);
    expect(host.querySelector('.backlinks-entry-base')?.textContent).toBe('Lectures');
    const [, first] = host.querySelectorAll<HTMLButtonElement>('.backlinks-entry');
    await act(async () => first.click());
    expect(useWorkspace.getState().currentId).toBe('B');
    expect(useUiStore.getState().openRow).toEqual({ pageId: 'B', rowId: 'r1' });
  });

  it('ligne en pleine page : ses rétroliens, pas ceux de sa base', async () => {
    useWorkspace.setState({ currentId: 'B', currentRowId: 'r1' });
    sources = [{ pageId: 'D' }];
    await mount();
    expect(asked()).toEqual(['B', 'r1']);
    expect(entries()).toEqual(['Notes']);
  });

  it('ligne en volet, sur sa base ou sur une base intégrée au document ouvert', async () => {
    useUiStore.setState({ openRow: { pageId: 'B', rowId: 'r2' } });
    await mount();
    expect(asked()).toEqual(['B', 'r2']);
    // Rien ne la cite : le texte parle de la ligne, pas de la page.
    expect(host.textContent).toContain('Rien ne cite cette ligne');
    // Volet fermé : retour aux rétroliens de la page.
    await act(async () => useUiStore.setState({ openRow: null }));
    await act(async () => new Promise<void>((done) => setTimeout(done, 20)));
    expect(asked()).toEqual(['C', null]);
    expect(host.textContent).toContain('Aucune page ne cite celle-ci');
  });
});
