/**
 * Système de thèmes : bien plus que fond + accent.
 * Un thème décrit couleurs, typographie, formes, densité, animations et
 * disposition. Il est sérialisable en JSON (export / import / partage).
 */

export const FONT_STACKS = {
  inter: '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif',
  humanist:
    'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
  geometric: 'Avenir, Montserrat, Corbel, "URW Gothic", source-sans-pro, sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Charter, Georgia, serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif',
  mono: 'ui-monospace, "Cascadia Code", "Source Code Pro", Menlo, Consolas, "DejaVu Sans Mono", monospace',
} as const;

export type FontStack = keyof typeof FONT_STACKS;
export type Density = 'compact' | 'comfortable' | 'spacious';
export type ContentWidth = 'narrow' | 'medium' | 'wide' | 'full';
export type Shadow = 'none' | 'soft' | 'strong';

export interface ThemeColors {
  /** Fond de l'application. */
  bg: string;
  /** Surfaces surélevées : barres, panneaux, cartes. */
  surface: string;
  /** Surfaces de second niveau : champs, segments, en-têtes de tableau. */
  surfaceAlt: string;
  /** Survol des éléments interactifs. */
  hover: string;
  text: string;
  textMuted: string;
  textFaint: string;
  border: string;
  borderStrong: string;
  accent: string;
  accentText: string;
  selection: string;
  danger: string;
  success: string;
  warning: string;
}

/** Coloration syntaxique des blocs de code. */
export interface SyntaxColors {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  type: string;
  function: string;
  property: string;
  constant: string;
  link: string;
}

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: ThemeColors;
  syntax: SyntaxColors;
  typography: {
    uiFont: FontStack;
    contentFont: FontStack;
    monoFont: FontStack;
    /** Taille de base du contenu, en px. */
    baseSize: number;
    lineHeight: number;
    headingWeight: number;
    /** Rapport entre deux niveaux de titre (échelle modulaire). */
    headingScale: number;
  };
  shape: {
    radius: number;
    borderWidth: number;
    shadow: Shadow;
  };
  density: Density;
  motion: {
    enabled: boolean;
    /** Multiplicateur de vitesse : 0.5 = deux fois plus rapide. */
    duration: number;
  };
  layout: {
    sidebarSide: 'left' | 'right';
    sidebarWidth: number;
    contentWidth: ContentWidth;
  };
  /** CSS libre, appliqué en dernier, pour les utilisateurs avancés. */
  customCss: string;
}

/** Bornes de la barre latérale, communes au réglage et à la poignée de redimensionnement. */
export const SIDEBAR_WIDTH = { min: 200, max: 480, default: 264 } as const;

export const clampSidebarWidth = (width: number) =>
  Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)));

/** Palettes syntaxiques de base, sombre et claire. */
const SYNTAX_DARK: SyntaxColors = {
  keyword: '#a594ff',
  string: '#3fbf8f',
  number: '#5aa2f0',
  comment: '#7a8197',
  type: '#e0b45c',
  function: '#82aaff',
  property: '#d08ce8',
  constant: '#f78c6c',
  link: '#7fb6d9',
};
const SYNTAX_LIGHT: SyntaxColors = {
  keyword: '#5b3fd6',
  string: '#137a52',
  number: '#1f63c4',
  comment: '#6c7286',
  type: '#9a5b00',
  function: '#2f55c9',
  property: '#9334b8',
  constant: '#c2410c',
  link: '#2b6f99',
};

const base: Omit<Theme, 'id' | 'name' | 'dark' | 'colors' | 'syntax'> = {
  typography: {
    uiFont: 'inter',
    contentFont: 'inter',
    monoFont: 'mono',
    baseSize: 16,
    lineHeight: 1.7,
    headingWeight: 700,
    headingScale: 1.25,
  },
  shape: { radius: 8, borderWidth: 1, shadow: 'soft' },
  density: 'comfortable',
  motion: { enabled: true, duration: 1 },
  layout: { sidebarSide: 'left', sidebarWidth: SIDEBAR_WIDTH.default, contentWidth: 'medium' },
  customCss: '',
};

