import { describe, expect, it, vi } from 'vitest';
import { lightWhiteboard, whiteboardRegions, writeWhiteboard } from '@/lib/backend/demoWhiteboard';
import { BackendError } from '@/lib/backend/errors';
import type { RegionKey, WhiteboardWrite, WhiteboardWritten } from '@/lib/types';
import type { Rect } from './geometry';
import { boardStroke, type BoardStroke } from './model';
import { BoardSession, type BoardBackend } from './session';

// Le tableau ouvert (`session.ts`) devant un cœur imité par le moteur de démonstration
// (`demoWhiteboard.ts`, tenu d'accord avec le cœur par `whiteboard_rules.json`) : lecture des
// régions, écriture d'un tracé, gomme, annulation, refus, attente d'un journal, journal reçu,
// identifiant renommé, objet inconnu gardé à l'identique.

const stroke = (id: string, x: number, y: number, z?: string) => ({
  id,
  type: 'stroke',
  ...(z ? { z } : {}),
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x, y, p: 0.5 },
    { x: x + 40, y: y + 10, p: 0.5 },
  ],
});
/** Un objet d'une version plus récente, avec un champ que cette version ne connaît pas. */
const sticker = {
  id: 'x1',
  type: 'sticker',
  z: 'a2',
  x: 300,
  y: 300,
  width: 80,
  height: 80,
  glue: 7,
};
const note = {
  id: 'n1',
  type: 'note',
  z: 'a1',
  x: 100,
  y: 100,
  width: 200,
  height: 200,
  text: 'Idée',
};
const frame = {
  id: 'c1',
  type: 'frame',
  z: 'a0',
  x: -40,
  y: -40,
  width: 900,
  height: 600,
  title: 'Plan',
};

function core(items: unknown[], background = 'dots') {
  let content: unknown = { schema: 1, background, items };
  const reads: RegionKey[][] = [];
  const writes: Partial<WhiteboardWrite>[] = [];
  /** Refus de la prochaine écriture, et réponse retouchée (identifiant renommé). */
  const next: { error?: unknown; patch?: (written: WhiteboardWritten) => WhiteboardWritten } = {};
  /**
   * Lectures retenues : chacune a pris son instantané à l'appel et ne répond qu'à `release`,
   * comme une lecture que le cœur sert avant l'écriture qui la suit.
   */
  const gate = { held: false, waiting: [] as (() => void)[] };
  const backend: BoardBackend = {
    async getWhiteboardRegions(_id, keys) {
      reads.push(keys);
      const found = whiteboardRegions(content, keys);
      if (gate.held) await new Promise<void>((resolve) => gate.waiting.push(resolve));
      return found;
    },
    async writeWhiteboard(id, write) {
      writes.push(structuredClone(write));
      if (next.error) {
        const error = next.error;
        next.error = undefined;
        throw error;
      }
      const done = writeWhiteboard(
        content,
        { items: [], removed: [], places: [], background: null, ...write },
        id,
        1,
        'avant',
      );
      content = done.content;
      const written = next.patch ? next.patch(done.written) : done.written;
      next.patch = undefined;
      return written;
    },
  };
  return {
    backend,
    reads,
    writes,
    next,
    holdReads: () => void (gate.held = true),
    releaseReads: async () => {
      gate.held = false;
      gate.waiting.splice(0).forEach((resolve) => resolve());
      await tick();
    },
    light: () => lightWhiteboard(content),
    all: () => (content as { items: { id: string }[] }).items,
    set: (items: unknown[]) => (content = { schema: 1, background, items }),
  };
}

const ALL: Rect = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 };
const ORIGIN: RegionKey = { rx: 0, ry: 0 };
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function opened(items: unknown[], hooks: ConstructorParameters<typeof BoardSession>[2] = {}) {
  const fake = core(items);
  const session = new BoardSession('tableau', fake.backend, hooks);
  session.open(fake.light());
  return { ...fake, session };
}
const fresh = (id: string, x: number, y: number): BoardStroke =>
  boardStroke({
    id,
    tool: 'pen',
    color: 'currentColor',
    size: 4,
    points: [
      { x, y, p: 0.5 },
      { x: x + 30, y: y + 5, p: 0.5 },
    ],
  });
const ids = (session: BoardSession) => session.strokesIn(ALL).map((s) => s.id);

