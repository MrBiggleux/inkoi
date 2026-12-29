/**
 * Import d'une recette depuis une page web (D7.7) : types partagés par les moteurs et
 * l'interface. Lecture côté Rust (`inkoi_links::recipe`), réservée à l'internet public et
 * désactivée par défaut (`RECIPES_WEB_IMPORT_KEY`).
 */
import type { BookTexts } from './backend';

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

/** Mise en page du livre de recettes en PDF (D7.8). */
export type RecipeBookFormat = 'a4' | 'a5' | 'a4TwoUp';

/** Une fiche préparée pour le livre (`inkoi_book::recipes::RecipeEntry`). */
export interface RecipeBookEntry {
  id: string;
  title: string;
  /** Photo : image incorporée (`data:`) ou identifiant de pièce jointe. */
  photo: string | null;
  /** Pastilles en une ligne. */
  details: string | null;
  /** Contenu de la fiche, blocs Ingrédients et Étapes déjà mis en listes. */
  content: unknown;
}

export interface RecipeBookSection {
  /** Catégorie ; `null` : fiches sans partie. */
  title: string | null;
  recipes: RecipeBookEntry[];
}

/** Demande d'export (`inkoi_book::recipes::RecipeBook`). */
export interface RecipeBookRequest {
  title: string;
  subtitle: string | null;
  language: string;
  format: RecipeBookFormat;
  /** Photo de couverture ; `null` : couverture dessinée (page de titre). */
  cover: string | null;
  sections: RecipeBookSection[];
  /** Mots et formats des fiches, dans la même langue. */
  texts: BookTexts;
  contentsLabel: string;
}