const COLOR_KEYS: (keyof ThemeColors)[] = [
  'bg',
  'surface',
  'surfaceAlt',
  'hover',
  'text',
  'textMuted',
  'textFaint',
  'border',
  'borderStrong',
  'accent',
  'accentText',
  'danger',
  'success',
  'warning',
];
const SYNTAX_KEYS: (keyof SyntaxColors)[] = [
  'keyword',
  'string',
  'number',
  'comment',
  'type',
  'function',
  'property',
  'constant',
  'link',
];

/** Thème d'éditeur de code : couleurs dans l'ordre de COLOR_KEYS (sans la sélection, déduite de l'accent). */
function ide(
  id: string,
  name: string,
  dark: boolean,
  palette: { colors: string[]; syntax: string[] },
): Theme {
  const colors = Object.fromEntries(
    COLOR_KEYS.map((key, i) => [key, palette.colors[i]]),
  ) as unknown as ThemeColors;
  colors.selection = `color-mix(in srgb, ${colors.accent} ${dark ? 30 : 20}%, transparent)`;
  return {
    ...base,
    id,
    name,
    dark,
    shape: { ...base.shape, radius: 6 },
    colors,
    syntax: Object.fromEntries(
      SYNTAX_KEYS.map((key, i) => [key, palette.syntax[i]]),
    ) as unknown as SyntaxColors,
  };
}

/** Thèmes repris des éditeurs de code, regroupés à part dans les réglages. */
export const IDE_THEMES = new Set([
  'darcula',
  'one-dark',
  'nord',
  'solarized-dark',
  'github-dark',
  'intellij-light',
  'github-light',
  'solarized-light',
]);

