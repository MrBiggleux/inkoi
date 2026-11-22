import { describe, expect, it } from 'vitest';
import { bookOutline, countWords, roleOf, withRole } from './book';
import type { PageSummary } from './types';

const page = (id: string, parentId: string | null, position: number): PageSummary =>
  ({ id, parentId, position, title: id, icon: null, kind: 'document' }) as PageSummary;

describe('projets Livre (L1.2)', () => {
  it('mots comptés comme le cœur', () => {
    expect(countWords('Il était une fois, ici.')).toBe(5);
    expect(countWords('La suite — enfin !')).toBe(3);
    expect(countWords('   ')).toBe(0);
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
