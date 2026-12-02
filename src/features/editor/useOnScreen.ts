import { useEffect, useState, type RefObject } from 'react';

/*
 * Un seul `IntersectionObserver` pour tous les blocs qui attendent d'être vus (aperçus de lien à
 * charger) : un document de 2 000 blocs n'en crée pas un par bloc.
 */
let observer: IntersectionObserver | null = null;
const waiting = new Map<Element, (visible: boolean) => void>();

function watch(element: Element, onChange: (visible: boolean) => void): () => void {
  // Recréé si le constructeur a changé (essais qui le remplacent).
  if (!(observer instanceof IntersectionObserver))
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) waiting.get(entry.target)?.(entry.isIntersecting);
      },
      // Un peu avant d'arriver à l'écran : l'aperçu est là quand on le voit.
      { rootMargin: '200px 0px' },
    );
  waiting.set(element, onChange);
  observer.observe(element);
  return () => {
    waiting.delete(element);
    observer?.unobserve(element);
  };
}

/**
 * Vrai tant que l'élément est (presque) à l'écran, suivi tant que `active` le demande : chaque
 * arrivée à l'écran est une occasion de charger, et rien ne se charge hors de l'écran. Sans
 * `IntersectionObserver` (vieux moteur, tests), tout élément est tenu pour visible.
 */
export function useOnScreen(ref: RefObject<Element | null>, active: boolean): boolean {
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (!active || !element || typeof IntersectionObserver === 'undefined') return;
    const unwatch = watch(element, setVisible);
    // Plus suivi : on ne sait plus s'il est à l'écran. Un nouveau suivi le redit (l'observateur
    // donne l'état courant dès qu'il observe).
    return () => {
      unwatch();
      setVisible(false);
    };
  }, [ref, active]);
  return visible;
}
