// Tableau blanc créé à côté d'une page, avec son contenu (ADR 0023 § 5, lot W1.6), simulé comme
// le cœur (`whiteboard_beside.rs`) : juste après la page, rempli d'un coup, ou pas créé du tout.
import { describe, expect, it } from 'vitest';
import { retroBoard } from '@/features/diagram/samples';
import { boardToWhiteboard } from '@/features/whiteboard/fromDiagram';
import { readItems } from '@/features/whiteboard/model';
import type { Page } from '@/lib/types';
import { createDemoBackend } from './demo';
import { isValidKey, PLANE_LIMIT } from './demoWhiteboard';
import { BackendError } from './errors';

type Item = Record<string, unknown>;
const itemsOf = (page: Page) => (page.content as { items: Item[] }).items;
const note = (id: string, x = 0, text = ''): Item => ({
  id,
  type: 'note',
  x,
  y: 0,
  width: 160,
  height: 120,
  text,
});

async function setup() {
  const backend = createDemoBackend();
  const folder = await backend.createPage({ parentId: null, title: 'Dossier', kind: 'folder' });
  const created = await backend.createPage({
    parentId: folder.id,
    title: 'Rétro',
    kind: 'diagram',
  });
  const diagram = await backend.updatePage(created.id, { content: retroBoard() });
  const next = await backend.createPage({ parentId: folder.id, title: 'Suite', kind: 'document' });
  return { backend, folder, diagram, next };
}

