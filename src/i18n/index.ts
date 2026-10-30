import { createI18n, type Paths, type Widen } from '@/bestiaire/i18n';
import { useLanguageStore } from '@/store/language';
import { LANGUAGES } from './languages';
import { fr } from './locales/fr';

/**
 * Traductions de Notylus (français, anglais, serbe latin) sur le moteur de la suite
 * (`src/bestiaire/i18n`, repris de Gitsune).
 *
 * - `locales/fr/` est la référence : son type définit les clés (`Messages`). Une autre langue
 *   doit les fournir toutes, sinon TypeScript refuse de compiler.
 * - Les textes sont rangés par zone (`common`, `settings`, `errors`…), un fichier par zone et
 *   par langue.
 * - Dans un composant : `const t = useT()` et `useLocale()` (dates, nombres) ; ailleurs (stores,
 *   actions) : `t(…)` et `currentLocale()`.
 *
 * Ajouter une langue : créer `locales/xx/` (mêmes fichiers, typés `Messages[...]`), puis
 * l'ajouter à `LANGUAGES` (languages.ts).
 */
export type Messages = Widen<typeof fr>;
export type MessageKey = Paths<typeof fr>;
export type { Params } from '@/bestiaire/i18n';
export { LANGUAGES, type Language } from './languages';

export const { translate, t, useT, useLocale, currentLocale, languageInfo } = createI18n({
  reference: fr,
  languages: LANGUAGES,
  getLanguage: () => useLanguageStore.getState().language,
  useLanguage: () => useLanguageStore((s) => s.language),
});

export type Translate = typeof t;

export { describeError } from './errors';
