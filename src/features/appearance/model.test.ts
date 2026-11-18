import { describe, expect, it } from 'vitest';
import { FONT_STACKS } from '@/features/theme/tokens';
import { lookAttributes, readLook, withLook } from './model';

describe('apparence par objet (#89)', () => {
  it('lit les réglages connus et ignore le reste', () => {
    expect(readLook(null)).toEqual({});
    expect(readLook({ cover: {} })).toEqual({});
    expect(
      readLook({
        page: { font: 'serif', paper: 'lined', accent: 'teal', width: 'wide', background: 'sky' },
      }),
    ).toEqual({ font: 'serif', paper: 'lined', accent: 'teal', width: 'wide', background: 'sky' });
    expect(readLook({ page: { font: 'Comic', accent: '#ff0000', width: 12 } })).toEqual({});
  });

  it('change un réglage sans toucher aux autres parties de l’apparence', () => {
    const cover = { style: 'color' };
    const one = withLook({ cover }, { font: 'serif' });
    expect(one).toEqual({ cover, page: { font: 'serif' } });
    const two = withLook(one, { accent: 'plum', font: null });
    expect(two).toEqual({ cover, page: { accent: 'plum' } });
    expect(withLook(two, { accent: null })).toEqual({ cover });
    expect(withLook(null, { width: null })).toBeNull();
  });

  it('pose des variables locales, couleurs en deux variantes', () => {
    expect(lookAttributes({})).toEqual({ style: {}, data: {} });
    const { style, data } = lookAttributes({
      font: 'serif',
      width: 'narrow',
      paper: 'grid',
      accent: 'teal',
      background: 'rose',
    });
    expect(style).toMatchObject({
      '--font-content': FONT_STACKS.serif,
      '--content-width': '600px',
    });
    expect(Object.keys(style)).toEqual(
      expect.arrayContaining([
        '--look-accent-light',
        '--look-accent-dark',
        '--look-bg-light',
        '--look-bg-dark',
      ]),
    );
    expect(data).toEqual({
      'data-look-paper': 'grid',
      'data-look-accent': 'teal',
      'data-look-bg': 'rose',
    });
    expect(lookAttributes({ paper: 'plain' }).data).toEqual({});
  });
});
