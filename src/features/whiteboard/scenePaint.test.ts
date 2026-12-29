import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildScene, layBoard, readBoard } from './scene';
import { ScenePainter } from './scenePaint';
import { exportBoard } from './test-fixtures/exportBoard';

/*
 * Le peintre du PNG (lot W1.5), devant un contexte de canevas qui enregistre ce qu'on lui
 * demande (jsdom n'a pas de canevas) : les mêmes opérations que le SVG, dans le même ordre.
 */

type Call = [string, ...unknown[]];

function recorder() {
  const calls: Call[] = [];
  const ctx = new Proxy(
    {},
    {
      get: (_, key: string) =>
        key === 'canvas'
          ? { width: 100, height: 100 }
          : (...args: unknown[]) => {
              calls.push([key, ...args]);
              return { data: new Uint8ClampedArray(4) };
            },
      set: (_, key: string, value) => {
        calls.push([`=${key}`, value]);
        return true;
      },
    },
  );
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

beforeEach(() => {
  vi.stubGlobal(
    'Path2D',
    class {
      constructor(readonly d = '') {}
      rect() {}
      roundRect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

const content = exportBoard('photo-1.png');

describe('PNG : les décorations (#701)', () => {
  it('un dessin décodé une fois par taille, peint à sa place, marge comprise', async () => {
    const made: string[] = [];
    vi.stubGlobal(
      'Image',
      class {
        set src(value: string) {
          made.push(decodeURIComponent(value));
        }
        decode = () => Promise.resolve();
      },
    );
    const item = (id: string, x: number) => ({
      id,
      type: 'decoration',
      decor: 'sticker',
      motif: 'star',
      x,
      y: 0,
      width: 200,
      height: 200,
    });
    const art = { width: 100, height: 100, defs: '', body: '<circle r="9"/>' };
    const laid = layBoard(readBoard({ schema: 1, items: [item('a', 0), item('b', 300)] }), {
      decor: () => art,
    });
    const { ctx, calls } = recorder();
    await new ScenePainter(ctx, { scale: 2 }).paint(buildScene(laid, { kind: 'board' }));
    expect(made).toHaveLength(1);
    expect(made[0]).toContain('viewBox="-4 -4 108 108" width="432" height="432"');
    const drawn = calls.filter(([name]) => name === 'drawImage').map(([, , ...rest]) => rest);
    expect(drawn).toEqual([
      [-8, -8, 216, 216],
      [-8, -8, 216, 216],
    ]);
  });
});

describe('PNG : la scène peinte', () => {
  it('à l’échelle voulue, papier d’abord, puis objets, encre au-dessus', async () => {
    const scene = buildScene(layBoard(readBoard(content)), { kind: 'frame', id: 'f1' });
    const { ctx, calls } = recorder();
    await new ScenePainter(ctx, { scale: 2 }).paint(scene);
    const [first] = calls.filter(([name]) => name === 'setTransform');
    expect(first).toEqual(['setTransform', 2, 0, 0, 2, -scene.rect.x0 * 2, -scene.rect.y0 * 2]);
    expect(calls.find(([name]) => name === 'fillRect')).toEqual([
      'fillRect',
      scene.rect.x0,
      scene.rect.y0,
      scene.rect.x1 - scene.rect.x0,
      scene.rect.y1 - scene.rect.y0,
    ]);
    const texts = calls.filter(([name]) => name === 'fillText').map(([, text]) => text);
    expect(texts).toContain('Atelier : idées & suite <1>');
    const lastText = calls.findLastIndex(([name]) => name === 'fillText');
    const fills = calls.map(([name], i) => (name === 'fill' ? i : -1)).filter((i) => i >= 0);
    // L'encre (les derniers `fill`) vient après les textes des objets, le titre du cadre excepté.
    const titleAt = calls.findIndex(
      ([name, text]) => name === 'fillText' && text === 'Atelier : idées & suite <1>',
    );
    expect(titleAt).toBe(lastText);
    expect(fills[fills.length - 1]).toBeLessThan(titleAt);
    expect(
      fills.some((i) => i > calls.findIndex(([n, t]) => n === 'fillText' && t === 'Titre penché')),
    ).toBe(true);
  });

  it('chaque groupe garde son état, sa matrice et sa découpe', async () => {
    const scene = buildScene(layBoard(readBoard(content)), { kind: 'board' });
    const { ctx, calls } = recorder();
    await new ScenePainter(ctx, { scale: 1 }).paint(scene);
    const saves = calls.filter(([name]) => name === 'save').length;
    expect(saves).toBeGreaterThan(10);
    expect(calls.filter(([name]) => name === 'restore')).toHaveLength(saves);
    expect(calls.some(([name]) => name === 'clip')).toBe(true);
    // Étiquette d'un connecteur : détourée puis écrite.
    const halo = calls.findIndex(([name, text]) => name === 'strokeText' && text === 'mène à');
    expect(halo).toBeGreaterThan(0);
    expect(calls[halo + 2]).toEqual(['fillText', 'mène à', expect.any(Number), expect.any(Number)]);
  });

  it('une image lue est posée comme `object-fit: cover` ; une image absente, rien', async () => {
    const scene = buildScene(layBoard(readBoard(content)), { kind: 'board' });
    const { ctx, calls } = recorder();
    const photo = { width: 400, height: 100 } as unknown as HTMLImageElement;
    await new ScenePainter(ctx, { scale: 1, images: new Map([['photo-1.png', photo]]) }).paint(
      scene,
    );
    const drawn = calls.filter(([name]) => name === 'drawImage');
    expect(drawn).toHaveLength(1);
    // L'image (400 × 100) dans une place de 200 × 150 : coupée sur les côtés, centrée.
    const [, , sx, sy, sw, sh, , , w, h] = drawn[0] as number[] & Call;
    expect(sh).toBe(100);
    expect(sw).toBeCloseTo((200 / 150) * 100);
    expect(sx).toBeCloseTo((400 - sw) / 2);
    expect(sy).toBe(0);
    expect([w, h]).toEqual([200, 150]);
  });

  it('s’arrête quand on annule, entre deux tranches', async () => {
    const strokes = Array.from({ length: 3000 }, (_, i) => ({
      id: `s${i}`,
      type: 'stroke',
      z: `a${i}`,
      tool: 'pen',
      color: '#cf5548',
      size: 3,
      points: Array.from({ length: 30 }, (_, j) => ({ x: i + j * 3, y: Math.sin(j) * 9, p: 0.5 })),
    }));
    const scene = buildScene(layBoard(readBoard({ items: strokes })), { kind: 'board' });
    const controller = new AbortController();
    const { ctx } = recorder();
    const painting = new ScenePainter(ctx, { scale: 1, signal: controller.signal }).paint(scene);
    controller.abort(new DOMException('fermée', 'AbortError'));
    await expect(painting).rejects.toThrow('fermée');
  });
});
