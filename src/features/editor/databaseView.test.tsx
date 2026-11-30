// Vue d'une base intégrée à un document : rechargée quand la base change ailleurs (case cochée
// dans le panneau Tâches, synchronisation), elle repart du contenu relu, pas de celui qu'elle
// avait (relecture de #501). Le moteur simulé suit le cœur : une écriture prend du temps.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ReactNodeViewProps } from '@tiptap/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = '2026-11-20T08:00:00.000Z';
type Cells = Record<string, string | null>;
interface Stored {
  id: string;
  content: { rows: { id: string; cells: Cells }[] } & Record<string, unknown>;
}
const disk: Record<string, Stored> = {};
const log: string[] = [];
const base = (id: string, title: string) => ({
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
    properties: [
      { id: 't', name: 'Tâche', type: 'title' },
      { id: 'n', name: 'Lieu', type: 'text' },
    ],
    rows: [
      { id: 'r1', cells: { t: 'Arroser' }, createdAt: at, updatedAt: at },
      { id: 'r2', cells: { t: 'Semer' }, createdAt: at, updatedAt: at },
    ],
    views: [{ id: 'v', name: 'Tableau', type: 'table' }],
    activeViewId: 'v',
  },
});
const titles = () => disk.A.content.rows.map((r) => r.cells.t);

// Sous la règle du contrat (`readAfterWrite`), pas à sa place : c'est le moteur qui est simulé.
vi.mock('@/lib/backend/demo', async (original) => {
  const actual = await original<typeof import('@/lib/backend/demo')>();
  return {
    ...actual,
    demoBackend: {
      ...actual.demoBackend,
      getPage: vi.fn(async (id: string) => {
        log.push(`lu : ${titles().join(', ')}`);
        return structuredClone(disk[id]);
      }),
      updatePage: vi.fn(
        (id: string, patch: Partial<Stored>) =>
          new Promise((resolve) =>
            setTimeout(() => {
              disk[id] = { ...disk[id], ...patch } as Stored;
              resolve(structuredClone(disk[id]));
            }, 40),
          ),
      ),
      getRowContent: vi.fn(async () => null),
      setRowContent: vi.fn(async () => null),
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
    },
  };
});

import type { PageSummary } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { DatabaseInlineView } from './databaseView';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const wait = (ms = 30) => act(async () => new Promise<void>((r) => setTimeout(r, ms)));
async function until<T>(find: () => T | null | undefined | false, label: string): Promise<T> {
  for (let i = 0; i < 80; i++) {
    const found = find();
    if (found) return found;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
const rowTitle = () =>
  document.querySelector<HTMLTextAreaElement>('.row-drawer textarea.page-title');

let host: HTMLElement;
let unmount: () => void;

beforeEach(async () => {
  log.length = 0;
  disk.A = base('A', 'Jardin');
  useToasts.setState({ toasts: [] });
  useWorkspace.setState({
    pages: [
      {
        id: 'A',
        kind: 'database',
        title: 'Jardin',
        icon: null,
        parentId: null,
        position: 0,
        updatedAt: at,
      } as PageSummary,
    ],
    currentId: 'D',
    currentRowId: null,
    revisions: {},
  });
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  // Le bloc d'un document : la vue reçoit ses attributs de l'éditeur.
  const props = {
    node: { attrs: { pageId: 'A', viewId: 'v', prefer: null } },
    updateAttributes: vi.fn(),
    editor: {},
    selected: false,
  } as unknown as ReactNodeViewProps;
  await act(async () => root.render(<DatabaseInlineView {...props} />));
  await until(() => host.querySelector('.database'), 'la vue intégrée');
  // Volet de la deuxième ligne : ce que la vue tient de la base se lit dans son titre.
  await act(async () => useUiStore.getState().setOpenRow({ pageId: 'A', rowId: 'r2' }));
  await until(() => rowTitle(), 'le volet');
});

afterEach(() => {
  unmount();
  host.remove();
  useUiStore.setState({ openRow: null });
});

describe('vue d’une base intégrée à un document, la base modifiée ailleurs', () => {
  it('repart du contenu relu : la modification suivante n’efface pas celle venue d’ailleurs', async () => {
    // Ailleurs : une case cochée dans le panneau Tâches (`updateContent`, révision + 1).
    const changed = structuredClone(disk.A.content);
    changed.rows[1].cells.t = 'Semer (fait)';
    await act(async () => useWorkspace.getState().updateContent('A', changed));
    await until(() => log.length >= 2, 'la relecture de la base');
    await wait(60);
    expect(rowTitle()!.value).toBe('Semer (fait)');

    // Puis une cellule modifiée dans la vue intégrée.
    await act(async () =>
      document.querySelector<HTMLElement>('.row-drawer .row-prop .cell-text')!.click(),
    );
    const input = document.querySelector<HTMLInputElement>('.row-drawer .cell-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Serre',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.blur();
    });
    await wait(700);
    expect(disk.A.content.rows[1].cells).toEqual({ t: 'Semer (fait)', n: 'Serre' });
    expect(useToasts.getState().toasts).toEqual([]);
  });
});
