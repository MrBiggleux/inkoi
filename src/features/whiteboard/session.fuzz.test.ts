import { describe, expect, it } from 'vitest';
import type { Backend } from '@/lib/backend';
import { lightWhiteboard, whiteboardRegions, writeWhiteboard } from '@/lib/backend/demoWhiteboard';
import { BackendError } from '@/lib/backend/errors';
import { readAfterWrite } from '@/lib/backend/readAfterWrite';
import type { RegionKey, WhiteboardWrite } from '@/lib/types';
import { IDENTITY } from '@/features/ink/lasso';
import { regionsToRead, type Rect } from './geometry';
import { boardStroke, isStroke, type BoardItem, type BoardStroke } from './model';
import { newConnector, relabelConnector, restyleConnector } from './connectors';
import { newObject, retextObject, transformObject } from './objects';
import { BoardSession } from './session';

/*
 * Gestes tirés au hasard (graine fixe, donc rejouables) devant un cœur lent et qui refuse : le
 * tableau ouvert (`session.ts`) derrière `readAfterWrite`, comme dans l'application, et un moteur
 * qui s'appuie sur le moteur de démonstration (`demoWhiteboard.ts`).
 *
 * - Lectures lentes : la copie rendue est prise tantôt avant l'attente, tantôt après, comme une
 *   lecture que le cœur sert avant ou après l'écriture qu'elle croise.
 * - Écritures lentes, dont une part est refusée (`code: 'database'`).
 * - Journal reçu d'ailleurs : un autre appareil ajoute ou retire un tracé, ou change un post-it ;
 *   la vue relit la page (lecture lente elle aussi) et prévient le tableau (`refresh`).
 * - Objets (lot W1.3) : post-its et cadres créés, déplacés d'une région à l'autre, réécrits
 *   (texte), replacés dans l'empilement, supprimés. Ils passent par les mêmes règles que les
 *   tracés : c'est ce que la seconde série vérifie.
 * - Connecteurs (lot W1.4, troisième série) : créés entre deux objets, réglés, étiquetés,
 *   supprimés, et surtout réécrits avec les objets qu'ils relient (déplacés, supprimés, revenus
 *   par « Annuler » ou par un autre appareil). À la fin, chacun doit être à l'écran comme dans le
 *   cœur, avec le dernier point connu de ses bouts, et un bout n'est dit disparu que si le cœur
 *   n'a plus son objet.
 *
 * À la fin de chaque suite, tout est attendu, les régions sont relues, et l'écran doit dire ce
 * que le cœur contient : mêmes identifiants, mêmes positions, mêmes textes, même ordre
 * d'empilement, et `count()` au nombre réel. L'historique aussi : tout annuler puis tout
 * rétablir laisse l'écran et le cœur d'accord.
 *
 * `FUZZ_SUITES` : nombre de suites par mode (120 par défaut, pour rester rapide ; 600 à la
 * relecture). `FUZZ_SEED` : rejoue une seule suite.
 */

const ALL: Rect = { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 };
const PAGE = 'tableau';
const SUITES = Number(process.env.FUZZ_SUITES) || 120;
const ONLY = process.env.FUZZ_SEED ? Number(process.env.FUZZ_SEED) : null;
const GESTURES = 40;

/** Générateur à graine (mulberry32) : la même graine rejoue la même suite. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Horloge de l'essai : les attentes du moteur avancent à la main, sans vrai délai. */
function clock() {
  let now = 0;
  let order = 0;
  const queue: { at: number; order: number; run: () => void }[] = [];
  /** Laisse passer toutes les suites de promesses en attente. */
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const next = async () => {
    queue.sort((a, b) => a.at - b.at || a.order - b.order);
    const event = queue.shift();
    if (!event) return false;
    now = Math.max(now, event.at);
    event.run();
    await flush();
    return true;
  };
  return {
    sleep: (ms: number) =>
      new Promise<void>((resolve) => queue.push({ at: now + ms, order: order++, run: resolve })),
    /** Avance de `ms` : tout ce qui devait arriver d'ici là arrive, dans l'ordre. */
    async advance(ms: number) {
      const until = now + ms;
      await flush();
      for (;;) {
        queue.sort((a, b) => a.at - b.at || a.order - b.order);
        if (!queue.length || queue[0].at > until) break;
        await next();
      }
      now = until;
    },
    /** Jusqu'à ce que plus rien ne soit en attente. */
    async drain() {
      await flush();
      while (await next());
    },
  };
}

type Raw = Record<string, unknown>;
const strokeAt = (id: string, x: number, y: number): BoardStroke =>
  boardStroke({
    id,
    tool: 'pen',
    color: 'currentColor',
    size: 4,
    points: [
      { x, y, p: 0.5 },
      { x: x + 30, y: y + 8, p: 0.5 },
    ],
  });
