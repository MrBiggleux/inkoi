import type { CSSProperties } from 'react';
import { withAppearance } from '@/features/library/model';
import {
  PAGE_ACCENTS,
  PAGE_BACKDROPS,
  PAGE_BACKGROUNDS,
  PAGE_ON_ACCENT,
  PAGE_TEXTS,
  type PageAccentId,
  type PageBackdropId,
  type PageBackgroundId,
  type PageTextId,
  type ShellTint,
  type ShellTints,
} from '@/features/theme/contentColors';
import { paletteInfo, type CodeColorsId, type PaletteId } from '@/features/theme/palettes';
import {
  CONTENT_WIDTH,
  FONT_STACKS,
  type ContentWidth,
  type FontStack,
  type Shadow,
} from '@/features/theme/tokens';

/**
 * Apparence d'une page, d'un carnet ou d'un dossier (#89, ADR 0010 couche 3) : police, papier,
 * accent, largeur et fond, gardés dans `page_meta.appearance.page` (synchronisés avec la page) et
 * appliqués en variables CSS **locales** sur le conteneur de la page, jamais sur `:root`. Un
 * réglage absent suit le thème. Logique pure, testée (`model.test.ts`).
 */

export const PAPERS = ['plain', 'lined', 'dotted', 'grid'] as const;
export type Paper = (typeof PAPERS)[number];

export const WIDTHS: ContentWidth[] = ['narrow', 'medium', 'wide', 'full'];
export const FONTS = Object.keys(FONT_STACKS) as FontStack[];

/**
 * Style par défaut des séparateurs de la page (#315, #316) : trait, trait épais, tirets, points
 * espacés, motif de points, trait à la main (sans réglage : le trait fin du thème).
 */
export const DIVIDERS = ['line', 'thick', 'dashed', 'dots', 'pattern', 'hand'] as const;
export type Divider = (typeof DIVIDERS)[number];

/**
 * Ambiance fixe d'une page (ADR 0019 §4) : `dark`, la page reste sombre sous un thème clair
 * (« Minuit », « Soir de fête »…). Sans réglage, elle suit la famille du thème.
 */
export const LOOK_MOODS = ['dark'] as const;
export type LookMood = (typeof LOOK_MOODS)[number];

export interface PageLook {
  font?: FontStack;
  paper?: Paper;
  accent?: PageAccentId;
  width?: ContentWidth;
  /** Couleur du document (de la feuille, en mode feuille). */
  background?: PageBackgroundId;
  /** Mode « feuille » (#315) : la page est une feuille délimitée posée sur un arrière-plan. */
  sheet?: boolean;
  /** Arrière-plan de la feuille : teinte ou dégradé… */
  backdrop?: PageBackdropId;
  /** …ou image (`data:image/…` réduite, ou `https:`), qui l'emporte. */
  backdropImage?: string;
  text?: PageTextId;
  divider?: Divider;
  /** Ambiance fixe : la page porte sa propre famille, quel que soit le thème. */
  mood?: LookMood;
}

/** Clés de l'apparence, pour tout remettre au thème ou appliquer un style complet. */
export const LOOK_KEYS = [
  'font',
  'paper',
  'accent',
  'width',
  'background',
  'sheet',
  'backdrop',
  'backdropImage',
  'text',
  'divider',
  'mood',
] as const satisfies readonly (keyof PageLook)[];

/** Patch qui remplace toute l'apparence par `look` (un réglage absent revient au thème). */
export function replaceLook(look: PageLook): { [K in keyof PageLook]: PageLook[K] | null } {
  return Object.fromEntries(LOOK_KEYS.map((k) => [k, look[k] ?? null])) as {
    [K in keyof PageLook]: PageLook[K] | null;
  };
}

/** Image d'arrière-plan acceptée : intégrée (image réduite) ou en `https:`, sans guillemet. */
export function isBackdropImage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^(data:image\/(png|jpeg|webp|gif);base64,|https:\/\/)/i.test(value) &&
    !/["'\\()\s]/.test(value.replace(/^data:[^,]*,/, ''))
  );
}

const ACCENT_IDS = PAGE_ACCENTS.map((a) => a.id);
const BACKGROUND_IDS = PAGE_BACKGROUNDS.map((b) => b.id);
const BACKDROP_IDS = PAGE_BACKDROPS.map((b) => b.id);
const TEXT_IDS = PAGE_TEXTS.map((c) => c.id);

