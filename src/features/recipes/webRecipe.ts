/**
 * Recette importée d'une page web (D7.7) : la recette lue par le cœur (JSON-LD schema.org) devient
 * une fiche du livre de recettes : propriétés (personnes, temps, catégorie) quand le livre en a de
 * ce nom, contenu (ingrédients, étapes, notes) et lien vers la source. Rien n'est deviné : ce que
 * la page ne donne pas reste vide. Module pur, testé (`webRecipe.test.ts`).
 */
import type { CellValue, DatabaseContent, Property } from '@/features/database/model';
import { parseIngredients } from './ingredients';
import type { WebRecipe } from '@/lib/recipes';
import { parseSteps } from './steps';

export type { WebRecipe };

/** Noms possibles des propriétés du livre (langue de l'interface et référence française). */
export interface PropertyNames {
  servings: string[];
  prep: string[];
  cook: string[];
  category: string[];
}

const same = (a: string, b: string) =>
  a.trim().localeCompare(b.trim(), undefined, { sensitivity: 'base' }) === 0;

const find = (db: DatabaseContent, names: string[], types: Property['type'][]) =>
  db.properties.find((p) => types.includes(p.type) && names.some((n) => same(p.name, n)));

export interface RecipeRow {
  cells: Record<string, CellValue>;
  /** Ce qui n'a pas trouvé de propriété : écrit dans les notes de la fiche. */
  leftover: { servings?: number; prep?: number; cook?: number; total?: number; category?: string };
}

/** Cellules d'une fiche : titre, puis personnes, temps et catégorie quand le livre les a. */
export function recipeCells(
  db: DatabaseContent,
  recipe: WebRecipe,
  names: PropertyNames,
): RecipeRow {
  const title = db.properties.find((p) => p.type === 'title');
  const cells: Record<string, CellValue> = {};
  const leftover: RecipeRow['leftover'] = {};
  if (title && recipe.title) cells[title.id] = recipe.title;

  const number = (key: 'servings' | 'prep' | 'cook', value: number | null) => {
    if (value === null) return;
    const property = find(db, names[key], ['number']);
    if (property) cells[property.id] = value;
    else leftover[key] = value;
  };
  number('servings', recipe.servings);
  number('prep', recipe.prepMinutes);
  number('cook', recipe.cookMinutes);
  // Le temps total n'a pas de propriété à lui (formule du livre) : noté seulement s'il apporte
  // quelque chose (préparation ou cuisson inconnue).
  if (recipe.totalMinutes !== null && (recipe.prepMinutes === null || recipe.cookMinutes === null))
    leftover.total = recipe.totalMinutes;

  if (recipe.category) {
    const property = find(db, names.category, ['select']);
    const option = property?.options?.find((o) =>
      recipe.category!.split(',').some((c) => same(o.name, c)),
    );
    if (property && option) cells[property.id] = option.id;
    else leftover.category = recipe.category;
  }
  return { cells, leftover };
}

type Node = Record<string, unknown>;

const text = (value: string, marks?: Node[]): Node => ({
  type: 'text',
  text: value,
  ...(marks && { marks }),
});
const paragraph = (...content: Node[]): Node => ({ type: 'paragraph', content });
const heading = (value: string): Node => ({
  type: 'heading',
  attrs: { level: 3 },
  content: [text(value)],
});

export interface ContentLabels {
  ingredients: string;
  steps: string;
  notes: string;
  source: string;
  /** Lignes des informations sans propriété (« Personnes : 4 »…). */
  leftover: (row: RecipeRow['leftover'], yieldText: string | null) => string[];
}

/**
 * Contenu de la fiche : la description, ingrédients et étapes en deux colonnes (blocs D7.5), les
 * informations sans propriété, puis la source (lien vers la page).
 */
export function recipeContent(recipe: WebRecipe, row: RecipeRow, labels: ContentLabels): Node {
  const blocks: Node[] = [];
  if (recipe.description) blocks.push(paragraph(text(recipe.description, [{ type: 'italic' }])));
  const ingredients: Node = {
    type: 'ingredients',
    attrs: {
      servings: recipe.servings,
      items: parseIngredients(recipe.ingredients.join('\n')),
    },
  };
  const steps: Node = { type: 'steps', attrs: { items: parseSteps(recipe.steps.join('\n')) } };
  // Mêmes colonnes que les fiches du modèle « Livre de recettes » (`template.ts`).
  blocks.push({
    type: 'columns',
    attrs: { widths: [1, 1.4] },
    content: [
      { type: 'column', content: [heading(labels.ingredients), ingredients] },
      { type: 'column', content: [heading(labels.steps), steps] },
    ],
  });
  const notes = labels.leftover(row.leftover, recipe.yieldText);
  if (notes.length) {
    blocks.push(heading(labels.notes));
    blocks.push(...notes.map((line) => paragraph(text(line))));
  }
  blocks.push(
    paragraph(
      text(`${labels.source} `),
      text(recipe.url, [{ type: 'link', attrs: { href: recipe.url } }]),
    ),
  );
  return { type: 'doc', content: blocks };
}
