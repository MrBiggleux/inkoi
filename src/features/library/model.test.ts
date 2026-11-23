import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import {
  bookCover,
  columnsFor,
  gridMove,
  pinnedOf,
  readStrokes,
  recentOf,
  shelve,
  strokeD,
  withCover,
} from './model';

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
  spaceId: 'personal',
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

describe('couvertures choisies (#85)', () => {
  it('lit la face choisie, et revient à la teinte si l’image ou le dessin manque', () => {
    expect(bookCover('a').style).toBe('color');
    expect(bookCover('a', { cover: { style: 'page' } }).style).toBe('page');
    expect(bookCover('a', { cover: { style: 'image', image: 'att-1' } })).toMatchObject({
      style: 'image',
      image: 'att-1',
    });
    expect(bookCover('a', { cover: { style: 'image' } }).style).toBe('color');
    expect(bookCover('a', { cover: { style: 'drawing', drawing: [] } }).style).toBe('color');
    const drawn = bookCover('a', {
      cover: { style: 'drawing', drawing: [{ color: '#223344', width: 3, points: [[10, 20]] }] },
    });
    expect(drawn.style).toBe('drawing');
  });

  it('nettoie un dessin enregistré', () => {
    expect(readStrokes('nope')).toEqual([]);
    const strokes = readStrokes([
      {
        color: '#223344',
        width: 99,
        points: [
          [10, 10],
          [500, 10],
          [20, 30],
        ],
      },
      { color: 'red', width: 2, points: [[1, 1]] },
      { color: '#223344', width: 2, points: [] },
    ]);
    expect(strokes).toEqual([
      {
        color: '#223344',
        width: 12,
        points: [
          [10, 10],
          [20, 30],
        ],
      },
    ]);
  });

  it('remplace la couverture sans toucher au reste de l’apparence', () => {
    expect(withCover({ font: 'serif' }, { style: 'page' })).toEqual({
      font: 'serif',
      cover: { style: 'page' },
    });
    expect(withCover({ font: 'serif', cover: { style: 'page' } }, null)).toEqual({ font: 'serif' });
    expect(withCover({ cover: { style: 'page' } }, null)).toBeNull();
    expect(withCover(null, null)).toBeNull();
  });

  it('dessine un trait lissé', () => {
    expect(strokeD([[1, 2]])).toBe('M1 2l0.01 0');
    expect(
      strokeD([
        [0, 0],
        [10, 0],
        [20, 10],
      ]),
    ).toBe('M0 0 Q10 0 15 5 L20 10');
  });
});
