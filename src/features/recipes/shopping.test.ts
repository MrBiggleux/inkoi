import { describe, expect, it } from 'vitest';
import { readRecipe, type RecipeDoc } from './cooking';
import { parseIngredients } from './ingredients';
import {
  aisleOf,
  appendBlocks,
  buildShoppingList,
  byAisle,
  guessAisle,
  shoppingBlocks,
  shoppingLine,
  type ShoppingSource,
} from './shopping';

const recipe = (servings: number | null, lines: string): RecipeDoc => ({
  servings,
  ingredients: parseIngredients(lines),
  steps: [],
});

const lines = (sources: ShoppingSource[]) =>
  buildShoppingList(sources).map((entry) => shoppingLine(entry, 'fr'));

describe('liste de courses', () => {
  it('« 3 œufs » et « 2 œufs » donnent « 5 œufs »', () => {
    expect(
      lines([
        { title: 'Crêpes', recipe: recipe(null, '3 œufs'), people: null },
        { title: 'Gâteau', recipe: recipe(null, '2 œufs'), people: null },
      ]),
    ).toEqual(['5 œufs']);
  });

  it('garde la clé d’une ligne, unité comprise, telle qu’elle est enregistrée', () => {
    // Comme `ingredientKey` (`cooking.test.ts`) : clé d'identité, pas une recherche (#520).
    // Valeurs relevées sur la version 0.2.0-beta.6.
    const keys = (text: string) =>
      buildShoppingList([{ title: 'A', recipe: recipe(null, text), people: null }]).map(
        (entry) => entry.key,
      );
    expect(keys('2 Cuillères à soupe d’huile d’olive')).toEqual(['cuillere a soupe|huile d’olive']);
    expect(keys("2 cuillères à soupe d'huile d'olive")).toEqual(["cuillere a soupe|huile d'olive"]);
    expect(keys('3 œufs\n1 chou-fleur\nsel')).toEqual(['|oeuf', '|chou-fleur', '-|sel']);
  });

  it('des unités différentes restent sur deux lignes', () => {
    expect(
      lines([
        { title: 'A', recipe: recipe(null, '200 g de farine'), people: null },
        { title: 'B', recipe: recipe(null, '1 kg de farine\n50 g de farine'), people: null },
      ]),
    ).toEqual(['250 g de farine', '1 kg de farine']);
  });

  it('suit le nombre de personnes de chaque recette', () => {
    expect(
      lines([
        { title: 'A', recipe: recipe(4, '2 œufs\n200 g de sucre'), people: 6 },
        { title: 'B', recipe: recipe(2, '1 œuf'), people: 2 },
      ]),
    ).toEqual(['4 œufs', '300 g de sucre']);
  });

  it('singulier et pluriel, majuscules et précisions se regroupent', () => {
    const list = buildShoppingList([
      {
        title: 'A',
        recipe: recipe(null, '1 Citron, zesté\n2 cuillères à soupe de miel'),
        people: null,
      },
      { title: 'B', recipe: recipe(null, '2 citrons\n1 cuillère à soupe de miel'), people: null },
    ]);
    expect(list.map((e) => shoppingLine(e, 'fr'))).toEqual([
      '3 Citron, zesté',
      '3 cuillères à soupe de miel',
    ]);
    expect(list[0].recipes).toEqual(['A', 'B']);
  });

  it('sans quantité : une seule ligne, jamais additionnée', () => {
    expect(
      lines([
        { title: 'A', recipe: recipe(null, 'sel\n5 g de sel'), people: null },
        { title: 'B', recipe: recipe(null, 'Sel'), people: null },
      ]),
    ).toEqual(['sel', '5 g de sel']);
  });

  it('fourchettes additionnées', () => {
    expect(
      lines([
        { title: 'A', recipe: recipe(null, '2 à 3 œufs'), people: null },
        { title: 'B', recipe: recipe(null, '1 œuf'), people: null },
      ]),
    ).toEqual(['3–4 œufs']);
  });

  it('intertitres écartés', () => {
    expect(
      lines([{ title: 'A', recipe: recipe(null, 'Pour la pâte :\n2 œufs'), people: null }]),
    ).toEqual(['2 œufs']);
  });

  it('classée par rayon, liste à cocher', () => {
    const list = buildShoppingList([
      { title: 'A', recipe: recipe(null, '2 œufs\n200 g de farine\nsel'), people: null },
    ]);
    const aisles = { oeuf: 'dairy', farine: 'pantry' } as const;
    expect(byAisle(list, aisles).map((g) => [g.aisle, g.items.length])).toEqual([
      ['dairy', 1],
      ['pantry', 1],
      ['spices', 1],
    ]);
    const blocks = shoppingBlocks(list, aisles, 'fr', (a) => a.toUpperCase());
    expect(blocks.map((b) => b.type)).toEqual([
      'heading',
      'taskList',
      'heading',
      'taskList',
      'heading',
      'taskList',
    ]);
    // Un seul rayon : pas d'intertitre.
    const one = buildShoppingList([{ title: 'A', recipe: recipe(null, '2 œufs'), people: null }]);
    expect(shoppingBlocks(one, {}, 'fr', String).map((b) => b.type)).toEqual(['taskList']);
  });

  it('rayon proposé pour les ingrédients courants, le choix retenu l’emporte', () => {
    expect(guessAisle('oeuf')).toBe('dairy');
    expect(guessAisle('poireau')).toBe('produce');
    expect(guessAisle("huile d'olive")).toBe('pantry');
    expect(guessAisle('truffe noire')).toBe('other');
    const [entry] = buildShoppingList([
      { title: 'A', recipe: recipe(null, '3 œufs'), people: null },
    ]);
    expect(aisleOf(entry, {})).toBe('dairy');
    expect(aisleOf(entry, { oeuf: 'pantry' })).toBe('pantry');
  });

  it('ajout à une page existante', () => {
    const blocks = [{ type: 'taskList', content: [] }];
    expect(appendBlocks({ type: 'doc', content: [{ type: 'paragraph' }] }, blocks).content).toEqual(
      blocks,
    );
    const page = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x' }] }],
    };
    expect(appendBlocks(page, blocks).content).toHaveLength(2);
    expect(appendBlocks(null, blocks).content).toEqual(blocks);
  });

  it('lit une recette entière', () => {
    const doc = {
      type: 'doc',
      content: [{ type: 'ingredients', attrs: { servings: 2, items: parseIngredients('1 œuf') } }],
    };
    // Le nom n'est pas accordé (pas de règles de pluriel) : la quantité seule change.
    expect(lines([{ title: 'A', recipe: readRecipe(doc), people: 4 }])).toEqual(['2 œuf']);
  });
});
