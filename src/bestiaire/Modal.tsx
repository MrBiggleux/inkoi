// Repris de Gitsune `src/components/ui.tsx` (`Modal`, 36e18ba) ; écarts : focus initial, piège
// du focus (Tab reste dans la fenêtre) et focus rendu à la fermeture ; classes de Notylus
// (`overlay`, `modal`, `modal-head`) ; pas de redimensionnement.
import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';
import './bestiaire.css';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  className?: string;
  /** Boutons du pied de la fenêtre. */
  footer?: ReactNode;
  /** Libellé du bouton de fermeture (texte de l'application, traduit). */
  closeLabel?: string;
  children: ReactNode;
}

/** Fenêtres ouvertes, la dernière au-dessus : seule elle réagit à Échap et garde le focus. */
const openModals: object[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

const focusables = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);

/**
 * Fenêtre modale centrée, fermée par Échap, le bouton ✕ ou un clic sur le fond.
 *
 * - **Focus initial** : l'élément marqué `data-autofocus` (ou `autoFocus`), sinon le premier
 *   élément atteignable, sinon la fenêtre elle-même.
 * - **Piège du focus** : Tab et Maj+Tab bouclent dans la fenêtre du dessus.
 * - **Échap** : ignoré tant qu'une liste ou un popover ouvert le gère lui-même (`Select`,
 *   `Popover`) ; une fenêtre empilée (confirmation) se ferme avant celle du dessous.
 * - À la fermeture, le focus revient à l'élément qui l'avait avant l'ouverture.
 *
 * Astuce React : la fenêtre reste montée pendant son animation de sortie (`AnimatePresence`) ;
 * les effets dépendent donc de `open`, pas du montage du composant.
 */
export function Modal({
  open,
  onClose,
  title,
  className = '',
  footer,
  closeLabel = 'Fermer',
  children,
}: ModalProps) {
  const box = useRef<HTMLDivElement>(null);
  // Astuce React : une ref garde la dernière valeur sans relancer l'effet (pas de fuite de
  // l'ancienne fonction `onClose` dans l'écouteur).
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const token = {};
    openModals.push(token);
    const before = document.activeElement as HTMLElement | null;
    const node = box.current;
    const isTop = () => openModals.at(-1) === token;

    // Focus initial, une fois la fenêtre dans le document.
    const frame = requestAnimationFrame(() => {
      const root = box.current;
      if (!root || root.contains(document.activeElement)) return;
      const wanted = root.querySelector<HTMLElement>('[data-autofocus], [autofocus]');
      (wanted ?? focusables(root)[0] ?? root).focus();
    });

    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      const root = box.current;
      if (e.key === 'Escape') {
        // Une liste ou un popover ouvert se ferme seul d'abord.
        if (document.querySelector('.select-popover, .popover')) return;
        if ((e.target as Element | null)?.closest?.('[data-own-escape]')) return;
        e.stopPropagation();
        close.current();
      } else if (e.key === 'Tab' && root) {
        const items = focusables(root);
        if (items.length === 0) {
          e.preventDefault();
          root.focus();
          return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const inside = root.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || !inside)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', onKey, true);
      openModals.splice(openModals.indexOf(token), 1);
      // Rend le focus, sauf s'il est déjà parti ailleurs (autre fenêtre ouverte entre-temps).
      const active = document.activeElement;
      const lost = !active || active === document.body || !!node?.contains(active);
      if (before?.isConnected && lost) before.focus();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
          <motion.div
            ref={box}
            className={`modal ${className}`}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
          >
            {title !== undefined && (
              <header className="modal-head">
                <h2>{title}</h2>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={onClose}
                  aria-label={closeLabel}
                >
                  <X size={16} />
                </button>
              </header>
            )}
            {children}
            {footer && <footer className="modal-footer">{footer}</footer>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
