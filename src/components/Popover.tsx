import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Placement = 'bottom-start' | 'bottom-end' | 'right-start' | 'top-start';

interface PopoverProps {
  /** Élément de référence ; `null` = fermé. */
  anchor: HTMLElement | null;
  onClose: () => void;
  placement?: Placement;
  className?: string;
  children: ReactNode;
}

const GAP = 6;
const MARGIN = 8;

/**
 * Fenêtre flottante ancrée à un élément, rendue dans `document.body` (portail)
 * pour échapper aux conteneurs qui rognent leur contenu. Se ferme au clic
 * extérieur et avec Échap, et reste dans l'écran.
 */
export function Popover({
  anchor,
  onClose,
  placement = 'bottom-start',
  className = '',
  children,
}: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const a = anchor.getBoundingClientRect();
    const p = ref.current.getBoundingClientRect();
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
    // Retourne au-dessus s'il n'y a pas la place en dessous.
    if (top + p.height > window.innerHeight - MARGIN && placement.startsWith('bottom'))
      top = a.top - p.height - GAP;
    left = Math.min(Math.max(MARGIN, left), window.innerWidth - p.width - MARGIN);
    top = Math.min(Math.max(MARGIN, top), window.innerHeight - p.height - MARGIN);
    setPosition({ left, top });
  }, [anchor, placement, children]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      // Une liste déroulante ouverte depuis le popover (portail dans <body>) en fait partie.
      if ((target as Element).closest?.('.select-popover')) return;
      if (!ref.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      // Échap ferme d'abord la liste déroulante ouverte (`Select`, `Combobox`).
      if (document.querySelector('.select-popover')) return;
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
  }, [anchor, onClose]);

  if (!anchor) return null;
  return createPortal(
    <div
      ref={ref}
      className={`popover ${className}`}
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
