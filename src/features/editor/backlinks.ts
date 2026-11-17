import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';

/** Identifiants des pages citées par un document (mentions et blocs « page »). */
export function linkedPageIds(content: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: { pageId?: unknown }; content?: unknown[] };
    if ((n.type === 'pageMention' || n.type === 'pageLink') && typeof n.attrs?.pageId === 'string')
      ids.add(n.attrs.pageId);
    n.content?.forEach(visit);
  };
  visit(content);
  return ids;
}

/**
 * Pages qui citent `pageId` (lien ou mention) : identifiants, `null` pendant la lecture.
 * Partagé par le bas de page et le panneau Rétroliens (#82).
 */
export function useBacklinkSources(pageId: string | null): string[] | null {
  const pages = useWorkspace((s) => s.pages);
  const [sources, setSources] = useState<string[] | null>(null);
  const documents = pages.filter((p) => p.kind === 'document' && p.id !== pageId);
  // Recalculé quand une page change (ajout, renommage, modification).
  const stamp = documents.map((p) => p.updatedAt).join();

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    void Promise.all(documents.map((p) => backend.getPage(p.id).catch(() => null))).then(
      (loaded) => {
        if (cancelled) return;
        setSources(
          loaded.filter((p) => p && linkedPageIds(p.content).has(pageId)).map((p) => p!.id),
        );
      },
    );
    return () => {
      cancelled = true;
    };
    // `documents` est dérivé de `pages` : `stamp` suffit à détecter un changement.
  }, [pageId, stamp]);
  return pageId ? sources : null;
}
