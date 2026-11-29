/**
 * Copie de l'apparence pour la première image.
 *
 * Le thème est un réglage du moteur (`ui.theme`), lu de façon asynchrone : sans rien d'autre, la
 * fenêtre s'ouvre sur le thème par défaut et change de couleurs une fois les réglages lus. Cette
 * copie, gardée dans le stockage local, se lit de façon synchrone avant le premier rendu
 * (`app/firstPaint.ts`) : palette, famille, formes, densité et taille du texte sont justes dès la
 * première image, dans chaque fenêtre (elles partagent le stockage local).
 *
 * Elle ne contient que l'apparence : le thème, et les deux réglages qui décident de la palette
 * affichée (suivre le système, suivre son contraste). Le moteur reste la source de vérité ; une
 * copie absente ou illisible est ignorée, et réécrite dès que les réglages sont lus.
 */
import { isPaletteId } from './palettes';
import { keepSidebarLayout, pairedTheme, parseTheme, type Theme } from './tokens';

/** Clé du stockage local, au nom d'Inkoi comme celles créées depuis le renommage (ADR 0015). */
export const BOOT_KEY = 'inkoi.theme.boot';
/** Version du format : une copie d'un autre format est ignorée. */
const VERSION = 1;

export interface BootAppearance {
  theme: Theme;
  /** « Suivre le système » : la première image prend le thème associé si le système a changé. */
  followSystem: boolean;
  /** « Suivre le contraste du système » : la première image prend la palette de contraste. */
  systemContrast: boolean;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Copie lue, relue par `parseTheme` ; `null` si elle est absente, illisible ou d'un autre format. */
export function readBootAppearance(): BootAppearance | null {
  try {
    const raw = window.localStorage.getItem(BOOT_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!isObject(data) || data.v !== VERSION) return null;
    // Sans palette connue, `parseTheme` rendrait un thème migré ou celui par défaut : ignorée.
    if (!isObject(data.theme) || !isPaletteId(data.theme.palette)) return null;
    return {
      theme: parseTheme(data.theme),
      followSystem: data.followSystem !== false,
      systemContrast: data.systemContrast !== false,
    };
  } catch {
    // Stockage refusé (navigation privée) ou JSON abîmé : comme s'il n'y avait pas de copie.
    return null;
  }
}

/** Écrit la copie. Un stockage plein ou refusé n'est pas une erreur : la copie manquera. */
export function writeBootAppearance({ theme, followSystem, systemContrast }: BootAppearance) {
  try {
    window.localStorage.setItem(
      BOOT_KEY,
      JSON.stringify({ v: VERSION, theme, followSystem, systemContrast }),
    );
  } catch {
    // Rien : la première image du prochain lancement attendra les réglages.
  }
}

/**
 * Thème de la première image : celui de la copie, ou son thème associé si le système a changé de
 * luminosité depuis et que le thème le suit (même règle que `syncWithSystem`, `store/theme.ts`).
 */
export function firstTheme(copy: BootAppearance, systemDark: boolean): Theme {
  const { theme } = copy;
  // Des couleurs personnalisées fixent la famille : jamais effacées sans action explicite.
  return copy.followSystem && theme.dark !== systemDark && !theme.colors
    ? keepSidebarLayout(pairedTheme(theme), theme)
    : theme;
}
