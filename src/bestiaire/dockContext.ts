// Contexte du dock (Dock.tsx) : registre des panneaux, textes et disposition fournis par
// l'application (ADR 0001), et lecture de la largeur d'écran (tiroirs).
import type { LucideIcon } from 'lucide-react';
import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import type { Zone } from './docking';
import type { LayoutStore } from './dockLayout';

/** Panneau de l'application : son titre (traduit), son icône et son contenu. */
export interface DockPanel {
  title: string;
  icon: LucideIcon;
  /** Contenu ; `zone` sert à l'adapter (en largeur ou en hauteur). */
  render: (zone: Zone) => ReactNode;
  /** Pastille de l'onglet (nombre d'éléments en attente…). */
  badge?: number;
}

/** Textes du dock, fournis par l'application (le kit ne traduit rien, ADR 0001). */
export interface DockLabels {
  panels: string;
  menu: string;
  close: string;
  collapse: string;
  closeGroup: string;
  tabHint: string;
  dock: Record<Zone, string>;
  splitBeside: string;
  splitStacked: string;
  reset: string;
  dropTab: string;
  dropLeft: string;
  dropRight: string;
  dropAbove: string;
  dropBelow: string;
  dockHere: string;
  resizeZone: string;
  resizeGroups: string;
  /** Fond des tiroirs (écran étroit) : un toucher les referme. */
  closeDrawer: string;
}

export interface DockContextValue {
  store: LayoutStore;
  panels: Record<string, DockPanel>;
  labels: DockLabels;
  /** Taille par défaut de chaque zone (double-clic sur sa poignée). */
  defaultSizes: Record<Zone, number>;
  /**
   * Où poser le focus quand une zone disparaît avec lui et qu'il n'a nulle part où revenir (le
   * texte de la page, par exemple). Sans elle : la zone de la page (`.dock-main`).
   */
  focusPage?: () => void;
}

const DockContext = createContext<DockContextValue | null>(null);

/**
 * Astuce React : le contexte évite de passer le registre des panneaux et les textes à chaque
 * composant du dock (l'équivalent d'un service injecté par Angular).
 */
export const DockProvider = DockContext.Provider;

export function useDock() {
  const value = useContext(DockContext);
  if (!value) throw new Error('DockProvider manquant');
  return value;
}

/** Écran étroit (téléphone, tablette en portrait, fenêtre rétrécie) : zones latérales en tiroirs. */
export const NARROW = '(max-width: 720px)';
const subscribeNarrow = (notify: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};
/** Astuce React : `useSyncExternalStore` lit une valeur extérieure (ici, la largeur d'écran). */
export const useNarrowScreen = () =>
  useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
