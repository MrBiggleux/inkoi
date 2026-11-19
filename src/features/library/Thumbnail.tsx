import { useEffect, useState } from 'react';
import { strokePath } from '@/features/ink/drawingSvg';
import { paintOrder } from '@/features/ink/strokes';
import { readNotebook } from '@/lib/notebook';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { documentLines } from './model';

/**
 * Miniature du contenu d'une page récente (#84) : les premières lignes d'un document, les
 * premiers traits d'un carnet, un schéma pour les autres types. Les pages lues sont gardées
 * pour la séance : revenir à la bibliothèque ne les relit pas (seule une page modifiée depuis
 * l'est, par sa date).
 */
const cache = new Map<string, Page>();

function usePage(id: string, updatedAt: string): Page | null {
  const cached = cache.get(id);
  const [page, setPage] = useState<Page | null>(cached?.updatedAt === updatedAt ? cached : null);
  useEffect(() => {
    if (cache.get(id)?.updatedAt === updatedAt) return;
    let cancelled = false;
    backend
      .getPage(id)
      .then((loaded) => {
        cache.set(id, loaded);
        if (!cancelled) setPage(loaded);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id, updatedAt]);
  return page;
}

export function Thumbnail({
  id,
  kind,
  updatedAt,
}: {
  id: string;
  kind: Page['kind'];
  updatedAt: string;
}) {
  const page = usePage(id, updatedAt);
  if (kind === 'document') {
    const lines = page ? documentLines(page.content) : [];
    return (
      <span className="thumb thumb-document" aria-hidden>
        {lines.map((line, i) => (
          <span key={i} className={line.heading ? 'thumb-heading' : 'thumb-line'}>
            {line.text}
          </span>
        ))}
      </span>
    );
  }
  if (kind === 'notebook') {
    // Première page : la seule dont les tracés arrivent avec le carnet (#2).
    const strokes = page ? (readNotebook(page.content).pages[0]?.strokes ?? []).slice(0, 400) : [];
    return (
      <span className="thumb thumb-notebook" aria-hidden>
        <svg viewBox="0 0 1000 620" preserveAspectRatio="xMidYMin slice">
          {paintOrder(strokes).map((stroke) => (
            <path
              key={stroke.id}
              d={strokePath(stroke)}
              fill={stroke.color}
              opacity={stroke.tool === 'highlighter' ? 0.35 : 1}
            />
          ))}
        </svg>
      </span>
    );
  }
  // Bases, tableurs, diagrammes, portfolios : un schéma du type, comme sur la maquette.
  return <span className={`thumb thumb-${kind}`} aria-hidden />;
}
