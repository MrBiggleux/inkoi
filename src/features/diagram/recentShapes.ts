import { useSyncExternalStore } from 'react';
import { isShapeId, type ShapeId } from './library';

/*
 * Formes récentes et catégories ouvertes du panneau des formes : commodités propres à ce poste,
 * gardées dans `localStorage` (illisible ou indisponible : valeurs par défaut).
 */

const RECENT_KEY = 'notylus.diagram.recentShapes';
const OPEN_KEY = 'notylus.diagram.openCategories';
const PANEL_KEY = 'notylus.diagram.libraryOpen';
const RECENT_MAX = 8;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage indisponible (navigation privée) : gardé pour la session seulement.
  }
}

interface State {
  recent: ShapeId[];
  open: string[];
  panelOpen: boolean;
}

let state: State = {
  recent: read<string[]>(RECENT_KEY, []).filter(isShapeId).slice(0, RECENT_MAX),
  open: read<string[]>(OPEN_KEY, ['general', 'flowchart']),
  panelOpen: read<boolean>(PANEL_KEY, true),
};
const listeners = new Set<() => void>();
const set = (next: Partial<State>) => {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/**
 * Astuce React : `useSyncExternalStore` lit un état extérieur à React (ici un module) et
 * redessine les abonnés quand il change, comme un `BehaviorSubject` RxJS partagé.
 */
export const useLibraryState = () => useSyncExternalStore(subscribe, () => state);

/** Place une forme en tête des récentes. */
export function rememberShape(id: string) {
  if (!isShapeId(id)) return;
  const recent = [id, ...state.recent.filter((s) => s !== id)].slice(0, RECENT_MAX);
  write(RECENT_KEY, recent);
  set({ recent });
}

export function toggleCategory(id: string) {
  const open = state.open.includes(id) ? state.open.filter((c) => c !== id) : [...state.open, id];
  write(OPEN_KEY, open);
  set({ open });
}

export function setLibraryOpen(panelOpen: boolean) {
  write(PANEL_KEY, panelOpen);
  set({ panelOpen });
}
