import { describe, expect, it } from 'vitest';
import type { DatabaseContent, Row } from '@/features/database/model';
import { parseIngredients } from './ingredients';
import { bookContent, recipeEntry, recipeSections } from './recipeBook';

const forPeople = (n: number) => `Pour ${n} personnes`;

const db = {
  properties: [
    { id: 't', name: 'Recette', type: 'title' },
    {
      id: 'c',
      name: 'Catégorie',
      type: 'select',
      options: [
        { id: 'main', name: 'Plat', color: 'orange' },
        { id: 'dessert', name: 'Dessert', color: 'pink' },
      ],
    },
    { id: 's', name: 'Personnes', type: 'number' },
  ],
  rows: [],
  views: [],
  rowLayout: { type: 'recipe', chips: ['s'] },
} as unknown as DatabaseContent;

const row = (id: string, title: string, category: string | null, cover?: string): Row =>
  ({
    id,
    cells: { t: title, c: category, s: 4 },
    cover: cover ?? null,
    createdAt: '',
    updatedAt: '',
  }) as unknown as Row;

const content = {
  type: 'doc',
  content: [
    {
      type: 'columns',
      attrs: { widths: [1, 1.4] },
      content: [
        {
          type: 'column',
          content: [
            {
              type: 'ingredients',
              attrs: { servings: 4, items: parseIngredients('Pour la pâte :\n3 œufs\n1/2 citron') },
            },
          ],
        },
        {
          type: 'column',
          content: [{ type: 'steps', attrs: { items: [{ id: 'a', text: 'Mélanger.' }] } }],
        },
      ],
    },
    { type: 'image', attrs: { src: 'data:image/png;base64,AAAA' } },
  ],
};

describe('livre de recettes : fiches pour le cœur', () => {
  it('ingrédients et étapes deviennent des listes, les colonnes restent', () => {
    const doc = bookContent(content, 'fr', forPeople);
    const [columns] = doc.content as { type: string; content: { content: unknown[] }[] }[];
    expect(columns.type).toBe('columns');
    expect(JSON.stringify(columns.content[0])).toContain('Pour 4 personnes');
    expect(JSON.stringify(columns.content[0])).toContain('"bulletList"');
    expect(JSON.stringify(columns.content[0])).toContain('½ citron');
    expect(JSON.stringify(columns.content[0])).toContain('"bold"');
    expect(JSON.stringify(columns.content[1])).toContain('"orderedList"');
    expect(JSON.stringify(doc)).not.toMatch(/"ingredients"|"steps"/);
  });

  it('fiche : titre, pastilles, photo (couverture, sinon première image du contenu)', () => {
    const entry = recipeEntry(db, row('a', ' Quiche ', 'main'), content, 'fr', forPeople);
    expect(entry.title).toBe('Quiche');
    expect(entry.details).toBe('Personnes : 4');
    expect(entry.photo).toBe('data:image/png;base64,AAAA');
    expect(
      recipeEntry(db, row('a', 'Q', 'main', 'att-1.jpg'), content, 'fr', forPeople).photo,
    ).toBe('att-1.jpg');
  });

  it('classées par catégorie, dans l’ordre des options ; sans catégorie à la fin', () => {
    const rows = [
      row('1', 'Mousse', 'dessert'),
      row('2', 'Soupe', null),
      row('3', 'Quiche', 'main'),
    ];
    const sections = recipeSections(db.properties[1], rows, (r) =>
      recipeEntry(db, r, null, 'fr', forPeople),
    );
    expect(sections.map((s) => [s.title, s.recipes.map((r) => r.title)])).toEqual([
      ['Plat', ['Quiche']],
      ['Dessert', ['Mousse']],
      [null, ['Soupe']],
    ]);
    // Sans propriété de catégorie : une seule suite.
    expect(
      recipeSections(undefined, rows, (r) => recipeEntry(db, r, null, 'fr', forPeople)),
    ).toHaveLength(1);
    expect(recipeSections(undefined, [], (r) => recipeEntry(db, r, null, 'fr', forPeople))).toEqual(
      [],
    );
  });
});
