import { ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Popover } from './Popover';

/** Délai avant d'ouvrir ou de fermer au survol (le pointeur peut traverser l'élément). */
const HOVER_MS = 180;

/**
 * Élément de menu qui ouvre un sous-menu à droite : au survol, au clic, ou avec → / Entrée ;
 * ← ou Échap le referme et rend le focus à l'élément. Le sous-menu est un popover « enfant » :
 * un clic dedans ne ferme pas le menu parent (`Popover`, `child`).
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

  const open = (focusFirst = false) => {
    clearTimeout(timer.current);
    setAnchor(trigger.current);
    if (focusFirst)
      requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>('button')?.focus());
  };
  const close = (refocus = false) => {
    clearTimeout(timer.current);
    setAnchor(null);
    if (refocus) trigger.current?.focus();
  };
  const onPanelKey = (event: KeyboardEvent) => {
    const items = [
      ...(panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? []),
    ];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      close(true);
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
        onMouseEnter={() => later(() => open())}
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
        onClose={() => close(true)}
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
