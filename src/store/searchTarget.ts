import { create } from 'zustand';
import type { SearchHit } from '@/lib/searchText';
import { openRow } from './rowTarget';
import { useWorkspace } from './workspace';

/**
 * Bloc d'un document à montrer dès que son éditeur est prêt : par son rang au premier niveau
 * (`bN` de la recherche) ou par son identifiant (bloc cité, #21).
 */
export type BlockTarget = { index: number } | { blockId: string };

interface SearchTarget {
  target: ({ pageId: string } & BlockTarget) | null;
  /** Cible de cette page, sans la retirer. */
  peek: (pageId: string) => BlockTarget | null;
  /** La cible a été montrée : retirée. */
  done: () => void;
}

export const useSearchTarget = create<SearchTarget>((set, get) => ({
  target: null,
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
export function openSearchHit(hit: SearchHit) {
  const block = /^b(\d+)$/.exec(hit.block);
  useSearchTarget.setState({
    target: block ? { pageId: hit.pageId, index: Number(block[1]) } : null,
  });
  // Ligne d'une base : en volet sur sa base, ou dans son onglet si elle en a un (ADR 0021 §4).
  if (hit.block.startsWith('r:')) openRow(hit.pageId, hit.block.slice(2));
  else useWorkspace.getState().open(hit.pageId);
}

/** Ouvre une page sur un bloc cité (#21) : il est sélectionné, montré et mis en valeur. */
export function openBlock(pageId: string, blockId: string) {
  useSearchTarget.setState({ target: { pageId, blockId } });
  useWorkspace.getState().open(pageId);
}
