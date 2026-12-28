// Un modèle posé sur un tableau ouvert (ADR 0023 § 8, lot W1.8), devant un cœur imité par le
// moteur de démonstration : une seule écriture, un seul geste à annuler, au-dessus de
// l'empilement, sans doublon ni objet remplacé, rien à moitié ; et ce que le tableau occupe,
// tout le tableau, pour décider où le modèle se pose.
import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '@/lib/backend/errors';
import { BOARD_TEMPLATES } from './activeBoard';
import { grown, intersects, regionsToRead, type Rect } from './geometry';
import { itemBox } from './model';
import { newObject } from './objects';
import { BoardSession } from './session';
import { boardTemplate, boardTemplateContent, freePlace, groupBox } from './templates';
import { core, frame, note, stroke, tick } from './test-fixtures/board';

const ALL: Rect = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 };

async function ready(items: unknown[], hooks: ConstructorParameters<typeof BoardSession>[2] = {}) {
  const fake = core(items);
  const session = new BoardSession('tableau', fake.backend, hooks);
  session.open(fake.light());
  session.need(regionsToRead(ALL, session.regionSummaries));
  await tick();
  return { ...fake, session };
}
type Stored = { id: string; type: string; z: string } & Record<string, unknown>;
const stored = (all: () => { id: string }[]) => all() as unknown as Stored[];
const byId = (a: { id?: unknown }, b: { id?: unknown }) => (String(a.id) < String(b.id) ? -1 : 1);
const stacked = (all: () => { id: string }[]) =>
  [...stored(all)].sort((a, b) => (a.z < b.z ? -1 : 1)).map((item) => item.id);

