import { describe, expect, it, vi } from 'vitest';
import { BackendError } from '@/lib/backend/errors';
import { IDENTITY } from '@/features/ink/lasso';
import { newConnector, relabelConnector, restyleConnector } from './connectors';
import { regionsToRead, type Rect } from './geometry';
import { isConnector, readConnector, readObject, type BoardConnector } from './model';
import { transformObject } from './objects';
import { BoardSession } from './session';
import { core, frame, note, stroke, tick } from './test-fixtures/board';

// Connecteurs dans le tableau ouvert (`session.ts`, ADR 0023 § 3, lot W1.4), devant un cœur imité
// par le moteur de démonstration : ils s'écrivent par le même chemin que les objets, suivent
// leurs objets dans la même écriture (dernier point connu), et un bout n'est dit disparu que
// lorsque le cœur le dit.

const ALL: Rect = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 };
const second = { ...note, id: 'n2', z: 'a2', x: 600, y: 100, text: 'Suite' };
/** À cinq régions de là : pas lu tant que la vue n'y va pas. */
const far = { ...note, id: 'loin', z: 'a3', x: 9000, y: 9000, text: 'Loin' };
const connector = (id: string, from: string, to: string, more: Record<string, unknown> = {}) => ({
  id,
  type: 'connector',
  z: 'a9',
  from: { item: from, point: { x: 300, y: 200 } },
  to: { item: to, point: { x: 600, y: 200 } },
  path: 'curve',
  arrow: 'end',
  dashed: false,
  hue: null,
  label: '',
  ...more,
});

async function opened(items: unknown[], near = true) {
  const fake = core(items);
  const errors: unknown[] = [];
  const session = new BoardSession('tableau', fake.backend, {
    onError: (error) => errors.push(error),
  });
  session.open(fake.light());
  // La vue ne lit que ce qui approche de l'écran : ici la région de l'origine, ou tout.
  const look = (all = !near) =>
    session.need(all ? regionsToRead(ALL, session.regionSummaries) : [{ rx: 0, ry: 0 }]);
  look();
  await tick();
  const inCore = (id: string) =>
    fake.all().find((item) => item.id === id) as
      (Record<string, unknown> & { from: { point: unknown }; to: { point: unknown } }) | undefined;
  return { ...fake, session, look, errors, inCore };
}
const link = (session: BoardSession, id: string) => session.connector(id)!;
const lost = (session: BoardSession, id: string) => {
  const k = link(session, id);
  return [session.isLoose(k.from), session.isLoose(k.to)];
};

describe('lire', () => {
  it('un connecteur qui attend sa réponse n’entre pas dans « tout afficher »', async () => {
    const { session } = await opened([note, second]);
    const before = session.bounds();
    // Un bout sans objet connu, son dernier point très loin : montré, mais hors des bornes.
    const far = readConnector({
      ...connector('k1', 'n1', 'n2'),
      to: { point: { x: 90_000, y: 90_000 } },
    })!;
    const done = session.commit({ remove: [], put: [far] });
    expect(session.shownConnectors().map((k) => k.id)).toEqual(['k1']);
    expect(session.bounds()).toEqual(before);
    await done;
    expect(session.bounds()).toEqual(before);
  });

  it('les connecteurs sont dans l’enveloppe : tous là à l’ouverture, comptés, trouvés', async () => {
    const { session, reads } = await opened([frame, note, second, connector('k1', 'n1', 'n2')]);
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    expect(session.shownConnectors()).toBe(session.connectors);
    expect(session.count()).toBe(4);
    expect(isConnector(session.item('k1')!)).toBe(true);
    expect(session.object('k1')).toBeUndefined();
    // Un connecteur n'entre dans aucune borne : « tout afficher » ne le compte pas.
    expect(session.bounds()).toEqual({ x0: -40, y0: -40, x1: 860, y1: 560 });
    expect(reads).toHaveLength(1);
  });

  it('un bout disparu n’est pas un bout dont la région n’est pas lue', async () => {
    const { session } = await opened([
      note,
      far,
      connector('k1', 'n1', 'loin'),
      connector('k2', 'n1', 'parti'),
    ]);
    // `loin` existe, plus loin : pas lu, donc pas connu ici, mais pas disparu.
    expect(session.object('loin')).toBeUndefined();
    expect(lost(session, 'k1')).toEqual([false, false]);
    // `parti` n'existe plus : c'est le cœur qui le dit, à l'ouverture.
    expect(lost(session, 'k2')).toEqual([false, true]);
    expect(session.isLost('parti')).toBe(true);
    expect(session.isLost('loin')).toBe(false);
  });

  it('un bout sans objet du tout est sans attache, sans rien demander au cœur', async () => {
    const { session } = await opened([
      note,
      { ...connector('k1', 'n1', 'n1'), to: { point: { x: 900, y: 900 } } },
    ]);
    expect(lost(session, 'k1')).toEqual([false, true]);
  });
});