export const PRESETS: Theme[] = [
  {
    ...base,
    id: 'nuit',
    name: 'Nuit',
    dark: true,
    syntax: SYNTAX_DARK,
    colors: {
      bg: '#0f1117',
      surface: '#161923',
      surfaceAlt: '#1d2130',
      hover: '#232839',
      text: '#e3e6ee',
      textMuted: '#9097ab',
      textFaint: '#646b80',
      border: '#262b3b',
      borderStrong: '#343a4f',
      accent: '#7c5cff',
      accentText: '#ffffff',
      selection: 'rgba(124, 92, 255, 0.28)',
      danger: '#ef4444',
      success: '#22c55e',
      warning: '#f59e0b',
    },
  },
  {
    ...base,
    id: 'jour',
    name: 'Jour',
    dark: false,
    syntax: SYNTAX_LIGHT,
    colors: {
      bg: '#f7f8fb',
      surface: '#ffffff',
      surfaceAlt: '#f0f2f7',
      hover: '#e9ecf4',
      text: '#1c2030',
      textMuted: '#5d6478',
      textFaint: '#8a91a5',
      border: '#e1e5ee',
      borderStrong: '#cdd3e0',
      accent: '#6d4aff',
      accentText: '#ffffff',
      selection: 'rgba(109, 74, 255, 0.18)',
      danger: '#dc2626',
      success: '#16a34a',
      warning: '#d97706',
    },
  },
  {
    ...base,
    id: 'papier',
    name: 'Papier',
    dark: false,
    typography: {
      ...base.typography,
      contentFont: 'serif',
      baseSize: 17,
      lineHeight: 1.65,
      headingWeight: 650,
    },
    shape: { radius: 10, borderWidth: 1, shadow: 'soft' },
    syntax: SYNTAX_LIGHT,
    colors: {
      bg: '#f7f5f0',
      surface: '#fffdf9',
      surfaceAlt: '#efece4',
      hover: '#e9e5db',
      text: '#1f1d1a',
      textMuted: '#6b665c',
      textFaint: '#9a9488',
      border: '#e3dfd5',
      borderStrong: '#d2ccbf',
      accent: '#b4532a',
      accentText: '#ffffff',
      selection: 'rgba(180, 83, 42, 0.16)',
      danger: '#c2410c',
      success: '#4d7c0f',
      warning: '#b45309',
    },
  },
  {
    ...base,
    id: 'graphite',
    name: 'Graphite',
    dark: true,
    typography: { ...base.typography, contentFont: 'serif', baseSize: 17, lineHeight: 1.65 },
    syntax: SYNTAX_DARK,
    colors: {
      bg: '#18181b',
      surface: '#1f1f23',
      surfaceAlt: '#27272c',
      hover: '#2e2e34',
      text: '#ececef',
      textMuted: '#a1a1aa',
      textFaint: '#71717a',
      border: '#2f2f35',
      borderStrong: '#3f3f46',
      accent: '#e4a853',
      accentText: '#18181b',
      selection: 'rgba(228, 168, 83, 0.25)',
      danger: '#f87171',
      success: '#4ade80',
      warning: '#fbbf24',
    },
  },
  {
    ...base,
    id: 'fjord',
    name: 'Fjord',
    dark: false,
    typography: { ...base.typography, contentFont: 'humanist' },
    shape: { radius: 14, borderWidth: 1, shadow: 'soft' },
    layout: { ...base.layout, contentWidth: 'wide' },
    syntax: SYNTAX_LIGHT,
    colors: {
      bg: '#eef3f6',
      surface: '#ffffff',
      surfaceAlt: '#e2eaef',
      hover: '#d9e3ea',
      text: '#15232d',
      textMuted: '#587080',
      textFaint: '#8aa0ae',
      border: '#d3dee5',
      borderStrong: '#bccbd5',
      accent: '#2f80a8',
      accentText: '#ffffff',
      selection: 'rgba(47, 128, 168, 0.2)',
      danger: '#c8423a',
      success: '#2f9e6a',
      warning: '#c98a1b',
    },
  },
  {
    ...base,
    id: 'encre',
    name: 'Encre de nuit',
    dark: true,
    typography: {
      ...base.typography,
      uiFont: 'geometric',
      contentFont: 'geometric',
      headingScale: 1.333,
    },
    shape: { radius: 4, borderWidth: 1, shadow: 'strong' },
    density: 'compact',
    syntax: SYNTAX_DARK,
    colors: {
      bg: '#0d1321',
      surface: '#131b2e',
      surfaceAlt: '#1b2540',
      hover: '#22304f',
      text: '#f0f4ff',
      textMuted: '#8d99b8',
      textFaint: '#5f6b8a',
      border: '#24304f',
      borderStrong: '#33426a',
      accent: '#2fb5a8',
      accentText: '#04110f',
      selection: 'rgba(47, 181, 168, 0.25)',
      danger: '#ff7a6b',
      success: '#4ade80',
      warning: '#fbbf24',
    },
  },
  // --- Thèmes d'éditeurs de code (palettes reprises de Loggy) ---
  ide('darcula', 'Darcula', true, {
    colors: [
      '#2b2b2b',
      '#313335',
      '#3c3f41',
      '#4b4f52',
      '#bbbbbb',
      '#9a9a9a',
      '#7c7c7c',
      '#4a4d50',
      '#5e6164',
      '#4a88c7',
      '#ffffff',
      '#ff6b68',
      '#85a373',
      '#e0a84e',
    ],
    syntax: [
      '#d38a4c',
      '#85a373',
      '#749fc0',
      '#9a9a9a',
      '#e8bf6a',
      '#ffc66d',
      '#ac90ba',
      '#d38a4c',
      '#8fa9c4',
    ],
  }),
  ide('one-dark', 'One Dark', true, {
    colors: [
      '#282c34',
      '#21252b',
      '#2c313a',
      '#333842',
      '#d7dae0',
      '#9da5b4',
      '#6f7581',
      '#181a1f',
      '#3e4451',
      '#61afef',
      '#282c34',
      '#e17079',
      '#98c379',
      '#d19a66',
    ],
    syntax: [
      '#c678dd',
      '#98c379',
      '#d19a66',
      '#8e939c',
      '#e5c07b',
      '#61afef',
      '#e17079',
      '#d19a66',
      '#56b6c2',
    ],
  }),
  ide('nord', 'Nord', true, {
    colors: [
      '#2e3440',
      '#3b4252',
      '#343a47',
      '#434c5e',
      '#eceff4',
      '#b4bccb',
      '#808da5',
      '#434c5e',
      '#4c566a',
      '#88c0d0',
      '#2e3440',
      '#d89fa5',
      '#a3be8c',
      '#daa08e',
    ],
    syntax: [
      '#97b1cc',
      '#a3be8c',
      '#c3a5be',
      '#a5aec0',
      '#ebcb8b',
      '#88c0d0',
      '#8fbcbb',
      '#daa08e',
      '#98b0cd',
    ],
  }),
  ide('solarized-dark', 'Solarized sombre', true, {
    colors: [
      '#002b36',
      '#073642',
      '#04313c',
      '#0d4351',
      '#c0cbcb',
      '#93a1a1',
      '#6c8288',
      '#0e4452',
      '#1a5463',
      '#268bd2',
      '#ffffff',
      '#e87674',
      '#8da200',
      '#eb7848',
    ],
    syntax: [
      '#8da200',
      '#2ca9a0',
      '#e175a9',
      '#899ca1',
      '#c09100',
      '#429fe1',
      '#9093da',
      '#e57c4d',
      '#93a1a1',
    ],
  }),
  ide('github-dark', 'GitHub sombre', true, {
    colors: [
      '#0d1117',
      '#161b22',
      '#1c2128',
      '#262c36',
      '#e6edf3',
      '#9198a1',
      '#6e7681',
      '#30363d',
      '#3d444d',
      '#2f81f7',
      '#ffffff',
      '#f85149',
      '#3fb950',
      '#d29922',
    ],
    syntax: [
      '#ff7b72',
      '#a5d6ff',
      '#79c0ff',
      '#8b949e',
      '#ffa657',
      '#d2a8ff',
      '#7ee787',
      '#79c0ff',
      '#a5d6ff',
    ],
  }),
  ide('intellij-light', 'IntelliJ clair', false, {
    colors: [
      '#ffffff',
      '#f7f8fa',
      '#f2f3f5',
      '#e8eaf0',
      '#1e1f22',
      '#5e626e',
      '#8c909c',
      '#ebecf0',
      '#c9ccd6',
      '#3574f0',
      '#ffffff',
      '#d82d3e',
      '#1e8339',
      '#9e6603',
    ],
    syntax: [
      '#0033b3',
      '#067d17',
      '#1750eb',
      '#727272',
      '#7a5b00',
      '#00627a',
      '#871094',
      '#0033b3',
      '#3a6e8f',
    ],
  }),
  ide('github-light', 'GitHub clair', false, {
    colors: [
      '#f6f8fa',
      '#ffffff',
      '#f0f3f6',
      '#e8ecf0',
      '#1f2328',
      '#59636e',
      '#818b98',
      '#d8dee4',
      '#afb8c1',
      '#0969da',
      '#ffffff',
      '#cf222e',
      '#1a7f37',
      '#bc4c00',
    ],
    syntax: [
      '#cf222e',
      '#0a3069',
      '#0550ae',
      '#6a737d',
      '#953800',
      '#8250df',
      '#116329',
      '#0550ae',
      '#0a3069',
    ],
  }),
  ide('solarized-light', 'Solarized clair', false, {
    colors: [
      '#f5efdc',
      '#fdf6e3',
      '#eee8d5',
      '#e8e1cc',
      '#3c4f55',
      '#5c7076',
      '#7b8d8f',
      '#e2dbc4',
      '#cfc7ae',
      '#268bd2',
      '#ffffff',
      '#d22623',
      '#647400',
      '#ac5400',
    ],
    syntax: [
      '#647400',
      '#1c7972',
      '#c02a74',
      '#607072',
      '#896600',
      '#1e71ac',
      '#5a5fba',
      '#b8410f',
      '#4f6a70',
    ],
  }),
];