const moved = (stroke: BoardStroke, dx: number, dy: number): BoardStroke =>
  boardStroke(
    { ...stroke, points: stroke.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) },
    stroke,
  );

interface Mode {
  /** Part des écritures refusées. */
  refuse: number;
  /** Refus d'une seule écriture, tirée au hasard dans la suite. */
  once?: boolean;
  /** Chaque réponse est attendue avant le geste suivant. */
  awaited: boolean;
  /** Les gestes portent aussi des objets (post-its, cadres), pas seulement des tracés. */
  objects?: boolean;
  /** Et des connecteurs entre ces objets. */
  connectors?: boolean;
}

/** Ce qui se compare entre l'écran et le cœur, pour un tracé ou un objet. */
const describeItem = (raw: Raw): string => {
  const round = (n: unknown) => Math.round((n as number) * 10);
  if (raw.type === 'stroke') {
    const [first] = raw.points as { x: number; y: number }[];
    return `${round(first.x)},${round(first.y)}`;
  }
  if (raw.type === 'connector') {
    const end = (value: unknown) => {
      const { item, point } = (value ?? {}) as { item?: string; point?: { x: number; y: number } };
      return `${item}@${point ? `${round(point.x)},${round(point.y)}` : '-'}`;
    };
    return `${end(raw.from)}>${end(raw.to)}|${String(raw.path)}|${String(raw.label)}|${String(raw.z)}`;
  }
  return `${round(raw.x)},${round(raw.y)}|${String(raw.text ?? raw.title ?? '')}|${String(raw.z)}`;
};

