import { describe, expect, it } from 'vitest';
import {
  clampSidebarWidth,
  DEFAULT_THEME,
  keepSidebarLayout,
  PRESETS,
  pairedTheme,
  parseTheme,
  SIDEBAR_WIDTH,
  themeToCssVars,
} from './tokens';

describe('themeToCssVars', () => {
  it('convertit les couleurs en kebab-case', () => {
    const vars = themeToCssVars(DEFAULT_THEME);
    expect(vars['--color-surface-alt']).toBe(DEFAULT_THEME.colors.surfaceAlt);
    expect(vars['--color-accent-text']).toBe(DEFAULT_THEME.colors.accentText);
  });

  it('désactive les animations quand motion.enabled est faux', () => {
    const vars = themeToCssVars({ ...DEFAULT_THEME, motion: { enabled: false, duration: 1 } });
    expect(vars['--motion-duration']).toBe('0ms');
  });

  it("applique l'échelle de densité", () => {
    expect(themeToCssVars({ ...DEFAULT_THEME, density: 'spacious' })['--space']).toBe('10px');
  });
});

describe('parseTheme', () => {
  it('complète un thème partiel avec les valeurs par défaut', () => {
    const theme = parseTheme({ name: 'Perso', colors: { accent: '#ff0066' } });
    expect(theme.name).toBe('Perso');
    expect(theme.colors.accent).toBe('#ff0066');
    expect(theme.colors.bg).toBe(DEFAULT_THEME.colors.bg);
    expect(theme.layout).toEqual(DEFAULT_THEME.layout);
  });

  it('complète un ancien thème à partir de son préréglage', () => {
    const theme = parseTheme({ id: 'papier', colors: { accent: '#123456' } });
    expect(theme.colors.hover).toBe(PRESETS.find((p) => p.id === 'papier')!.colors.hover);
    expect(theme.colors.accent).toBe('#123456');
  });

  it('ignore les types invalides et les clés inconnues', () => {
    const theme = parseTheme({ typography: { baseSize: 'énorme' }, hack: true });
    expect(theme.typography.baseSize).toBe(DEFAULT_THEME.typography.baseSize);
    expect('hack' in theme).toBe(false);
  });

  it("préserve tous les préréglages à l'identique", () => {
    for (const preset of PRESETS) expect(parseTheme(preset)).toEqual(preset);
  });
});

describe('pairedTheme', () => {
  it('associe chaque préréglage à un préréglage de luminosité opposée', () => {
    for (const preset of PRESETS) expect(pairedTheme(preset).dark).toBe(!preset.dark);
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

describe("thèmes d'éditeurs de code", () => {
  it('chaque préréglage a une palette syntaxique complète, exportée en variables', () => {
    for (const preset of PRESETS) {
      expect(Object.values(preset.syntax).every((c) => /^#[0-9a-f]{6}$/i.test(c))).toBe(true);
      expect(themeToCssVars(preset)['--syn-keyword']).toBe(preset.syntax.keyword);
    }
    expect(PRESETS.map((p) => p.name)).toEqual(
      expect.arrayContaining(['Darcula', 'One Dark', 'Nord', 'IntelliJ clair']),
    );
  });

  it('bascule clair / sombre vers le thème associé', () => {
    const darcula = PRESETS.find((p) => p.id === 'darcula')!;
    expect(pairedTheme(darcula).id).toBe('intellij-light');
    expect(pairedTheme(pairedTheme(darcula)).id).toBe('darcula');
    for (const preset of PRESETS) expect(pairedTheme(preset).dark).toBe(!preset.dark);
  });

  it('un ancien thème enregistré reçoit la palette syntaxique de son préréglage', () => {
    const { syntax: _syntax, ...old } = PRESETS.find((p) => p.id === 'nord')!;
    expect(parseTheme(old).syntax.keyword).toBe('#97b1cc');
  });
});