/** Thème clair ou sombre équivalent, pour la bascule rapide et le suivi du système. */
export const THEME_PAIRS: Record<string, string> = {
  nuit: 'jour',
  jour: 'nuit',
  papier: 'graphite',
  graphite: 'papier',
  fjord: 'encre',
  encre: 'fjord',
  darcula: 'intellij-light',
  'intellij-light': 'darcula',
  'github-dark': 'github-light',
  'github-light': 'github-dark',
  'solarized-dark': 'solarized-light',
  'solarized-light': 'solarized-dark',
  'one-dark': 'github-light',
  nord: 'fjord',
};

/** Préréglage de l'autre luminosité ; à défaut, Jour ou Nuit. */
/**
 * Applique un thème en gardant la disposition de la barre latérale choisie par l'utilisateur :
 * passer de « Nuit » à « Jour » ne doit pas lui rendre sa largeur par défaut.
 */
export function keepSidebarLayout(next: Theme, current: Theme): Theme {
  const { sidebarSide, sidebarWidth } = current.layout;
  return { ...next, layout: { ...next.layout, sidebarSide, sidebarWidth } };
}

export function pairedTheme(theme: Theme): Theme {
  const pairId = THEME_PAIRS[theme.id];
  return (
    PRESETS.find((p) => p.id === pairId) ??
    PRESETS.find((p) => p.id === (theme.dark ? 'jour' : 'nuit'))!
  );
}