async function suite(seed: number, mode: Mode): Promise<string | null> {
  const rnd = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rnd() * list.length)];
  const time = clock();
  let content: unknown = {
    schema: 1,
    items: [
      ...Array.from({ length: 6 }, (_, n) => ({
        ...strokeAt(`d${n}`, n * 900 - 2700, (n % 3) * 1400 - 1400).raw,
        z: `a${n}`,
      })),
      ...(mode.objects
        ? [
            { ...newObject('note', { x: -2000, y: 0 }, { id: 'p0', text: 'un' }).raw, z: 'b1' },
            { ...newObject('note', { x: 2500, y: 900 }, { id: 'p1', text: 'deux' }).raw, z: 'b2' },
            { ...newObject('frame', { x: 0, y: 0 }, { id: 'c0', text: 'Plan' }).raw, z: 'b3' },
          ]
        : []),
      ...(mode.connectors
        ? [
            {
              ...newConnector({ item: 'p0' }, { item: 'p1' }, 'k0')!.raw,
              from: { item: 'p0', point: { x: -1900, y: 0 } },
              to: { item: 'p1', point: { x: 2400, y: 900 } },
              z: 'b4',
            },
          ]
        : []),
    ],
  };
  let writes = 0;
  const refusedAt = mode.once ? 1 + Math.floor(rnd() * 12) : -1;
  const engine = {
    async getPage(id: string) {
      const before = lightWhiteboard(content);
      await time.sleep(1 + rnd() * 14);
      return { id, content: rnd() < 0.5 ? before : lightWhiteboard(content) };
    },
    async getWhiteboardRegions(_id: string, keys: RegionKey[]) {
      const before = whiteboardRegions(content, keys);
      await time.sleep(1 + rnd() * 8);
      return rnd() < 0.5 ? before : whiteboardRegions(content, keys);
    },
    async writeWhiteboard(id: string, write: Partial<WhiteboardWrite>) {
      await time.sleep(1 + rnd() * 6);
      writes++;
      const refused = mode.once ? writes === refusedAt : rnd() < mode.refuse;
      if (refused) throw new BackendError('database', id);
      const done = writeWhiteboard(
        content,
        { items: [], removed: [], places: [], background: null, ...write },
        id,
        1,
        'avant',
      );
      content = done.content;
      await time.sleep(rnd() * 4);
      return done.written;
    },
  };
  const backend = readAfterWrite(engine as unknown as Backend);
  const session = new BoardSession(PAGE, backend);
  session.open(lightWhiteboard(content));
  const look = () => session.need(regionsToRead(ALL, session.regionSummaries));
  const shown = (): BoardItem[] => [...session.strokesIn(ALL), ...session.objectsIn(ALL)];
  look();
  await time.drain();

  let made = 0;
  let remote = 0;
  /** Objets supprimés par l'autre appareil, qu'il remettra peut-être (son « Annuler »). */
  const remoteBack: Raw[] = [];
  /** Un geste sur un connecteur (troisième série) ; faux s'il n'y avait rien à faire. */
  const connectorGesture = (): boolean => {
    const objects = session.objectsIn(ALL);
    const links = session.shownConnectors();
    const dice = rnd();
    if ((dice < 0.4 || !links.length) && objects.length >= 2) {
      const from = pick(objects);
      const to = pick(objects.filter((o) => o.id !== from.id));
      const made_ = newConnector({ item: from.id }, { item: to.id }, `k${made++}`);
      if (made_) void session.commit({ remove: [], put: [made_] });
      return true;
    }
    if (!links.length) return false;
    const link = pick(links);
    if (dice < 0.6)
      void session.commit({
        remove: [],
        put: [restyleConnector(link, { path: pick(['straight', 'step', 'curve'] as const) })],
      });
    else if (dice < 0.8)
      void session.commit(
        { remove: [], put: [relabelConnector(link, `${link.label}+${made++}`)] },
        { merge: rnd() < 0.5 ? `texte:${link.id}` : undefined },
      );
    else void session.commit({ remove: [link.id], put: [] });
    return true;
  };
  /** Un geste sur un objet (seconde série) ; faux s'il n'y avait rien à faire. */
  const objectGesture = (): boolean => {
    const objects = session.objectsIn(ALL);
    const dice = rnd();
    if (dice < 0.3 || !objects.length) {
      const kind = rnd() < 0.2 ? 'frame' : 'note';
      void session.commit({
        remove: [],
        put: [
          newObject(
            kind,
            { x: rnd() * 6000 - 3000, y: rnd() * 4000 - 2000 },
            { id: `o${made++}`, text: `t${made}` },
          ),
        ],
      });
    } else if (dice < 0.55) {
      // D'une région à l'autre, le plus souvent.
      const move = { ...IDENTITY, dx: rnd() * 5000 - 2500, dy: rnd() * 600 - 300 };
      void session.commit({ remove: [], put: [transformObject(pick(objects), move)] });
    } else if (dice < 0.75) {
      const object = pick(objects);
      void session.commit(
        { remove: [], put: [retextObject(object, `${object.text}+${made++}`)] },
        { merge: rnd() < 0.5 ? `texte:${object.id}` : undefined },
      );
    } else if (dice < 0.87)
      void session.restack([pick(objects).id], rnd() < 0.5 ? 'front' : 'back');
    else void session.commit({ remove: [pick(objects).id], put: [] });
    return true;
  };

  for (let n = 0; n < GESTURES; n++) {
    const strokes = session.strokesIn(ALL);
    const dice = rnd();
    if (mode.connectors && dice < 0.3 && rnd() < 0.5) connectorGesture();
    else if (mode.objects && dice < 0.6 && rnd() < 0.6) objectGesture();
    else if (dice < 0.3) {
      void session.commit({
        remove: [],
        put: [strokeAt(`s${made++}`, rnd() * 6000 - 3000, rnd() * 4000 - 2000)],
      });
    } else if (dice < 0.45) {
      if (strokes.length) void session.commit({ remove: [pick(strokes).id], put: [] });
    } else if (dice < 0.6) {
      if (strokes.length)
        void session.commit({
          remove: [],
          put: [moved(pick(strokes), rnd() * 5000 - 2500, rnd() * 600 - 300)],
        });
    } else if (dice < 0.75) void session.undo();
    else if (dice < 0.85) void session.redo();
    else if (dice < 0.93) {
      // Un autre appareil : un tracé de plus ou de moins, ou un post-it réécrit. La vue relit la
      // page, puis prévient le tableau : c'est lui qui relit son enveloppe.
      const items = (content as { items: Raw[] }).items;
      const theirs = items.filter((item) => String(item.id).startsWith('r'));
      const notes = items.filter((item) => item.type === 'note');
      const objects = items.filter((item) => item.type === 'note' || item.type === 'frame');
      if (mode.connectors && objects.length && rnd() < 0.25) {
        // Un objet supprimé ailleurs, puis peut-être revenu : aucun connecteur ne doit partir.
        const gone = pick(objects);
        content = { ...(content as Raw), items: items.filter((item) => item !== gone) };
        if (rnd() < 0.5) remoteBack.push(gone);
      } else if (mode.connectors && remoteBack.length && rnd() < 0.5) {
        const back = remoteBack.splice(0, 1)[0];
        if (!items.some((item) => item.id === back.id))
          content = { ...(content as Raw), items: [...items, back] };
      } else if (mode.objects && notes.length && rnd() < 0.4) {
        const changed = pick(notes).id;
        content = {
          ...(content as Raw),
          items: items.map((item) =>
            item.id === changed ? { ...item, text: `${String(item.text)}~${remote++}` } : item,
          ),
        };
      } else if (theirs.length && rnd() < 0.4) {
        const gone = pick(theirs).id;
        content = { ...(content as Raw), items: items.filter((item) => item.id !== gone) };
      } else {
        const added = strokeAt(`r${remote++}`, rnd() * 6000 - 3000, rnd() * 4000 - 2000);
        content = { ...(content as Raw), items: [...items, { ...added.raw, z: `b${remote}` }] };
      }
      void backend.getPage(PAGE).then(() => session.refresh());
    }
    look();
    if (mode.awaited) {
      await time.drain();
      await session.settled();
      look();
      await time.drain();
    } else await time.advance(rnd() * 5);
  }

  /** Tout revient, puis les régions marquées sont relues, deux fois plutôt qu'une. */
  const quiet = async () => {
    for (let pass = 0; pass < 4; pass++) {
      await time.drain();
      await session.settled();
      look();
    }
    await time.drain();
  };
  /** Écarts entre l'écran et le cœur ; `null` : aucun. */
  const compare = (when: string): string | null => {
    const core = ((content as { items: Raw[] }).items ?? []).filter(
      (i) => mode.connectors || i.type !== 'connector',
    );
    const inCore = new Map(core.map((item) => [String(item.id), describeItem(item)]));
    const onScreen = new Map(
      [...shown(), ...(mode.connectors ? session.shownConnectors() : [])].map((item) => [
        item.id,
        describeItem(isStroke(item) ? item.raw : { ...item.raw, z: item.z }),
      ]),
    );
    // Un bout n'est dit disparu que si le cœur n'a plus son objet, et l'inverse.
    const ids = new Set(core.map((item) => String(item.id)));
    const wrongEnds = mode.connectors
      ? session
          .shownConnectors()
          .flatMap((k) => [k.from, k.to])
          .filter((end) => end.item && session.isLoose(end) === ids.has(end.item))
          .map((end) => end.item)
      : [];
    const extra = [...onScreen.keys()].filter((id) => !inCore.has(id));
    const missing = [...inCore.keys()].filter((id) => !onScreen.has(id));
    const different = [...onScreen].filter(([id, at]) => inCore.has(id) && inCore.get(id) !== at);
    const count = session.count() === core.length;
    if (!extra.length && !missing.length && !different.length && count && !wrongEnds.length)
      return null;
    return `graine ${seed}, ${when} : en trop [${extra}] manquants [${missing}] différents [${different.map(([id]) => id)}] bouts [${wrongEnds}] count ${session.count()} / ${core.length}`;
  };

  await quiet();
  let failure = compare('à la fin');
  // L'historique dit vrai : tout annuler, puis tout rétablir, sans refus cette fois.
  mode = { ...mode, refuse: 0, once: false };
  writes = Number.NaN;
  for (const replay of ['undo', 'redo'] as const) {
    if (failure) break;
    for (let n = 0; n < 200 && (replay === 'undo' ? session.canUndo : session.canRedo); n++) {
      void session[replay]();
      await time.drain();
    }
    await quiet();
    failure = compare(replay === 'undo' ? 'tout annulé' : 'tout rétabli');
  }
  session.close();
  return failure;
}

