import type { BookOutline, BookPart, BookRole, PageSummary } from './types';

/**
 * Projets Livre (L1.2, ADR 0016) côté interface : rôles des parties et plan du livre pour le
 * moteur de démonstration. Mêmes règles que le cœur (`crates/inkoi-core/src/book.rs`).
 */

/** Rôles d'une partie, dans l'ordre habituel d'un livre. */
export const BOOK_ROLES: readonly BookRole[] = [
  'cover',
  'titlePage',
  'dedication',
  'introduction',
  'toc',
  'part',
  'chapter',
  'appendix',
  'index',
  'acknowledgements',
  'backCover',
];

/** Clé du rôle dans `page_meta.appearance`. */
export const BOOK_ROLE_KEY = 'bookRole';

/** Rôle lu dans l'apparence d'une page : absent ou inconnu, c'est un chapitre. */
export function roleOf(appearance: unknown): BookRole {
  const role = (appearance as Record<string, unknown> | null | undefined)?.[BOOK_ROLE_KEY];
  return BOOK_ROLES.includes(role as BookRole) ? (role as BookRole) : 'chapter';
}

/** Apparence avec le rôle changé ; `chapter` (rôle par défaut) retire la clé. */
export function withRole(appearance: unknown, role: BookRole): Record<string, unknown> {
  const next = { ...((appearance as Record<string, unknown> | null) ?? {}) };
  if (role === 'chapter') delete next[BOOK_ROLE_KEY];
  else next[BOOK_ROLE_KEY] = role;
  return next;
}

/**
 * Écritures sans espaces entre les mots (chinois, japonais, coréen) : chaque caractère compte pour
 * un mot, comme dans Word. Mêmes plages que `is_cjk` du cœur (`book.rs`).
 */
const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯豈-﫿\u{20000}-\u{3134f}]/gu;

/**
 * Mots d'un texte : suites séparées par des espaces qui contiennent une lettre ou un chiffre, et
 * chaque idéogramme à lui seul (même règle que `count_words` du cœur).
 */
export function countWords(text: string): number {
  // astuce React : une fonction pure comme celle-ci se teste sans rendu et se mémorise sans
  // risque avec `useMemo(() => countWords(text), [text])` dans un composant.
  const ideograms = text.match(CJK)?.length ?? 0;
  const words = text
    .replace(CJK, ' ')
    .split(/\s+/u)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return ideograms + words;
}

/**
 * Plan d'un livre : ses sous-pages dans l'ordre de l'arbre (parcours en profondeur), leur rôle
 * et leurs mots (`words` : mots d'une page, hors titre).
 */
export function bookOutline(
  pages: readonly PageSummary[],
  appearanceOf: (id: string) => unknown,
  bookId: string,
  words: (id: string) => number,
): BookOutline {
  const children = new Map<string | null, PageSummary[]>();
  for (const page of pages) {
    const list = children.get(page.parentId);
    if (list) list.push(page);
    else children.set(page.parentId, [page]);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position);
  const parts: BookPart[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string, depth: number) => {
    for (const page of children.get(parentId) ?? []) {
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      parts.push({
        id: page.id,
        title: page.title,
        kind: page.kind,
        role: roleOf(appearanceOf(page.id)),
        depth,
        words: words(page.id),
      });
      walk(page.id, depth + 1);
    }
  };
  walk(bookId, 0);
  return { bookId, parts, words: parts.reduce((sum, p) => sum + p.words, 0) };
}

/** Icône donnée à une partie créée depuis le menu du livre (L1.3) ; modifiable ensuite. */
export const ROLE_ICONS: Record<BookRole, string> = {
  cover: '🖼️',
  titlePage: '📜',
  dedication: '💌',
  introduction: '✍️',
  toc: '📑',
  part: '📂',
  chapter: '📄',
  appendix: '📎',
  index: '🔤',
  acknowledgements: '🙏',
  backCover: '🔚',
};

