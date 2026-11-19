/**
 * Langues de vérification orthographique : dictionnaires Hunspell embarqués (paquets
 * `dictionary-*`), chargés à la demande. Aucun service en ligne. Repris de Gitsune, limité aux
 * langues de l'interface (plus l'anglais britannique) : chaque dictionnaire alourdit
 * l'installateur. Les noms sont ceux des langues elles-mêmes (ils ne se traduisent pas).
 */
// i18n-ignore : noms des langues dans leur propre langue, jamais traduits.
export const SPELL_LANGUAGES = [
  { id: 'fr', name: 'Français' },
  { id: 'en', name: 'English (US)' },
  { id: 'en-gb', name: 'English (UK)' },
  { id: 'sr-latn', name: 'Srpski (latinica)' },
] as const;

export type SpellLanguage = (typeof SPELL_LANGUAGES)[number]['id'];

export const isSpellLanguage = (id: unknown): id is SpellLanguage =>
  SPELL_LANGUAGES.some((l) => l.id === id);

/** Langues vérifiées par défaut : celle de l'interface, plus l'anglais (notes mixtes). */
export function defaultSpellLanguages(uiLanguage: string): SpellLanguage[] {
  if (uiLanguage === 'fr') return ['fr', 'en'];
  if (uiLanguage === 'sr') return ['sr-latn', 'en'];
  return ['en'];
}
