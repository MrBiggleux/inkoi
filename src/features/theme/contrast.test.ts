import { describe, expect, it } from 'vitest';
import v01 from './fixtures/themes-v0.1.json';
import { checkContrast, contrastRatio, parseColor } from './contrast';
import type { ThemeColors } from './tokens';

describe('contraste en direct (#67)', () => {
  it('lit les formats de couleur du navigateur', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor('#00000080')?.a).toBeCloseTo(0.5, 2);
    expect(parseColor('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(parseColor('rgb(10 20 30 / 50%)')?.a).toBe(0.5);
    expect(parseColor('color(srgb 1 0 0 / 0.25)')).toEqual({ r: 255, g: 0, b: 0, a: 0.25 });
    expect(parseColor('var(--accent)')).toBeNull();
  });

  it('rapports WCAG connus', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 1);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
    // Translucide : posée sur le fond avant la mesure (noir à 50 % sur blanc = gris moyen).
    expect(contrastRatio('#00000080', '#ffffff')).toBeCloseTo(
      contrastRatio('#7f7f7f', '#ffffff')!,
      1,
    );
    expect(contrastRatio('n’importe quoi', '#fff')).toBeNull();
  });

  it('signale les paires trop faibles et accepte les bonnes', () => {
    const colors = (v01.custom[0] as { colors: ThemeColors }).colors;
    const good = checkContrast(colors);
    expect(good.find((c) => c.id === 'text')?.pass).toBe(true);
    const bad = checkContrast({ ...colors, text: colors.bg, accentText: colors.accent });
    expect(bad.filter((c) => !c.pass).map((c) => c.id)).toEqual(
      expect.arrayContaining(['text', 'textSurface', 'onAccent']),
    );
    expect(bad.find((c) => c.id === 'text')?.ratio).toBeCloseTo(1, 5);
  });
});