/** Parties proposées par « Ajouter au livre », dans l'ordre du menu. */
export const ADDABLE_ROLES: readonly BookRole[] = [
  'chapter',
  'part',
  'cover',
  'titlePage',
  'dedication',
  'introduction',
  'toc',
  'appendix',
  'index',
  'acknowledgements',
  'backCover',
];

/** Livre qui contient la page `id` (son ancêtre le plus proche de type `book`), ou `null`. */
export function bookOf(pages: readonly PageSummary[], id: string): PageSummary | null {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const seen = new Set<string>();
  let current = byId.get(id)?.parentId ?? null;
  while (current && !seen.has(current)) {
    seen.add(current);
    const page = byId.get(current);
    if (!page) return null;
    if (page.kind === 'book') return page;
    current = page.parentId;
  }
  return null;
}

/**
 * Où placer une nouvelle partie de rôle `role` dans le livre : couverture, page de titre,
 * dédicace, introduction et table des matières au début ; index, remerciements et quatrième de
 * couverture à la fin ; le reste avant les pages de fin. Rend la page devant laquelle insérer,
 * ou `null` pour la fin.
 */
export function insertBefore(
  outline: BookOutline,
  role: BookRole,
  parentId: string,
): string | null {
  const siblings = outline.parts.filter((p) => p.depth === 0);
  const front: BookRole[] = ['cover', 'titlePage', 'dedication', 'introduction', 'toc'];
  const back: BookRole[] = ['index', 'acknowledgements', 'backCover'];
  if (outline.bookId !== parentId) return null;
  if (front.includes(role)) {
    const rank = front.indexOf(role);
    return (
      siblings.find((p) => !front.includes(p.role) || front.indexOf(p.role) > rank)?.id ?? null
    );
  }
  if (back.includes(role)) {
    const rank = back.indexOf(role);
    return siblings.find((p) => back.includes(p.role) && back.indexOf(p.role) > rank)?.id ?? null;
  }
  return siblings.find((p) => back.includes(p.role))?.id ?? null;
}

/** ISBN-10 ou ISBN-13 (tirets et espaces permis), clé de contrôle vérifiée, comme le cœur. */
export function validIsbn(isbn: string): boolean {
  const chars = [...isbn.replace(/[- ]/g, '')];
  if (chars.length === 10) {
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const c = chars[i];
      const d = i === 9 && (c === 'X' || c === 'x') ? 10 : /\d/.test(c) ? Number(c) : NaN;
      if (Number.isNaN(d)) return false;
      sum += d * (10 - i);
    }
    return sum % 11 === 0;
  }
  if (chars.length === 13) {
    if (!chars.every((c) => /\d/.test(c))) return false;
    const sum = chars.reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  return false;
}

/**
 * Raison du refus d'une mise en page de livre, ou `null` si elle est valide. Mêmes bornes que le
 * cœur (`BookContent::check`) ; sert au moteur de démonstration.
 */
export function bookContentError(content: unknown): string | null {
  if (content === null || content === undefined) return null;
  const c = content as Record<string, unknown>;
  const within = (v: unknown, min: number, max: number) =>
    typeof v === 'number' && v >= min && v <= max;
  const format = c.format as { preset?: string; width?: number; height?: number } | undefined;
  if (format) {
    if (!['a5', '6x9', 'a4', 'custom'].includes(format.preset ?? '')) return 'format';
    if (
      format.preset === 'custom' &&
      !(within(format.width, 70, 500) && within(format.height, 70, 500))
    )
      return 'format';
  }
  const m = c.margins as Record<string, unknown> | undefined;
  if (m && !['inner', 'outer', 'top', 'bottom'].every((k) => within(m[k], 0, 80))) return 'margins';
  const f = c.fonts as Record<string, unknown> | undefined;
  if (f && !(within(f.size, 6, 24) && within(f.lineHeight, 0.8, 3))) return 'fonts';
  if (typeof c.isbn === 'string' && c.isbn.trim() && !validIsbn(c.isbn)) return 'isbn';
  return null;
}
