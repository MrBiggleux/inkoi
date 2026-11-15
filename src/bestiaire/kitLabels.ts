// Textes des composants du kit (Modal, ConfirmHost). Le kit ne dépend d'aucun moteur de
// traduction (ADR 0001) : l'application fournit ses textes par `KitLabels.Provider`, et le
// français sert de repli (tests, composant monté hors de l'application).
import { createContext, useContext } from 'react';

export interface KitLabels {
  close: string;
  cancel: string;
  maximize: string;
  restore: string;
  resize: string;
}

// i18n-ignore : textes de repli du kit, remplacés par ceux de l'application.
const FALLBACK: KitLabels = {
  close: 'Fermer',
  cancel: 'Annuler',
  maximize: 'Agrandir',
  restore: 'Rétablir la taille',
  resize: 'Glisser pour redimensionner, double-clic pour la taille par défaut',
};

/**
 * Astuce React : un contexte traverse les portails (`createPortal`) ; une fenêtre rendue dans
 * `document.body` lit donc bien les textes fournis plus haut dans l'arbre
 * (`<KitLabels.Provider value={…}>`).
 */
export const KitLabels = createContext<KitLabels>(FALLBACK);

export const useKitLabels = () => useContext(KitLabels);
