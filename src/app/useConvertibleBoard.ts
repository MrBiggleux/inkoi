import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';

/**
 * Mode des diagrammes déjà lus, par page et par date : le menu d'une page s'ouvre souvent
 * plusieurs fois, et le mode d'un diagramme ne change pas sans que sa date change.
 */
const known = new Map<string, { updatedAt: string; board: boolean }>();

/**
 * Vrai si la page est un diagramme en mode `board` qui se lit : seule page à qui le menu propose
 * « Convertir en tableau blanc » (ADR 0023 § 5). Le mode est dans le contenu, que le menu n'a
 * pas : la page est lue à l'ouverture du menu d'un diagramme, et de lui seul. Tant que la réponse
 * n'est pas là, ou si le diagramme ne se lit pas (version plus récente, contenu illisible), la
 * commande n'est pas proposée.
 *
 * Astuce React : la conversion (et la lecture d'un diagramme, qui tire sa bibliothèque de formes)
 * est chargée par `import()` dans l'effet, pas en tête du fichier : le menu fait partie de la
 * coque, elle ne doit pas grossir pour une commande rare.
 */
export function useConvertibleBoard(page: PageSummary): boolean {
  const cached = known.get(page.id);
  const fresh = cached?.updatedAt === page.updatedAt ? cached.board : null;
  const [read, setRead] = useState<{ key: string; board: boolean } | null>(null);
  const key = `${page.id}:${page.updatedAt}`;
  const wanted = page.kind === 'diagram' && fresh === null;
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    void Promise.all([import('@/features/whiteboard/convertBoard'), backend.getPage(page.id)])
      .then(([{ boardRefusal }, full]) => {
        const board = boardRefusal(full) === null;
        known.set(page.id, { updatedAt: page.updatedAt, board });
        if (alive) setRead({ key, board });
      })
      // Page disparue entre-temps, ou illisible : pas de commande.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [wanted, key, page.id, page.updatedAt]);
  if (page.kind !== 'diagram') return false;
  return fresh ?? (read?.key === key ? read.board : false);
}
