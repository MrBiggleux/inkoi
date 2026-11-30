import { describe, expect, it } from 'vitest';
import type { Backend } from './index';
import { demoBackend } from './demo';
import { readAfterWrite, TRACKED } from './readAfterWrite';
import { tauriBackend } from './tauri';

/**
 * Moteur simulé comme le cœur : une écriture prend du temps, et une lecture ne l'attend pas (un
 * lecteur du pool lit ce qui est déjà écrit).
 */
function engine(delay = 20) {
  const disk: Record<string, unknown> = { a: 'ancien', b: 'b' };
  const log: string[] = [];
  const later = <T>(value: () => T, ms: number) =>
    new Promise<T>((resolve) => setTimeout(() => resolve(value()), ms));
  const raw = {
    name: 'simulé',
    getPage: async (id: string) => {
      log.push(`lu ${id}`);
      return { id, content: disk[id] };
    },
    getRowContent: async (id: string) => disk[`${id}:ligne`] ?? null,
    getRowContents: async (id: string) => ({ ligne: disk[`${id}:ligne`] ?? null }),
    // `ms` : durée de cette écriture-là (une base de 20 000 lignes, puis un simple champ).
    updatePage: (id: string, patch: { content: unknown; ms?: number }) => {
      log.push(`émis ${id} : ${String(patch.content)}`);
      return later(() => {
        disk[id] = patch.content;
        log.push(`écrit ${id}`);
        return { id, content: disk[id] };
      }, patch.ms ?? delay);
    },
    updatePageFields: (id: string) => later(() => ({ id }), delay),
    saveDoc: (id: string) => later(() => ({ id }), delay),
    movePage: (id: string) => later(() => ({ id }), delay),
    movePages: (ids: string[]) => later(() => ids.map((id) => ({ id })), delay),
    movePageToSpace: (id: string) => later(() => ({ id }), delay),
    // « Alléger les pages » (ADR 0020 §4) : le contenu de la page et celui de ses lignes sont
    // réécrits par le moteur ; ici, plus vite qu'une écriture ordinaire.
    lightenPage: (id: string) =>
      later(() => {
        disk[id] = `allégé(${String(disk[id])})`;
        disk[`${id}:ligne`] = `allégé(${String(disk[`${id}:ligne`] ?? 'vide')})`;
        log.push(`allégé ${id}`);
        return { id, images: 1 };
      }, 5),
    // Mise à jour d'un éditeur dépassé, fusionnée par le moteur : le contenu de la page change.
    mergeDocUpdate: (id: string, update: string) =>
      later(() => {
        disk[id] = `${String(disk[id])}+${update}`;
        return { id };
      }, delay),
    setRowContent: (id: string, _row: string, content: unknown) =>
      later(() => {
        disk[`${id}:ligne`] = content;
        return null;
      }, delay),
    // Index du cœur (ADR 0021 §5) : ce qui cite une ligne, lu par un lecteur du pool.
    linkSources: async (id: string, row: string | null) => {
      log.push(`rétroliens ${id}/${row ?? ''}`);
      return Object.entries(disk)
        .filter(([key, value]) => key.endsWith(':ligne') && String(value).includes(`${id}/${row}`))
        .map(([key]) => ({ pageId: key.slice(0, -':ligne'.length) }));
    },
    failing: false,
    listPages: async () => [],
  };
  return { disk, log, raw, backend: readAfterWrite(raw as unknown as Backend) };
}

