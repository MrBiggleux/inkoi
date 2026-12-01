/**
 * Système de thèmes : bien plus que fond + accent.
 * Un thème choisit une palette (styles/themes.css, ADR 0010 et 0019) et décrit
 * typographie, formes, densité, animations et disposition, plus d'éventuelles couleurs
 * personnalisées. Il est sérialisable en JSON (export / import / partage).
 */
import {
  DEFAULT_PALETTE,
  isCodeColorsId,
  isPaletteId,
  LEGACY_DEFAULT_PALETTE,
  paletteInfo,
  type CodeColorsId,
  type PaletteId,
} from './palettes';
import { t } from '@/i18n';

export const FONT_STACKS = {
  inter: '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif',
  humanist:
    'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
  geometric: 'Avenir, Montserrat, Corbel, "URW Gothic", source-sans-pro, sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Charter, Georgia, serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif',
  mono: 'ui-monospace, "Cascadia Code", "Source Code Pro", Menlo, Consolas, "DejaVu Sans Mono", monospace',
  // Polices de journal et manuscrites (#90), embarquées (styles/fonts.css, licence OFL).
  literata: '"Literata Variable", Literata, Georgia, serif',
  fraunces: '"Fraunces Variable", Fraunces, Georgia, serif',
  caveat: '"Caveat Variable", Caveat, "Segoe Print", "Bradley Hand", cursive',
  kalam: 'Kalam, "Segoe Print", "Bradley Hand", cursive',
  patrickHand: '"Patrick Hand", "Segoe Print", "Bradley Hand", cursive',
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
  /** Identifiant du préréglage, ou `custom` pour un thème personnel. */
  id: string;
  name: string;
  /** Palette (styles/themes.css) : couleurs de base du thème. */
  palette: PaletteId;
  /** Famille de la palette, gardée pour les composants qui n'ont besoin que d'elle. */
  dark: boolean;
  /**
   * Couleurs personnalisées (éditeur de couleurs) posées par-dessus la palette ; absentes pour
   * un préréglage. Ignorées en contraste élevé.
   */
  colors?: Partial<ThemeColors>;
  /** Coloration des blocs de code : celle de la palette, ou celle d'un éditeur de code. */
  codeColors: CodeColorsId;
  /** Couleurs de code personnalisées, par-dessus la coloration choisie. */
  syntax?: Partial<SyntaxColors>;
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
    /**
     * Halos (ADR 0019 §3) : deux lueurs de l'accent sur le fond de l'application. Absents en
     * contraste élevé, quel que soit ce réglage (styles/themes.css).
     */
    halos: boolean;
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
    /**
     * Taille du texte de l'interface (#68), de 0,9 à 1,5 : échelle de `rem` (taille de la racine).
     * Le contenu des pages garde sa propre taille (`typography.baseSize`).
     */
    uiScale: number;
  };
  /** CSS libre, appliqué en dernier, pour les utilisateurs avancés. */
  customCss: string;
}

/** Bornes de la barre latérale, communes au réglage et à la poignée de redimensionnement. */
export const SIDEBAR_WIDTH = { min: 200, max: 480, default: 264 } as const;

/** Tailles du texte de l'interface proposées (90 % à 150 %). */
export const UI_SCALES = [0.9, 1, 1.1, 1.25, 1.5] as const;

export const clampUiScale = (scale: number) =>
  Number.isFinite(scale) ? Math.min(1.5, Math.max(0.9, scale)) : 1;

/** Taille suivante (`step` = 1) ou précédente (`-1`) de `UI_SCALES` (Ctrl + / Ctrl −). */
export function stepUiScale(scale: number, step: 1 | -1): number {
  const index = UI_SCALES.findIndex((s) => s >= scale - 0.001);
  const current = index < 0 ? UI_SCALES.length - 1 : index;
  return UI_SCALES[Math.min(UI_SCALES.length - 1, Math.max(0, current + step))];
}

export const clampSidebarWidth = (width: number) =>
  Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)));

