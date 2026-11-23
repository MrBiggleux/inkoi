import { describe, expect, it } from 'vitest';
import { horizontalShift } from './keepInside';

describe('menu gardé dans la zone visible', () => {
  const zone = { left: 100, right: 900 };
  it('ne bouge pas un menu déjà dedans', () => {
    expect(horizontalShift({ left: 300, right: 640 }, zone)).toBe(0);
  });
  it('ramène un menu qui sort à gauche ou à droite', () => {
    expect(horizontalShift({ left: 20, right: 360 }, zone)).toBe(88);
    expect(horizontalShift({ left: 700, right: 1040 }, zone)).toBe(-148);
  });
  it('aligne à gauche un menu plus large que la zone', () => {
    expect(horizontalShift({ left: 0, right: 900 }, { left: 100, right: 500 })).toBe(108);
  });
});
