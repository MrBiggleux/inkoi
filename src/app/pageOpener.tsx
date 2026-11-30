import { AppWindow, ArrowUpRight } from 'lucide-react';
import type { KeyboardEvent, MouseEvent, TouchEvent } from 'react';
import {
  isMenuKey,
  openMenu,
  openMenuFrom,
  useMenu,
  type MenuEntry,
  type MenuItem,
} from '@/bestiaire/contextMenu';
import { focusOrigin } from '@/bestiaire/focus';
import { t } from '@/i18n';
import { useTabs } from '@/store/tabs';
import { useWorkspace } from '@/store/workspace';
import { holdFocus } from './focus';

/*
 * Ouvrir une page dans un nouvel onglet (#518) : le même geste partout où une page s'ouvre (lien
 * ou mention d'un document, carte, résultat de recherche, accueil, rétrolien…), repris de l'arbre
 * des pages et des lignes de base (ADR 0021 §4) :
 * - un clic ouvre ici, à la place de l'onglet courant (sauf épinglé), comme avant ;
 * - Ctrl / ⌘ + clic, le clic du milieu, Ctrl / ⌘ + Entrée : dans un nouvel onglet ;
 * - clic droit, appui long au doigt, touche Menu ou Maj + F10 : un menu « Ouvrir », « Ouvrir dans
 *   un nouvel onglet ».
 *
 * Le nouvel onglet s'ouvre au premier plan, comme dans l'arbre depuis #292 : il est montré, et
 * le focus passe à sa page. Une page déjà ouverte dans un onglet : cet onglet est montré, sans
 * doublon. Pas de limite au nombre d'onglets : la rangée défile.
 */

/** Ouvre ce que désigne l'élément : ici (`false`) ou dans un nouvel onglet (`true`). */
export type Open = (newTab: boolean) => void;

/** Le geste demande-t-il un nouvel onglet ? Clic du milieu, ou Ctrl / ⌘ avec le clic ou Entrée. */
export const wantsNewTab = (e: { button?: number; ctrlKey: boolean; metaKey: boolean }) =>
  e.button === 1 || e.ctrlKey || e.metaKey;

/**
 * Ouvre une page, ou l'une de ses lignes en pleine page (`rowId`) : ici, ou dans un nouvel
 * onglet.
 */
export function openPage(pageId: string, newTab = false, rowId?: string | null) {
  if (newTab) useTabs.getState().openInNewTab(pageId, rowId);
  else useWorkspace.getState().open(pageId, rowId);
}

/**
 * Ouvre, et garde le focus (docs/UI.md §4) : à l'élément d'où part le geste s'il est encore là
 * (l'arbre, un panneau), sinon à la page ouverte, jamais sur `<body>`.
 */
export function openFrom(open: Open, newTab: boolean) {
  const origin = focusOrigin();
  open(newTab);
  holdFocus(origin);
}

/** Entrée « Ouvrir dans un nouvel onglet », pour le menu qu'un élément a déjà. */
export function newTabEntry(open: Open): MenuEntry {
  return {
    label: t('shell.tabs.openInNewTab'),
    icon: <AppWindow size={15} />,
    onClick: () => openFrom(open, true),
  };
}

/** Menu d'un élément qui n'en avait pas. */
const defaultMenu = (open: Open): MenuItem[] => [
  {
    label: t('shell.tabs.open'),
    icon: <ArrowUpRight size={15} />,
    onClick: () => openFrom(open, false),
  },
  newTabEntry(open),
];

/** Appui long au doigt : le temps avant le menu, et le mouvement qui en fait un défilement. */
export const LONG_PRESS_MS = 500;
const TOUCH_SLOP = 10;
/** Après le menu d'un appui long : le clic du relâcher et le menu du système sont ignorés. */
const AFTER_PRESS_MS = 1000;

/** Appui en cours (un seul doigt à la fois). */
let press: { timer: number; x: number; y: number; fired: boolean } | null = null;
/** Heure du dernier menu ouvert par un appui long. */
let pressMenuAt = -Infinity;
/**
 * Appui déjà pris par l'élément le plus profond : une pastille dans une carte qui ouvre elle
 * aussi. L'évènement remonte jusqu'à la carte, qui ne doit pas reprendre l'appui pour elle.
 */
const taken = new WeakSet<Event>();

function cancelPress() {
  if (press) window.clearTimeout(press.timer);
  press = null;
}

/**
 * Annule l'appui long en cours : un glisser-déposer vient de commencer (carte du kanban,
 * évènement du calendrier). Son menu ne s'ouvre pas sous le doigt ; déjà ouvert (doigt resté plus
 * de 500 ms avant de bouger), il se ferme.
 */
export function cancelLongPress() {
  const shown = !!press?.fired || performance.now() - pressMenuAt < AFTER_PRESS_MS;
  cancelPress();
  if (!shown) return;
  pressMenuAt = -Infinity;
  useMenu.getState().hide();
}

