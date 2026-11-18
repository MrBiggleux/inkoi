import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DatabaseContent, Filter, Sort, View } from './model';
import { visibleRows } from './ops';

interface Case {
  name: string;
  filters?: Omit<Filter, 'id'>[];
  sorts?: Sort[];
  expected: string[];
}

/** Suite de cas partagée avec le cœur (`database.rs`, #97) : mêmes lignes, même ordre. */
const suite = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/database_queries.json'),
    'utf8',
  ),
) as { database: DatabaseContent; cases: Case[] };

const view = (c: Pick<Case, 'filters' | 'sorts'>): View => ({
  id: 'v',
  name: 'Vue',
  type: 'table',
  filters: (c.filters ?? []).map((f, i) => ({ id: `f${i}`, ...f })),
  sorts: c.sorts ?? [],
});

describe('filtres et tris partagés avec le cœur (#97)', () => {
  for (const c of suite.cases) {
    it(c.name, () => {
      expect(visibleRows(suite.database, view(c)).map((r) => r.id)).toEqual(c.expected);
    });
  }
});
