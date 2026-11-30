import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Barre de défilement horizontale toujours atteignable, pour un conteneur qui défile en largeur
 * dans une page qui défile en hauteur (vues Tableau et Kanban d'une base).
 *
 * La barre native d'un tel conteneur est à son bas : sous la dernière ligne d'une grande table,
 * hors de l'écran tant que l'on n'y est pas descendu. Une barre relais, posée juste après le
 * conteneur et collée au bas de la zone visible (`position: sticky` dans la feuille de style),
 * a la largeur de son contenu et suit son défilement dans les deux sens. Elle ne s'affiche que si
 * le contenu déborde ; la feuille de style la cache au doigt, où la vue défile seule.
 */
export function useStickyScrollbar<S extends HTMLElement, B extends HTMLElement>() {
  const scrollRef = useRef<S>(null);
  const barRef = useRef<B>(null);
  /** Largeur à faire défiler (`scrollWidth` du conteneur) ; 0 quand tout tient. */
  const [width, setWidth] = useState(0);

  // Astuce React : `useLayoutEffect` (comme `ngAfterViewInit` d'Angular, mais avant que le
  // navigateur ne peigne) mesure la table dès son montage : la barre est là dès la première image.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const bar = barRef.current;
    if (!scroller || !bar) return;
    const measure = () => {
      const full = scroller.scrollWidth;
      // Un pixel de marge : un arrondi de sous-pixel ne fait pas apparaître la barre.
      setWidth(full > scroller.clientWidth + 1 ? full : 0);
    };
    // Chacun suit l'autre. Recopier la même valeur n'émet pas d'évènement : pas de ping-pong.
    const follow = (source: HTMLElement, target: HTMLElement) => () => {
      if (Math.abs(target.scrollLeft - source.scrollLeft) >= 1)
        target.scrollLeft = source.scrollLeft;
    };
    const fromView = follow(scroller, bar);
    const fromBar = follow(bar, scroller);
    scroller.addEventListener('scroll', fromView, { passive: true });
    bar.addEventListener('scroll', fromBar, { passive: true });
    // La largeur du contenu change avec la fenêtre, les colonnes affichées, et les lignes montées
    // par la virtualisation (une colonne s'élargit pour une cellule plus longue) : le conteneur et
    // chacun de ses enfants (la table ; les colonnes ou les rangées du kanban) sont observés. Un
    // enfant ajouté ou retiré (colonne, « Nouvelle ligne ») relance l'observation. Sans
    // `ResizeObserver` (jsdom des tests), une mesure à chaque changement d'enfants.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const watch = () => {
      if (observer) {
        observer.disconnect();
        observer.observe(scroller);
        for (const child of scroller.children) observer.observe(child);
      }
      measure();
    };
    const children = new MutationObserver(watch);
    children.observe(scroller, { childList: true });
    watch();
    return () => {
      children.disconnect();
      observer?.disconnect();
      scroller.removeEventListener('scroll', fromView);
      bar.removeEventListener('scroll', fromBar);
    };
  }, []);

  // Barre tout juste affichée ou élargie : elle reprend la position de la vue.
  useEffect(() => {
    const scroller = scrollRef.current;
    const bar = barRef.current;
    if (width && scroller && bar) bar.scrollLeft = scroller.scrollLeft;
  }, [width]);

  return { scrollRef, barRef, width };
}