describe('une page se lit après ses écritures', () => {
  it('sans la règle, une lecture émise juste après une écriture rend l’ancien contenu', async () => {
    const { raw } = engine();
    void raw.updatePage('a', { content: 'nouveau' });
    expect((await raw.getPage('a')).content).toBe('ancien');
  });

  it('la lecture d’une page attend son écriture en cours', async () => {
    const { backend, log } = engine();
    void backend.updatePage('a', { content: 'nouveau' });
    expect((await backend.getPage('a')).content).toBe('nouveau');
    expect(log).toEqual(['émis a : nouveau', 'écrit a', 'lu a']);
  });

  it('attend aussi une écriture émise pendant l’attente', async () => {
    const { backend } = engine(20);
    void backend.updatePage('a', { content: 'un' });
    setTimeout(() => void backend.updatePage('a', { content: 'deux' }), 10);
    expect((await backend.getPage('a')).content).toBe('deux');
  });

  it('la lecture d’une autre page n’attend pas', async () => {
    const { backend, log } = engine();
    void backend.updatePage('a', { content: 'nouveau' });
    await backend.getPage('b');
    expect(log).toEqual(['émis a : nouveau', 'lu b']);
  });

  it('le contenu d’une ligne se lit après son écriture', async () => {
    const { backend } = engine();
    void backend.setRowContent('a', 'ligne', 'texte');
    expect(await backend.getRowContent('a', 'ligne')).toBe('texte');
    void backend.setRowContent('a', 'ligne', 'suite');
    expect(await backend.getRowContents('a')).toEqual({ ligne: 'suite' });
  });

  it('une écriture qui échoue ne retient pas la lecture', async () => {
    const { backend, raw } = engine();
    raw.updatePage = () => Promise.reject(new Error('refusée'));
    const guarded = readAfterWrite(raw as unknown as Backend);
    await expect(guarded.updatePage('a', {})).rejects.toThrow('refusée');
    void guarded.updatePage('a', {}).catch(() => undefined);
    expect((await guarded.getPage('a')).content).toBe('ancien');
    expect((await backend.getPage('a')).content).toBe('ancien');
  });

  it('un déplacement retient aussi la lecture, de chaque page déplacée', async () => {
    const { backend, raw } = engine();
    let moved = false;
    const settle = (result: Promise<unknown>) => result.then(() => void (moved = true));
    void settle(raw.movePages(['a', 'b']));
    await backend.getPage('b');
    // Sans la règle : la lecture est passée devant.
    expect(moved).toBe(false);

    for (const move of [
      () => backend.movePages(['a', 'b'], null, null),
      () => backend.movePageToSpace('b', 'espace'),
    ]) {
      moved = false;
      void settle(move());
      await backend.getPage('b');
      expect(moved).toBe(true);
    }
  });

  it('les autres commandes passent telles quelles', async () => {
    const { backend } = engine();
    expect(await backend.listPages()).toEqual([]);
  });
});

describe('les écritures d’une page partent dans l’ordre', () => {
  it('sans la règle, une écriture plus courte passe devant la précédente, qui a le dernier mot', async () => {
    const { raw, disk } = engine();
    const slow = raw.updatePage('a', { content: 'un', ms: 30 });
    const fast = raw.updatePage('a', { content: 'deux', ms: 5 });
    await Promise.all([slow, fast]);
    expect(disk.a).toBe('un');
  });

  it('la seconde n’est envoyée qu’une fois la première terminée', async () => {
    const { backend, disk, log } = engine();
    const slow = backend.updatePage('a', { content: 'un', ms: 30 } as never);
    const fast = backend.updatePage('a', { content: 'deux', ms: 5 } as never);
    // La première part tout de suite, comme sans la règle ; la seconde attend son tour.
    expect(log).toEqual(['émis a : un']);
    expect(await fast).toEqual({ id: 'a', content: 'deux' });
    await slow;
    expect(disk.a).toBe('deux');
    expect(log).toEqual(['émis a : un', 'écrit a', 'émis a : deux', 'écrit a']);
  });

  it('trois de suite gardent leur ordre, et la lecture vient après la dernière', async () => {
    const { backend, log } = engine();
    void backend.updatePage('a', { content: 'un', ms: 20 } as never);
    void backend.updatePage('a', { content: 'deux', ms: 10 } as never);
    void backend.updatePage('a', { content: 'trois', ms: 1 } as never);
    expect((await backend.getPage('a')).content).toBe('trois');
    expect(log.filter((l) => l.startsWith('émis'))).toEqual([
      'émis a : un',
      'émis a : deux',
      'émis a : trois',
    ]);
  });

  it('l’écriture d’une autre page n’attend pas', async () => {
    const { backend, log } = engine();
    void backend.updatePage('a', { content: 'un', ms: 30 } as never);
    void backend.updatePage('b', { content: 'autre', ms: 5 } as never);
    expect(log).toEqual(['émis a : un', 'émis b : autre']);
  });

  it('une écriture refusée ne retient pas la suivante', async () => {
    const { backend, raw, disk } = engine();
    const write = raw.updatePage;
    raw.updatePage = () =>
      new Promise((_, reject) => setTimeout(() => reject(new Error('non')), 10));
    const refused = backend.updatePage('a', {});
    raw.updatePage = write;
    const next = backend.updatePage('a', { content: 'suite' });
    await expect(refused).rejects.toThrow('non');
    await next;
    expect(disk.a).toBe('suite');
  });
});

