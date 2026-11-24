/**
 * Import d'une recette depuis une page web (D7.7) : types partagés par les moteurs et
 * l'interface. Lecture côté Rust (`inkoi_links::recipe`), réservée à l'internet public et
 * désactivée par défaut (`RECIPES_WEB_IMPORT_KEY`).
 */

/** Réglage : `{ enabled: true }` permet la lecture des pages web. */
export const RECIPES_WEB_IMPORT_KEY = 'recipes.webImport';

/** Recette lue dans une page (`inkoi_links::recipe::WebRecipe`). */
export interface WebRecipe {
  /** Adresse finale de la page, gardée comme source. */
  url: string;
  title: string;
  description: string | null;
  /** Adresse absolue de la photo. */
  image: string | null;
  servings: number | null;
  /** Rendement écrit (« 12 biscuits ») quand il dit plus qu'un nombre. */
  yieldText: string | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  totalMinutes: number | null;
  category: string | null;
  ingredients: string[];
  steps: string[];
  /** Champs absents : `title`, `photo`, `servings`, `times`, `ingredients`, `steps`, `category`. */
  missing: string[];
}
