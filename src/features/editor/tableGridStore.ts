import type { Editor } from '@tiptap/core';
import { create } from 'zustand';

/** Taille maximale proposée par la grille (lignes × colonnes). */
export const GRID_ROWS = 8;
export const GRID_COLS = 8;

/**
 * Grille de tableau ouverte au curseur par la commande « / Tableau » (#316). `editor` : celui de la commande, seul à l'afficher (une fiche
 * peut s'ouvrir par-dessus un document, chacun avec son éditeur).
 */
export const useTableGrid = create<{
  editor: Editor | null;
  at: { left: number; top: number } | null;
  open: (editor: Editor, at: { left: number; top: number }) => void;
  close: () => void;
}>((set) => ({
  editor: null,
  at: null,
  open: (editor, at) => set({ editor, at }),
  close: () => set({ editor: null, at: null }),
}));
