import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';

export function Switch({
  on,
  onChange,
  label,
  disabled,
  busy,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label?: string;
  /** Réglage indisponible (démonstration…) : visible, mais sans effet. */
  disabled?: boolean;
  /** Changement en cours : sans effet lui aussi, mais il garde le focus. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      aria-disabled={busy || undefined}
      className={`switch${on ? ' on' : ''}`}
      onClick={() => !busy && onChange(!on)}
    />
  );
}

interface SegmentedProps<T extends string> {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({ value, options, onChange }: SegmentedProps<T>) {
  return (
    <div className="segmented">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          className={o.value === value ? 'active' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Ligne de réglage : intitulé + description à gauche, contrôle à droite. */
export function Setting({
  title,
  desc,
  children,
}: {
  title: string;
  desc?: string;
  children: ReactNode;
}) {
  return (
    <div className="setting">
      <div>
        <div>{title}</div>
        {desc && <div className="desc">{desc}</div>}
      </div>
      {children}
    </div>
  );
}

/** Vrai sous une `MenuList` : ses entrées prennent alors le rôle `menuitem`. */
const InMenuList = createContext(false);

/**
 * Entrées d'un menu ouvert dans un `Popover`, parcourues au clavier : la première prend le focus à
 * l'ouverture, les flèches haut et bas passent de l'une à l'autre (en boucle), Début et Fin vont
 * aux extrémités, Tab referme. Échap et le retour du focus au bouton du menu sont ceux du
 * `Popover`. Sans elle, un menu ouvert au clavier laisse le focus sur son bouton, et ses entrées
 * hors d'atteinte : le popover est rendu au bout du document.
 *
 * Astuce React : un contexte (`InMenuList`) dit aux entrées qu'elles sont dans un menu, sans
 * passer une prop à chacune (l'équivalent d'un service fourni par un composant parent).
 */
export function MenuList({
  label,
  onClose,
  children,
}: {
  /** Nom accessible du menu. */
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const entries = () => [
    ...(list.current?.querySelectorAll<HTMLButtonElement>('.menu-item:not(:disabled)') ?? []),
  ];
  useEffect(() => {
    entries()[0]?.focus({ preventScroll: true });
  }, []);
  return (
    <div
      ref={list}
      role="menu"
      aria-label={label}
      onKeyDown={(event) => {
        // Touche venue d'un sous-menu (`SubMenu`, un portail à part : React la fait remonter
        // jusqu'ici) : il a ses propres flèches, ce menu ne déplace pas le focus à sa place.
        if (!list.current?.contains(event.target as Node)) return;
        if (event.key === 'Tab') {
          // Le menu se referme, et le focus revient à son bouton (`Popover`).
          event.preventDefault();
          return onClose();
        }
        const items = entries();
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        const to =
          event.key === 'ArrowDown'
            ? (at + 1) % items.length
            : event.key === 'ArrowUp'
              ? (at - 1 + items.length) % items.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : -1;
        if (to < 0 || !items.length) return;
        event.preventDefault();
        items[to].focus();
      }}
    >
      <InMenuList.Provider value>{children}</InMenuList.Provider>
    </div>
  );
}

export function MenuItem({
  icon,
  label,
  hint,
  danger,
  disabled,
  active,
  onClick,
}: {
  icon?: ReactNode;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
}) {
  const inMenu = useContext(InMenuList);
  return (
    <button
      className={`menu-item${danger ? ' danger' : ''}${active ? ' active' : ''}`}
      role={inMenu ? 'menuitem' : undefined}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="menu-icon">{icon}</span>
      <span className="label" title={label}>
        {label}
      </span>
      {hint && <span className="hint">{hint}</span>}
    </button>
  );
}

export const MenuSeparator = () => <div className="menu-separator" />;

export const MenuLabel = ({ children }: { children: ReactNode }) => (
  <div className="menu-label">{children}</div>
);
