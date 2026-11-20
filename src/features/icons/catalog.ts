/**
 * Catalogue des emojis du sélecteur d'icône (#290) : toutes les catégories d'emojibase, dans
 * leur ordre, avec les teintes de peau. Noms et mots-clés dans la langue de l'interface (le
 * serbe reprend l'anglais, absent d'emojibase). Logique pure, testée (`catalog.test.ts`).
 */

export const EMOJI_GROUPS = [
  'smileys',
  'people',
  'animals',
  'food',
  'travel',
  'activities',
  'objects',
  'symbols',
  'flags',
] as const;
export type EmojiGroup = (typeof EMOJI_GROUPS)[number];

/** Groupes d'emojibase (`meta/groups.json`) ; le 2 (« component ») n'est pas proposé. */
const GROUP_OF: Record<number, EmojiGroup> = {
  0: 'smileys',
  1: 'people',
  3: 'animals',
  4: 'food',
  5: 'travel',
  6: 'activities',
  7: 'objects',
  8: 'symbols',
  9: 'flags',
};

/** Teintes de peau : aucune, puis de la plus claire à la plus foncée (emojibase 1 à 5). */
export const SKIN_TONES = [0, 1, 2, 3, 4, 5] as const;
export type SkinTone = (typeof SKIN_TONES)[number];

export interface CatalogEmoji {
  emoji: string;
  label: string;
  group: EmojiGroup;
  /** Nom et mots-clés sans accents ni casse, pour la recherche. */
  words: string;
  /** Variantes par teinte (index 1 à 5), si l'emoji en a. */
  skins?: string[];
}

export type RawEmoji = {
  hexcode?: string;
  unicode: string;
  label: string;
  group?: number;
  order?: number;
  tags?: string[];
  skins?: { unicode: string; hexcode: string }[];
};

export const fold = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    // Ligatures : « cœur » se trouve en tapant « coeur ».
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae');

/**
 * Emojis plus récents que les polices des systèmes courants (Windows 11, macOS 14) : affichés
 * en carrés vides, ils sont laissés de côté. Versions d'emojibase (`versions/emoji.json`).
 */
export const MAX_EMOJI_VERSION = 15.1;

/** Codes des emojis trop récents, d'après la table des versions d'emojibase. */
export function tooRecent(versions: Record<string, readonly string[]>): Set<string> {
  return new Set(
    Object.entries(versions)
      .filter(([version]) => Number(version) > MAX_EMOJI_VERSION)
      .flatMap(([, codes]) => codes),
  );
}

/** Catalogue ordonné, groupe « component », emojis sans groupe et trop récents écartés. */
export function buildCatalog(
  raw: readonly RawEmoji[],
  excluded: ReadonlySet<string> = new Set(),
): CatalogEmoji[] {
  return raw
    .filter((e) => e.unicode && e.group !== undefined && GROUP_OF[e.group])
    .filter((e) => !e.hexcode || !excluded.has(e.hexcode))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((e) => {
      // Une seule teinte par variante (les couples à deux teintes sont laissés de côté).
      const skins = e.skins?.filter((s) => (s.hexcode.match(/1F3F[B-F]/g) ?? []).length === 1);
      return {
        emoji: e.unicode,
        label: e.label,
        group: GROUP_OF[e.group!],
        words: fold([e.label, ...(e.tags ?? [])].join(' ')),
        ...(skins?.length === 5 && { skins: skins.map((s) => s.unicode) }),
      };
    });
}

/** Emoji dans la teinte choisie (l'emoji lui-même s'il n'a pas de variantes). */
export const withSkin = (e: CatalogEmoji, tone: SkinTone) =>
  tone && e.skins ? (e.skins[tone - 1] ?? e.emoji) : e.emoji;

/** Recherche : tous les mots de la requête, au début d'un mot du nom ou des mots-clés. */
export function searchCatalog(list: readonly CatalogEmoji[], query: string, limit = 120) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const found = list.filter((e) =>
    terms.every((t) => e.words.startsWith(t) || e.words.includes(` ${t}`)),
  );
  // Le nom d'abord (« fusée » avant « astronaute », dont « fusée » n'est qu'un mot-clé).
  const inLabel = (e: CatalogEmoji) => {
    const label = fold(e.label);
    return terms.every((t) => label.startsWith(t) || label.includes(` ${t}`));
  };
  return [...found.filter(inLabel), ...found.filter((e) => !inLabel(e))].slice(0, limit);
}

/** Emojis récents : le dernier choisi en tête, sans doublon, 24 au plus. */
export function pushRecent(recents: readonly string[], icon: string, max = 24): string[] {
  return [icon, ...recents.filter((r) => r !== icon)].slice(0, max);
}

const loaded = new Map<string, Promise<CatalogEmoji[]>>();

/** Catalogue d'une langue, chargé à la première ouverture du sélecteur (un morceau à part). */
export function loadCatalog(language: string): Promise<CatalogEmoji[]> {
  const lang = language === 'fr' ? 'fr' : 'en';
  let found = loaded.get(lang);
  if (!found) {
    const data =
      lang === 'fr'
        ? import('emojibase-data/fr/compact.json')
        : import('emojibase-data/en/compact.json');
    found = Promise.all([data, import('emojibase-data/versions/emoji.json')]).then(
      ([{ default: raw }, { default: versions }]) =>
        buildCatalog(raw as unknown as RawEmoji[], tooRecent(versions)),
    );
    loaded.set(lang, found);
  }
  return found;
}
