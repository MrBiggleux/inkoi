import { create } from 'zustand';
import type { SearchHit } from '@/lib/searchText';
import { openRow } from './rowTarget';
import { useTabs } from './tabs';
import { useWorkspace } from './workspace';

/** Ouvre une page ici, ou dans un nouvel onglet (#518). */
function openHere(pageId: string, newTab: boolean) {
  if (newTab) useTabs.getState().openInNewTab(pageId);
  else useWorkspace.getState().open(pageId);
}

/**
 * Bloc d'un document à montrer dès que son éditeur est prêt : par son rang au premier niveau
 * (`bN` de la recherche) ou par son identifiant (bloc cité, #21).
 */
export type BlockTarget = { index: number } | { blockId: string } | BoardBlockTarget;

/**
 * Bloc « Tableau blanc » d'où l'on est parti ouvrir son tableau (ADR 0023, lot W1.7) : retrouvé
 * par ce qu'il cite, au plus près de `near` (sa position au départ ; le document a pu changer).
 */
export interface BoardBlockTarget {
  board: FrameTarget;
  near: number;
}

/** Cadre d'un tableau blanc à montrer dès que le tableau est ouvert ; `null` : le tableau entier. */
export interface FrameTarget {
  pageId: string;
  frameId: string | null;
}

/**
 * Endroit du contenu d'une ligne à montrer dès que sa fiche est prête (ADR 0021 §5) : le nœud
 * dont l'attribut `id` vaut `nodeId` (case à cocher, date écrite), dans la fiche de `rowId`.
 */
export interface RowNodeTarget {
  pageId: string;
  rowId: string;
  nodeId: string;
}

interface SearchTarget {
  target: ({ pageId: string } & BlockTarget) | null;
  /** Cible de cette page, sans la retirer. */
  peek: (pageId: string) => BlockTarget | null;
  /** La cible a été montrée : retirée. */
  done: () => void;
  rowTarget: RowNodeTarget | null;
  /** Nœud à montrer dans la fiche de cette ligne, sans le retirer. */
  peekRow: (pageId: string, rowId: string) => string | null;
  /** Le nœud a été montré : retiré. */
  doneRow: () => void;
  frameTarget: FrameTarget | null;
  /** Cadre à montrer à l'ouverture de ce tableau, sans le retirer ; `undefined` : aucun. */
  peekFrame: (pageId: string) => string | null | undefined;
  /** Le cadre a été montré : retiré. */
  doneFrame: () => void;
}

export const useSearchTarget = create<SearchTarget>((set, get) => ({
  target: null,
  rowTarget: null,
  peekRow(pageId, rowId) {
    const target = get().rowTarget;
    return target?.pageId === pageId && target.rowId === rowId ? target.nodeId : null;
  },
  doneRow() {
    set({ rowTarget: null });
  },
  frameTarget: null,
  peekFrame(pageId) {
    const target = get().frameTarget;
    return target?.pageId === pageId ? target.frameId : undefined;
  },
  doneFrame() {
    set({ frameTarget: null });
  },
  // Astuce React : la cible n'est retirée qu'une fois montrée. En développement, StrictMode
  // monte chaque effet deux fois ; une cible retirée au premier passage serait perdue.
  peek(pageId) {
    const target = get().target;
    if (!target || target.pageId !== pageId) return null;
    if ('board' in target) return { board: target.board, near: target.near };
    return 'blockId' in target ? { blockId: target.blockId } : { index: target.index };
  },
  done() {
    set({ target: null });
  },
}));

/**
 * Ouvre un résultat de recherche à l'endroit trouvé (#5) : le bloc d'un document (sélectionné et
 * mis en valeur par l'éditeur), la fiche d'une ligne de base (`openRow` : en volet, ou dans son
 * onglet si elle en a un), ou la page pour un titre.
 */
export function openSearchHit(hit: SearchHit, newTab = false) {
  const block = /^b(\d+)$/.exec(hit.block);
  useSearchTarget.setState({
    target: block ? { pageId: hit.pageId, index: Number(block[1]) } : null,
  });
  // Ligne d'une base : en volet sur sa base, ou dans son onglet si elle en a un (ADR 0021 §4).
  if (hit.block.startsWith('r:')) openRow(hit.pageId, hit.block.slice(2), newTab);
  else openHere(hit.pageId, newTab);
}

/** Ouvre une page sur un bloc cité (#21) : il est sélectionné, montré et mis en valeur. */
export function openBlock(pageId: string, blockId: string, newTab = false) {
  useSearchTarget.setState({ target: { pageId, blockId } });
  openHere(pageId, newTab);
}

/**
 * Ouvre la fiche d'une ligne sur un nœud de son contenu (une tâche de la vue Tâches, ADR 0021
 * §5) : en volet sur sa base, ou dans son onglet si elle en a un ; le nœud y est sélectionné,
 * montré et mis en valeur.
 */
export function openRowAt(pageId: string, rowId: string, nodeId: string, newTab = false) {
  useSearchTarget.setState({ rowTarget: { pageId, rowId, nodeId } });
  openRow(pageId, rowId, newTab);
}

/**
 * Ouvre un tableau blanc sur l'un de ses cadres (`frameId` nul : tout le tableau), depuis le bloc
 * d'un document (ADR 0023, lot W1.7). Ouvert ici, à la place du document (`from`) : le bloc de
 * départ est noté, et le document, rouvert juste après le tableau, revient sur lui. Dans un
 * nouvel onglet, le document garde le sien, donc sa place (`usePageViewMemory`).
 */
export function openFrame(
  target: FrameTarget,
  newTab = false,
  from?: { pageId: string; near: number },
) {
  useSearchTarget.setState({
    frameTarget: target,
    ...(from && !newTab && { target: { pageId: from.pageId, board: target, near: from.near } }),
  });
  openHere(target.pageId, newTab);
}

// Le retour au bloc ne vaut que du tableau au document : une autre page ouverte entre-temps
// l'oublie (le document rouvert plus tard, par un autre chemin, commence en haut).
useWorkspace.subscribe((state, previous) => {
  if (state.currentId === previous.currentId) return;
  const { target } = useSearchTarget.getState();
  if (!target || !('board' in target)) return;
  if (state.currentId !== target.pageId && state.currentId !== target.board.pageId)
    useSearchTarget.setState({ target: null });
});
