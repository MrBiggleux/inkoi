// Aperçu d'un cadre de tableau blanc cité dans un document (ADR 0023, lot W1.7), devant le moteur
// de démonstration : ce qui est lu (la page légère et les régions du cadre, rien d'autre), ce qui
// est rendu (la scène de l'export), et ce que le bloc dit quand il n'y a rien à montrer. La
// peinture demande un vrai canevas : elle est essayée dans Chromium (PR du lot).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { exportBoardItems } from '@/features/whiteboard/test-fixtures/exportBoard';
import { buildScene, type SceneOp } from '@/features/whiteboard/scene';
import { getFullPage } from './fullPage';
import { prepareBoard } from './whiteboard';
import {
  frameName,
  heldPictures,
  holdPicture,
  paintPicture,
  PREVIEW_BUDGET,
  previewRegions,
  previewSize,
  previewWidth,
  readOutline,
  readPicture,
  type BoardOutline,
} from './whiteboardFrame';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Item = Record<string, unknown>;

async function board(items: Item[] | unknown[], title = 'Tableau', background = 'grid') {
  const page = await backend.createPage({ parentId: null, title, kind: 'whiteboard' });
  await backend.updatePage(page.id, { content: { schema: 1, background, items } });
  return page.id;
}

async function outlineOf(pageId: string): Promise<BoardOutline> {
  const read = await readOutline(pageId);
  if ('issue' in read) throw new Error(read.issue);
  return read.outline;
}

async function pictureOf(outline: BoardOutline, frameId: string | null) {
  const read = await readPicture(outline, frameId);
  if ('issue' in read) throw new Error(read.issue);
  return read.picture;
}

const frame = (id: string, x: number, y: number, width = 400, height = 300, title = ''): Item => ({
  id,
  type: 'frame',
  z: `a${id}`,
  x,
  y,
  width,
  height,
  title,
});
const note = (id: string, x: number, y: number, text = id): Item => ({
  id,
  type: 'note',
  z: `b${id}`,
  x,
  y,
  width: 120,
  height: 80,
  text,
});

/** Textes d'une scène, à plat. */
const texts = (ops: readonly SceneOp[]): string[] =>
  ops.flatMap((op) =>
    op.type === 'text'
      ? op.lines.map((line) => line.text)
      : op.type === 'group'
        ? texts(op.ops)
        : [],
  );

