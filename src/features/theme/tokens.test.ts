import { describe, expect, it } from 'vitest';
import { PALETTES } from './palettes';
import {
  clampSidebarWidth,
  clampUiScale,
  DEFAULT_THEME,
  keepSidebarLayout,
  PRESETS,
  pairedTheme,
  parseTheme,
  SIDEBAR_WIDTH,
  startingTheme,
  stepUiScale,
  themeColorVars,
  themeToCssVars,
} from './tokens';

describe('variables CSS', () => {
  it('un préréglage ne pose aucune couleur en ligne : elles viennent de sa palette', () => {
    expect(themeColorVars(DEFAULT_THEME)).toEqual({});
    expect(Object.keys(themeToCssVars(DEFAULT_THEME))).not.toContain('--bg');
  });

  it('couleurs personnalisées aux noms de la suite, coloration du code comprise', () => {
    const vars = themeColorVars({
      ...DEFAULT_THEME,
      colors: { surfaceAlt: '#eeeeee' },
      syntax: { keyword: '#112233' },
    });
    expect(vars).toEqual({ '--bg-elev-2': '#eeeeee', '--syn-keyword': '#112233' });
  });

  it('désactive les animations quand motion.enabled est faux', () => {
    const vars = themeToCssVars({ ...DEFAULT_THEME, motion: { enabled: false, duration: 1 } });
    expect(vars['--motion-duration']).toBe('0ms');
  });

  it("applique l'échelle de densité", () => {
    expect(themeToCssVars({ ...DEFAULT_THEME, density: 'spacious' })['--space']).toBe('10px');
  });
});

describe('préréglages', () => {
  it('Koï par défaut, une palette par préréglage, aucun thème d’éditeur de code', () => {
    expect(DEFAULT_THEME.palette).toBe('koi-clair');
    expect(PRESETS.map((p) => p.palette).sort()).toEqual(PALETTES.map((p) => p.id).sort());
    expect(PRESETS.map((p) => p.name).join(' ')).not.toMatch(
      /Darcula|One Dark|Nord|Solarized|GitHub|IntelliJ/,
    );
  });

  it('associe chaque préréglage à un préréglage de luminosité opposée', () => {
    for (const preset of PRESETS) {
      expect(pairedTheme(preset).dark).toBe(!preset.dark);
      expect(pairedTheme(pairedTheme(preset)).id).toBe(preset.id);
    }
  });

  it('profil neuf : Koï ; profil qui a déjà servi sans thème enregistré : Papeterie', () => {
    expect(startingTheme(false)).toBe(DEFAULT_THEME);
    expect(startingTheme(true).id).toBe('papeterie-clair');
    // Papeterie reste le préréglage d'avant l'ADR 0019, à la valeur près.
    expect(startingTheme(true)).toMatchObject({
      palette: 'papeterie-clair',
      dark: false,
      typography: { contentFont: 'literata', headingWeight: 600 },
      shape: { radius: 12, borderWidth: 1, shadow: 'soft' },
    });
  });

  it('un thème personnel garde ses réglages en changeant de luminosité, pas ses couleurs', () => {
    const perso = {
      ...DEFAULT_THEME,
      id: 'custom',
      colors: { accent: '#ff0066' },
      typography: { ...DEFAULT_THEME.typography, baseSize: 20 },
    };
    const sombre = pairedTheme(perso);
    expect(sombre.palette).toBe('koi-sombre');
    expect(sombre.dark).toBe(true);
    expect(sombre.typography.baseSize).toBe(20);
    expect(sombre.colors).toBeUndefined();
  });

  it('thème associé d’un préréglage : la disposition et la coloration du code sont gardées', () => {
    // Réglées dans l'éditeur sans que le préréglage devienne personnel (son identifiant reste).
    const layout = {
      sidebarSide: 'right',
      sidebarWidth: 320,
      contentWidth: 'wide',
      uiScale: 1.25,
    } as const;
    const pivoine = PRESETS.find((p) => p.id === 'pivoine')!;
    const figue = PRESETS.find((p) => p.id === 'figue')!;
    const retouched = { ...pivoine, codeColors: 'github' as const, layout };
    expect(pairedTheme(retouched)).toEqual({ ...figue, codeColors: 'github', layout });
    // Aller et retour : exactement le thème de départ.
    expect(pairedTheme(pairedTheme(retouched))).toEqual(retouched);
    // Un préréglage intact donne le préréglage associé, à la valeur près.
    expect(pairedTheme(pivoine)).toEqual(figue);
  });
});

describe('parseTheme', () => {
  it("préserve tous les préréglages à l'identique", () => {
    for (const preset of PRESETS) expect(parseTheme(preset)).toEqual(preset);
  });

  it('complète un thème partiel et ignore types invalides et clés inconnues', () => {
    const theme = parseTheme({
      palette: 'brume',
      typography: { baseSize: 'énorme' },
      colors: { accent: '#ff0066', hack: '#000000', bg: 12 },
      hack: true,
    });
    expect(theme.palette).toBe('brume');
    expect(theme.typography.baseSize).toBe(
      PRESETS.find((p) => p.palette === 'brume')!.typography.baseSize,
    );
    expect(theme.colors).toEqual({ accent: '#ff0066' });
    expect('hack' in theme).toBe(false);
  });

  it('thème enregistré avant les halos : il s’ouvre tel quel, halos affichés', () => {
    const { halos: _halos, ...shape } = PRESETS.find((p) => p.palette === 'brume')!.shape;
    const saved = {
      id: 'custom',
      name: 'Le mien',
      palette: 'brume',
      shape: { ...shape, radius: 4 },
    };
    const theme = parseTheme(saved);
    expect(theme).toMatchObject({ id: 'custom', name: 'Le mien', palette: 'brume' });
    expect(theme.shape).toEqual({ ...shape, radius: 4, halos: true });
    // Le réglage coupé se relit coupé.
    expect(parseTheme({ ...saved, shape: { ...shape, halos: false } }).shape.halos).toBe(false);
  });

  it('thème noté par sa palette seule (premier lancement) : le préréglage entier', () => {
    for (const palette of ['koi-clair', 'papeterie-clair'] as const)
      expect(parseTheme({ id: palette, palette })).toEqual(
        PRESETS.find((p) => p.palette === palette),
      );
  });

  it('palette inconnue ou entrée illisible : thème par défaut', () => {
    expect(parseTheme(null)).toEqual(DEFAULT_THEME);
    expect(parseTheme({ palette: 'darcula', id: 'x' }).palette).toBe('papeterie-clair');
  });
});

