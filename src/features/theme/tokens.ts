/**
 * Système de thèmes : bien plus que fond + accent.
 * Un thème décrit couleurs, typographie, formes, densité, animations et
 * disposition. Il est sérialisable en JSON (export / import / partage).
 */

export const FONT_STACKS = {
  inter: '"Inter Variable", Inter, "Segoe UI", system-ui, -apple-system, sans-serif',
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, sans-serif',
  humanist: 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif',
  geometric: 'Avenir, Montserrat, Corbel, "URW Gothic", source-sans-pro, sans-serif',
  serif: '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Charter, Georgia, serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif',
  mono: 'ui-monospace, "Cascadia Code", "Source Code Pro", Menlo, Consolas, "DejaVu Sans Mono", monospace',
} as const;

export type FontStack = keyof typeof FONT_STACKS;
export type Density = "compact" | "comfortable" | "spacious";
export type ContentWidth = "narrow" | "medium" | "wide" | "full";
export type Shadow = "none" | "soft" | "strong";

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

export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  colors: ThemeColors;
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
    sidebarSide: "left" | "right";
    sidebarWidth: number;
    contentWidth: ContentWidth;
  };
  /** CSS libre, appliqué en dernier, pour les utilisateurs avancés. */
  customCss: string;
}

/** Bornes de la barre latérale, communes au réglage et à la poignée de redimensionnement. */
export const SIDEBAR_WIDTH = { min: 200, max: 480, default: 264 } as const;

export const clampSidebarWidth = (width: number) => Math.round(Math.min(SIDEBAR_WIDTH.max, Math.max(SIDEBAR_WIDTH.min, width)));

const base: Omit<Theme, "id" | "name" | "dark" | "colors"> = {
  typography: {
    uiFont: "inter",
    contentFont: "inter",
    monoFont: "mono",
    baseSize: 16,
    lineHeight: 1.7,
    headingWeight: 700,
    headingScale: 1.25,
  },
  shape: { radius: 8, borderWidth: 1, shadow: "soft" },
  density: "comfortable",
  motion: { enabled: true, duration: 1 },
  layout: { sidebarSide: "left", sidebarWidth: SIDEBAR_WIDTH.default, contentWidth: "medium" },
  customCss: "",
};

export const PRESETS: Theme[] = [
  {
    ...base,
    id: "nuit",
    name: "Nuit",
    dark: true,
    colors: {
      bg: "#0f1117",
      surface: "#161923",
      surfaceAlt: "#1d2130",
      hover: "#232839",
      text: "#e3e6ee",
      textMuted: "#9097ab",
      textFaint: "#646b80",
      border: "#262b3b",
      borderStrong: "#343a4f",
      accent: "#7c5cff",
      accentText: "#ffffff",
      selection: "rgba(124, 92, 255, 0.28)",
      danger: "#ef4444",
      success: "#22c55e",
      warning: "#f59e0b",
    },
  },
  {
    ...base,
    id: "jour",
    name: "Jour",
    dark: false,
    colors: {
      bg: "#f7f8fb",
      surface: "#ffffff",
      surfaceAlt: "#f0f2f7",
      hover: "#e9ecf4",
      text: "#1c2030",
      textMuted: "#5d6478",
      textFaint: "#8a91a5",
      border: "#e1e5ee",
      borderStrong: "#cdd3e0",
      accent: "#6d4aff",
      accentText: "#ffffff",
      selection: "rgba(109, 74, 255, 0.18)",
      danger: "#dc2626",
      success: "#16a34a",
      warning: "#d97706",
    },
  },
  {
    ...base,
    id: "papier",
    name: "Papier",
    dark: false,
    typography: { ...base.typography, contentFont: "serif", baseSize: 17, lineHeight: 1.65, headingWeight: 650 },
    shape: { radius: 10, borderWidth: 1, shadow: "soft" },
    colors: {
      bg: "#f7f5f0",
      surface: "#fffdf9",
      surfaceAlt: "#efece4",
      hover: "#e9e5db",
      text: "#1f1d1a",
      textMuted: "#6b665c",
      textFaint: "#9a9488",
      border: "#e3dfd5",
      borderStrong: "#d2ccbf",
      accent: "#b4532a",
      accentText: "#ffffff",
      selection: "rgba(180, 83, 42, 0.16)",
      danger: "#c2410c",
      success: "#4d7c0f",
      warning: "#b45309",
    },
  },
  {
    ...base,
    id: "graphite",
    name: "Graphite",
    dark: true,
    typography: { ...base.typography, contentFont: "serif", baseSize: 17, lineHeight: 1.65 },
    colors: {
      bg: "#18181b",
      surface: "#1f1f23",
      surfaceAlt: "#27272c",
      hover: "#2e2e34",
      text: "#ececef",
      textMuted: "#a1a1aa",
      textFaint: "#71717a",
      border: "#2f2f35",
      borderStrong: "#3f3f46",
      accent: "#e4a853",
      accentText: "#18181b",
      selection: "rgba(228, 168, 83, 0.25)",
      danger: "#f87171",
      success: "#4ade80",
      warning: "#fbbf24",
    },
  },
  {
    ...base,
    id: "fjord",
    name: "Fjord",
    dark: false,
    typography: { ...base.typography, contentFont: "humanist" },
    shape: { radius: 14, borderWidth: 1, shadow: "soft" },
    layout: { ...base.layout, contentWidth: "wide" },
    colors: {
      bg: "#eef3f6",
      surface: "#ffffff",
      surfaceAlt: "#e2eaef",
      hover: "#d9e3ea",
      text: "#15232d",
      textMuted: "#587080",
      textFaint: "#8aa0ae",
      border: "#d3dee5",
      borderStrong: "#bccbd5",
      accent: "#2f80a8",
      accentText: "#ffffff",
      selection: "rgba(47, 128, 168, 0.2)",
      danger: "#c8423a",
      success: "#2f9e6a",
      warning: "#c98a1b",
    },
  },
  {
    ...base,
    id: "encre",
    name: "Encre de nuit",
    dark: true,
    typography: { ...base.typography, uiFont: "geometric", contentFont: "geometric", headingScale: 1.333 },
    shape: { radius: 4, borderWidth: 1, shadow: "strong" },
    density: "compact",
    colors: {
      bg: "#0d1321",
      surface: "#131b2e",
      surfaceAlt: "#1b2540",
      hover: "#22304f",
      text: "#f0f4ff",
      textMuted: "#8d99b8",
      textFaint: "#5f6b8a",
      border: "#24304f",
      borderStrong: "#33426a",
      accent: "#2fb5a8",
      accentText: "#04110f",
      selection: "rgba(47, 181, 168, 0.25)",
      danger: "#ff7a6b",
      success: "#4ade80",
      warning: "#fbbf24",
    },
  },
];

