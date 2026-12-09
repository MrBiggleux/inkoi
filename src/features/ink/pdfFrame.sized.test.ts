// Fond PDF d'une page de carnet qui porte sa taille (ADR 0022 §1 et §5) : la même fonction
// qu'avant (`pdfFrame`, « contenu »), à qui l'on donne la taille de la page. Les essais d'avant
// l'ADR (`pdfBackground.test.ts`) ne changent pas : ils tiennent la page sans taille propre.
import { describe, expect, it } from 'vitest';
import { pageSize } from './pageSize';
import { outsideFrame, pdfFrame } from './pdfBackground';

const A4 = { width: 595.28, height: 841.89 };
const A4_LANDSCAPE = { width: 841.89, height: 595.28 };
const SLIDE = { width: 960, height: 540 };

describe('fond PDF et taille de la page (ADR 0022)', () => {
  it('une page sans taille : le cadre d’avant, que la taille soit donnée ou non', () => {
    const plain = pageSize(null);
    for (const pdf of [A4, A4_LANDSCAPE, SLIDE, { width: 300, height: 1000 }])
      expect(pdfFrame(pdf, plain)).toEqual(pdfFrame(pdf));
    expect(pdfFrame(A4_LANDSCAPE, plain)).toEqual({ x: 0, y: 0, width: 1000, height: 707.1 });
    expect(outsideFrame(pdfFrame(A4_LANDSCAPE, plain), plain)).toEqual(
      outsideFrame(pdfFrame(A4_LANDSCAPE)),
    );
  });

  it('une page à la taille de son PDF : il la remplit, sans bande de papier', () => {
    for (const pdf of [A4_LANDSCAPE, SLIDE, { width: 612, height: 792 }]) {
      const page = pageSize({ size: pdf });
      const frame = pdfFrame(pdf, page);
      expect(frame.x).toBeCloseTo(0, 0);
      expect(frame.y).toBe(0);
      expect(frame.width).toBeCloseTo(1000, 0);
      expect(frame.height).toBeCloseTo(page.height, 0);
      expect(outsideFrame(frame, page)).toEqual([]);
    }
    expect(pdfFrame(A4_LANDSCAPE, pageSize({ size: A4_LANDSCAPE }))).toEqual({
      x: 0,
      y: 0,
      width: 1000,
      height: 707.1,
    });
  });

  it('une page en paysage qui porte un PDF en portrait : contenu, centré en largeur', () => {
    const page = pageSize({ size: A4_LANDSCAPE });
    const frame = pdfFrame(A4, page);
    // Toute la hauteur de la page (707,1), et la largeur qui garde les proportions.
    expect(frame).toEqual({ x: 250, y: 0, width: 500, height: 707.1 });
    // Du papier de chaque côté, rien au-dessus ni au-dessous.
    expect(outsideFrame(frame, page)).toEqual([
      { x: 0, y: 0, width: 250, height: 707.1 },
      { x: 750, y: 0, width: 250, height: 707.1 },
    ]);
  });

  it('une page plus haute que son PDF en paysage : en haut, le papier au-dessous', () => {
    const page = pageSize({ size: { width: 500, height: 1000 } });
    const frame = pdfFrame(SLIDE, page);
    expect(frame).toEqual({ x: 0, y: 0, width: 1000, height: 562.5 });
    expect(outsideFrame(frame, page)).toEqual([{ x: 0, y: 562.5, width: 1000, height: 1437.5 }]);
  });

  it('le cadre ne sort jamais de la page qui le porte', () => {
    const pdfs = [
      A4,
      A4_LANDSCAPE,
      SLIDE,
      { width: 300, height: 1000 },
      { width: 2000, height: 90 },
    ];
    const sizes = [null, A4_LANDSCAPE, { width: 500, height: 1000 }, { width: 1000, height: 354 }];
    for (const size of sizes) {
      const page = pageSize(size ? { size } : null);
      for (const pdf of pdfs) {
        const f = pdfFrame(pdf, page);
        expect(f.x).toBeGreaterThanOrEqual(0);
        expect(f.y).toBeGreaterThanOrEqual(0);
        expect(f.x + f.width).toBeLessThanOrEqual(page.width + 0.1);
        expect(f.y + f.height).toBeLessThanOrEqual(page.height + 0.1);
      }
    }
  });
});
