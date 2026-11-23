import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import type { WritingStats } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';

/**
 * Mots écrits par jour (L1.8) d'un livre (`scopeId`) ou de tout l'espace (`null`), relus quand
 * une page change (un enregistrement de l'éditeur met à jour sa date), au plus toutes les
 * deux secondes.
 */
export function useWritingStats(scopeId: string | null, days: number): WritingStats | null {
  const pages = useWorkspace((s) => s.pages);
  const [state, setState] = useState<{ key: string; stats: WritingStats } | null>(null);
  const key = `${scopeId ?? ''}|${days}`;
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      backend
        .writingStats(scopeId, days)
        .then((stats) => live && setState({ key, stats }))
        .catch(() => undefined);
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [scopeId, days, key, pages]);
  // Astuce React : les chiffres d'un autre livre ne s'affichent pas en attendant les nouveaux.
  return state?.key === key ? state.stats : null;
}
