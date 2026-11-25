import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from '@/lib/backend/demo';

interface Case {
  name: string;
  summary: Record<string, unknown>;
  expected?: Record<string, unknown>;
  code?: string;
}

/** Suite de cas partagée avec le cœur (`dashboard.rs`, C6.2) : même résultat des deux côtés. */
const suite = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/dashboard_summaries.json'),
    'utf8',
  ),
) as { today: string; database: unknown; cases: Case[]; errors: Case[] };

describe('résumés des widgets (moteur de démonstration)', async () => {
  const backend = createDemoBackend();
  const base = await backend.createPage({ parentId: null, title: 'Ventes', kind: 'database' });
  await backend.updatePage(base.id, { content: suite.database as never });
  const all = [...suite.cases, ...suite.errors];
  // Tous dans un même appel, comme le test du cœur : une demande fautive ne gêne pas les autres.
  const results = await backend.dashboardRun(
    all.map((c, i) => ({
      id: `w${i}`,
      query: { ...c.summary, source: 'database', pageId: base.id },
    })),
    suite.today,
  );

  it.each(suite.cases.map((c, i) => [c.name, i] as const))('%s', (_, i) => {
    const { id, total, ...rest } = results[i];
    expect(id).toBe(`w${i}`);
    expect(total).toBe(6);
    expect(rest).toEqual(suite.cases[i].expected);
  });

  it.each(suite.errors.map((c, i) => [c.name, i] as const))('refus : %s', (_, i) => {
    const result = results[suite.cases.length + i];
    expect(result.error).toBe(suite.errors[i].code);
  });
});
