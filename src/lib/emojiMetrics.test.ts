import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_EMOJI_METRICS, EMOJI_BODY, inkBounds } from './emojiMetrics';

/** Canevas dont `getImageData` rend un rectangle opaque : le dessin d'un émoji. */
function canvasWith(rect: { left: number; top: number; right: number; bottom: number } | null) {
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    fillText: () => undefined,
    getImageData: (_x: number, _y: number, side: number) => {
      const data = new Uint8ClampedArray(side * side * 4);
      if (rect)
        for (let y = rect.top; y < rect.bottom; y++)
          for (let x = rect.left; x < rect.right; x++) data[(y * side + x) * 4 + 3] = 255;
      return { data };
    },
  })) as never);
}

/** Module neuf : la mesure n'est faite qu'une fois. */
async function fresh() {
  vi.resetModules();
  return (await import('./emojiMetrics')).emojiMetrics;
}

afterEach(() => vi.restoreAllMocks());

describe('emojiMetrics', () => {
  it('trouve les bords du dessin, sans les pixels presque transparents', () => {
    const data = new Uint8ClampedArray(4 * 4 * 4);
    data[3] = 10;
    data[(1 * 4 + 2) * 4 + 3] = 255;
    data[(2 * 4 + 3) * 4 + 3] = 255;
    expect(inkBounds(data, 4)).toEqual({ left: 2, top: 1, right: 4, bottom: 3 });
    expect(inkBounds(new Uint8ClampedArray(64), 4)).toBeNull();
  });

  it('mesure une police large et haute sur la ligne, une seule fois', async () => {
    const middle = (EMOJI_BODY * 3) / 2;
    const spy = canvasWith({
      left: middle - 40,
      right: middle + 48,
      top: middle - 80,
      bottom: middle + 8,
    });
    const metrics = await fresh();
    expect(metrics()).toEqual({ ink: 88 / 64, x: 4 / 64, y: 36 / 64 });
    metrics();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('garde une place moyenne sans canevas ou sans dessin', async () => {
    canvasWith(null);
    expect((await fresh())()).toEqual(DEFAULT_EMOJI_METRICS);
    vi.restoreAllMocks();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('absent');
    });
    expect((await fresh())()).toEqual(DEFAULT_EMOJI_METRICS);
  });
});