describe('page légère d’un tableau cité', () => {
  it('donne le plan dans l’ordre de lecture, sans lire une région', async () => {
    const id = await board([
      frame('bas', 0, 900, 400, 300, 'En bas'),
      frame('haut', 0, 0, 400, 300, 'En haut'),
      frame('droite', 800, 0, 400, 300),
      note('n', 20, 20),
    ]);
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const outline = await outlineOf(id);
    expect(outline.frames.map((f) => f.id)).toEqual(['haut', 'droite', 'bas']);
    expect(outline.frames.map((f) => frameName(outline, f))).toEqual([
      'En haut',
      'Cadre sans titre 2',
      'En bas',
    ]);
    expect(outline.title).toBe('Tableau');
    expect(regions).not.toHaveBeenCalled();
  });

  it('des lectures simultanées du même tableau n’en font qu’une', async () => {
    const id = await board([frame('f', 0, 0)]);
    const get = vi.spyOn(backend, 'getPage');
    const all = await Promise.all([readOutline(id), readOutline(id), readOutline(id)]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(all.every((read) => 'outline' in read)).toBe(true);
    // Une lecture terminée n'est pas gardée : la suivante relit (c'est elle qui dit la fraîcheur).
    await readOutline(id);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('la date de la page change à chaque écriture du tableau', async () => {
    const id = await board([frame('f', 0, 0)]);
    const before = (await outlineOf(id)).stamp;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await backend.writeWhiteboard(id, { items: [note('neuf', 10, 10)] });
    expect((await outlineOf(id)).stamp).not.toBe(before);
  });

  it.each([
    ['supprimée ou pas encore arrivée', 'missing'],
    ['à la corbeille', 'trashed'],
    ['pas un tableau', 'notBoard'],
    ['d’une version plus récente', 'newer'],
    ['illisible', 'unreadable'],
  ] as const)('page %s : %s', async (_name, issue) => {
    let id = 'page-inconnue';
    if (issue === 'trashed') {
      id = await board([frame('f', 0, 0)]);
      await backend.deletePage(id);
    } else if (issue === 'notBoard') {
      id = (await backend.createPage({ parentId: null, title: 'Texte', kind: 'document' })).id;
    } else if (issue === 'newer') {
      id = await board([frame('f', 0, 0)]);
      const page = await backend.getPage(id);
      vi.spyOn(backend, 'getPage').mockResolvedValue({ ...page, schema: 99 });
    } else if (issue === 'unreadable') {
      vi.spyOn(backend, 'getPage').mockRejectedValue(new BackendError('internal'));
    }
    expect(await readOutline(id)).toEqual({ issue });
  });

  it('un tableau restauré de la corbeille se relit', async () => {
    const id = await board([frame('f', 0, 0)]);
    await backend.deletePage(id);
    expect(await readOutline(id)).toEqual({ issue: 'trashed' });
    await backend.restoreFromTrash(id);
    expect('outline' in (await readOutline(id))).toBe(true);
  });

  it('un tableau supprimé pour de bon est introuvable', async () => {
    const id = await board([frame('f', 0, 0)]);
    await backend.deletePage(id);
    await backend.deleteFromTrash(id);
    expect(await readOutline(id)).toEqual({ issue: 'missing' });
  });
});

describe('régions lues pour un cadre', () => {
  it('celles du cadre seulement, jamais le reste du tableau', async () => {
    const id = await board([
      frame('f', 0, 0, 400, 300, 'Ici'),
      note('dedans', 40, 40),
      // Loin : au-delà de la couronne d'une région (2 048 unités) autour du cadre.
      note('loin', 9000, 0),
      note('tres-loin', -20000, 15000),
      frame('g', 9000, -100, 400, 300, 'Là-bas'),
    ]);
    const outline = await outlineOf(id);
    expect(previewRegions(outline, 'f')).toEqual([{ rx: 0, ry: 0 }]);
    expect(previewRegions(outline, 'g')).toEqual([{ rx: 4, ry: 0 }]);
    expect(previewRegions(outline, null)).toHaveLength(3);
    expect(previewRegions(outline, 'absent')).toBeNull();

    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const picture = await pictureOf(outline, 'f');
    expect(regions.mock.calls.map(([, keys]) => keys)).toEqual([[{ rx: 0, ry: 0 }]]);
    expect(texts(picture.scene.ops)).toContain('dedans');
    expect(texts(picture.scene.ops)).not.toContain('loin');
  });

  it('la scène d’un cadre est celle de l’export de la page entière', async () => {
    const id = await board(exportBoardItems('p.png'));
    const outline = await outlineOf(id);
    const { laid } = await prepareBoard((await getFullPage(id)).content);
    for (const frameId of ['f1', 'f2']) {
      const picture = await pictureOf(outline, frameId);
      const exported = buildScene(laid, { kind: 'frame', id: frameId });
      expect(picture.scene.rect).toEqual(exported.rect);
      expect(picture.scene.ops).toEqual(exported.ops);
      expect(picture.width).toBe(exported.rect.x1 - exported.rect.x0);
    }
    // Le tableau entier : toutes ses régions, donc la scène de l'export.
    const whole = await pictureOf(outline, null);
    expect(whole.scene.ops).toEqual(buildScene(laid, { kind: 'board' }).ops);
  });

  it('place réservée avant le rendu : celle de la scène', async () => {
    const id = await board(exportBoardItems('p.png'));
    const outline = await outlineOf(id);
    for (const frameId of ['f1', 'f2', null]) {
      const picture = await pictureOf(outline, frameId);
      const reserved = previewSize(outline, frameId)!;
      expect(reserved.width).toBeCloseTo(picture.width, 0);
      // À la hauteur près de ce qui dépasse des bornes rangées (un texte plus haut qu'une ligne).
      expect(Math.abs(reserved.height - picture.height)).toBeLessThan(picture.height * 0.2);
    }
  });

  it('un connecteur vers un objet non lu reste plein, jusqu’à son dernier point', async () => {
    const link = (id: string, to: string): Item => ({
      id,
      type: 'connector',
      z: `c${id}`,
      from: { item: 'dedans', side: 'right', point: { x: 160, y: 80 } },
      to: { item: to, point: { x: 390, y: 80 } },
      path: 'straight',
      arrow: 'none',
      dashed: false,
      hue: null,
      label: '',
    });
    const id = await board([
      frame('f', 0, 0, 400, 300),
      note('dedans', 40, 40),
      note('loin', 9000, 40),
      link('vers-loin', 'loin'),
      link('vers-disparu', 'disparu'),
      // Ailleurs, entre deux objets non lus : il ne touche pas le cadre, il n'est pas mis en page.
      {
        ...link('ailleurs', 'loin'),
        from: { item: 'loin', point: { x: 9000, y: 80 } },
        to: { item: 'loin', point: { x: 9100, y: 80 } },
      },
    ]);
    const outline = await outlineOf(id);
    expect([...outline.lost!]).toEqual(['disparu']);
    const picture = await pictureOf(outline, 'f');
    const paths = (ops: readonly SceneOp[]): Extract<SceneOp, { type: 'path' }>[] =>
      ops.flatMap((op) => (op.type === 'path' ? [op] : op.type === 'group' ? paths(op.ops) : []));
    const dashes = paths(picture.scene.ops)
      .filter((op) => op.stroke && !op.fill && op.width === 1.5)
      .map((op) => JSON.stringify(op.dash ?? null))
      .sort();
    // Deux connecteurs seulement : l'un en pointillés fins (objet disparu, d'après le cœur),
    // l'autre plein (objet resté dans le tableau, hors des régions lues).
    expect(dashes).toEqual(['[2,5]', 'null']);
  });

  it('décorations : autocollant, washi tape, tampon et image de « Mes images » (#701)', async () => {
    vi.spyOn(backend, 'attachmentUrl').mockResolvedValue('asset://localhost/piece');
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      blob: async () => new Blob(['image'], { type: 'image/png' }),
    }));
    // jsdom ne décode pas d'image : celle-ci se dit lue.
    vi.stubGlobal(
      'Image',
      class {
        src = '';
        naturalWidth = 30;
        naturalHeight = 20;
        decode = () => Promise.resolve();
      },
    );
    const PIECE = '11111111-2222-4333-8444-555555555555.png';
    const decoration = (id: string, decor: string, motif: string, x: number): Item => ({
      ...{ id, type: 'decoration', z: `c${id}`, decor, motif, tone: 'warn' },
      ...{ x, y: 40, width: 80, height: 40 },
    });
    const id = await board([
      frame('f', 0, 0),
      decoration('s', 'sticker', 'star', 10),
      decoration('w', 'washi', 'dots', 110),
      decoration('t', 'stamp', 'done', 210),
      {
        id: 'i',
        type: 'image',
        z: 'ci',
        ref: PIECE,
        x: 200,
        y: 200,
        width: 90,
        ratio: 1,
        decor: true,
      },
      // Hors du cadre : n'y est pas.
      decoration('loin', 'sticker', 'sun', 5000),
    ]);
    const outline = await outlineOf(id);
    const picture = await pictureOf(outline, 'f');
    const all = (ops: readonly SceneOp[]): SceneOp[] =>
      ops.flatMap((op) => (op.type === 'group' ? all(op.ops) : [op]));
    const drawn = all(picture.scene.ops);
    expect(drawn.filter((op) => op.type === 'art')).toHaveLength(3);
    expect(drawn.filter((op) => op.type === 'image')).toMatchObject([{ ref: PIECE, bare: true }]);
    // Ce que le peintre du bloc et du livre reçoit : l'image nue est avec les autres.
    expect([...picture.images.keys()]).toEqual([PIECE]);
    expect(picture.missingImages).toBe(0);
  });

  it('une image dont la pièce jointe manque est comptée, sa place reste', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('absente');
    });
    const id = await board(exportBoardItems('p.png'));
    const outline = await outlineOf(id);
    // Les deux images sont dans le second cadre ; le premier n'en a pas.
    expect((await pictureOf(outline, 'f2')).missingImages).toBe(2);
    expect((await pictureOf(outline, 'f1')).missingImages).toBe(0);
  });
});