describe('écrire un connecteur', () => {
  it('neuf : montré tout de suite, écrit avec ses points, rangé dans l’enveloppe', async () => {
    const { session, writes, inCore } = await opened([note, second]);
    const made = newConnector({ item: 'n1' }, { item: 'n2' }, 'k1')!;
    const done = session.commit({ remove: [], put: [made] });
    // En attendant la réponse : à l'écran, devant les autres.
    expect(session.shownConnectors().map((k) => k.id)).toEqual(['k1']);
    expect(session.connectors).toEqual([]);
    await done;
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    expect(session.count()).toBe(3);
    // Ses derniers points connus : le côté droit de l'un (100 à 300), le côté gauche de l'autre.
    expect(writes).toHaveLength(1);
    expect(writes[0].items).toEqual([
      expect.objectContaining({
        id: 'k1',
        from: { item: 'n1', point: { x: 300, y: 200 } },
        to: { item: 'n2', point: { x: 600, y: 200 } },
      }),
    ]);
    // La clé du cœur a remplacé la clé provisoire.
    expect(link(session, 'k1').z).toBe(inCore('k1')!.z);
    expect(link(session, 'k1').z).toMatch(/^a/);
  });

  it('style et étiquette : une écriture, un geste à annuler, champs inconnus gardés', async () => {
    const { session, writes, inCore } = await opened([
      note,
      second,
      connector('k1', 'n1', 'n2', { futur: { gardé: true } }),
    ]);
    await session.commit({
      remove: [],
      put: [restyleConnector(link(session, 'k1'), { path: 'step', dashed: true })],
    });
    await session.commit({ remove: [], put: [relabelConnector(link(session, 'k1'), 'mène à')] });
    expect(inCore('k1')).toMatchObject({
      path: 'step',
      dashed: true,
      label: 'mène à',
      futur: { gardé: true },
      z: 'a9',
    });
    expect(writes).toHaveLength(2);
    await session.undo();
    expect(inCore('k1')!.label).toBe('');
    await session.undo();
    expect(inCore('k1')).toMatchObject({ path: 'curve', dashed: false });
    expect(session.canUndo).toBe(false);
  });

  it('replacé dans l’empilement : le cœur calcule sa clé, comme pour un objet', async () => {
    const { session, inCore } = await opened([
      note,
      second,
      connector('k1', 'n1', 'n2', { z: 'a0' }),
    ]);
    await session.restack(['k1'], 'front');
    const z = (id: string) => String(inCore(id)!.z);
    expect(z('k1') > z('n2')).toBe(true);
    expect(link(session, 'k1').z).toBe(inCore('k1')!.z);
    await session.restack(['k1'], 'back');
    expect(z('k1') < z('n1')).toBe(true);
  });

  it('écriture refusée : le connecteur revient à ce que le cœur en a, et c’est dit', async () => {
    const { session, next, errors, inCore } = await opened([
      note,
      second,
      connector('k1', 'n1', 'n2'),
    ]);
    next.error = new BackendError('database', 'tableau');
    await session.commit({ remove: [], put: [relabelConnector(link(session, 'k1'), 'refusé')] });
    await session.settled();
    expect(link(session, 'k1').label).toBe('');
    expect(inCore('k1')!.label).toBe('');
    expect(errors).toHaveLength(1);
    expect(session.canUndo).toBe(false);
    // Un connecteur neuf refusé ne reste pas à l'écran.
    next.error = new BackendError('database', 'tableau');
    await session.commit({
      remove: [],
      put: [newConnector({ item: 'n1' }, { item: 'n2' }, 'k2')!],
    });
    await session.settled();
    expect(session.shownConnectors().map((k) => k.id)).toEqual(['k1']);
  });

  it('connecteur neuf quand le tableau attend son journal : gardé à l’écran, puis écrit', async () => {
    const { session, next, writes } = await opened([note, second]);
    next.error = new BackendError('awaitingJournal', 'tableau');
    await session.commit({
      remove: [],
      put: [newConnector({ item: 'n1' }, { item: 'n2' }, 'k1')!],
    });
    await session.settled();
    expect(session.held.map((item) => item.id)).toEqual(['k1']);
    expect(session.shownConnectors().map((k) => k.id)).toEqual(['k1']);
    await session.retryHeld();
    expect(session.held).toEqual([]);
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    expect(writes).toHaveLength(2);
  });
});

