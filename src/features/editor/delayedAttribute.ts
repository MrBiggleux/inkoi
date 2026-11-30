import { useLayoutEffect, useRef } from 'react';
import { usePendingEdit } from '@/lib/hooks';

/** Délai entre le dernier trait d'un diagramme et sa pose dans le document. */
const SAVE_DELAY = 400;

/**
 * Dessin en cours, posé dans le document `SAVE_DELAY` ms après le dernier trait (le document
 * l'enregistre ensuite). Il est posé sans attendre :
 * - avant un changement de page, une synchronisation ou de quitter : déclaré comme une saisie en
 *   cours (`usePendingEdit`), vidée avant l'enregistrement retardé du document ;
 * - quand le bloc disparaît (page quittée vers l'accueil, onglet fermé), tant que l'éditeur vit
 *   (`alive`). Astuce React : le nettoyage d'un `useLayoutEffect` passe avant ceux des `useEffect`,
 *   donc avant la destruction de l'éditeur et le dernier enregistrement du document.
 */
export function useDelayedAttribute<T>(
  apply: (value: T) => void,
  alive: () => boolean,
  delay = SAVE_DELAY,
) {
  const pending = useRef<{ value: T } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const flush = () => {
    window.clearTimeout(timer.current);
    const draft = pending.current;
    pending.current = null;
    if (draft && alive()) apply(draft.value);
  };
  usePendingEdit(flush);
  const flushRef = useRef(flush);
  useLayoutEffect(() => {
    flushRef.current = flush;
  });
  useLayoutEffect(() => {
    return () => flushRef.current();
  }, []);
  const save = (value: T) => {
    pending.current = { value };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, delay);
  };
  return { save, flush };
}
