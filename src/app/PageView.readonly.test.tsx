// ADR 0022, lot 2 : l'interface dessine chaque page de carnet à sa taille. La lecture seule posée
// entre les lots 1 et 2 (§4) est levée : un carnet au schéma 3, dont une page porte sa taille,
// s'ouvre dans son éditeur. Un carnet d'un schéma plus récent encore reste en lecture seule.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const at = '2026-12-08T08:00:00.000Z';
const stroke = {
  id: 's1',
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: [
    { x: 100, y: 100, p: 0.5 },
    { x: 400, y: 500, p: 0.5 },
  ],
};
const notebooks = {
  // Une page en A4, une page en paysage qui porte sa taille.
  sized: {
    schema: 3,
    pages: [
      { id: 'p1', strokes: [stroke] },
      { id: 'p2', size: { width: 841.89, height: 595.28 }, strokes: [stroke] },
    ],
  },
  plain: { schema: 2, pages: [{ id: 'p1', strokes: [stroke] }] },
  // Un schéma que cette version ne connaît pas, écrit par une version plus récente.
  newer: {
    schema: 4,
    pages: [
      { id: 'p1', strokes: [stroke] },
      { id: 'p2', size: { width: 841.89, height: 595.28 }, strokes: [stroke] },
    ],
  },
};
const stored = (id: keyof typeof notebooks) => ({
  id,
  kind: 'notebook',
  title: 'Carnet de terrain',
  icon: null,
  parentId: null,
  position: 0,
  updatedAt: at,
  createdAt: at,
  cover: null,
  schema: notebooks[id].schema,
  content: { paper: 'dotted', pages: notebooks[id].pages },
});
const writes = vi.hoisted(() => ({ updatePage: vi.fn(), saveDoc: vi.fn() }));

vi.mock('@/lib/backend/demo', async (original) => {
  const actual = await original<typeof import('@/lib/backend/demo')>();
  return {
    ...actual,
    demoBackend: {
      ...actual.demoBackend,
      getPage: vi.fn(async (id: keyof typeof notebooks) => stored(id)),
      getNotebookPages: vi.fn(async () => ({})),
      updatePage: writes.updatePage,
      saveDoc: writes.saveDoc,
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
    },
  };
});
// L'éditeur de carnet, remplacé par un témoin : seul compte de savoir s'il est monté.
vi.mock('@/features/ink/NotebookEditor', () => ({
  NotebookEditor: () => <div className="temoin-editeur-de-carnet" />,
}));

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
  for (let i = 0; i < 80; i++) {
    if (test()) return;
    await wait(25);
  }
  throw new Error(`jamais : ${label}`);
}
const editor = () => host.querySelector('.temoin-editeur-de-carnet');
const notice = () => host.querySelector('.page-readonly');

async function show(id: keyof typeof notebooks) {
  const summary = (page: keyof typeof notebooks) =>
    ({
      id: page,
      kind: 'notebook',
      title: 'Carnet de terrain',
      icon: null,
      parentId: null,
      position: 0,
      updatedAt: at,
    }) as PageSummary;
  useWorkspace.setState({
    pages: [summary('sized'), summary('plain'), summary('newer')],
    currentId: id,
    currentRowId: null,
    revisions: {},
  });
  await useTabs.getState().load();
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<PageView />));
}

beforeEach(() => {
  pageViewStates.clear();
  useUiStore.setState({ openRow: null, view: 'page' });
  useToasts.setState({ toasts: [] });
  useTabs.setState({ tabs: [], closed: [], ready: false });
  writes.updatePage.mockClear();
  writes.saveDoc.mockClear();
  host = document.createElement('main');
  host.className = 'main';
  document.body.append(host);
});

afterEach(() => {
  unmount();
  host.remove();
});

describe('carnet dont une page porte sa taille', () => {
  it('s’ouvre dans son éditeur au schéma 3, sans avis de lecture seule', async () => {
    await show('sized');
    await until(editor, 'l’éditeur de carnet');
    expect(notice()).toBeNull();
    expect(host.querySelector('iframe.page-readonly-frame')).toBeNull();
  });

  it('reste en lecture seule à un schéma plus récent, avec son aperçu, sans écriture', async () => {
    await show('newer');
    await until(notice, 'l’avis de lecture seule');
    // L'aperçu se construit sans erreur pour un carnet dont une page porte `size` : le cadre
    // montre ses deux pages.
    await until(() => host.querySelector('iframe.page-readonly-frame'), 'le cadre de l’aperçu');
    const html = host.querySelector<HTMLIFrameElement>('iframe.page-readonly-frame')!.srcdoc;
    expect(html.match(/<svg/g)?.length).toBe(2);
    expect(editor()).toBeNull();
    expect(writes.updatePage).not.toHaveBeenCalled();
    expect(writes.saveDoc).not.toHaveBeenCalled();
  });

  it('laisse l’éditeur s’ouvrir pour un carnet au schéma 2', async () => {
    await show('plain');
    await until(editor, 'l’éditeur de carnet');
    expect(notice()).toBeNull();
  });
});