describe('ouvrir et lire', () => {
  it('ouvre l’enveloppe sans lire un seul objet de région', async () => {
    const { session, reads } = await opened([frame, note, sticker, stroke('s1', 10, 10, 'a3')]);
    expect(session.background).toBe('dots');
    expect(session.frames.map((f) => f.id)).toEqual(['c1']);
    expect(session.count()).toBe(4);
    expect(session.empty).toBe(false);
    // « Tout afficher » : bornes des régions et des cadres, sans lecture.
    expect(session.bounds()).toEqual({ x0: -40, y0: -40, x1: 860, y1: 560 });
    expect(reads).toEqual([]);
    expect(ids(session)).toEqual([]);
    expect(session.ready(ALL)).toBe(false);
  });

  it('lit une région quand la vue la demande, une seule fois', async () => {
    const far = stroke('loin', 5000, 5000, 'a9');
    const { session, reads } = await opened([note, stroke('s1', 10, 10, 'a3'), far]);
    const changed = vi.fn();
    session.subscribe(changed);
    session.need([ORIGIN]);
    session.need([ORIGIN]);
    await tick();
    expect(reads).toEqual([[ORIGIN]]);
    expect(ids(session)).toEqual(['s1']);
    expect(session.objectsIn(ALL).map((o) => o.id)).toEqual(['n1']);
    expect(changed).toHaveBeenCalled();
    session.need([ORIGIN]);
    await tick();
    expect(reads).toHaveLength(1);
    // Prête là où tout est lu ; pas là où une région attend encore.
    expect(session.ready({ x0: 0, y0: 0, x1: 500, y1: 500 })).toBe(true);
    expect(session.ready({ x0: 4000, y0: 4000, x1: 6000, y1: 6000 })).toBe(false);
  });

  it('lit par lots, les régions les plus proches du centre d’abord', async () => {
    const items = Array.from({ length: 250 }, (_, i) => stroke(`s${i}`, i * 2048 + 10, 10));
    const { session, reads } = await opened(items);
    const keys = Array.from({ length: 250 }, (_, i) => ({ rx: i, ry: 0 }));
    session.need(keys, { x: 249.5 * 2048, y: 0 });
    // Quatre lots de 48 partent de front ; les suivants attendent qu'un lot revienne.
    expect(reads.map((batch) => batch.length)).toEqual([48, 48, 48, 48]);
    expect(reads[0][0]).toEqual({ rx: 249, ry: 0 });
    for (let i = 0; i < 4; i++) await tick();
    expect(reads.map((batch) => batch.length)).toEqual([48, 48, 48, 48, 48, 10]);
    expect(session.loadedRegions).toBe(250);
  });

  it('une lecture manquée ne bloque rien : la région est redemandée', async () => {
    vi.useFakeTimers();
    const fake = core([stroke('s1', 10, 10)]);
    const real = fake.backend.getWhiteboardRegions;
    fake.backend.getWhiteboardRegions = vi.fn().mockRejectedValueOnce(new Error('occupé'));
    const onInk = vi.fn();
    const session = new BoardSession('tableau', fake.backend, { onInk });
    session.open(fake.light());
    session.need([ORIGIN]);
    await vi.advanceTimersByTimeAsync(0);
    expect(ids(session)).toEqual([]);
    // Un peu plus tard, la vue est relancée ; elle redemande la région.
    await vi.advanceTimersByTimeAsync(2000);
    expect(onInk).toHaveBeenCalledWith(null, false);
    fake.backend.getWhiteboardRegions = real;
    session.need([ORIGIN]);
    await vi.advanceTimersByTimeAsync(0);
    expect(ids(session)).toEqual(['s1']);
    vi.useRealTimers();
  });
});