export const COLOR_KEYS: (keyof ThemeColors)[] = [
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
  'selection',
  'danger',
  'success',
  'warning',
];
export const SYNTAX_KEYS: (keyof SyntaxColors)[] = [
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

const base: Omit<Theme, 'id' | 'name' | 'palette' | 'dark'> = {
  codeColors: 'auto',
  typography: {
    uiFont: 'inter',
    contentFont: 'inter',
    monoFont: 'mono',
    baseSize: 16,
    lineHeight: 1.7,
    headingWeight: 700,
    headingScale: 1.25,
  },
  shape: { radius: 8, borderWidth: 1, shadow: 'soft', halos: true },
  density: 'comfortable',
  motion: { enabled: true, duration: 1 },
  layout: {
    sidebarSide: 'left',
    sidebarWidth: SIDEBAR_WIDTH.default,
    contentWidth: 'medium',
    uiScale: 1,
  },
  customCss: '',
};

/**
 * Préréglage : une palette, avec la typographie et les formes qui lui vont. Son nom
 * (`appearance.presets.<palette>`) est traduit à chaque lecture, dans la langue courante ; un
 * thème choisi en garde une copie (`{ ...preset }`).
 */
function preset(
  palette: PaletteId,
  overrides: {
    typography?: Partial<Theme['typography']>;
    shape?: Partial<Theme['shape']>;
    density?: Density;
  } = {},
): Theme {
  return {
    ...base,
    ...overrides,
    typography: { ...base.typography, ...overrides.typography },
    shape: { ...base.shape, ...overrides.shape },
    id: palette,
    get name() {
      return t(`appearance.presets.${palette}`);
    },
    palette,
    dark: paletteInfo(palette).kind === 'dark',
  };
}

/** Papeterie et Lanterne : titres et textes en sérif, comme les maquettes retenues (DESIGN §2). */
const ECRITURE: Partial<Theme['typography']> = {
  contentFont: 'serif',
  baseSize: 17,
  lineHeight: 1.65,
  headingWeight: 650,
};

/**
 * Papeterie et Koï : Literata, embarquée, pour le même rendu sur les trois systèmes (la pile
 * `serif` donne Iowan, Palatino ou P052 selon la machine), et des titres moins gras
 * (docs/UI.md §7).
 */
const PAPETERIE: Partial<Theme['typography']> = {
  ...ECRITURE,
  contentFont: 'literata',
  headingWeight: 600,
};

/** Pivoine et Figue : Fraunces, embarquée, pour des titres plus ronds. */
const PIVOINE: Partial<Theme['typography']> = {
  ...ECRITURE,
  contentFont: 'fraunces',
  headingWeight: 600,
};

/** Palettes propres à Inkoi (ADR 0019 §3) : des angles plus ronds que ceux de la suite. */
const ROND: Partial<Theme['shape']> = { radius: 14 };

/**
 * Thèmes de la galerie, dans l'ordre d'affichage : ceux d'Inkoi, puis ceux repris de la suite.
 * Plus de thèmes d'éditeurs de code : leurs palettes ne servent plus qu'à colorer le code
 * (`codeColors`, ADR 0010).
 */
export const PRESETS: Theme[] = [
  preset('koi-clair', { typography: PAPETERIE, shape: ROND }),
  preset('koi-sombre', { typography: PAPETERIE, shape: ROND }),
  preset('pivoine', { typography: PIVOINE, shape: ROND }),
  preset('figue', { typography: PIVOINE, shape: ROND }),
  preset('nenuphar', { typography: { contentFont: 'humanist' }, shape: ROND }),
  preset('etang', { typography: { contentFont: 'humanist' }, shape: ROND }),
  preset('papeterie-clair', { typography: PAPETERIE, shape: { radius: 12 } }),
  preset('papeterie-sombre', { typography: PAPETERIE, shape: { radius: 12 } }),
  preset('lanterne-sombre', { typography: ECRITURE, shape: { radius: 10, shadow: 'strong' } }),
  preset('lanterne-clair', { typography: ECRITURE, shape: { radius: 10 } }),
  preset('brume', { typography: { contentFont: 'humanist' }, shape: { radius: 12 } }),
  preset('ardoise'),
  preset('contraste-clair', { shape: { radius: 6, borderWidth: 2, shadow: 'none' } }),
  preset('contraste-sombre', { shape: { radius: 6, borderWidth: 2, shadow: 'none' } }),
];

const presetOf = (palette: PaletteId) => PRESETS.find((p) => p.palette === palette)!;

/** Thème d'un profil neuf (ADR 0019 §3). */
export const DEFAULT_THEME = presetOf(DEFAULT_PALETTE);

/**
 * Thème à prendre quand aucun n'est enregistré. Un profil qui a déjà servi avait Papeterie, le
 * thème par défaut d'alors, sans l'avoir choisi : il le garde, pour ne pas changer de couleurs à
 * une mise à jour. Un profil neuf prend le thème par défaut.
 */
export const startingTheme = (knownProfile: boolean): Theme =>
  knownProfile ? presetOf(LEGACY_DEFAULT_PALETTE) : DEFAULT_THEME;

/**
 * Applique un thème en gardant la disposition de la barre latérale et la taille du texte de
 * l'interface choisies par l'utilisateur : passer de « Papeterie » à « Papeterie de nuit » ne
 * doit pas lui rendre sa largeur ni sa taille par défaut.
 */
export function keepSidebarLayout(next: Theme, current: Theme): Theme {
  const { sidebarSide, sidebarWidth, uiScale } = current.layout;
  return { ...next, layout: { ...next.layout, sidebarSide, sidebarWidth, uiScale } };
}

/**
 * Thème de l'autre luminosité : le préréglage associé pour un préréglage ; pour un thème
 * personnel, ses réglages avec la palette associée (ses couleurs personnalisées, propres à une
 * famille, ne suivent pas).
 *
 * Un préréglage garde ce qui se règle sans le rendre personnel (`patch`, ThemeEditor.tsx) : la
 * disposition entière et la coloration du code. Sans cela, le suivi du système les remettait à
 * leur valeur par défaut au premier passage du clair au sombre.
 */
export function pairedTheme(theme: Theme): Theme {
  const pair = paletteInfo(theme.palette).pair;
  const pairPreset = PRESETS.find((p) => p.palette === pair)!;
  if (PRESETS.some((p) => p.id === theme.id))
    return { ...pairPreset, codeColors: theme.codeColors, layout: theme.layout };
  const { colors: _colors, ...rest } = theme;
  return { ...rest, palette: pair, dark: pairPreset.dark };
}

const DENSITY_SCALE: Record<Density, number> = { compact: 0.8, comfortable: 1, spacious: 1.25 };
export const CONTENT_WIDTH: Record<ContentWidth, string> = {
  narrow: '600px',
  medium: '740px',
  wide: '960px',
  full: '100%',
};
/**
 * Jeton CSS de chaque couleur du thème, aux noms de la suite (styles/themes.css). Les clés
 * restent celles de la v0.1, pour lire les thèmes exportés.
 */
export const COLOR_VARS: Record<keyof ThemeColors, string> = {
  bg: '--bg',
  surface: '--bg-elev',
  surfaceAlt: '--bg-elev-2',
  hover: '--bg-hover',
  text: '--text',
  textMuted: '--text-muted',
  textFaint: '--text-faint',
  border: '--border',
  borderStrong: '--border-strong',
  accent: '--accent',
  accentText: '--on-accent',
  selection: '--selection',
  danger: '--error',
  success: '--ok',
  warning: '--warn',
};

/** Variable CSS d'une couleur du thème (`surfaceAlt` → `--bg-elev-2`). */
export const colorVar = (key: keyof ThemeColors) => COLOR_VARS[key];

/** Couleurs personnalisées du thème en variables CSS (vide pour un préréglage). */
export function themeColorVars(theme: Theme): Record<string, string> {
  const colors = Object.entries(theme.colors ?? {}).filter(([, v]) => typeof v === 'string');
  const syntax = Object.entries(theme.syntax ?? {}).filter(([, v]) => typeof v === 'string');
  return {
    ...Object.fromEntries(
      colors.map(([key, value]) => [colorVar(key as keyof ThemeColors), value]),
    ),
    ...Object.fromEntries(syntax.map(([key, value]) => [`--syn-${key}`, value])),
  };
}

/**
 * Réglages du thème en variables CSS appliquées sur `:root` : typographie, formes, densité,
 * disposition. Les couleurs viennent de la palette (`data-palette`) et de `themeColorVars`,
 * l'ombre de `data-shadow` (styles/themes.css).
 */
export function themeToCssVars(theme: Theme): Record<string, string> {
  const { typography: t, shape, motion, layout } = theme;
  return {
    '--font-ui': FONT_STACKS[t.uiFont],
    '--font-content': FONT_STACKS[t.contentFont],
    '--font-mono': FONT_STACKS[t.monoFont],
    '--font-size-base': `${t.baseSize}px`,
    '--line-height': String(t.lineHeight),
    '--heading-weight': String(t.headingWeight),
    '--heading-scale': String(t.headingScale),
    '--radius': `${shape.radius}px`,
    '--border-width': `${shape.borderWidth}px`,
    '--space': `${DENSITY_SCALE[theme.density] * 8}px`,
    '--radius-sm': `${Math.max(0, Math.round(shape.radius * 0.62))}px`,
    '--motion-duration': motion.enabled ? `${Math.round(180 * motion.duration)}ms` : '0ms',
    '--sidebar-width': `${layout.sidebarWidth}px`,
    '--content-width': CONTENT_WIDTH[layout.contentWidth],
    '--ui-scale': String(clampUiScale(layout.uiScale)),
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

/** Couleurs valides d'un objet importé (chaînes seulement, clés connues). */
function pickColors<K extends string>(source: unknown, keys: readonly K[]) {
  if (!isObject(source)) return undefined;
  const picked = Object.fromEntries(
    keys.filter((k) => typeof source[k] === 'string').map((k) => [k, source[k] as string]),
  ) as Partial<Record<K, string>>;
  return Object.keys(picked).length ? picked : undefined;
}

/**
 * Thèmes de la v0.1 et leur palette (ADR 0010) : les six thèmes d’Inkoi servent de cibles
 * de migration, les thèmes d'éditeurs de code gardent leur coloration du code.
 */
const LEGACY_PRESETS: Record<string, { palette: PaletteId; codeColors?: CodeColorsId }> = {
  jour: { palette: 'papeterie-clair' },
  papier: { palette: 'papeterie-clair' },
  nuit: { palette: 'lanterne-sombre' },
  encre: { palette: 'lanterne-sombre' },
  graphite: { palette: 'ardoise' },
  fjord: { palette: 'brume' },
  darcula: { palette: 'ardoise', codeColors: 'jetbrains' },
  'intellij-light': { palette: 'brume', codeColors: 'jetbrains' },
  'one-dark': { palette: 'ardoise', codeColors: 'one' },
  nord: { palette: 'ardoise', codeColors: 'nord' },
  'solarized-dark': { palette: 'ardoise', codeColors: 'solarized' },
  'solarized-light': { palette: 'papeterie-clair', codeColors: 'solarized' },
  'github-dark': { palette: 'ardoise', codeColors: 'github' },
  'github-light': { palette: 'brume', codeColors: 'github' },
};

/** Fond des thèmes d'éditeurs de la v0.1, pour reconnaître un thème personnel qui en dérive. */
const LEGACY_IDE_BG: Record<string, string> = {
  '#2b2b2b': 'darcula',
  '#282c34': 'one-dark',
  '#2e3440': 'nord',
  '#002b36': 'solarized-dark',
  '#0d1117': 'github-dark',
  '#ffffff': 'intellij-light',
  '#f6f8fa': 'github-light',
  '#f5efdc': 'solarized-light',
};
/** Noms des thèmes d'éditeurs de la v0.1 (un thème personnel s'appelait « <nom> (perso) »). */
const LEGACY_IDE_NAMES: Record<string, string> = {
  Darcula: 'darcula',
  'One Dark': 'one-dark',
  Nord: 'nord',
  'Solarized sombre': 'solarized-dark',
  'Solarized clair': 'solarized-light',
  'GitHub sombre': 'github-dark',
  'GitHub clair': 'github-light',
  'IntelliJ clair': 'intellij-light',
};

/**
 * Lit un thème enregistré ou importé ; les champs manquants ou invalides reprennent la valeur
 * du préréglage de sa palette. Un thème de la v0.1 (sans `palette`) passe par `migrateTheme`.
 */
export function parseTheme(input: unknown): Theme {
  if (!isObject(input)) return DEFAULT_THEME;

  if (isPaletteId(input.palette)) {
    const start = PRESETS.find((p) => p.palette === input.palette)!;
    const theme = deepMerge(start, input as DeepPartial<Theme>);
    return {
      ...theme,
      dark: start.dark,
      codeColors: isCodeColorsId(input.codeColors) ? input.codeColors : 'auto',
      colors: pickColors(input.colors, COLOR_KEYS),
      syntax: pickColors(input.syntax, SYNTAX_KEYS),
    };
  }

  return migrateTheme(input);
}

/** Thème exporté par la v0.1 : sans palette du Bestiaire (`palette` absente ou inconnue). */
export const isV1Theme = (input: unknown): input is Record<string, unknown> =>
  isObject(input) && !isPaletteId(input.palette);

/**
 * Migre un thème de la v0.1 (ADR 0010), sans rien perdre de ce qui a encore un sens :
 * - un préréglage devient le préréglage de sa palette ; la disposition et les animations
 *   choisies sont gardées, et un thème d'éditeur garde sa coloration du code ;
 * - un thème personnel garde typographie, formes, densité, animations, disposition, CSS libre
 *   et couleurs de code ; dérivé d'un thème d'éditeur, il passe à la palette la plus proche avec
 *   la coloration de cet éditeur ; sinon, il garde toutes ses couleurs (personnalisées).
 *
 * Fonction pure : le même export donne toujours le même thème.
 */
export function migrateTheme(input: Record<string, unknown>): Theme {
  const id = typeof input.id === 'string' ? input.id : '';
  const legacy = LEGACY_PRESETS[id];
  if (legacy) {
    const start = PRESETS.find((p) => p.palette === legacy.palette)!;
    const kept = deepMerge(start, { layout: input.layout, motion: input.motion });
    return { ...kept, codeColors: legacy.codeColors ?? 'auto' };
  }
  const dark = input.dark === true;
  const colors = pickColors(input.colors, COLOR_KEYS);
  const ideId =
    (colors?.bg ? LEGACY_IDE_BG[colors.bg.toLowerCase()] : undefined) ??
    (typeof input.name === 'string'
      ? LEGACY_IDE_NAMES[input.name.replace(/ \(perso\)$/, '')]
      : undefined);
  const ide = ideId ? LEGACY_PRESETS[ideId] : undefined;
  const palette: PaletteId = ide?.palette ?? (dark ? 'lanterne-sombre' : 'papeterie-clair');
  const start = PRESETS.find((p) => p.palette === palette)!;
  const { colors: _c, syntax: _s, dark: _d, ...rest } = input;
  return {
    ...deepMerge(start, rest),
    id: 'custom',
    name: typeof input.name === 'string' ? input.name : t('appearance.themes.customName'),
    palette,
    dark: start.dark,
    codeColors: ide?.codeColors ?? 'auto',
    colors: ide ? undefined : colors,
    syntax: pickColors(input.syntax, SYNTAX_KEYS),
  };
}
