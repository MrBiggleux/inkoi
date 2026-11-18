import { describe, expect, it } from 'vitest';
import {
  angleFrom,
  bringToFront,
  createDecoration,
  keyboardChange,
  MAX_DECORATIONS,
  normalizeAngle,
  readDecorations,
  resizeFrom,
  SIZE,
  updateDecoration,
} from './model';

const deco = (id: string) => createDecoration('sticker', 'star', 'accent', { x: 500, y: 200 }, id);

describe('décorations (#91)', () => {
  it('lit le contenu en retirant l’invalide et en bornant les valeurs', () => {
    expect(readDecorations(null)).toEqual([]);
    const read = readDecorations([
      { id: 'a', type: 'sticker', ref: 'star', tone: 'ok', x: 10, y: 20, size: 5000, rotate: 540 },
      { id: 'b', type: 'virus', ref: 'x' },
      { id: 'c', type: 'image', ref: '' },
      { id: 'd', type: 'washi', ref: 'stripes', tone: '#ff0000', x: 'à gauche', y: NaN },
    ]);
    expect(read).toEqual([
      {
        id: 'a',
        type: 'sticker',
        ref: 'star',
        tone: 'ok',
        x: 10,
        y: 20,
        size: SIZE.max,
        rotate: -180,
      },
      {
        id: 'd',
        type: 'washi',
        ref: 'stripes',
        tone: 'accent',
        x: 500,
        y: 100,
        size: 120,
        rotate: 0,
      },
    ]);
    const many = Array.from({ length: MAX_DECORATIONS + 5 }, (_, i) => deco(String(i)));
    expect(readDecorations(many)).toHaveLength(MAX_DECORATIONS);
  });

  it('se déplace, pivote et se redimensionne au clavier', () => {
    const d = deco('a');
    expect(keyboardChange(d, 'ArrowRight', false)).toEqual({ x: 505 });
    expect(keyboardChange(d, 'ArrowUp', true)).toEqual({ y: 150 });
    expect(keyboardChange(d, ']', false)).toEqual({ rotate: 15 });
    expect(keyboardChange({ ...d, rotate: -175 }, '[', false)).toEqual({ rotate: 170 });
    expect(keyboardChange(d, '+', false)).toEqual({ size: 121 });
    expect(keyboardChange({ ...d, size: SIZE.min }, '-', false)).toEqual({ size: SIZE.min });
    expect(keyboardChange(d, 'a', false)).toBeNull();
  });

  it('pivote et se redimensionne au pointeur', () => {
    const c = { x: 0, y: 0 };
    expect(angleFrom(c, { x: 0, y: -10 })).toBe(0);
    expect(angleFrom(c, { x: 10, y: 0 })).toBe(90);
    expect(Math.abs(angleFrom(c, { x: 0, y: 10 }))).toBe(180);
    expect(resizeFrom({ size: 100, distance: 50 }, c, { x: 100, y: 0 })).toBe(200);
    expect(resizeFrom({ size: 100, distance: 50 }, c, { x: 1, y: 0 })).toBe(SIZE.min);
    expect(normalizeAngle(-190)).toBe(170);
  });

  it('modifie, retire et met au premier plan', () => {
    const list = [deco('a'), deco('b'), deco('c')];
    expect(updateDecoration(list, 'b', { x: 1, id: 'z' })[1]).toMatchObject({ id: 'b', x: 1 });
    expect(updateDecoration(list, 'b', null).map((d) => d.id)).toEqual(['a', 'c']);
    expect(bringToFront(list, 'a').map((d) => d.id)).toEqual(['b', 'c', 'a']);
    expect(createDecoration('washi', 'dots', 'warn', { x: 1, y: 2 }, 'w')).toMatchObject({
      rotate: -4,
      size: 260,
    });
  });
});
