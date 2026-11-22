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

/** Mots d'un texte : suites séparées par des espaces qui contiennent une lettre ou un chiffre. */
export function countWords(text: string): number {
  return text.split(/\s+/u).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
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
