import { describe, expect, it } from 'vitest';
import { FONT_STACKS } from '@/features/theme/tokens';
import {
  isBackdropImage,
  LOOK_KEYS,
  LOOK_PRESETS,
  lookAttributes,
  readLook,
  replaceLook,
  withLook,
} from './model';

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

describe('page en feuille (#315)', () => {
  it('lit la feuille, l’arrière-plan, le texte et le séparateur', () => {
    const image = 'data:image/jpeg;base64,AAAA';
    expect(
      readLook({
        page: {
          sheet: true,
          backdrop: 'lagoon',
          backdropImage: image,
          text: 'ink',
          divider: 'hand',
        },
      }),
    ).toEqual({
      sheet: true,
      backdrop: 'lagoon',
      backdropImage: image,
      text: 'ink',
      divider: 'hand',
    });
    // Valeurs inconnues ou dangereuses ignorées.
    expect(
      readLook({
        page: {
          sheet: 'yes',
          backdrop: 'red',
          backdropImage: 'javascript:alert(1)',
          divider: 'zigzag',
        },
      }),
    ).toEqual({});
    expect(isBackdropImage('https://exemple.org/a.jpg")')).toBe(false);
    expect(isBackdropImage('https://exemple.org/fond.jpg')).toBe(true);
  });

  it('arrière-plan seulement en feuille ; l’image l’emporte sur la teinte', () => {
    expect(lookAttributes({ backdrop: 'moss' }).data).toEqual({});
    const sheet = lookAttributes({
      sheet: true,
      backdrop: 'moss',
      text: 'forest',
      divider: 'pattern',
    });
    expect(sheet.data).toEqual({
      'data-look-sheet': 'on',
      'data-look-backdrop': 'moss',
      'data-look-text': 'forest',
      'data-look-divider': 'pattern',
    });
    expect(Object.keys(sheet.style)).toEqual(
      expect.arrayContaining([
        '--look-backdrop-light',
        '--look-backdrop-dark',
        '--look-text-light',
      ]),
    );
    const image = lookAttributes({
      sheet: true,
      backdrop: 'moss',
      backdropImage: 'https://exemple.org/fond.jpg',
    });
    expect(image.data['data-look-backdrop']).toBe('image');
    expect(image.style).toMatchObject({
      '--look-backdrop-image': 'url("https://exemple.org/fond.jpg")',
    });
  });

  it('un préréglage remplace toute l’apparence et se relit tel quel', () => {
    for (const preset of LOOK_PRESETS) expect(readLook({ page: preset.look })).toEqual(preset.look);
    const patch = replaceLook(LOOK_PRESETS[0].look);
    expect(patch).toMatchObject({ sheet: true, paper: null, backdropImage: null });
    expect(Object.keys(patch).sort()).toEqual([...LOOK_KEYS].sort());
  });
});
