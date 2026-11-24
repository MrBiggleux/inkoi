import { create } from 'zustand';

/**
 * Fenêtres de la cuisine (D7.6) : le mode « en cuisine » d'une recette et la liste de courses
 * d'un livre de recettes. Montées par `App` (chargées à la première ouverture).
 */

export interface RecipeRef {
  id: string;
  title: string;
}

interface KitchenState {
  /** Recette en cours : son titre et son document (blocs Ingrédients et Étapes). */
  cooking: { title: string; content: unknown } | null;
  /** Livre de recettes dont on prépare les courses, ses recettes et celles déjà choisies. */
  shopping: { pageId: string; recipes: RecipeRef[]; selected: string[] } | null;
  cook: (title: string, content: unknown) => void;
  shop: (pageId: string, recipes: RecipeRef[], selected?: string[]) => void;
  closeCooking: () => void;
  closeShopping: () => void;
}

export const useKitchen = create<KitchenState>((set) => ({
  cooking: null,
  shopping: null,
  cook: (title, content) => set({ cooking: { title, content } }),
  shop: (pageId, recipes, selected = []) => set({ shopping: { pageId, recipes, selected } }),
  closeCooking: () => set({ cooking: null }),
  closeShopping: () => set({ shopping: null }),
}));
