import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import type { LinkSource } from '@/lib/pageLinks';
import { useLinkIndex } from '@/store/linkIndex';
import { useWorkspace } from '@/store/workspace';

export { linkedPageIds } from '@/lib/pageLinks';

/**
 * Ce qui cite `pageId` (lien ou mention), ou l'une de ses lignes (`rowId`, ADR 0021 §5) : des
 * pages, et les lignes de base dont le contenu porte le lien. `null` pendant la lecture.
 * Partagé par le bas de page et le panneau Rétroliens (#82). Lu dans les index du cœur (#96) :
 * une seule requête, quel que soit le nombre de pages, relancée quand une page change.
 */
export function useBacklinkSources(
  pageId: string | null,
  rowId: string | null = null,
): LinkSource[] | null {
  // Empreinte des pages (ajout, suppression, modification) : un seul texte, sélecteur étroit ;
  // et la révision de l'index des liens, que l'écriture d'une fiche augmente sans toucher aux
  // pages (`store/linkIndex.ts`).
  const stamp = useWorkspace((s) => s.pages.map((p) => p.updatedAt).join());
  const revision = useLinkIndex((s) => s.revision);
  const [result, setResult] = useState<{ key: string; sources: LinkSource[] } | null>(null);
  const key = pageId ? `${pageId}/${rowId ?? ''}` : null;

  useEffect(() => {
    if (!pageId || !key) return;
    let cancelled = false;
    backend.linkSources(pageId, rowId).then(
      (sources) => !cancelled && setResult({ key, sources }),
      () => !cancelled && setResult({ key, sources: [] }),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, rowId, key, stamp, revision]);
  // Résultat d'une autre page ou d'une autre ligne (changement en cours) : « en cours de lecture ».
  return key && result?.key === key ? result.sources : null;
}