export const DEFAULT_THEME = PRESETS[0];

const DENSITY_SCALE: Record<Density, number> = { compact: 0.8, comfortable: 1, spacious: 1.25 };
const CONTENT_WIDTH: Record<ContentWidth, string> = {
  narrow: '600px',
  medium: '740px',
  wide: '960px',
  full: '100%',
};
const SHADOWS: Record<Shadow, [light: string, dark: string]> = {
  none: ['none', 'none'],
  soft: ['0 12px 40px rgb(15 23 42 / 0.14)', '0 12px 40px rgb(0 0 0 / 0.45)'],
  strong: [
    '0 2px 6px rgb(15 23 42 / 0.12), 0 20px 50px rgb(15 23 42 / 0.25)',
    '0 2px 6px rgb(0 0 0 / 0.3), 0 20px 50px rgb(0 0 0 / 0.6)',
  ],
};

/** Convertit un thème en variables CSS appliquées sur `:root`. */
export function themeToCssVars(theme: Theme): Record<string, string> {
  const { colors, typography: t, shape, motion, layout } = theme;
  const colorVars = Object.fromEntries(
    Object.entries(colors).map(([key, value]) => [
      `--color-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      value,
    ]),
  );
  const syntaxVars = Object.fromEntries(
    Object.entries(theme.syntax).map(([key, value]) => [`--syn-${key}`, value]),
  );
  return {
    ...colorVars,
    ...syntaxVars,
    '--font-ui': FONT_STACKS[t.uiFont],
    '--font-content': FONT_STACKS[t.contentFont],
    '--font-mono': FONT_STACKS[t.monoFont],
    '--font-size-base': `${t.baseSize}px`,
    '--line-height': String(t.lineHeight),
    '--heading-weight': String(t.headingWeight),
    '--heading-scale': String(t.headingScale),
    '--radius': `${shape.radius}px`,
    '--border-width': `${shape.borderWidth}px`,
    '--shadow': SHADOWS[shape.shadow][theme.dark ? 1 : 0],
    '--space': `${DENSITY_SCALE[theme.density] * 8}px`,
    '--radius-sm': `${Math.max(0, Math.round(shape.radius * 0.62))}px`,
    '--motion-duration': motion.enabled ? `${Math.round(180 * motion.duration)}ms` : '0ms',
    '--sidebar-width': `${layout.sidebarWidth}px`,
    '--content-width': CONTENT_WIDTH[layout.contentWidth],
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepMerge<T>(target: T, source: unknown): T {
  if (!isObject(source) || !isObject(target)) return target;
  const result: Record<string, unknown> = { ...target };
  for (const [key, value] of Object.entries(source)) {
    if (!(key in result)) continue; // ignore les clés inconnues
    const current = result[key];
    if (isObject(current)) result[key] = deepMerge(current, value);
    else if (typeof value === typeof current) result[key] = value;
  }
  return result as T;
}

/**
 * Lit un thème importé ou ancien : les champs manquants ou invalides
 * reprennent la valeur du thème par défaut.
 */
export function parseTheme(input: unknown): Theme {
  // Un préréglage connu sert de base : ses valeurs complètent un thème ancien ou partiel.
  const id = isObject(input) && typeof input.id === 'string' ? input.id : '';
  const preset =
    PRESETS.find((p) => p.id === id) ??
    (isObject(input) && input.dark === false ? PRESETS[1] : DEFAULT_THEME);
  return deepMerge(preset, input as DeepPartial<Theme>);
}
