import type { EditorView } from '@tiptap/pm/view';
import { create } from 'zustand';

/** Demande de définition : l'expression, sa phrase, sa place dans l'éditeur. */
export interface DefinitionRequest {
  view: EditorView;
  term: string;
  context: string;
  from: number;
  to: number;
  /** Rectangle de l'expression à l'écran (ancre de la bulle). */
  rect: { left: number; top: number; width: number; height: number };
  /** Ouverte au clavier : le focus va dans la bulle. */
  keyboard: boolean;
}

interface DefinitionStore {
  request: DefinitionRequest | null;
  open: (request: DefinitionRequest) => void;
  close: () => void;
}

/** Bulle de définition (une seule à la fois), affichée par `DefinitionPopover`. */
export const useDefinition = create<DefinitionStore>((set) => ({
  request: null,
  open: (request) => set({ request }),
  close: () => set({ request: null }),
}));
