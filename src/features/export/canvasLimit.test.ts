import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canvasLimits,
  exportCanvas,
  forgetCanvasLimits,
  PIXEL_BUDGET,
  planPng,
  WANTED_SCALE,
} from './canvasLimit';

/*
 * Taille d'une image d'export (lot W1.5) : mesurée par un essai, jamais supposée. Les canevas
 * sont simulés : au-delà de leur côté ou de leur surface, ils restent vides sans lever d'erreur,
 * comme un vrai moteur.
 */

/** Un moteur simulé : un canevas trop grand n'a pas de contexte, ou ne garde pas ses pixels. */
function engine(side: number, area: number, failure: 'context' | 'blank' = 'blank') {
  const made: { width: number; height: number }[] = [];
  const real = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'canvas') return real(tag);
    const canvas = { width: 300, height: 150 } as {
      width: number;
      height: number;
      getContext?: unknown;
    };
    made.push(canvas);
    canvas.getContext = () => {
      const fits =
        canvas.width <= side && canvas.height <= side && canvas.width * canvas.height <= area;
      if (!fits && failure === 'context') return null;
      let pixel = [0, 0, 0, 0];
      return {
        save() {},
        restore() {},
        setTransform() {},
        clearRect() {},
        fillStyle: '',
        fillRect() {
          if (fits) pixel = [1, 2, 3, 255];
        },
        getImageData: () => ({ data: pixel }),
      };
    };
    return canvas;
  }) as typeof document.createElement);
  return made;
}

beforeEach(() => forgetCanvasLimits());
afterEach(() => {
  vi.restoreAllMocks();
  forgetCanvasLimits();
});

describe('taille d’une image d’export', () => {
  it('le côté se mesure par l’essai, d’un pixel de haut', () => {
    engine(16_384, 268_435_456);
    expect(canvasLimits().side).toBe(16_384);
    forgetCanvasLimits();
    vi.restoreAllMocks();
    engine(65_535, 268_435_456, 'context');
    expect(canvasLimits().side).toBe(65_535);
  });

  it('deux pixels par unité quand la taille le permet', () => {
    const plan = planPng(1000, 500, { side: 16_384, refused: Infinity });
    expect(plan).toEqual({ scale: WANTED_SCALE, width: 2000, height: 1000, reduced: null });
  });

  it('réduit au côté, à la surface refusée ou au budget, et dit pourquoi', () => {
    expect(planPng(20_000, 100, { side: 16_384, refused: Infinity })).toMatchObject({
      reduced: 'side',
      width: 16_384,
    });
    const area = planPng(4000, 4000, { side: 65_535, refused: 20_000_000 });
    expect(area.reduced).toBe('area');
    expect(area.width * area.height).toBeLessThan(20_000_000);
    const budget = planPng(40_960, 30_720, { side: 65_535, refused: Infinity });
    expect(budget.reduced).toBe('budget');
    expect(budget.width * budget.height).toBeLessThanOrEqual(PIXEL_BUDGET);
    // Un post-it perdu à 50 000 unités : une image réduite, jamais vide.
    const far = planPng(50_224, 50_224, { side: 16_384, refused: Infinity });
    expect(far.width).toBeGreaterThan(1000);
    expect(far.scale).toBeGreaterThan(0);
  });

  it('un canevas vide sans erreur : sa surface est retenue, l’échelle baisse, l’image tient', () => {
    const made = engine(16_384, 30_000_000);
    const result = exportCanvas(4000, 4000);
    expect(result).not.toBeNull();
    expect(result!.plan.reduced).toBe('area');
    expect(result!.plan.width * result!.plan.height).toBeLessThanOrEqual(30_000_000);
    // La plus petite surface refusée est retenue : au-dessus de la vraie limite, jamais dessous.
    expect(canvasLimits().refused).toBeGreaterThan(30_000_000);
    expect(canvasLimits().refused).toBeLessThan(64_000_000);
    // Les canevas essayés et refusés ont rendu leur mémoire.
    const refused = made.filter((c) => c !== (result!.canvas as unknown));
    expect(refused.every((c) => c.width === 0 && c.height === 0)).toBe(true);
    // La suivante part directement sous la surface refusée.
    expect(planPng(4000, 4000).reduced).toBe('area');
  });

  it('aucun canevas qui peigne : rien à mesurer ni à annoncer, `null` sans boucler', () => {
    engine(0, 0, 'context');
    expect(canvasLimits().side).toBe(0);
    // Pas de « réduit à 1 × 1 px » : sans canevas, aucune réduction n'est inventée.
    expect(planPng(1000, 500).reduced).toBeNull();
    expect(exportCanvas(100, 100)).toBeNull();
  });
});