describe('ce que le bloc dit quand il n’y a rien à montrer', () => {
  it('cadre supprimé : le tableau reste lisible, le cadre est dit absent', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10)]);
    expect(await readPicture(await outlineOf(id), 'parti')).toEqual({ issue: 'frameGone' });
  });

  it('cadre absent d’un tableau qui attend son journal : il peut encore arriver', async () => {
    const id = await board([frame('f', 0, 0)]);
    vi.spyOn(backend, 'awaitsJournal').mockResolvedValue(true);
    expect(await readPicture(await outlineOf(id), 'pas-encore')).toEqual({ issue: 'awaiting' });
    // Le tableau entier, dont rien n'est encore arrivé : pas « vide ».
    expect(await readPicture(await outlineOf(await board([])), null)).toEqual({
      issue: 'awaiting',
    });
  });

  it('tableau vide : dit vide ; cadre vide : son bord et son titre', async () => {
    const empty = await outlineOf(await board([]));
    expect(previewSize(empty, null)).toBeNull();
    expect(await readPicture(empty, null)).toEqual({ issue: 'empty' });

    const only = await outlineOf(await board([frame('seul', 0, 0, 400, 300, 'Vide')]));
    const picture = await pictureOf(only, 'seul');
    expect(texts(picture.scene.ops)).toEqual(['Vide']);
    expect(picture.width).toBe(400);
  });

  it('cadre minuscule, cadre aux coordonnées lointaines : rendus à leur taille', async () => {
    const outline = await outlineOf(
      await board([
        frame('petit', 0, 0, 8, 6),
        frame('lointain', 990_000, -990_000, 400, 300),
        note('la-bas', 990_050, -989_950, 'Très loin'),
      ]),
    );
    const small = await pictureOf(outline, 'petit');
    expect([small.width, small.height]).toEqual([8, 6]);
    const far = await pictureOf(outline, 'lointain');
    expect(far.scene.rect).toMatchObject({ x0: 990_000, y0: -990_000 });
    expect(texts(far.scene.ops)).toContain('Très loin');
  });

  it('trop d’objets : aucune région n’est lue, le bloc le dit', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10)]);
    const outline = await outlineOf(id);
    const heavy: BoardOutline = {
      ...outline,
      summaries: outline.summaries.map((s) => ({ ...s, count: PREVIEW_BUDGET + 1 })),
    };
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    expect(await readPicture(heavy, 'f')).toEqual({ issue: 'tooLarge' });
    expect(await readPicture(heavy, null)).toEqual({ issue: 'tooLarge' });
    expect(regions).not.toHaveBeenCalled();
    // L'export du document lève la limite : le fichier garde son image.
    expect('picture' in (await readPicture(heavy, 'f', undefined, Infinity))).toBe(true);
  });
});

