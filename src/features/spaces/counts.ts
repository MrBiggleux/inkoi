import { useMemo } from 'react';
import { useWorkspace } from '@/store/workspace';

/**
 * Pages de chaque espace (E1.4), recomptées depuis la liste de l'arbre : elles suivent les
 * créations et les déplacements sans relire le cœur. Un seul parcours, mémorisé.
 */
export function useSpacePageCounts(): ReadonlyMap<string, number> {
  const pages = useWorkspace((s) => s.pages);
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) counts.set(page.spaceId, (counts.get(page.spaceId) ?? 0) + 1);
    return counts;
  }, [pages]);
}
