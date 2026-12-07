import type { InkStroke } from '@/lib/types';
import type { RefBox, ReferenceBoard } from './referenceBoard';

/** Côté d'une région (ADR 0023 § 3). */
export const REGION = 2048;

/*
 * Rangement du prototype (#618), fonctions pures : régions de l'ADR 0023 § 3 (un tracé ou une
 * boîte va dans la région de son centre, la région tient les bornes exactes de ce qu'elle
 * contient) et tuiles de l'encre (§ 6 : peintes à des paliers de zoom en puissances de deux).
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Region {
  rx: number;
  ry: number;
  bounds: Rect;
  /** Indices dans `board.strokes`, dans l'ordre d'écriture. */
  strokes: number[];
  /** Indices dans `board.boxes`, dans l'ordre d'empilement. */
  boxes: number[];
}

export interface BoardIndex {
  regions: Region[];
  /** Cadres : dans l'enveloppe du tableau, pas dans une région (§ 3). */
  frames: number[];
  /** Boîte de chaque tracé, épaisseur comprise : x0, y0, x1, y1. */
  strokeBox: Float64Array;
  /** Bornes de tout le tableau (régions et cadres), sans lire les objets : « tout afficher ». */
  bounds: Rect | null;
}

export const intersects = (a: Rect, b: Rect) =>
  a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;

const grow = (a: Rect | null, b: Rect): Rect =>
  a
    ? {
        x0: Math.min(a.x0, b.x0),
        y0: Math.min(a.y0, b.y0),
        x1: Math.max(a.x1, b.x1),
        y1: Math.max(a.y1, b.y1),
      }
    : { ...b };

export const boxRect = (b: RefBox): Rect => ({
  x0: b.x,
  y0: b.y,
  x1: b.x + b.width,
  y1: b.y + b.height,
});

export function strokeRect(stroke: InkStroke): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of stroke.points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const half = stroke.size / 2;
  return { x0: x0 - half, y0: y0 - half, x1: x1 + half, y1: y1 + half };
}

export class RegionMap {
  private byKey = new Map<string, Region>();

  get(rx: number, ry: number): Region {
    const key = `${rx},${ry}`;
    let region = this.byKey.get(key);
    if (!region) {
      region = {
        rx,
        ry,
        bounds: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
        strokes: [],
        boxes: [],
      };
      this.byKey.set(key, region);
    }
    return region;
  }

  /** Région du centre d'une boîte. */
  at(rect: Rect): Region {
    return this.get(
      Math.floor((rect.x0 + rect.x1) / 2 / REGION),
      Math.floor((rect.y0 + rect.y1) / 2 / REGION),
    );
  }

  values(): Region[] {
    return [...this.byKey.values()];
  }
}

/** Range le tableau par régions ; cadres à part, connecteurs lus à part (enveloppe). */
export function indexBoard(board: ReferenceBoard): BoardIndex {
  const map = new RegionMap();
  const strokeBox = new Float64Array(board.strokes.length * 4);
  board.strokes.forEach((stroke, i) => {
    const r = strokeRect(stroke);
    strokeBox.set([r.x0, r.y0, r.x1, r.y1], i * 4);
    const region = map.at(r);
    region.strokes.push(i);
    region.bounds = grow(region.bounds.x0 === Infinity ? null : region.bounds, r);
  });
  const frames: number[] = [];
  let bounds: Rect | null = null;
  board.boxes.forEach((box, i) => {
    const r = boxRect(box);
    if (box.kind === 'frame') {
      frames.push(i);
      bounds = grow(bounds, r);
      return;
    }
    const region = map.at(r);
    region.boxes.push(i);
    region.bounds = grow(region.bounds.x0 === Infinity ? null : region.bounds, r);
  });
  const regions = map.values();
  for (const region of regions) bounds = grow(bounds, region.bounds);
  return { regions, frames, strokeBox, bounds };
}

