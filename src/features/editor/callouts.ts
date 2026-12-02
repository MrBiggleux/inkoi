import { isImageIcon } from '@/lib/pageIcon';

/**
 * Styles et modèles d'encadré, façon Craft : quatre styles (fond et cadre, cadre seul, bordure
 * gauche avec fond, bordure gauche seule) et des modèles prêts à l'emploi (Info, Astuce,
 * Avertissement…), qui ne sont qu'une icône et une couleur. Sans icône, l'encadré n'en montre
 * pas (`emoji` vide). Module pur, testé (`callouts.test.ts`).
 */

export const CALLOUT_LOOKS = ['filled', 'outline', 'bar', 'line'] as const;
export type CalloutLook = (typeof CALLOUT_LOOKS)[number];

/** Style d'un encadré (attribut `look`) ; absent ou inconnu : `filled`, le style historique. */
export const calloutLook = (value: unknown): CalloutLook =>
  (CALLOUT_LOOKS as readonly unknown[]).includes(value) ? (value as CalloutLook) : 'filled';

export const CALLOUT_PRESETS = [
  { id: 'info', emoji: 'ℹ️', color: 'blue' },
  { id: 'tip', emoji: '💡', color: 'green' },
  { id: 'note', emoji: '📝', color: 'gray' },
  { id: 'warning', emoji: '⚠️', color: 'yellow' },
  { id: 'danger', emoji: '⛔', color: 'red' },
  { id: 'success', emoji: '✅', color: 'green' },
  { id: 'question', emoji: '❓', color: 'purple' },
] as const;
export type CalloutPreset = (typeof CALLOUT_PRESETS)[number];
export type CalloutPresetId = CalloutPreset['id'];

/** Modèle dont l'encadré porte l'icône et la couleur, s'il y en a un. */
export const presetOf = (attrs: { emoji?: unknown; color?: unknown }): CalloutPresetId | null =>
  CALLOUT_PRESETS.find((p) => p.emoji === attrs.emoji && p.color === attrs.color)?.id ?? null;

/** Attributs d'un nouvel encadré tiré d'un modèle (le style par défaut est gardé). */
export const presetAttrs = (id: CalloutPresetId) => {
  const preset = CALLOUT_PRESETS.find((p) => p.id === id)!;
  return { emoji: preset.emoji, color: preset.color };
};

/** Icône d'un encadré créé sans en choisir (schéma, imports). */
export const DEFAULT_CALLOUT_EMOJI = '💡';

/**
 * Icône d'un encadré, lue dans son attribut `emoji` (le nom est resté, la valeur s'est élargie) :
 *
 * - `none` : chaîne vide, l'encadré n'a pas d'icône ;
 * - `text` : un emoji, quel qu'il soit (sélecteur des pages, imports de Notion et de Craft), ou un
 *   court texte (« ✓ », « → », « Note: ») qui ne commence pas par un schéma écarté (`SCHEME`) :
 *   montré tel quel, comme avant ;
 * - `image` : une icône image, comme celle d'une page (`isImageIcon` : image `data:` d'une icône
 *   personnelle, adresse `https:` d'une icône importée de Notion) ;
 * - `unknown` : une valeur qui commence par un schéma écarté, ou un long texte : l'encadré montre
 *   l'icône par défaut, et la valeur reste dans le contenu, jamais effacée.
 *
 * Une version d'avant ce choix montre une icône image comme du texte dans le bouton de l'icône,
 * sans la réécrire : choisir une autre icône la remplace, rien d'autre ne la touche.
 */
export type CalloutIcon =
  | { kind: 'none' }
  | { kind: 'text'; text: string }
  | { kind: 'image'; src: string }
  | { kind: 'unknown' };

/** Longueur d'un emoji composé (famille, drapeau de région, teinte de peau), en unités UTF-16. */
const MAX_TEXT = 32;
/**
 * Schémas d'adresse écartés d'une icône : une valeur qui commence ainsi n'est pas montrée comme un
 * texte. C'est une liste d'exclusion, pas une reconnaissance des adresses : « Note: » ou « TODO: »
 * restent un texte, et une valeur hors liste (« ms-settings:x », « //hôte/x », « www.x.fr ») aussi,
 * sans danger, puisqu'elle n'est qu'écrite, jamais suivie ni chargée.
 */
const SCHEME = /^(https?|data|javascript|vbscript|file|blob|ftp|mailto|tel|asset|tauri|about):/i;

export function calloutIcon(value: unknown): CalloutIcon {
  if (value === '') return { kind: 'none' };
  if (typeof value !== 'string') return { kind: 'unknown' };
  // `isImageIcon` est un garde de type : appelé sur une copie, il ne restreint pas `value`.
  const text: string = value;
  if (isImageIcon(`${text}`)) return { kind: 'image', src: text };
  if (text.length <= MAX_TEXT && !SCHEME.test(text)) return { kind: 'text', text };
  return { kind: 'unknown' };
}
