import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  RegionKey,
  WhiteboardBounds,
  WhiteboardRegionSummary,
  WhiteboardWrite,
} from '../types';
import { createDemoBackend } from './demo';
import {
  isValidKey,
  keyBetween,
  lightWhiteboard,
  lostEnds,
  mergeWhiteboard,
  outsidePlane,
  placeItem,
  PLANE_LIMIT,
  REGION_SIZE,
  writeWhiteboard,
} from './demoWhiteboard';

/**
 * Règles du tableau blanc partagées avec le cœur (`whiteboard.rs`, `whiteboard/zkey.rs`) : le
 * fichier est écrit par le cœur (`the_rules_shared_with_the_demo_engine_are_up_to_date`), avec ce
 * qu'il fait de chaque cas. Le moteur de démonstration doit en faire autant.
 */
const rules = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/whiteboard_rules.json'),
    'utf8',
  ),
) as {
  regionSize: number;
  planeLimit: number;
  place: {
    item: unknown;
    region: RegionKey | null;
    bounds: WhiteboardBounds | null;
    outsidePlane: boolean;
  }[];
  between: { below: string | null; above: string | null; key: string }[];
  valid: { key: string; valid: boolean }[];
  ends: {
    content: unknown;
    lost: string[];
    steps: { write: WhiteboardWrite; ends: { item: string; present: boolean }[]; lost: string[] }[];
  };
};

const close = (a: WhiteboardBounds | null, b: WhiteboardBounds | null) => {
  if (a === null || b === null) return a === b;
  // Sinus et cosinus : au dernier chiffre près d'un moteur à l'autre.
  return (['minX', 'minY', 'maxX', 'maxY'] as const).every(
    (side) => Math.abs(a[side] - b[side]) <= 1e-9 * Math.max(1, Math.abs(b[side])),
  );
};

