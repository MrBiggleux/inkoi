import { describe, expect, it } from 'vitest';
import { hasRecipe, ingredientKey, readRecipe, stepIngredients } from './cooking';
import { parseIngredients } from './ingredients';

const doc = {
  type: 'doc',
  content: [
    { type: 'heading', content: [{ type: 'text', text: 'Crêpes' }] },
    {
      type: 'columns',
      content: [
        {
          type: 'column',
          content: [
            {
              type: 'ingredients',
              attrs: { servings: 4, items: parseIngredients('3 œufs\n250 g de farine\nsel') },
            },
          ],
        },
        {
          type: 'column',
          content: [
            {
              type: 'steps',
              attrs: {
                items: [
                  { id: 'a', text: 'Mélanger la farine et les œufs' },
                  { id: 'b', text: 'Laisser reposer 1 h' },
                ],
              },
            },
          ],
        },
      ],
    },
  ],
};

describe('lecture d’une recette', () => {
  it('trouve les blocs à toute profondeur', () => {
    const recipe = readRecipe(doc);
    expect(recipe.servings).toBe(4);
    expect(recipe.ingredients.map((i) => i.text)).toEqual(['œufs', 'de farine', 'sel']);
    expect(recipe.steps.map((s) => s.id)).toEqual(['a', 'b']);
    expect(hasRecipe(recipe)).toBe(true);
  });

  it('un document sans bloc de recette n’en est pas une', () => {
    expect(hasRecipe(readRecipe({ type: 'doc', content: [{ type: 'paragraph' }] }))).toBe(false);
    expect(hasRecipe(readRecipe(null))).toBe(false);
  });
});

describe('nom comparable', () => {
  it('sans liaison, précision, accents ni pluriel', () => {
    expect(ingredientKey('de farine T55, tamisée')).toBe('farine t55');
    expect(ingredientKey('œufs')).toBe('oeuf');
    expect(ingredientKey('Œuf')).toBe('oeuf');
    expect(ingredientKey("d'huile d'olive")).toBe("huile d'olive");
    expect(ingredientKey('tomates (bien mûres)')).toBe('tomate');
    expect(ingredientKey('of flour')).toBe('flour');
  });

  it('garde la clé enregistrée avec les rayons choisis', () => {
    // Cette clé n'est pas une recherche : elle est écrite dans `localStorage`
    // (`notylus.recipes.aisles`) avec le rayon que l'utilisateur a choisi pour l'ingrédient. Elle
    // ne suit donc pas la règle commune du repli (#520) : la changer ferait perdre ces rayons,
    // sans un mot. Valeurs relevées sur la version 0.2.0-beta.6.
    const keys: [string, string][] = [
      ["d'huile d'olive", "huile d'olive"],
      ['d’huile d’olive', 'huile d’olive'],
      ['de l’huile d’olive', 'huile d’olive'],
      ["de l'eau", 'eau'],
      ['d’ail', 'ail'],
      ['choux-fleurs', 'choux-fleur'],
      ['porte—monnaie', 'porte—monnaie'],
      ['des œufs frais', 'oeuf frai'],
      ['Œufs', 'oeuf'],
      ['ÆBLESKIVER', 'aebleskiver'],
      ['de la crème fraîche, épaisse', 'creme fraiche'],
      ['de pâte feuilletée ; pur beurre', 'pate feuilletee'],
      ['du thé  vert', 'the vert'],
      ['e\u0301pices', 'epice'],
      ['jalapeño', 'jalapeno'],
      // Écritures non latines : les signes sont retirés ici, la règle commune les garde.
      ['сметаны', 'сметаны'],
      ['Свёклы', 'свеклы'],
      ['ελληνικά', 'ελληνικα'],
    ];
    for (const [text, key] of keys) expect(ingredientKey(text), text).toBe(key);
  });
});

describe('ingrédients d’une étape', () => {
  it('retrouve les ingrédients cités, au singulier comme au pluriel', () => {
    const items = parseIngredients('Pour la pâte :\n3 œufs\n250 g de farine\n100 g de sucre\nsel');
    expect(stepIngredients('Battre l’œuf avec la farine', items)).toEqual([1, 2]);
    expect(stepIngredients('Ajouter le sucre et une pincée de sel', items)).toEqual([3, 4]);
    expect(stepIngredients('Laisser reposer', items)).toEqual([]);
    const more = parseIngredients(
      '1 noisette de beurre\n1 pincée de sel\n2 cuillères à soupe de miel',
    );
    expect(stepIngredients('Faire fondre au beurre, ajouter le miel', more)).toEqual([0, 2]);
  });
});