describe('images tenues par les blocs à l’écran', () => {
  it('deux blocs du même cadre ne le préparent qu’une fois ; le dernier parti la rend', async () => {
    const id = await board([frame('f', 0, 0), frame('g', 600, 0), note('n', 10, 10)]);
    const outline = await outlineOf(id);
    const regions = vi.spyOn(backend, 'getWhiteboardRegions');
    const before = heldPictures();
    const first = holdPicture(outline, 'f');
    const second = holdPicture(outline, 'f');
    const other = holdPicture(outline, 'g');
    expect(heldPictures()).toBe(before + 2);
    expect(await first.read).toBe(await second.read);
    await other.read;
    // Un cadre, une lecture : deux pour deux cadres, pas trois.
    expect(regions).toHaveBeenCalledTimes(2);

    first.release();
    first.release();
    expect(heldPictures()).toBe(before + 2);
    second.release();
    other.release();
    expect(heldPictures()).toBe(before);
  });

  it('une image lâchée avant d’être prête est annulée, et ne reste pas', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10)]);
    const outline = await outlineOf(id);
    const before = heldPictures();
    const hold = holdPicture(outline, 'f');
    hold.release();
    await expect(hold.read).rejects.toBeDefined();
    expect(heldPictures()).toBe(before);
  });

  it('une préparation en échec n’est pas gardée : le bloc suivant réessaie', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10)]);
    const outline = await outlineOf(id);
    const before = heldPictures();
    vi.spyOn(backend, 'getWhiteboardRegions').mockRejectedValueOnce(new Error('disque occupé'));
    // Tenue par un bloc resté à l'écran : c'est l'échec qui l'oublie, pas le départ du bloc.
    const failed = holdPicture(outline, 'f');
    await expect(failed.read).rejects.toThrow('disque occupé');
    expect(heldPictures()).toBe(before);
    const again = holdPicture(outline, 'f');
    expect('picture' in (await again.read)).toBe(true);
    failed.release();
    expect(heldPictures()).toBe(before + 1);
    again.release();
    expect(heldPictures()).toBe(before);
  });

  it('le tableau changé : une autre date, donc une autre image', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10, 'Avant')]);
    const old = await outlineOf(id);
    const held = holdPicture(old, 'f');
    await held.read;
    await new Promise((resolve) => setTimeout(resolve, 5));
    await backend.writeWhiteboard(id, { items: [note('n', 10, 10, 'Après')] });
    const fresh = holdPicture(await outlineOf(id), 'f');
    const result = await fresh.read;
    expect('picture' in result && texts(result.picture.scene.ops)).toContain('Après');
    held.release();
    fresh.release();
  });
});