describe('le dernier point connu suit les objets (§ 3)', () => {
  it('un objet déplacé réécrit ses connecteurs dans la même écriture, et le même geste', async () => {
    const { session, writes, inCore } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    const moved = transformObject(session.object('n1')!, { ...IDENTITY, dx: 0, dy: 400 });
    await session.commit({ remove: [], put: [moved] });
    // Une seule écriture : le post-it, et le connecteur. Descendu de 400, le post-it a toujours
    // son côté droit face à l'autre (l'écart en largeur reste le plus grand).
    expect(writes).toHaveLength(1);
    expect(writes[0].items!.map((item) => (item as { id: string }).id)).toEqual(['n1', 'k1']);
    expect(inCore('k1')!.from.point).toEqual({ x: 300, y: 600 });
    expect(link(session, 'k1').from.point).toEqual({ x: 300, y: 600 });
    // « Annuler » : le post-it et le connecteur reviennent ensemble, en une écriture.
    await session.undo();
    expect(writes).toHaveLength(2);
    expect(inCore('n1')).toMatchObject({ y: 100 });
    expect(inCore('k1')!.from.point).toEqual({ x: 300, y: 200 });
    expect(session.canUndo).toBe(false);
    await session.redo();
    expect(inCore('k1')!.from.point).toEqual({ x: 300, y: 600 });
  });

  it('le côté qui fait face change : l’autre bout est réécrit lui aussi', async () => {
    const { session, inCore } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    // Le post-it passe au-dessus de l'autre (600 à 800, 100 à 300) : les côtés deviennent le bas
    // de l'un et le haut de l'autre.
    const above = transformObject(session.object('n1')!, { ...IDENTITY, dx: 500, dy: -600 });
    await session.commit({ remove: [], put: [above] });
    expect(inCore('k1')!.from.point).toEqual({ x: 700, y: -300 });
    expect(inCore('k1')!.to.point).toEqual({ x: 700, y: 100 });
  });

  it('d’une région à l’autre, et quand l’autre bout n’est pas lu ici', async () => {
    const { session, writes, inCore } = await opened([note, far, connector('k1', 'n1', 'loin')]);
    expect(session.object('loin')).toBeUndefined();
    // Trois régions plus loin.
    const moved = transformObject(session.object('n1')!, { ...IDENTITY, dx: 6000, dy: 0 });
    await session.commit({ remove: [], put: [moved] });
    expect(writes).toHaveLength(1);
    // Le bout relié suit : le post-it (6 100 à 6 300) tourne son côté gauche vers le dernier
    // point connu de l'autre bout. L'autre, dont l'objet n'est pas lu, garde son point enregistré.
    expect(inCore('k1')!.from.point).toEqual({ x: 6100, y: 200 });
    expect(inCore('k1')!.to.point).toEqual({ x: 600, y: 200 });
    expect(session.object('n1')!.x).toBe(6100);
  });

  it('un objet que rien ne relie, ou qui ne bouge pas, n’écrit aucun connecteur', async () => {
    const { session, writes } = await opened([
      note,
      second,
      { ...note, id: 'n3', x: 100, y: 900 },
      connector('k1', 'n1', 'n2'),
    ]);
    await session.commit({
      remove: [],
      put: [transformObject(session.object('n3')!, { ...IDENTITY, dx: 50, dy: 0 })],
    });
    expect(writes[0].items!.map((item) => (item as { id: string }).id)).toEqual(['n3']);
    // Replacé dans l'empilement : sa boîte ne change pas, ses connecteurs non plus.
    await session.restack(['n1'], 'front');
    expect(writes[1].items!.map((item) => (item as { id: string }).id)).toEqual(['n1']);
  });

  it('objet relié à cinquante connecteurs : une écriture, un geste', async () => {
    const others = Array.from({ length: 50 }, (_, n) => ({
      ...note,
      id: `o${n}`,
      x: 400 + (n % 10) * 120,
      y: 500 + Math.floor(n / 10) * 120,
      width: 100,
      height: 100,
    }));
    const links = others.map((o, n) => connector(`k${n}`, 'n1', o.id));
    const { session, writes } = await opened([note, ...others, ...links]);
    await session.commit({
      remove: [],
      put: [transformObject(session.object('n1')!, { ...IDENTITY, dx: -300, dy: -300 })],
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].items).toHaveLength(51);
    await session.undo();
    expect(writes).toHaveLength(2);
    expect(writes[1].items).toHaveLength(51);
    expect(session.canUndo).toBe(false);
  });
});

