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
