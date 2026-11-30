import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';

/*
 * Lignes proposées par « [[ » (ADR 0021 §5) : suite partagée avec le cœur (`search_rows`,
 * `row_search_shared_cases` dans `search.rs`). Le moteur de démonstration propose les mêmes.
 */

interface Base {
  id: string;
  title: string;
  properties: unknown[];
  rows: unknown[];
}
interface Case {
  name: string;
  query: string;
  expected: string[];
}

const suite = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/row_search_cases.json'),
    'utf8',
  ),
) as { bases: Base[]; cases: Case[] };

async function demoWithBases() {
  const demo = createDemoBackend();
  const names = new Map<string, string>();
  for (const base of suite.bases) {
    const page = await demo.createPage({ parentId: null, title: base.title, kind: 'database' });
    await demo.updatePage(page.id, {
      content: { properties: base.properties, rows: base.rows, views: [] },
    });
    names.set(page.id, base.id);
  }
  return { demo, names };
}

describe('lignes proposées par « [[ » dans le moteur de démonstration', () => {
  it('lit la suite de cas du cœur', () => {
    expect(suite.cases.length).toBeGreaterThanOrEqual(19);
  });

  it.each(suite.cases)('$name', async ({ query, expected }) => {
    const { demo, names } = await demoWithBases();
    // Les pages de démonstration ont leurs propres bases : la limite ne doit pas les compter.
    const found = (await demo.searchRows(query, 1000))
      .filter((hit) => names.has(hit.pageId))
      .map((hit) => `${names.get(hit.pageId)}/${hit.rowId}`)
      .sort();
    expect(found).toEqual([...expected].sort());
  });
});
