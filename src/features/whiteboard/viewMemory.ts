import { MAX_ZOOM, MIN_ZOOM, PLANE_LIMIT } from './geometry';

/*
 * Dernière vue d'un tableau blanc (ADR 0023 § 3, décision 9) : propre à chaque appareil, gardée
 * dans `localStorage`. Se déplacer n'écrit rien dans la base, ne crée pas de version et ne part
 * pas au coffre. On garde le point du plan au milieu de l'écran et le zoom : la vue revient au
 * même endroit quelle que soit la taille de la fenêtre.
 */

export interface SavedView {
  x: number;
  y: number;
  zoom: number;
}

/** Clé liée aux données : elle garde l'ancien nom de l'application (ADR 0015). */
const KEY = 'notylus.whiteboard.views';
/** Tableaux gardés au plus ; les moins récemment vus sont oubliés. */
const KEPT = 200;

type Stored = Record<string, [x: number, y: number, zoom: number, at: number]>;

function read(): Stored {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Stored) : {};
  } catch {
    return {};
  }
}

export function loadView(pageId: string): SavedView | null {
  const entry = read()[pageId];
  if (!Array.isArray(entry)) return null;
  const [x, y, zoom] = entry;
  const ok =
    [x, y, zoom].every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    Math.abs(x) <= PLANE_LIMIT &&
    Math.abs(y) <= PLANE_LIMIT &&
    zoom >= MIN_ZOOM &&
    zoom <= MAX_ZOOM;
  return ok ? { x, y, zoom } : null;
}

export function saveView(pageId: string, view: SavedView, now = Date.now()) {
  try {
    const stored = read();
    stored[pageId] = [Math.round(view.x), Math.round(view.y), +view.zoom.toFixed(4), now];
    const ids = Object.keys(stored);
    if (ids.length > KEPT)
      for (const id of ids.sort((a, b) => stored[a][3] - stored[b][3]).slice(0, ids.length - KEPT))
        delete stored[id];
    localStorage.setItem(KEY, JSON.stringify(stored));
  } catch {
    // Stockage indisponible ou plein : la vue n'est gardée que le temps de la session.
  }
}