describe('écritures du lot « Alléger les pages » (ADR 0020 §4)', () => {
  it('sans la règle, une page se lit pendant sa conversion, et une fiche encore en cours d’écriture revient par-dessus', async () => {
    const { raw, disk } = engine();
    void raw.lightenPage('a');
    expect((await raw.getPage('a')).content).toBe('ancien');
    await new Promise((done) => setTimeout(done, 10));
    // Fiche refermée juste avant l'action : son écriture arrive après la conversion, plus rapide.
    const sheet = raw.setRowContent('b', 'ligne', 'image incorporée');
    await raw.lightenPage('b');
    await sheet;
    expect(disk['b:ligne']).toBe('image incorporée');
  });

  it('la lecture d’une page et de ses fiches attend sa conversion', async () => {
    const { backend } = engine();
    void backend.lightenPage('a');
    expect((await backend.getPage('a')).content).toBe('allégé(ancien)');
    void backend.lightenPage('a');
    expect(await backend.getRowContent('a', 'ligne')).toBe('allégé(allégé(vide))');
  });

  it('la conversion part après les écritures en cours de la page, même d’une fiche refermée', async () => {
    const { backend, disk, log } = engine();
    void backend.setRowContent('a', 'ligne', 'image incorporée');
    await backend.lightenPage('a');
    expect(disk['a:ligne']).toBe('allégé(image incorporée)');
    // Et une écriture émise pendant la conversion attend sa fin.
    void backend.lightenPage('b');
    await backend.updatePage('b', { content: 'cellule' } as never);
    expect(log.filter((l) => l.endsWith(' b') || l.includes(' b :'))).toEqual([
      'allégé b',
      'émis b : cellule',
      'écrit b',
    ]);
  });

  it('une mise à jour fusionnée retient la lecture, et garde son rang parmi les écritures', async () => {
    const { backend } = engine();
    void backend.updatePage('a', { content: 'un', ms: 30 } as never);
    void backend.mergeDocUpdate('a', 'fusion');
    expect((await backend.getPage('a')).content).toBe('un+fusion');
  });
});

describe('lectures des index du cœur (ADR 0021 §5)', () => {
  it('sans la règle, une mention tapée dans une fiche puis suivie aussitôt manque aux rétroliens', async () => {
    const { raw } = engine();
    const write = raw.setRowContent('base', 'r2', 'cite cible/r1');
    expect(await raw.linkSources('cible', 'r1')).toEqual([]);
    await write;
  });

  it('les rétroliens se lisent après les écritures en cours, de toute page', async () => {
    const { backend, log } = engine();
    const write = backend.setRowContent('base', 'r2', 'cite cible/r1');
    const sources = backend.linkSources('cible', 'r1');
    expect(await sources).toEqual([{ pageId: 'base' }]);
    await write;
    expect(log).toEqual(['rétroliens cible/r1']);
  });

  it('un déplacement ou une conversion en cours, longs, ne retiennent pas ces lectures', async () => {
    const { backend } = engine();
    const slow = (ms: number) => new Promise<unknown>((done) => setTimeout(done, ms));
    const raw = backend as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const engineMoves = { movePages: () => slow(500), lightenPage: () => slow(500) };
    const guarded = readAfterWrite({ ...raw, ...engineMoves } as unknown as Backend);
    void guarded.movePages(['a', 'b'], null, null);
    void guarded.lightenPage('c');
    const first = await Promise.race([
      guarded.linkSources('cible', 'r1').then(() => 'lu'),
      new Promise((done) => setTimeout(() => done('retenu'), 100)),
    ]);
    expect(first).toBe('lu');
  });

  it('une écriture émise après la lecture ne la retient pas', async () => {
    const { backend } = engine(200);
    const sources = backend.linkSources('cible', 'r1');
    void backend.setRowContent('base', 'r2', 'cite cible/r1');
    const first = await Promise.race([
      sources.then(() => 'lu'),
      new Promise((done) => setTimeout(() => done('retenu'), 50)),
    ]);
    expect(first).toBe('lu');
  });
});

describe('commandes suivies', () => {
  it('existent toutes dans les deux moteurs (une commande renommée sortirait de la règle sans bruit)', () => {
    for (const name of [...TRACKED.writes, ...TRACKED.reads, ...TRACKED.indexReads]) {
      for (const [engineName, backend] of [
        ['démonstration', demoBackend],
        ['Tauri', tauriBackend],
      ] as const) {
        const command = (backend as unknown as Record<string, unknown>)[name];
        expect(typeof command, `${name} (${engineName})`).toBe('function');
      }
    }
  });
});