describe('largeur peinte', () => {
  it('celle de l’écran, arrondie au-dessus, sans dépasser deux pixels par unité', () => {
    expect(previewWidth({ width: 400 }, 200.4)).toBe(201);
    expect(previewWidth({ width: 400 }, 5000)).toBe(800);
    expect(previewWidth({ width: 0.2 }, 0.1)).toBe(1);
  });

  it('demander ce qui a été peint ne change rien, quel que soit l’arrondi', () => {
    for (let tenth = 1; tenth < 8000; tenth += 7)
      for (const density of [1, 1.25, 1.5, 1.75, 2, 2.5, 3]) {
        const picture = { width: tenth / 10 };
        const painted = previewWidth(picture, Math.round(picture.width) * density);
        expect(previewWidth(picture, painted)).toBe(painted);
      }
  });

  it('annulée pendant la peinture : l’image affichée reste celle d’avant', async () => {
    const id = await board([frame('f', 0, 0), note('n', 10, 10)]);
    const picture = await pictureOf(await outlineOf(id), 'f');
    const stop = new AbortController();
    // Le dernier trait annule : plus aucune pause ne le verra avant la copie.
    const ctx = new Proxy(
      {},
      {
        get: (_, key) =>
          key === 'measureText'
            ? () => ({ width: 7 })
            : () => {
                stop.abort();
                return { data: new Uint8ClampedArray(4) };
              },
        set: () => true,
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    vi.stubGlobal(
      'Path2D',
      class {
        rect() {}
        roundRect() {}
      },
    );
    const canvas = document.createElement('canvas');
    canvas.width = 123;
    await expect(paintPicture(picture, canvas, 400, stop.signal)).rejects.toBeDefined();
    expect(canvas.width).toBe(123);
  });
});
