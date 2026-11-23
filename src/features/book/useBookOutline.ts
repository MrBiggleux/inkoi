import { useEffect, useState } from 'react';
import { backend } from '@/lib/backend';
import type { BookOutline } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';

/**
 * Plan d'un livre lu par le cœur (`book_outline`), relu quand une page ou un rôle change
 * (création, déplacement, renommage, apparence). `null` : pas de livre, ou plan pas encore lu.
 */
export function useBookOutline(bookId: string | null | undefined): BookOutline | null {
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const [state, setState] = useState<{ id: string; outline: BookOutline } | null>(null);
  useEffect(() => {
    if (!bookId) return;
    let live = true;
    backend
      .bookOutline(bookId)
      .then((outline) => live && setState({ id: bookId, outline }))
      .catch(() => live && setState(null));
    return () => {
      live = false;
    };
  }, [bookId, pages, metas]);
  // Astuce React : l'état d'un autre livre n'est pas montré pendant la lecture du nouveau
  // (valeur dérivée au rendu plutôt qu'un `setState(null)` dans l'effet).
  return bookId && state?.id === bookId ? state.outline : null;
}
