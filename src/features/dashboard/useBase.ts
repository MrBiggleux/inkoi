import { useEffect, useState } from 'react';
import type { Property } from '@/features/database/model';
import { backend } from '@/lib/backend';

interface BaseInfo {
  views: { id: string; name: string }[];
  properties: Property[];
}

/** Vues et propriétés d'une base, pour les choix de la fenêtre. */
export function useBase(pageId: string): BaseInfo {
  const [info, setInfo] = useState<BaseInfo>({ views: [], properties: [] });
  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    void backend
      .getPage(pageId)
      .then((page) => {
        const content = (page.content ?? {}) as {
          views?: { id?: unknown; name?: unknown }[];
          properties?: Property[];
        };
        if (!alive) return;
        setInfo({
          views: (Array.isArray(content.views) ? content.views : [])
            .filter((v) => typeof v.id === 'string')
            .map((v) => ({ id: v.id as string, name: String(v.name ?? '') })),
          properties: Array.isArray(content.properties) ? content.properties : [],
        });
      })
      .catch(() => alive && setInfo({ views: [], properties: [] }));
    return () => {
      alive = false;
    };
  }, [pageId]);
  return pageId ? info : { views: [], properties: [] };
}