async function run(mode: Mode, base: number) {
  const seeds = ONLY !== null ? [ONLY] : Array.from({ length: SUITES }, (_, n) => base + n);
  const failed: string[] = [];
  for (const seed of seeds) {
    const failure = await suite(seed, mode);
    if (failure) failed.push(failure);
  }
  return failed;
}

describe.each([
  ['tracés', false, false, 0],
  ['tracés et objets', true, false, 10_000],
  ['tracés, objets et connecteurs', true, true, 20_000],
] as const)(
  'gestes tirés au hasard (%s) : l’écran dit ce que le cœur contient',
  (_, objects, connectors, base) => {
    it('sans refus', async () => {
      expect(await run({ refuse: 0, awaited: false, objects, connectors }, base + 1000)).toEqual(
        [],
      );
    });

    it('un seul refus dans la suite', async () => {
      expect(
        await run({ refuse: 0, once: true, awaited: false, objects, connectors }, base + 2000),
      ).toEqual([]);
    });

    it('20 % de refus, chaque réponse attendue', async () => {
      expect(await run({ refuse: 0.2, awaited: true, objects, connectors }, base + 3000)).toEqual(
        [],
      );
    });

    it('20 % de refus, gestes enchaînés', async () => {
      expect(await run({ refuse: 0.2, awaited: false, objects, connectors }, base + 4000)).toEqual(
        [],
      );
    });
  },
);