/** Apparence lue ; une valeur inconnue (version plus récente, fichier modifié) est ignorée. */
export function readLook(appearance: unknown): PageLook {
  const raw = (appearance as { page?: Record<string, unknown> } | null | undefined)?.page;
  if (!raw || typeof raw !== 'object') return {};
  const pick = <T extends string>(value: unknown, allowed: readonly T[]) =>
    allowed.includes(value as T) ? (value as T) : undefined;
  const look: PageLook = {
    font: pick(raw.font, FONTS),
    paper: pick(raw.paper, PAPERS),
    accent: pick(raw.accent, ACCENT_IDS),
    width: pick(raw.width, WIDTHS),
    background: pick(raw.background, BACKGROUND_IDS),
    sheet: raw.sheet === true ? true : undefined,
    backdrop: pick(raw.backdrop, BACKDROP_IDS),
    backdropImage: isBackdropImage(raw.backdropImage) ? raw.backdropImage : undefined,
    text: pick(raw.text, TEXT_IDS),
    divider: pick(raw.divider, DIVIDERS),
    mood: pick(raw.mood, LOOK_MOODS),
  };
  return Object.fromEntries(Object.entries(look).filter(([, v]) => v !== undefined));
}

/**
 * Apparence avec un réglage changé ; `null` le rend au thème. Rien ne reste : la partie `page`
 * disparaît (la page n'a plus de ligne de métadonnées si rien d'autre n'y est).
 */
export function withLook(
  appearance: unknown,
  patch: { [K in keyof PageLook]?: PageLook[K] | null },
): unknown {
  const next: Record<string, unknown> = { ...readLook(appearance), ...patch };
  for (const key of Object.keys(next)) if (next[key] == null) delete next[key];
  return withAppearance(appearance, 'page', Object.keys(next).length ? next : null);
}

/** Variables locales et attributs du conteneur de la page (lus par `shell.css`). */
export function lookAttributes(look: PageLook): {
  style: CSSProperties;
  data: Record<string, string>;
} {
  const style: Record<string, string> = {};
  const data: Record<string, string> = {};
  if (look.font) style['--font-content'] = FONT_STACKS[look.font];
  if (look.width) style['--content-width'] = CONTENT_WIDTH[look.width];
  if (look.paper && look.paper !== 'plain') data['data-look-paper'] = look.paper;
  const accent = PAGE_ACCENTS.find((a) => a.id === look.accent);
  if (accent) {
    // Les deux variantes : le CSS prend celle du thème (`data-kind`), et aucune en contraste élevé.
    style['--look-accent-light'] = accent.light;
    style['--look-accent-dark'] = accent.dark;
    style['--look-on-accent-light'] = PAGE_ON_ACCENT.light;
    style['--look-on-accent-dark'] = PAGE_ON_ACCENT.dark;
    data['data-look-accent'] = accent.id;
  }
  const background = PAGE_BACKGROUNDS.find((b) => b.id === look.background);
  if (background) {
    style['--look-bg-light'] = background.light;
    style['--look-bg-dark'] = background.dark;
    data['data-look-bg'] = background.id;
  }
  const text = PAGE_TEXTS.find((c) => c.id === look.text);
  if (text) {
    style['--look-text-light'] = text.light;
    style['--look-text-dark'] = text.dark;
    data['data-look-text'] = text.id;
  }
  if (look.divider) data['data-look-divider'] = look.divider;
  if (look.sheet) {
    data['data-look-sheet'] = 'on';
    const backdrop = PAGE_BACKDROPS.find((b) => b.id === look.backdrop);
    if (look.backdropImage) {
      style['--look-backdrop-image'] = `url("${look.backdropImage}")`;
      data['data-look-backdrop'] = 'image';
    } else if (backdrop) {
      style['--look-backdrop-light'] = backdrop.light;
      style['--look-backdrop-dark'] = backdrop.dark;
      data['data-look-backdrop'] = backdrop.id;
    }
  }
  return { style: style as CSSProperties, data };
}

