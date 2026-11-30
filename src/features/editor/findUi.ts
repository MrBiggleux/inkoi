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

/** Éditeurs qui ont une barre où montrer la recherche (`DocumentToolbar`). */
const bars = new WeakSet<Editor>();

/**
 * Déclare la barre d'un éditeur ; rend la fonction qui la retire (le nettoyage d'un effet). Le
 * contenu d'une ligne de base a l'éditeur d'un document, mais pas sa barre : la recherche n'y est
 * proposée ni par la palette, ni par son raccourci, plutôt que d'ouvrir une recherche sans barre.
 */
export function declareFindBar(editor: Editor): () => void {
  bars.add(editor);
  return () => void bars.delete(editor);
}

/** Vrai si une recherche ouverte sur cet éditeur a une barre où s'afficher. */
export const hasFindBar = (editor: Editor | null) => !!editor && bars.has(editor);
