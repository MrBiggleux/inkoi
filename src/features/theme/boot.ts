/**
 * Copie de l'apparence pour la première image.
 *
 * Le thème est un réglage du moteur (`ui.theme`), lu de façon asynchrone : sans rien d'autre, la
 * fenêtre s'ouvre sur le thème par défaut et change de couleurs une fois les réglages lus. Cette
 * copie, gardée dans le stockage local, se lit de façon synchrone avant le premier rendu
 * (`app/firstPaint.ts`) : palette, famille, formes, densité et taille du texte sont justes dès la
 * première image, dans chaque fenêtre (elles partagent le stockage local).
 *
 * Elle ne contient que l'apparence : le thème affiché, la copie dans « Mes thèmes » du thème
 * personnel affiché, et les deux réglages qui décident de la palette affichée (suivre le système,
 * suivre son contraste). Le moteur reste la source de vérité ; une copie absente ou illisible est
 * ignorée, et réécrite dès que les réglages sont lus.
 */
import { isPaletteId } from './palettes';
import { keepSidebarLayout, pairedTheme, parseTheme, type Theme } from './tokens';

/** Clé du stockage local, au nom d'Inkoi comme celles créées depuis le renommage (ADR 0015). */
export const BOOT_KEY = 'inkoi.theme.boot';
/** Version du format : une copie d'un autre format est ignorée. */
const VERSION = 1;

export interface BootAppearance {
  theme: Theme;
  /**
   * Copie dans « Mes thèmes » du thème personnel affiché, quand la liste est lisible : la première
   * image fait le même calcul que le magasin (`shownTheme`). Absente d'une copie plus ancienne.
   */
  personal?: Theme;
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
    const personal = isObject(data.personal) && isPaletteId(data.personal.palette);
    return {
      theme: parseTheme(data.theme),
      ...(personal && { personal: parseTheme(data.personal) }),
      followSystem: data.followSystem !== false,
      systemContrast: data.systemContrast !== false,
    };
  } catch {
    // Stockage refusé (navigation privée) ou JSON abîmé : comme s'il n'y avait pas de copie.
    return null;
  }
}

/** Écrit la copie. Un stockage plein ou refusé n'est pas une erreur : la copie manquera. */
export function writeBootAppearance({
  theme,
  personal,
  followSystem,
  systemContrast,
}: BootAppearance) {
  try {
    window.localStorage.setItem(
      BOOT_KEY,
      JSON.stringify({ v: VERSION, theme, personal, followSystem, systemContrast }),
    );
  } catch {
    // Rien : la première image du prochain lancement attendra les réglages.
  }
}

/** `theme` est le thème personnel dont `copy` est la copie, affiché sur la palette de celle-ci. */
const onCopyPalette = (theme: Theme, copy: Theme | undefined): copy is Theme =>
  !!copy && copy.id === theme.id && copy.palette === theme.palette;

/**
 * Un thème personnel affiché sur la palette de sa copie (« Mes thèmes ») montre sa copie, couleurs
 * comprises ; la disposition de la barre latérale reste celle de l'écran. Sur la palette associée,
 * il reste tel quel : ses couleurs, propres à une famille, n'y suivent pas (`pairedTheme`).
 */
export function withCopy(theme: Theme, copy: Theme | undefined): Theme {
  return onCopyPalette(theme, copy) ? keepSidebarLayout(copy, theme) : theme;
}

/**
 * Des couleurs personnalisées figent la famille : le suivi du système les effacerait, sans rien
 * pour les rendre. Pas celles d'un thème personnel affiché sur la palette de sa copie : ce sont
 * celles de la copie (`withCopy`), que le retour sur cette palette rend.
 */
const fixesFamily = (theme: Theme, copy: Theme | undefined) =>
  !!theme.colors && !onCopyPalette(theme, copy);

/**
 * Thème affiché : `theme`, ou son thème associé si le système est de l'autre luminosité et que le
 * thème le suit, puis la copie s'il est sur la palette de celle-ci (`withCopy`). Un seul calcul,
 * pour la première image (`firstTheme`) comme pour le magasin (`store/theme.ts`) : que le thème
 * choisi (`ui.theme`) porte les couleurs de la copie ou non, le lancement suivant affiche la même
 * chose, et une relecture de la liste n'a rien à écrire.
 */
export function shownTheme(
  theme: Theme,
  copy: Theme | undefined,
  followSystem: boolean,
  systemDark: boolean,
): Theme {
  const follows = followSystem && theme.dark !== systemDark && !fixesFamily(theme, copy);
  return withCopy(follows ? keepSidebarLayout(pairedTheme(theme), theme) : theme, copy);
}

/**
 * Thème de la première image : celui de la copie de l'apparence, passé par la même règle que le
 * magasin (`shownTheme`).
 */
export function firstTheme(copy: BootAppearance, systemDark: boolean): Theme {
  return shownTheme(copy.theme, copy.personal, copy.followSystem, systemDark);
}