describe.each(BOARD_TEMPLATES)('modèle « %s » posé sur un tableau ouvert', (id) => {
  it('tableau vide : une seule écriture, tout le modèle, sans clé `z`', async () => {
    const { session, writes, all } = await ready([]);
    const objects = boardTemplate(id);
    // Relevé avant l'envoi : la réponse du cœur écrit sa clé sur l'objet même.
    const sent = objects.map((object) => ({ ...object.raw }));
    await session.commit({ remove: [], put: objects });
    expect(writes).toHaveLength(1);
    expect(writes[0].items).toEqual(sent);
    expect(writes[0].removed ?? []).toEqual([]);
    expect(writes[0].places).toBeUndefined();
    for (const item of writes[0].items!) expect('z' in (item as object)).toBe(false);
    // Le cœur a tout, empilé dans l'ordre de la liste : cadres dessous, post-its dessus.
    expect(stacked(all)).toEqual(objects.map((object) => object.id));
    expect(session.count()).toBe(objects.length);
    expect(session.frames).toHaveLength(objects.filter((o) => o.kind === 'frame').length);
    // Et l'écran aussi, avec les clés du cœur.
    for (const object of objects)
      expect(session.object(object.id)!.z).toBe(stored(all).find((i) => i.id === object.id)!.z);
  });

  it('tableau plein : au-dessus de tout ce qui était là, sans y toucher', async () => {
    const before = [frame, note, stroke('s1', 420, 420, 'a5')];
    const { session, all } = await ready(before);
    const kept = structuredClone(stored(all));
    const objects = boardTemplate(id, { x: 3000, y: 0 });
    await session.commit({ remove: [], put: objects });
    expect(stacked(all)).toEqual(['c1', 'n1', 's1', ...objects.map((object) => object.id)]);
    expect(
      stored(all)
        .filter((item) => ['c1', 'n1', 's1'].includes(item.id))
        .sort(byId),
    ).toEqual(kept.sort(byId));
  });

  it('annuler le retire d’un geste, rétablir le rend en entier, sous les mêmes identifiants', async () => {
    const { session, writes, all } = await ready([note]);
    const objects = boardTemplate(id);
    const sent = objects.map((object) => ({ ...object.raw }));
    await session.commit({ remove: [], put: objects });
    expect(session.canUndo).toBe(true);
    await session.undo();
    expect(stacked(all)).toEqual(['n1']);
    expect(session.count()).toBe(1);
    expect(session.frames).toEqual([]);
    // Un seul geste : plus rien à annuler, et l'annulation n'a fait qu'une écriture.
    expect(session.canUndo).toBe(false);
    expect(writes).toHaveLength(2);
    expect([...writes[1].removed!].sort()).toEqual(objects.map((object) => object.id).sort());
    await session.redo();
    expect(writes).toHaveLength(3);
    expect(stacked(all)).toEqual(['n1', ...objects.map((object) => object.id)]);
    const back = stored(all).filter((item) => item.id !== 'n1');
    expect(back.map(({ z: _z, ...rest }) => rest).sort(byId)).toEqual([...sent].sort(byId));
  });

  it('posé deux fois, et dans un tableau né de lui : ni doublon ni objet remplacé', async () => {
    // Le tableau né du modèle : celui que le catalogue crée.
    const born = boardTemplateContent(id).items;
    const { session, all } = await ready(born);
    const first = structuredClone(stored(all));
    for (const origin of [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ])
      await session.commit({ remove: [], put: boardTemplate(id, origin) });
    const ids = stored(all).map((item) => item.id);
    expect(ids).toHaveLength(born.length * 3);
    expect(new Set(ids).size).toBe(ids.length);
    // Les objets d'origine sont intacts, à leur place dans l'empilement.
    expect(
      stored(all)
        .filter((item) => first.some((old) => old.id === item.id))
        .sort(byId),
    ).toEqual(first.sort(byId));
    expect(session.count()).toBe(born.length * 3);
  });

  it('écriture refusée : rien du modèle ne reste, ni à l’écran ni à annuler', async () => {
    const onError = vi.fn();
    const { session, next, all } = await ready([note], { onError });
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau');
    await session.commit({ remove: [], put: boardTemplate(id) });
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'whiteboardOutOfBounds' }),
      0,
    );
    expect(stacked(all)).toEqual(['n1']);
    expect(session.objectsIn(ALL).map((object) => object.id)).toEqual(['n1']);
    expect(session.frames).toEqual([]);
    expect(session.count()).toBe(1);
    expect(session.canUndo).toBe(false);
  });

  it('tableau qui attend son journal : le modèle entier est gardé, puis part en une écriture', async () => {
    const onError = vi.fn();
    const { session, next, writes, all } = await ready([note], { onError });
    const objects = boardTemplate(id);
    next.error = new BackendError('awaitingJournal', 'tableau');
    await session.commit({ remove: [], put: objects });
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'awaitingJournal' }),
      objects.length,
    );
    expect(session.held.map((item) => item.id).sort()).toEqual(objects.map((o) => o.id).sort());
    expect(stacked(all)).toEqual(['n1']);
    await session.retryHeld();
    expect(session.held).toEqual([]);
    expect(writes.at(-1)!.items).toHaveLength(objects.length);
    expect(stacked(all)).toEqual(['n1', ...objects.map((object) => object.id)]);
  });
});

describe('doublon dans une écriture', () => {
  // La règle est celle du cœur (`whiteboard::tests`, « un identifiant nommé deux fois ») et le
  // moteur de démonstration la suit : rien n'en est réécrit ici, l'essai ne fait que la voir.
  it('le même identifiant deux fois : l’écriture est refusée en entier, et c’est dit', async () => {
    const onError = vi.fn();
    const { session, all } = await ready([note], { onError });
    const one = newObject('note', { x: 600, y: 600 }, { id: 'pareil' });
    const two = newObject('note', { x: 900, y: 600 }, { id: 'pareil' });
    await session.commit({ remove: [], put: [newObject('note', { x: 0, y: 900 }), one, two] });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalidContent' }), 0);
    expect(all().map((item) => item.id)).toEqual(['n1']);
    expect(session.objectsIn(ALL).map((object) => object.id)).toEqual(['n1']);
  });
});

