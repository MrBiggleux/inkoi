import { describe, expect, it } from 'vitest';
import {
  formatQuantity,
  ingredientLine,
  ingredientsText,
  parseIngredient,
  parseIngredients,
  parseNumber,
  readIngredients,
  scaleFactor,
} from './ingredients';

const line = (text: string, factor: number) => ingredientLine(parseIngredient(text), factor, 'fr');

describe('ingrédients : lecture', () => {
  it('lit les quantités entières, décimales, fractionnaires et mixtes', () => {
    expect(parseNumber('3')).toBe(3);
    expect(parseNumber('1,5')).toBe(1.5);
    expect(parseNumber('1.5')).toBe(1.5);
    expect(parseNumber('1/2')).toBe(0.5);
    expect(parseNumber('½')).toBe(0.5);
    expect(parseNumber('1 ½')).toBe(1.5);
    expect(parseNumber('1½')).toBe(1.5);
    expect(parseNumber('1 1/2')).toBe(1.5);
    expect(parseNumber('1/0')).toBeNull();
  });

  it('sépare quantité, unité et reste de la ligne', () => {
    expect(parseIngredient('200 g de farine')).toEqual({
      qty: 200,
      qtyMax: null,
      unit: 'g',
      text: 'de farine',
    });
    expect(parseIngredient('200g de farine').unit).toBe('g');
    expect(parseIngredient('1/2 citron')).toMatchObject({ qty: 0.5, unit: '', text: 'citron' });
    expect(parseIngredient("2 c. à soupe d'huile d'olive")).toMatchObject({
      qty: 2,
      unit: 'c. à soupe',
      text: "d'huile d'olive",
    });
    expect(parseIngredient('2 à 3 œufs')).toMatchObject({ qty: 2, qtyMax: 3, text: 'œufs' });
    expect(parseIngredient('3 gâteaux secs')).toMatchObject({ unit: '', text: 'gâteaux secs' });
    expect(parseIngredient('1 cup flour')).toMatchObject({ qty: 1, unit: 'cup', text: 'flour' });
  });

  it('garde tel quel un ingrédient sans quantité, repère les intertitres', () => {
    expect(parseIngredient('sel, poivre')).toEqual({
      qty: null,
      qtyMax: null,
      unit: '',
      text: 'sel, poivre',
    });
    expect(parseIngredient('Pour la pâte :').section).toBe(true);
    expect(parseIngredients('200 g de farine\n\n sel ').map((i) => i.text)).toEqual([
      'de farine',
      'sel',
    ]);
  });
});

describe('ingrédients : recalcul des portions', () => {
  it('multiplie et arrondit selon le nombre de personnes', () => {
    expect(scaleFactor(4, 6)).toBe(1.5);
    expect(scaleFactor(null, 6)).toBe(1);
    expect(line('200 g de farine', 1.5)).toBe('300 g de farine');
    expect(line('3 œufs', 0.5)).toBe('1 ½ œufs');
    expect(line('1/2 citron', 2)).toBe('1 citron');
    expect(line('1/2 citron', 1.5)).toBe('¾ citron');
    expect(line('25 g de beurre', 1.5)).toBe('38 g de beurre');
    expect(line('2 à 3 œufs', 2)).toBe('4–6 œufs');
    expect(line('sel', 3)).toBe('sel');
  });

  it('décimales pour les unités métriques, fractions pour ce qui se compte', () => {
    expect(formatQuantity(7.5, 'g', 'fr')).toBe('7,5');
    expect(formatQuantity(7.5, 'g', 'en')).toBe('7.5');
    expect(formatQuantity(1.5, 'cl', 'fr')).toBe('1,5');
    expect(formatQuantity(1.5, '', 'fr')).toBe('1 ½');
    expect(formatQuantity(0.333, '', 'fr')).toBe('⅓');
    expect(formatQuantity(2.66, 'tasses', 'fr')).toBe('2 ⅔');
    expect(formatQuantity(0.15, '', 'fr')).toBe('0,15');
    expect(formatQuantity(2.98, '', 'fr')).toBe('3');
    expect(formatQuantity(1234.4, 'g', 'fr')).toBe((1234).toLocaleString('fr'));
  });

  it("relit des attributs abîmés et rend le texte d'origine", () => {
    const attrs = readIngredients({
      servings: '4',
      items: [{ qty: 0.5, qtyMax: null, unit: '', text: 'citron' }, null, { text: 'sel' }],
    });
    expect(attrs.servings).toBe(4);
    expect(attrs.items).toHaveLength(2);
    expect(ingredientsText(attrs.items, 'fr')).toBe('½ citron\nsel');
    expect(readIngredients({ servings: -2 }).servings).toBeNull();
  });
});
