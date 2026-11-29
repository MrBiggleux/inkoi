// Repris de Gitsune `src/components/ui.tsx` (`Modal`, 36e18ba) ; écarts : focus initial, piège
// du focus (Tab reste dans la fenêtre) et focus rendu à la fermeture, y compris par un clic sur
// le fond et quand le contenu a un champ `autoFocus` ; classes d’Inkoi (`overlay`, `modal`,
// `modal-head`) ; textes passés en props (pas d'i18n dans la suite).
import { Maximize2, Minimize2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { focusOrigin } from './focus';
import { useKitLabels } from './kitLabels';
import { useModalSize } from './useModalSize';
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
  /** Largeur initiale en pixels (sinon celle de `.modal`). */
  width?: number;
  /**
   * Fenêtre redimensionnable (poignée en bas à droite) et agrandissable (bouton, ou
   * double-clic sur le titre) ; la taille est mémorisée sous cette clé.
   */
  resizable?: string;
  /** Libellés des boutons Agrandir / Rétablir et de la poignée (traduits par l'application). */
  maximizeLabel?: string;
  restoreLabel?: string;
  resizeLabel?: string;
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
 * - **Échap** : ignoré tant qu'une liste, un popover ou un menu ouvert le gère lui-même (`Select`,
 *   `Popover`) ; une fenêtre empilée (confirmation) se ferme avant celle du dessous.
 * - À la fermeture (Échap, bouton, clic sur le fond), le focus revient à l'élément qui l'avait
 *   avant l'ouverture.
 * - **`resizable`** : poignée en bas à droite (double-clic : taille par défaut), bouton et
 *   double-clic sur le titre pour agrandir ; taille gardée par `useModalSize`. La hauteur
 *   effective est publiée dans `--modal-h` pour les contenus qui remplissent la fenêtre.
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
  closeLabel: closeText,
  width,
  resizable,
  maximizeLabel: maximizeText,
  restoreLabel: restoreText,
  resizeLabel: resizeText,
  children,
}: ModalProps) {
  // Textes absents : ceux que l'application fournit au kit (`KitLabelsProvider`).
  const labels = useKitLabels();
  const closeLabel = closeText ?? labels.close;
  const maximizeLabel = maximizeText ?? labels.maximize;
  const restoreLabel = restoreText ?? labels.restore;
  const resizeLabel = resizeText ?? labels.resize;
  const box = useRef<HTMLDivElement>(null);
  const sizing = useModalSize(resizable, box, open);
  // Astuce React : une ref garde la dernière valeur sans relancer l'effet (pas de fuite de
  // l'ancienne fonction `onClose` dans l'écouteur).
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  // Élément qui avait le focus avant l'ouverture, à qui le rendre à la fermeture. Lu pendant le
  // rendu où la fenêtre s'ouvre, pas dans un effet : React pose le focus d'un champ `autoFocus`
  // du contenu dès son insertion dans la page, avant les effets, et la fenêtre retenait alors
  // l'un de ses propres champs, disparu à la fermeture.
  // Astuce React : ajuster un état pendant le rendu (`if (open !== wasOpen) set…`) relance
  // aussitôt ce rendu avec la nouvelle valeur, avant tout affichage.
  const [origin, setOrigin] = useState(() => (open ? focusOrigin() : null));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setOrigin(focusOrigin());
  }

  // Ouverture en cours (voir le nettoyage de l'effet).
  const opening = useRef<object | null>(null);

  useEffect(() => {
    if (!open) return;
    const token = {};
    openModals.push(token);
    opening.current = token;
    const before = origin instanceof HTMLElement ? origin : null;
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
        // Une liste, un popover ou un menu contextuel ouvert se ferme seul d'abord.
        if (document.querySelector('.select-popover, .popover, .context-menu')) return;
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
      // Un instant plus tard : en développement, React rejoue une fois chaque effet (mode
      // strict), et ce nettoyage-là n'est pas une fermeture. L'effet rejoué a alors déjà posé
      // son propre jeton ; sans cette garde, le focus quittait le champ `autoFocus` du contenu
      // dès l'ouverture.
      queueMicrotask(() => {
        if (opening.current !== token) return;
        opening.current = null;
        const active = document.activeElement;
        const lost = !active || active === document.body || !!node?.contains(active);
        if (before?.isConnected && lost) before.focus();
      });
    };
  }, [open, origin]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target !== e.currentTarget) return;
            // Sans cela, le navigateur retire le focus après le clic sur le fond (rien à y
            // cibler), une fois qu'il a été rendu : il finissait sur `<body>`.
            e.preventDefault();
            onClose();
          }}
        >
          <motion.div
            ref={box}
            className={`modal ${className}${sizing.maximized ? ' maximized' : ''}${sizing.size ? ' sized' : ''}`}
            role="dialog"
            aria-modal="true"
            tabIndex={-1}
            style={
              {
                width: sizing.maximized ? undefined : (sizing.size?.width ?? width),
                height: sizing.maximized ? undefined : sizing.size?.height,
                '--modal-h': sizing.height ? `${sizing.height}px` : undefined,
              } as CSSProperties
            }
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.98 }}
          >
            {title !== undefined && (
              <header
                className="modal-head"
                onDoubleClick={(e) =>
                  resizable && !(e.target as Element).closest('button') && sizing.toggle()
                }
              >
                <h2>{title}</h2>
                {resizable && (
                  <button
                    type="button"
                    className="icon-btn modal-maximize"
                    onClick={sizing.toggle}
                    aria-label={sizing.maximized ? restoreLabel : maximizeLabel}
                    title={sizing.maximized ? restoreLabel : maximizeLabel}
                  >
                    {sizing.maximized ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                  </button>
                )}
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
            {resizable && !sizing.maximized && (
              <span
                className="modal-resize"
                aria-hidden
                onPointerDown={sizing.startResize}
                onDoubleClick={sizing.reset}
                title={resizeLabel}
              />
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
