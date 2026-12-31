// Carnets sans fond PDF dont l'impression a été relevée sur `main` au commit `a5e51ac` (version
// 0.2.0-beta.14), avant toute ligne de #669, dans `print.before.json` : ce relevé ne se régénère
// pas. Aucune donnée réelle : des tracés calculés, des images d'un pixel, les décorations de #664.
import type { NotebookContent } from '@/lib/types';
import { SAMPLE_NOTEBOOK } from '../test-fixtures';
import { DECORATED } from './decorations';
import { CAHIER, line } from './notebookExports';

const LANDSCAPE = { width: 841.89, height: 595.28 };

/** Carnet à pages de tailles diverses (ADR 0022) : A4, paysage, A5, page haute. */
export const SIZED: NotebookContent = {
  paper: 'lined',
  paperColor: 'white',
  pages: [
    { id: 'a4', strokes: [line('a', 100, 1300, 700)] },
    { id: 'paysage', size: LANDSCAPE, strokes: [line('b', 100, 650, 700)] },
    { id: 'a5', size: { width: 419.53, height: 595.28 }, strokes: [line('c', 100, 900, 500)] },
    { id: 'haute', size: { width: 595.28, height: 1190.56 }, strokes: [line('d', 100, 1950, 700)] },
  ],
};

/** Les carnets relevés, sans aucun fond PDF. */
export const PRINT_BEFORE: Record<string, unknown> = {
  sample: SAMPLE_NOTEBOOK,
  cahier: CAHIER,
  decorated: DECORATED,
  sized: SIZED,
};
