import { describe, expect, it } from 'vitest';
import { PAGE_BACKDROPS } from '@/features/theme/contentColors';
import { FONT_STACKS } from '@/features/theme/tokens';
import { PALETTES } from '@/features/theme/palettes';
import {
  isBackdropImage,
  LOOK_KEYS,
  LOOK_PRESETS,
  lookAttributes,
  moodAttributes,
  readLook,
  replaceLook,
  sameLook,
  shellAttributes,
  shellTintOf,
  withLook,
  type PageLook,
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

describe('teinte de la coque (ADR 0019)', () => {
  it('aucune teinte sans fond ni arrière-plan : la coque garde la palette de l’application', () => {
    expect(shellTintOf({}, true)).toBeNull();
    expect(
      shellTintOf({ font: 'serif', accent: 'teal', text: 'ink', paper: 'grid' }, true),
    ).toBeNull();
    expect(shellAttributes({ accent: 'teal' }, true)).toEqual({ style: {}, data: {} });
  });

  it('suit le fond de la page, et l’arrière-plan d’une feuille avant lui', () => {
    expect(shellTintOf({ background: 'sky' }, false)?.id).toBe('background-sky');
    expect(shellTintOf({ sheet: true, backdrop: 'lagoon', background: 'sky' }, true)?.id).toBe(
      'backdrop-lagoon',
    );
    // Feuille sans arrière-plan choisi : la couleur de la feuille.
    expect(shellTintOf({ sheet: true, background: 'rose' }, true)?.id).toBe('background-rose');
    // Page qui ne s'affiche pas en feuille (carnet, base…) : son arrière-plan ne compte pas.
    expect(shellTintOf({ sheet: true, backdrop: 'lagoon' }, false)).toBeNull();
    expect(shellTintOf({ sheet: true, backdrop: 'lagoon', background: 'sky' }, false)?.id).toBe(
      'background-sky',
    );
  });

  it('aucune teinte derrière une image d’arrière-plan', () => {
    const look = {
      sheet: true,
      backdrop: 'moss',
      background: 'sage',
      backdropImage: 'https://exemple.org/fond.jpg',
    } as const;
    expect(shellTintOf(look, true)).toBeNull();
    // L'image n'est pas affichée hors de la feuille : le fond de la page compte de nouveau.
    expect(shellTintOf(look, false)?.id).toBe('background-sage');
  });

  it('pose les deux variantes en variables locales, jamais les jetons eux-mêmes', () => {
    const { style, data } = shellAttributes({ sheet: true, backdrop: 'lagoon' }, true);
    const lagoon = PAGE_BACKDROPS.find((b) => b.id === 'lagoon')!.shell;
    expect(data).toEqual({ 'data-shell-tint': 'backdrop-lagoon' });
    expect(style).toMatchObject({
      '--shell-bg-light': lagoon.light.bg,
      '--shell-elev-dark': lagoon.dark.elev,
      '--shell-elev-2-light': lagoon.light.elev2,
      '--shell-accent-dark': lagoon.dark.accent,
    });
    expect(Object.keys(style)).toHaveLength(14);
    for (const name of Object.keys(style))
      expect(name).toMatch(/^--shell-[a-z0-9-]+-(light|dark)$/);
  });

  it('chaque préréglage de la galerie teinte la coque', () => {
    for (const preset of LOOK_PRESETS)
      expect(shellTintOf(preset.look, true), preset.id).not.toBeNull();
  });
});

describe('ambiance fixe : styles toujours sombres (ADR 0019 §4)', () => {
  const theme = (palette: (typeof PALETTES)[number]['id']) =>
    ({ palette, codeColors: 'github', shadow: 'soft' }) as const;

  it('se lit et s’enregistre comme un réglage ; une valeur inconnue est ignorée', () => {
    expect(readLook({ page: { mood: 'dark' } })).toEqual({ mood: 'dark' });
    expect(readLook({ page: { mood: 'light' } })).toEqual({});
    expect(readLook({ page: { mood: true } })).toEqual({});
    expect(withLook({ page: { mood: 'dark', font: 'serif' } }, { mood: null })).toEqual({
      page: { font: 'serif' },
    });
    // « Tout rendre au thème » et un style sans ambiance la retirent.
    expect(replaceLook({})).toMatchObject({ mood: null });
    expect(replaceLook(LOOK_PRESETS.find((p) => p.id === 'paper')!.look).mood).toBeNull();
  });

  it('une apparence d’avant ce réglage reste valide et suit le thème', () => {
    const before = { page: { sheet: true, backdrop: 'twilight', background: 'lavender' } };
    expect(readLook(before)).toEqual(before.page);
    expect(moodAttributes(readLook(before), theme('papeterie-clair'), false)).toEqual({});
  });

  it('sous un thème clair : famille sombre et palette associée, avec les réglages de famille', () => {
    expect(moodAttributes({ mood: 'dark' }, theme('papeterie-clair'), false)).toEqual({
      'data-kind': 'dark',
      'data-palette': 'papeterie-sombre',
      'data-code-colors': 'github',
      'data-shadow': 'soft',
    });
    expect(moodAttributes({ mood: 'dark' }, theme('brume'), false)['data-palette']).toBe('ardoise');
    expect(moodAttributes({ mood: 'dark' }, theme('lanterne-clair'), false)['data-palette']).toBe(
      'lanterne-sombre',
    );
  });

  it('rien sous un thème déjà sombre, ni sans ambiance', () => {
    for (const palette of PALETTES.filter((p) => p.kind === 'dark'))
      expect(moodAttributes({ mood: 'dark' }, theme(palette.id), false), palette.id).toEqual({});
    for (const palette of PALETTES)
      expect(moodAttributes({ font: 'serif' }, theme(palette.id), false), palette.id).toEqual({});
  });

  it('rien en contraste élevé : demandé par le système, ou palette de contraste choisie', () => {
    for (const palette of PALETTES) {
      expect(moodAttributes({ mood: 'dark' }, theme(palette.id), true), palette.id).toEqual({});
      if (palette.highContrast)
        expect(moodAttributes({ mood: 'dark' }, theme(palette.id), false), palette.id).toEqual({});
    }
  });

  it('la palette posée est toujours une palette sombre ordinaire, aux contrastes testés', () => {
    for (const palette of PALETTES.filter((p) => p.kind === 'light' && !p.highContrast)) {
      const pair = PALETTES.find(
        (p) => p.id === moodAttributes({ mood: 'dark' }, theme(palette.id), false)['data-palette'],
      );
      expect(pair, palette.id).toMatchObject({ kind: 'dark' });
      expect(pair?.highContrast, palette.id).toBeFalsy();
    }
  });

  it('n’ajoute rien aux variables de l’apparence ni de la coque : les deux variantes restent posées', () => {
    const look: PageLook = { sheet: true, backdrop: 'midnight', background: 'periwinkle' };
    expect(lookAttributes({ ...look, mood: 'dark' })).toEqual(lookAttributes(look));
    expect(shellAttributes({ ...look, mood: 'dark' }, true)).toEqual(shellAttributes(look, true));
  });
});

describe('style appliqué (galerie)', () => {
  it('reconnaît le style de la page, réglage par réglage', () => {
    const midnight = LOOK_PRESETS.find((p) => p.id === 'midnight')!.look;
    expect(sameLook(readLook({ page: midnight }), midnight)).toBe(true);
    // Un réglage retouché, ajouté ou retiré : ce n'est plus ce style.
    expect(sameLook({ ...midnight, font: 'serif' }, midnight)).toBe(false);
    expect(sameLook({ ...midnight, paper: 'grid' }, midnight)).toBe(false);
    const { mood: _mood, ...unpinned } = midnight;
    expect(sameLook(unpinned, midnight)).toBe(false);
    expect(sameLook({}, {})).toBe(true);
  });

  it('deux styles de la galerie ne donnent jamais la même apparence', () => {
    for (const a of LOOK_PRESETS)
      for (const b of LOOK_PRESETS)
        if (a.id !== b.id) expect(sameLook(a.look, b.look), `${a.id} / ${b.id}`).toBe(false);
  });
});