describe('tableau blanc : règles du cœur imitées par le moteur de démonstration', () => {
  it('range chaque objet dans la région que le cœur lui donne', () => {
    expect([REGION_SIZE, PLANE_LIMIT]).toEqual([rules.regionSize, rules.planeLimit]);
    expect(rules.place.length).toBeGreaterThan(20);
    for (const expected of rules.place) {
      const name = JSON.stringify(expected.item);
      const placed = placeItem(expected.item);
      expect(placed.region, name).toEqual(expected.region);
      expect(
        close(placed.bounds, expected.bounds),
        `${name} : ${JSON.stringify(placed.bounds)}`,
      ).toBe(true);
      expect(outsidePlane(expected.item), name).toBe(expected.outsidePlane);
    }
  });

  it('dit les mêmes bouts de connecteur disparus, à la lecture et après chaque écriture', () => {
    // Lot W1.4 : le cœur rejoue une suite d'écritures et note ce qu'il répond (`ends`) et ce que
    // dit ensuite la page légère (`lostEnds`). Le moteur de démonstration doit dire la même chose.
    const light = (content: unknown) =>
      (lightWhiteboard(content) as { lostEnds: string[] }).lostEnds;
    let content = rules.ends.content;
    expect(rules.ends.steps.length).toBeGreaterThan(5);
    expect(light(content)).toEqual(rules.ends.lost);
    for (const step of rules.ends.steps) {
      const name = JSON.stringify(step.write);
      const done = writeWhiteboard(content, step.write, 'tableau', 1, 'avant');
      expect(done.written.ends, name).toEqual(step.ends);
      content = done.content;
      expect(light(content), name).toEqual(step.lost);
    }
    // Jamais enregistré : ni dans le contenu, ni par une page légère renvoyée telle quelle.
    expect(content).not.toHaveProperty('lostEnds');
    expect(mergeWhiteboard(content, lightWhiteboard(content))).not.toHaveProperty('lostEnds');
    expect(lostEnds(content)).toEqual(rules.ends.steps.at(-1)!.lost);
  });

  it('calcule les mêmes clés d’empilement', () => {
    for (const { below, above, key } of rules.between)
      expect(keyBetween(below, above), `${below} < ? < ${above}`).toBe(key);
    for (const { key, valid } of rules.valid) expect(isValidKey(key), key).toBe(valid);
    // Vingt mille objets posés devant : des clés courtes, toujours dans l'ordre.
    let previous = keyBetween(null, null);
    for (let i = 0; i < 20_000; i += 1) {
      const next = keyBetween(previous, null);
      expect(next > previous && isValidKey(next)).toBe(true);
      previous = next;
    }
    expect(previous.length).toBeLessThanOrEqual(4);
  });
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
const note = (id: string, x: number, y: number, text: string) => ({
  id,
  type: 'note',
  x,
  y,
  width: 200,
  height: 200,
  rotate: 0,
  hue: 'yellow',
  text,
  fontSize: 20,
  bold: false,
});
const frame = {
  id: 'c1',
  type: 'frame',
  z: 'a0',
  x: -40,
  y: -40,
  width: 1600,
  height: 900,
  title: 'Atelier du lundi',
};
const sample = {
  schema: 1,
  background: 'dots',
  futur: { gardé: true },
  items: [
    frame,
    { ...stroke('s1', 120, 80), z: 'a1' },
    { ...note('n1', 0, 0, 'Idée lumineuse'), z: 'a2' },
    { ...note('n2', 5000, -3000, 'Plus loin'), z: 'a3' },
    { id: 'x1', type: 'hologramme', z: 'a4', x: 4100, y: 10, width: 10, height: 10, intensité: 3 },
  ],
};

type Light = {
  items: { id: string }[];
  regions: WhiteboardRegionSummary[];
  background?: string;
  futur?: unknown;
};

async function board(content: unknown = sample) {
  const demo = createDemoBackend();
  const page = await demo.createPage({ parentId: null, title: 'Atelier', kind: 'whiteboard' });
  if (content !== null) await demo.updatePage(page.id, { content: content });
  const light = async () => (await demo.getPage(page.id)).content as unknown as Light;
  const all = async () =>
    (await demo.getWhiteboardRegions(page.id, (await light()).regions)).flatMap(
      (region) => region.items as { id: string; z: string; [key: string]: unknown }[],
    );
  return { demo, id: page.id, light, all };
}

describe('tableau blanc dans le moteur de démonstration', () => {
  it('ouvre un tableau par son enveloppe et lit ses régions à la demande', async () => {
    const { demo, id, light } = await board();
    const page = await demo.getPage(id);
    expect([page.kind, page.schema]).toEqual(['whiteboard', 1]);
    const content = await light();
    expect(content.items.map((item) => item.id)).toEqual(['c1']);
    expect(content.regions).toEqual([
      { rx: 0, ry: 0, count: 2, bounds: { minX: 0, minY: 0, maxX: 200, maxY: 200 } },
      { rx: 2, ry: -2, count: 1, bounds: { minX: 5000, minY: -3000, maxX: 5200, maxY: -2800 } },
      { rx: 2, ry: 0, count: 1, bounds: { minX: 4100, minY: 10, maxX: 4110, maxY: 20 } },
    ]);
    // Champs inconnus de l'enveloppe et objet d'un type inconnu : gardés tels quels.
    expect([content.background, content.futur]).toEqual(['dots', { gardé: true }]);
    const read = await demo.getWhiteboardRegions(id, [
      { rx: 2, ry: 0 },
      { rx: 0, ry: 0 },
      { rx: 2, ry: 0 },
      { rx: 7, ry: 7 },
    ]);
    expect(read.map((region) => [region.rx, region.ry, region.items.length])).toEqual([
      [2, 0, 1],
      [0, 0, 2],
    ]);
    expect(read[0].items[0]).toMatchObject({ id: 'x1', type: 'hologramme', intensité: 3 });
    expect(await demo.getWhiteboardRegions((await demo.listPages())[0].id, [])).toEqual([]);
  });

  it('range un tracé écrit dans sa région, devant les autres, sans toucher au reste', async () => {
    const { demo, id, light, all } = await board();
    const written = await demo.writeWhiteboard(id, { items: [stroke('s2', 5100, -2900)] });
    expect(written.items).toEqual([{ id: 's2', z: 'a5', region: { rx: 2, ry: -2 } }]);
    expect(written.regions.map((r) => [r.rx, r.ry, r.count])).toEqual([[2, -2, 2]]);
    expect(written.renamed).toEqual([]);
    expect((await light()).regions.map((r) => r.count)).toEqual([2, 2, 1]);
    // Un objet qui se déplace change de région dans la même écriture, et garde sa clé.
    const [n1] = (await all()).filter((item) => item.id === 'n1');
    const moved = await demo.writeWhiteboard(id, { items: [{ ...n1, x: -3000 }] });
    expect(moved.items).toEqual([{ id: 'n1', z: 'a2', region: { rx: -2, ry: 0 } }]);
    expect(moved.regions.map((r) => [r.rx, r.ry, r.count])).toEqual([
      [-2, 0, 1],
      [0, 0, 1],
    ]);
    // Retrait, fond, et un cadre écrit dans l'enveloppe.
    const last = await demo.writeWhiteboard(id, {
      items: [{ ...frame, title: 'Atelier du mardi' }],
      removed: ['s1', 'inconnu'],
      background: 'grid',
    });
    expect(last.items).toEqual([{ id: 'c1', z: 'a0', region: null }]);
    expect(last.regions).toEqual([{ rx: 0, ry: 0, count: 0, bounds: null }]);
    const content = await light();
    expect(content.background).toBe('grid');
    expect(content.items).toMatchObject([{ id: 'c1', title: 'Atelier du mardi' }]);
    expect((await all()).map((item) => item.id).sort()).toEqual(['n1', 'n2', 's2', 'x1']);
  });

  it('garde la date du tableau quand une écriture ne change rien', async () => {
    const { demo, id, all } = await board();
    const before = (await demo.getPage(id)).updatedAt;
    await new Promise((done) => setTimeout(done, 5));
    const [n1] = (await all()).filter((item) => item.id === 'n1');
    // Objets renvoyés tels quels (champs dans un autre ordre), retrait d'un objet absent.
    const { id: n1Id, ...fields } = n1;
    const same = await demo.writeWhiteboard(id, {
      items: [{ ...fields, id: n1Id }, frame],
      removed: ['absent'],
    });
    expect(same.items.map((item) => item.id)).toEqual(['n1', 'c1']);
    expect(same.regions).toEqual([]);
    expect(same.updatedAt).toBe(before);
    expect((await demo.writeWhiteboard(id, {})).updatedAt).toBe(before);
    expect((await demo.getPage(id)).updatedAt).toBe(before);
    // Une écriture qui change quelque chose avance la date.
    const moved = await demo.writeWhiteboard(id, { items: [{ ...n1, x: 40 }] });
    expect(moved.regions.map((r) => [r.rx, r.ry])).toEqual([[0, 0]]);
    expect(moved.updatedAt > before).toBe(true);
    expect((await demo.getPage(id)).updatedAt).toBe(moved.updatedAt);
  });

  it('tient l’empilement : devant, derrière, au-dessus d’un objet', async () => {
    const { demo, id, all } = await board();
    const written = await demo.writeWhiteboard(id, {
      items: [note('n3', 10, 10, 'Dessous'), note('n4', 20, 20, 'Entre')],
      places: [
        { id: 'n3', at: 'back', item: null },
        { id: 'n4', at: 'above', item: 's1' },
        { id: 'n2', at: 'front', item: null },
        { id: 'absent', at: 'front', item: null },
      ],
    });
    const z = Object.fromEntries(written.items.map((item) => [item.id, item.z]));
    expect(Object.keys(z).sort()).toEqual(['n2', 'n3', 'n4']);
    expect(z.n3 < 'a0').toBe(true);
    expect('a1' < z.n4 && z.n4 < 'a2').toBe(true);
    expect(z.n2 > 'a4').toBe(true);
    expect((await all()).find((item) => item.id === 'n2')?.z).toBe(z.n2);
  });

  it('refuse un objet au-delà des bornes du plan, sans rien écrire', async () => {
    const { demo, id, light } = await board();
    const before = await light();
    await expect(
      demo.writeWhiteboard(id, {
        items: [stroke('ok', 0, 0), note('loin', 999_900, 0, 'Dépasse')],
      }),
    ).rejects.toMatchObject({ code: 'whiteboardOutOfBounds', subject: `${id}/loin` });
    expect(await light()).toEqual(before);
    // Un objet reçu d'ailleurs au-delà des bornes garde sa place tant qu'il ne bouge pas.
    const far = { ...note('reçu', 2_000_000, 0, 'Venu de loin'), z: 'a9' };
    await demo.updatePage(id, { content: { ...sample, items: [...sample.items, far] } });
    const recolored = await demo.writeWhiteboard(id, { items: [{ ...far, hue: 'pink' }] });
    expect(recolored.items[0].region).toEqual({ rx: 488, ry: 0 });
    await expect(
      demo.writeWhiteboard(id, { items: [{ ...far, x: 2_000_001 }] }),
    ).rejects.toMatchObject({ code: 'whiteboardOutOfBounds' });
    // Une page légère ne pose pas non plus un cadre au-delà du plan ; reçu là, il se renomme.
    const frame = (x: number, title: string) => ({
      ...{ id: 'c9', type: 'frame', z: 'b0', y: 0, width: 2000, height: 100 },
      x,
      title,
    });
    const write = async (item: unknown) => {
      const page = await light();
      return demo.updatePage(id, { content: { ...page, items: [item] } });
    };
    await expect(write(frame(999_000, 'Dehors'))).rejects.toMatchObject({
      code: 'whiteboardOutOfBounds',
      subject: `${id}/c9`,
    });
    await write(frame(0, 'Dedans'));
    // Reçu au-delà par un contenu entier (version restaurée, archive).
    await demo.updatePage(id, {
      content: { ...sample, items: [...sample.items, frame(2_000_000, 'Reçu')] },
    });
    await write(frame(2_000_000, 'Reçu, renommé'));
    await expect(write(frame(2_000_001, 'Reçu, déplacé'))).rejects.toMatchObject({
      code: 'whiteboardOutOfBounds',
    });
  });

  it('refuse ce que le cœur refuse', async () => {
    const { demo, id, light } = await board();
    const before = await light();
    await expect(
      demo.writeWhiteboard(id, { items: [{ type: 'note', x: 0, y: 0 }] }),
    ).rejects.toMatchObject({ code: 'invalidContent', subject: id });
    await expect(
      demo.writeWhiteboard(id, { items: [stroke('s9', 0, 0), stroke('s9', 5, 5)] }),
    ).rejects.toMatchObject({ code: 'invalidContent' });
    await expect(
      demo.updatePage(id, { content: { schema: 1, items: [{ type: 'note' }] } }),
    ).rejects.toMatchObject({ code: 'invalidContent' });
    // Une page légère n'écrit que l'enveloppe : un objet de région y est refusé.
    await expect(
      demo.updatePage(id, {
        content: { ...before, items: [...before.items, stroke('s9', 0, 0)] },
      }),
    ).rejects.toMatchObject({ code: 'invalidContent' });
    expect(await light()).toEqual(before);
    const [document] = await Promise.all([
      demo.createPage({ parentId: null, title: 'Note', kind: 'document' }),
    ]);
    await expect(demo.writeWhiteboard(document.id, { items: [] })).rejects.toMatchObject({
      code: 'invalidContent',
    });
  });

  it('garde les régions quand la page légère est réécrite', async () => {
    const { demo, id, light, all } = await board();
    const content = await light();
    await demo.updatePage(id, {
      content: { ...content, background: 'lines', items: [] },
    });
    const after = await light();
    expect([after.background, after.items]).toEqual(['lines', []]);
    expect(after.regions).toEqual(content.regions);
    expect((await all()).map((item) => item.id).sort()).toEqual(['n1', 'n2', 's1', 'x1']);
  });

  it('pose l’enveloppe d’un tableau neuf à la première écriture', async () => {
    const { demo, id, light } = await board(null);
    expect((await demo.getPage(id)).content).toBeNull();
    const written = await demo.writeWhiteboard(id, { items: [note('n1', 0, 0, 'Premier')] });
    expect(written.items).toEqual([{ id: 'n1', z: 'a0', region: { rx: 0, ry: 0 } }]);
    expect(await light()).toMatchObject({
      schema: 1,
      items: [],
      regions: [{ rx: 0, ry: 0, count: 1 }],
    });
  });

  it('cherche le texte d’un tableau, jamais son encre', async () => {
    const { demo, id } = await board();
    expect((await demo.searchPages('lumineuse')).map((hit) => [hit.pageId, hit.block])).toEqual([
      [id, 'w:n1'],
    ]);
    expect((await demo.searchPages('lundi')).map((hit) => hit.block)).toEqual(['w:c1']);
    expect(await demo.searchPages('pen')).toEqual([]);
    await demo.writeWhiteboard(id, {
      items: [note('n5', 9000, 9000, 'Hirondelle')],
      removed: ['n1'],
    });
    expect((await demo.searchPages('hirondelle')).map((hit) => hit.block)).toEqual(['w:n5']);
    expect(await demo.searchPages('lumineuse')).toEqual([]);
  });
});
