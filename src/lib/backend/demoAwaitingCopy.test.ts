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

  // Tableau blanc (#653) : la copie est un tableau neuf, rendu en page légère, avec tous les objets
  // présents ici ; l'original continue d'attendre et ne suit pas ce que l'on écrit dans la copie.
  it('copie un tableau blanc qui attend, objets et fond compris', async () => {
    // Le tableau est dessiné, puis mis en attente : comme le cœur, ce moteur refuse d'écrire
    // dans un tableau qui attend son journal (`awaitingJournal`).
    let waits = false;
    const backend = createDemoBackend({ awaiting: (page) => waits && page.title === 'Atelier' });
    const board = await backend.createPage({
      parentId: null,
      title: 'Atelier',
      kind: 'whiteboard',
    });
    const stroke = (id: string, x: number, y: number) => ({
      id,
      type: 'stroke',
      tool: 'pen',
      color: 'currentColor',
      size: 4,
      points: [
        { x, y, p: 0.5 },
        { x: x + 10, y: y + 10, p: 0.6 },
      ],
    });
    const frame = {
      id: 'c1',
      type: 'frame',
      x: -40,
      y: -40,
      width: 1600,
      height: 900,
      title: 'Atelier du lundi',
      hue: null,
    };
    await backend.writeWhiteboard(board.id, {
      items: [frame, stroke('s1', 120, 80), stroke('s2', 5100, -2900)],
      background: 'dots',
    });
    waits = true;
    const regions = [
      { rx: 0, ry: 0 },
      { rx: 2, ry: -2 },
    ];
    const strokes = async (id: string) =>
      (await backend.getWhiteboardRegions(id, regions)).flatMap((region) =>
        region.items.map((item) => (item as { id: string }).id),
      );

    const { page, missingPages } = await backend.copyAwaitingPage(board.id, 'Atelier (copie)');

    expect(missingPages).toBe(0);
    expect(page).toMatchObject({ title: 'Atelier (copie)', kind: 'whiteboard' });
    // Page légère : l'enveloppe (fond, cadre) et le résumé des régions, pas leurs objets.
    const light = page.content as {
      background: string;
      items: { id: string }[];
      regions: { rx: number; ry: number; count: number }[];
    };
    expect(light.background).toBe('dots');
    expect(light.items.map((item) => item.id)).toEqual(['c1']);
    expect(light.regions.map((r) => [r.rx, r.ry, r.count])).toEqual([
      [0, 0, 1],
      [2, -2, 1],
    ]);
    expect(await strokes(page.id)).toEqual(['s1', 's2']);
    // La copie s'écrit sans toucher à l'original, qui attend toujours.
    await backend.writeWhiteboard(page.id, { items: [stroke('s3', 130, 90)], removed: ['s2'] });
    expect(await strokes(page.id)).toEqual(['s1', 's3']);
    expect(await strokes(board.id)).toEqual(['s1', 's2']);
    expect(await backend.awaitsJournal(board.id)).toBe(true);
    expect(await backend.awaitsJournal(page.id)).toBe(false);
  });

  it('refuse un tableau blanc qui n’attend pas', async () => {
    const backend = createDemoBackend();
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
