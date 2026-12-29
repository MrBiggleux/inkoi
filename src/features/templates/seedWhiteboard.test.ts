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
    // Deux tableaux depuis le lot W1.6 : celui-ci, et la rétrospective convertie (plus bas).
    const { t } = await import('@/i18n');
    const [board, ...others] = boards(pages).filter(
      (page) => page.title === t('samples.demo.whiteboard.title'),
    );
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

  // Lots W1.6 et W1.8 (ADR 0023 § 5 et § 8) : la rétrospective du dossier de démonstration est une
  // page Tableau blanc, celle du modèle « Rétrospective » du catalogue, avec trois traits d'encre
  // par-dessus ; plus aucun diagramme en mode `board` n'est créé.
  it('la rétrospective est le modèle du catalogue, à la place de la conversion, puis l’encre', async () => {
    const { backend, pages } = await firstLaunch(true);
    const [{ t }, { retroBoard }, { readDiagram }, { boardToWhiteboard }] = await Promise.all([
      import('@/i18n'),
      import('@/features/diagram/samples'),
      import('@/features/diagram/ops'),
      import('@/features/whiteboard/fromDiagram'),
    ]);
    const [retro, ...others] = pages.filter((page) => page.title === t('samples.demo.board'));
    expect(others).toEqual([]);
    expect(retro.kind).toBe('whiteboard');
    expect(boards(pages)).toHaveLength(2);
    // Aucune page Diagramme du premier lancement n'est en mode tableau, en démo ou non.
    for (const page of pages.filter((p) => p.kind === 'diagram')) {
      const read = readDiagram((await backend.getPage(page.id)).content);
      expect(read.ok && read.diagram.mode, page.title).not.toBe('board');
    }
    const page = await backend.getPage(retro.id);
    type Item = Record<string, unknown> & { id: string; z: string; type: string };
    const content = page.content as unknown as {
      items: Item[];
      regions: { rx: number; ry: number }[];
      background: string;
    };
    expect(content.background).toBe('dots');
    const read = await backend.getWhiteboardRegions(retro.id, content.regions);
    const all = [...content.items, ...read.flatMap((region) => region.items as Item[])];
    // Les clés viennent du moteur, dans l'ordre : objets du modèle, puis encre.
    const stacked = [...all].sort((a, b) => (a.z < b.z ? -1 : 1));
    expect(stacked.slice(-3).map((item) => item.id)).toEqual(['hl', 'ring', 'arrow']);
    // Le modèle est la rétrospective relue au lot W1.6, objet pour objet : mêmes places, mêmes
    // tailles, mêmes textes, mêmes post-its que le diagramme converti. Seuls changent les
    // identifiants (neufs à chaque pose), ce que la conversion gardait du diagramme, et la teinte
    // des deux cadres, vert et orange : le conteneur du diagramme n'en avait pas.
    const converted = (boardToWhiteboard(retroBoard()).content as unknown as { items: Item[] })
      .items;
    const shape = ({
      id: _id,
      z: _z,
      region: _region,
      diagram: _diagram,
      font: _font,
      ...rest
    }: Item) => rest;
    const frameHues = ['green', 'orange'];
    expect(stacked.slice(0, -3).map(shape)).toEqual(
      converted
        .filter((item) => item.type !== 'stroke')
        .map(shape)
        .map((item) => (item.type === 'frame' ? { ...item, hue: frameHues.shift() } : item)),
    );
    expect(frameHues).toEqual([]);
    // Rien d'un diagramme dans un objet du modèle, et des identifiants qui ne sont plus ceux-là.
    for (const item of stacked.slice(0, -3)) {
      expect(item.diagram).toBeUndefined();
      expect(converted.some((other) => other.id === item.id)).toBe(false);
    }
    expect(await backend.awaitsJournal(retro.id)).toBe(false);
    const hits = await backend.searchPages(retroBoard().nodes[3].text);
    expect(hits.some((hit) => hit.pageId === retro.id)).toBe(true);
  });

  it('un document de la démo cite un cadre de chaque tableau (lot W1.7)', async () => {
    const { backend, pages } = await firstLaunch(true);
    const { t } = await import('@/i18n');
    const title = t('samples.demo.whiteboard.report.title');
    const report = pages.find((page) => page.title === title)!;
    const { content } = (await backend.getPage(report.id)).content as unknown as {
      content: { type: string; attrs?: { pageId: string; frameId: string | null } }[];
    };
    const views = content.filter((node) => node.type === 'whiteboardView');
    expect(views).toHaveLength(2);
    for (const { attrs } of views) {
      // Des références qui existent : le tableau, et l'un de ses cadres.
      const board = await backend.getPage(attrs!.pageId);
      expect(board.kind).toBe('whiteboard');
      const { items } = board.content as unknown as { items: { id: string; type: string }[] };
      expect(items.find((item) => item.id === attrs!.frameId)?.type).toBe('frame');
      expect(await backend.backlinks(board.id)).toContain(report.id);
    }
    // L'application, elle, n'en crée pas.
    const real = await firstLaunch(false);
    expect(real.pages.some((page) => page.title === title)).toBe(false);
  });

  it('un profil déjà rempli n’est pas touché : rien n’est créé hors du premier lancement', async () => {
    const { backend, pages } = await firstLaunch(false);
    const { useWorkspace } = await import('@/store/workspace');
    await useWorkspace.getState().load();
    expect((await backend.listPages()).map((p) => p.id)).toEqual(pages.map((p) => p.id));
  });
});
