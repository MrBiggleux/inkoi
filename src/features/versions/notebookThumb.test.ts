// Miniature d'une page de carnet dans la comparaison de versions, à la taille de la page
// (ADR 0022 §5). Le rendu de l'écran lui-même (`CompareView`) se regarde dans un navigateur.
import { describe, expect, it } from 'vitest';
import { notebookPageAt, notebookThumb } from './notebookThumb';

const stroke = {
  id: 's1',
  tool: 'pen',
  color: '#23324d',
  size: 3,
  points: [
    { x: 100, y: 100, p: 0.5 },
    { x: 400, y: 500, p: 0.5 },
  ],
};
const content = {
  paper: 'lined',
  pages: [
    { id: 'p1', strokes: [stroke] },
    { id: 'p2', size: { width: 841.89, height: 595.28 }, strokes: [stroke] },
  ],
};

describe('miniature d’une page de carnet comparée (ADR 0022 §5)', () => {
  it('une page sans taille : le cadre d’un A4, comme avant', () => {
    const thumb = notebookThumb(content, 1)!;
    expect(thumb.size).toMatchObject({ width: 1000, height: 1414 });
    expect(thumb.svg).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 1000 1414">/,
    );
    expect(thumb.svg).toContain('<g class="ink"><path');
  });

  it('une page qui porte sa taille : son cadre et son papier à cette taille', () => {
    const thumb = notebookThumb(content, 2)!;
    expect(thumb.size).toMatchObject({ width: 1000, height: 707.1 });
    expect(thumb.svg).toContain('viewBox="0 0 1000 707.1"');
    expect(thumb.svg).toContain('<rect x="0" y="0" width="1000" height="707.1"');
    // Le papier ligné s'arrête au bas de la page : il n'est pas étiré, ni coupé par le cadre.
    const lines = (svg: string) => [...svg.matchAll(/M0 ([\d.]+)H1000/g)].map((m) => Number(m[1]));
    expect(Math.max(...lines(thumb.svg))).toBeLessThanOrEqual(707.1 - 60);
    expect(Math.max(...lines(notebookThumb(content, 1)!.svg))).toBeGreaterThan(1300);
    expect(thumb.svg).not.toContain('1414');
  });

  it('chaque côté a sa taille : une page ajustée entre deux versions', () => {
    const before = { ...content, pages: [{ id: 'p2', strokes: [stroke] }] };
    const after = { ...content, pages: [content.pages[1]] };
    expect(notebookThumb(before, 1)!.size.height).toBe(1414);
    expect(notebookThumb(after, 1)!.size.height).toBe(707.1);
  });

  it('une page absente de ce côté : rien', () => {
    expect(notebookThumb(content, 3)).toBeNull();
    expect(notebookThumb(content, null)).toBeNull();
    expect(notebookThumb(null, 1)).toBeNull();
    expect(notebookThumb({ pages: ['pas une page'] }, 1)).toBeNull();
    expect(notebookPageAt(content, 2)).toBe(content.pages[1]);
    expect(notebookPageAt(content, 0)).toBeNull();
  });
});
