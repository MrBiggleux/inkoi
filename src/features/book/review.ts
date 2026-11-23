import type { BookOutline, BookPart, BookRole } from '@/lib/types';

/**
 * Relecture d'un livre par l'IA (L1.12), logique pure : parties à relire, estimation du volume
 * et séance partie par partie, gardée sur l'appareil pour reprendre plus tard. Chaque partie est
 * relue par « Relire et corriger » (#103) : propositions une à une, rien n'est écrit sans accord.
 */

/** Rôles sans texte à relire (pages générées ou d'images). */
const SKIPPED: readonly BookRole[] = ['cover', 'titlePage', 'toc', 'index'];

export const reviewable = (part: BookPart) =>
  part.kind === 'document' && !SKIPPED.includes(part.role) && part.words > 0;

/** Parties cochées par défaut : tout le texte du livre. */
export const defaultSelection = (outline: BookOutline): Set<string> =>
  new Set(outline.parts.filter(reviewable).map((p) => p.id));

/** Caractères par demande (`BATCH_CHARS` de la relecture) et signes moyens par mot, espace compris. */
const CHARS_PER_REQUEST = 6000;
const CHARS_PER_WORD = 6;

/** Mots et demandes à l'IA pour les parties choisies (une partie fait au moins une demande). */
export function estimate(outline: BookOutline, selected: ReadonlySet<string>) {
  let words = 0;
  let requests = 0;
  for (const part of outline.parts) {
    if (!selected.has(part.id)) continue;
    words += part.words;
    requests += Math.max(1, Math.ceil((part.words * CHARS_PER_WORD) / CHARS_PER_REQUEST));
  }
  return { words, requests };
}

/** Séance de relecture : les parties choisies, dans l'ordre du livre, et la partie en cours. */
export interface BookReviewSession {
  bookId: string;
  bookTitle: string;
  parts: { id: string; title: string }[];
  index: number;
}

export function newSession(
  outline: BookOutline,
  bookTitle: string,
  selected: ReadonlySet<string>,
): BookReviewSession {
  return {
    bookId: outline.bookId,
    bookTitle,
    parts: outline.parts
      .filter((p) => selected.has(p.id))
      .map((p) => ({ id: p.id, title: p.title })),
    index: 0,
  };
}

/** Lit une séance enregistrée ; `null` si elle est absente ou abîmée. */
export function readSession(raw: string | null): BookReviewSession | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<BookReviewSession>;
    if (
      typeof value.bookId !== 'string' ||
      typeof value.bookTitle !== 'string' ||
      !Array.isArray(value.parts) ||
      typeof value.index !== 'number'
    )
      return null;
    const parts = value.parts.filter(
      (p): p is { id: string; title: string } =>
        !!p && typeof p.id === 'string' && typeof p.title === 'string',
    );
    if (!parts.length || value.index < 0 || value.index >= parts.length) return null;
    return { bookId: value.bookId, bookTitle: value.bookTitle, parts, index: value.index };
  } catch {
    return null;
  }
}
