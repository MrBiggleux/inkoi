import type { RegionKey, WhiteboardBounds, WhiteboardRegionSummary } from '@/lib/types';

/*
 * Géométrie du tableau blanc (ADR 0023 § 3 et § 6), en fonctions pures : la vue (déplacement,
 * zoom sous le pointeur, « tout afficher »), les régions à lire autour de l'écran et les tuiles
 * de l'encre. Reprise du prototype W1.0 (`prototype/spatial.ts`, retiré avec ce lot), bornes du
 * zoom et du plan en plus.
 *
 * Ce n'est pas le rangement du cœur : où un objet se range, quelles sont les bornes d'une région,
 * c'est lui qui le dit (ADR 0006). Ici, seulement ce que l'écran demande et montre.
 */

/** Côté d'une région, en unités du plan (ADR 0023 § 3). */
export const REGION = 2048;
/** Bornes du plan sur chaque axe : au-delà, le cœur refuse l'écriture (`whiteboardOutOfBounds`). */
export const PLANE_LIMIT = 1_000_000;
/** Zoom permis : de 2 % à 800 % (amendement du § 2). */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 8;

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Vue : un point du plan (x, y) s'affiche en (x × zoom + tx, y × zoom + ty). */
export interface View {
  tx: number;
  ty: number;
  zoom: number;
}

export const intersects = (a: Rect, b: Rect) =>
  a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

export const union = (a: Rect | null, b: Rect): Rect =>
  a
    ? {
        x0: Math.min(a.x0, b.x0),
        y0: Math.min(a.y0, b.y0),
        x1: Math.max(a.x1, b.x1),
        y1: Math.max(a.y1, b.y1),
      }
    : { ...b };

export const grown = (rect: Rect, by: number): Rect => ({
  x0: rect.x0 - by,
  y0: rect.y0 - by,
  x1: rect.x1 + by,
  y1: rect.y1 + by,
});

export const fromBounds = (b: WhiteboardBounds): Rect => ({
  x0: b.minX,
  y0: b.minY,
  x1: b.maxX,
  y1: b.maxY,
});

const isFiniteRect = (r: Rect) => [r.x0, r.y0, r.x1, r.y1].every(Number.isFinite);

export const clampZoom = (zoom: number) =>
  Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(zoom) ? zoom : 1));

/** Partie du plan visible, en unités ; avec `top`, sans la bande que couvre l'en-tête. */
export const viewRect = (view: View, width: number, height: number, top = 0): Rect => ({
  x0: -view.tx / view.zoom,
  y0: (top - view.ty) / view.zoom,
  x1: (width - view.tx) / view.zoom,
  y1: (height - view.ty) / view.zoom,
});

/**
 * Garde le milieu de l'écran dans le plan : on ne se promène pas au-delà de ±1 000 000 unités, où
 * rien ne peut s'écrire.
 */
export function clampView(view: View, width: number, height: number): View {
  const cx = (width / 2 - view.tx) / view.zoom;
  const cy = (height / 2 - view.ty) / view.zoom;
  const x = Math.min(PLANE_LIMIT, Math.max(-PLANE_LIMIT, cx));
  const y = Math.min(PLANE_LIMIT, Math.max(-PLANE_LIMIT, cy));
  if (x === cx && y === cy) return view;
  return { zoom: view.zoom, tx: width / 2 - x * view.zoom, ty: height / 2 - y * view.zoom };
}

/** Zoom sous le pointeur (px, py : coordonnées de l'écran) : le point visé ne bouge pas. Borné. */
export function zoomAt(view: View, px: number, py: number, zoom: number): View {
  const next = clampZoom(zoom);
  return {
    tx: px - ((px - view.tx) / view.zoom) * next,
    ty: py - ((py - view.ty) / view.zoom) * next,
    zoom: next,
  };
}

/**
 * Vue qui montre tout le rectangle, avec une marge (`padding`, part de l'écran), zoom borné.
 * `top` : hauteur gardée libre en haut du canevas (l'en-tête de la page posé dessus, ADR 0023
 * § 7) ; le rectangle est cadré dans ce qui reste, rien ne se cadre sous le titre.
 */
export function fitRect(rect: Rect, width: number, height: number, padding = 0.1, top = 0): View {
  const w = Math.max(1, rect.x1 - rect.x0);
  const h = Math.max(1, rect.y1 - rect.y0);
  const free = Math.max(1, height - top);
  const zoom = clampZoom(Math.min(width / (w * (1 + padding)), free / (h * (1 + padding))));
  return {
    tx: width / 2 - ((rect.x0 + rect.x1) / 2) * zoom,
    ty: top + free / 2 - ((rect.y0 + rect.y1) / 2) * zoom,
    zoom,
  };
}

