// Écriture d'un éditeur refusée parce que la page attend son journal (#646) : le refus se dit
// dans un message, au lieu de passer inaperçu.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { Page } from '@/lib/types';
import { flushPendingSaves } from '@/lib/hooks';
import { useToasts } from './toasts';
import { usePageSaver } from './workspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  useToasts.setState({ toasts: [] });
});

it('dit le refus d’une page qui attend son journal', async () => {
  const page = await backend.createPage({ parentId: null, title: 'Croquis', kind: 'notebook' });
  vi.spyOn(backend, 'updatePage').mockRejectedValue(new BackendError('awaitingJournal', page.id));
  let save: ((content: unknown) => unknown) | null = null;
  function Saver({ page }: { page: Page }) {
    save = usePageSaver(page, 10);
    return null;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(<Saver page={page} />));
  const written = Promise.resolve(save!({ pages: [] }));
  await act(async () => {
    flushPendingSaves();
    await written.catch(() => undefined);
  });
  expect(useToasts.getState().toasts.map((t) => [t.kind, t.message])).toEqual([
    ['error', expect.stringMatching(/autre appareil/)],
  ]);
  act(() => root.unmount());
});