export interface OpenerOptions {
  /**
   * Entrée ouvre aussi, et Espace sauf sur un lien, avec ou sans Maj ou Alt : pour un élément qui
   * n'est pas un bouton (`role="link"`, carte). Un bouton le fait de lui-même, par son clic.
   */
  keys?: boolean;
  /**
   * Menu de l'élément (clic droit, appui long, touche Menu) : `false` pour aucun ; sinon ses
   * entrées, où figure `newTabEntry`. Par défaut : « Ouvrir » et « Ouvrir dans un nouvel
   * onglet ».
   */
  menu?: false | (() => MenuItem[]);
}

/**
 * Props d'un élément qui ouvre une page. À poser après celles d'un glisser-déposer
 * (`{...listeners}` de dnd-kit) : `onPointerDown` reste au glisser, mais `onTouchStart` (capteur
 * tactile) et `onKeyDown` (capteur clavier) sont remplacés, et se composent à la main, avec
 * `cancelLongPress` au début du glisser. Un élément qui a déjà son `onKeyDown` le compose aussi.
 */
export function opener(open: Open, { keys = false, menu }: OpenerOptions = {}) {
  const items = () => (menu ? menu() : defaultMenu(open));
  return {
    onClick(e: MouseEvent) {
      // Relâcher le doigt après le menu d'un appui long n'ouvre rien.
      if (performance.now() - pressMenuAt < AFTER_PRESS_MS) {
        e.preventDefault();
        return;
      }
      openFrom(open, wantsNewTab(e));
    },
    // Clic du milieu : ni défilement automatique (Windows) à l'appui, ni collage de la sélection
    // (Linux) au relâcher, puis le nouvel onglet.
    onMouseDown(e: MouseEvent) {
      if (e.button === 1) e.preventDefault();
    },
    onMouseUp(e: MouseEvent) {
      if (e.button === 1) e.preventDefault();
    },
    onAuxClick(e: MouseEvent) {
      if (e.button !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      openFrom(open, true);
    },
    onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        // Avant le clic que le navigateur tirerait de la touche (bouton) : un seul onglet. Avec Maj
        // ou Alt en plus aussi, comme Ctrl / ⌘ + Maj + clic.
        e.preventDefault();
        e.stopPropagation();
        openFrom(open, true);
      } else if (keys && (e.key === 'Enter' || e.key === ' ')) {
        // Un lien ne s'active qu'à Entrée (ARIA) ; une carte, aussi à Espace. Maj ou Alt ne
        // changent rien : comme avant (#518), la carte s'ouvre.
        const link = (e.currentTarget as HTMLElement).getAttribute('role') === 'link';
        if (link && e.key === ' ') return;
        e.preventDefault();
        openFrom(open, false);
      } else if (menu !== false && isMenuKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        openMenuFrom(e.currentTarget as HTMLElement, items());
      }
    },
    onContextMenu(e: MouseEvent) {
      if (menu === false) return;
      cancelPress();
      // Le menu de l'appui long est déjà là : pas un second, ni celui du système (Android,
      // Windows, qui en ouvrent un au même geste).
      if (performance.now() - pressMenuAt < AFTER_PRESS_MS) {
        e.preventDefault();
        return;
      }
      // Un autre menu a déjà répondu (dans un document : celui de la sélection, ou d'un mot mal
      // orthographié).
      if (e.defaultPrevented) return;
      e.stopPropagation();
      openMenu(e, items());
    },
    // Appui long au doigt : le menu, là où WebKit n'envoie pas de `contextmenu`. Par les
    // évènements tactiles, pas par les pointeurs, que le glisser-déposer (dnd-kit) occupe.
    onTouchStart(e: TouchEvent) {
      // Une pastille dans une carte a déjà pris cet appui : la carte le lui laisse.
      if (taken.has(e.nativeEvent)) return;
      cancelPress();
      // Un nouvel appui : le menu de l'appui d'avant n'a plus à retenir quoi que ce soit.
      pressMenuAt = -Infinity;
      if (menu === false || e.touches.length !== 1) return;
      taken.add(e.nativeEvent);
      const { clientX: x, clientY: y } = e.touches[0];
      const timer = window.setTimeout(() => {
        if (!press) return;
        press.fired = true;
        pressMenuAt = performance.now();
        openMenu({ clientX: x, clientY: y, preventDefault: () => undefined }, items());
      }, LONG_PRESS_MS);
      press = { timer, x, y, fired: false };
    },
    onTouchMove(e: TouchEvent) {
      const touch = e.touches[0];
      if (!press || !touch) return;
      if (Math.hypot(touch.clientX - press.x, touch.clientY - press.y) > TOUCH_SLOP) cancelPress();
    },
    onTouchEnd(e: TouchEvent) {
      // Après le menu : ni clic, ni évènements de souris simulés (qui le refermeraient).
      if (press?.fired) e.preventDefault();
      cancelPress();
    },
    onTouchCancel: cancelPress,
  };
}

/** Props d'un élément qui ouvre une page, ou l'une de ses lignes en pleine page. */
export function pageOpener(pageId: string, options?: OpenerOptions & { rowId?: string | null }) {
  const rowId = options?.rowId;
  return opener((newTab) => openPage(pageId, newTab, rowId), options);
}
