import { ChevronRight } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Popover } from './Popover';

/** Délai avant d'ouvrir ou de fermer au survol (le pointeur peut traverser l'élément). */
const HOVER_MS = 180;

/**
 * Élément de menu qui ouvre un sous-menu à droite : au survol, au clic, ou avec → / Entrée ;
 * ← ou Échap le referme et rend le focus à l'élément. Le sous-menu est un popover « enfant » :
 * un clic dedans ne ferme pas le menu parent (`Popover`, `child`).
 *
 * Refermé au clavier, il ne se rouvre pas sous un pointeur resté immobile : dans une fenêtre
 * étroite, il recouvre son élément faute de place à droite, et sa fermeture « rend » l'élément au
 * pointeur. Le navigateur annonce alors un survol que personne n'a fait ; le prendre pour un
 * vrai rouvrait le sous-menu à chaque Échap, et le menu ne se fermait plus (docs/UI.md § 4).
 *
 * Astuce React : les minuteurs vivent dans un `useRef`, pas dans l'état : les changer ne doit
 * pas redessiner le composant.
 */
export function SubMenu({
  icon,
  label,
  children,
}: {
  icon?: ReactNode;
  label: string;
  children: ReactNode;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const later = (action: () => void) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(action, HOVER_MS);
  };
  useEffect(() => {
    return () => clearTimeout(timer.current);
  }, []);

  // Après `dismiss` : `true`, puis la position où le survol retrouve le pointeur. Tant qu'il n'en
  // bouge pas, ce survol ne compte pas.
  const parked = useRef<{ x: number; y: number } | boolean>(false);

  const open = (focusFirst = false) => {
    clearTimeout(timer.current);
    parked.current = false;
    setAnchor(trigger.current);
    if (focusFirst)
      requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('button')?.focus());
  };
  const close = (refocus = false) => {
    clearTimeout(timer.current);
    setAnchor(null);
    if (refocus) trigger.current?.focus();
  };
  /**
   * Fermeture sans passer par l'élément (Échap, ←, clic ailleurs) : le focus lui revient, et le
   * survol attend un vrai mouvement du pointeur.
   */
  const dismiss = () => {
    close(true);
    parked.current = true;
  };
  /** Pointeur sur l'élément : il ouvre après un délai, sauf s'il n'a pas bougé depuis `dismiss`. */
  const onHover = (event: MouseEvent) => {
    const entering = event.type === 'mouseenter';
    if (parked.current) {
      const at = { x: event.clientX, y: event.clientY };
      if (parked.current === true) {
        // Un pointeur qui arrive en bougeant enverra d'autres mouvements, ailleurs.
        parked.current = at;
        return;
      }
      if (parked.current.x === at.x && parked.current.y === at.y) return;
      parked.current = false;
    } else if (!entering) return;
    later(() => open());
  };
  const onPanelKey = (event: KeyboardEvent) => {
    const items = [
      ...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      dismiss();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      items[(at + step + items.length) % items.length]?.focus();
    }
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`menu-item has-submenu${anchor ? ' active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={() => (anchor ? close() : open(true))}
        onMouseEnter={onHover}
        onMouseMove={onHover}
        onMouseLeave={() => later(() => close())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            open(true);
          }
        }}
      >
        <span className="menu-icon">{icon}</span>
        <span className="label" title={label}>
          {label}
        </span>
        <ChevronRight size={14} className="menu-chevron" aria-hidden />
      </button>
      <Popover
        anchor={anchor}
        onClose={dismiss}
        placement="right-start"
        className="submenu"
        child
        onMouseEnter={() => clearTimeout(timer.current)}
        onMouseLeave={() => later(() => close())}
      >
        <div ref={panel} role="menu" aria-label={label} onKeyDown={onPanelKey}>
          {children}
        </div>
      </Popover>
    </>
  );
}
