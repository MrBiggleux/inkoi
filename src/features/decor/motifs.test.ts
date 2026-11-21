import { describe, expect, it } from 'vitest';
import { STAMP_TEXT_WIDTH, stampFit } from './motifs';

/** Largeur estimée du texte, avec la même chasse que `stampFit`. */
const width = (text: string) => {
  const { size } = stampFit(text);
  return text.length * (size * 0.72 + 2);
};

describe('texte des tampons (#91)', () => {
  it('un mot court garde la grande taille', () => {
    expect(stampFit('FAIT')).toEqual({ size: 26, squeeze: false });
  });

  it('les tampons intégrés tiennent dans le cadre', () => {
    for (const text of [
      'IMPORTANT',
      'À REVOIR',
      'COUP DE CŒUR',
      '21 NOV. 2026',
      'VAŽNO',
      'FAVORITE',
    ])
      expect(width(text)).toBeLessThanOrEqual(STAMP_TEXT_WIDTH);
  });

  it('un texte très long est resserré à la largeur du cadre', () => {
    expect(stampFit('UN TAMPON BEAUCOUP TROP LONG POUR SON CADRE')).toEqual({
      size: 13,
      squeeze: true,
    });
  });
});
