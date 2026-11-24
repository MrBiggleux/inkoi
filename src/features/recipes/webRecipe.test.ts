import { describe, expect, it } from 'vitest';
import type { DatabaseContent } from '@/features/database/model';
import { readRecipe } from './cooking';
import { recipeCells, recipeContent, type ContentLabels, type WebRecipe } from './webRecipe';

const recipe: WebRecipe = {
  url: 'https://cuisine.example.org/tarte',
  title: 'Tarte aux pommes',
  description: 'Fine et croustillante.',
  image: null,
  servings: 6,
  yieldText: null,
  prepMinutes: 20,
  cookMinutes: 35,
  totalMinutes: 55,
  category: 'Dessert',
  ingredients: ['1 pâte brisée', '4 pommes', '30 g de beurre'],
  steps: ['Étaler la pâte.', 'Cuire 35 min.'],
  missing: ['photo'],
};

const db = {
  properties: [
    { id: 't', name: 'Recette', type: 'title' },
    {
      id: 'c',
      name: 'Catégorie',
      type: 'select',
      options: [{ id: 'o1', name: 'dessert', color: 'pink' }],
    },
    { id: 's', name: 'Personnes', type: 'number' },
    { id: 'p', name: 'Préparation (min)', type: 'number' },
  ],
  rows: [],
  views: [],
} as unknown as DatabaseContent;

const names = {
  servings: ['Personnes', 'Servings'],
  prep: ['Préparation (min)'],
  cook: ['Cuisson (min)'],
  category: ['Catégorie'],
};

const labels: ContentLabels = {
  ingredients: 'Ingrédients',
  steps: 'Étapes',
  notes: 'Notes',
  source: 'Source :',
  leftover: (row, yieldText) => [
    ...(row.cook ? [`Cuisson : ${row.cook} min`] : []),
    ...(row.category ? [`Catégorie : ${row.category}`] : []),
    ...(yieldText ? [`Quantité : ${yieldText}`] : []),
  ],
};

describe('fiche d’une recette importée', () => {
  it('remplit les propriétés du livre qui existent, par leur nom', () => {
    const row = recipeCells(db, recipe, names);
    expect(row.cells).toEqual({ t: 'Tarte aux pommes', c: 'o1', s: 6, p: 20 });
    // Pas de propriété « Cuisson » ici : la durée part dans les notes.
    expect(row.leftover).toEqual({ cook: 35 });
  });

  it('une catégorie inconnue du livre n’est pas créée, elle va dans les notes', () => {
    const row = recipeCells(db, { ...recipe, category: 'Goûter' }, names);
    expect(row.cells.c).toBeUndefined();
    expect(row.leftover.category).toBe('Goûter');
  });

  it('rien n’est inventé : les champs absents restent vides', () => {
    const empty = {
      ...recipe,
      servings: null,
      prepMinutes: null,
      cookMinutes: null,
      category: null,
    };
    const row = recipeCells(db, { ...empty, totalMinutes: null }, names);
    expect(row.cells).toEqual({ t: 'Tarte aux pommes' });
    expect(row.leftover).toEqual({});
    // Temps total seul : gardé dans les notes.
    expect(recipeCells(db, empty, names).leftover).toEqual({ total: 55 });
  });

  it('contenu : blocs Ingrédients et Étapes lisibles par le mode « en cuisine », puis la source', () => {
    const row = recipeCells(db, recipe, names);
    const content = recipeContent(recipe, row, labels);
    const read = readRecipe(content);
    expect(read.servings).toBe(6);
    expect(read.ingredients.map((i) => i.qty)).toEqual([1, 4, 30]);
    expect(read.steps.map((s) => s.text)).toEqual(['Étaler la pâte.', 'Cuire 35 min.']);
    const blocks = content.content as Record<string, unknown>[];
    expect(blocks[0]).toMatchObject({ type: 'paragraph' });
    expect(JSON.stringify(blocks.at(-1))).toContain('"href":"https://cuisine.example.org/tarte"');
    expect(JSON.stringify(content)).toContain('Cuisson : 35 min');
  });
});
