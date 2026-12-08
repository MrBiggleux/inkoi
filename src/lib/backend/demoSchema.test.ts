import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoSchemaAfter } from './demoSchema';

type Case = { name: string; kind: string; previous: number; content: unknown; schema: number };

const { cases } = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/content_schema_cases.json'),
    'utf8',
  ),
) as { cases: Case[] };

describe('schéma posé par le moteur de démonstration (ADR 0020 §7, ADR 0022 §4)', () => {
  it('lit la suite de cas du cœur', () => {
    expect(cases.length).toBeGreaterThanOrEqual(29);
    // Les deux règles y sont : image en pièce jointe, page de carnet à taille propre.
    for (const [kind, schema] of [
      ['document', 2],
      ['database', 2],
      ['notebook', 3],
    ] as const)
      expect(
        cases.some((c) => c.kind === kind && c.schema === schema && c.previous !== schema),
      ).toBe(true);
  });

  it.each(cases)('$name', ({ kind, previous, content, schema }) => {
    expect(demoSchemaAfter(kind, previous, content)).toBe(schema);
  });
});
