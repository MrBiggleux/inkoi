import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page, PagePatch } from '@/lib/types';

// Moteur en mémoire à la place de SQLite / IndexedDB.
const pages = new Map<string, Page>();
let nextId = 1;
const now = () => new Date().toISOString();
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {
    listPages: async () =>
      [...pages.values()].map(({ content: _c, createdAt: _d, cover: _v, ...summary }) => summary),
    getPage: async (id: string) => structuredClone(pages.get(id)!),
    createPage: async (input: {
      kind: Page['kind'];
      parentId: string | null;
      title: string;
      icon: string | null;
    }) => {
      const page: Page = {
        ...input,
        id: `p${nextId++}`,
        content: null,
        schema: 1,
        cover: null,
        position: nextId,
        createdAt: now(),
        updatedAt: now(),
      };
      pages.set(page.id, page);
      return structuredClone(page);
    },
    updatePage: async (id: string, patch: PagePatch) => {
      const page = { ...pages.get(id)!, ...patch, updatedAt: now() } as Page;
      pages.set(id, page);
      return structuredClone(page);
    },
    setSetting: async () => undefined,
  },
}));

const { useWorkspace, settleWrites } = await import('./workspace');

function seed(id: string, title: string, content: unknown): Page {
  const page: Page = {
    id,
    parentId: null,
    title,
    icon: null,
    kind: 'document',
    content,
    schema: 1,
    cover: null,
    position: 1,
    createdAt: now(),
    updatedAt: now(),
  };
  pages.set(id, page);
  return page;
}

describe('sauvegarde et synchronisation', () => {
  beforeEach(() => {
    pages.clear();
    useWorkspace.setState({ pages: [], revisions: {}, currentId: null });
  });

  it('une sauvegarde sur une version remplacée devient une copie', async () => {
    const page = seed('a', 'Notes', { v: 'reçue' });
    const { update, refresh } = useWorkspace.getState();
    // L'éditeur a été ouvert sur la révision 0 ; la synchronisation remplace la page (révision 1).
    await refresh(['a']);
    const result = await update('a', { content: { v: 'saisie' } }, { revision: 0, page });
    await settleWrites();
    expect(pages.get('a')!.content).toEqual({ v: 'reçue' });
    expect(result.id).not.toBe('a');
    expect(pages.get(result.id)).toMatchObject({
      title: 'Notes (modifications locales)',
      content: { v: 'saisie' },
    });
  });

  it("une sauvegarde sur la version courante l'enregistre", async () => {
    const page = seed('a', 'Notes', { v: 1 });
    await useWorkspace.getState().update('a', { content: { v: 2 } }, { revision: 0, page });
    expect(pages.get('a')!.content).toEqual({ v: 2 });
    expect(pages.size).toBe(1);
  });

  it('le rechargement après synchronisation quitte une page supprimée', async () => {
    seed('a', 'Gardée', null);
    seed('b', 'Supprimée ailleurs', null);
    useWorkspace.setState({ currentId: 'b' });
    pages.delete('b');
    await useWorkspace.getState().refresh(['b']);
    expect(useWorkspace.getState().currentId).toBe('a');
    expect(useWorkspace.getState().revisions.b).toBe(1);
  });
});