/** Ajoute un tracé tout juste écrit : sa région et ses bornes suivent. */
export function addStroke(index: BoardIndex, board: ReferenceBoard, stroke: InkStroke): BoardIndex {
  const i = board.strokes.push(stroke) - 1;
  const r = strokeRect(stroke);
  const strokeBox = new Float64Array(board.strokes.length * 4);
  strokeBox.set(index.strokeBox);
  strokeBox.set([r.x0, r.y0, r.x1, r.y1], i * 4);
  const rx = Math.floor((r.x0 + r.x1) / 2 / REGION);
  const ry = Math.floor((r.y0 + r.y1) / 2 / REGION);
  let region = index.regions.find((g) => g.rx === rx && g.ry === ry);
  const regions = region ? index.regions : [...index.regions];
  if (!region) {
    region = { rx, ry, bounds: r, strokes: [], boxes: [] };
    regions.push(region);
  }
  region.strokes.push(i);
  region.bounds = grow(region.bounds, r);
  return { ...index, regions, strokeBox, bounds: grow(index.bounds, r) };
}

/** Régions dont les bornes touchent le rectangle (300 comparaisons au plus). */
export const regionsIn = (index: BoardIndex, rect: Rect) =>
  index.regions.filter((region) => intersects(region.bounds, rect));

/** Tracés qui touchent le rectangle, dans l'ordre d'écriture. */
export function strokesIn(index: BoardIndex, rect: Rect): number[] {
  const found: number[] = [];
  const box = index.strokeBox;
  for (const region of regionsIn(index, rect))
    for (const i of region.strokes)
      if (
        box[i * 4] <= rect.x1 &&
        box[i * 4 + 2] >= rect.x0 &&
        box[i * 4 + 1] <= rect.y1 &&
        box[i * 4 + 3] >= rect.y0
      )
        found.push(i);
  return found.sort((a, b) => a - b);
}

/** Boîtes qui touchent le rectangle, cadres compris, dans l'ordre d'empilement. */
export function boxesIn(index: BoardIndex, board: ReferenceBoard, rect: Rect): number[] {
  const found = index.frames.filter((i) => intersects(boxRect(board.boxes[i]), rect));
  for (const region of regionsIn(index, rect))
    for (const i of region.boxes) if (intersects(boxRect(board.boxes[i]), rect)) found.push(i);
  return found.sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ Tuiles et vue */

/** Côté d'une tuile, en pixels CSS à son palier. */
export const TILE = 256;
/** Paliers de zoom des tuiles : 2⁻⁶ (1,6 %) à 2³ (800 %). */
export const MIN_LEVEL = -6;
export const MAX_LEVEL = 3;

/** Vue : un point du plan (x, y) s'affiche en (x × zoom + tx, y × zoom + ty), comme React Flow. */
export interface View {
  tx: number;
  ty: number;
  zoom: number;
}

/** Palier peint pour un zoom : la puissance de deux au-dessus, pour rester net. */
export const levelFor = (zoom: number) =>
  Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.ceil(Math.log2(zoom) - 1e-9) + 0));

/** Côté d'une tuile du palier, en unités du plan. */
export const tileWorld = (level: number) => TILE / 2 ** level;

/** Partie du plan visible, en unités. */
export const viewRect = (view: View, width: number, height: number): Rect => ({
  x0: -view.tx / view.zoom,
  y0: -view.ty / view.zoom,
  x1: (width - view.tx) / view.zoom,
  y1: (height - view.ty) / view.zoom,
});

/** Tuiles du palier qui couvrent le rectangle. */
export function tilesFor(rect: Rect, level: number): { tx: number; ty: number }[] {
  const size = tileWorld(level);
  const tiles = [];
  for (let ty = Math.floor(rect.y0 / size); ty <= Math.floor(rect.y1 / size); ty++)
    for (let tx = Math.floor(rect.x0 / size); tx <= Math.floor(rect.x1 / size); tx++)
      tiles.push({ tx, ty });
  return tiles;
}

/** Zoom sous le pointeur, comme d3-zoom (React Flow) : le point visé ne bouge pas. */
export function zoomAt(view: View, px: number, py: number, next: number): View {
  return {
    tx: px - ((px - view.tx) / view.zoom) * next,
    ty: py - ((py - view.ty) / view.zoom) * next,
    zoom: next,
  };
}

/** Vue qui montre tout le rectangle, avec une marge (`padding`, part de l'écran), bornée. */
export function fitRect(
  rect: Rect,
  width: number,
  height: number,
  min: number,
  max: number,
  padding = 0.1,
): View {
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  const zoom = Math.min(
    max,
    Math.max(min, Math.min(width / (w * (1 + padding)), height / (h * (1 + padding)))),
  );
  return {
    tx: width / 2 - ((rect.x0 + rect.x1) / 2) * zoom,
    ty: height / 2 - ((rect.y0 + rect.y1) / 2) * zoom,
    zoom,
  };
}
