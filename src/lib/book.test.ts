import { describe, expect, it } from 'vitest';
import {
  bookContentError,
  bookOf,
  bookOutline,
  countWords,
  insertBefore,
  roleOf,
  validIsbn,
  withRole,
} from './book';
import type { PageSummary } from './types';

const page = (id: string, parentId: string | null, position: number): PageSummary =>
  ({ id, parentId, position, title: id, icon: null, kind: 'document' }) as PageSummary;

describe('projets Livre (L1.2)', () => {
  it('mots comptés comme le cœur', () => {
    expect(countWords('Il était une fois, ici.')).toBe(5);
    expect(countWords('La suite — enfin !')).toBe(3);
    expect(countWords('   ')).toBe(0);
    // Chaque idéogramme est un mot ; la ponctuation pleine chasse ne compte pas.
    expect(countWords('世有苏伊士，亦有巴拿马。')).toBe(10);
    expect(countWords('Inkoi软件v2')).toBe(4);
    expect(countWords('2026年4月13日')).toBe(6);
  });

  it('rôle par défaut : chapitre ; le retirer ne touche pas au reste de l’apparence', () => {
    expect(roleOf({ bookRole: 'cover' })).toBe('cover');
    expect(roleOf({ bookRole: 'futur' })).toBe('chapter');
    expect(roleOf(null)).toBe('chapter');
    expect(withRole({ accent: 'teal' }, 'index')).toEqual({ accent: 'teal', bookRole: 'index' });
    expect(withRole({ accent: 'teal', bookRole: 'index' }, 'chapter')).toEqual({ accent: 'teal' });
  });

  it('plan dans l’ordre de l’arbre, avec profondeur, rôles et mots', () => {
    const pages = [
      page('livre', null, 1),
      page('partie', 'livre', 2),
      page('couverture', 'livre', 1),
      page('ch2', 'partie', 2),
      page('ch1', 'partie', 1),
      page('ailleurs', null, 2),
    ];
    const roles: Record<string, string> = { couverture: 'cover', partie: 'part' };
    const outline = bookOutline(
      pages,
      (id) => ({ bookRole: roles[id] }),
      'livre',
      (id) => ({ ch1: 5, ch2: 3 })[id] ?? 0,
    );
    expect(outline.parts.map((p) => [p.id, p.role, p.depth])).toEqual([
      ['couverture', 'cover', 0],
      ['partie', 'part', 0],
      ['ch1', 'chapter', 1],
      ['ch2', 'chapter', 1],
    ]);
    expect(outline.words).toBe(8);
  });
});

describe('arborescence du livre (L1.3)', () => {
  const outline = (roles: string[]) => ({
    bookId: 'livre',
    words: 0,
    parts: roles.map((role, i) => ({
      id: `p${i}`,
      title: '',
      kind: 'document' as const,
      role: role as never,
      depth: 0,
      words: 0,
    })),
  });

  it('nouvelle partie à sa place : début, milieu ou fin du livre', () => {
    const o = outline(['cover', 'toc', 'chapter', 'chapter', 'index', 'backCover']);
    expect(insertBefore(o, 'titlePage', 'livre')).toBe('p1');
    expect(insertBefore(o, 'cover', 'livre')).toBe('p1');
    expect(insertBefore(o, 'chapter', 'livre')).toBe('p4');
    expect(insertBefore(o, 'acknowledgements', 'livre')).toBe('p5');
    expect(insertBefore(o, 'backCover', 'livre')).toBeNull();
    expect(insertBefore(outline([]), 'chapter', 'livre')).toBeNull();
    // Dans une partie : à la fin.
    expect(insertBefore(o, 'chapter', 'p2')).toBeNull();
  });

  it('livre d’une page : son ancêtre le plus proche de type livre', () => {
    const pages = [
      { ...page('livre', null, 1), kind: 'book' as const },
      page('partie', 'livre', 1),
      page('ch', 'partie', 1),
      page('ailleurs', null, 2),
    ];
    expect(bookOf(pages, 'ch')?.id).toBe('livre');
    expect(bookOf(pages, 'livre')).toBeNull();
    expect(bookOf(pages, 'ailleurs')).toBeNull();
  });
});

describe('validation de la mise en page (comme le cœur)', () => {
  it('ISBN et bornes', () => {
    expect(validIsbn('0-306-40615-2')).toBe(true);
    expect(validIsbn('080442957X')).toBe(true);
    expect(validIsbn('9780306406157')).toBe(true);
    expect(validIsbn('9780306406158')).toBe(false);
    expect(bookContentError({ isbn: '978-2-07-036822-8' })).toBeNull();
    expect(bookContentError({ isbn: '978-2-07-036822-9' })).toBe('isbn');
    expect(bookContentError({ format: { preset: 'b5' } })).toBe('format');
    expect(bookContentError({ margins: { inner: 120, outer: 1, top: 1, bottom: 1 } })).toBe(
      'margins',
    );
    expect(
      bookContentError({ fonts: { body: 'serif', headings: 'serif', size: 40, lineHeight: 1 } }),
    ).toBe('fonts');
  });
});
