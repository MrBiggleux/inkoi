import { CONTENT_GRADIENTS } from './contentColors';

/**
 * Dégradé posé sur du texte, un surlignage ou le fond d'un bloc.
 *
 * Dans la page, c'est **une chaîne courte à la forme fixe**, jamais du CSS : l'identifiant d'un
 * dégradé nommé (`sunset`), ou un angle entier et deux ou trois couleurs (`45 #df4f12 #ad5cd6`).
 * Une chaîne et non un objet : Yjs et `y-tiptap` comparent les attributs un à un par `===` ; un objet
 * passerait pour changé à chaque frappe. Tout ce qui est lu (page, collage, synchronisation, import)
 * passe par `readGradient` ; le CSS est construit à partir de ce qu'elle rend.
 */
export interface Gradient {
  /** Degrés, 0 à 359, comme `linear-gradient` (90 : de gauche à droite). */
  angle: number;
  /** Deux ou trois couleurs `#rrggbb`. */
  stops: string[];
}

export const MAX_STOPS = 3;
const CUSTOM = /^(0|[1-9]\d{0,2})((?: #[0-9a-f]{6}){2,3})$/;

/** Dégradé enregistré ; `null` si la valeur n'a pas exactement une des deux formes connues. */
export function readGradient(value: unknown): Gradient | null {
  if (typeof value !== 'string') return null;
  const named = CONTENT_GRADIENTS.find((g) => g.id === value);
  if (named) return { angle: named.angle, stops: named.stops };
  const match = CUSTOM.exec(value);
  if (!match || Number(match[1]) >= 360) return null;
  return { angle: Number(match[1]), stops: match[2].trim().split(' ') };
}

/** Forme enregistrée d'un dégradé personnalisé. */
export const writeGradient = ({ angle, stops }: Gradient) =>
  [((Math.round(angle) % 360) + 360) % 360, ...stops].join(' ');

/** Dégradé CSS ; `color` adapte chaque couleur (surlignage translucide). */
export const gradientCss = ({ angle, stops }: Gradient, color = (stop: string) => stop) =>
  `linear-gradient(${angle}deg, ${stops.map(color).join(', ')})`;

/** Couleur unie qui tient lieu du dégradé là où il ne peut pas s'afficher : la première. */
export const solidOfGradient = ({ stops }: Gradient) => stops[0];

/**
 * Emojis d'un texte en dégradé : peints comme le reste (des lettres qui découpent un fond), ils
 * deviendraient des silhouettes. L'éditeur et l'export HTML leur rendent leurs couleurs.
 */
export const EMOJI =
  /(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F)[\p{Emoji_Modifier}\p{Extended_Pictographic}\uFE0F\u200D]*/gu;
