import { create } from 'zustand';

/** Taille maximale proposée par la grille (lignes × colonnes). */
export const GRID_ROWS = 8;
export const GRID_COLS = 8;

/** Grille de tableau ouverte au curseur par la commande « / Tableau » (#316). */
export const useTableGrid = create<{
  at: { left: number; top: number } | null;
  open: (at: { left: number; top: number }) => void;
  close: () => void;
}>((set) => ({
  at: null,
  open: (at) => set({ at }),
  close: () => set({ at: null }),
}));
