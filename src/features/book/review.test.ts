import { describe, expect, it } from 'vitest';
import type { BookOutline, BookPart } from '@/lib/types';
import { defaultSelection, estimate, newSession, readSession } from './review';

const part = (id: string, role: BookPart['role'], words: number, kind = 'document'): BookPart =>
  ({ id, title: id.toUpperCase(), kind, role, depth: 0, words }) as BookPart;

const outline: BookOutline = {
  bookId: 'livre',
  words: 0,
  parts: [
    part('couv', 'cover', 0),
    part('toc', 'toc', 12),
    part('intro', 'introduction', 800),
    part('c1', 'chapter', 2500),
    part('vide', 'chapter', 0),
    part('base', 'chapter', 300, 'database'),
    part('c2', 'chapter', 100),
  ],
};

describe('relecture d’un livre', () => {
  it('coche le texte du livre, pas les pages générées', () => {
    expect([...defaultSelection(outline)]).toEqual(['intro', 'c1', 'c2']);
  });

  it('estime les mots et les demandes', () => {
    expect(estimate(outline, defaultSelection(outline))).toEqual({
      words: 3400,
      requests: 1 + 3 + 1,
    });
    expect(estimate(outline, new Set())).toEqual({ words: 0, requests: 0 });
  });

  it('garde la séance dans l’ordre du livre et la relit sans se tromper', () => {
    const session = newSession(outline, 'Le Phare', new Set(['c2', 'intro']));
    expect(session.parts.map((p) => p.id)).toEqual(['intro', 'c2']);
    expect(readSession(JSON.stringify({ ...session, index: 1 }))?.index).toBe(1);
    expect(readSession(JSON.stringify({ ...session, index: 5 }))).toBeNull();
    expect(readSession('{abîmé')).toBeNull();
    expect(readSession(null)).toBeNull();
  });
});
