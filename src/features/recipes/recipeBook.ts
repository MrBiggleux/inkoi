/**
 * Livre de recettes en PDF (D7.8) : préparation des fiches pour le cœur, qui compose le livre
 * (`inkoi_book::recipes`). Les pastilles et la photo se calculent ici comme pour la fiche à
 * l'écran ; les blocs Ingrédients et Étapes deviennent des listes (le livre ne connaît que les
 * blocs ordinaires) ; les colonnes restent, le cœur les met côte à côte. Module pur, testé
 * (`recipeBook.test.ts`).
 */
import { cardImageInRow, firstImage } from '@/features/database/cardImage';
import type { DatabaseContent, Property, Row, View } from '@/features/database/model';
import { titleProperty } from '@/features/database/values';
import type { RecipeBookEntry, RecipeBookSection } from '@/lib/recipes';
import { ingredientLine, readIngredients } from './ingredients';
import { chipLabel, recipeChips } from './model';
import { readSteps } from './steps';

type Node = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: Node[];
  [k: string]: unknown;
};

const paragraph = (text: string, marks?: { type: string }[]): Node => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text, ...(marks && { marks }) }] : [],
});

/**
 * Contenu d'une fiche pour le livre : chaque bloc Ingrédients devient « Pour N personnes » et une
 * liste à puces (intertitres en gras), chaque bloc Étapes une liste numérotée ; le reste ne change
 * pas. `forPeople` écrit « Pour N personnes » dans la langue de l'interface.
 */
export function bookContent(
  content: unknown,
  locale: string,
  forPeople: (n: number) => string,
): Node {
  const convert = (node: Node): Node[] => {
    if (node.type === 'ingredients') {
      const { servings, items } = readIngredients(node.attrs);
      const out: Node[] = [];
      if (servings) out.push(paragraph(forPeople(servings), [{ type: 'italic' }]));
      if (items.length)
        out.push({
          type: 'bulletList',
          content: items.map((item) => ({
            type: 'listItem',
            content: [
              item.section
                ? paragraph(item.text, [{ type: 'bold' }])
                : paragraph(ingredientLine(item, 1, locale)),
            ],
          })),
        });
      return out;
    }
    if (node.type === 'steps') {
      const steps = readSteps(node.attrs);
      return steps.length
        ? [
            {
              type: 'orderedList',
              attrs: { start: 1 },
              content: steps.map((s) => ({ type: 'listItem', content: [paragraph(s.text)] })),
            },
          ]
        : [];
    }
    return [
      Array.isArray(node.content) ? { ...node, content: node.content.flatMap(convert) } : node,
    ];
  };
  const doc = (content ?? {}) as Node;
  return { type: 'doc', content: Array.isArray(doc.content) ? doc.content.flatMap(convert) : [] };
}

/** Vue fictive « galerie » : la photo d'une fiche se cherche comme celle d'une carte. */
const PHOTO_VIEW = { id: 'recipe', name: '', type: 'gallery' } as View;

/** Photo d'une fiche : couverture, image d'une propriété Fichiers, sinon première image du contenu. */
export const recipePhoto = (db: DatabaseContent, row: Row, content: unknown): string | null =>
  cardImageInRow(db, PHOTO_VIEW, row) ?? firstImage(content);

/** Fiche prête pour le cœur. */
export function recipeEntry(
  db: DatabaseContent,
  row: Row,
  content: unknown,
  locale: string,
  forPeople: (n: number) => string,
): RecipeBookEntry {
  const details = recipeChips(db, row)
    .map((chip) => chipLabel(chip))
    .join(' · ');
  return {
    id: row.id,
    title: String(row.cells[titleProperty(db).id] ?? '').trim(),
    photo: recipePhoto(db, row, content),
    details: details || null,
    content: bookContent(content, locale, forPeople),
  };
}

/**
 * Fiches groupées par catégorie (propriété Sélection `category`), dans l'ordre de ses options ;
 * les fiches sans catégorie viennent à la fin, sans partie. Sans propriété de catégorie : une
 * seule suite de fiches. L'ordre des fiches dans une catégorie est celui de `rows`.
 */
export function recipeSections(
  category: Property | undefined,
  rows: readonly Row[],
  entry: (row: Row) => RecipeBookEntry,
): RecipeBookSection[] {
  if (!category || category.type !== 'select') {
    return rows.length ? [{ title: null, recipes: rows.map(entry) }] : [];
  }
  const options = category.options ?? [];
  const sections: RecipeBookSection[] = options
    .map((option) => ({
      title: option.name,
      recipes: rows.filter((r) => r.cells[category.id] === option.id).map(entry),
    }))
    .filter((s) => s.recipes.length > 0);
  const known = new Set(options.map((o) => o.id));
  const others = rows.filter((r) => !known.has(String(r.cells[category.id] ?? '')));
  if (others.length) sections.push({ title: null, recipes: others.map(entry) });
  return sections;
}
