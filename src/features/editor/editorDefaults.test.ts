import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { getSchema } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';

/*
 * Valeurs par défaut des attributs de l'éditeur, copiées pour le cœur dans
 * `crates/inkoi-core/src/import/editor_defaults.json`.
 *
 * Un réimport ne remplace une page que si elle n'a pas été modifiée dans Inkoi : le cœur compare
 * l'empreinte de la page à celle de son import (`inkoi_core::import::reimport`). Or l'éditeur,
 * dès qu'il enregistre une page que l'on a seulement ouverte, écrit chaque attribut avec sa valeur
 * par défaut (`{"checked":false,"reminder":"none","flagged":false}` là où l'import avait écrit
 * `{"checked":false}`). Le cœur retire donc ces valeurs avant de comparer, d'après cette table.
 *
 * Un attribut ajouté à l'éditeur avec une valeur par défaut non nulle doit y entrer, sinon toute
 * page ouverte passerait pour modifiée ; une valeur par défaut changée doit y être corrigée, sinon
 * un vrai changement passerait inaperçu. Mettre la table à jour :
 *   `EDITOR_DEFAULTS=write npx vitest run src/features/editor/editorDefaults.test.ts`
 * puis `npx prettier --write` sur le fichier (une ligne trop longue y est repliée).
 */
const FILE = path.resolve(__dirname, '../../../crates/inkoi-core/src/import/editor_defaults.json');

type Table = Record<string, Record<string, unknown>>;

/** Attributs à valeur par défaut non nulle, par type, types et attributs triés. */
function defaultsOf(specs: Record<string, { spec: { attrs?: object } }>): Table {
  const table: Table = {};
  for (const name of Object.keys(specs).sort()) {
    const attrs = (specs[name].spec.attrs ?? {}) as Record<string, { default?: unknown }>;
    const kept = Object.keys(attrs)
      .sort()
      .filter((attr) => attrs[attr].default !== null && attrs[attr].default !== undefined)
      .map((attr) => [attr, attrs[attr].default] as const);
    if (kept.length) table[name] = Object.fromEntries(kept);
  }
  return table;
}

describe('valeurs par défaut de l’éditeur, copiées pour le cœur', () => {
  it('editor_defaults.json est celle du schéma de l’éditeur', () => {
    const schema = getSchema(documentExtensions('page', true));
    const expected = { nodes: defaultsOf(schema.nodes), marks: defaultsOf(schema.marks) };
    if (process.env.EDITOR_DEFAULTS === 'write') {
      // Une ligne par type, dans le style de Prettier (`{ "a": 1 }`).
      const inline = (value: unknown): string => {
        if (Array.isArray(value)) return `[${value.map(inline).join(', ')}]`;
        if (value === null || typeof value !== 'object') return JSON.stringify(value);
        const entries = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
        return entries.length ? `{ ${entries.join(', ')} }` : '{}';
      };
      const lines = (table: Table) =>
        Object.entries(table)
          .map(([name, attrs]) => `    ${JSON.stringify(name)}: ${inline(attrs)}`)
          .join(',\n');
      writeFileSync(
        FILE,
        `{\n  "nodes": {\n${lines(expected.nodes)}\n  },\n  "marks": {\n${lines(expected.marks)}\n  }\n}\n`,
      );
    }
    expect(JSON.parse(readFileSync(FILE, 'utf8'))).toEqual(expected);
  });

  it('tout attribut de l’éditeur a une valeur par défaut', () => {
    // Sans valeur par défaut, l'éditeur refuserait un contenu importé qui omet l'attribut.
    const schema = getSchema(documentExtensions('page', true));
    for (const [name, type] of Object.entries({ ...schema.nodes, ...schema.marks })) {
      const attrs = (type.spec.attrs ?? {}) as Record<string, { default?: unknown }>;
      for (const [attr, spec] of Object.entries(attrs))
        expect(spec.default, `${name}.${attr}`).not.toBeUndefined();
    }
  });
});
