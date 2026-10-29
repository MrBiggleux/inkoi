// Ouverture du menu contextuel (`Menu.tsx` l'affiche), séparée du composant comme
// `confirm.ts` / `ConfirmHost.tsx`. Repris de Gitsune `src/components/Menu.tsx`.
import type { ReactNode } from 'react';
import { create } from 'zustand';

export interface MenuEntry {
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Facultatif pour une entrée qui ouvre un sous-menu (`children`). */
  onClick?: () => void;
  /** Sous-menu : ouvert au survol, au clic ou avec → ; refermé avec ←. */
  children?: MenuItem[];
}

/** `'-'` : séparateur ; une chaîne commençant par `#` : titre de section. */
export type MenuItem = MenuEntry | '-' | `#${string}` | false | null | undefined | '';

interface OpenMenu {
  x: number;
  y: number;
  items: MenuItem[];
  /** Ouvert au clavier : le focus va directement à la première entrée. */
  focusFirst: boolean;
  /** Élément qui reprend le focus à la fermeture. */
  returnFocus: HTMLElement | null;
}

interface MenuState {
  menu: OpenMenu | null;
  show: (menu: OpenMenu) => void;
  hide: () => void;
}

export const useMenu = create<MenuState>()((set) => ({
  menu: null,
  show: (menu) => set({ menu }),
  hide: () => set({ menu: null }),
}));

const activeElement = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;

/** Ouvre un menu contextuel à la position de l'évènement (clic droit). */
export function openMenu(
  event: { clientX: number; clientY: number; preventDefault: () => void },
  items: MenuItem[],
) {
  event.preventDefault();
  useMenu.getState().show({
    x: event.clientX,
    y: event.clientY,
    items,
    focusFirst: false,
    returnFocus: activeElement(),
  });
}

/** Ouvre un menu sous un bouton. */
export function openMenuBelow(element: HTMLElement, items: MenuItem[]) {
  const rect = element.getBoundingClientRect();
  useMenu.getState().show({
    x: rect.left,
    y: rect.bottom + 4,
    items,
    focusFirst: false,
    returnFocus: element,
  });
}

/**
 * Ouvre un menu au clavier sur un élément (touche Menu, Maj+F10) : en haut à gauche de
 * l'élément, focus sur la première entrée, rendu à l'élément à la fermeture.
 */
export function openMenuFrom(element: HTMLElement, items: MenuItem[]) {
  const rect = element.getBoundingClientRect();
  useMenu.getState().show({
    x: rect.left + 12,
    y: rect.top + 12,
    items,
    focusFirst: true,
    returnFocus: element,
  });
}

/** Touche d'ouverture d'un menu contextuel au clavier : touche Menu ou Maj+F10. */
export const isMenuKey = (e: { key: string; shiftKey: boolean }) =>
  e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10');