describe('écrire un tracé', () => {
  it('le montre aussitôt, l’écrit en un appel, et le range où le cœur le dit', async () => {
    const onInk = vi.fn();
    const { session, writes } = await opened([note], { onInk });
    session.need([ORIGIN]);
    await tick();
    const drawn = fresh('neuf', 600, 600);
    const done = session.commit({ remove: [], put: [drawn] });
    // À l'écran avant la réponse, et ses tuiles à repeindre tout de suite.
    expect(ids(session)).toEqual(['neuf']);
    expect(onInk).toHaveBeenLastCalledWith(drawn.box, true);
    await done;
    // Un seul appel, avec l'objet entier, sans clé d'empilement : le cœur le place.
    expect(writes).toHaveLength(1);
    expect(writes[0].removed).toEqual([]);
    expect(writes[0].items).toEqual([
      {
        id: 'neuf',
        type: 'stroke',
        tool: 'pen',
        color: 'currentColor',
        size: 4,
        points: drawn.points,
      },
    ]);
    // La réponse donne la clé `z` et la région.
    const stored = session.stroke('neuf')!;
    expect(stored.z).toMatch(/^[a-z]/);
    expect(stored.raw.z).toBe(stored.z);
    expect(session.count()).toBe(2);
  });

  it('un tracé dans une région neuve y entre, et « tout afficher » le voit', async () => {
    const { session } = await opened([]);
    expect(session.empty).toBe(true);
    await session.commit({ remove: [], put: [fresh('loin', 9000, -5000)] });
    expect(session.empty).toBe(false);
    expect(ids(session)).toEqual(['loin']);
    expect(session.bounds()).toMatchObject({ x0: 8998, y1: -4993 });
    // La région existe maintenant, lue : rien n'est redemandé pour elle.
    expect(session.ready(ALL)).toBe(true);
  });

  it('gomme : le tracé retiré part du cœur, un tracé inconnu ici est ignoré', async () => {
    const { session, writes, all } = await opened([
      stroke('s1', 10, 10, 'a1'),
      stroke('s2', 90, 90, 'a2'),
    ]);
    session.need([ORIGIN]);
    await tick();
    await session.commit({ remove: ['s1', 'fantôme'], put: [] });
    expect(writes[0]).toMatchObject({ removed: ['s1'], items: [] });
    expect(ids(session)).toEqual(['s2']);
    expect(all().map((item) => item.id)).toEqual(['s2']);
    // Rien à faire : rien n'est envoyé.
    await session.commit({ remove: ['fantôme'], put: [] });
    expect(writes).toHaveLength(1);
  });

  it('un tracé déplacé change de région avec la réponse du cœur', async () => {
    const { session } = await opened([stroke('s1', 10, 10, 'a1')]);
    session.need([ORIGIN]);
    await tick();
    const old = session.stroke('s1')!;
    const moved = boardStroke(
      { ...old, points: old.points.map((p) => ({ ...p, x: p.x + 5000 })) },
      old,
    );
    await session.commit({ remove: [], put: [moved] });
    expect(ids(session)).toEqual(['s1']);
    expect(session.stroke('s1')!.box.x0).toBe(5008);
    // L'ancienne région, vidée, n'existe plus ; la nouvelle porte le tracé.
    expect([...session.regionSummaries].map((s) => [s.rx, s.ry, s.count])).toEqual([[2, 0, 1]]);
    expect(session.stroke('s1')!.z).toBe('a1');
  });
});

describe('annuler et rétablir', () => {
  it('annule un tracé, le rétablit, puis annule une gomme', async () => {
    const { session, all } = await opened([stroke('s1', 10, 10, 'a1')]);
    session.need([ORIGIN]);
    await tick();
    expect([session.canUndo, session.canRedo]).toEqual([false, false]);
    await session.commit({ remove: [], put: [fresh('neuf', 200, 200)] });
    expect(session.canUndo).toBe(true);
    await session.undo();
    expect(ids(session)).toEqual(['s1']);
    expect(all().map((i) => i.id)).toEqual(['s1']);
    expect([session.canUndo, session.canRedo]).toEqual([false, true]);
    await session.redo();
    expect(ids(session).sort()).toEqual(['neuf', 's1']);
    // Gomme, puis annulation : le tracé revient à sa place dans l'empilement.
    await session.commit({ remove: ['s1'], put: [] });
    expect(ids(session)).toEqual(['neuf']);
    await session.undo();
    expect(ids(session)).toEqual(['s1', 'neuf']);
    expect(session.stroke('s1')!.z).toBe('a1');
    expect(all().find((i) => i.id === 's1')).toMatchObject({ z: 'a1' });
  });

  it('un nouveau geste vide ce qui pouvait se rétablir', async () => {
    const { session } = await opened([]);
    await session.commit({ remove: [], put: [fresh('a', 0, 0)] });
    await session.undo();
    await session.commit({ remove: [], put: [fresh('b', 0, 0)] });
    expect(session.canRedo).toBe(false);
    await session.redo();
    expect(ids(session)).toEqual(['b']);
  });
});

