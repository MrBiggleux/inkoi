import { useCallback, useEffect, useRef, useState } from 'react';
import { backend, BackendError, isEngineError, type RenderedFigure } from '@/lib/backend';
import type { BookFigures } from './figures';

/** Attend `promise`, sauf si `signal` l'interrompt : l'attente cesse, le travail partagé continue. */
function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new BackendError('cancelled'));
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * Tableaux blancs et diagrammes du livre, rendus une fois pour l'aperçu et les exports (#700).
 *
 * Astuce React : le rendu est gardé dans une référence, sous forme de **promesse**. L'aperçu et
 * un export lancés en même temps attendent la même ; changer un réglage du livre recompose sans
 * rien redessiner. Un état ne conviendrait pas : il n'est à jour qu'au rendu suivant, et deux
 * demandes parties entre-temps rendraient tout deux fois.
 */
export function useBookFigures(bookId: string) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<BookFigures | null>(null);
  const held = useRef<Promise<BookFigures> | null>(null);
  const life = useRef<AbortController | null>(null);

  // Fenêtre fermée (ou autre livre) : le rendu en cours s'arrête.
  useEffect(() => {
    const stop = new AbortController();
    life.current = stop;
    return () => {
      stop.abort();
      held.current = null;
    };
  }, [bookId]);

  const load = useCallback(() => {
    if (held.current) return held.current;
    const { signal } = life.current ?? new AbortController();
    const mine: Promise<BookFigures> = (async () => {
      const figures = await backend.bookFigures(bookId);
      if (!figures.length) return { rendered: {}, missing: 0, missingParts: [], missingImages: 0 };
      const { renderBookFigures } = await import('./figures');
      return renderBookFigures(figures, signal, (done, total) => {
        if (!signal.aborted) setProgress({ done, total });
      });
    })();
    held.current = mine;
    mine
      .then(
        (figures) => !signal.aborted && held.current === mine && setResult(figures),
        // Un échec n'est pas gardé : la demande suivante réessaie.
        () => {
          if (held.current === mine) held.current = null;
        },
      )
      .finally(() => !signal.aborted && setProgress(null));
    return mine;
  }, [bookId]);

  /** Les figures seront rendues de nouveau à la prochaine demande. */
  const forget = useCallback(() => {
    held.current = null;
  }, []);

  /**
   * Lance `call` avec les figures rendues. Le livre a changé depuis leur rendu : elles sont
   * rendues de nouveau, une fois.
   */
  const withFigures = useCallback(
    async <T>(
      signal: AbortSignal,
      call: (figures: Record<string, RenderedFigure>) => Promise<T>,
    ): Promise<{ value: T; figures: BookFigures }> => {
      for (let retry = true; ; retry = false) {
        // Annulé pendant l'appel d'avant : on ne rend pas tout de nouveau pour rien.
        if (signal.aborted) throw new BackendError('cancelled');
        const figures = await unlessAborted(load(), signal);
        try {
          return { value: await call(figures.rendered), figures };
        } catch (e) {
          const changed = isEngineError(e) && e.code === 'bookFiguresChanged';
          if (!changed || !retry) throw e;
          forget();
        }
      }
    },
    [load, forget],
  );

  return { progress, result, withFigures, forget };
}
