// Fiche d'une ligne : Échap la ferme où que soit le focus, y compris depuis son contenu, où
// ProseMirror annule toujours le comportement par défaut de la touche (docs/UI.md §4).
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
    },
  };
});

import { useUiStore } from '@/store/ui';
import { DatabaseContext, type DatabaseContextValue } from './context';
import type { DatabaseContent } from './model';
import { RowDrawer } from './RowDrawer';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const db: DatabaseContent = {
  properties: [{ id: 't', name: 'Note', type: 'title' }],
  rows: [
    {
      id: 'r',
      cells: { t: 'Potager' },
      cover: 'https://exemple.org/potager.jpg',
      createdAt: '2026-11-20T08:00:00.000Z',
      updatedAt: '2026-11-20T08:00:00.000Z',
    },
  ],
  views: [{ id: 'v', name: 'Tableau', type: 'table' }],
  activeViewId: 'v',
};
const context: DatabaseContextValue = {
  pageId: 'p',
  db,
  view: db.views[0],
  rows: db.rows,
  change: () => {},
  stageContent: () => {},
  showPreview: () => {},
  openRow: () => {},
};

let host: HTMLDivElement;
let unmount: () => void;

/** La fiche suit le magasin, comme dans `DatabaseView` : fermée, elle n'a plus de ligne. */
function Sheet() {
  const openRow = useUiStore((s) => s.openRow);
  return (
    <DatabaseContext.Provider value={context}>
      <RowDrawer rowId={openRow?.rowId ?? null} />
    </DatabaseContext.Provider>
  );
}

const isOpen = () => useUiStore.getState().openRow !== null;
const escape = (target: EventTarget) =>
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
async function waitFor<T>(find: () => T | null | undefined): Promise<T> {
  for (let i = 0; i < 200; i++) {
    const found = find();
    if (found) return found;
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  throw new Error('élément attendu absent');
}

beforeEach(async () => {
  useUiStore.getState().setOpenRow({ pageId: 'p', rowId: 'r' });
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<Sheet />));
});

afterEach(() => {
  unmount();
  host.remove();
  document.querySelectorAll('.slash-anchor').forEach((menu) => menu.remove());
});

describe('Échap dans la fiche', () => {
  it('ferme la fiche depuis le titre', () => {
    const title = host.querySelector<HTMLTextAreaElement>('textarea.page-title')!;
    act(() => title.focus());
    escape(title);
    expect(isOpen()).toBe(false);
  });

  it('ferme la fiche depuis son contenu, bien que l’éditeur annule la touche', async () => {
    const editor = await waitFor(() => host.querySelector<HTMLElement>('.ProseMirror.row-content'));
    act(() => editor.focus());
    // `keyCode` : ProseMirror reconnaît la touche à son code, comme dans un navigateur.
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      keyCode: 27,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      editor.dispatchEvent(event);
    });
    // C'est bien le cas difficile : ProseMirror a annulé le comportement par défaut.
    expect(event.defaultPrevented).toBe(true);
    expect(isOpen()).toBe(false);
  });

  it('un menu de l’éditeur ouvert se ferme d’abord', async () => {
    const editor = await waitFor(() => host.querySelector<HTMLElement>('.ProseMirror.row-content'));
    act(() => editor.focus());
    // Menu de la commande « / » : posé dans <body>, retiré par l'éditeur quand il traite la touche.
    const menu = document.createElement('div');
    menu.className = 'slash-anchor';
    document.body.append(menu);
    editor.addEventListener('keydown', () => menu.remove(), { once: true });
    escape(editor);
    expect(isOpen()).toBe(true);
    escape(editor);
    expect(isOpen()).toBe(false);
  });

  it('annule d’abord le repositionnement de la couverture', async () => {
    const reposition = await waitFor(() =>
      [...host.querySelectorAll<HTMLButtonElement>('.cover-actions button')].find((b) =>
        b.textContent?.includes('Repositionner'),
      ),
    );
    act(() => reposition.click());
    expect(host.querySelector('.page-cover.repositioning')).toBeTruthy();
    escape(document.activeElement!);
    expect(host.querySelector('.page-cover.repositioning')).toBeNull();
    expect(isOpen()).toBe(true);
    escape(document.activeElement!);
    expect(isOpen()).toBe(false);
  });
});