describe('rien n’est réécrit sans y toucher', () => {
  it('un objet inconnu est gardé à l’identique après tracé, gomme et annulation', async () => {
    const { session, writes, all } = await opened([
      frame,
      note,
      sticker,
      stroke('s1', 10, 10, 'a3'),
    ]);
    session.need([ORIGIN]);
    await tick();
    const unknown = session.objectsIn(ALL).find((o) => o.id === 'x1')!;
    // Il se dessine comme une boîte, à sa place, avec l'objet enregistré intact.
    expect(unknown).toMatchObject({ kind: 'unknown', x: 300, y: 300, width: 80, height: 80 });
    expect(unknown.raw).toEqual(sticker);
    await session.commit({ remove: [], put: [fresh('neuf', 320, 320)] });
    await session.commit({ remove: ['s1'], put: [] });
    await session.undo();
    await session.undo();
    // Aucune écriture n'a nommé autre chose que des tracés.
    for (const write of writes) {
      const written = (write.items ?? []) as { type: string }[];
      expect(written.every((item) => item.type === 'stroke')).toBe(true);
      expect((write.removed ?? []).every((id) => id === 's1' || id === 'neuf')).toBe(true);
      expect(write.background).toBeUndefined();
    }
    const kept = (id: string) => all().find((item) => item.id === id);
    expect(kept('x1')).toEqual(sticker);
    expect(kept('n1')).toEqual(note);
    expect(kept('c1')).toEqual(frame);
  });

  it('le fond s’écrit seul, par un champ de l’enveloppe', async () => {
    const { session, writes, light } = await opened([note]);
    await session.setBackground('grid');
    expect(writes).toEqual([{ background: 'grid' }]);
    expect((light() as { background: string }).background).toBe('grid');
    // Le même fond : rien n'est envoyé.
    await session.setBackground('grid');
    expect(writes).toHaveLength(1);
  });
});

