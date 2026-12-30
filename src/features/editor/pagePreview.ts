import { useEffect, useState } from 'react';
import { docBlocks, plainText } from '@/features/export/prosemirror';
import { backend } from '@/lib/backend';
import type { PageCover } from '@/lib/types';

/** Aperçu d'une page pour une carte (#317) : couverture et début du texte. */
export interface PagePreview {
  cover: PageCover | null;
  excerpt: string;
}

const EXCERPT = 180;
/** Aperçus déjà lus, par page et date de modification : relus seulement si la page a changé. */
const cache = new Map<string, Promise<PagePreview>>();

/** Début du texte d'un document : les premiers blocs, jusqu'à ~180 caractères. */
export function excerptOf(content: unknown): string {
  let text = '';
  for (const block of docBlocks(content)) {
    const line = plainText(block).trim();
    if (line) text += (text ? ' · ' : '') + line;
    if (text.length >= EXCERPT) break;
  }
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT - 1).trimEnd()}…` : text;
}

function load(pageId: string, version: string): Promise<PagePreview> {
  const key = `${pageId}@${version}`;
  let found = cache.get(key);
  if (!found) {
    found = backend.getPage(pageId).then(
      (page) => ({
        // Un tableau blanc n'a pas de couverture (ADR 0023 § 7) : la sienne ne se montre pas.
        cover: page.kind === 'whiteboard' ? null : (page.cover ?? null),
        excerpt: page.kind === 'document' ? excerptOf(page.content) : '',
      }),
      () => ({ cover: null, excerpt: '' }),
    );
    cache.set(key, found);
  }
  return found;
}

/**
 * Aperçu d'une page, lu à l'affichage de la carte.
 * Astuce React : l'effet ignore une réponse arrivée après un changement de page (`live`), comme un
 * `takeUntil` RxJS dans un composant Angular.
 */
export function usePagePreview(
  pageId: string | null,
  version: string | undefined,
  enabled: boolean,
) {
  const [preview, setPreview] = useState<PagePreview | null>(null);
  useEffect(() => {
    if (!enabled || !pageId || version === undefined) return;
    let live = true;
    void load(pageId, version).then((p) => live && setPreview(p));
    return () => {
      live = false;
    };
  }, [pageId, version, enabled]);
  return enabled ? preview : null;
}