/** Thème clair ou sombre équivalent, pour la bascule rapide et le suivi du système. */
export const THEME_PAIRS: Record<string, string> = {
  nuit: "jour",
  jour: "nuit",
  papier: "graphite",
  graphite: "papier",
  fjord: "encre",
  encre: "fjord",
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
  return PRESETS.find((p) => p.id === pairId) ?? PRESETS.find((p) => p.id === (theme.dark ? "jour" : "nuit"))!;
}

export const DEFAULT_THEME = PRESETS[0];

const DENSITY_SCALE: Record<Density, number> = { compact: 0.8, comfortable: 1, spacious: 1.25 };
const CONTENT_WIDTH: Record<ContentWidth, string> = { narrow: "600px", medium: "740px", wide: "960px", full: "100%" };
const SHADOWS: Record<Shadow, [light: string, dark: string]> = {
  none: ["none", "none"],
  soft: ["0 12px 40px rgb(15 23 42 / 0.14)", "0 12px 40px rgb(0 0 0 / 0.45)"],
  strong: ["0 2px 6px rgb(15 23 42 / 0.12), 0 20px 50px rgb(15 23 42 / 0.25)", "0 2px 6px rgb(0 0 0 / 0.3), 0 20px 50px rgb(0 0 0 / 0.6)"],
};

/** Convertit un thème en variables CSS appliquées sur `:root`. */
export function themeToCssVars(theme: Theme): Record<string, string> {
  const { colors, typography: t, shape, motion, layout } = theme;
  const colorVars = Object.fromEntries(
    Object.entries(colors).map(([key, value]) => [`--color-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`, value]),
  );
  return {
    ...colorVars,
    "--font-ui": FONT_STACKS[t.uiFont],
    "--font-content": FONT_STACKS[t.contentFont],
    "--font-mono": FONT_STACKS[t.monoFont],
    "--font-size-base": `${t.baseSize}px`,
    "--line-height": String(t.lineHeight),
    "--heading-weight": String(t.headingWeight),
    "--heading-scale": String(t.headingScale),
    "--radius": `${shape.radius}px`,
    "--border-width": `${shape.borderWidth}px`,
    "--shadow": SHADOWS[shape.shadow][theme.dark ? 1 : 0],
    "--space": `${DENSITY_SCALE[theme.density] * 8}px`,
    "--radius-sm": `${Math.max(0, Math.round(shape.radius * 0.62))}px`,
    "--motion-duration": motion.enabled ? `${Math.round(180 * motion.duration)}ms` : "0ms",
    "--sidebar-width": `${layout.sidebarWidth}px`,
    "--content-width": CONTENT_WIDTH[layout.contentWidth],
  };
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  const id = isObject(input) && typeof input.id === "string" ? input.id : "";
  const preset = PRESETS.find((p) => p.id === id) ?? (isObject(input) && input.dark === false ? PRESETS[1] : DEFAULT_THEME);
  return deepMerge(preset, input as DeepPartial<Theme>);
}
