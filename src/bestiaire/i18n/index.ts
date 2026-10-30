// Repris de Gitsune `src/i18n/index.ts` et `languages.ts` (ae2c599) ; écarts : moteur seul,
// paramétré par les langues et la langue courante de l'application (`createI18n`, ADR 0001) ;
// textes, drapeaux et réglage de la langue restent dans l'application (`src/i18n/`).
import { useCallback, type ComponentType } from 'react';

/**
 * Traductions typées : la langue de référence (le français) définit les clés.
 *
 * - Une valeur est un texte avec des variables `{nom}`, ou un objet `{ one, few?, other }` pour
 *   les pluriels, choisi selon `count` avec les règles de la langue (`few` : serbe, « 2 fajla »).
 * - Une autre langue doit fournir toutes les clés de la référence (type `Widen<typeof ref>`),
 *   sinon TypeScript refuse de compiler ; une clé inconnue passée à `t` ne compile pas non plus.
 * - Les nombres passés en variables sont formatés selon la langue.
 */

export type Plural = { one: string; few?: string; other: string };
export type Leaf = string | Plural;

/** Même forme que la référence, avec des textes quelconques (et `few` facultatif). */
export type Widen<T> = {
  [K in keyof T]: T[K] extends string ? string : T[K] extends Plural ? Plural : Widen<T[K]>;
};

/** Toutes les clés possibles : 'settings.language', 'errors.pageNotFound'… (autocomplétées). */
export type Paths<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends Leaf ? `${P}${K}` : Paths<T[K], `${P}${K}.`>;
}[keyof T & string];

export type Params = Record<string, string | number>;

export interface LanguageInfo<M = unknown> {
  code: string;
  /** Nom de la langue dans cette langue. */
  name: string;
  /** Locale pour les nombres et les dates (`Intl`). */
  locale: string;
  /**
   * Drapeau en SVG : identique sous Windows, macOS et Linux (les drapeaux emoji ne
   * s'affichent pas sous Windows, qui montre deux lettres à la place).
   */
  flag: ComponentType<{ title?: string; className?: string }>;
  messages: M;
}

export interface I18nOptions<Ref, Code extends string> {
  /** Textes de référence (le français) : leur type définit les clés. */
  reference: Ref;
  languages: readonly (LanguageInfo<Widen<Ref>> & { code: Code })[];
  /** Langue courante, hors composant (stores, actions). */
  getLanguage: () => string;
  /** Langue courante dans un composant : hook qui s'y abonne. */
  useLanguage: () => string;
}

function lookup(messages: unknown, key: string): Leaf | undefined {
  let node = messages;
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === 'string' || (typeof node === 'object' && node !== null && 'other' in node)
    ? (node as Leaf)
    : undefined;
}

/** Langue du système parmi `codes` si elle y est, sinon `fallback`. */
export function systemLanguage<Code extends string>(codes: readonly Code[], fallback: Code): Code {
  const preferred =
    typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]);
  for (const tag of preferred) {
    const match = codes.find((code) => tag.toLowerCase().startsWith(code));
    if (match) return match;
  }
  return fallback;
}

export function createI18n<Ref, Code extends string>(options: I18nOptions<Ref, Code>) {
  type Key = Paths<Ref>;
  type Translate = (key: Key, params?: Params) => string;
  const { reference, languages, getLanguage, useLanguage } = options;
  const pluralRules = new Map<string, Intl.PluralRules>();

  const languageInfo = (code: string) => languages.find((l) => l.code === code) ?? languages[0];

  function translate(language: string, key: Key, params?: Params): string {
    const info = languageInfo(language);
    let value = lookup(info.messages, key) ?? lookup(reference, key);
    if (value === undefined) return key;
    if (typeof value !== 'string') {
      let rules = pluralRules.get(info.locale);
      if (!rules) pluralRules.set(info.locale, (rules = new Intl.PluralRules(info.locale)));
      const category = rules.select(Number(params?.count ?? 0));
      value =
        category === 'one' ? value.one : category === 'few' && value.few ? value.few : value.other;
    }
    if (!params) return value;
    return value.replace(/\{(\w+)\}/g, (match, name: string) => {
      const param = params[name];
      if (param === undefined) return match;
      return typeof param === 'number' ? param.toLocaleString(info.locale) : param;
    });
  }

  /** Traduction hors composant (stores, actions) : langue courante, sans abonnement. */
  const t: Translate = (key, params) => translate(getLanguage(), key, params);

  /** Locale courante, pour `toLocaleString` et `Intl` hors composant. */
  const currentLocale = () => languageInfo(getLanguage()).locale;

  /**
   * Astuce React : un hook qui s'abonne à la langue ; le composant est redessiné quand elle
   * change. `useCallback` garde la même fonction tant que la langue ne change pas, comme un
   * pipe Angular « pur » qui ne se réévalue que si son entrée change.
   */
  function useT(): Translate {
    const language = useLanguage();
    return useCallback((key, params) => translate(language, key, params), [language]);
  }

  /** Locale courante dans un composant (dates, nombres), redessiné au changement de langue. */
  function useLocale(): string {
    return languageInfo(useLanguage()).locale;
  }

  return { translate, t, useT, useLocale, currentLocale, languageInfo };
}
