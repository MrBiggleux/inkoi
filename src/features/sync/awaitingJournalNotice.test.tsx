// Page reçue avant son journal (#646) : l'avis du document, du carnet et du diagramme offre « Faire
// une copie modifiable » (#649). Vrais éditeurs, moteur de démonstration ; la copie s'ouvre à la
// place de l'original et le focus va dans son contenu, jamais à `<body>`.
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramEditor } from '@/features/diagram/DiagramEditor';
import { DocumentEditor } from '@/features/editor/DocumentEditor';
import { NotebookEditor } from '@/features/ink/NotebookEditor';
import { paragraph } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { Page, PageKind } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

// jsdom ne dessine pas : la page d'un carnet n'est ici qu'une cible.
vi.mock('@/features/ink/NotebookPageView', () => ({
  NotebookPageView: ({ page }: { page: { id: string } }) => (
    <div className="notebook-page" data-page-id={page.id} />
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const settle = (ms = 0) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

/** Comme `PageView` : la page ouverte, dans le conteneur défilant de la surface de contenu. */
function Host() {
  const id = useWorkspace((s) => s.currentId);
  const [page, setPage] = useState<Page | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (id)
      void backend.getPage(id).then((read) => {
        if (!cancelled) setPage(read);
      });
    return () => {
      cancelled = true;
    };
  }, [id]);
  const shown = page?.id === id ? page : null;
  return (
    <main className="main">
      <div className="page-scroll" style={{ overflowY: 'auto' }}>
        {shown?.kind === 'document' && <DocumentEditor key={shown.id} page={shown} />}
        {shown?.kind === 'notebook' && <NotebookEditor key={shown.id} page={shown} />}
        {shown?.kind === 'diagram' && <DiagramEditor key={shown.id} page={shown} />}
      </div>
    </main>
  );
}

const CONTENT: Partial<Record<PageKind, unknown>> = {
  document: { type: 'doc', content: [paragraph('Reçu d’ailleurs')] },
  notebook: { pages: [{ id: 'p1', strokes: [] }] },
  // Diagramme : vierge, comme à sa création.
};

let host: HTMLDivElement;
let root: Root;
let original: Page;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  useToasts.setState({ toasts: [] });
});

afterEach(async () => {
  vi.restoreAllMocks();
  act(() => root.unmount());
  host.remove();
  await settle();
});

/** Ouvre une page du type `kind` qui attend son journal ; la copie est faite comme le cœur. */
async function open(kind: PageKind, missingPages = 0) {
  const created = await backend.createPage({ parentId: null, title: 'Reçue', kind });
  original =
    kind in CONTENT ? await backend.updatePage(created.id, { content: CONTENT[kind] }) : created;
  vi.spyOn(backend, 'awaitsJournal').mockImplementation(async (id) => id === original.id);
  const docState = backend.getDocState.bind(backend);
  vi.spyOn(backend, 'getDocState').mockImplementation(async (id) =>
    id === original.id ? { updates: [], awaiting: true } : docState(id),
  );
  const copy = vi.spyOn(backend, 'copyAwaitingPage').mockImplementation(async (id, title) => {
    const source = await backend.getPage(id);
    const made = await backend.createPage({
      parentId: source.parentId,
      title: title ?? source.title,
      kind: source.kind,
    });
    return { page: await backend.updatePage(made.id, { content: source.content }), missingPages };
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: original.id });
  await act(async () => root.render(<Host />));
  await settle(50);
  return copy;
}

const action = () =>
  [...host.querySelectorAll<HTMLButtonElement>('.page-notice button')].find(
    (b) => b.textContent === 'Faire une copie modifiable',
  );

describe.each([
  ['document', 'Ce document arrive'],
  ['notebook', 'Ce carnet arrive'],
  ['diagram', 'Ce diagramme arrive'],
] as const)('avis d’attente : %s', (kind, message) => {
  it('offre la copie, au clavier, puis l’ouvre avec le focus dans son contenu', async () => {
    const copy = await open(kind);
    const notice = host.querySelector('.page-notice')!;
    expect(notice.textContent).toContain(message);
    // Une seule commande, un vrai bouton, hors des zones éteintes (`inert`) du carnet.
    expect(notice.querySelectorAll('button')).toHaveLength(1);
    const button = action()!;
    expect(button.type).toBe('button');
    expect(button.className).toBe('btn small');
    expect(button.closest('[inert]')).toBeNull();
    act(() => button.focus());
    expect(document.activeElement).toBe(button);

    await act(async () => button.click());
    await settle(100);

    expect(copy).toHaveBeenCalledWith(
      original.id,
      expect.stringMatching(/^Reçue \(copie du .+\)$/),
    );
    const opened = useWorkspace.getState().currentId;
    expect(opened).not.toBe(original.id);
    expect(host.querySelector('.page-notice')).toBeNull();
    // Le focus est dans le contenu de la copie : le texte d'un document, sinon la surface de la
    // page, d'où Tab mène au carnet ou au diagramme.
    expect(document.activeElement).not.toBe(document.body);
    const content =
      kind === 'document'
        ? host.querySelector('.ProseMirror')!
        : host.querySelector<HTMLElement>('.page-scroll')!;
    expect(content.contains(document.activeElement)).toBe(true);
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      'Copie modifiable créée : l’original attend toujours ses dernières modifications',
    );
  });
});

describe('copie modifiable', () => {
  it('d’un carnet dit combien de pages manquent', async () => {
    await open('notebook', 2);
    await act(async () => action()!.click());
    await settle(50);
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      'Copie modifiable créée, sans 2 pages du carnet pas encore arrivées sur cet appareil : l’original les attend toujours',
    );
  });

  it('pendant la copie, un second clic ne fait pas de seconde copie', async () => {
    const copy = await open('document');
    let finish: () => void = () => {};
    const made = copy.getMockImplementation()!;
    copy.mockImplementation(
      (id, title) =>
        new Promise((resolve) => {
          finish = () => void made(id, title).then(resolve);
        }),
    );
    const button = action()!;
    await act(async () => button.click());
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await act(async () => button.click());
    await act(async () => finish());
    await settle(50);
    expect(copy).toHaveBeenCalledTimes(1);
  });

  it('refusée, laisse l’original ouvert et l’action de nouveau utilisable', async () => {
    const copy = await open('diagram');
    copy.mockRejectedValue(new BackendError('notAwaitingJournal', original.id));
    const button = action()!;
    await act(async () => button.click());
    await settle();
    expect(useWorkspace.getState().currentId).toBe(original.id);
    expect(useToasts.getState().toasts.map((t) => t.message)).toContain(
      'Cette page n’attend plus ses dernières modifications : elle est déjà modifiable. Rien n’a été copié',
    );
    expect(button.getAttribute('aria-disabled')).toBeNull();
  });
});
