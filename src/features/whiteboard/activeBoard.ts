import { create } from 'zustand';
import type { Background } from './background';

/*
 * Le tableau blanc ouvert, vu des panneaux de la coque (ADR 0023 § 7) : son fond se règle dans
 * l'onglet Style, le plan de ses cadres et son nombre d'objets se lisent dans l'onglet Infos, et
 * l'onglet Insérer y pose post-its, formes, textes, cadres et images.
 * `WhiteboardView` le tient à jour et le vide en se démontant. Sans dépendance vers le moteur du
 * tableau : ce fichier est dans le morceau de la coque, le moteur dans le sien.
 */

/** Ce que l'onglet Insérer pose : un post-it, un texte, un cadre, ou une forme de base. */
export type BoardInsert = 'note' | 'text' | 'frame' | { shape: string };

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
  /** Pose un objet au milieu de ce que l'on voit ; le focus va dans son texte. */
  insert: (what: BoardInsert) => void;
  /** Ouvre le choix d'une image à poser (une pièce jointe, ADR 0020). */
  pickImage: () => void;
  /** Identifiants de ce qui est choisi (objets, tracés, connecteurs) : « La sélection » à l'export. */
  selection: string[];
  /** Attend la fin des écritures parties : un export ou une copie lit ensuite la page entière. */
  settle: () => Promise<void>;
}

const NONE = {
  pageId: null,
  background: 'none' as Background,
  frames: [] as BoardFrame[],
  count: 0,
  locked: true,
  setBackground: () => undefined,
  goToFrame: () => undefined,
  insert: () => undefined,
  pickImage: () => undefined,
  selection: [] as string[],
  settle: () => Promise.resolve(),
};

export const useActiveBoard = create<ActiveBoard>(() => NONE);

export const clearActiveBoard = (pageId: string) => {
  if (useActiveBoard.getState().pageId === pageId) useActiveBoard.setState(NONE);
};
