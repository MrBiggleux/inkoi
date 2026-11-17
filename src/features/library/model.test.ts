import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import { bookCover, columnsFor, gridMove, pinnedOf, recentOf, shelve } from './model';

const page = (
  id: string,
  kind: PageSummary['kind'],
  title: string,
  updatedAt: string,
): PageSummary => ({
  id,
  parentId: null,
  title,
  icon: null,
  kind,
  position: 0,
  updatedAt,
});

const PAGES = [
  page('a', 'notebook', 'Japonais', '2026-11-10'),
  page('b', 'document', 'Recettes', '2026-11-17'),
  page('c', 'folder', 'Voyages', '2026-11-16'),
  page('d', 'database', 'Budget', '2026-11-12'),
  page('e', 'notebook', 'Écriture', '2026-11-01'),
  page('f', 'spreadsheet', '', '2026-11-15'),
];

describe('bibliothèque (#84)', () => {
  it('range tout sauf les dossiers, filtre par type et trie', () => {
    const ids = (list: PageSummary[]) => list.map((p) => p.id);
    expect(ids(shelve(PAGES, 'all', 'recent', 'fr', 'Sans titre'))).toEqual([
      'b',
      'f',
      'd',
      'a',
      'e',
    ]);
    // Titres selon la langue : « Écriture » avant « Japonais », sans titre à « Sans titre ».
    expect(ids(shelve(PAGES, 'all', 'title', 'fr', 'Sans titre'))).toEqual([
      'd',
      'e',
      'a',
      'b',
      'f',
    ]);
    expect(ids(shelve(PAGES, 'notebook', 'title', 'fr', 'x'))).toEqual(['e', 'a']);
    expect(ids(shelve(PAGES, 'data', 'recent', 'fr', 'x'))).toEqual(['f', 'd']);
    // Par type : carnets, documents, bases, tableurs.
    expect(ids(shelve(PAGES, 'all', 'kind', 'fr', 'Sans titre'))).toEqual([
      'e',
      'a',
      'b',
      'd',
      'f',
    ]);
  });

  it('épinglés et récents', () => {
    const metas = new Map<string, PageMeta>([
      ['d', { pageId: 'd', pinned: true, tags: [], appearance: null }],
      ['a', { pageId: 'a', pinned: false, tags: [], appearance: null }],
    ]);
    expect(pinnedOf(shelve(PAGES, 'all', 'recent', 'fr', ''), metas).map((p) => p.id)).toEqual([
      'd',
    ]);
    expect(recentOf(PAGES, 3).map((p) => p.id)).toEqual(['b', 'f', 'd']);
  });

  it('donne à chaque livre une couverture stable, ou celle qu’on a choisie', () => {
    expect(bookCover('a')).toEqual(bookCover('a'));
    const covers = new Set(PAGES.map((p) => JSON.stringify(bookCover(p.id))));
    expect(covers.size).toBeGreaterThan(1);
    const chosen = bookCover('a', { cover: { base: '#123456', pattern: 'dots' } });
    expect(chosen).toMatchObject({ base: '#123456', pattern: 'dots' });
    // Valeurs invalides : ignorées.
    const invalid = bookCover('a', { cover: { base: 'red', pattern: 'zigzag' } });
    expect(invalid).toEqual(bookCover('a'));
  });

  it('calcule les colonnes et navigue au clavier dans la grille', () => {
    expect(columnsFor(1000, 140, 24)).toBe(6);
    expect(columnsFor(100, 140, 24)).toBe(1);
    // 10 livres sur 4 colonnes : 3 rangées (4, 4, 2).
    expect(gridMove(0, 'ArrowRight', 10, 4)).toBe(1);
    expect(gridMove(0, 'ArrowLeft', 10, 4)).toBe(0);
    expect(gridMove(1, 'ArrowDown', 10, 4)).toBe(5);
    expect(gridMove(6, 'ArrowDown', 10, 4)).toBe(6);
    expect(gridMove(5, 'ArrowUp', 10, 4)).toBe(1);
    expect(gridMove(6, 'Home', 10, 4)).toBe(4);
    expect(gridMove(8, 'End', 10, 4)).toBe(9);
    expect(gridMove(5, 'End', 10, 4, { ctrl: true })).toBe(9);
    expect(gridMove(9, 'PageUp', 10, 4, { page: 2 })).toBe(1);
    expect(gridMove(0, 'Tab', 10, 4)).toBeNull();
    expect(gridMove(0, 'ArrowRight', 0, 4)).toBeNull();
  });
});
