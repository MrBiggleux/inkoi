import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePendingEdit } from '@/lib/hooks';

/** Attente après la dernière frappe avant de l'écrire : une rafale fait une seule écriture. */
export const TEXT_DELAY = 400;

interface Options<T> {
  /** Ce que le tableau a : il change quand un autre appareil l'écrit. */
  value: T;
  same: (a: T, b: T) => boolean;
  /** Fusionne ce qui vient d'ailleurs avec ce qui est tapé, et le montre dans le champ. */
  merge: (known: T, draft: T, remote: T) => T;
  /** Écrit ce qui est tapé (une écriture du tableau, hors du geste). */
  onWrite: (value: T) => unknown;
  /**
   * Fin de l'écriture. `byKey` : par Échap ou ⌘/Ctrl + Entrée (le focus revient à l'objet) ;
   * sinon le champ a été quitté, et le focus est déjà ailleurs.
   */
  onDone: (value: T, byKey: boolean) => void;
}

/**
 * Ce qui est tapé dans un objet du tableau, commun au champ d'une ligne (`ObjectEditor`) et au
 * texte riche (`RichEditor`) :
 *
 * - **Écrit en différé** : `TEXT_DELAY` ms après la dernière frappe, comme dans les documents.
 *   Rien ne se perd pendant l'attente : ce qui est tapé part en quittant le champ, en quittant la
 *   page ou l'onglet et avant de fermer l'application (`usePendingEdit`), et au démontage.
 * - **Texte reçu pendant la frappe** : il est fusionné avec ce qui est tapé (`merge`), sans
 *   l'écraser.
 */
export function useObjectDraft<T>({ value, same, merge, onWrite, onDone }: Options<T>) {
  /** Ce qui est tapé, gardé hors du DOM : lu encore quand le champ disparaît. */
  const draft = useRef(value);
  /** Ce que le tableau a : ce qui a été écrit d'ici, ou d'un autre appareil. */
  const known = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const done = useRef(false);

  const latest = useRef({ same, onWrite, onDone });
  useEffect(() => {
    latest.current = { same, onWrite, onDone };
  });

  /** Écrit ce qui est tapé, s'il diffère de ce que le tableau a. Rend l'écriture, pour l'attendre. */
  const flush = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (latest.current.same(draft.current, known.current)) return undefined;
    known.current = draft.current;
    return latest.current.onWrite(draft.current);
  };
  // Page ou onglet quittés, application fermée pendant l'attente : la frappe part d'abord.
  usePendingEdit(flush);

  const later = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, TEXT_DELAY);
  };

  const finish = (byKey = false) => {
    if (done.current) return;
    done.current = true;
    void flush();
    latest.current.onDone(draft.current, byKey);
  };

  // Texte changé hors d'ici (journal d'un autre appareil, écriture refusée) : fusionné avec ce
  // qui est tapé. Le texte écrit d'ici revient à l'identique : rien à faire.
  useLayoutEffect(() => {
    if (value === known.current || same(value, known.current)) return;
    const merged = merge(known.current, draft.current, value);
    known.current = value;
    draft.current = merged;
    // Ce qui est tapé et pas encore écrit repart, fusionné.
    if (!same(merged, value)) later();
  });

  // Astuce React : en développement, StrictMode démonte et remonte chaque effet une fois. La fin
  // est donc différée ; un remontage immédiat l'annule, un vrai départ l'exécute (comme le champ
  // de texte des carnets).
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });
  const leaving = useRef<number | undefined>(undefined);
  useEffect(() => {
    window.clearTimeout(leaving.current);
    const last = finishRef;
    const pending = leaving;
    return () => {
      pending.current = window.setTimeout(() => last.current(), 0);
    };
  }, []);

  return {
    draft,
    /** La frappe a changé le texte : il s'écrira après l'attente. */
    type: (next: T) => {
      draft.current = next;
      later();
    },
    finish,
  };
}
