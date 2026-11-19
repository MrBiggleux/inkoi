import { create } from 'zustand';
import { backend } from '@/lib/backend';
import { defaultSpellLanguages, isSpellLanguage, type SpellLanguage } from '@/lib/spell/languages';
import { useLanguageStore } from './language';

const SETTINGS_KEY = 'editor.spell';

export interface SpellSettings {
  /** Soulignement des fautes dans les pages (Hunspell, sur l'appareil). */
  enabled: boolean;
  /** Langues vérifiées ; vide : celles de l'interface (`defaultSpellLanguages`). */
  languages: SpellLanguage[];
  /** Dictionnaire personnel : mots jamais soulignés, gardés entre les sessions. */
  words: string[];
}

interface SpellState extends SpellSettings {
  loaded: boolean;
  /** Mots ignorés jusqu'à la fermeture d'Inkoi (« Ignorer »). */
  ignored: ReadonlySet<string>;
  load: () => Promise<void>;
  save: (patch: Partial<SpellSettings>) => Promise<void>;
  ignore: (word: string) => void;
  addWord: (word: string) => Promise<void>;
  removeWord: (word: string) => Promise<void>;
}

/** Réglage lu tel quel : langues inconnues et mots vides retirés. */
export function readSpellSettings(value: unknown): SpellSettings {
  const raw = (value ?? {}) as Partial<Record<keyof SpellSettings, unknown>>;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    languages: Array.isArray(raw.languages) ? raw.languages.filter(isSpellLanguage) : [],
    words: Array.isArray(raw.words)
      ? raw.words.filter((w): w is string => typeof w === 'string' && !!w.trim())
      : [],
  };
}

/**
 * Orthographe (#103) : réglages et mots ignorés. Le soulignement est fait par l'extension
 * `features/editor/spellcheck.ts`, qui relit ce store à chaque changement.
 */
export const useSpell = create<SpellState>((set, get) => ({
  ...readSpellSettings(null),
  loaded: false,
  ignored: new Set(),
  async load() {
    const value = await backend.getSetting<unknown>(SETTINGS_KEY).catch(() => null);
    set({ ...readSpellSettings(value), loaded: true });
  },
  async save(patch) {
    const { enabled, languages, words } = { ...get(), ...patch };
    set({ enabled, languages, words });
    await backend.setSetting(SETTINGS_KEY, { enabled, languages, words });
  },
  ignore(word) {
    set({ ignored: new Set(get().ignored).add(word) });
  },
  async addWord(word) {
    const words = get().words;
    if (!words.includes(word)) await get().save({ words: [...words, word].sort() });
  },
  async removeWord(word) {
    await get().save({ words: get().words.filter((w) => w !== word) });
  },
}));

/** Langues effectivement vérifiées : celles du réglage, sinon celles de l'interface. */
export const spellLanguages = (languages: readonly SpellLanguage[]): SpellLanguage[] =>
  languages.length ? [...languages] : defaultSpellLanguages(useLanguageStore.getState().language);