describe('écriture refusée', () => {
  it('est défaite à l’écran, retirée de l’historique, et dite', async () => {
    const onError = vi.fn();
    const { session, next, reads } = await opened([stroke('s1', 10, 10, 'a1')], { onError });
    session.need([ORIGIN]);
    await tick();
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau/neuf');
    await session.commit({ remove: ['s1'], put: [fresh('neuf', 50, 50)] });
    expect(ids(session)).toEqual(['s1']);
    expect(session.canUndo).toBe(false);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'whiteboardOutOfBounds' }),
      0,
    );
    expect(session.held).toEqual([]);
    // L'état d'ici n'est plus sûr : la région est relue, et le tracé défait n'y est qu'une fois.
    session.need([ORIGIN]);
    await tick();
    expect(reads).toHaveLength(2);
    expect(ids(session)).toEqual(['s1']);
    expect(session.count()).toBe(1);
  });

  it.each([
    ['une erreur ordinaire', 'whiteboardOutOfBounds'],
    ['une région qui attend son journal', 'awaitingJournal'],
  ] as const)(
    '« Annuler » refusé par %s : l’écran d’avant revient, le geste reste à annuler',
    async (_label, code) => {
      const onError = vi.fn();
      const { session, next, all, reads } = await opened([stroke('s1', 10, 10, 'a1')], {
        onError,
      });
      session.need([ORIGIN]);
      await tick();
      await session.commit({ remove: ['s1'], put: [] });
      next.error = new BackendError(code, 'tableau');
      await session.undo();
      // Le cœur n'a pas repris le tracé : il n'est pas à l'écran, ni gardé pour plus tard.
      expect(all()).toEqual([]);
      expect(ids(session)).toEqual([]);
      expect(session.held).toEqual([]);
      expect(session.count()).toBe(0);
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code }), 0);
      // La gomme est toujours faite : elle peut encore s'annuler, et rien n'est à rétablir.
      expect([session.canUndo, session.canRedo]).toEqual([true, false]);
      await session.undo();
      expect(all().map((item) => item.id)).toEqual(['s1']);
      session.need([ORIGIN]);
      await tick();
      expect(ids(session)).toEqual(['s1']);
      expect(session.count()).toBe(1);
      expect(reads.length).toBeGreaterThan(1);
    },
  );

  it.each([
    ['une erreur ordinaire', 'whiteboardOutOfBounds'],
    ['une région qui attend son journal', 'awaitingJournal'],
  ] as const)(
    '« Rétablir » refusé par %s : le tracé annulé le reste, et peut encore se rétablir',
    async (_label, code) => {
      const onError = vi.fn();
      const { session, next, all } = await opened([stroke('s1', 10, 10, 'a1')], { onError });
      session.need([ORIGIN]);
      await tick();
      await session.commit({ remove: [], put: [fresh('neuf', 200, 200)] });
      await session.undo();
      next.error = new BackendError(code, 'tableau');
      await session.redo();
      expect(all().map((item) => item.id)).toEqual(['s1']);
      expect(ids(session)).toEqual(['s1']);
      expect(session.held).toEqual([]);
      expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code }), 0);
      expect([session.canUndo, session.canRedo]).toEqual([false, true]);
      await session.redo();
      expect(
        all()
          .map((item) => item.id)
          .sort(),
      ).toEqual(['neuf', 's1']);
      expect(ids(session)).toEqual(['s1', 'neuf']);
      expect([session.canUndo, session.canRedo]).toEqual([true, false]);
    },
  );

  it('« Annuler » refusé après un autre « Annuler » : l’historique garde l’ordre des gestes', async () => {
    const { session, next, all } = await opened([]);
    await session.commit({ remove: [], put: [fresh('a', 0, 0)] });
    await session.commit({ remove: [], put: [fresh('b', 100, 0)] });
    // « b » annulé (refusé), puis « a » annulé (accepté) avant que le refus ne revienne.
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau');
    const first = session.undo();
    const second = session.undo();
    await Promise.all([first, second]);
    expect(all().map((item) => item.id)).toEqual(['b']);
    expect(ids(session)).toEqual(['b']);
    // « b » est toujours fait et s'annule ; « a » se rétablit.
    expect([session.canUndo, session.canRedo]).toEqual([true, true]);
    await session.undo();
    expect(all()).toEqual([]);
    await session.redo();
    await session.redo();
    expect(
      all()
        .map((item) => item.id)
        .sort(),
    ).toEqual(['a', 'b']);
  });

  it('« Annuler » refusé après un nouveau geste : il reprend son rang, sous ce geste', async () => {
    const { session, next } = await opened([]);
    await session.commit({ remove: [], put: [fresh('a', 0, 0)] });
    await session.commit({ remove: [], put: [fresh('b', 100, 0)] });
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau');
    const undo = session.undo();
    const drawn = session.commit({ remove: [], put: [fresh('c', 200, 0)] });
    await Promise.all([undo, drawn]);
    expect(ids(session).sort()).toEqual(['a', 'b', 'c']);
    // Le dernier geste s'annule d'abord, puis celui dont l'annulation avait été refusée.
    await session.undo();
    expect(ids(session).sort()).toEqual(['a', 'b']);
    await session.undo();
    expect(ids(session)).toEqual(['a']);
  });

  it('« Rétablir » refusé après un nouveau geste : il sort de l’historique', async () => {
    const { session, next } = await opened([]);
    await session.commit({ remove: [], put: [fresh('a', 0, 0)] });
    await session.undo();
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau');
    const redo = session.redo();
    const drawn = session.commit({ remove: [], put: [fresh('b', 100, 0)] });
    await Promise.all([redo, drawn]);
    expect(ids(session)).toEqual(['b']);
    expect(session.canRedo).toBe(false);
    await session.undo();
    expect(ids(session)).toEqual([]);
    expect(session.canUndo).toBe(false);
  });

  it('un fond refusé revient à celui d’avant', async () => {
    const onError = vi.fn();
    const { session, next } = await opened([note], { onError });
    next.error = new BackendError('awaitingJournal', 'tableau');
    await session.setBackground('lines');
    expect(session.background).toBe('dots');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('région qui attend son journal : le tracé neuf reste à l’écran, gardé, puis repart', async () => {
    const onError = vi.fn();
    const { session, next, writes, all } = await opened([stroke('s1', 10, 10, 'a1')], { onError });
    session.need([ORIGIN]);
    await tick();
    const old = session.stroke('s1')!;
    const moved = boardStroke(
      { ...old, points: old.points.map((p) => ({ ...p, y: p.y + 30 })) },
      old,
    );
    next.error = new BackendError('awaitingJournal', 'tableau');
    await session.commit({ remove: [], put: [fresh('neuf', 50, 50), moved] });
    // Rien n'est perdu en silence : le refus est dit, avec le nombre de tracés gardés.
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'awaitingJournal' }), 1);
    // Le tracé neuf est toujours dessiné ; le tracé modifié a repris sa place d'avant.
    expect(session.held.map((s) => s.id)).toEqual(['neuf']);
    expect(ids(session).sort()).toEqual(['neuf', 's1']);
    expect(session.stroke('s1')!.box).toEqual(old.box);
    expect(all().map((i) => i.id)).toEqual(['s1']);
    expect(session.count()).toBe(2);
    // L'attente est levée : il repart, et le cœur le range.
    await session.retryHeld();
    expect(session.held).toEqual([]);
    expect(writes.at(-1)!.items).toHaveLength(1);
    expect(
      all()
        .map((i) => i.id)
        .sort(),
    ).toEqual(['neuf', 's1']);
    expect(session.stroke('neuf')!.z).toMatch(/^[a-z]/);
    // Renvoyé, c'est un tracé neuf : l'annuler le retire, au lieu de le réécrire.
    await session.undo();
    expect(all().map((i) => i.id)).toEqual(['s1']);
    expect(ids(session)).toEqual(['s1']);
  });
});