/**
 * Teinte que la coque prend autour d'une page (ADR 0019 §1) : celle de l'arrière-plan d'une
 * feuille, sinon celle du fond de la page. Aucune pour une page sans fond ni arrière-plan, ni
 * derrière une image : la coque garde alors la palette de l'application. `sheet` : la page est
 * affichée en feuille (un document seulement, comme dans `PageView`).
 */
export function shellTintOf(
  look: PageLook,
  sheet: boolean,
): { id: string; tints: ShellTints } | null {
  if (sheet && look.sheet) {
    if (look.backdropImage) return null;
    const backdrop = PAGE_BACKDROPS.find((b) => b.id === look.backdrop);
    if (backdrop) return { id: `backdrop-${backdrop.id}`, tints: backdrop.shell };
  }
  const background = PAGE_BACKGROUNDS.find((b) => b.id === look.background);
  return background ? { id: `background-${background.id}`, tints: background.shell } : null;
}

/** Jeton de `ShellTint` → nom de sa variable locale (`--shell-<nom>-light`, `-dark`). */
const SHELL_VARS: Record<keyof ShellTint, string> = {
  bg: 'bg',
  elev: 'elev',
  elev2: 'elev-2',
  text: 'text',
  muted: 'muted',
  accent: 'accent',
};

/**
 * Variables locales et attribut du conteneur de la coque (`.app`, lus par `shell.css`), jamais
 * posés sur `:root`. Comme pour la page, les deux variantes : le CSS prend celle du thème
 * (`data-kind`), et aucune en contraste élevé ni en couleurs forcées.
 */
export function shellAttributes(
  look: PageLook,
  sheet: boolean,
): { style: CSSProperties; data: Record<string, string> } {
  const shell = shellTintOf(look, sheet);
  if (!shell) return { style: {}, data: {} };
  const style: Record<string, string> = {};
  for (const side of ['light', 'dark'] as const) {
    for (const [key, name] of Object.entries(SHELL_VARS))
      style[`--shell-${name}-${side}`] = shell.tints[side][key as keyof ShellTint];
    style[`--shell-on-accent-${side}`] = PAGE_ON_ACCENT[side];
  }
  return { style: style as CSSProperties, data: { 'data-shell-tint': shell.id } };
}

/** Ce que l'ambiance lit du thème de l'application : sa palette et ses réglages de famille. */
export interface MoodTheme {
  palette: PaletteId;
  codeColors: CodeColorsId;
  shadow: Shadow;
}

/**
 * Attributs d'une page à l'ambiance fixe (ADR 0019 §4), pour son conteneur et, quand l'interface
 * suit la page, pour celui de la coque. Sous un thème de l'autre famille, ils portent localement
 * la famille voulue (`data-kind`) **et la palette associée** à celle du thème (`data-palette`,
 * `pair` de `palettes.ts`) : tous les jetons suivent alors, états et coloration du code compris,
 * aux contrastes testés de cette palette. Les réglages liés à la famille (coloration du code,
 * ombres) sont repris du thème pour que leurs règles à deux attributs s'appliquent aussi.
 *
 * Rien quand le thème est déjà de cette famille, ni en contraste élevé ou en couleurs forcées :
 * la page suit alors le thème, comme pour le reste de l'apparence par objet.
 *
 * Limite : les couleurs personnalisées du thème, posées en ligne sur `<html>`, ne valent que pour
 * sa famille ; la page à l'ambiance fixe prend la palette associée telle quelle.
 */
export function moodAttributes(
  look: PageLook,
  theme: MoodTheme,
  highContrast: boolean,
): Record<string, string> {
  const palette = paletteInfo(theme.palette);
  if (!look.mood || highContrast || palette.highContrast || palette.kind === look.mood) return {};
  return {
    'data-kind': look.mood,
    'data-palette': palette.pair,
    'data-code-colors': theme.codeColors,
    'data-shadow': theme.shadow,
  };
}

/** Deux apparences identiques, réglage par réglage (un style de la galerie est-il appliqué ?). */
export function sameLook(a: PageLook, b: PageLook): boolean {
  return LOOK_KEYS.every((key) => a[key] === b[key]);
}

/** Style de page enregistré (#92) : une apparence complète, nommée, à réappliquer en un clic. */
export interface SavedLook {
  id: string;
  name: string;
  look: PageLook;
}
export const MAX_SAVED_LOOKS = 100;

