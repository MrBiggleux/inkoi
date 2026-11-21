import { useVirtualizer } from '@tanstack/react-virtual';
import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Virtualisation dans le défilement de la page, commune aux vues d'une base (tableau, cartes) :
 * seules les lignes visibles sont dessinées, la vue garde la hauteur de toutes.
 */

/** Défilement de la page qui contient la vue (ou du document, à défaut). */
export function scrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
    node = node.parentElement;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/**
 * Liste virtualisée dans le défilement de la page : la position de la liste dans ce défilement
 * (`scrollMargin`) est mesurée à l'affichage et quand la page change de taille.
 */
export function useScrollVirtualizer<T extends HTMLElement = HTMLDivElement>(
  count: number,
  estimate: (index: number) => number,
  key: (index: number) => string,
) {
  const listRef = useRef<T>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [margin, setMargin] = useState(0);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    const parent = scrollParent(list);
    setScroller(parent);
    if (!list || !parent) return;
    const measure = () => {
      const top =
        list.getBoundingClientRect().top - parent.getBoundingClientRect().top + parent.scrollTop;
      setMargin(Math.round(top));
      setWidth(list.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  // Astuce React : `useVirtualizer` se recalcule à chaque rendu ; ses options sont lues à jour.
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scroller,
    estimateSize: estimate,
    // Mesures rangées par élément (et non par position) : replier un groupe ne les décale pas.
    getItemKey: key,
    overscan: 4,
    scrollMargin: margin,
  });
  return { listRef, virtualizer, width, margin };
}
