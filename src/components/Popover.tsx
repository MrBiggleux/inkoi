import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusReturn } from '@/bestiaire/useFocusReturn';

type Placement = 'bottom-start' | 'bottom-end' | 'right-start' | 'top-start';

interface PopoverProps {
  /** Élément de référence ; `null` = fermé. */
  anchor: HTMLElement | null;
  onClose: () => void;
  placement?: Placement;
  className?: string;
  /**
   * Sous-menu ouvert depuis un autre popover : un clic dedans ne ferme pas le parent, et Échap
   * ne ferme que lui.
   */
  child?: boolean;
  /** Survol du popover (sous-menu : il reste ouvert tant que le pointeur y est). */
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  children: ReactNode;
}

const GAP = 6;
const MARGIN = 8;

/**
 * Fenêtre flottante ancrée à un élément, rendue dans `document.body` (portail)
 * pour échapper aux conteneurs qui rognent leur contenu. Se ferme au clic
 * extérieur et avec Échap, et reste dans l'écran. Refermée avec le focus (entrée
 * choisie, Échap depuis une entrée), elle le rend à son ancre (`useFocusReturn`).
 */
export function Popover({
  anchor,
  onClose,
  placement = 'bottom-start',
  className = '',
  child = false,
  onMouseEnter,
  onMouseLeave,
  children,
}: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  useFocusReturn(ref, anchor);

  // Côté de l'ancre (dessous, ou dessus faute de place) : un popover passé au-dessus y reste tant
  // qu'il est ouvert, et ce choix s'oublie à sa fermeture. Il ne saute donc pas d'un côté à l'autre quand son contenu rapetisse puis
  // grandit (recherche) ; seul un contenu qui ne tient plus dessous le fait passer au-dessus, une
  // fois, plutôt que de recouvrir son ancre.
  const side = useRef<{ anchor: HTMLElement; above: boolean } | null>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    // Fermé : le côté est oublié. Rouvert sur le même bouton (menu resté monté), il se choisit de
    // nouveau d'après la place du moment, la page ayant pu défiler.
    if (!anchor) side.current = null;
    if (!anchor || !element) return;
    const place = () => {
      const a = anchor.getBoundingClientRect();
      // Mesuré à gauche de la fenêtre : un popover ajusté à son contenu, près du bord droit, y
      // serait rétréci, et sa largeur dépendrait de sa position (il glisserait vers la gauche).
      const shown = element.style.left;
      element.style.left = '0px';
      const p = element.getBoundingClientRect();
      element.style.left = shown;
      let left =
        placement === 'bottom-end'
          ? a.right - p.width
          : placement === 'right-start'
            ? a.right + GAP
            : a.left;
      let top =
        placement === 'right-start'
          ? a.top
          : placement === 'top-start'
            ? a.top - p.height - GAP
            : a.bottom + GAP;
      if (placement.startsWith('bottom')) {
        // Retourne au-dessus s'il n'y a pas la place en dessous ; jamais l'inverse.
        const room = top + p.height <= window.innerHeight - MARGIN;
        if (side.current?.anchor !== anchor) side.current = { anchor, above: !room };
        else if (!room) side.current.above = true;
        // Au-dessus, collé à son ancre par le bas.
        if (side.current.above) top = a.top - p.height - GAP;
      }
      left = Math.min(Math.max(MARGIN, left), window.innerWidth - p.width - MARGIN);
      top = Math.min(Math.max(MARGIN, top), window.innerHeight - p.height - MARGIN);
      setPosition((current) =>
        current?.left === left && current.top === top ? current : { left, top },
      );
    };
    place();
    // Un contenu qui change de taille après coup (vue changée, liste chargée ou filtrée) reborne
    // le popover dans la fenêtre, du côté choisi : sans cela, il sortait par le bas.
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor, placement, children]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // Une liste déroulante ouverte depuis le popover (portail dans <body>) en fait partie.
      if ((target as Element).closest?.('.select-popover')) return;
      // Un sous-menu (portail à part) fait partie de son menu parent.
      if (!child && (target as Element).closest?.('[data-popover-child]')) return;
      if (!ref.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // Échap ferme d'abord la liste déroulante ouverte (`Select`, `Combobox`).
      if (document.querySelector('.select-popover')) return;
      // Sous-menu ouvert : c'est lui qui se ferme d'abord.
      if (!child && document.querySelector('[data-popover-child]')) return;
      if ((event.target as Element | null)?.closest?.('[data-own-escape]')) return;
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchor, onClose, child]);

  if (!anchor) return null;
  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
      data-popover-child={child || undefined}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={position ? { left: position.left, top: position.top } : { left: -9999, top: -9999 }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** État d'ouverture d'un popover : l'ancre est l'élément cliqué. */
export function useAnchor() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return {
    anchor,
    open: (event: { currentTarget: EventTarget }) => setAnchor(event.currentTarget as HTMLElement),
    toggle: (event: { currentTarget: EventTarget }) => {
      // Lu tout de suite : React peut exécuter la fonction de mise à jour après l'événement,
      // quand `currentTarget` vaut déjà `null` (le menu ne s'ouvrait alors pas).
      const target = event.currentTarget as HTMLElement;
      setAnchor((current) => (current ? null : target));
    },
    close: () => setAnchor(null),
  };
}
