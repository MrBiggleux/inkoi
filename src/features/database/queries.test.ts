import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DatabaseContent, FilterItem, FilterMode, Sort, View } from './model';
import { visibleRows } from './ops';
import { foldSuite } from '@/test/foldSuite';

type RawItem = Record<string, unknown> & { filters?: RawItem[] };

interface Case {
  name: string;
  filters?: RawItem[];
  filterMode?: FilterMode;
  sorts?: Sort[];
  today?: string;
  expected: string[];
}

/** Identifiants donnés aux filtres et groupes, à toute profondeur. */
const withIds = (items: RawItem[], prefix = 'f'): FilterItem[] =>
  items.map((item, i) => ({
    ...item,
    id: `${prefix}${i}`,
    ...(item.filters ? { filters: withIds(item.filters, `${prefix}${i}-`) } : {}),
  })) as FilterItem[];

/** Suite de cas partagée avec le cœur (`database.rs`, #97) : mêmes lignes, même ordre. */
const suite = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/database_queries.json'),
    'utf8',
  ),
) as { database: DatabaseContent; cases: Case[] };

const view = (c: Pick<Case, 'filters' | 'filterMode' | 'sorts'>): View => ({
  id: 'v',
  name: 'Vue',
  type: 'table',
  filters: withIds(c.filters ?? []),
  filterMode: c.filterMode,
  sorts: c.sorts ?? [],
});

describe('filtres et tris partagés avec le cœur (#97)', () => {
  for (const c of suite.cases) {
    it(c.name, () => {
      expect(visibleRows(suite.database, view(c), '', c.today).map((r) => r.id)).toEqual(
        c.expected,
      );
    });
  }
});

/*
 * Règle commune du repli (#520) : suite `fold_cases.json`, lue aussi par le cœur
 * (`fold_shared_finds_in_filters` dans `database.rs`). Un filtre et la recherche de la barre
 * d'une base trouvent ce que trouvent la recherche globale et « [[ ».
 */
describe('filtres : suite du repli partagée avec le cœur (#520)', () => {
  const titled = (...titles: string[]): DatabaseContent => ({
    properties: [{ id: 't', name: 'Nom', type: 'title' }],
    rows: titles.map((title, n) => ({
      id: `r${n}`,
      cells: { t: title },
      createdAt: '',
      updatedAt: '',
    })),
    views: [],
  });
  const titlesOf = (db: DatabaseContent, c: Pick<Case, 'filters' | 'sorts'>, search = '') =>
    visibleRows(db, view(c), search).map((row) => row.cells.t);
  const filter = (operator: string, value: string) => ({
    filters: [{ propertyId: 't', operator, value }],
  });

  it.each(foldSuite.finds)('filtre : $name', ({ query, text, found }) => {
    const db = titled(text);
    expect(titlesOf(db, filter('contains', query)).length === 1).toBe(found);
    expect(titlesOf(db, filter('notContains', query)).length === 1).toBe(!found);
    // La recherche de la barre d'outils suit la même règle.
    expect(titlesOf(db, {}, query).length === 1).toBe(found);
  });

  // Une valeur faite de séparateurs seuls se compare telle qu'elle est tapée (suite partagée).
  it.each(foldSuite.filters.cases)('filtre : $name', ({ operator, value, expected }) => {
    const db = titled(...foldSuite.filters.rows);
    expect(titlesOf(db, filter(operator, value))).toEqual(expected);
  });

  it('cherche des séparateurs seuls tels quels dans la barre d’outils', () => {
    const db = titled(...foldSuite.filters.rows);
    expect(titlesOf(db, {}, '-')).toEqual(['Marie-Claire', '-']);
    expect(titlesOf(db, {}, ' - ')).toEqual(['Marie-Claire', '-']);
    expect(titlesOf(db, {}, '—')).toEqual(['Avant — après']);
    expect(titlesOf(db, {}, '’')).toEqual(['L’été']);
    // Une espace seule ne cherche rien, comme une saisie vide.
    expect(titlesOf(db, {}, ' ')).toHaveLength(foldSuite.filters.rows.length);
  });

  const titles = [
    'Zèbre',
    'œuvre',
    'Cœur',
    'coeur',
    'Straße',
    'Strasse',
    'Đorđe',
    'dorde',
    'porte-monnaie',
    'porte monnaie',
    'Odeur',
  ];

  it('compare deux replis pour « est » et « n’est pas »', () => {
    const db = titled(...titles);
    expect(titlesOf(db, filter('equals', 'coeur'))).toEqual(['Cœur', 'coeur']);
    expect(titlesOf(db, filter('equals', 'STRASSE'))).toEqual(['Straße', 'Strasse']);
    expect(titlesOf(db, filter('equals', 'porte monnaie'))).toEqual([
      'porte-monnaie',
      'porte monnaie',
    ]);
    expect(titlesOf(db, filter('notEquals', 'Đorđe'))).toHaveLength(titles.length - 2);
  });

  it('ne change pas l’ordre du tri', () => {
    // L'ordre d'avant l'issue 520, celui du cœur (`folding_changes_what_filters_find_not_the_
    // sort_order`) : une lettre qui ne se décompose pas reste rangée après « z », et non à la
    // place de son écriture simple.
    expect(titlesOf(titled(...titles), { sorts: [{ propertyId: 't', direction: 'asc' }] })).toEqual(
      [
        'coeur',
        'Cœur',
        'dorde',
        'Odeur',
        'porte monnaie',
        'porte-monnaie',
        'Strasse',
        'Straße',
        'Zèbre',
        'Đorđe',
        'œuvre',
      ],
    );
  });
});
