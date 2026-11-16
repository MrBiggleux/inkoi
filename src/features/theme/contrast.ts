// Contraste WCAG des couleurs d'un thème personnel (#67), vérifié en direct dans l'éditeur.
// Mêmes seuils que les tests des palettes du Bestiaire (`themes.test.ts`) : un thème
// personnel est tenu aux mêmes exigences que les palettes fournies.
import type { ThemeColors } from './tokens';

/** Couleur en composantes 0–255 et opacité 0–1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/**
 * Lit `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` / `rgba()` (virgules ou espaces) et
 * `color(srgb …)` (valeur calculée d'un `color-mix`). `null` pour tout le reste.
 */
export function parseColor(value: string): Rgba | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex;
    const channel = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return {
      r: channel(0),
      g: channel(2),
      b: channel(4),
      a: full.length === 8 ? channel(6) / 255 : 1,
    };
  }
  const rgb = /^rgba?\(([^)]+)\)$/.exec(text)?.[1];
  if (rgb) {
    const parts = rgb.split(/[\s,/]+/).filter(Boolean);
    const [r, g, b] = parts.slice(0, 3).map(Number);
    const alpha = parts[3];
    const a = alpha === undefined ? 1 : alpha.endsWith('%') ? parseFloat(alpha) / 100 : +alpha;
    return [r, g, b, a].every(Number.isFinite) ? { r, g, b, a } : null;
  }
  const srgb = /^color\(srgb\s+([^)]+)\)$/.exec(text)?.[1];
  if (srgb) {
    const [channels, alpha] = srgb.split('/');
    const [r, g, b] = channels.trim().split(/\s+/).map(Number);
    const a = alpha === undefined ? 1 : Number(alpha.trim());
    return [r, g, b, a].every(Number.isFinite) ? { r: r * 255, g: g * 255, b: b * 255, a } : null;
  }
  return null;
}

/** Couleur posée sur un fond opaque (une sélection translucide sur le fond, par exemple). */
function over(color: Rgba, background: Rgba): Rgba {
  const mix = (c: number, b: number) => c * color.a + b * (1 - color.a);
  return {
    r: mix(color.r, background.r),
    g: mix(color.g, background.g),
    b: mix(color.b, background.b),
    a: 1,
  };
}

function luminance({ r, g, b }: Rgba): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * Rapport de contraste WCAG (1 à 21) d'une couleur sur un fond ; la couleur est d'abord
 * posée sur le fond si elle est translucide. `null` si l'une des deux est illisible.
 */
export function contrastRatio(foreground: string, background: string): number | null {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  if (!fg || !bg) return null;
  const solidBg = bg.a < 1 ? over(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const [hi, lo] = [luminance(over(fg, solidBg)), luminance(solidBg)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Paires vérifiées ; leur nom est `appearance.contrast.pairs.<id>`. */
export type ContrastId =
  | 'text'
  | 'textSurface'
  | 'textMuted'
  | 'textFaint'
  | 'accent'
  | 'onAccent'
  | 'danger'
  | 'success'
  | 'warning';

/** Paire vérifiée : une couleur lue sur un fond, et le rapport minimal attendu. */
export interface ContrastCheck {
  id: ContrastId;
  foreground: keyof ThemeColors;
  background: keyof ThemeColors;
  /** 4,5:1 pour du texte (AA), 3:1 pour une icône ou un état. */
  minimum: number;
}

export const CONTRAST_CHECKS: ContrastCheck[] = [
  { id: 'text', foreground: 'text', background: 'bg', minimum: 4.5 },
  { id: 'textSurface', foreground: 'text', background: 'surface', minimum: 4.5 },
  { id: 'textMuted', foreground: 'textMuted', background: 'bg', minimum: 4.5 },
  { id: 'textFaint', foreground: 'textFaint', background: 'bg', minimum: 4.5 },
  { id: 'accent', foreground: 'accent', background: 'bg', minimum: 4.5 },
  { id: 'onAccent', foreground: 'accentText', background: 'accent', minimum: 4.5 },
  { id: 'danger', foreground: 'danger', background: 'bg', minimum: 4.5 },
  { id: 'success', foreground: 'success', background: 'bg', minimum: 3 },
  { id: 'warning', foreground: 'warning', background: 'bg', minimum: 3 },
];

export interface ContrastResult extends ContrastCheck {
  /** Rapport mesuré, ou `null` si une couleur n'a pas pu être lue. */
  ratio: number | null;
  pass: boolean;
}

/** Contrastes des couleurs affichées par un thème, dans l'ordre de `CONTRAST_CHECKS`. */
export function checkContrast(colors: ThemeColors): ContrastResult[] {
  return CONTRAST_CHECKS.map((check) => {
    const ratio = contrastRatio(colors[check.foreground], colors[check.background]);
    return { ...check, ratio, pass: ratio === null || ratio >= check.minimum };
  });
}
