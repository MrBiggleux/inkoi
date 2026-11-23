import type { PageMeta } from '@/lib/types';

/**
 * Étiquettes des pages : rangées dans `page_meta.tags`, nettoyées par le cœur Rust
 * (`normalize_tags` : espaces rognés, 60 caractères au plus, doublons sans la casse). Ce module
 * ne fait que les lire et préparer une écriture ; logique pure, testée (`model.test.ts`).
 */

/** Longueur maximale d'une étiquette (`TAG_MAX_CHARS` du cœur). */
export const TAG_MAX_CHARS = 60;

/** Étiquette saisie, nettoyée comme le fera le cœur ; vide si rien ne reste. */
export const cleanTag = (tag: string) =>
  tag.split(/\s+/).filter(Boolean).join(' ').slice(0, TAG_MAX_CHARS);

/** Clé de comparaison : sans la casse, comme les doublons du cœur. */
export const tagKey = (tag: string) => cleanTag(tag).toLowerCase();

/** Ajoute une étiquette à une liste, si elle n'y est pas déjà (sans la casse). */
export function withTag(tags: readonly string[], tag: string): string[] {
  const clean = cleanTag(tag);
  if (!clean || tags.some((t) => tagKey(t) === tagKey(clean))) return [...tags];
  return [...tags, clean];
}

/** Retire une étiquette d'une liste (sans la casse). */
export const withoutTag = (tags: readonly string[], tag: string) =>
  tags.filter((t) => tagKey(t) !== tagKey(tag));

/** Teintes des étiquettes : celles des options des bases (`.tag[data-color]`). */
const TAG_COLORS = ['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown'] as const;
export type TagColor = (typeof TAG_COLORS)[number];

/**
 * Couleur d'une étiquette, tirée de son nom (sans la casse) : la même partout et sur chaque
 * appareil, sans rien enregistrer de plus.
 */
export function tagColor(tag: string): TagColor {
  let hash = 0;
  for (const char of tagKey(tag)) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return TAG_COLORS[hash % TAG_COLORS.length];
}

export interface TagCount {
  tag: string;
  count: number;
}

/**
 * Étiquettes en usage et leur nombre de pages, triées par nom. `visible` retient les pages à
 * compter (espace affiché, pages non supprimées) ; la première graphie rencontrée est gardée.
 */
export function tagCounts(
  metas: ReadonlyMap<string, PageMeta>,
  visible: (pageId: string) => boolean,
  locale: string,
): TagCount[] {
  const counts = new Map<string, TagCount>();
  for (const meta of metas.values()) {
    if (!meta.tags.length || !visible(meta.pageId)) continue;
    for (const tag of meta.tags) {
      const entry = counts.get(tagKey(tag));
      if (entry) entry.count++;
      else counts.set(tagKey(tag), { tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) =>
    a.tag.localeCompare(b.tag, locale, { sensitivity: 'base' }),
  );
}

/** Pages qui portent toutes les étiquettes données (sans la casse). */
export function pagesWithTags(
  metas: ReadonlyMap<string, PageMeta>,
  tags: readonly string[],
  visible: (pageId: string) => boolean,
): string[] {
  if (!tags.length) return [];
  const wanted = tags.map(tagKey);
  const ids: string[] = [];
  for (const meta of metas.values()) {
    if (!visible(meta.pageId)) continue;
    const keys = new Set(meta.tags.map(tagKey));
    if (wanted.every((key) => keys.has(key))) ids.push(meta.pageId);
  }
  return ids;
}

/** Suggestions pour une page : les étiquettes connues qu'elle ne porte pas encore. */
export const tagSuggestions = (known: readonly TagCount[], current: readonly string[]) =>
  known.map((k) => k.tag).filter((tag) => !current.some((c) => tagKey(c) === tagKey(tag)));
