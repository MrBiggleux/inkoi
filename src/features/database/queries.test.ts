import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DatabaseContent, FilterItem, FilterMode, Sort, View } from './model';
import { visibleRows } from './ops';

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
