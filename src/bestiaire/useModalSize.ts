// Repris de Gitsune `src/components/ui.tsx` (`useModalSize`, ae2c599) ; écarts : clé de
// stockage `bestiaire.modal.<clé>` (commune à la suite, indépendante du nom de l'application),
// taille minimale ramenée à l'écran et agrandissement au clavier par le bouton de l'en-tête.
import { useEffect, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

export interface ModalSize {
  width: number;
  height: number;
}

interface SizeState {
  size: ModalSize | null;
  maximized: boolean;
}

const MIN_WIDTH = 560;
const MIN_HEIGHT = 420;
/** Marge gardée autour de la fenêtre (16 px de chaque côté, comme le fond `.overlay`). */
const MARGIN = 32;

const storageKey = (key: string) => `bestiaire.modal.${key}`;

/** Taille enregistrée (stockage local) ; rien si la clé est absente ou illisible. */
export function readModalSize(key: string | undefined): SizeState {
  if (!key) return { size: null, maximized: false };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(key)) ?? 'null') as {
      size?: ModalSize | null;
      maximized?: boolean;
    } | null;
    const size = saved?.size;
    const valid = !!size && Number.isFinite(size.width) && Number.isFinite(size.height);
    return { size: valid ? size : null, maximized: !!saved?.maximized };
  } catch {
    return { size: null, maximized: false };
  }
}

/**
 * Taille au glisser de la poignée : la fenêtre est centrée, elle grandit des deux côtés, d'où
 * le double du déplacement ; bornée par la taille minimale et par l'écran.
 */
export function resizedTo(
  start: { width: number; height: number },
  delta: { x: number; y: number },
  viewport: { width: number; height: number },
): ModalSize {
  const clamp = (value: number, min: number, max: number) =>
    Math.round(Math.min(max, Math.max(Math.min(min, max), value)));
  return {
    width: clamp(start.width + delta.x * 2, MIN_WIDTH, viewport.width - MARGIN),
    height: clamp(start.height + delta.y * 2, MIN_HEIGHT, viewport.height - MARGIN),
  };
}

/**
 * Taille d'une fenêtre redimensionnable : poignée (glisser au pointeur), agrandissement,
 * mémorisation. Pendant le glisser, la taille est écrite directement sur l'élément (pas de
 * rendu React à chaque mouvement) et enregistrée au relâchement.
 *
 * Astuce React : l'état initial est lu une seule fois (`useState(() => …)`), comme un
 * constructeur ; la fonction n'est plus appelée aux rendus suivants.
 */
export function useModalSize(
  key: string | undefined,
  ref: RefObject<HTMLDivElement | null>,
  open: boolean,
) {
  const [state, setState] = useState<SizeState>(() => readModalSize(key));
  // Hauteur effective (variable CSS `--modal-h`) : les contenus qui veulent remplir la fenêtre.
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    // La fenêtre est montée dans le même rendu que `open` : la ref est déjà posée ici.
    const el = ref.current;
    if (!key || !open || !el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setHeight(Math.round(el.offsetHeight)));
    observer.observe(el);
    return () => observer.disconnect();
  }, [key, ref, open, state.maximized]);

  const save = (next: SizeState) => {
    setState(next);
    if (!key) return;
    try {
      localStorage.setItem(storageKey(key), JSON.stringify(next));
    } catch {
      // Stockage indisponible : la taille vaut pour cette session.
    }
  };

  const startResize = (e: ReactPointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const start = { x: e.clientX, y: e.clientY, width: el.offsetWidth, height: el.offsetHeight };
    const sizeAt = (ev: PointerEvent) =>
      resizedTo(
        start,
        { x: ev.clientX - start.x, y: ev.clientY - start.y },
        { width: window.innerWidth, height: window.innerHeight },
      );
    const move = (ev: PointerEvent) => {
      const size = sizeAt(ev);
      el.style.width = `${size.width}px`;
      el.style.height = `${size.height}px`;
    };
    const up = (ev: PointerEvent) => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      save({ size: sizeAt(ev), maximized: false });
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  };

  return {
    size: state.size,
    maximized: state.maximized,
    height,
    toggle: () => save({ ...state, maximized: !state.maximized }),
    reset: () => save({ size: null, maximized: false }),
    startResize,
  };
}