describe('tableau créé à côté d’une page (moteur de démonstration)', () => {
  it('naît juste après la page, rempli, sans toucher l’original', async () => {
    const { backend, folder, diagram, next } = await setup();
    const { content } = boardToWhiteboard(retroBoard());
    const page = await backend.createWhiteboardBeside(diagram.id, {
      title: 'Rétro (tableau blanc)',
      icon: '🖍️',
      cover: { type: 'gradient', value: 'aurore' },
      content,
    });

    expect(page).toMatchObject({
      kind: 'whiteboard',
      parentId: folder.id,
      title: 'Rétro (tableau blanc)',
      icon: '🖍️',
      cover: { type: 'gradient', value: 'aurore' },
    });
    const siblings = (await backend.listPages())
      .filter((p) => p.parentId === folder.id)
      .sort((a, b) => a.position - b.position);
    expect(siblings.map((p) => p.id)).toEqual([diagram.id, page.id, next.id]);
    expect(siblings[1].spaceId).toBe(siblings[0].spaceId);
    // L'original : même contenu, même date.
    expect(await backend.getPage(diagram.id)).toEqual(diagram);

    // Rendu en page légère (les cadres dans l'enveloppe, le reste par régions) ; tout est rangé.
    expect(itemsOf(page).map((item) => item.id)).toEqual(['good', 'better']);
    expect((page.content as { regions: unknown[] }).regions.length).toBeGreaterThan(0);
    const [region] = await backend.getWhiteboardRegions(page.id, [{ rx: 0, ry: 0 }]);
    const all = [...itemsOf(page), ...(region.items as Item[])];
    expect(all).toHaveLength(content.items.length);
    for (const item of content.items)
      expect(all.find((stored) => stored.id === item.id)).toEqual({
        ...item,
        z: expect.any(String),
      });
  });

  it('l’ordre de la liste est l’ordre d’empilement, par des clés que le cœur accepterait', async () => {
    const { backend, diagram } = await setup();
    const { content } = boardToWhiteboard(retroBoard());
    // Une clé déjà portée ne contredit pas la liste.
    const items = content.items.map((item, n) => (n === 0 ? { ...item, z: 'zz' } : item));
    const page = await backend.createWhiteboardBeside(diagram.id, {
      title: 'T',
      content: { ...content, items },
    });
    const [region] = await backend.getWhiteboardRegions(page.id, [{ rx: 0, ry: 0 }]);
    const all = [...itemsOf(page), ...(region.items as Item[])];
    const keys = content.items.map(
      (item) => all.find((stored) => stored.id === item.id)!.z as string,
    );
    expect(keys.every(isValidKey)).toBe(true);
    expect([...keys].sort()).toEqual(keys);
    expect(new Set(keys).size).toBe(keys.length);
    // Ce que la vue lit : les objets dans l'ordre des formes, les tracés dans celui de l'encre.
    const read = readItems(all);
    expect(read.objects.map((o) => o.id)).toEqual(retroBoard().nodes.map((n) => n.id));
    expect(read.strokes.map((s) => s.id)).toEqual(['hl', 'ring', 'arrow']);
  });

  it('s’écrit aussitôt, sans attendre de journal', async () => {
    const { backend, diagram } = await setup();
    const { content } = boardToWhiteboard(retroBoard());
    const page = await backend.createWhiteboardBeside(diagram.id, { title: 'T', content });
    expect(await backend.awaitsJournal(page.id)).toBe(false);
    const written = await backend.writeWhiteboard(page.id, { items: [note('neuve', 900)] });
    // Posée devant tout ce que la conversion a rangé.
    const [region] = await backend.getWhiteboardRegions(page.id, [{ rx: 0, ry: 0 }]);
    const keys = (region.items as Item[]).map((item) => item.z as string);
    expect(written.items[0].z).toBe([...keys].sort().at(-1));
  });

  it('son texte se cherche', async () => {
    const { backend, diagram } = await setup();
    const { content } = boardToWhiteboard(retroBoard());
    const page = await backend.createWhiteboardBeside(diagram.id, { title: 'T', content });
    const text = retroBoard().nodes.find((n) => n.id === 'g1')!.text;
    const hits = await backend.searchPages(text.split(' ')[0]);
    expect(hits.some((hit) => hit.pageId === page.id)).toBe(true);
  });

  it('un objet au-delà des bornes du plan est gardé où il est', async () => {
    const { backend, diagram } = await setup();
    const far = PLANE_LIMIT + 500;
    const page = await backend.createWhiteboardBeside(diagram.id, {
      title: 'T',
      content: { schema: 1, items: [note('loin', far)] },
    });
    const regions = (page.content as { regions: { rx: number; ry: number }[] }).regions;
    const [region] = await backend.getWhiteboardRegions(page.id, regions);
    expect((region.items as Item[])[0]).toMatchObject({ id: 'loin', x: far });
    // Le pousser plus loin reste refusé.
    const moved = await backend
      .writeWhiteboard(page.id, { items: [note('loin', far + 10)] })
      .catch((e: unknown) => e);
    expect((moved as BackendError).code).toBe('whiteboardOutOfBounds');
  });

  it('un refus ne laisse aucune page', async () => {
    const { backend, diagram } = await setup();
    const count = (await backend.listPages()).length;
    const refused = async (content: unknown, code: string, pageId = diagram.id) => {
      const error = await backend
        .createWhiteboardBeside(pageId, { title: 'T', content })
        .catch((e: unknown) => e);
      expect(error, JSON.stringify(content)).toBeInstanceOf(BackendError);
      expect((error as BackendError).code).toBe(code);
      expect(await backend.listPages()).toHaveLength(count);
    };
    await refused({ schema: 1, items: [note('a'), note('b'), note('a', 300)] }, 'invalidContent');
    await refused({ schema: 1, items: [note('a'), { type: 'note' }] }, 'invalidContent');
    await refused({ schema: 1, items: [{ id: '', type: 'note' }] }, 'invalidContent');
    await refused({ schema: 1, items: [note('a'), 7] }, 'invalidContent');
    await refused({ schema: 1, items: 'aucun' }, 'invalidContent');
    await refused(null, 'invalidContent');
    await refused([], 'invalidContent');
    await refused({ schema: 1, items: [], regions: [] }, 'invalidContent');
    await refused({ schema: 2, items: [note('a')] }, 'readOnlyContent');
    await refused({ schema: 1, items: [note('a')] }, 'pageNotFound', 'absente');
    expect(await backend.listTrash()).toEqual([]);
  });

  it('une page à la corbeille n’a pas de voisine', async () => {
    const { backend, diagram } = await setup();
    await backend.deletePage(diagram.id);
    const count = (await backend.listPages()).length;
    const error = await backend
      .createWhiteboardBeside(diagram.id, { title: 'T', content: { schema: 1, items: [] } })
      .catch((e: unknown) => e);
    expect((error as BackendError).code).toBe('pageNotFound');
    expect(await backend.listPages()).toHaveLength(count);
  });

  it('deux fois de suite : deux tableaux distincts, le plus récent contre l’original', async () => {
    const { backend, folder, diagram, next } = await setup();
    const { content } = boardToWhiteboard(retroBoard());
    const first = await backend.createWhiteboardBeside(diagram.id, { title: 'Un', content });
    const second = await backend.createWhiteboardBeside(diagram.id, { title: 'Deux', content });
    const order = (await backend.listPages())
      .filter((p) => p.parentId === folder.id)
      .sort((a, b) => a.position - b.position)
      .map((p) => p.id);
    expect(order).toEqual([diagram.id, second.id, first.id, next.id]);
    await backend.writeWhiteboard(first.id, { removed: ['g1'] });
    const [one] = await backend.getWhiteboardRegions(first.id, [{ rx: 0, ry: 0 }]);
    const [two] = await backend.getWhiteboardRegions(second.id, [{ rx: 0, ry: 0 }]);
    expect(one.items).toHaveLength(two.items.length - 1);
  });
});
