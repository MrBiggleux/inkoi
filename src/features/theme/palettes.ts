// Palettes d’Inkoi : la liste ; leurs couleurs sont dans styles/themes.css (ADR 0010, ADR 0019 §3).
import { t } from '@/i18n';

export type ThemeKind = 'light' | 'dark';

export type PaletteId =
  | 'koi-clair'
  | 'koi-sombre'
  | 'pivoine'
  | 'figue'
  | 'nenuphar'
  | 'etang'
  | 'papeterie-clair'
  | 'papeterie-sombre'
  | 'lanterne-sombre'
  | 'lanterne-clair'
  | 'brume'
  | 'ardoise'
  | 'contraste-clair'
  | 'contraste-sombre';

export interface PaletteInfo {
  id: PaletteId;
  kind: ThemeKind;
  /** Palette de l'autre famille, pour la bascule clair / sombre et le suivi du système. */
  pair: PaletteId;
  /** Contraste élevé (accessibilité) : texte à 7:1 au moins. */
  highContrast?: boolean;
}

/**
 * Dans l'ordre de la galerie : les palettes propres à Inkoi (ADR 0019 §3), celles reprises de la
 * suite, puis le contraste élevé. Chaque palette ordinaire a une palette associée ordinaire de
 * l'autre famille : le style « toujours sombre » d'une page la pose localement (`moodAttributes`).
 */
export const PALETTES: PaletteInfo[] = [
  { id: 'koi-clair', kind: 'light', pair: 'koi-sombre' },
  { id: 'koi-sombre', kind: 'dark', pair: 'koi-clair' },
  { id: 'pivoine', kind: 'light', pair: 'figue' },
  { id: 'figue', kind: 'dark', pair: 'pivoine' },
  { id: 'nenuphar', kind: 'light', pair: 'etang' },
  { id: 'etang', kind: 'dark', pair: 'nenuphar' },
  { id: 'papeterie-clair', kind: 'light', pair: 'papeterie-sombre' },
  { id: 'papeterie-sombre', kind: 'dark', pair: 'papeterie-clair' },
  { id: 'lanterne-sombre', kind: 'dark', pair: 'lanterne-clair' },
  { id: 'lanterne-clair', kind: 'light', pair: 'lanterne-sombre' },
  { id: 'brume', kind: 'light', pair: 'ardoise' },
  { id: 'ardoise', kind: 'dark', pair: 'brume' },
  { id: 'contraste-clair', kind: 'light', pair: 'contraste-sombre', highContrast: true },
  { id: 'contraste-sombre', kind: 'dark', pair: 'contraste-clair', highContrast: true },
];

/**
 * Palette d'un profil neuf (ADR 0019 §3) ; sa palette associée est prise si le système est en
 * sombre. Pour revenir à Papeterie : `'papeterie-clair'` ici, et le sélecteur `:root` remis sur
 * son bloc dans styles/themes.css (test : themes.test.ts).
 */
export const DEFAULT_PALETTE: PaletteId = 'koi-clair';

/**
 * Palette par défaut jusqu'à l'ADR 0019. Un profil qui a déjà servi sans jamais enregistrer de
 * thème l'avait sans l'avoir choisie : il la garde (`store/theme.ts`).
 */
export const LEGACY_DEFAULT_PALETTE: PaletteId = 'papeterie-clair';

/** Palette à contraste élevé de chaque famille (prise quand le système en demande une). */
export const HIGH_CONTRAST_PALETTES: Record<ThemeKind, PaletteId> = {
  light: 'contraste-clair',
  dark: 'contraste-sombre',
};

export const paletteInfo = (id: string): PaletteInfo =>
  PALETTES.find((p) => p.id === id) ?? PALETTES.find((p) => p.id === DEFAULT_PALETTE)!;

export const isPaletteId = (id: unknown): id is PaletteId => PALETTES.some((p) => p.id === id);

/**
 * Coloration du code : « automatique » (celle de la palette) ou une famille de palettes des
 * éditeurs de code, réservée aux blocs de code (ADR 0010). Couleurs dans styles/themes.css.
 */
export type CodeColorsId = 'auto' | 'jetbrains' | 'github' | 'solarized' | 'one' | 'nord';

// Les noms des éditeurs de code sont des noms propres ; seuls « Automatique » et « (sombre) »
// se traduisent, à chaque lecture (accesseurs `get name()`), jamais au chargement du module.
export const CODE_COLORS: { id: CodeColorsId; readonly name: string; kinds: ThemeKind[] }[] = [
  {
    id: 'auto',
    get name() {
      return t('appearance.code.auto');
    },
    kinds: ['light', 'dark'],
  },
  { id: 'jetbrains', name: 'Darcula / IntelliJ', kinds: ['light', 'dark'] },
  { id: 'github', name: 'GitHub', kinds: ['light', 'dark'] },
  { id: 'solarized', name: 'Solarized', kinds: ['light', 'dark'] },
  { id: 'one', name: 'One Dark / One Light', kinds: ['light', 'dark'] },
  // Nord n'a pas de variante claire : en clair, la coloration automatique s'applique.
  {
    id: 'nord',
    get name() {
      return t('appearance.code.nordDark');
    },
    kinds: ['dark'],
  },
];

export const isCodeColorsId = (id: unknown): id is CodeColorsId =>
  CODE_COLORS.some((c) => c.id === id);
