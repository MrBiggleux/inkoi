import { create } from 'zustand';
import type { SearchHit } from '@/lib/searchText';
import { useUiStore } from './ui';
import { useWorkspace } from './workspace';

interface SearchTarget {
  /** Bloc d'un document à montrer dès que son éditeur est prêt (`bN`). */
  target: { pageId: string; index: number } | null;
  /** Cible de cette page, sans la retirer. */
  peek: (pageId: string) => number | null;
  /** La cible a été montrée : retirée. */
  done: () => void;
}

export const useSearchTarget = create<SearchTarget>((set, get) => ({
  target: null,
  // Astuce React : la cible n'est retirée qu'une fois montrée. En développement, StrictMode
  // monte chaque effet deux fois ; une cible retirée au premier passage serait perdue.
  peek(pageId) {
    const target = get().target;
    return target && target.pageId === pageId ? target.index : null;
  },
  done() {
    set({ target: null });
  },
}));

/**
 * Ouvre un résultat de recherche à l'endroit trouvé (#5) : le bloc d'un document (sélectionné et
 * mis en valeur par l'éditeur), la fiche d'une ligne de base, ou la page pour un titre.
 */
export function openSearchHit(hit: SearchHit) {
  const block = /^b(\d+)$/.exec(hit.block);
  useSearchTarget.setState({
    target: block ? { pageId: hit.pageId, index: Number(block[1]) } : null,
  });
  useWorkspace.getState().open(hit.pageId);
  if (hit.block.startsWith('r:'))
    useUiStore.getState().setOpenRow({ pageId: hit.pageId, rowId: hit.block.slice(2) });
}
