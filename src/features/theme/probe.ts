import { paletteInfo, type CodeColorsId, type PaletteId } from './palettes';
import {
  COLOR_KEYS,
  colorVar,
  SYNTAX_KEYS,
  type SyntaxColors,
  type Theme,
  type ThemeColors,
} from './tokens';

const cache = new Map<string, { colors: ThemeColors; syntax: SyntaxColors }>();

/**
 * Couleurs d'une palette telles que styles/themes.css les définit, lues sur un élément
 * temporaire qui porte ses attributs (`data-palette`, `data-kind`, `data-code-colors`). Sert
 * aux valeurs de départ de l'éditeur de couleurs et au nuancier. La sélection, dérivée de
 * l'accent par `color-mix`, est rendue en hexadécimal avec transparence.
 */
export function paletteColors(palette: PaletteId, codeColors: CodeColorsId = 'auto') {
  const key = `${palette}/${codeColors}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const kind = paletteInfo(palette).kind;
  const probe = document.createElement('div');
  Object.assign(probe.dataset, { palette, kind, codeColors });
  probe.hidden = true;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const colors = Object.fromEntries(
    COLOR_KEYS.map((k) => [k, read(colorVar(k))]),
  ) as unknown as ThemeColors;
  colors.selection = `${colors.accent}${kind === 'dark' ? '4d' : '33'}`;
  const syntax = Object.fromEntries(
    SYNTAX_KEYS.map((k) => [k, read(`--syn-${k}`)]),
  ) as unknown as SyntaxColors;
  probe.remove();
  const result = { colors, syntax };
  // Feuille de style pas encore chargée (tests) : rien à mémoriser.
  if (colors.bg) cache.set(key, result);
  return result;
}

/** Couleurs affichées par un thème : sa palette, puis ses couleurs personnalisées. */
export function effectiveColors(theme: Theme) {
  const { colors, syntax } = paletteColors(theme.palette, theme.codeColors);
  return {
    colors: { ...colors, ...theme.colors } as ThemeColors,
    syntax: { ...syntax, ...theme.syntax } as SyntaxColors,
  };
}

/**
 * Couleurs telles que le navigateur les calcule (`color-mix`, noms de couleurs…), pour mesurer
 * leur contraste : une valeur que le navigateur ne comprend pas reste telle quelle.
 */
export function resolveColors(colors: ThemeColors): ThemeColors {
  const probe = document.createElement('span');
  probe.hidden = true;
  document.body.append(probe);
  const resolved = Object.fromEntries(
    COLOR_KEYS.map((key) => {
      probe.style.color = '';
      probe.style.color = colors[key];
      return [key, probe.style.color ? getComputedStyle(probe).color : colors[key]];
    }),
  ) as unknown as ThemeColors;
  probe.remove();
  return resolved;
}
