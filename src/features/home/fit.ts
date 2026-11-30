import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Combien d'éléments de `item` pixels, séparés de `gap`, tiennent entiers dans `space` pixels.
 * `0` sans mesure (rien de rendu, tests sans mise en page).
 */
export function fitCount(space: number, item: number, gap = 0): number {
  if (space <= 0 || item <= 0) return 0;
  return Math.max(0, Math.floor((space + gap) / (item + gap)));
}

/**
 * Nombre d'éléments d'une liste qui tiennent entiers dans sa hauteur (`y`) ou sa largeur (`x`),
 * d'après la taille de son premier élément **rendu** : il suit la taille du texte
 * (`--ui-scale`, 90 à 150 %) et tout ce qui partage la place (pied, message d'erreur), au lieu
 * d'une hauteur de ligne écrite en dur. La liste doit avoir une taille qui ne dépend pas de son
 * contenu (`flex: 1` et `overflow` autre que `visible`, par exemple).
 *
 * Mesuré par un `ResizeObserver` sur la liste et sur son premier élément : un relevé à chaque
 * changement de taille, pas à chaque pixel d'un geste. L'observation est reprise à chaque rendu
 * du widget (rare : ses données ou sa taille changent), car le premier élément peut avoir été
 * remplacé (un ticket de plus en tête de liste) ; un relevé identique ne relance pas de rendu.
 */
export function useFit<T extends HTMLElement>(axis: 'x' | 'y') {
  const ref = useRef<T>(null);
  const [fit, setFit] = useState(0);
  useLayoutEffect(() => {
    const list = ref.current;
    const item = list?.firstElementChild as HTMLElement | null | undefined;
    if (!list || !item || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const style = getComputedStyle(list);
      const pad = (a: string, b: string) => (parseFloat(a) || 0) + (parseFloat(b) || 0);
      const box = item.getBoundingClientRect();
      setFit(
        axis === 'y'
          ? fitCount(
              list.clientHeight - pad(style.paddingTop, style.paddingBottom),
              box.height,
              parseFloat(style.rowGap) || 0,
            )
          : fitCount(
              list.clientWidth - pad(style.paddingLeft, style.paddingRight),
              box.width,
              parseFloat(style.columnGap) || 0,
            ),
      );
    };
    // Premier relevé à l'observation même, avant la peinture (étape de rendu du navigateur).
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(item);
    return () => observer.disconnect();
  });
  return [ref, fit] as const;
}
