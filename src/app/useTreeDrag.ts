// Glisser-déposer de l'arbre par événements pointeur (issue 4) : souris, stylet et doigt (appui
// long), là où le glisser-déposer HTML5 ne marchait qu'à la souris. Échap annule, comme une
// fenêtre qui perd la main ou se cache ; près des bords, la liste défile.
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import type { PageSummary } from '@/lib/types';
import { dropPlace, dropZone, type DropZone, type TreePlace, type TreeRow } from './tree';

/** Distance avant qu'un appui devienne un glisser (souris, stylet). */
const MOUSE_SLOP = 5;
/** Au doigt : appui long avant de saisir la page ; bouger avant, c'est faire défiler. */
const LONG_PRESS_MS = 350;
const TOUCH_SLOP = 8;
/** Bande près des bords où la liste défile pendant un glisser. */
const SCROLL_EDGE = 32;
const SCROLL_STEP = 10;

/** Cible survolée : une ligne et sa zone, ou la fin de la liste (racine). */
export type DropTarget =
  | { kind: 'row'; id: string; zone: DropZone; place: TreePlace }
  | { kind: 'root'; place: TreePlace };

export interface TreeDrag {
  /** Page saisie, pendant le glisser. */
  draggedId: string | null;
  target: DropTarget | null;
  /** Position du fantôme (coordonnées de la fenêtre). */
  ghost: { x: number; y: number } | null;
  onPointerDown: (event: PointerEvent, row: TreeRow) => void;
}

interface Pending {
  id: string;
  pointerId: number;
  touch: boolean;
  x: number;
  y: number;
  started: boolean;
  timer: number | undefined;
}

/**
 * Astuce React : l'état du glisser en cours vit dans une ref (`pending`) lue par des écouteurs
 * posés sur `window` ; seul ce qui s'affiche (fantôme, cible) passe par `useState`. Les lignes
 * et les pages sont relues par ref pour que les écouteurs voient toujours la dernière version.
 */
export function useTreeDrag(
  pages: PageSummary[],
  rows: TreeRow[],
  scroller: React.RefObject<HTMLElement | null>,
  onDrop: (id: string, place: TreePlace) => void,
): TreeDrag {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
  const pending = useRef<Pending | null>(null);
  const latest = useRef({ pages, rows, onDrop, target });
  useEffect(() => {
    latest.current = { pages, rows, onDrop, target };
  });
  const cleanup = useRef<() => void>(() => {});

  // Glisser interrompu par le démontage du panneau : écouteurs retirés.
  useEffect(() => {
    return () => cleanup.current();
  }, []);

  const onPointerDown = useCallback(
    (event: PointerEvent, row: TreeRow) => {
      if (event.button !== 0 || (event.target as Element).closest('button, input')) return;
      cleanup.current();
      const touch = event.pointerType === 'touch';
      const state: Pending = {
        id: row.page.id,
        pointerId: event.pointerId,
        touch,
        x: event.clientX,
        y: event.clientY,
        started: false,
        timer: undefined,
      };
      pending.current = state;

      // Au doigt, la page défilerait pendant le glisser : on l'en empêche tant qu'il dure.
      const blockScroll = (e: TouchEvent) => {
        if (state.started) e.preventDefault();
      };

      const start = () => {
        state.started = true;
        setDraggedId(state.id);
        setGhost({ x: state.x, y: state.y });
        if (touch) navigator.vibrate?.(10);
      };

      const locate = (x: number, y: number) => {
        const { pages, rows } = latest.current;
        const element = document.elementFromPoint(x, y);
        const rowElement = element?.closest<HTMLElement>('[data-tree-id]');
        if (rowElement) {
          const row = rows.find((r) => r.page.id === rowElement.dataset.treeId);
          if (!row) return setTarget(null);
          const rect = rowElement.getBoundingClientRect();
          const zone = dropZone(y - rect.top, rect.height);
          const place = dropPlace(pages, state.id, row, zone);
          return setTarget(place ? { kind: 'row', id: row.page.id, zone, place } : null);
        }
        // Sous la dernière ligne : à la fin de la racine.
        if (element && scroller.current?.contains(element)) {
          const last = rows.filter((r) => r.depth === 0).at(-1);
          const place: TreePlace = { parentId: null, beforeId: null };
          // Déjà la dernière page de la racine : rien ne bougerait.
          const already = last?.page.id === state.id;
          return setTarget(already ? null : { kind: 'root', place });
        }
        setTarget(null);
      };

      const autoScroll = (y: number) => {
        const box = scroller.current?.getBoundingClientRect();
        if (!box || !scroller.current) return;
        if (y < box.top + SCROLL_EDGE) scroller.current.scrollTop -= SCROLL_STEP;
        else if (y > box.bottom - SCROLL_EDGE) scroller.current.scrollTop += SCROLL_STEP;
      };

      const move = (e: globalThis.PointerEvent) => {
        if (e.pointerId !== state.pointerId) return;
        const distance = Math.hypot(e.clientX - state.x, e.clientY - state.y);
        if (!state.started) {
          if (touch) {
            if (distance > TOUCH_SLOP) end(false);
            return;
          }
          if (distance < MOUSE_SLOP) return;
          start();
        }
        e.preventDefault();
        setGhost({ x: e.clientX, y: e.clientY });
        autoScroll(e.clientY);
        locate(e.clientX, e.clientY);
      };

      const end = (drop: boolean) => {
        const { target, onDrop } = latest.current;
        if (state.started) {
          // Le clic qui suit le relâcher ne doit pas ouvrir la page survolée.
          window.addEventListener('click', swallow, { capture: true, once: true });
          setTimeout(() => window.removeEventListener('click', swallow, true), 0);
          if (drop && target) onDrop(state.id, target.place);
        }
        cleanup.current();
      };
      const swallow = (e: MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
      };

      const up = (e: globalThis.PointerEvent) => {
        if (e.pointerId === state.pointerId) end(true);
      };
      const cancel = (e: globalThis.PointerEvent) => {
        if (e.pointerId === state.pointerId) end(false);
      };
      const key = (e: KeyboardEvent) => {
        if (e.key === 'Escape' && state.started) {
          e.preventDefault();
          end(false);
        }
      };
      // La fenêtre perd la main en plein glisser (autre application passée au premier plan, par
      // ⌘ Tab par exemple ; fenêtre ou onglet caché) : le relâcher peut ne jamais arriver, le
      // glisser est annulé plutôt que laissé en cours. Un bouton relâché hors de la fenêtre, lui,
      // envoie en général son `pointerup` (macOS) et dépose comme d'habitude.
      const lost = () => end(false);
      const hidden = () => {
        if (document.visibilityState === 'hidden') end(false);
      };

      if (touch) state.timer = window.setTimeout(start, LONG_PRESS_MS);
      window.addEventListener('pointermove', move, { passive: false });
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', cancel);
      window.addEventListener('keydown', key, true);
      window.addEventListener('touchmove', blockScroll, { passive: false });
      window.addEventListener('blur', lost);
      document.addEventListener('visibilitychange', hidden);
      cleanup.current = () => {
        window.clearTimeout(state.timer);
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('touchmove', blockScroll);
        window.removeEventListener('blur', lost);
        document.removeEventListener('visibilitychange', hidden);
        pending.current = null;
        setDraggedId(null);
        setTarget(null);
        setGhost(null);
        cleanup.current = () => {};
      };
    },
    [scroller],
  );

  return { draggedId, target, ghost, onPointerDown };
}