/** Styles enregistrés lus (réglage `ui.looks` ou pack) : apparences relues, entrées vides retirées. */
export function readSavedLooks(value: unknown): SavedLook[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((raw) => {
      const r = (raw ?? {}) as { id?: unknown; name?: unknown; look?: unknown };
      const look = readLook({ page: r.look });
      const name =
        typeof r.name === 'string' ? r.name.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
      return {
        id: typeof r.id === 'string' && r.id ? r.id : crypto.randomUUID(),
        name,
        look,
      };
    })
    .filter((s) => s.name && Object.keys(s.look).length > 0)
    .slice(0, MAX_SAVED_LOOKS);
}

/**
 * Familles de la galerie de styles (ADR 0019 §4), dans leur ordre hors saison. Noms traduits :
 * `panels.appearance.families.<id>`.
 */
export const LOOK_FAMILIES = ['light', 'dark', 'material', 'seasonal'] as const;
export type LookFamily = (typeof LOOK_FAMILIES)[number];

/** Jour de l'année, sans l'année : `[mois, jour]`, le mois de 1 à 12. */
export type MonthDay = readonly [month: number, day: number];

/**
 * Période d'un style de saison, bornes comprises ; elle peut passer le Nouvel An (du 27 décembre
 * au 6 janvier). Elle ne sert qu'à ordonner la galerie (`gallery.ts`) : le style reste proposé
 * toute l'année.
 */
export interface Season {
  from: MonthDay;
  to: MonthDay;
}

export interface LookPreset {
  id: string;
  family: LookFamily;
  look: PageLook;
  season?: Season;
}

/**
 * Galerie « Tous les styles » (#315, ADR 0019 §4) : préréglages complets, appliqués en un clic (ils
 * remplacent toute l'apparence), rangés par famille. Noms traduits : `panels.appearance.presets.<id>`.
 * Les identifiants ne changent pas : ils nomment les styles dans les traductions et les tests, et
 * une page ne garde que son apparence, jamais le nom du style qui l'a donnée.
 *
 * Un style « toujours sombre » (`mood: 'dark'`) garde sa variante sombre sous un thème clair
 * (`moodAttributes`) ; les autres suivent la famille du thème.
 */
