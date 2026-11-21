import { currentLocale, t } from '@/i18n';
import type { Tone } from './model';

/**
 * Motifs de la bibliothèque de décorations (#91) : identifiants et teintes. Les dessins sont dans
 * `library.tsx`.
 */

/** Jeton du thème de chaque teinte. */
export const TONE_VAR: Record<Tone, string> = {
  accent: 'var(--accent)',
  ok: 'var(--ok)',
  warn: 'var(--warn)',
  error: 'var(--error)',
  muted: 'var(--text-muted)',
};

export const STICKER_IDS = [
  'star',
  'heart',
  'flower',
  'leaf',
  'sun',
  'cloud',
  'sparkle',
  'check',
  'arrow',
  'bookmark',
] as const;
export type StickerId = (typeof STICKER_IDS)[number];

export const WASHI = ['stripes', 'dots', 'grid', 'zigzag', 'plain'] as const;
export type WashiId = (typeof WASHI)[number];

export const STAMPS = ['done', 'important', 'review', 'favorite', 'date'] as const;
export type StampId = (typeof STAMPS)[number];

/** Texte d'un tampon (`date:AAAA-MM-JJ` : la date posée, dans la langue de l'interface). */
export function stampText(ref: string): string {
  if (ref.startsWith('date:')) {
    const day = new Date(`${ref.slice(5)}T12:00`);
    return Number.isNaN(day.getTime())
      ? ''
      : day.toLocaleDateString(currentLocale(), {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        });
  }
  return STAMPS.includes(ref as StampId) && ref !== 'date'
    ? t(`decor.stamps.${ref as Exclude<StampId, 'date'>}`)
    : '';
}

/** Largeur utile dans le cadre intérieur d'un tampon (unités du dessin, cadre de 176). */
export const STAMP_TEXT_WIDTH = 156;
/** Chasse moyenne d'une capitale grasse, en part de la taille des lettres, et espacement. */
const CAP_WIDTH = 0.72;
const STAMP_SPACING = 2;

/**
 * Taille du texte d'un tampon (#91) pour qu'il tienne dans son cadre : 26 au plus, réduite selon
 * la longueur, 13 au moins. `squeeze` : trop large même à la plus petite taille, le texte est
 * resserré à la largeur du cadre (`textLength` du SVG).
 */
export function stampFit(text: string): { size: number; squeeze: boolean } {
  const n = Math.max(1, [...text].length);
  const fits = (STAMP_TEXT_WIDTH - STAMP_SPACING * n) / (CAP_WIDTH * n);
  const size = Math.max(13, Math.min(26, Math.floor(fits)));
  return { size, squeeze: n * (size * CAP_WIDTH + STAMP_SPACING) > STAMP_TEXT_WIDTH };
}