describe('journal reçu pendant que le tableau est ouvert', () => {
  it('reprend l’enveloppe et relit les régions, sans perdre ce qui attend sa réponse', async () => {
    const fake = core([frame, stroke('s1', 10, 10, 'a1')]);
    const onInk = vi.fn();
    const session = new BoardSession('tableau', fake.backend, { onInk });
    session.open(fake.light());
    session.need([ORIGIN]);
    await tick();
    // Un tracé écrit ici, dont la réponse n'est pas encore venue.
    const pending = session.commit({ remove: [], put: [fresh('ici', 400, 400)] });
    // Un autre appareil a ajouté un tracé, retiré le cadre et changé le fond.
    const remote = [stroke('s1', 10, 10, 'a1'), stroke('ailleurs', 700, 80, 'a5')];
    session.refresh(lightWhiteboard({ schema: 1, background: 'lines', items: remote }));
    expect(session.background).toBe('lines');
    expect(session.frames).toEqual([]);
    expect(onInk).toHaveBeenLastCalledWith(null, false);
    // En attendant la relecture, ce qui était lu reste affiché, et le tracé d'ici aussi.
    expect(ids(session).sort()).toEqual(['ici', 's1']);
    await pending;
    fake.set([...remote, ...fake.all().filter((i) => i.id === 'ici')]);
    session.need([ORIGIN]);
    await tick();
    expect(ids(session).sort()).toEqual(['ailleurs', 'ici', 's1']);
    expect(fake.reads).toHaveLength(2);
  });

  it('une région disparue chez l’autre appareil disparaît ici', async () => {
    const { session } = await opened([stroke('s1', 10, 10, 'a1'), stroke('loin', 5000, 10, 'a2')]);
    session.need([ORIGIN, { rx: 2, ry: 0 }]);
    await tick();
    expect(ids(session)).toEqual(['s1', 'loin']);
    session.refresh(lightWhiteboard({ schema: 1, items: [stroke('s1', 10, 10, 'a1')] }));
    expect(ids(session)).toEqual(['s1']);
    expect(session.loadedRegions).toBe(1);
  });

  it('une région relue ne ramène pas un tracé dans son état d’avant l’écriture en cours', async () => {
    // La lecture part avant l'écriture et revient après : elle rend le tracé d'avant.
    const fake = core([stroke('s1', 10, 10, 'a1')]);
    const session = new BoardSession('tableau', fake.backend);
    session.open(fake.light());
    session.need([ORIGIN]);
    await tick();
    const stale = whiteboardRegions({ items: [stroke('s1', 10, 10, 'a1')] }, [ORIGIN]);
    const read = fake.backend.getWhiteboardRegions;
    let release: () => void = () => {};
    fake.backend.getWhiteboardRegions = () =>
      new Promise((resolve) => (release = () => resolve(stale)));
    session.refresh(fake.light());
    session.need([ORIGIN]);
    const old = session.stroke('s1')!;
    const moved = boardStroke(
      { ...old, points: old.points.map((p) => ({ ...p, x: p.x + 100 })) },
      old,
    );
    let answer: () => void = () => {};
    const write = fake.backend.writeWhiteboard;
    fake.backend.writeWhiteboard = (id, patch) =>
      new Promise((resolve) => (answer = () => void write(id, patch).then(resolve)));
    const done = session.commit({ remove: [], put: [moved] });
    release();
    await tick();
    // La région relue portait l'ancien tracé : celui d'ici, pas encore confirmé, l'emporte.
    expect(session.stroke('s1')!.box.x0).toBe(108);
    answer();
    await done;
    expect(session.stroke('s1')!.box.x0).toBe(108);
    fake.backend.getWhiteboardRegions = read;
  });
});

