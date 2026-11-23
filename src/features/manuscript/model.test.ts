import { describe, expect, it } from 'vitest';
import type { ManuscriptHeading } from '@/lib/types';
import { depths, initialRoles, levelRole, levels, planRoles, setLevelRole, summary } from './model';

const h = (index: number, level: number, role: ManuscriptHeading['role']): ManuscriptHeading => ({
  index,
  text: `T${index}`,
  level,
  source: 'format',
  role,
  words: 10,
});

const headings = [h(0, 1, 'part'), h(1, 2, 'chapter'), h(4, 3, 'section'), h(9, 2, 'chapter')];

describe('découpage d’un manuscrit', () => {
  it('compte les niveaux et les rôles', () => {
    const roles = initialRoles(headings);
    expect(levels(headings)).toEqual([
      { level: 1, count: 1 },
      { level: 2, count: 2 },
      { level: 3, count: 1 },
    ]);
    expect(summary(headings, roles)).toEqual({ part: 1, chapter: 2, section: 1, text: 0 });
    expect(levelRole(headings, roles, 2)).toBe('chapter');
  });

  it('change le rôle de tout un niveau', () => {
    const roles = setLevelRole(headings, initialRoles(headings), 3, 'chapter');
    expect(summary(headings, roles).chapter).toBe(3);
    const mixed = new Map(roles).set(1, 'text');
    expect(levelRole(headings, mixed, 2)).toBeNull();
    expect(planRoles(mixed)).toEqual({ 0: 'part', 1: 'text', 4: 'chapter', 9: 'chapter' });
  });

  it('range les titres sous leur partie et leur chapitre', () => {
    expect([...depths(headings, initialRoles(headings)).values()]).toEqual([0, 1, 2, 1]);
    // Sans partie : les chapitres à gauche.
    const noPart = new Map(initialRoles(headings)).set(0, 'text');
    expect(depths(headings, noPart).get(1)).toBe(0);
  });
});
