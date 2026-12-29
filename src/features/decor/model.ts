/**
 * Décorations (#91) : autocollants, washi tapes, tampons et images importées, posés librement
 * sur un document ou une page de carnet. Coordonnées dans une page large de `DECOR_WIDTH`
 * unités (le carnet : ses propres unités ; un document : sa largeur), centre de l'objet, taille
 * = largeur. Logique pure, testée (`model.test.ts`).
 */

export const DECOR_WIDTH = 1000;
/** Décorations par page, au plus (le contenu reste léger). */
export const MAX_DECORATIONS = 100;

export const DECOR_TYPES = ['sticker', 'washi', 'stamp', 'image'] as const;
export type DecorType = (typeof DECOR_TYPES)[number];
/** Les motifs intégrés (`library.tsx`) : tout, sauf une image importée. */
export type BuiltinType = Exclude<DecorType, 'image'>;

/** Teintes, prises aux jetons du thème : la décoration suit le thème et le contraste élevé. */
export const TONES = ['accent', 'ok', 'warn', 'error', 'muted'] as const;
export type Tone = (typeof TONES)[number];

export interface Decoration {
  id: string;
  type: DecorType;
  /** Motif intégré (`library.tsx`) ou pièce jointe (`image`). */
  ref: string;
  tone: Tone;
  /** Centre, en unités de page. */
  x: number;
  y: number;
  /** Largeur, en unités de page. */
  size: number;
  /** Rotation, en degrés (-180 à 180). */
  rotate: number;
}

export const SIZE = { min: 24, max: 800 } as const;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const finite = (n: unknown, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? n : fallback;

/** Angle ramené entre -180 et 180. */
export const normalizeAngle = (deg: number) => {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Object.is(a, -0) ? 0 : a;
};

/** Décorations lues (contenu d'une page) : entrées invalides retirées, valeurs bornées. */
export function readDecorations(value: unknown): Decoration[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (d): d is Decoration =>
        !!d &&
        typeof d === 'object' &&
        typeof (d as Decoration).id === 'string' &&
        DECOR_TYPES.includes((d as Decoration).type) &&
        typeof (d as Decoration).ref === 'string' &&
        (d as Decoration).ref.length > 0 &&
        (d as Decoration).ref.length < 200,
    )
    .slice(0, MAX_DECORATIONS)
    .map((d) => ({
      id: d.id,
      type: d.type,
      ref: d.ref,
      tone: TONES.includes(d.tone) ? d.tone : 'accent',
      x: clamp(finite(d.x, DECOR_WIDTH / 2), -DECOR_WIDTH, DECOR_WIDTH * 2),
      y: clamp(finite(d.y, 100), -1000, 100_000),
      size: clamp(finite(d.size, 120), SIZE.min, SIZE.max),
      rotate: normalizeAngle(finite(d.rotate, 0)),
    }));
}

/** Largeur par défaut d'une décoration posée. */
export const DEFAULT_SIZE: Record<DecorType, number> = {
  sticker: 110,
  washi: 260,
  stamp: 180,
  image: 220,
};

/** Rapport hauteur / largeur des motifs intégrés (les images gardent le leur). */
export const ASPECT: Record<BuiltinType, number> = {
  sticker: 1,
  washi: 0.2,
  stamp: 0.42,
};

/** Rotation d'une décoration posée : washi tape et tampon légèrement de biais, comme à la main. */
export const TILT: Record<DecorType, number> = { sticker: 0, washi: -4, stamp: -6, image: 0 };

export function createDecoration(
  type: DecorType,
  ref: string,
  tone: Tone,
  at: { x: number; y: number },
  id: string = crypto.randomUUID(),
): Decoration {
  return { id, type, ref, tone, x: at.x, y: at.y, size: DEFAULT_SIZE[type], rotate: TILT[type] };
}

/**
 * Geste au clavier sur la décoration qui a le focus : flèches (Maj : ×10), `[` et `]`
 * (rotation de 15°, Maj : 1°), `+` et `-` (taille ±10 %). `null` : touche sans effet.
 */
export function keyboardChange(
  d: Decoration,
  key: string,
  shift: boolean,
): Partial<Decoration> | null {
  const step = shift ? 50 : 5;
  switch (key) {
    case 'ArrowLeft':
      return { x: d.x - step };
    case 'ArrowRight':
      return { x: d.x + step };
    case 'ArrowUp':
      return { y: d.y - step };
    case 'ArrowDown':
      return { y: d.y + step };
    case '[':
      return { rotate: normalizeAngle(d.rotate - (shift ? 1 : 15)) };
    case ']':
      return { rotate: normalizeAngle(d.rotate + (shift ? 1 : 15)) };
    case '+':
    case '=':
      return { size: clamp(Math.round(d.size * 1.1), SIZE.min, SIZE.max) };
    case '-':
      return { size: clamp(Math.round(d.size / 1.1), SIZE.min, SIZE.max) };
    default:
      return null;
  }
}

/** Angle (degrés) du pointeur autour du centre, 0 vers le haut : poignée de rotation. */
export function angleFrom(center: { x: number; y: number }, point: { x: number; y: number }) {
  return normalizeAngle((Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI + 90);
}

/**
 * Largeur après un glisser de la poignée de taille : proportionnelle à l'éloignement du
 * centre, bornée.
 */
export function resizeFrom(
  start: { size: number; distance: number },
  center: { x: number; y: number },
  point: { x: number; y: number },
) {
  const distance = Math.hypot(point.x - center.x, point.y - center.y);
  if (start.distance <= 0) return start.size;
  return clamp(Math.round((start.size * distance) / start.distance), SIZE.min, SIZE.max);
}

/** Liste avec une décoration remplacée (ou retirée : `null`). */
export function updateDecoration(
  list: readonly Decoration[],
  id: string,
  change: Partial<Decoration> | null,
): Decoration[] {
  return change === null
    ? list.filter((d) => d.id !== id)
    : list.map((d) => (d.id === id ? { ...d, ...change, id } : d));
}

/** Met une décoration au premier plan (dernière dessinée). */
export function bringToFront(list: readonly Decoration[], id: string): Decoration[] {
  const target = list.find((d) => d.id === id);
  return target ? [...list.filter((d) => d.id !== id), target] : [...list];
}

/**
 * Partie visible de la page à l'écran (zone principale, bornée par la fenêtre) : une décoration
 * se pose en son milieu, quel que soit l'élément qui défile.
 */
export function visibleArea(): { top: number; height: number } {
  const main = document.querySelector('main.main')?.getBoundingClientRect();
  const top = Math.max(0, main?.top ?? 0);
  const bottom = Math.min(window.innerHeight, main?.bottom ?? window.innerHeight);
  return { top, height: Math.max(0, bottom - top) };
}