describe('lecture partie avant une écriture, revenue après elle', () => {
  const FAR: RegionKey = { rx: 2, ry: 0 };
  const shifted = (old: BoardStroke, dx: number) =>
    boardStroke({ ...old, points: old.points.map((p) => ({ ...p, x: p.x + dx })) }, old);

  it('première lecture : le tracé dessiné entre-temps reste, et la région est relue', async () => {
    const onInk = vi.fn();
    const { session, reads, holdReads, releaseReads } = await opened([stroke('s1', 10, 10, 'a1')], {
      onInk,
    });
    holdReads();
    session.need([ORIGIN]);
    await session.commit({ remove: [], put: [fresh('neuf', 600, 600)] });
    expect(ids(session)).toEqual(['neuf']);
    // La lecture arrive avec la région d'avant le tracé : il n'est pas remplacé.
    onInk.mockClear();
    await releaseReads();
    expect(ids(session)).toEqual(['s1', 'neuf']);
    expect(session.stroke('neuf')!.z).toMatch(/^[a-z]/);
    // Ses tuiles sont repeintes, et le dessin suivant redemande la région, une fois.
    expect(onInk).toHaveBeenCalled();
    session.need([ORIGIN]);
    await tick();
    session.need([ORIGIN]);
    await tick();
    expect(reads).toEqual([[ORIGIN], [ORIGIN]]);
    expect(ids(session)).toEqual(['s1', 'neuf']);
    expect(session.count()).toBe(2);
  });

  it('première lecture d’une région où un tracé arrive : il y reste, avec ce qu’elle portait', async () => {
    const { session, reads, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
      stroke('loin', 5000, 10, 'a2'),
    ]);
    session.need([ORIGIN]);
    await tick();
    holdReads();
    session.need([FAR]);
    await session.commit({ remove: [], put: [shifted(session.stroke('s1')!, 5100)] });
    await releaseReads();
    expect(ids(session)).toEqual(['s1', 'loin']);
    expect(session.stroke('s1')!.box.x0).toBe(5108);
    session.need([ORIGIN, FAR]);
    await tick();
    expect(reads.at(-1)).toEqual([FAR]);
    expect(ids(session)).toEqual(['s1', 'loin']);
  });

  it('relecture après un journal : le tracé gommé entre-temps ne revient pas', async () => {
    const { session, reads, light, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
      stroke('s2', 90, 90, 'a2'),
    ]);
    session.need([ORIGIN]);
    await tick();
    session.refresh(light());
    holdReads();
    session.need([ORIGIN]);
    await session.commit({ remove: ['s1'], put: [] });
    await releaseReads();
    expect(ids(session)).toEqual(['s2']);
    session.need([ORIGIN]);
    await tick();
    expect(reads).toHaveLength(3);
    expect(ids(session)).toEqual(['s2']);
  });

  it('relecture après un journal : le tracé déplacé garde sa place, dans sa région', async () => {
    const { session, light, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
      stroke('s2', 90, 90, 'a2'),
    ]);
    session.need([ORIGIN]);
    await tick();
    session.refresh(light());
    holdReads();
    session.need([ORIGIN]);
    await session.commit({ remove: [], put: [shifted(session.stroke('s1')!, 100)] });
    await releaseReads();
    expect(ids(session)).toEqual(['s1', 's2']);
    expect(session.stroke('s1')!.box.x0).toBe(108);
  });

  it('relecture de la région qu’un tracé quitte et de celle où il arrive : il n’est qu’à sa place', async () => {
    const { session, light, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
      stroke('s2', 90, 90, 'a2'),
      stroke('loin', 5000, 10, 'a3'),
    ]);
    session.need([ORIGIN, FAR]);
    await tick();
    session.refresh(light());
    holdReads();
    session.need([ORIGIN, FAR]);
    await session.commit({ remove: [], put: [shifted(session.stroke('s1')!, 5100)] });
    await releaseReads();
    expect(ids(session)).toEqual(['s1', 's2', 'loin']);
    expect(session.stroke('s1')!.box.x0).toBe(5108);
    // Relues toutes les deux, elles disent la même chose.
    session.need([ORIGIN, FAR]);
    await tick();
    expect(ids(session)).toEqual(['s1', 's2', 'loin']);
    expect(session.stroke('s1')!.box.x0).toBe(5108);
  });

  it('lecture partie pendant une écriture : le tracé gommé ne revient pas avec elle', async () => {
    const fake = core([stroke('s1', 10, 10, 'a1'), stroke('s2', 90, 90, 'a2')]);
    const session = new BoardSession('tableau', fake.backend);
    session.open(fake.light());
    session.need([ORIGIN]);
    await tick();
    // L'écriture est en route ; le cœur sert d'abord la lecture qui part après elle.
    const write = fake.backend.writeWhiteboard;
    let answer: () => void = () => {};
    fake.backend.writeWhiteboard = (id, patch) =>
      new Promise((resolve) => (answer = () => void write(id, patch).then(resolve)));
    const done = session.commit({ remove: ['s1'], put: [] });
    session.refresh(fake.light());
    session.need([ORIGIN]);
    await tick();
    expect(ids(session)).toEqual(['s2']);
    answer();
    await done;
    expect(ids(session)).toEqual(['s2']);
  });

  it('une écriture refusée pendant une lecture en demande une autre', async () => {
    const { session, next, reads, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
    ]);
    holdReads();
    session.need([ORIGIN]);
    next.error = new BackendError('whiteboardOutOfBounds', 'tableau');
    await session.commit({ remove: [], put: [fresh('neuf', 50, 50)] });
    await releaseReads();
    expect(ids(session)).toEqual(['s1']);
    session.need([ORIGIN]);
    await tick();
    expect(reads).toHaveLength(2);
  });

  it('un journal reçu pendant une lecture en demande une autre', async () => {
    const { session, reads, light, set, holdReads, releaseReads } = await opened([
      stroke('s1', 10, 10, 'a1'),
    ]);
    holdReads();
    session.need([ORIGIN]);
    set([stroke('s1', 10, 10, 'a1'), stroke('ailleurs', 700, 80, 'a5')]);
    session.refresh(light());
    await releaseReads();
    // La lecture date d'avant le journal : la région reste à relire.
    expect(ids(session)).toEqual(['s1']);
    session.need([ORIGIN]);
    await tick();
    expect(reads).toHaveLength(2);
    expect(ids(session)).toEqual(['s1', 'ailleurs']);
  });

  it('une relecture manquée reste à faire', async () => {
    vi.useFakeTimers();
    try {
      const fake = core([stroke('s1', 10, 10, 'a1')]);
      const session = new BoardSession('tableau', fake.backend);
      session.open(fake.light());
      session.need([ORIGIN]);
      await vi.advanceTimersByTimeAsync(0);
      fake.set([stroke('s1', 10, 10, 'a1'), stroke('ailleurs', 700, 80, 'a5')]);
      session.refresh(fake.light());
      const read = fake.backend.getWhiteboardRegions;
      fake.backend.getWhiteboardRegions = () => Promise.reject(new Error('lecture manquée'));
      session.need([ORIGIN]);
      await vi.advanceTimersByTimeAsync(0);
      fake.backend.getWhiteboardRegions = read;
      session.need([ORIGIN]);
      await vi.advanceTimersByTimeAsync(0);
      expect(ids(session)).toEqual(['s1', 'ailleurs']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('identifiant renommé par le cœur', () => {
  it('la région du doublon est relue, pour suivre son nouvel identifiant', async () => {
    // Le même tracé dans deux régions (déplacé pendant qu'un autre appareil le retouchait).
    const { session, next, reads, set } = await opened([
      stroke('double', 10, 10, 'a1'),
      { ...stroke('double', 5000, 10, 'a1') },
    ]);
    session.need([ORIGIN, { rx: 2, ry: 0 }]);
    await tick();
    expect(reads).toHaveLength(1);
    const first = session.strokesIn({ x0: 0, y0: 0, x1: 100, y1: 100 })[0];
    const recolored = boardStroke({ ...first, color: '#cf5548' }, first);
    // Le cœur vise le premier et renomme le second : la réponse le dit.
    next.patch = (written) => ({
      ...written,
      renamed: [{ from: 'double', to: 'double~2,0~2', region: { rx: 2, ry: 0 } }],
    });
    set([
      { ...stroke('double', 10, 10, 'a1'), color: '#cf5548' },
      { ...stroke('double~2,0~2', 5000, 10, 'a1') },
    ]);
    await session.commit({ remove: [], put: [recolored] });
    await tick();
    // La région du doublon a été relue : son tracé porte le nouvel identifiant.
    expect(reads.at(-1)).toContainEqual({ rx: 2, ry: 0 });
    expect(ids(session).sort()).toEqual(['double', 'double~2,0~2']);
    expect(session.stroke('double~2,0~2')!.box.x0).toBe(4998);
  });
});

describe('fermeture', () => {
  it('une réponse arrivée après la fermeture ne touche plus à rien', async () => {
    const onInk = vi.fn();
    const onError = vi.fn();
    const { session, next } = await opened([], { onInk, onError });
    next.error = new BackendError('awaitingJournal', 'tableau');
    const done = session.commit({ remove: [], put: [fresh('a', 0, 0)] });
    onInk.mockClear();
    session.close();
    await done;
    await session.settled();
    expect(onInk).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });
});
