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
export type BlockTarget = { index: number } | { blockId: string };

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
  // Astuce React : la cible n'est retirée qu'une fois montrée. En développement, StrictMode
  // monte chaque effet deux fois ; une cible retirée au premier passage serait perdue.
  peek(pageId) {
    const target = get().target;
    if (!target || target.pageId !== pageId) return null;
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
