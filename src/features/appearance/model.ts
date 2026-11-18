import type { CSSProperties } from 'react';
import { withAppearance } from '@/features/library/model';
import {
  PAGE_ACCENTS,
  PAGE_BACKGROUNDS,
  PAGE_ON_ACCENT,
  type PageAccentId,
  type PageBackgroundId,
} from '@/features/theme/contentColors';
import {
  CONTENT_WIDTH,
  FONT_STACKS,
  type ContentWidth,
  type FontStack,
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

export interface PageLook {
  font?: FontStack;
  paper?: Paper;
  accent?: PageAccentId;
  width?: ContentWidth;
  background?: PageBackgroundId;
}

const ACCENT_IDS = PAGE_ACCENTS.map((a) => a.id);
const BACKGROUND_IDS = PAGE_BACKGROUNDS.map((b) => b.id);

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
  return { style: style as CSSProperties, data };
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
