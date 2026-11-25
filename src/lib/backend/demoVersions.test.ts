import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';
import { BackendError } from './errors';

const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('versions des pages (moteur de démonstration, V1.1)', () => {
  it('garde, nomme et supprime les versions comme le cœur', async () => {
    const backend = createDemoBackend();
    const page = await backend.createPage({ parentId: null, title: 'Rapport', kind: 'document' });
    await backend.updatePage(page.id, { content: doc('un') });
    const first = await backend.createVersion(page.id);
    expect(first).toMatchObject({ pageId: page.id, origin: 'manual', pinned: false });
    // Identique : la même ; nommée : épinglée.
    expect((await backend.createVersion(page.id, { origin: 'auto' })).id).toBe(first.id);
    const named = await backend.createVersion(page.id, { label: ' Relu ' });
    expect(named).toMatchObject({ id: first.id, label: 'Relu', pinned: true });

    await backend.updatePage(page.id, { content: doc('deux') });
    const second = await backend.createVersion(page.id, { origin: 'before-ai' });
    expect((await backend.listVersions(page.id)).map((v) => v.id)).toEqual([second.id, first.id]);
    expect((await backend.getVersion(first.id)).page.content).toEqual(doc('un'));

    expect(await backend.labelVersion(first.id, null)).toMatchObject({
      label: null,
      pinned: false,
    });
    await backend.deleteVersion(first.id);
    await expect(backend.getVersion(first.id)).rejects.toBeInstanceOf(BackendError);
    expect(await backend.listVersions(page.id)).toHaveLength(1);
  });

  it('restaure une version en gardant l’état d’avant, ou la copie à côté (V1.4)', async () => {
    const backend = createDemoBackend();
    const page = await backend.createPage({ parentId: null, title: 'Note', kind: 'document' });
    const next = await backend.createPage({ parentId: null, title: 'Suivante', kind: 'document' });
    await backend.updatePage(page.id, { content: doc('v1') });
    const old = await backend.createVersion(page.id);
    await backend.updatePage(page.id, { content: doc('v2'), title: 'Note finale' });

    const restored = await backend.restoreVersion(old.id);
    expect(restored).toMatchObject({ title: 'Note', content: doc('v1') });
    const [before] = await backend.listVersions(page.id);
    expect(before.origin).toBe('before-restore');
    // La restauration se défait en restaurant la version d'avant.
    expect(await backend.restoreVersion(before.id)).toMatchObject({
      title: 'Note finale',
      content: doc('v2'),
    });

    const copy = await backend.restoreVersionAsCopy(old.id, 'Note (copie)');
    expect(copy).toMatchObject({ title: 'Note (copie)', content: doc('v1') });
    const position = (id: string) => backend.getPage(id).then((p) => p.position);
    expect(await position(page.id)).toBeLessThan(copy.position);
    expect(copy.position).toBeLessThan(await position(next.id));
    expect((await backend.getPage(page.id)).content).toEqual(doc('v2'));
    expect(await backend.listVersions(copy.id)).toEqual([]);
  });
});
