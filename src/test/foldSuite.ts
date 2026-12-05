import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/*
 * Suite du repli partagée avec le cœur (`crates/inkoi-core/src/fold.rs`, #520) : la règle est
 * écrite une fois de chaque côté, et ces cas les tiennent égales. Lue par les tests du repli
 * (`src/lib/fold.test.ts`) et par ceux de chaque écran qui cherche.
 */
export interface FoldSuite {
  /** La table des lettres qui ne se décomposent pas (« œ » donne « oe »). */
  letters: { from: string; to: string }[];
  /** Les séparateurs, en points de code hexadécimaux. */
  separators: string[];
  folds: { name: string; text: string; folded: string }[];
  finds: { name: string; query: string; text: string; found: boolean }[];
  /** `words` : le mot entier marqué (extrait du cœur) ; `part` : le passage exact (dans la page). */
  highlights: { name: string; query: string; text: string; words: string; part: string }[];
  /** Filtres d'une base sur les lignes `rows` (leur titre) ; `expected` : les titres gardés. */
  filters: {
    rows: string[];
    cases: {
      name: string;
      operator: 'contains' | 'notContains' | 'equals' | 'notEquals';
      value: string;
      expected: string[];
    }[];
  };
}

export const foldSuite = JSON.parse(
  readFileSync(resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/fold_cases.json'), 'utf8'),
) as FoldSuite;

/** Le texte avec chaque passage entre crochets, comme l'écrit la suite. */
export function bracket(text: string, ranges: { start: number; end: number }[]): string {
  let marked = '';
  let at = 0;
  for (const range of ranges) {
    marked += `${text.slice(at, range.start)}[${text.slice(range.start, range.end)}]`;
    at = range.end;
  }
  return marked + text.slice(at);
}
