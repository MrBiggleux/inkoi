import { FR, GB, RS } from 'country-flag-icons/react/3x2';
import type { LanguageInfo } from '@/bestiaire/i18n';
import type { Messages } from './index';
import { en } from './locales/en';
import { fr } from './locales/fr';
import { sr } from './locales/sr';

/** Langues de l'interface (les mêmes que la suite du Bestiaire). Le français est la référence. */
export const LANGUAGES = [
  { code: 'fr', name: 'Français', locale: 'fr-FR', flag: FR, messages: fr },
  { code: 'en', name: 'English', locale: 'en-GB', flag: GB, messages: en },
  { code: 'sr', name: 'Srpski', locale: 'sr-Latn-RS', flag: RS, messages: sr },
] as const satisfies readonly LanguageInfo<Messages>[];

export type Language = (typeof LANGUAGES)[number]['code'];

export const LANGUAGE_CODES: readonly Language[] = LANGUAGES.map((l) => l.code);

export const isLanguage = (value: unknown): value is Language =>
  LANGUAGE_CODES.includes(value as Language);