describe('migration des thèmes de la v0.1 (ADR 0010)', () => {
  it('les six thèmes d’Inkoi deviennent les préréglages de leur palette', () => {
    const cibles = {
      jour: 'papeterie-clair',
      papier: 'papeterie-clair',
      nuit: 'lanterne-sombre',
      encre: 'lanterne-sombre',
      graphite: 'ardoise',
      fjord: 'brume',
    };
    for (const [id, palette] of Object.entries(cibles)) {
      const theme = parseTheme({ id, name: id, dark: false, colors: { bg: '#000000' } });
      expect(theme.palette, id).toBe(palette);
      expect(theme.colors, id).toBeUndefined();
      expect(theme.codeColors, id).toBe('auto');
    }
  });

  it('un thème d’éditeur choisi garde sa coloration du code, et la disposition est gardée', () => {
    const theme = parseTheme({
      id: 'darcula',
      name: 'Darcula',
      dark: true,
      layout: { sidebarSide: 'right', sidebarWidth: 320, contentWidth: 'wide' },
      motion: { enabled: false, duration: 1 },
    });
    expect(theme.palette).toBe('ardoise');
    expect(theme.codeColors).toBe('jetbrains');
    expect(theme.layout).toEqual({
      sidebarSide: 'right',
      sidebarWidth: 320,
      contentWidth: 'wide',
      uiScale: 1,
    });
    expect(theme.motion.enabled).toBe(false);
    expect(parseTheme({ id: 'github-light' }).codeColors).toBe('github');
    expect(parseTheme({ id: 'github-light' }).palette).toBe('brume');
  });

  it('un thème personnel dérivé d’un éditeur passe à la palette la plus proche, code gardé', () => {
    const syntax = { keyword: '#d38a4c', string: '#85a373' };
    const theme = parseTheme({
      id: 'custom',
      name: 'Darcula (perso)',
      dark: true,
      colors: { bg: '#2b2b2b', accent: '#ff0000' },
      syntax,
      typography: { baseSize: 19 },
    });
    expect(theme.palette).toBe('ardoise');
    expect(theme.colors).toBeUndefined();
    expect(theme.syntax).toEqual(syntax);
    expect(theme.typography.baseSize).toBe(19);
    expect(theme.id).toBe('custom');
  });

  it('un autre thème personnel garde toutes ses couleurs', () => {
    const colors = { bg: '#101010', text: '#fafafa', accent: '#ff0066' };
    const theme = parseTheme({ id: 'custom', name: 'Le mien', dark: true, colors });
    expect(theme.palette).toBe('lanterne-sombre');
    expect(theme.dark).toBe(true);
    expect(theme.colors).toEqual(colors);
    expect(theme.name).toBe('Le mien');
  });
});

describe('taille du texte de l’interface (#68)', () => {
  it('bornée de 90 % à 150 %, pas à pas', () => {
    expect(clampUiScale(2)).toBe(1.5);
    expect(clampUiScale(0.5)).toBe(0.9);
    expect(clampUiScale(Number.NaN)).toBe(1);
    expect(stepUiScale(1, 1)).toBe(1.1);
    expect(stepUiScale(1.5, 1)).toBe(1.5);
    expect(stepUiScale(0.9, -1)).toBe(0.9);
    expect(stepUiScale(1.2, -1)).toBe(1.1);
  });

  it('variable CSS, gardée en changeant de thème, 100 % pour un ancien thème', () => {
    const theme = { ...DEFAULT_THEME, layout: { ...DEFAULT_THEME.layout, uiScale: 1.25 } };
    expect(themeToCssVars(theme)['--ui-scale']).toBe('1.25');
    expect(keepSidebarLayout(PRESETS[2], theme).layout.uiScale).toBe(1.25);
    expect(parseTheme({ palette: 'brume', layout: { sidebarSide: 'right' } }).layout.uiScale).toBe(
      1,
    );
  });
});

describe('barre latérale', () => {
  it('borne la largeur', () => {
    expect(clampSidebarWidth(90)).toBe(SIDEBAR_WIDTH.min);
    expect(clampSidebarWidth(9000)).toBe(SIDEBAR_WIDTH.max);
    expect(clampSidebarWidth(301.6)).toBe(302);
  });

  it('garde largeur et côté en changeant de thème', () => {
    const current = {
      ...DEFAULT_THEME,
      layout: { ...DEFAULT_THEME.layout, sidebarWidth: 380, sidebarSide: 'right' as const },
    };
    const next = keepSidebarLayout(pairedTheme(current), current);
    expect(next.dark).toBe(!current.dark);
    expect(next.layout.sidebarWidth).toBe(380);
    expect(next.layout.sidebarSide).toBe('right');
  });
});
