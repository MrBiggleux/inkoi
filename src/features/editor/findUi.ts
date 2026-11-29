import type { Editor } from '@tiptap/core';
import { create } from 'zustand';

/**
 * Recherche ouverte (par éditeur) : le raccourci de `pageSearch` ou la palette l'ouvrent, la barre
 * du document la montre. Module léger, sans ProseMirror (l'éditeur n'est importé qu'en type) : la
 * palette de commandes peut l'ouvrir sans charger l'éditeur.
 */
export const useFindUi = create<{
  editor: Editor | null;
  /** Change à chaque ouverture, pour reprendre le focus même si la recherche est déjà ouverte. */
  token: number;
  open: (editor: Editor) => void;
  close: () => void;
}>((set) => ({
  editor: null,
  token: 0,
  open: (editor) => set((s) => ({ editor, token: s.token + 1 })),
  close: () => set({ editor: null }),
}));
