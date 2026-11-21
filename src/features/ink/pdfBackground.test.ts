import { describe, expect, it } from 'vitest';
import { outsideFrame, pdfFrame, pdfPlacement, readPdfBackground } from './pdfBackground';
import { PAGE_HEIGHT, PAGE_WIDTH } from './strokes';

describe('fond PDF des pages de carnet (#108)', () => {
  it('lit un fond valide, refuse le reste', () => {
    expect(readPdfBackground({ ref: 'a.pdf', page: 2, width: 595, height: 842 })).toEqual({
      ref: 'a.pdf',
      page: 2,
      width: 595,
      height: 842,
    });
    expect(readPdfBackground({ ref: 'a.pdf', page: 0, width: 595, height: 842 })).toBeNull();
    expect(readPdfBackground({ ref: '', page: 1, width: 595, height: 842 })).toBeNull();
    expect(readPdfBackground({ ref: 'a', page: 1, width: -1, height: 842 })).toBeNull();
    expect(readPdfBackground(null)).toBeNull();
  });

  it('A4 remplit la page ; une diapositive se pose en haut, sur toute la largeur', () => {
    const a4 = pdfFrame({ width: 595.28, height: 841.89 });
    expect(a4.width).toBeCloseTo(PAGE_WIDTH, 0);
    expect(a4.height).toBeCloseTo(PAGE_HEIGHT, 0);
    const slide = pdfFrame({ width: 960, height: 540 });
    expect(slide).toEqual({ x: 0, y: 0, width: PAGE_WIDTH, height: 562.5 });
    expect(outsideFrame(slide)).toEqual([
      { x: 0, y: 562.5, width: PAGE_WIDTH, height: PAGE_HEIGHT - 562.5 },
    ]);
  });

  it('une page étroite est centrée, le papier reste sur les côtés', () => {
    const narrow = pdfFrame({ width: 300, height: 1000 });
    expect(narrow.y).toBe(0);
    expect(narrow.x + narrow.width / 2).toBeCloseTo(PAGE_WIDTH / 2);
    expect(outsideFrame(narrow)).toHaveLength(2);
  });

  it('place une page tournée dans son rectangle', () => {
    const target = { x: 10, y: 20, width: 300, height: 200 };
    expect(pdfPlacement(0, target)).toEqual({ ...target, rotate: 0 });
    expect(pdfPlacement(90, target)).toEqual({
      x: 10,
      y: 220,
      width: 200,
      height: 300,
      rotate: -90,
    });
    expect(pdfPlacement(180, target)).toEqual({
      x: 310,
      y: 220,
      width: 300,
      height: 200,
      rotate: -180,
    });
    expect(pdfPlacement(-90, target)).toEqual({
      x: 310,
      y: 20,
      width: 200,
      height: 300,
      rotate: -270,
    });
  });
});
