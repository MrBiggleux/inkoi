import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALLOUT_TONES } from '@/features/editor/blocks';
import { CONTENT_GRADIENTS } from './contentColors';
import { gradientCss, readGradient, solidOfGradient, writeGradient } from './gradients';
import { MAX_RECENT_COLORS, recentColors, recordColor } from './recentColors';

describe('valeurs enregistrées des dégradés', () => {
  it('un identifiant nommé, ou un angle et deux ou trois couleurs', () => {
    expect(readGradient('sunset')?.stops).toHaveLength(3);
    const custom = readGradient('45 #0055ff #ff00aa');
    expect(custom).toEqual({ angle: 45, stops: ['#0055ff', '#ff00aa'] });
    expect(writeGradient(custom!)).toBe('45 #0055ff #ff00aa');
    expect(gradientCss(custom!)).toBe('linear-gradient(45deg, #0055ff, #ff00aa)');
    expect(solidOfGradient(custom!)).toBe('#0055ff');
    expect(readGradient(writeGradient({ angle: 360, stops: custom!.stops }))?.angle).toBe(0);
  });

  it.each([
    ['inconnu'],
    [''],
    [null],
    [{ angle: 45, stops: ['#0055ff', '#ff00aa'] }],
    ['45 #0055ff'],
    ['45 #0055ff #ff00aa #ffaa00 #00ff00'],
    ['360 #0055ff #ff00aa'],
    ['045 #0055ff #ff00aa'],
    ['-45 #0055ff #ff00aa'],
    ['4.5 #0055ff #ff00aa'],
    ['45 #05f #f0a'],
    ['45 #0055FF #ff00aa'],
    ['45 red blue'],
    ['45  #0055ff #ff00aa'],
    ['45 #0055ff #ff00aa; background: url(https://exemple.org)'],
    ['linear-gradient(45deg, #0055ff, #ff00aa)'],
    ['constructor'],
  ])('refusé : %j', (value) => expect(readGradient(value)).toBeNull());

  it('aucun identifiant ne se confond avec une teinte de fond (même attribut)', () => {
    for (const { id } of CONTENT_GRADIENTS) expect(CALLOUT_TONES).not.toContain(id);
  });
});

describe('couleurs récentes', () => {
  beforeEach(() => localStorage.clear());

  it('la dernière en premier, sans doublon, quelques-unes, gardées sur l’appareil', () => {
    for (let i = 0; i < 9; i++) recordColor('color', `#00000${i}`);
    recordColor('color', '#000005');
    expect(recentColors('color')).toHaveLength(MAX_RECENT_COLORS);
    expect(recentColors('color').slice(0, 2)).toEqual(['#000005', '#000008']);
    recordColor('gradient', '45 #0055ff #ff00aa');
    expect(recentColors('gradient')).toEqual(['45 #0055ff #ff00aa']);
  });

  it('une valeur invalide ou un stockage illisible sont ignorés', () => {
    recordColor('color', 'red');
    expect(recentColors('color')).toEqual([]);
    localStorage.setItem('notylus.colors.recents', '["url(x)", "#123456", 3]');
    expect(recentColors('color')).toEqual(['#123456']);
    localStorage.setItem('notylus.colors.recents', '{');
    expect(recentColors('color')).toEqual([]);
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('indisponible');
    });
    expect(recentColors('color')).toEqual([]);
    get.mockRestore();
  });
});
