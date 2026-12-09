// Copie modifiable d'une page qui attend son journal (#649), simulée comme le cœur : page sœur
// neuve juste après l'original, qui continue d'attendre ; refus pour une page qui n'attend pas.
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';
import { BackendError } from './errors';

const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('copie modifiable (moteur de démonstration, #649)', () => {
  it('copie la page juste après elle, sans toucher à son attente', async () => {
    const backend = createDemoBackend({ awaiting: (page) => page.title === 'Reçue' });
    const parent = await backend.createPage({ parentId: null, title: 'Dossier', kind: 'folder' });
    const waiting = await backend.createPage({
      parentId: parent.id,
      title: 'Reçue',
      kind: 'document',
    });
    const next = await backend.createPage({
      parentId: parent.id,
      title: 'Suite',
      kind: 'document',
    });
    await backend.updatePage(waiting.id, { content: doc('reçu') });
    await backend.updatePageMeta(waiting.id, { tags: ['réunion'] });

    const { page, missingPages } = await backend.copyAwaitingPage(waiting.id, 'Reçue (copie)');

    expect(missingPages).toBe(0);
    expect(page).toMatchObject({ parentId: parent.id, title: 'Reçue (copie)', kind: 'document' });
    expect(page.content).toEqual(doc('reçu'));
    expect((await backend.getPageMeta(page.id)).tags).toEqual(['réunion']);
    const order = (await backend.listPages())
      .filter((p) => p.parentId === parent.id)
      .sort((a, b) => a.position - b.position)
      .map((p) => p.id);
    expect(order).toEqual([waiting.id, page.id, next.id]);
    expect(await backend.awaitsJournal(waiting.id)).toBe(true);
    expect(await backend.awaitsJournal(page.id)).toBe(false);
  });

  it('refuse une page qui n’attend pas', async () => {
    const backend = createDemoBackend();
    const page = await backend.createPage({ parentId: null, title: 'Note', kind: 'document' });
    const refused = await backend.copyAwaitingPage(page.id).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BackendError);
    expect((refused as BackendError).code).toBe('notAwaitingJournal');
    expect(await backend.listPages()).toHaveLength(1);
  });

  it('refuse un tableau blanc qui attend : il n’a pas encore de vue', async () => {
    const backend = createDemoBackend({ awaiting: () => true });
    const board = await backend.createPage({
      parentId: null,
      title: 'Tableau',
      kind: 'whiteboard',
    });
    const refused = await backend.copyAwaitingPage(board.id).catch((e: unknown) => e);
    expect((refused as BackendError).code).toBe('notAwaitingJournal');
    expect(await backend.listPages()).toHaveLength(1);
  });
});
