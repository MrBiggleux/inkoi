import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodePng, forgetWorkerRefusals } from './whiteboard';

/*
 * Encodage du PNG d'un tableau blanc (lot W1.5, relecture) : dans un worker quand il tient
 * l'image, sinon sur la page. Le worker est simulé : il accepte ou refuse le canevas annoncé
 * (une WebView dont l'`OffscreenCanvas` est plus petit que le canevas de la page), puis encode.
 */

type Mode = 'ready' | 'refused' | 'broken' | 'silent' | 'failing';
let mode: Mode = 'ready';
let made = 0;
let onStrip: ((count: number) => void) | null = null;

class FakeWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  strips = 0;
  constructor() {
    made++;
    if (mode === 'broken') throw new Error('CSP');
  }
  postMessage(message: { type: string }) {
    queueMicrotask(() => {
      if (message.type === 'start')
        this.onmessage?.({
          data: { type: mode === 'silent' || mode === 'failing' ? 'ready' : mode },
        });
      else if (message.type === 'strip') onStrip?.(++this.strips);
      // Un worker qui encode sans fin : seule l'annulation arrête l'attente.
      else if (mode === 'failing')
        this.onmessage?.({ data: { type: 'error', error: 'convertToBlob' } });
      else if (mode !== 'silent')
        this.onmessage?.({
          data: { type: 'done', blob: new Blob(['worker'], { type: 'image/png' }) },
        });
    });
  }
  terminate() {}
}

/** Un canevas de la page : ses pixels se lisent par bandes, `toBlob` encode sur la page. */
function pageCanvas(width: number, height: number) {
  const canvas = {
    width,
    height,
    sizeAtToBlob: null as null | [number, number],
    getContext: () => ({
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      }),
    }),
    toBlob(callback: (blob: Blob | null) => void) {
      canvas.sizeAtToBlob = [canvas.width, canvas.height];
      callback(new Blob(['page'], { type: 'image/png' }));
    },
  };
  return canvas;
}

beforeEach(() => {
  mode = 'ready';
  made = 0;
  onStrip = null;
  forgetWorkerRefusals();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('OffscreenCanvas', class {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  forgetWorkerRefusals();
});

const encode = (canvas: ReturnType<typeof pageCanvas>, signal?: AbortSignal) =>
  encodePng(canvas as unknown as HTMLCanvasElement, signal);

describe('PNG encodé dans un worker, avec repli sur la page', () => {
  it('le worker tient l’image : bandes, canevas de la page vidé, PNG du worker', async () => {
    const canvas = pageCanvas(2000, 5000);
    let strips = 0;
    onStrip = (n) => (strips = n);
    const blob = await encode(canvas);
    expect(await blob!.text()).toBe('worker');
    // 4 Mpx par bande : 2 000 lignes, trois bandes pour 5 000.
    expect(strips).toBe(3);
    expect([canvas.width, canvas.height]).toEqual([0, 0]);
    expect(canvas.sizeAtToBlob).toBeNull();
  });

  it('le worker refuse : la page encode elle-même, canevas intact, et le refus est retenu', async () => {
    mode = 'refused';
    const big = pageCanvas(4000, 4000);
    expect(await (await encode(big))!.text()).toBe('page');
    expect(big.sizeAtToBlob).toEqual([4000, 4000]);
    expect(made).toBe(1);
    // Aussi grande : le worker n'est plus demandé cette session.
    expect(await (await encode(pageCanvas(4000, 4000)))!.text()).toBe('page');
    expect(made).toBe(1);
    // Plus petite : il l'est de nouveau.
    mode = 'ready';
    expect(await (await encode(pageCanvas(100, 100)))!.text()).toBe('worker');
    expect(made).toBe(2);
  });

  it('pas de worker du tout (CSP) : la page encode, sans redemander', async () => {
    mode = 'broken';
    expect(await (await encode(pageCanvas(100, 100)))!.text()).toBe('page');
    expect(await (await encode(pageCanvas(10, 10)))!.text()).toBe('page');
    expect(made).toBe(1);
  });

  it('le worker échoue après avoir reçu l’image : l’erreur est dite, jamais un fichier vide', async () => {
    mode = 'failing';
    const canvas = pageCanvas(100, 100);
    await expect(encode(canvas)).rejects.toThrow(/le rendu en PNG a échoué/);
    // L'image avait quitté la page : pas de second encodage sur la page.
    expect(canvas.sizeAtToBlob).toBeNull();
  });

  it('annulé pendant que le worker encode : l’attente s’arrête aussitôt', async () => {
    mode = 'silent';
    const controller = new AbortController();
    const encoding = encode(pageCanvas(100, 100), controller.signal);
    await new Promise((r) => setTimeout(r, 20));
    controller.abort(new DOMException('fermée', 'AbortError'));
    await expect(encoding).rejects.toThrow('fermée');
  });

  it('annulé pendant l’envoi des bandes : rejeté, sans rejet perdu', async () => {
    const lost: unknown[] = [];
    const onLost = (reason: unknown) => lost.push(reason);
    process.on('unhandledRejection', onLost);
    try {
      const controller = new AbortController();
      onStrip = (n) => {
        if (n === 1) controller.abort(new DOMException('fermée', 'AbortError'));
      };
      await expect(encode(pageCanvas(2000, 9000), controller.signal)).rejects.toThrow('fermée');
      await new Promise((r) => setTimeout(r, 20));
      expect(lost).toEqual([]);
    } finally {
      process.off('unhandledRejection', onLost);
    }
  });
});
