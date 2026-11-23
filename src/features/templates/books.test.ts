import { afterEach, describe, expect, it } from 'vitest';
import { BOOK_ROLE_KEY, bookContentError } from '@/lib/book';
import { useLanguageStore } from '@/store/language';
import type { TemplatePage } from './builders';
import { TEMPLATES } from './catalog';

afterEach(() => useLanguageStore.setState({ language: 'fr' }));

const build = (id: string) => {
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(id);
  return template.build() as TemplatePage;
};
const role = (page: TemplatePage) => (page.appearance?.[BOOK_ROLE_KEY] as string) ?? 'chapter';

/** Tous les nœuds d'un document ProseMirror, en profondeur. */
function nodes(node: unknown): Record<string, unknown>[] {
  if (!node || typeof node !== 'object') return [];
  const n = node as Record<string, unknown>;
  return [n, ...((n.content as unknown[]) ?? []).flatMap(nodes)];
}

describe('modèles de livre (L1.9)', () => {
  it.each(['fr', 'en', 'sr'] as const)('roman : pages de début et trois chapitres (%s)', (lang) => {
    useLanguageStore.setState({ language: lang });
    const book = build('roman');
    expect(book.kind).toBe('book');
    expect(bookContentError(book.content)).toBeNull();
    expect(book.content).toMatchObject({ language: lang });
    expect(book.children?.map(role)).toEqual([
      'cover',
      'titlePage',
      'toc',
      'chapter',
      'chapter',
      'chapter',
    ]);
    expect(book.children?.every((c) => c.kind === 'document' && c.title)).toBe(true);
  });

  it.each(['fr', 'en', 'sr'] as const)(
    'essai : introduction, note, termes indexés dans chaque chapitre et index (%s)',
    (lang) => {
      useLanguageStore.setState({ language: lang });
      const book = build('essai');
      expect(bookContentError(book.content)).toBeNull();
      const parts = book.children ?? [];
      expect(parts.map(role)).toEqual([
        'cover',
        'titlePage',
        'toc',
        'introduction',
        'chapter',
        'chapter',
        'chapter',
        'index',
      ]);
      const chapters = parts.filter((c) => role(c) === 'chapter').map((c) => nodes(c.content));
      // Une note de bas de page d'exemple dans le premier chapitre.
      expect(chapters[0].filter((n) => n.type === 'footnote')).toHaveLength(1);
      // Chaque chapitre porte au moins un terme d'index, et les trois termes sont présents.
      const marked = chapters.map((chapter) =>
        chapter
          .filter((n) =>
            ((n.marks as { type: string }[]) ?? []).some((m) => m.type === 'indexTerm'),
          )
          .map((n) => String(n.text).toLowerCase()),
      );
      expect(marked.every((terms) => terms.length > 0)).toBe(true);
      expect(new Set(marked.flat()).size).toBe(3);
    },
  );
});