export const LOOK_PRESETS = [
  // --- Clairs. ---
  {
    id: 'paper',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'linen',
      background: 'cream',
      text: 'walnut',
      font: 'literata',
      divider: 'hand',
    },
  },
  {
    id: 'garden',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'moss',
      background: 'sage',
      accent: 'sage',
      text: 'forest',
      font: 'humanist',
      divider: 'pattern',
    },
  },
  {
    id: 'lagoon',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'lagoon',
      background: 'sky',
      accent: 'teal',
      text: 'ink',
      font: 'geometric',
      divider: 'line',
    },
  },
  {
    id: 'sunrise',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'sunrise',
      background: 'rose',
      accent: 'berry',
      font: 'fraunces',
      divider: 'hand',
    },
  },
  {
    id: 'twilight',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'twilight',
      background: 'lavender',
      accent: 'plum',
      text: 'plum',
      font: 'serif',
      divider: 'pattern',
    },
  },
  {
    id: 'orchard',
    family: 'light',
    look: {
      sheet: true,
      backdrop: 'orchard',
      background: 'cream',
      accent: 'sage',
      text: 'forest',
      font: 'serif',
      divider: 'dashed',
    },
  },
  // --- Sombres : toujours sombres, quel que soit le thème. ---
  {
    id: 'midnight',
    family: 'dark',
    look: {
      sheet: true,
      backdrop: 'midnight',
      background: 'periwinkle',
      accent: 'plum',
      text: 'ink',
      font: 'literata',
      divider: 'line',
      mood: 'dark',
    },
  },
  {
    id: 'inkwell',
    family: 'dark',
    look: {
      sheet: true,
      backdrop: 'inkwell',
      background: 'sky',
      accent: 'ink',
      text: 'ink',
      font: 'inter',
      divider: 'line',
      mood: 'dark',
    },
  },
  {
    id: 'embers',
    family: 'dark',
    look: {
      sheet: true,
      backdrop: 'embers',
      background: 'peach',
      accent: 'terracotta',
      text: 'walnut',
      font: 'fraunces',
      divider: 'hand',
      mood: 'dark',
    },
  },
  {
    id: 'nightForest',
    family: 'dark',
    look: {
      sheet: true,
      backdrop: 'undergrowth',
      background: 'mint',
      accent: 'sage',
      text: 'forest',
      font: 'serif',
      divider: 'hand',
      mood: 'dark',
    },
  },
  // --- Matières. ---
  {
    id: 'studio',
    family: 'material',
    look: { sheet: true, backdrop: 'stone', accent: 'ink', text: 'graphite', divider: 'line' },
  },
  {
    id: 'journal',
    family: 'material',
    look: { paper: 'lined', background: 'cream', font: 'caveat', accent: 'terracotta' },
  },
  {
    id: 'kraft',
    family: 'material',
    look: {
      sheet: true,
      backdrop: 'kraft',
      background: 'cream',
      accent: 'terracotta',
      text: 'walnut',
      font: 'slab',
      divider: 'dashed',
    },
  },
  {
    id: 'linen',
    family: 'material',
    look: {
      sheet: true,
      backdrop: 'weave',
      background: 'sand',
      accent: 'ink',
      text: 'walnut',
      font: 'serif',
      divider: 'line',
    },
  },
  {
    id: 'slate',
    family: 'material',
    look: {
      sheet: true,
      backdrop: 'slate',
      background: 'pearl',
      accent: 'ink',
      text: 'graphite',
      font: 'inter',
      divider: 'dots',
      mood: 'dark',
    },
  },
  {
    id: 'watercolor',
    family: 'material',
    look: {
      sheet: true,
      backdrop: 'watercolor',
      background: 'pearl',
      accent: 'teal',
      text: 'ink',
      font: 'fraunces',
      divider: 'hand',
    },
  },
  // --- Saisons et fêtes : ceux du moment passent en tête (`gallery.ts`). ---
  {
    id: 'festive',
    family: 'seasonal',
    season: { from: [12, 1], to: [12, 26] },
    look: {
      sheet: true,
      backdrop: 'lights',
      background: 'mint',
      accent: 'brass',
      text: 'walnut',
      font: 'fraunces',
      divider: 'pattern',
      mood: 'dark',
    },
  },
  {
    id: 'firstSnow',
    family: 'seasonal',
    season: { from: [12, 1], to: [2, 29] },
    look: {
      sheet: true,
      backdrop: 'snow',
      background: 'sky',
      accent: 'ink',
      text: 'ink',
      font: 'geometric',
      divider: 'dots',
    },
  },
  {
    id: 'newYear',
    family: 'seasonal',
    season: { from: [12, 27], to: [1, 6] },
    look: {
      sheet: true,
      backdrop: 'glitter',
      background: 'periwinkle',
      accent: 'brass',
      text: 'bronze',
      font: 'fraunces',
      divider: 'dots',
      mood: 'dark',
    },
  },
  {
    id: 'spring',
    family: 'seasonal',
    season: { from: [3, 20], to: [6, 20] },
    look: {
      sheet: true,
      backdrop: 'blossom',
      background: 'mint',
      accent: 'berry',
      text: 'forest',
      font: 'literata',
      divider: 'hand',
    },
  },
  {
    id: 'cinnamon',
    family: 'seasonal',
    season: { from: [9, 22], to: [11, 30] },
    look: {
      sheet: true,
      backdrop: 'cinnamon',
      background: 'cream',
      accent: 'terracotta',
      text: 'walnut',
      font: 'literata',
      divider: 'hand',
    },
  },
  {
    id: 'pumpkin',
    family: 'seasonal',
    season: { from: [10, 15], to: [11, 2] },
    look: {
      sheet: true,
      backdrop: 'pumpkin',
      background: 'peach',
      accent: 'brass',
      text: 'walnut',
      font: 'fraunces',
      divider: 'thick',
      mood: 'dark',
    },
  },
  // Sans période : une fête qui tombe n'importe quel jour.
  {
    id: 'birthday',
    family: 'seasonal',
    look: {
      sheet: true,
      backdrop: 'confetti',
      background: 'rose',
      accent: 'berry',
      text: 'plum',
      font: 'fraunces',
      divider: 'pattern',
    },
  },
] as const satisfies readonly LookPreset[];
export type LookPresetId = (typeof LOOK_PRESETS)[number]['id'];