describe('ce que le tableau occupe (occupied)', () => {
  const far = { ...note, id: 'n2', z: 'a3', x: 5000, y: 5000 };
  const touches = (boxes: Rect[], box: Rect) => boxes.some((other) => intersects(other, box));

  it('tracés, objets et cadres lus : leur boîte exacte, titre du cadre compris', async () => {
    const { session } = await ready([frame, note, stroke('s1', 2000, 100, 'a5')]);
    const boxes = session.occupied();
    expect(boxes).toContainEqual({ x0: 100, y0: 100, x1: 300, y1: 300 });
    // Le cadre « Plan » : de -40 à 860, et son titre au-dessus du bord.
    const framed = boxes.find((box) => box.x0 === -40 && box.x1 === 860)!;
    expect(framed.y1).toBe(560);
    expect(framed.y0).toBeLessThan(-40);
    expect(touches(boxes, { x0: 1990, y0: 90, x1: 2050, y1: 120 })).toBe(true);
    // Rien d'autre : le vide entre eux n'est pas pris.
    expect(touches(boxes, { x0: 1000, y0: 100, x1: 1900, y1: 500 })).toBe(false);
  });

  it('une région que la vue n’a pas lue compte quand même, par les bornes de son résumé', async () => {
    const fake = core([note, far]);
    const session = new BoardSession('tableau', fake.backend);
    session.open(fake.light());
    // Rien n'est lu : la vue est ailleurs, aucune région n'est montée.
    expect(session.objectsIn(ALL)).toEqual([]);
    const boxes = session.occupied();
    expect(touches(boxes, { x0: 150, y0: 150, x1: 160, y1: 160 })).toBe(true);
    expect(touches(boxes, { x0: 5050, y0: 5050, x1: 5060, y1: 5060 })).toBe(true);
    // Un modèle centré sur cette région non lue ne se pose donc pas dessus.
    const size = groupBox(boardTemplate('swot'))!;
    const centred: Rect = {
      x0: 5100 - (size.x1 - size.x0) / 2,
      y0: 5100 - (size.y1 - size.y0) / 2,
      x1: 5100 + (size.x1 - size.x0) / 2,
      y1: 5100 + (size.y1 - size.y0) / 2,
    };
    const shift = freePlace(centred, boxes);
    expect(shift).not.toEqual({ x: 0, y: 0 });
    const placed = grown(
      {
        x0: centred.x0 + shift.x,
        y0: centred.y0 + shift.y,
        x1: centred.x1 + shift.x,
        y1: centred.y1 + shift.y,
      },
      39,
    );
    expect(touches(boxes, placed)).toBe(false);
  });

  it('un objet rangé dans l’enveloppe compte (tableau resté entier dans son JSON)', () => {
    const session = new BoardSession('tableau', core([]).backend);
    session.open({ schema: 1, background: 'dots', items: [note] });
    expect(session.occupied()).toEqual([{ x0: 100, y0: 100, x1: 300, y1: 300 }]);
  });

  it('une région lue en entier ne compte que pour ses objets, pas pour son carré', async () => {
    const { session } = await ready([note, { ...note, id: 'n3', z: 'a4', x: 1500, y: 1500 }]);
    // Les deux post-its sont dans la région 0,0 ; entre eux, la place est libre.
    expect(touches(session.occupied(), { x0: 400, y0: 400, x1: 1400, y1: 1400 })).toBe(false);
  });

  it('ce qui vient d’être posé et attend sa réponse compte déjà', async () => {
    const { session } = await ready([]);
    const objects = boardTemplate('retrospective');
    const done = session.commit({ remove: [], put: objects });
    const box = groupBox(objects)!;
    expect(touches(session.occupied(), box)).toBe(true);
    // Le second modèle, demandé avant la réponse du premier, se pose à côté.
    expect(freePlace(box, session.occupied())).not.toEqual({ x: 0, y: 0 });
    await done;
    expect(freePlace(box, session.occupied())).not.toEqual({ x: 0, y: 0 });
  });

  it('un connecteur ne prend pas de place : il suit ses objets', async () => {
    const link = {
      id: 'k1',
      type: 'connector',
      z: 'a9',
      from: { item: 'n1', side: 'right', point: { x: 300, y: 200 } },
      to: { item: 'n2', side: 'left', point: { x: 5000, y: 5100 } },
    };
    const { session } = await ready([note, far, link]);
    // Le connecteur est lu, et sa boîte couvre l'endroit regardé : seul le choix de ne pas le
    // compter laisse la place libre.
    const [read] = session.connectors;
    expect(read.from).toEqual(link.from);
    expect(touches([itemBox(read)!], { x0: 2000, y0: 2000, x1: 3000, y1: 3000 })).toBe(true);
    expect(touches(session.occupied(), { x0: 2000, y0: 2000, x1: 3000, y1: 3000 })).toBe(false);
  });
});
