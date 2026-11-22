import { describe, expect, it, vi } from 'vitest';
import { createDemoBackend } from '@/lib/backend/demo';
import { isEngineError } from '@/lib/backend/errors';

vi.mock('@/lib/backend', async () => {
  const { createDemoBackend } = await import('@/lib/backend/demo');
  return { backend: createDemoBackend() };
});

const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('journal verrouillable (#111)', () => {
  it('fermé : entrée illisible, titre et métadonnées réduits ; la phrase le rouvre', async () => {
    const backend = createDemoBackend();
    const entry = await backend.createPage({ parentId: null, title: 'Mardi', kind: 'document' });
    await backend.updatePage(entry.id, { content: doc('Kyoto') });
    await backend.updatePageMeta(entry.id, {
      appearance: { journal: { date: '2026-11-22', mood: 4 } },
      tags: ['intime'],
    });
    const other = await backend.createPage({ parentId: null, title: 'Courses', kind: 'document' });

    const words = await backend.journalEnable('cheval correct agrafe', 'fr');
    expect(words.split(' ')).toHaveLength(24);
    expect(await backend.journalStatus()).toEqual({ enabled: true, unlocked: true, sealed: 1 });

    await backend.journalLock();
    const error = await backend.getPage(entry.id).catch((e: unknown) => e);
    expect(isEngineError(error) && error.code).toBe('journalLocked');
    const pages = await backend.listPages();
    expect(pages.find((p) => p.id === entry.id)?.title).toBe('');
    expect(pages.find((p) => p.id === other.id)?.title).toBe('Courses');
    const meta = (await backend.listPageMeta()).find((m) => m.pageId === entry.id)!;
    expect(meta.appearance).toEqual({ journal: { date: '2026-11-22', locked: true } });
    expect(meta.tags).toEqual([]);
    // Fermé : pas de nouvelle entrée.
    const marked = await backend
      .updatePageMeta(other.id, { appearance: { journal: { date: '2026-11-23' } } })
      .catch((e: unknown) => e);
    expect(isEngineError(marked) && marked.code).toBe('journalLocked');

    const wrong = await backend.journalUnlock('autre').catch((e: unknown) => e);
    expect(isEngineError(wrong) && wrong.code).toBe('journalWrongPassphrase');
    await backend.journalUnlockRecovery(words.toUpperCase());
    expect((await backend.getPage(entry.id)).title).toBe('Mardi');
  });

  it('IA : une demande refusée par la garde ne part pas', async () => {
    const { setAiGuard, startCompletion } = await import('@/lib/ai');
    const guard = vi.fn(async () => false);
    setAiGuard(guard);
    const run = startCompletion({ prompt: 'Cher journal' }, () => {});
    const error = await run.done.catch((e: unknown) => e);
    expect(isEngineError(error) && error.code).toBe('cancelled');
    expect(guard).toHaveBeenCalledWith({ prompt: 'Cher journal' });
    setAiGuard(null);
  });
});
