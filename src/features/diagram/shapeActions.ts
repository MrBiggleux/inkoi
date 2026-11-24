import { createContext } from 'react';

/** Actions d'une forme en cours d'édition du texte, fournies par l'éditeur de diagramme. */
export interface ShapeActions {
  onText: (id: string, text: string) => void;
  onEditEnd: () => void;
  /** Carte mentale : Tab ou Maj+Tab pendant la saisie terminent le texte et enchaînent. */
  mindmap?: boolean;
  onMindKey?: (id: string, key: 'Tab' | 'ShiftTab') => void;
  /** Carte mentale : replie ou déplie un nœud (bouton du nœud). */
  onToggle?: (id: string) => void;
  /** Carte mentale : texte en cours de saisie, pour que le nœud s'agrandisse lettre après lettre. */
  onLive?: (id: string, text: string) => void;
}

/**
 * Astuce React : ces actions lisent l'état courant du diagramme (refs). Rangées dans les données
 * des nœuds, construites pendant le rendu, React Compiler ne pouvait pas savoir qu'elles ne
 * servent qu'aux événements ; par un contexte, elles arrivent comme une prop de composant.
 */
export const ShapeActionsContext = createContext<ShapeActions>({
  onText: () => {},
  onEditEnd: () => {},
});
