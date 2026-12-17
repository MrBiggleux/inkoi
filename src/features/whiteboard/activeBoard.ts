import { create } from 'zustand';
import type { Background } from './background';

/*
 * Le tableau blanc ouvert, vu des panneaux de la coque (ADR 0023 § 7) : son fond se règle dans
 * l'onglet Style, le plan de ses cadres et son nombre d'objets se lisent dans l'onglet Infos.
 * `WhiteboardView` le tient à jour et le vide en se démontant. Sans dépendance vers le moteur du
 * tableau : ce fichier est dans le morceau de la coque, le moteur dans le sien.
 */

export interface BoardFrame {
  id: string;
  title: string;
}

interface ActiveBoard {
  /** Page du tableau ouvert ; `null` : aucun. */
  pageId: string | null;
  background: Background;
  /** Cadres, dans l'ordre de lecture : le plan du tableau. */
  frames: BoardFrame[];
  /** Objets du tableau, tracés compris. */
  count: number;
  /** En lecture seule (il attend son journal) : son fond ne se change pas. */
  locked: boolean;
  setBackground: (background: Background) => void;
  /** Amène la vue sur un cadre. */
  goToFrame: (id: string) => void;
}

const NONE = {
  pageId: null,
  background: 'none' as Background,
  frames: [] as BoardFrame[],
  count: 0,
  locked: true,
  setBackground: () => undefined,
  goToFrame: () => undefined,
};

export const useActiveBoard = create<ActiveBoard>(() => NONE);

export const clearActiveBoard = (pageId: string) => {
  if (useActiveBoard.getState().pageId === pageId) useActiveBoard.setState(NONE);
};
