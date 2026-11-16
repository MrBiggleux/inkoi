import { describe, expect, it } from 'vitest';
import v01 from './fixtures/themes-v0.1.json';
import { isV1Theme, migrateTheme, parseTheme, PRESETS } from './tokens';

/** Exports réels de la v0.1 (voir fixtures/README.md). */
const presets = v01.presets as Record<string, unknown>[];
// Le JSON est typé par TypeScript : on le relit comme un export quelconque, avec ses champs.
type V1Theme = Record<string, unknown> & {
  colors: Record<string, string>;
  syntax: Record<string, string>;
  typography: Record<string, unknown>;
  shape: Record<string, unknown>;
  customCss: string;
};
const [papier, darcula] = v01.custom as V1Theme[];

describe('migration des thèmes exportés par la v0.1 (#67)', () => {
  it('reconnaît un export v0.1, pas un thème actuel', () => {
    expect(presets.every(isV1Theme)).toBe(true);
    expect(PRESETS.some(isV1Theme)).toBe(false);
  });

  it('chacun des 14 préréglages devient un préréglage actuel de sa palette', () => {
    const expected: Record<string, [string, string]> = {
      nuit: ['lanterne-sombre', 'auto'],
      jour: ['papeterie-clair', 'auto'],
      papier: ['papeterie-clair', 'auto'],
      graphite: ['ardoise', 'auto'],
      fjord: ['brume', 'auto'],
      encre: ['lanterne-sombre', 'auto'],
      darcula: ['ardoise', 'jetbrains'],
      'one-dark': ['ardoise', 'one'],
      nord: ['ardoise', 'nord'],
      'solarized-dark': ['ardoise', 'solarized'],
      'github-dark': ['ardoise', 'github'],
      'intellij-light': ['brume', 'jetbrains'],
      'github-light': ['brume', 'github'],
      'solarized-light': ['papeterie-clair', 'solarized'],
    };
    expect(presets.map((p) => p.id).sort()).toEqual(Object.keys(expected).sort());
    for (const preset of presets) {
      const theme = migrateTheme(preset);
      const [palette, codeColors] = expected[preset.id as string];
      expect([theme.id, theme.palette, theme.codeColors], String(preset.id)).toEqual([
        palette,
        palette,
        codeColors,
      ]);
      // Préréglage pur : aucune couleur posée en ligne, tout vient de la palette.
      expect(theme.colors, String(preset.id)).toBeUndefined();
      // Disposition gardée ; la taille de l'interface (nouvelle) vaut 100 %.
      expect(theme.layout).toEqual({ ...(preset.layout as object), uiScale: 1 });
      expect(theme.motion).toEqual(preset.motion);
    }
  });

  it('un thème personnel garde tous ses réglages et ses couleurs', () => {
    const theme = migrateTheme(papier);
    expect(theme).toMatchObject({
      id: 'custom',
      name: 'Papier (perso)',
      palette: 'papeterie-clair',
      dark: false,
      codeColors: 'auto',
      typography: papier.typography,
      shape: papier.shape,
      density: 'spacious',
      motion: { enabled: false, duration: 1 },
      layout: { sidebarSide: 'right', sidebarWidth: 320, contentWidth: 'wide' },
      customCss: papier.customCss,
    });
    // Les 15 couleurs, dont celles modifiées, et la coloration du code.
    expect(theme.colors).toEqual(papier.colors);
    expect(theme.syntax).toEqual(papier.syntax);
  });

  it('un thème personnel dérivé d’un éditeur prend sa palette et sa coloration du code', () => {
    const theme = migrateTheme(darcula);
    expect(theme).toMatchObject({
      id: 'custom',
      name: 'Darcula (perso)',
      palette: 'ardoise',
      dark: true,
      codeColors: 'jetbrains',
    });
    expect(theme.colors).toBeUndefined();
    expect(theme.syntax).toEqual(darcula.syntax);
    expect(theme.typography.uiFont).toBe('system');
  });

  it('pure : même export, même thème ; et parseTheme passe par elle', () => {
    expect(migrateTheme(papier)).toEqual(migrateTheme(papier));
    expect(parseTheme(papier)).toEqual(migrateTheme(papier));
    // Réimporter un thème migré ne change plus rien.
    const once = migrateTheme(papier);
    expect(parseTheme(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});