describe('bout disparu (§ 3)', () => {
  it('objet relié supprimé : le connecteur reste où il était, son bout disparu ; « Annuler » le rend plein', async () => {
    // Le point enregistré date d'avant un déplacement (version d'avant ce lot) : il est remis à
    // l'accroche du moment dans la même écriture que la suppression.
    const stale = connector('k1', 'n1', 'n2', { to: { item: 'n2', point: { x: 0, y: 0 } } });
    const { session, writes, inCore } = await opened([note, second, stale]);
    const done = session.commit({ remove: ['n2'], put: [] });
    // Tout de suite, sans attendre le cœur.
    expect(lost(session, 'k1')).toEqual([false, true]);
    await done;
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ removed: ['n2'] });
    expect(inCore('k1')!.to).toEqual({ item: 'n2', point: { x: 600, y: 200 } });
    expect(lost(session, 'k1')).toEqual([false, true]);
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    await session.undo();
    expect(lost(session, 'k1')).toEqual([false, false]);
    expect(session.object('n2')).toBeDefined();
    await session.redo();
    expect(lost(session, 'k1')).toEqual([false, true]);
    expect(inCore('k1')).toBeDefined();
  });

  it('les deux bouts supprimés : il reste entre ses deux points ; l’objet et lui ensemble : il part', async () => {
    const { session, writes, inCore } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    await session.commit({ remove: ['n1', 'n2'], put: [] });
    expect(lost(session, 'k1')).toEqual([true, true]);
    expect(inCore('k1')).toMatchObject({
      from: { item: 'n1', point: { x: 300, y: 200 } },
      to: { item: 'n2', point: { x: 600, y: 200 } },
    });
    await session.undo();
    expect(lost(session, 'k1')).toEqual([false, false]);
    // Supprimé avec son objet : il n'est pas réécrit par la même écriture.
    await session.commit({ remove: ['n1', 'k1'], put: [] });
    expect(writes.at(-1)).toMatchObject({ removed: ['n1', 'k1'], items: [] });
    expect(inCore('k1')).toBeUndefined();
    expect(session.shownConnectors()).toEqual([]);
    await session.undo();
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    expect(lost(session, 'k1')).toEqual([false, false]);
  });

  it('suppression refusée : l’objet revient, le bout n’est plus dit disparu', async () => {
    const { session, next } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    next.error = new BackendError('database', 'tableau');
    await session.commit({ remove: ['n2'], put: [] });
    await session.settled();
    expect(session.object('n2')).toBeDefined();
    expect(lost(session, 'k1')).toEqual([false, false]);
  });

  it('objet supprimé sur un autre appareil : aucun connecteur perdu, et il revient avec l’objet', async () => {
    const { session, set, all, look } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    const before = all();
    // Journal reçu : `n2` n'est plus là. La vue prévient le tableau, qui relit son enveloppe.
    set(before.filter((item) => item.id !== 'n2'));
    session.refresh();
    await session.settled();
    look();
    await tick();
    expect(session.connectors.map((k) => k.id)).toEqual(['k1']);
    expect(session.object('n2')).toBeUndefined();
    expect(lost(session, 'k1')).toEqual([false, true]);
    // L'autre appareil annule : le bout revient, le connecteur redevient plein.
    set(before);
    session.refresh();
    await session.settled();
    look();
    await tick();
    expect(lost(session, 'k1')).toEqual([false, false]);
  });

  it('un objet revenu ici n’est jamais dit disparu, même avant la relecture de l’enveloppe', async () => {
    // Journal reçu : la région qui rend l'objet est relue avant l'enveloppe (qui attend les
    // écritures en route). Entre les deux, la dernière liste du cœur le dit encore disparu.
    const { session, backend } = await opened([note, second, connector('k1', 'n1', 'n2')]);
    const light = (await backend.getPage('tableau')).content as Record<string, unknown>;
    session.open({ ...light, lostEnds: ['n2'] });
    expect(session.object('n2')).toBeDefined();
    expect(session.isLost('n2')).toBe(false);
    expect(lost(session, 'k1')).toEqual([false, false]);
  });

  it('l’état d’un bout ne se lit que dans une réponse du cœur, pas dans une région pas encore lue', async () => {
    const { session } = await opened([note, far, connector('k1', 'n1', 'loin')]);
    const changed = vi.fn();
    session.subscribe(changed);
    // Déplacer l'objet relié réécrit le connecteur ; le cœur répond que `loin` est toujours là.
    await session.commit({
      remove: [],
      put: [transformObject(session.object('n1')!, { ...IDENTITY, dx: 10, dy: 0 })],
    });
    expect(lost(session, 'k1')).toEqual([false, false]);
    expect(changed).toHaveBeenCalled();
  });
});

describe('ce que la vue montre en attendant', () => {
  it('un connecteur neuf vers un objet neuf, dans la même écriture', async () => {
    const { session, inCore } = await opened([note]);
    const { z: _z, ...raw } = { ...second, id: 'neuf' };
    const made: BoardConnector = newConnector({ item: 'n1' }, { item: 'neuf' }, 'k1')!;
    await session.commit({ remove: [], put: [readObject(raw)!, made] });
    // L'objet écrit avec lui est connu du geste : le point est posé sur son côté.
    expect(inCore('k1')!.to.point).toEqual({ x: 600, y: 200 });
    expect(lost(session, 'k1')).toEqual([false, false]);
  });

  it('le tracé d’encre ne touche à aucun connecteur', async () => {
    const { session, writes } = await opened([
      note,
      second,
      stroke('s1', 10, 10, 'a5'),
      connector('k1', 'n1', 'n2'),
    ]);
    await session.commit({ remove: ['s1'], put: [] });
    expect(writes[0]).toMatchObject({ removed: ['s1'], items: [] });
    expect(lost(session, 'k1')).toEqual([false, false]);
  });
});