/**
 * Vue centrée sur un point du plan, au zoom donné ; avec `top`, au milieu de ce que l'en-tête
 * laisse libre.
 */
export const centredOn = (
  x: number,
  y: number,
  zoom: number,
  width: number,
  height: number,
  top = 0,
) => ({
  tx: width / 2 - x * zoom,
  ty: top + Math.max(1, height - top) / 2 - y * zoom,
  zoom,
});

/**
 * Bornes de tout le tableau, pour « tout afficher » : celles des régions (page légère) et des
 * cadres de l'enveloppe, sans lire un seul objet (§ 6). `null` : tableau vide.
 */
export function boardBounds(
  summaries: Iterable<Pick<WhiteboardRegionSummary, 'bounds'>>,
  frames: Iterable<Rect>,
): Rect | null {
  let bounds: Rect | null = null;
  for (const { bounds: b } of summaries) {
    const rect = b && fromBounds(b);
    if (rect && isFiniteRect(rect)) bounds = union(bounds, rect);
  }
  for (const frame of frames) if (isFiniteRect(frame)) bounds = union(bounds, frame);
  return bounds;
}

export const regionLabel = (key: RegionKey) => `${key.rx},${key.ry}`;

/** Carré d'une région, en unités du plan. */
export const regionSquare = ({ rx, ry }: RegionKey): Rect => ({
  x0: rx * REGION,
  y0: ry * REGION,
  x1: (rx + 1) * REGION,
  y1: (ry + 1) * REGION,
});

/**
 * Régions à lire pour montrer `rect` : celles dont le carré est à l'écran ou dans sa couronne
 * (`crown` régions autour, § 3 : un texte plus haut qu'une ligne dépasse les bornes de sa
 * région), et celles dont les bornes exactes touchent l'écran (un long trait rangé plus loin).
 * Seules les régions qui existent (page légère) sont rendues : rien n'est demandé pour du vide.
 */
export function regionsToRead(
  rect: Rect,
  summaries: Iterable<WhiteboardRegionSummary>,
  crown = 1,
): RegionKey[] {
  const near = grown(rect, crown * REGION);
  const found: RegionKey[] = [];
  for (const summary of summaries) {
    if (summary.count <= 0) continue;
    const bounds = summary.bounds && fromBounds(summary.bounds);
    if (intersects(regionSquare(summary), near) || (bounds && intersects(bounds, rect)))
      found.push({ rx: summary.rx, ry: summary.ry });
  }
  return found;
}

/**
 * Déplacement d'une sélection, arrêté au bord du plan (§ 3 : « l'interface arrête le déplacement
 * au bord avant d'écrire »). `bounds` : la boîte de la sélection avant le déplacement.
 */
export function clampMove(bounds: Rect, dx: number, dy: number): { dx: number; dy: number } {
  const axis = (low: number, high: number, d: number) =>
    Math.min(Math.max(d, -PLANE_LIMIT - low), PLANE_LIMIT - high);
  return { dx: axis(bounds.x0, bounds.x1, dx), dy: axis(bounds.y0, bounds.y1, dy) };
}

/** La boîte tient-elle dans le plan ? */
export const insidePlane = (r: Rect) =>
  isFiniteRect(r) &&
  r.x0 >= -PLANE_LIMIT &&
  r.y0 >= -PLANE_LIMIT &&
  r.x1 <= PLANE_LIMIT &&
  r.y1 <= PLANE_LIMIT;

/** Coordonnée d'un point de tracé gardée dans le plan, épaisseur comprise. */
export const clampToPlane = (value: number, margin = 0) =>
  Math.min(PLANE_LIMIT - margin, Math.max(-PLANE_LIMIT + margin, value));

/**
 * Place de la barre flottante de la sélection, en pixels du canevas (§ 7). Au-dessus de la
 * sélection ; sinon dessous ; sinon en haut du canevas. Dans tous les cas elle reste dans le
 * canevas, **au-dessus de `floor`** : le haut des commandes posées en bas (palette, annuler,
 * zoom), qu'elle ne recouvre jamais, et **sous `ceiling`** : le bas de l'en-tête de la page posé
 * sur le canevas, qu'elle ne recouvre pas non plus.
 *
 * `selection` : haut, bas et milieu de la sélection à l'écran. `lift` : place gardée au-dessus
 * de la sélection (poignée de rotation).
 */
