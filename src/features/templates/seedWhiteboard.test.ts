// Version publiée avec le lot W1.1 de l'ADR 0023 seul : l'application ne crée aucun tableau blanc
// au premier lancement, l'interface n'en ayant pas encore la vue. Le moteur de démonstration, lui,
// reçoit un tableau d'exemple, pour essayer le contrat (`getWhiteboardRegions`, `writeWhiteboard`).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSummary } from '@/lib/types';

/** Premier lancement sur un moteur neuf. */
async function firstLaunch(demo: boolean) {
  vi.resetModules();
  const [{ seedWorkspace }, { backend }] = await Promise.all([
    import('./seed'),
    import('@/lib/backend'),
  ]);
  expect(await backend.listPages()).toEqual([]);
  await seedWorkspace({ demo });
  return { backend, pages: await backend.listPages() };
}
const boards = (pages: PageSummary[]) => pages.filter((page) => page.kind === 'whiteboard');

beforeEach(() => {
  // Les exemples datés (illustrations, tâches) ne dépendent pas de l'horloge de l'essai.
  vi.useRealTimers();
});

describe('premier lancement et tableau blanc (ADR 0023, lot W1.1)', () => {
  it('l’application ne crée aucun tableau', async () => {
    const { pages } = await firstLaunch(false);
    expect(pages.length).toBeGreaterThan(3);
    expect(boards(pages)).toEqual([]);
  });

  it('le moteur de démonstration reçoit un tableau d’exemple, lisible par régions', async () => {
    const { backend, pages } = await firstLaunch(true);
    const [board, ...others] = boards(pages);
    expect(others).toEqual([]);
    // Rangé avec les autres exemples de la démo, pas à la racine.
    expect(board.parentId).not.toBeNull();
    const page = await backend.getPage(board.id);
    expect(page.schema).toBe(1);
    const content = page.content as unknown as {
      items: { id: string; type: string }[];
      regions: { rx: number; ry: number; count: number }[];
    };
    // L'enveloppe : le cadre et les deux connecteurs ; le reste se lit par régions.
    expect(content.items.map((item) => item.type).sort()).toEqual([
      'connector',
      'connector',
      'frame',
    ]);
    // Aucun bout disparu : chaque connecteur relie deux objets du tableau.
    expect((content as { lostEnds?: string[] }).lostEnds).toEqual([]);
    expect(content.regions.map((r) => [r.rx, r.ry, r.count])).toEqual([
      [-2, -2, 1],
      [-1, -1, 1],
      [0, -1, 1],
      [0, 0, 6],
      [1, 0, 2],
    ]);
    const read = await backend.getWhiteboardRegions(board.id, content.regions);
    expect(read.flatMap((region) => region.items)).toHaveLength(11);
    // Son texte se cherche ; ses tracés, non.
    const hits = await backend.searchPages(page.title);
    expect(hits.map((hit) => [hit.pageId, hit.block])).toContainEqual([board.id, '']);
    const blocks = (await backend.searchPages('prototype')).filter(
      (hit) => hit.pageId === board.id,
    );
    expect(blocks.map((hit) => hit.block)).toEqual(['w:demo-step']);
    // Et l'on y écrit comme le fera la vue.
    const written = await backend.writeWhiteboard(board.id, {
      items: [{ id: 'essai', type: 'note', x: 40, y: 40, width: 200, height: 200, text: 'Essai' }],
    });
    expect(written.items[0]).toMatchObject({ id: 'essai', region: { rx: 0, ry: 0 } });
    expect(written.items[0].z > 'aB').toBe(true);
  });
});
