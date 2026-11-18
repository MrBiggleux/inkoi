import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';

export { linkedPageIds } from '@/lib/pageLinks';

/**
 * Pages qui citent `pageId` (lien ou mention) : identifiants, `null` pendant la lecture.
 * Partagé par le bas de page et le panneau Rétroliens (#82). Lues dans l'index du cœur (#96) :
 * une seule requête, quel que soit le nombre de pages, relancée quand une page change.
 */
export function useBacklinkSources(pageId: string | null): string[] | null {
  // Empreinte des pages (ajout, suppression, modification) : un seul texte, sélecteur étroit.
  const stamp = useWorkspace((s) => s.pages.map((p) => p.updatedAt).join());
  const [result, setResult] = useState<{ pageId: string; sources: string[] } | null>(null);

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    backend.backlinks(pageId).then(
      (sources) => !cancelled && setResult({ pageId, sources }),
      () => !cancelled && setResult({ pageId, sources: [] }),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, stamp]);
  // Résultat d'une autre page (changement en cours) : « en cours de lecture ».
  return pageId && result?.pageId === pageId ? result.sources : null;
}
