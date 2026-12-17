/**
 * Place réelle des émojis dans leur police, mesurée une fois sur la machine. Chaque système a la
 * sienne (Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji…), avec une largeur et une hauteur
 * sur la ligne différentes : un réglage écrit pour l'une décale les autres.
 */
export interface EmojiMetrics {
  /** Plus grand côté du dessin, pour un corps de 1. */
  ink: number;
  /** Milieu du dessin par rapport au milieu de l'avance (positif : à droite). */
  x: number;
  /** Milieu du dessin au-dessus de la ligne de base. */
  y: number;
}

/** Police des émojis seule : la mesure et l'affichage doivent tomber sur la même. */
export const EMOJI_FONT =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Twemoji Mozilla", sans-serif';

/** Sans canevas (tests) : un émoji moyen. */
export const DEFAULT_EMOJI_METRICS: EmojiMetrics = { ink: 1.2, x: 0, y: 0.35 };

/** Émojis qui remplissent leur place, en rond et en carré. */
const SAMPLES = ['😀', '🌍', '📅'];
/** Corps de la mesure, et celui du dessin. */
export const EMOJI_BODY = 64;
const SIDE = EMOJI_BODY * 3;

/** Bords du dessin laissé dans une image carrée, ou `null` si elle est vide. */
export function inkBounds(data: Uint8ClampedArray, side: number) {
  let left = side;
  let top = side;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      if (data[(y * side + x) * 4 + 3] < 32) continue;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
    }
  return right < 0 ? null : { left, top, right, bottom };
}

function measure(): EmojiMetrics {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return DEFAULT_EMOJI_METRICS;
  ctx.font = `${EMOJI_BODY}px ${EMOJI_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  // Les échantillons se superposent : on garde la place qu'ils prennent à eux tous.
  for (const sample of SAMPLES) ctx.fillText(sample, SIDE / 2, SIDE / 2);
  const bounds = inkBounds(ctx.getImageData(0, 0, SIDE, SIDE).data, SIDE);
  if (!bounds) return DEFAULT_EMOJI_METRICS;
  const { left, top, right, bottom } = bounds;
  return {
    ink: Math.max(right - left, bottom - top) / EMOJI_BODY,
    x: ((left + right) / 2 - SIDE / 2) / EMOJI_BODY,
    y: (SIDE / 2 - (top + bottom) / 2) / EMOJI_BODY,
  };
}

let known: EmojiMetrics | null = null;

/** Mesure de la police d'émojis, faite au premier émoji affiché. */
export function emojiMetrics(): EmojiMetrics {
  if (known) return known;
  try {
    known = measure();
  } catch {
    known = DEFAULT_EMOJI_METRICS;
  }
  return known;
}