export function placeBar(
  selection: { top: number; bottom: number; centre: number },
  canvas: { width: number; height: number },
  bar: { width: number; height: number },
  floor: number,
  gap = 12,
  lift = 0,
  edge = 8,
  ceiling = 0,
): { left: number; top: number } {
  const half = bar.width / 2 + edge;
  // Le plus haut où elle se pose : sous l'en-tête de la page, quand il est posé sur le canevas.
  const highest = ceiling + edge;
  const left =
    Math.min(Math.max(selection.centre, half), Math.max(half, canvas.width - half)) - bar.width / 2;
  // Le plus bas où la barre tient sans toucher les commandes du bas.
  const lowest = Math.min(floor, canvas.height) - gap - bar.height;
  const above = selection.top - lift - gap - bar.height;
  if (above >= highest && above <= lowest) return { left, top: above };
  const below = selection.bottom + gap;
  if (below >= highest && below <= lowest) return { left, top: below };
  return { left, top: highest };
}

/**
 * La barre tient-elle au-dessus ou au-dessous de cette sélection, sans sortir du canevas ni
 * toucher les commandes du bas ? Mêmes règles que `placeBar`, qui sinon la pose en haut du
 * canevas, au risque de couvrir ce qui est choisi.
 */
export function barFits(
  selection: { top: number; bottom: number },
  canvas: { height: number },
  bar: { height: number },
  floor: number,
  gap = 12,
  lift = 0,
  edge = 8,
  ceiling = 0,
): boolean {
  const highest = ceiling + edge;
  const lowest = Math.min(floor, canvas.height) - gap - bar.height;
  const above = selection.top - lift - gap - bar.height;
  const below = selection.bottom + gap;
  return (above >= highest && above <= lowest) || (below >= highest && below <= lowest);
}

/**
 * Place des commandes du bas du canevas (§ 7) : la palette au centre, le zoom à droite ; la
 * palette à gauche quand, centrée, elle toucherait le zoom ; le zoom au-dessus d'elle quand même
 * à gauche ils ne tiennent pas côte à côte. En pixels : largeur du canevas, largeur entière de la
 * palette (ce qu'elle occuperait sans défiler) et du zoom ; `edge`, la marge au bord ; `gap`,
 * l'écart gardé entre les deux. Un canevas pas encore mesuré garde la palette au centre.
 */
export type ControlsLayout = 'centre' | 'left' | 'stacked';
export function controlsLayout(
  canvas: number,
  palette: number,
  corner: number,
  edge = 16,
  gap = 8,
): ControlsLayout {
  if (!canvas) return 'centre';
  const room = canvas - edge - corner - gap;
  if (canvas / 2 + palette / 2 <= room) return 'centre';
  if (edge + palette <= room) return 'left';
  return 'stacked';
}

/* ------------------------------------------------------------------------ Tuiles */

/** Côté d'une tuile, en pixels CSS à son palier. */
export const TILE = 256;
/** Paliers de zoom des tuiles : 2⁻⁶ (1,6 %) à 2³ (800 %). */
export const MIN_LEVEL = -6;
export const MAX_LEVEL = 3;

/** Palier peint pour un zoom : la puissance de deux au-dessus, pour rester net. */
export const levelFor = (zoom: number) =>
  // `+ 0` : à 100 %, l'arrondi rend -0, qui s'écrirait « 0 » dans une clé mais n'est pas 0.
  Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.ceil(Math.log2(zoom) - 1e-9) + 0));

/** Côté d'une tuile du palier, en unités du plan. */
export const tileWorld = (level: number) => TILE / 2 ** level;

export const tileRect = (level: number, tx: number, ty: number): Rect => {
  const size = tileWorld(level);
  return { x0: tx * size, y0: ty * size, x1: (tx + 1) * size, y1: (ty + 1) * size };
};

export const tileKey = (level: number, tx: number, ty: number) => `${level}:${tx}:${ty}`;

/** Tuiles du palier qui couvrent le rectangle. */
export function tilesFor(rect: Rect, level: number): { tx: number; ty: number }[] {
  const size = tileWorld(level);
  const tiles = [];
  for (let ty = Math.floor(rect.y0 / size); ty <= Math.floor(rect.y1 / size); ty++)
    for (let tx = Math.floor(rect.x0 / size); tx <= Math.floor(rect.x1 / size); tx++)
      tiles.push({ tx, ty });
  return tiles;
}
