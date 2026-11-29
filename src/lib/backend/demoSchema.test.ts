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

describe('schéma posé par le moteur de démonstration (ADR 0020 §7)', () => {
  it('lit la suite de cas du cœur', () => {
    expect(cases.length).toBeGreaterThanOrEqual(15);
  });

  it.each(cases)('$name', ({ kind, previous, content, schema }) => {
    expect(demoSchemaAfter(kind, previous, content)).toBe(schema);
  });
});
