/**
 * Mode « en cuisine » et liste de courses (D7.6) : lecture d'une recette dans un document (ses
 * blocs Ingrédients et Étapes), ingrédients cités par une étape. Module pur, testé
 * (`cooking.test.ts`).
 */
import { readIngredients, type Ingredient } from './ingredients';
import { readSteps, type Step } from './steps';

export interface RecipeDoc {
  /** Personnes de la recette d'origine (premier bloc Ingrédients qui en donne). */
  servings: number | null;
  ingredients: Ingredient[];
  steps: Step[];
}

type JsonNode = { type?: unknown; attrs?: unknown; content?: unknown };

/** Blocs Ingrédients et Étapes d'un document, dans l'ordre, à toute profondeur (colonnes…). */
export function readRecipe(content: unknown): RecipeDoc {
  const recipe: RecipeDoc = { servings: null, ingredients: [], steps: [] };
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as JsonNode;
    if (n.type === 'ingredients') {
      const block = readIngredients(n.attrs);
      recipe.servings ??= block.servings;
      recipe.ingredients.push(...block.items);
    } else if (n.type === 'steps') {
      recipe.steps.push(...readSteps(n.attrs));
    }
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(content);
  return recipe;
}

/** La recette a-t-elle de quoi cuisiner ou faire des courses ? */
export const hasRecipe = (recipe: RecipeDoc) =>
  recipe.ingredients.some((i) => !i.section) || recipe.steps.length > 0;

/** Texte comparable : minuscules, sans accents, « œ » écrit « oe ». */
export const fold = (text: string) =>
  text
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');

/** Mot au singulier, approché : « œufs » → « oeuf », « tomates » → « tomate », « choux » → « chou ». */
const singular = (word: string) => (word.length > 3 ? word.replace(/[sx]$/, '') : word);

// i18n-ignore : mots de liaison écartés du nom d'un ingrédient (« de farine », « of flour »).
const LINKS = /^(?:de la |de l'|de l’|du |des |de |d'|d’|of |the |a |an )/;

/**
 * Nom comparable d'un ingrédient : son texte sans liaison ni précision (« de farine T55, tamisée »
 * → « farine t55 »), au singulier. Sert à regrouper les courses et à retrouver un ingrédient
 * dans une étape.
 */
export function ingredientKey(text: string): string {
  const base = fold(text).split(/[,(;]/)[0].trim().replace(LINKS, '').trim();
  return base.split(/\s+/).filter(Boolean).map(singular).join(' ');
}

/** Mots d'une étape, comparables. */
const words = (text: string) =>
  new Set(
    fold(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .map(singular),
  );

// i18n-ignore : liaison entre un contenant et son contenu (« noisette de beurre », « pinch of salt »).
const COMPLEMENT = /\s(?:de la|de l'|de l’|du|des|de|d'|d’|of)\s?(\p{L}+)/u;

/** Mots qui désignent un ingrédient : le premier de son nom, et celui qui suit « de ». */
function ingredientWords(text: string): string[] {
  const key = ingredientKey(text);
  const head = key.split(' ')[0];
  const complement = key.match(COMPLEMENT)?.[1];
  return [head, complement ? singular(complement) : ''].filter((w) => w && w.length >= 3);
}

/**
 * Ingrédients cités par une étape (indices dans `ingredients`) : ceux dont le premier mot du nom,
 * ou le mot qui suit « de » (trois lettres au moins), apparaît dans l'étape. « Battre les œufs
 * avec le sucre » retrouve « 3 œufs » et « 100 g de sucre » ; « fondre au beurre » retrouve « 1
 * noisette de beurre ».
 */
export function stepIngredients(step: string, ingredients: readonly Ingredient[]): number[] {
  const found = words(step);
  return ingredients.flatMap((item, index) =>
    !item.section && ingredientWords(item.text).some((w) => found.has(w)) ? [index] : [],
  );
}
